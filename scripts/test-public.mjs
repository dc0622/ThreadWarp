#!/usr/bin/env node
// Run the same public tests in a source ZIP, a fresh checkout or CI. Each
// invocation has its own copy so generated reports never overwrite local ones.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const core = [
  'check-source.mjs', 'check-editorial.mjs', 'check-paragraphs.mjs',
  'check-headline.mjs', 'check-privacy.mjs', 'check-usage.mjs', 'check-updates.mjs', 'check-enhanced.mjs'
];
const desktop = [
  'check-bridge.mjs', 'check-selection.mjs', 'check-host.mjs', 'check-navigation.cjs',
  'check-interactions.cjs', 'check-stop.cjs', 'check-update-ui.cjs', 'check-enhanced-ui.cjs'
];
const root = fs.realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const usage = 'node scripts/test-public.mjs [--desktop]';

// Copy only reviewed files. Nested links, unlisted additions and missing files
// must fail before a test is launched. Finder metadata is never copied.
function pluginFiles(dir, prefix = '') {
  assert(fs.lstatSync(dir).isDirectory(), '插件源码目录无效或包含链接');
  const files = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    if (entry.name === '.DS_Store' && entry.isFile()) continue;
    assert(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(entry.name), '插件目录包含意外名称');
    const name = prefix + entry.name;
    if (entry.isDirectory()) files.push(...pluginFiles(join(dir, entry.name), name + '/'));
    else {
      assert(entry.isFile(), '插件包含链接或特殊文件');
      files.push(name);
    }
  }
  return files.sort();
}

function snapshot(work) {
  const files = new Map();
  function include(name) {
    const source = join(root, name);
    assert(fs.lstatSync(source).isFile() && fs.realpathSync(source) === source,
      '缺少源码文件或存在链接 ' + name);
    const bytes = fs.readFileSync(source);
    assert(bytes.length && !bytes.includes(0), '源码文件为空或含二进制内容 ' + name);
    const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    const output = join(work, name);
    fs.mkdirSync(dirname(output), {recursive: true});
    fs.writeFileSync(output, bytes, {flag: 'wx'});
    files.set(name, bytes);
    if (name.endsWith('.json')) return JSON.parse(text);
  }
  const inventory = include('scripts/plugin-files.json');
  assert.deepEqual(pluginFiles(join(root, 'plugin')), inventory,
    '插件源码与 scripts/plugin-files.json 不一致');
  for (const file of inventory) include('plugin/' + file);
  for (const file of [...core, ...desktop, 'test-shell.cjs', 'test-browser.cjs', 'recap-cases.mjs', 'preview.mjs', 'test-public.mjs']) {
    include('scripts/' + file);
  }
  return files;
}

async function run(withDesktop) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  assert(major > 22 || (major === 22 && minor >= 4), '核心测试需要 Node.js 22.4 或更新版本');
  let shell;
  if (withDesktop) {
    assert.equal(process.platform, 'darwin', '桌面集成测试需要 macOS');
    const nodeModule = await import('node:module');
    assert.equal(typeof nodeModule.registerHooks, 'function',
      '桌面测试需要支持 module.registerHooks 的 Node.js，建议使用 24 LTS');
    const {resolveTestShell} = await import('./test-shell.cjs');
    shell = resolveTestShell();
  }
  const work = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'recap-public-'));
  try {
    const files = snapshot(work);
    const home = join(work, 'home');
    const temp = join(work, 'tmp');
    const bin = join(work, 'bin');
    for (const dir of [home, temp, bin]) fs.mkdirSync(dir, {mode: 0o700});
    // No account settings, host variables or preloaded modules are forwarded.
    // The only executable needed for the core checks is this Node binary.
    const env = {
      HOME: home, USERPROFILE: home, TEMP: temp, TMP: temp, TMPDIR: temp,
      LANG: 'en_US.UTF-8', TZ: 'UTC', PATH: bin, RECAP_DISABLE_OS_CLIPBOARD: '1'
    };
    if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
    function node(file, syntax = false, integration = false) {
      const child = spawnSync(process.execPath, syntax ? ['--check', file] : [file], {
        cwd: work, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
        env: integration ? {...env, CHROME_BIN: shell, PATH: '/usr/bin:/bin'} : env,
        timeout: 120_000
      });
      if (child.status !== 0 && child.stdout) process.stderr.write(child.stdout);
      if (child.error) throw child.error;
      assert.equal(child.status, 0, file + ' 未通过' + (child.signal ? ' (' + child.signal + ')' : ''));
      if (syntax) return;
      const output = child.stdout.trim();
      assert(output, file + ' 未输出验收结果');
      if (output.startsWith('{')) {
        const report = JSON.parse(output);
        if ('modelCalls' in report) assert.equal(report.modelCalls, 0, file + ' 调用了模型');
      }
      console.log(output);
    }
    const scripts = [...files.keys()].filter(file => /\.[cm]?js$/.test(file));
    for (const file of scripts) node(file, true);
    console.log('✓ 插件清单及 ' + scripts.length + ' 个脚本语法检查通过');
    for (const name of withDesktop ? [...core, ...desktop] : core) {
      console.log('\n' + name);
      node('scripts/' + name, false, desktop.includes(name));
    }
    const usageReport = JSON.parse(fs.readFileSync(join(work, 'verification/usage-check.json'), 'utf8'));
    assert(usageReport.passed > 0 && usageReport.passed === usageReport.checks.length && usageReport.modelCalls === 0,
      '分批估算结果不完整');
    for (const [name, bytes] of files) {
      assert(bytes.equals(fs.readFileSync(join(work, name))) && bytes.equals(fs.readFileSync(join(root, name))),
        '测试期间源码发生变化 ' + name);
    }
  } finally {
    fs.rmSync(work, {recursive: true, force: true, maxRetries: 3});
  }
  console.log('\n✓ ' + core.length + ' 组离线测试通过' +
    (withDesktop ? '，另有 ' + desktop.length + ' 组 macOS 集成测试通过' : ''));
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(usage + '\n默认仅运行离线测试。--desktop 还需要 macOS 和经签名校验的 chrome-headless-shell。');
} else if (args.length > 1 || (args.length && args[0] !== '--desktop')) {
  console.error(usage);
  process.exitCode = 2;
} else {
  await run(args[0] === '--desktop');
}
