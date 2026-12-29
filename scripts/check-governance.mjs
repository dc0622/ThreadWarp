#!/usr/bin/env node
// Machine-enforced governance gate: doc unit budgets, slop/temporal-drift guard,
// .agents/notes lifecycle & 4-section anatomy, relative links, and runtime bundle purity.
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, posix, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fs.realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const CATEGORIES = new Set(['architecture', 'bridge', 'engine', 'privacy', 'ui', 'release', 'process']);
const NOTE_NAME = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*\.md$/;
const SLOP_TEMPORAL = /(?:以前|此前|之前曾|原本是|原来是|不再使用|现已改为|改名为|历史上曾经)/u;

function stripCodeAndComments(md) {
  return md
    .replace(/(?:^|\n) {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[ \t]*(?=\n|$)|$)/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/`[^`\n]+`/g, '');
}

function countUnits(md) {
  const clean = md.replace(/<!--[\s\S]*?-->/g, '');
  const cjk = (clean.match(/[\u3400-\u9fff\uf900-\ufaff]/gu) || []).length;
  const words = (clean.match(/[A-Za-z0-9_./:-]+/g) || []).length;
  return cjk + words;
}

function walkFiles(dir, predicate = () => true, rootDir = ROOT, onFail = () => {}) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  if (fs.realpathSync(dir) !== dir) {
    onFail(`发现符号链接：${relative(rootDir, dir)}`);
    return out;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store') continue;
    const full = resolve(dir, entry.name);
    if (entry.isSymbolicLink()) {
      onFail(`发现符号链接：${relative(rootDir, full)}`);
      continue;
    }
    if (entry.isDirectory()) out.push(...walkFiles(full, predicate, rootDir, onFail));
    else if (entry.isFile() && predicate(full)) out.push(full);
  }
  return out.sort();
}

function checkRelativeLinks(rootDir, relPath, content, onFail) {
  const clean = stripCodeAndComments(content);
  const baseDir = posix.dirname(relPath);
  for (const m of clean.matchAll(/!?\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) {
    const raw = (m[1] || m[2] || '').trim();
    if (!raw || raw.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
    const [targetPath] = raw.split(/[?#]/);
    if (!targetPath) continue;
    let decoded = targetPath;
    try { decoded = decodeURIComponent(targetPath); } catch { onFail(`${relPath} 含无效 URL 转义链接：${raw}`); continue; }
    const norm = posix.normalize(posix.join(baseDir, decoded));
    if (norm.startsWith('..') || !fs.existsSync(resolve(rootDir, norm))) {
      onFail(`${relPath} 存在无效本地链接：${raw}`);
    }
  }
}

function validateRepo(rootDir) {
  const errors = [];
  const fail = (msg) => errors.push(msg);
  const relPath = (file) => relative(rootDir, file).split(sep).join('/');

  // 1. Runtime bundle purity: no AGENTS.md or .agents/ inside plugin/ or plugin-files.json.
  const readJson = (rel) => {
    const file = resolve(rootDir, rel);
    if (fs.realpathSync(file) !== file) throw new Error(`清单路径包含符号链接：${rel}`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  };
  const pluginFiles = readJson('scripts/plugin-files.json');
  const governanceFile = /(?:^|\/)(?:AGENTS\.md$|\.agents(?:\/|$))/i;
  for (const rel of pluginFiles) {
    if (governanceFile.test(rel)) {
      fail(`运行时白名单 plugin-files.json 不得包含开发治理文件：${rel}`);
    }
  }
  const runtime = walkFiles(resolve(rootDir, 'plugin'), () => true, rootDir, fail);
  for (const file of runtime) {
    const rel = relPath(file);
    if (governanceFile.test(rel)) {
      fail(`运行时目录 plugin/ 不得包含开发治理文件：${rel}`);
    }
  }

  // 2. Read each document once. Named budgets are also the public document
  // inventory used by package-source.py. Defaults still apply to new drafts.
  const { files, defaults } = readJson('scripts/doc-budgets.json');
  const rules = ['AGENTS.md', 'scripts/AGENTS.md', 'docs/AGENTS.md', '.agents/notes/AGENTS.md'];
  for (const rel of rules) {
    if (!Object.hasOwn(files, rel)) fail(`缺少治理文档预算：${rel}`);
  }
  for (const [key, value] of [...Object.entries(files), ...Object.entries(defaults)]) {
    if (!Number.isSafeInteger(value) || value < 1) fail(`预算值无效：${key}`);
  }
  const markdown = (dir) => walkFiles(dir, (p) => p.endsWith('.md'), rootDir, fail).map(relPath);
  const docsMd = new Set(markdown(resolve(rootDir, 'docs')));
  for (const rel of Object.keys(files)) {
    if (!rules.includes(rel) && !docsMd.has(rel)) fail(`预算路径无效或文档缺失：${rel}`);
  }
  let budgetedDocs = 0;
  function readDoc(rel) {
    const full = resolve(rootDir, rel);
    if (!fs.existsSync(full) || fs.realpathSync(full) !== full || !fs.statSync(full).isFile()) {
      fail(`缺少治理文档或路径包含链接：${rel}`);
      return '';
    }
    const text = fs.readFileSync(full, 'utf8').replace(/\r\n?/g, '\n');
    const named = Object.hasOwn(files, rel);
    const limit = named ? files[rel] : Object.entries(defaults).find(([prefix]) => rel.startsWith(prefix))?.[1];
    if (limit !== undefined) {
      const units = countUnits(text);
      budgetedDocs++;
      if (units > limit) fail(`${rel} 超出${named ? '' : '默认'}字数预算（${units} > ${limit}）。请精简或拆分。`);
    }
    checkRelativeLinks(rootDir, rel, text, fail);
    return text;
  }

  // 3. Current architecture and recipes describe present behavior.
  for (const rel of new Set([...rules, ...docsMd])) {
    const text = readDoc(rel);
    const isTruthDoc = rel === 'docs/architecture.md' || rel.startsWith('docs/subsystems/') || rel.startsWith('docs/cookbook/');
    if (isTruthDoc) {
      const clean = stripCodeAndComments(text);
      const hit = SLOP_TEMPORAL.exec(clean);
      if (hit) {
        fail(`${rel} 包含历史变迁表述「${hit[0]}」；现状文档只写当前事实，历史取舍请移至 .agents/notes/ 或 CHANGELOG.md。`);
      }
    }
  }

  // 4. .agents/notes/ lifecycle, directory discipline, and 4-section anatomy.
  const notesRoot = resolve(rootDir, '.agents/notes');
  let implementedCount = 0;
  const publishedNotes = new Set();
  if (!Object.hasOwn(defaults, '.agents/notes/')) fail('缺少决策笔记默认预算');
  if (!fs.existsSync(notesRoot) || fs.realpathSync(notesRoot) !== notesRoot) {
    fail('缺少 .agents/notes/ 目录');
  } else {
    const allowedTop = new Set(['AGENTS.md', 'proposed', 'implemented', 'archived']);
    for (const entry of fs.readdirSync(notesRoot, { withFileTypes: true })) {
      if (entry.name === '.DS_Store') continue;
      if (!allowedTop.has(entry.name)) {
        fail(`.agents/notes/ 顶层仅允许 AGENTS.md、proposed/、implemented/、archived/，发现：${entry.name}`);
      }
    }
    const allNotes = markdown(notesRoot);
    for (const rel of allNotes) {
      if (/^\.agents\/notes\/(?:implemented|archived)\//.test(rel)) publishedNotes.add(rel);
    }
    for (const rel of allNotes) {
      if (rel === '.agents/notes/AGENTS.md') continue;
      const base = posix.basename(rel);
      if (/^(?:INDEX|README)\.md$/i.test(base)) {
        fail(`严禁在 .agents/notes/ 内创建全局索引文件：${rel}`);
        continue;
      }
      const parts = rel.split('/');
      const stage = parts[2];
      if (stage === 'proposed') {
        if (parts.length !== 4 || !NOTE_NAME.test(base)) {
          fail(`proposed 笔记路径或命名不合法（需 YYYY-MM-DD-slug.md）：${rel}`);
        }
      } else if (stage === 'implemented' || stage === 'archived') {
        if (parts.length !== 5 || !CATEGORIES.has(parts[3]) || !NOTE_NAME.test(base)) {
          fail(`${stage} 笔记需位于闭合分类目录且命名符合 YYYY-MM-DD-slug.md：${rel}`);
        }
        if (stage === 'implemented') implementedCount++;
      } else {
        fail(`未知笔记目录：${rel}`);
        continue;
      }
      const text = readDoc(rel);
      if (!/^#\s+Agent Note:\s+\S+/m.test(text)) fail(`${rel} 缺少标准标题「# Agent Note: ...」`);
      const statusMatch = /^Status:\s*(proposed|implemented|archived)\s*$/m.exec(text);
      if (!statusMatch || statusMatch[1] !== stage) {
        fail(`${rel} 的 Status 字段必须与目录一致（期望 Status: ${stage}）`);
      }
      for (const heading of ['## Problem', '## Decision', '## Alternatives considered', '## Consequences']) {
        if (!new RegExp('^' + heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'm').test(text)) {
          fail(`${rel} 缺少必填小节「${heading}」`);
        }
      }
      const altSection = text.split(/^## Alternatives considered\s*$/m)[1]?.split(/^## /m)[0] || '';
      if (!/(?:最强理由|Strongest case)/i.test(altSection) || !/(?:为何被否|Why rejected)/i.test(altSection)) {
        fail(`${rel} 的 Alternatives considered 必须写清每个备选方案的「最强理由」和「为何被否」`);
      }
      const consSection = text.split(/^## Consequences\s*$/m)[1]?.split(/^## /m)[0] || '';
      if (!/(?:收益|Benefit)/i.test(consSection) || !/(?:代价|Cost|Tradeoff)/i.test(consSection)) {
        fail(`${rel} 的 Consequences 必须同时写清「收益」与「代价」`);
      }
      if (stage === 'implemented') {
        const clean = stripCodeAndComments(text);
        if (/^##\s+(?:Proposal|Plan|计划|待定)(?:\s|$)/im.test(clean) || /\bTODO\b/.test(clean)) {
          fail(`${rel} 为已落地笔记，禁止残留 Proposal/Plan/计划 或 TODO`);
        }
      }
      if (stage === 'archived') {
        const sup = /^Superseded-by:\s*(\S+)\s*$/m.exec(text);
        if (!sup || sup[1] === rel || !publishedNotes.has(sup[1])) {
          fail(`${rel} 为已归档笔记，必须用 Superseded-by: 指向现存新笔记`);
        }
      }
    }
    if (implementedCount < 1) fail('.agents/notes/implemented/ 至少应包含 1 篇已落地决策笔记');
  }

  // 5. Verify any `// Note: ... .agents/notes/...` code references point to real notes.
  let noteRefs = 0;
  const scripts = walkFiles(resolve(rootDir, 'scripts'), () => true, rootDir, fail);
  for (const file of [...runtime, ...scripts]) {
    if (!/\.[cm]?js$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\/\/\s*Note:[^\n]*?(\.agents\/notes\/[^\s)'"`]+\.md)/g)) {
      noteRefs++;
      if (!publishedNotes.has(m[1])) {
        fail(`${relative(rootDir, file)} 的 // Note 指向不存在的笔记或未分发的提案：${m[1]}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    budgetedDocs,
    truthDocsChecked: docsMd.size,
    implementedNotes: implementedCount,
    codeNoteRefs: noteRefs,
    runtimeBundlePure: !errors.some((e) => e.includes('运行时')),
  };
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(resolve(fs.realpathSync(tmpdir()), 'threadwarp-gov-'));
  try {
    const put = (rel, text) => {
      const p = resolve(tmp, rel);
      fs.mkdirSync(dirname(p), { recursive: true });
      fs.writeFileSync(p, text);
    };
    put('scripts/plugin-files.json', '["plugin.json","AGENTS.md"]');
    put('plugin/AGENTS.md', '# bad');
    put('scripts/doc-budgets.json', JSON.stringify({
      files: {
        'AGENTS.md': 5, 'docs/AGENTS.md': 50, 'scripts/AGENTS.md': 50, '.agents/notes/AGENTS.md': 50,
        'docs/architecture.md': 500, '../external.md': 1, 'docs/invalid.md': 'none',
      },
      defaults: { '.agents/notes/': 1500, 'docs/cookbook/': 1 },
    }));
    put('docs/invalid.md', '# Invalid budget');
    put('docs/cookbook/extra.md', '测试默认预算');
    put('.agents/notes/archived/ui/2026-12-29-old.md', 'Status: archived\nSuperseded-by: .agents/notes/AGENTS.md\n');
    put('.agents/notes/AGENTS.md', '# Rules');
    put('docs/AGENTS.md', '# Rules');
    put('scripts/AGENTS.md', '# Rules');
    put('AGENTS.md', '一二三四五六七八九十');
    put('docs/architecture.md', '这里以前是旧架构，见 [坏链](missing.md)。');
    put('.agents/notes/INDEX.md', '# forbidden');
    put('.agents/notes/implemented/ui/2026-12-29-bad.md', '# Agent Note: Bad\n\nStatus: implemented\n\n## Problem\nx\n\n## Decision\nx\n\n## Alternatives considered\nx\n\n## Consequences\nx\n\n## 计划\n待做\n');
    put('scripts/demo.mjs', '// ' + 'Note: broken -> ' + '.agents/notes/implemented/ui/2026-12-29-missing.md\n');
    const res = validateRepo(tmp);
    const mustHit = [
      '不得包含开发治理文件', '超出字数预算', '包含历史变迁表述', '无效本地链接', '全局索引文件',
      '禁止残留 Proposal/Plan/计划', '指向不存在的笔记', '预算路径无效', '预算值无效',
      '超出默认字数预算', '必须用 Superseded-by',
    ];
    for (const token of mustHit) {
      if (!res.errors.some((e) => e.includes(token))) {
        throw new Error(`自测漏检：未拦截「${token}」，实际报错：${JSON.stringify(res.errors)}`);
      }
    }
    console.log(JSON.stringify({ selfTest: 'passed', caughtViolations: res.errors.length }));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv.includes('--self-test')) {
  runSelfTest();
  process.exit(0);
}

const report = validateRepo(ROOT);
if (!report.ok) {
  console.error('治理检查失败：');
  for (const e of report.errors) console.error('  ✗ ' + e);
  process.exit(1);
}
const { errors: _ignored, ...summary } = report;
console.log(JSON.stringify(summary));
