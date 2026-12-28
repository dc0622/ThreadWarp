'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const defaultBin = path.resolve(__dirname, '../.work/test-runtime',
  'chrome-headless-shell-mac-' + process.arch, 'chrome-headless-shell');

function resolveTestShell(requested = process.env.CHROME_BIN ?? defaultBin) {
  if (typeof requested !== 'string' || !path.isAbsolute(requested))
    throw Error('CHROME_BIN 必须是独立 chrome-headless-shell 的绝对路径。');
  let bin;
  try {
    bin = fs.realpathSync(requested);
    if (path.basename(bin) !== 'chrome-headless-shell' || !fs.statSync(bin).isFile())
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
