'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');

// Chrome for Testing 159.0.8154.112, win64. The workflow pins the ZIP
// separately. Only this standalone executable may use the Windows path.
const windowsShellSha256 = '3447dd83b710b350a045daa0590ad126d1923840b6907d3e19b4965982e20c41';

const defaultBin = path.resolve(__dirname, '../.work/test-runtime',
  'chrome-headless-shell-mac-' + process.arch, 'chrome-headless-shell');

function resolveTestShell(requested = process.env.CHROME_BIN ?? defaultBin) {
  if (typeof requested !== 'string' || !path.isAbsolute(requested))
    throw Error('CHROME_BIN 必须是独立 chrome-headless-shell 的绝对路径。');
  let bin;
  try {
    bin = fs.realpathSync(requested);
    const expected = process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell';
    if (path.basename(bin) !== expected || !fs.statSync(bin).isFile())
      throw Error('invalid binary');
    fs.accessSync(bin, fs.constants.X_OK);
  } catch {
    throw Error('请提供可执行的 chrome-headless-shell 独立测试程序。不能使用桌面浏览器。');
  }
  if (process.platform === 'darwin') {
    try {
      execFileSync('/usr/bin/codesign', ['--verify', '--strict', bin], {stdio:'pipe', timeout:10000});
    } catch {
      throw Error('chrome-headless-shell 未通过 macOS 代码签名校验，已停止启动。');
    }
  } else if (process.platform === 'win32') {
    if (createHash('sha256').update(fs.readFileSync(bin)).digest('hex') !== windowsShellSha256)
      throw Error('chrome-headless-shell.exe 与已核对的 Chrome for Testing 不匹配，已停止启动。');
  }
  return bin;
}

// Every caller owns a fresh temporary directory. Never reuse a populated
// browser profile, accept a symlink as the profile, or omit --user-data-dir.
function freshProfile(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw Error('缺少独立的临时浏览器目录。');
  const stat = fs.lstatSync(dir, {throwIfNoEntry:false});
  if (!stat) fs.mkdirSync(dir, {mode:0o700});
  else if (!stat.isDirectory() || fs.readdirSync(dir).length) throw Error('拒绝复用已有的浏览器资料。');
  return fs.realpathSync(dir);
}

module.exports = {resolveTestShell, freshProfile};
