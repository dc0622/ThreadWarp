// macOS-only in-UI Enhanced Mode toggle, graceful relaunch worker, and optional
// ~/Applications direct-launch app manager. Only mounted by the authenticated
// native macOS sidecar; never accepts arbitrary paths or commands from the view.
import fs from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const self = fileURLToPath(import.meta.url);
const PLUGIN_ID = 'conversation-recap-sidecar';
const LAUNCHER_NAME = 'Antigravity (ThreadWarp).app';
const LAUNCHER_BUNDLE_ID = 'io.github.dc0622.threadwarp.launcher';
const LAUNCHER_MARKER = '.threadwarp-launcher';
const ALLOWED_BUNDLES = [
  'Antigravity.app',
  'Antigravity Beta.app',
  'Antigravity Canary.app',
  'Antigravity Next.app',
  'Antigravity Insiders.app',
];
const BUNDLE_RE = /^Antigravity(?: (?:Beta|Canary|Next|Insiders))?\.app$/;

const requestIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const OUTCOME_MESSAGES = Object.freeze({
  quit_cancelled: '已取消退出，已停止自动重启。请先保存草稿和工作，准备好后再试。',
  quit_denied: 'macOS 未允许自动退出，已停止重启。请保存草稿并手动按 ⌘Q 退出后重开。',
  quit_failed: '未能确认正常退出请求，已停止自动重启。请保存草稿并手动按 ⌘Q 退出后重开。',
  helper_timeout: '客户端后台进程仍在运行，已停止自动重启。请等待完全退出后手动打开。',
  app_changed: '客户端运行状态已变化，已停止自动重启。请检查当前窗口。',
  preference_failed: '未能保存增强模式偏好，已停止自动重启。请检查本机配置目录，必要时手动打开客户端。',
  quit_timeout: '等待 Antigravity 退出超时（可能有未保存对话框或权限弹窗），未强制关闭。请先保存并手动按 ⌘Q 退出后重试。',
  ps_failed: '无法确认 Antigravity 退出状态，已停止自动重启。请保存草稿后手动按 ⌘Q 退出再重新打开。',
  open_failed: 'Antigravity 已退出但自动重新打开失败，请手动点击应用图标打开。',
});

const myUid = () => process.getuid?.() ?? 0;

export function buildCleanLaunchEnv(homeDir = homedir(), sourceEnv = process.env) {
  const env = {
    HOME: homeDir,
    PATH: '/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin',
    LANG: 'en_US.UTF-8',
  };
  for (const key of ['USER', 'LOGNAME', 'TMPDIR', 'ANTIGRAVITY_USER_DATA_DIR', 'ANTIGRAVITY_CDP_PORT_FILE']) {
    const val = sourceEnv?.[key];
    if (typeof val === 'string' && val.length > 0 && val.length <= 1024 && !val.includes('\0')) {
      env[key] = val;
    }
  }
  return env;
}

function safeDir(path, create = false, mode = 0o700, uid = myUid()) {
  if (create) {
    try { fs.mkdirSync(path, { mode }); }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
  const st = fs.lstatSync(path);
  if (!st.isDirectory() || st.uid !== uid || (st.mode & 0o022)) {
    throw new Error('unsafe_directory');
  }
  return path;
}

function verifySafeHome(homeDir = homedir()) {
  const realHome = fs.realpathSync(homeDir);
  const st = fs.lstatSync(realHome);
  if (!st.isDirectory() || st.uid !== myUid() || (st.mode & 0o022)) {
    throw new Error('unsafe_home');
  }
  return { realHome, uid: st.uid };
}

function resolveSafeAppsDir(homeDir = homedir(), { create = false } = {}) {
  const { realHome, uid } = verifySafeHome(homeDir);
  const appsDir = join(realHome, 'Applications');
  if (create) {
    try { fs.mkdirSync(appsDir, { mode: 0o755 }); }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
  const ast = fs.lstatSync(appsDir);
  if (!ast.isDirectory() || ast.uid !== uid || (ast.mode & 0o022)) {
    throw new Error('unsafe_apps_dir');
  }
  return { realHome, appsDir, uid };
}

function stateRoot(homeDir = homedir(), create = false) {
  const { realHome, uid } = verifySafeHome(homeDir);
  let cur = realHome;
  for (const part of ['Library', 'Application Support', 'ThreadWarp']) {
    cur = safeDir(join(cur, part), create, 0o700, uid);
  }
  return { dir: cur, uid };
}

export function isTrustedAntigravityBundle(bundlePath, { homeDir = homedir() } = {}) {
  if (typeof bundlePath !== 'string' || !bundlePath || bundlePath.includes('\0')) return false;
  const clean = bundlePath.replace(/\/+$/, '');
  const systemRoot = '/Applications/';
  const userRoots = [join(homeDir, 'Applications') + '/'];
  let realHome = '';
  try {
    realHome = fs.realpathSync(homeDir);
    const realApps = join(realHome, 'Applications') + '/';
    if (!userRoots.includes(realApps)) userRoots.push(realApps);
  } catch {}

  let isUserRoot = false;
  let rel = '';
  let rootDir = '';
  if (clean.startsWith(systemRoot)) {
    rel = clean.slice(systemRoot.length);
    rootDir = '/Applications';
  } else {
    const matched = userRoots.find((base) => clean.startsWith(base));
    if (!matched) return false;
    rel = clean.slice(matched.length);
    isUserRoot = true;
  }
  if (!BUNDLE_RE.test(rel)) return false;

  try {
    let expectedUid = myUid();
    if (isUserRoot) {
      const safe = resolveSafeAppsDir(homeDir, { create: false });
      rootDir = safe.appsDir;
      expectedUid = safe.uid;
    } else {
      const rst = fs.lstatSync(rootDir);
      if (!rst.isDirectory() || (rst.mode & 0o002)) return false;
    }
    const target = join(rootDir, rel);
    const checkDir = (dir) => {
      const st = fs.lstatSync(dir);
      if (!st.isDirectory()) return false;
      if (isUserRoot) return st.uid === expectedUid && !(st.mode & 0o022);
      return !(st.mode & 0o002);
    };
    for (const dir of [target, join(target, 'Contents'), join(target, 'Contents', 'MacOS')]) {
      if (!checkDir(dir)) return false;
    }
    for (const binName of ['Antigravity', 'Electron']) {
      try {
        const bin = join(target, 'Contents', 'MacOS', binName);
        const bst = fs.lstatSync(bin, { throwIfNoEntry: false });
        if (!bst || !bst.isFile()) continue;
        if (isUserRoot && (bst.uid !== expectedUid || (bst.mode & 0o022))) continue;
        if (!isUserRoot && (bst.mode & 0o002)) continue;
        fs.accessSync(bin, fs.constants.X_OK);
        return true;
      } catch {}
    }
    return false;
  } catch {
    return false;
  }
}

export function findAntigravityBundle({ homeDir = homedir(), execPath = process.execPath } = {}) {
  // Prefer the exact Antigravity bundle currently hosting this sidecar (e.g. Beta/Canary).
  if (typeof execPath === 'string') {
    const idx = execPath.indexOf('.app/');
    if (idx > 0) {
      const hosting = execPath.slice(0, idx + 4);
      if (isTrustedAntigravityBundle(hosting, { homeDir })) return hosting;
      // Never ask a different installed channel to quit on this one's behalf.
      if (basename(hosting).startsWith('Antigravity')) return '';
    }
  }
  const roots = ['/Applications'];
  try {
    roots.push(resolveSafeAppsDir(homeDir, { create: false }).appsDir);
  } catch {}
  for (const root of roots) {
    for (const name of ALLOWED_BUNDLES) {
      const candidate = join(root, name);
      if (isTrustedAntigravityBundle(candidate, { homeDir })) return candidate;
    }
  }
  return '';
}

function appDisplayName(bundlePath) {
  return bundlePath ? basename(bundlePath, '.app') : '';
}

function readLauncherMarker(appDir, expectedUid = myUid()) {
  let fd;
  try {
    const appSt = fs.lstatSync(appDir);
    if (!appSt.isDirectory() || appSt.uid !== expectedUid) return null;
    const contentsDir = join(appDir, 'Contents');
    const contentsSt = fs.lstatSync(contentsDir);
    if (!contentsSt.isDirectory() || contentsSt.uid !== expectedUid) return null;
    const markerPath = join(contentsDir, LAUNCHER_MARKER);
    const st = fs.lstatSync(markerPath);
    if (!st.isFile() || st.uid !== expectedUid || st.nlink !== 1 || (st.mode & 0o077) || st.size <= 0 || st.size > 4096) {
      return null;
    }
    fd = fs.openSync(markerPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.uid !== expectedUid || (fst.mode & 0o077) || fst.ino !== st.ino || fst.dev !== st.dev || fst.size !== st.size) {
      return null;
    }
    const buf = Buffer.alloc(st.size);
    if (fs.readSync(fd, buf, 0, st.size, 0) !== st.size) return null;
    const parsed = JSON.parse(buf.toString('utf8'));
    return parsed?.managedBy === PLUGIN_ID ? parsed : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

export function directLauncherStatus({ homeDir = homedir() } = {}) {
  try {
    const { appsDir, uid } = resolveSafeAppsDir(homeDir, { create: false });
    const target = join(appsDir, LAUNCHER_NAME);
    const st = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!st) return { exists: false, managed: false, name: LAUNCHER_NAME };
    if (!st.isDirectory()) return { exists: true, managed: false, name: LAUNCHER_NAME };
    const marker = readLauncherMarker(target, uid);
    return { exists: true, managed: Boolean(marker), name: LAUNCHER_NAME };
  } catch {
    return { exists: false, managed: false, name: LAUNCHER_NAME };
  }
}

const shellSingleQuote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

function readIconBytesNoFollow(filePath) {
  let fd;
  try {
    const st = fs.lstatSync(filePath);
    if (!st.isFile() || st.size <= 0 || st.size > 16 * 1024 * 1024) return null;
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.ino !== st.ino || fst.dev !== st.dev || fst.size !== st.size) return null;
    const buf = Buffer.alloc(st.size);
    return fs.readSync(fd, buf, 0, st.size, 0) === st.size ? buf : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

function readAppIconBytes(bundlePath) {
  try {
    const resDir = join(bundlePath, 'Contents', 'Resources');
    if (!fs.lstatSync(resDir).isDirectory()) return null;
    // Prefer CFBundleIconFile declared in Info.plist before falling back to scanning .icns.
    const declared = readPlistString(bundlePath, 'CFBundleIconFile');
    if (declared && !declared.includes('/') && !declared.includes('..') && !declared.includes('\0')) {
      const fileName = declared.endsWith('.icns') ? declared : `${declared}.icns`;
      const bytes = readIconBytesNoFollow(join(resDir, fileName));
      if (bytes) return bytes;
    }
    const entries = fs.readdirSync(resDir).filter((n) => n.endsWith('.icns')).sort();
    for (const name of entries) {
      const bytes = readIconBytesNoFollow(join(resDir, name));
      if (bytes) return bytes;
    }
  } catch {}
  return null;
}

function readPlistString(appPath, key) {
  try {
    const plist = join(appPath, 'Contents', 'Info.plist');
    const st = fs.lstatSync(plist);
    if (!st.isFile() || st.size <= 0 || st.size > 512 * 1024) return '';
    try {
      const raw = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist], {
        encoding: 'utf8',
        timeout: 2500,
        maxBuffer: 512 * 1024,
        env: buildCleanLaunchEnv(),
      });
      const parsed = JSON.parse(raw);
      const val = parsed?.[key];
      if (typeof val === 'string') return val.trim();
    } catch {}
    // Fallback for XML Info.plist (cross-platform / offline tests without plutil).
    const xml = fs.readFileSync(plist, 'utf8');
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`<key>\\s*${escaped}\\s*</key>\\s*<string>([^<]+)</string>`).exec(xml);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

export function installDirectLauncher({ homeDir = homedir(), appPath = '' } = {}) {
  const resolvedApp = appPath || findAntigravityBundle({ homeDir });
  if (!isTrustedAntigravityBundle(resolvedApp, { homeDir })) {
    return { ok: false, error: '未在「应用程序」文件夹找到受支持的 Antigravity。' };
  }
  let appsDir;
  let uid;
  try {
    ({ appsDir, uid } = resolveSafeAppsDir(homeDir, { create: true }));
  } catch {
    return { ok: false, error: '无法验证个人「应用程序」目录权限，已取消创建直启图标。' };
  }

  const dest = join(appsDir, LAUNCHER_NAME);
  let existing;
  try {
    existing = fs.lstatSync(dest, { throwIfNoEntry: false });
  } catch {
    return { ok: false, error: '无法访问个人「应用程序」目录中的目标路径。' };
  }
  if (existing) {
    if (!existing.isDirectory() || !readLauncherMarker(dest, uid)) {
      return { ok: false, error: '已存在同名的非 ThreadWarp 应用，为避免误覆盖已停止。' };
    }
  }

  const stage = join(appsDir, `.threadwarp-launcher-${randomUUID()}`);
  const backup = existing ? join(appsDir, `.threadwarp-launcher-old-${randomUUID()}`) : '';
  let movedExisting = false;
  try {
    const macosDir = join(stage, 'Contents', 'MacOS');
    const resDir = join(stage, 'Contents', 'Resources');
    fs.mkdirSync(macosDir, { recursive: true, mode: 0o755 });
    fs.mkdirSync(resDir, { recursive: true, mode: 0o755 });

    const iconBytes = readAppIconBytes(resolvedApp);
    if (iconBytes) {
      fs.writeFileSync(join(resDir, 'app.icns'), iconBytes, { flag: 'wx', mode: 0o644 });
    }

    const plist = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0"><dict>',
      '  <key>CFBundleDevelopmentRegion</key><string>zh_CN</string>',
      '  <key>CFBundleExecutable</key><string>launch</string>',
      `  <key>CFBundleIdentifier</key><string>${LAUNCHER_BUNDLE_ID}</string>`,
      '  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>',
      '  <key>CFBundleName</key><string>Antigravity (ThreadWarp)</string>',
      '  <key>CFBundlePackageType</key><string>APPL</string>',
      '  <key>CFBundleShortVersionString</key><string>1.0</string>',
      '  <key>CFBundleVersion</key><string>1</string>',
      iconBytes ? '  <key>CFBundleIconFile</key><string>app.icns</string>' : '',
      '  <key>LSUIElement</key><true/>',
      '</dict></plist>',
      '',
    ].filter(Boolean).join('\n');
    fs.writeFileSync(join(stage, 'Contents', 'Info.plist'), plist, { flag: 'wx', mode: 0o644 });

    const launcherScript = [
      '#!/bin/zsh -f',
      'set -eu',
      `APP=${shellSingleQuote(resolvedApp)}`,
      'if [[ ! -d "$APP" ]]; then',
      '  /usr/bin/osascript -e \'display alert "未找到 Antigravity" message "请确认 Antigravity 已安装在应用程序目录。"\' >/dev/null 2>&1 || true',
      '  exit 1',
      'fi',
      'PREFIX="$APP/Contents/MacOS/"',
      'if /bin/ps -axo uid=,comm= 2>/dev/null | /usr/bin/awk -v u="$(/usr/bin/id -u)" -v p="$PREFIX" \'$1 == u { sub(/^[[:space:]]*[0-9]+[[:space:]]+/, ""); if (index($0, p) == 1) found=1 } END { exit(found ? 0 : 1) }\'; then',
      '  /usr/bin/osascript -e \'display alert "Antigravity 已在运行" message "直接打开不会为已运行窗口开启调试接口。请在 ThreadWarp 侧栏顶部点「增强模式」一键切换，或先按 ⌘Q 完全退出后再使用此图标。"\' >/dev/null 2>&1 || true',
      '  exit 0',
      'fi',
      'unset ELECTRON_RUN_AS_NODE ELECTRON_NO_ASAR NODE_OPTIONS',
      'exec /usr/bin/open -a "$APP" --args --remote-debugging-address=127.0.0.1 --remote-debugging-port=0',
      '',
    ].join('\n');
    fs.writeFileSync(join(macosDir, 'launch'), launcherScript, { flag: 'wx', mode: 0o755 });

    const marker = JSON.stringify({
      managedBy: PLUGIN_ID,
      appName: appDisplayName(resolvedApp),
      createdAt: new Date().toISOString(),
    }) + '\n';
    fs.writeFileSync(join(stage, 'Contents', LAUNCHER_MARKER), marker, { flag: 'wx', mode: 0o600 });

    if (backup) {
      fs.renameSync(dest, backup);
      movedExisting = true;
    }
    fs.renameSync(stage, dest);
    if (backup) {
      try { fs.rmSync(backup, { recursive: true, force: true }); } catch {}
    }
    return { ok: true, launcher: directLauncherStatus({ homeDir }) };
  } catch {
    if (movedExisting && backup) {
      try {
        if (!fs.lstatSync(dest, { throwIfNoEntry: false })) fs.renameSync(backup, dest);
      } catch {}
    }
    try { fs.rmSync(stage, { recursive: true, force: true }); } catch {}
    return { ok: false, error: '创建直启图标失败，请检查个人「应用程序」目录权限。' };
  }
}

export function removeDirectLauncher({ homeDir = homedir() } = {}) {
  let appsDir;
  let uid;
  try {
    ({ appsDir, uid } = resolveSafeAppsDir(homeDir, { create: false }));
  } catch {
    return { ok: true, removed: false, launcher: directLauncherStatus({ homeDir }) };
  }
  const dest = join(appsDir, LAUNCHER_NAME);
  let st;
  try {
    st = fs.lstatSync(dest, { throwIfNoEntry: false });
  } catch {
    return { ok: false, error: '无法访问直启图标目录，请检查权限。' };
  }
  if (!st) return { ok: true, removed: false, launcher: directLauncherStatus({ homeDir }) };
  if (!st.isDirectory() || !readLauncherMarker(dest, uid)) {
    return { ok: false, error: '目标不是由 ThreadWarp 创建的直启图标，已拒绝删除。' };
  }
  try {
    fs.rmSync(dest, { recursive: true, force: true });
    return { ok: true, removed: true, launcher: directLauncherStatus({ homeDir }) };
  } catch {
    return { ok: false, error: '删除直启图标失败，请检查目录权限。' };
  }
}

export function readEnhancedPreference(homeDir = homedir()) {
  let fd;
  try {
    const { dir, uid } = stateRoot(homeDir, false);
    const file = join(dir, 'enhanced-prefs.json');
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.uid !== uid || st.nlink !== 1 || (st.mode & 0o077) || st.size <= 0 || st.size > 1024) {
      return { enabled: false, explicit: false };
    }
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.uid !== uid || (fst.mode & 0o077) || fst.ino !== st.ino || fst.dev !== st.dev || fst.size !== st.size) {
      return { enabled: false, explicit: false };
    }
    const buf = Buffer.alloc(st.size);
    if (fs.readSync(fd, buf, 0, st.size, 0) !== st.size) return { enabled: false, explicit: false };
    const parsed = JSON.parse(buf.toString('utf8'));
    if (typeof parsed?.enabled !== 'boolean') return { enabled: false, explicit: false };
    return { enabled: parsed.enabled, explicit: true };
  } catch (err) {
    // A missing preference preserves the pre-toggle default. An unreadable
    // preference may contain an explicit OFF and must not enable the bridge.
    return { enabled: err.code === 'ENOENT', explicit: false };
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

function preferenceTarget(homeDir) {
  const { dir, uid } = stateRoot(homeDir, true);
  const file = join(dir, 'enhanced-prefs.json');
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (st && (!st.isFile() || st.uid !== uid || st.nlink !== 1)) throw Error('invalid_preference');
  fs.accessSync(dir, fs.constants.W_OK);
  return { dir, file };
}

export function writeEnhancedPreference(homeDir, enabled) {
  let stage = '';
  try {
    const { dir, file } = preferenceTarget(homeDir);
    stage = join(dir, `.enhanced-prefs.${randomUUID()}.tmp`);
    fs.writeFileSync(stage, JSON.stringify({ enabled: Boolean(enabled), updatedAt: Date.now() }) + '\n', {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    });
    fs.renameSync(stage, file);
    stage = '';
    return true;
  } catch {
    return false;
  } finally {
    if (stage) try { fs.unlinkSync(stage); } catch {}
  }
}

export function readLastOutcome(homeDir = homedir()) {
  let fd;
  try {
    const { dir, uid } = stateRoot(homeDir, false);
    const file = join(dir, 'enhanced-state.json');
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.uid !== uid || st.nlink !== 1 || (st.mode & 0o077) || st.size <= 0 || st.size > 2048) {
      return null;
    }
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.uid !== uid || (fst.mode & 0o077) || fst.ino !== st.ino || fst.dev !== st.dev || fst.size !== st.size) {
      return null;
    }
    const buf = Buffer.alloc(st.size);
    if (fs.readSync(fd, buf, 0, st.size, 0) !== st.size) return null;
    const parsed = JSON.parse(buf.toString('utf8'));
    if (typeof parsed?.ok !== 'boolean' || !['on', 'off'].includes(parsed.mode) || !Number.isFinite(parsed.at)) {
      return null;
    }
    const age = Date.now() - parsed.at;
    if (age < -1000 || age > (parsed.ok ? 5 : 1440) * 60 * 1000) return null;
    const requestId = typeof parsed.requestId === 'string' && requestIdPattern.test(parsed.requestId) ? parsed.requestId : '';
    if (parsed.ok) {
      return { ok: true, mode: parsed.mode, at: parsed.at, requestId, code: '', error: '' };
    }
    if (typeof parsed.code !== 'string' || !Object.hasOwn(OUTCOME_MESSAGES, parsed.code)) return null;
    return {
      ok: false,
      mode: parsed.mode,
      requestId,
      at: parsed.at,
      code: parsed.code,
      error: OUTCOME_MESSAGES[parsed.code],
    };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

function writeOutcome(homeDir, record) {
  let stage = '';
  try {
    const { dir } = stateRoot(homeDir, true);
    const file = join(dir, 'enhanced-state.json');
    stage = join(dir, `.enhanced-state.${randomUUID()}.tmp`);
    const safeRecord = {
      ok: Boolean(record.ok),
      requestId: requestIdPattern.test(record.requestId) ? record.requestId : '',
      mode: record.mode === 'on' ? 'on' : 'off',
      at: Number.isFinite(record.at) ? record.at : Date.now(),
      code: !record.ok && Object.hasOwn(OUTCOME_MESSAGES, record.code) ? record.code : '',
    };
    fs.writeFileSync(stage, JSON.stringify(safeRecord) + '\n', { flag: 'wx', mode: 0o600, flush: true });
    fs.renameSync(stage, file);
    stage = '';
  } catch {
  } finally {
    if (stage) try { fs.unlinkSync(stage); } catch {}
  }
}

function lockPathFor(homeDir) {
  const { dir, uid } = stateRoot(homeDir, true);
  const lock = join(dir, '.enhanced.lock');
  try { fs.writeFileSync(lock, '', { mode: 0o600, flag: 'wx' }); }
  catch (err) { if (err.code !== 'EEXIST') throw err; }
  const st = fs.lstatSync(lock);
  if (!st.isFile() || st.uid !== uid || st.nlink !== 1 || (st.mode & 0o077)) {
    throw new Error('unsafe_lock');
  }
  return lock;
}

function awaitSpawnSettle(child, settleMs = 150) {
  return new Promise((resolveSettle) => {
    if (!child || typeof child.once !== 'function') {
      resolveSettle({ ok: true });
      return;
    }
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.removeListener?.('error', onError);
      child.removeListener?.('exit', onExit);
      resolveSettle(result);
    };
    const onError = () => finish({ ok: false, reason: 'spawn_error' });
    const onExit = (code) => {
      if (code === 75) finish({ ok: false, reason: 'locked' });
      else if (code === 0) finish({ ok: true });
      else finish({ ok: false, reason: 'early_exit' });
    };
    const timer = setTimeout(() => finish({ ok: true }), settleMs);
    child.once('error', onError);
    child.once('exit', onExit);
  });
}

export function createEnhancedController({
  desktop = null,
  conversationId = '',
  platform = process.platform,
  homeDir = homedir(),
  execPath = process.execPath,
  selfPath = self,
  spawnFn = spawn,
  bundleFinder = findAntigravityBundle,
  launcherStatusFn = directLauncherStatus,
  installLauncherFn = installDirectLauncher,
  removeLauncherFn = removeDirectLauncher,
  settleMs = 150,
} = {}) {
  function snapshot(portAvailableOverride = null) {
    if (platform !== 'darwin') {
      return {
        ok: true,
        supported: false,
        enabled: false,
        active: false,
        portAvailable: false,
        connected: false,
        retired: false,
        retiredVersion: '',
        reason: 'unsupported_platform',
        appName: '',
        launcher: { exists: false, managed: false, name: LAUNCHER_NAME },
        lastOutcome: null,
      };
    }
    const pref = readEnhancedPreference(homeDir);
    const conv = typeof conversationId === 'string' && conversationId ? conversationId : undefined;
    const st = desktop?.status?.(conv) || { available: false, connected: false };
    const reason = desktop?.reason?.(conv) || (st.available ? 'ok' : pref.enabled ? 'no_devtools_port' : 'disabled_by_user');
    const retired = Boolean(st.retiredVersion || reason === 'retired');
    const portAvailable = typeof portAvailableOverride === 'boolean'
      ? portAvailableOverride
      : Boolean(st.available);
    const active = Boolean(pref.enabled && portAvailable && st.available && st.connected && !retired);
    const appPath = bundleFinder({ homeDir, execPath });
    return {
      ok: true,
      supported: Boolean(appPath),
      enabled: pref.enabled,
      active,
      portAvailable,
      connected: Boolean(active && st.connected),
      retired,
      retiredVersion: typeof st.retiredVersion === 'string' ? st.retiredVersion : '',
      reason,
      appName: appDisplayName(appPath),
      launcher: launcherStatusFn({ homeDir }),
      lastOutcome: readLastOutcome(homeDir),
    };
  }

  async function probePortLive(fresh = false) {
    if (platform !== 'darwin') return false;
    const st = desktop?.status?.(conversationId || undefined);
    if (!fresh && st?.available) return true;
    if (typeof desktop?.probePort === 'function') {
      try { return Boolean(await desktop.probePort({ fresh })); } catch { return false; }
    }
    return Boolean(st?.available);
  }

  async function refreshDesktopIfNeeded(force = false) {
    if (platform !== 'darwin') return;
    const pref = readEnhancedPreference(homeDir);
    desktop?.setEnabled?.(pref.enabled);
    if (!pref.enabled || typeof desktop?.renew !== 'function') return;
    if (!force) {
      const cur = desktop?.status?.(conversationId || undefined);
      if (cur?.available || cur?.retiredVersion) return;
    }
    try { await desktop.renew(); } catch {}
  }

  async function switchImmediately(enabled) {
    const previous = readEnhancedPreference(homeDir);
    if (!writeEnhancedPreference(homeDir, enabled)) {
      return { ok: false, error: '无法保存增强模式开关设置，请检查本机目录权限。' };
    }
    desktop?.setEnabled?.(enabled);
    if (enabled) {
      try { await desktop?.renew?.(); } catch {}
    }
    let cur = snapshot(await probePortLive());
    if (cur.enabled !== enabled) {
      desktop?.setEnabled?.(cur.enabled);
      return { ok: false, error: '其他窗口已更改增强模式设置，请重新查看当前状态。' };
    }
    const needsRestart = enabled && (cur.retired || !cur.portAvailable);
    if (needsRestart && !previous.enabled) {
      desktop?.setEnabled?.(false);
      if (!writeEnhancedPreference(homeDir, false)) {
        return { ok: false, error: '无法恢复原来的关闭偏好，请检查目录权限并重新关闭增强模式。' };
      }
      cur = snapshot(cur.portAvailable);
    }
    const message = !enabled ? '已关闭 ThreadWarp 增强模式（无需重启），后续重启也会保持关闭。'
      : cur.retired ? '插件已换版，请重启一次 Antigravity 加载新版。'
      : needsRestart ? '未检测到本机调试端口，需重启一次客户端。'
      : cur.connected ? '已开启增强模式，当前会话已连接（无需重启）。'
      : '已开启增强模式，调试端口就绪，当前会话尚未连接。';
    return { ...cur, instant: !needsRestart, needsRestart, message };
  }

  async function handle(raw = {}) {
    const req = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const action = typeof req.action === 'string' ? req.action : '';

    if (action === 'status') {
      await refreshDesktopIfNeeded(false);
      return snapshot(await probePortLive());
    }

    if (platform !== 'darwin') {
      return { ok: false, error: '增强模式仅支持 macOS 桌面端。' };
    }

    if (action === 'toggle') {
      if (typeof req.enabled !== 'boolean') {
        return { ok: false, error: '请指定要开启还是关闭增强模式。' };
      }
      if (req.enabled) {
        // A port can disappear after the user opened the card. Asking for
        // restart confirmation must leave a previously saved OFF intact.
        const cur = snapshot(await probePortLive(true));
        if (cur.retired || !cur.portAvailable) {
          return {
            ...cur, instant: false, needsRestart: true,
            message: cur.retired ? '插件已换版，请重启一次 Antigravity 加载新版。'
              : '未检测到本机调试端口，需重启一次客户端。确认前不会更改开关设置。',
          };
        }
      }
      return switchImmediately(req.enabled);
    }

    if (action === 'install_launcher') {
      const appPath = bundleFinder({ homeDir, execPath });
      const res = installLauncherFn({ homeDir, appPath });
      return res.ok ? { ...snapshot(await probePortLive()), message: '已创建直启图标，可在「应用程序」或聚焦搜索中直接打开。' } : res;
    }

    if (action === 'remove_launcher') {
      const res = removeLauncherFn({ homeDir });
      return res.ok ? { ...snapshot(await probePortLive()), message: '已删除直启图标。' } : res;
    }

    if (action === 'relaunch') {
      const mode = req.mode === 'on' || req.mode === 'off' ? req.mode : '';
      if (!mode || req.confirm !== true) {
        return { ok: false, error: '请先在界面中确认重启操作。' };
      }
      await refreshDesktopIfNeeded(true);
      const portAvailable = await probePortLive(true);
      const cur = snapshot(portAvailable);
      if (!cur.supported) {
        return { ok: false, error: '未在「应用程序」文件夹找到 Antigravity，无法自动重启。' };
      }
      if (!cur.retired && (mode === 'on') === portAvailable) {
        return switchImmediately(mode === 'on');
      }
      const appPath = bundleFinder({ homeDir, execPath });
      if (!isTrustedAntigravityBundle(appPath, { homeDir })) {
        return { ok: false, error: '无法验证 Antigravity 应用路径，已取消重启。' };
      }
      let lock;
      try { preferenceTarget(homeDir); }
      catch { return { ok: false, error: '无法保存增强模式开关设置，已取消重启。' }; }
      try { lock = lockPathFor(homeDir); }
      catch { return { ok: false, error: '无法访问本机配置目录，请检查权限后重试。' }; }

      // Only the worker holding lockf can commit the preference after a
      // confirmed quit. An unsuccessful spawn must leave both files intact.
      const requestId = randomUUID();
      const startedAt = Date.now();

      const env = buildCleanLaunchEnv(homeDir);
      if (process.versions.electron) {
        Object.assign(env, { ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ASAR: '1' });
      }

      let child;
      try {
        child = spawnFn(
          '/usr/bin/lockf',
          ['-k', '-s', '-t', '0', lock, execPath, selfPath, '--relaunch', mode, appPath, requestId],
          { cwd: homeDir, detached: true, stdio: 'ignore', env },
        );
      } catch {
        return { ok: false, error: '无法启动后台重启助手，请手动按 ⌘Q 退出后重开。' };
      }

      const settled = await awaitSpawnSettle(child, settleMs);
      if (!settled.ok) {
        if (settled.reason === 'locked') {
          return { ok: false, error: '另一个窗口正在切换增强模式，请稍候。' };
        }
        return { ok: false, error: '无法启动后台重启助手，请手动按 ⌘Q 退出后重开。' };
      }
      child.unref?.();
      return {
        ok: true,
        relaunching: true,
        mode,
        requestId,
        startedAt,
        appName: appDisplayName(appPath),
      };
    }

    return { ok: false, error: '不支持的增强模式操作。' };
  }

  return { handle, snapshot };
}

// =========================================================================
// Detached macOS Relaunch Worker (runs outside Antigravity after user click)
// =========================================================================
export function listAppProcesses(appPath, { execFileSyncFn = execFileSync, uid = myUid(), selfPid = process.pid, env } = {}) {
  const bases = new Set([appPath.replace(/\/+$/, '')]);
  try {
    bases.add(fs.realpathSync(appPath).replace(/\/+$/, ''));
  } catch {}
  const mains = new Set([...bases].flatMap((b) =>
    ['Antigravity', 'Electron'].map((bin) => join(b, 'Contents', 'MacOS', bin))));
  const helperPrefixes = [...bases].flatMap((b) =>
    ['Antigravity', appDisplayName(b), 'Electron'].map((name) => join(b, 'Contents', 'Frameworks', name + ' Helper')));
  const uidStr = String(uid);
  try {
    const out = execFileSyncFn('/bin/ps', ['-axo', 'pid=,uid=,ppid=,comm='], {
      encoding: 'utf8',
      timeout: 2500,
      maxBuffer: 2 * 1024 * 1024,
      env: env || buildCleanLaunchEnv(),
    });
    const main = [];
    const helpers = [];
    for (const line of String(out || '').split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
      if (!m || m[2] !== uidStr) continue;
      const pid = Number(m[1]);
      if (pid === selfPid) continue;
      const entry = { pid, ppid: Number(m[3]), comm: m[4] };
      if (mains.has(m[4])) {
        main.push(entry);
      } else if (helperPrefixes.some((p) => m[4].startsWith(p))) {
        helpers.push(entry);
      }
    }
    return { main, helpers };
  } catch {
    // Fail-closed: never mistake a ps error for "app has exited".
    return null;
  }
}

export async function runRelaunchWorker(mode, appPath, deps = {}) {
  // Scrub Electron-as-Node env immediately so child tools and /usr/bin/open never inherit it.
  if (!deps.keepProcessEnv) {
    delete process.env.ELECTRON_RUN_AS_NODE;
    delete process.env.ELECTRON_NO_ASAR;
    delete process.env.NODE_OPTIONS;
  }
  const homeDir = deps.homeDir || homedir();
  const platform = deps.platform || process.platform;
  const execFileSyncFn = deps.execFileSyncFn || execFileSync;
  const delayFn = deps.delayFn || delay;
  const nowFn = deps.nowFn || Date.now;
  const initialDelayMs = deps.initialDelayMs ?? 300;
  const quitTimeoutMs = deps.quitTimeoutMs ?? 18_000;
  const helperDrainMs = deps.helperDrainMs ?? 3_000;
  const settleDelayMs = deps.settleDelayMs ?? 400;
  const pollIntervalMs = deps.pollIntervalMs ?? 250;
  const osascriptTimeoutMs = deps.osascriptTimeoutMs ?? 12_000;
  const uid = deps.uid ?? myUid();
  const selfPid = deps.selfPid ?? process.pid;

  if (platform !== 'darwin' || !['on', 'off'].includes(mode) || !isTrustedAntigravityBundle(appPath, { homeDir })) {
    return 10;
  }

  const cleanEnv = buildCleanLaunchEnv(homeDir, deps.sourceEnv || process.env);
  const probe = () => listAppProcesses(appPath, { execFileSyncFn, uid, selfPid, env: cleanEnv });

  const requestId = deps.requestId;
  const finish = (code = '') => {
    writeOutcome(homeDir, { ok: !code, mode, requestId, at: nowFn(), code });
    return code ? 1 : 0;
  };

  // Give the sidecar time to reply before requesting a normal quit. A
  // cancellation or an automation permission denial is a final decision.
  await delayFn(initialDelayMs);
  try { preferenceTarget(homeDir); }
  catch { return finish('preference_failed'); }
  const before = probe();
  if (!before) return finish('ps_failed');
  if (!before.main.length) return finish('app_changed');
  try {
    execFileSyncFn(
      '/usr/bin/osascript',
      [
        '-e', 'on run argv',
        '-e', 'if application (item 1 of argv) is running then tell application (item 1 of argv) to quit',
        '-e', 'end run',
        '--', appPath,
      ],
      { timeout: osascriptTimeoutMs, stdio: ['ignore', 'ignore', 'pipe'], env: cleanEnv },
    );
  } catch (err) {
    const detail = String(err?.stderr || err?.message || '');
    if (err?.code === 'ETIMEDOUT' || err?.killed || /\(-1712\)/.test(detail)) return finish('quit_timeout');
    if (/\(-128\)/.test(detail)) return finish('quit_cancelled');
    if (/\(-1743\)/.test(detail)) return finish('quit_denied');
    return finish('quit_failed');
  }

  const deadline = nowFn() + quitTimeoutMs;
  let remaining = probe();
  while (remaining?.main.length && nowFn() < deadline) {
    await delayFn(pollIntervalMs);
    remaining = probe();
  }
  if (!remaining) return finish('ps_failed');
  if (remaining.main.length) return finish('quit_timeout');

  const drainDeadline = nowFn() + helperDrainMs;
  while (remaining?.helpers.length && nowFn() < drainDeadline) {
    await delayFn(pollIntervalMs);
    remaining = probe();
  }
  if (!remaining) return finish('ps_failed');
  if (remaining.helpers.length) return finish('helper_timeout');
  if (remaining.main.length) return finish('app_changed');
  await delayFn(settleDelayMs);
  const final = probe();
  if (!final) return finish('ps_failed');
  if (final.main.length || final.helpers.length) return finish('app_changed');

  const previous = readEnhancedPreference(homeDir);
  if (!writeEnhancedPreference(homeDir, mode === 'on')) return finish('preference_failed');
  const openArgs = mode === 'on'
    ? ['-a', appPath, '--args', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0']
    : ['-a', appPath];
  try {
    execFileSyncFn('/usr/bin/open', openArgs, { timeout: 8000, stdio: 'ignore', env: cleanEnv });
    // open only acknowledges the launch request. Connection status comes
    // exclusively from the newly running sidecar, never from this receipt.
    return finish();
  } catch {
    if (!writeEnhancedPreference(homeDir, previous.enabled)) return finish('preference_failed');
    return finish('open_failed');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === self && process.argv[2] === '--relaunch') {
  process.exitCode = await runRelaunchWorker(process.argv[3], process.argv[4], { requestId: process.argv[5] }).catch(() => 1);
}
