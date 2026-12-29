#!/usr/bin/env node
// Offline verification for macOS Enhanced Mode in-UI controller, direct launcher
// bundle manager, detached graceful relaunch worker, and security boundaries.
// Never touches live Antigravity, real ~/Applications, or network.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildCleanLaunchEnv,
  createEnhancedController,
  directLauncherStatus,
  findAntigravityBundle,
  installDirectLauncher,
  isTrustedAntigravityBundle,
  listAppProcesses,
  readEnhancedPreference,
  readLastOutcome,
  removeDirectLauncher,
  runRelaunchWorker,
  writeEnhancedPreference,
} from '../plugin/sidecars/recap_pane/lib/enhanced.mjs';

const temp = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'recap-enhanced-'));
let checks = 0;

function makeFakeBundle(rootDir, name, {
  binName = 'Antigravity',
  nonExecAntigravity = false,
  iconFile = 'real-icon.icns',
  extraIcon = 'a-distractor.icns',
} = {}) {
  const app = join(rootDir, name);
  fs.mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true, mode: 0o755 });
  fs.mkdirSync(join(app, 'Contents', 'Resources'), { recursive: true, mode: 0o755 });
  if (nonExecAntigravity) {
    fs.writeFileSync(join(app, 'Contents', 'MacOS', 'Antigravity'), '#!/bin/sh\n', { mode: 0o644 });
  }
  const bin = join(app, 'Contents', 'MacOS', binName);
  fs.writeFileSync(bin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  if (extraIcon) fs.writeFileSync(join(app, 'Contents', 'Resources', extraIcon), 'WRONG-ICON');
  if (iconFile) fs.writeFileSync(join(app, 'Contents', 'Resources', iconFile), 'RIGHT-ICNS');
  fs.writeFileSync(
    join(app, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n` +
    `<key>CFBundleIdentifier</key><string>com.google.antigravity.test</string>\n` +
    (iconFile ? `<key>CFBundleIconFile</key><string>${iconFile.replace(/\.icns$/, '')}</string>\n` : '') +
    `</dict></plist>\n`,
  );
  return app;
}

try {
  // 1. Trusted bundle validation: channels, Electron fallback, spaces/quotes in HOME, symlinks, perms.
  const home = join(temp, "O'Brien Home");
  const apps = join(home, 'Applications');
  fs.mkdirSync(home, { mode: 0o700 });
  fs.mkdirSync(apps, { mode: 0o755 });
  const beta = makeFakeBundle(apps, 'Antigravity Beta.app', { binName: 'Electron', nonExecAntigravity: true });
  const rogue = makeFakeBundle(apps, 'Antigravity Evil.app');
  const outside = makeFakeBundle(temp, 'Antigravity.app');

  assert.equal(isTrustedAntigravityBundle(beta, { homeDir: home }), true, '应允许个人目录非可执行 Antigravity 后回退到可执行 Electron');
  assert.equal(isTrustedAntigravityBundle(rogue, { homeDir: home }), false, '必须拒绝非官方渠道名');
  assert.equal(isTrustedAntigravityBundle(outside, { homeDir: home }), false, '必须拒绝非应用程序目录');
  assert.equal(isTrustedAntigravityBundle(apps + '/../Applications/Antigravity Beta.app', { homeDir: home }), false, '必须拒绝含 .. 路径');

  const symBundle = join(apps, 'Antigravity Canary.app');
  fs.symlinkSync(outside, symBundle);
  assert.equal(isTrustedAntigravityBundle(symBundle, { homeDir: home }), false, '必须拒绝符号链接应用包');
  fs.unlinkSync(symBundle);

  // Symlinked ~/Applications must be rejected.
  const symHome = join(temp, 'sym-apps-home');
  fs.mkdirSync(symHome, { mode: 0o700 });
  fs.symlinkSync(apps, join(symHome, 'Applications'));
  assert.equal(
    isTrustedAntigravityBundle(join(symHome, 'Applications', 'Antigravity Beta.app'), { homeDir: symHome }),
    false,
    '必须拒绝符号链接的 ~/Applications',
  );

  // Host bundle discovery prefers active Electron Helper execPath.
  const helperExec = join(beta, 'Contents', 'Frameworks', 'Antigravity Helper.app', 'Contents', 'MacOS', 'Antigravity Helper');
  assert.equal(findAntigravityBundle({ homeDir: home, execPath: helperExec }), beta);
  assert.equal(findAntigravityBundle({ homeDir: home, execPath: join(outside, 'Contents/MacOS/Antigravity') }), '',
    '当前应用不在支持目录时不得代为重启其他渠道');
  checks += 1;

  // 2. Direct launcher lifecycle: CFBundleIconFile, atomic overwrite, running-instance guard, symlink/unmanaged protection.
  assert.deepEqual(directLauncherStatus({ homeDir: home }), {
    exists: false,
    managed: false,
    name: 'Antigravity (ThreadWarp).app',
  });
  const created = installDirectLauncher({ homeDir: home, appPath: beta });
  assert.equal(created.ok, true);
  assert.equal(created.launcher.exists, true);
  assert.equal(created.launcher.managed, true);

  const launcherRoot = join(apps, 'Antigravity (ThreadWarp).app');
  assert.equal(
    fs.readFileSync(join(launcherRoot, 'Contents', 'Resources', 'app.icns'), 'utf8'),
    'RIGHT-ICNS',
    '直启图标应优先使用 Info.plist 声明的 CFBundleIconFile',
  );
  const script = fs.readFileSync(join(launcherRoot, 'Contents', 'MacOS', 'launch'), 'utf8');
  assert.match(script, /--remote-debugging-address=127\.0\.0\.1 --remote-debugging-port=0/);
  assert.match(script, /unset ELECTRON_RUN_AS_NODE ELECTRON_NO_ASAR NODE_OPTIONS/);
  assert.match(script, /Antigravity 已在运行/, '直启脚本应在客户端已运行时提醒用户');
  assert.ok(script.includes("O'\\''Brien Home"), '含单引号的 HOME 必须安全转义');

  // Re-installing over an existing managed launcher succeeds atomically.
  const updated = installDirectLauncher({ homeDir: home, appPath: beta });
  assert.equal(updated.ok, true);
  assert.equal(updated.launcher.managed, true);

  // Removing managed launcher cleans it cleanly.
  const removed = removeDirectLauncher({ homeDir: home });
  assert.equal(removed.ok, true);
  assert.equal(removed.removed, true);
  assert.equal(fs.existsSync(launcherRoot), false);

  // Unmanaged app and symlinked Contents must never be overwritten or removed.
  fs.mkdirSync(join(launcherRoot, 'Contents'), { recursive: true, mode: 0o755 });
  fs.writeFileSync(join(launcherRoot, 'Contents', 'custom.txt'), 'keep-me');
  assert.equal(directLauncherStatus({ homeDir: home }).managed, false);
  assert.equal(installDirectLauncher({ homeDir: home, appPath: beta }).ok, false);
  assert.equal(removeDirectLauncher({ homeDir: home }).ok, false);
  assert.equal(fs.readFileSync(join(launcherRoot, 'Contents', 'custom.txt'), 'utf8'), 'keep-me');

  // Spoofed symlinked Contents pointing to a managed marker dir must still be refused.
  const decoyContents = join(temp, 'decoy-contents');
  fs.mkdirSync(decoyContents, { mode: 0o700 });
  fs.writeFileSync(
    join(decoyContents, '.threadwarp-launcher'),
    JSON.stringify({ managedBy: 'conversation-recap-sidecar' }),
    { mode: 0o600 },
  );
  fs.rmSync(join(launcherRoot, 'Contents'), { recursive: true, force: true });
  fs.symlinkSync(decoyContents, join(launcherRoot, 'Contents'));
  assert.equal(directLauncherStatus({ homeDir: home }).managed, false, '符号链接 Contents 不得通过受管校验');
  assert.equal(removeDirectLauncher({ homeDir: home }).ok, false, '不得删除含符号链接 Contents 的目录');
  fs.rmSync(launcherRoot, { recursive: true, force: true });
  checks += 1;

  // 3. Controller behavior: instant hot-toggle, persistent preference, renew(), conversationId, retired mode, lockf contention (75), spawn error safety.
  let portOpen = false;
  let bridgeEnabled = true;
  let retiredVersion = '';
  let renewCalls = 0;
  let lastStatusConv = 'unset';
  let spawnMode = 'ok';
  const spawns = [];
  const fakeDesktop = {
    status(cid) {
      lastStatusConv = cid;
      if (retiredVersion) return { available: false, connected: false, retiredVersion };
      if (!bridgeEnabled) return { available: false, connected: false, disabled: true };
      return { available: portOpen, connected: portOpen };
    },
    reason() {
      if (retiredVersion) return 'retired';
      if (!bridgeEnabled) return 'disabled_by_user';
      return portOpen ? 'ok' : 'no_devtools_port';
    },
    setEnabled(flag) {
      bridgeEnabled = Boolean(flag);
    },
    async probePort() {
      return portOpen;
    },
    async renew() {
      renewCalls += 1;
    },
  };
  const fakeSpawn = (bin, args, opts) => {
    spawns.push({ bin, args, opts });
    const child = new EventEmitter();
    child.unref = () => { child.unreffed = true; };
    if (spawnMode === 'error') {
      queueMicrotask(() => child.emit('error', new Error('ENOENT')));
    } else if (spawnMode === 'locked') {
      queueMicrotask(() => child.emit('exit', 75));
    }
    return child;
  };
  const controller = createEnhancedController({
    desktop: fakeDesktop,
    conversationId: 'conv-42',
    platform: 'darwin',
    homeDir: home,
    execPath: '/usr/local/bin/node',
    selfPath: '/tmp/fake-enhanced.mjs',
    spawnFn: fakeSpawn,
    bundleFinder: () => beta,
    settleMs: 15,
  });

  const st1 = await controller.handle({ action: 'status' });
  assert.equal(st1.ok, true);
  assert.equal(st1.enabled, true);
  assert.equal(st1.active, false);
  assert.equal(st1.portAvailable, false);
  assert.equal(st1.retired, false);
  assert.equal(lastStatusConv, 'conv-42', 'status 应传递绑定会话 ID');
  assert.equal(renewCalls, 1, '不可用状态查询应触发 desktop.renew()');

  // Instant hot-toggle OFF while debug port is open (e.g. another plugin keeps --remote-debugging-port=0):
  // zero restart, persists enabled=false, disconnects bridge immediately!
  portOpen = true;
  const offInstant = await controller.handle({ action: 'toggle', enabled: false });
  assert.equal(offInstant.ok, true);
  assert.equal(offInstant.instant, true, '关闭增强模式必须立即生效无需重启');
  assert.equal(offInstant.enabled, false);
  assert.equal(offInstant.active, false);
  assert.equal(offInstant.portAvailable, true);
  assert.equal(bridgeEnabled, false, '应立即断开桥接');
  assert.equal(spawns.length, 0, '关闭增强模式不应派生重启进程');
  assert.equal(readEnhancedPreference(home).enabled, false, '关闭偏好必须持久化');

  // Re-reading status while port is STILL open must keep active=false and bridgeEnabled=false!
  bridgeEnabled = true;
  const stAfterRestartWithPort = await controller.handle({ action: 'status' });
  assert.equal(stAfterRestartWithPort.enabled, false);
  assert.equal(stAfterRestartWithPort.active, false, '其他插件保留调试端口时 ThreadWarp 必须维持关闭');
  assert.equal(bridgeEnabled, false, 'status 轮询应跨窗口同步关闭状态');

  // Optional relaunch mode=off IS allowed when portOpen=true even though active=false!
  const closePortRel = await controller.handle({ action: 'relaunch', mode: 'off', confirm: true });
  assert.equal(closePortRel.ok, true);
  assert.equal(closePortRel.relaunching, true);
  assert.equal(spawns.length, 1);

  // Instant hot-toggle back ON while debug port is already listening: zero restart!
  const onInstant = await controller.handle({ action: 'toggle', enabled: true });
  assert.equal(onInstant.ok, true);
  assert.equal(onInstant.instant, true, '端口已就绪时开启增强模式应零重启秒开');
  assert.equal(onInstant.needsRestart, false);
  assert.equal(onInstant.active, true);
  assert.equal(bridgeEnabled, true);
  assert.equal(spawns.length, 1);

  // Turning ON when port is NOT open reports needsRestart=true without spawning yet.
  portOpen = false;
  const onNeedsRestart = await controller.handle({ action: 'toggle', enabled: true });
  assert.equal(onNeedsRestart.ok, true);
  assert.equal(onNeedsRestart.instant, false);
  assert.equal(onNeedsRestart.needsRestart, true);
  assert.equal(spawns.length, 1);

  // A port disappearing between opening the card and clicking must leave
  // a previously stored OFF unchanged until the user confirms a restart.
  assert.equal((await controller.handle({ action: 'toggle', enabled: false })).ok, true);
  const stalePort = await controller.handle({ action: 'toggle', enabled: true });
  assert.equal(stalePort.needsRestart, true);
  assert.equal(stalePort.enabled, false);
  assert.equal(bridgeEnabled, false);
  assert.equal(readEnhancedPreference(home).enabled, false);
  assert.equal(spawns.length, 1);
  const disappearing = createEnhancedController({
    homeDir: home, platform: 'darwin', bundleFinder: () => beta, spawnFn: fakeSpawn,
    desktop: { ...fakeDesktop, async renew() { portOpen = false; } },
  });
  portOpen = true;
  const vanished = await disappearing.handle({ action: 'toggle', enabled: true });
  assert.equal(vanished.needsRestart, true);
  assert.equal(vanished.enabled, false, '重新连接中端口消失须恢复关闭偏好');
  assert.equal(readEnhancedPreference(home).enabled, false);
  assert.equal(bridgeEnabled, false);
  const attaching = createEnhancedController({
    homeDir: home, platform: 'darwin', bundleFinder: () => beta, spawnFn: fakeSpawn,
    desktop: { ...fakeDesktop, status: () => ({ available: true, connected: false }) },
  });
  portOpen = true;
  const waiting = await attaching.handle({ action: 'toggle', enabled: true });
  assert.equal(waiting.portAvailable, true);
  assert.equal(waiting.active, false);
  assert.match(waiting.message, /尚未连接/);
  portOpen = false;
  checks += 1;

  // Loose-perm enhanced-prefs.json is ignored (falls back safely).
  const prefFile = join(home, 'Library', 'Application Support', 'ThreadWarp', 'enhanced-prefs.json');
  assert.equal(writeEnhancedPreference(home, false), true);
  fs.chmodSync(prefFile, 0o644);
  assert.equal(readEnhancedPreference(home).explicit, false, '权限过宽的偏好文件必须忽略');
  assert.equal(readEnhancedPreference(home).enabled, false, '无法读取关闭偏好时不可自行恢复桥接');
  assert.equal(writeEnhancedPreference(home, true), true);

  // Unconfirmed or invalid relaunch must fail closed.
  assert.equal((await controller.handle({ action: 'relaunch', mode: 'on' })).ok, false);
  assert.equal((await controller.handle({ action: 'relaunch', mode: 'on', confirm: 'true' })).ok, false);
  assert.equal(spawns.length, 1);

  // Already off with no port rejects mode=off unless retired.
  const noopOff = await controller.handle({ action: 'relaunch', mode: 'off', confirm: true });
  assert.equal(noopOff.ok, true);
  assert.equal(noopOff.relaunching, undefined);
  assert.equal(spawns.length, 1);

  // Retired plugin state reports retired=true and allows restarting in either mode.
  retiredVersion = '0.7.1';
  const retiredStatus = await controller.handle({ action: 'status' });
  assert.equal(retiredStatus.retired, true);
  assert.equal(retiredStatus.retiredVersion, '0.7.1');
  const retiredOff = await controller.handle({ action: 'relaunch', mode: 'off', confirm: true });
  assert.equal(retiredOff.ok, true);
  assert.equal(retiredOff.relaunching, true);
  assert.equal(spawns.length, 2);
  retiredVersion = '';

  // lockf exit 75 returns busy conflict instead of false success.
  spawnMode = 'locked';
  const lockBusy = await controller.handle({ action: 'relaunch', mode: 'on', confirm: true });
  assert.equal(lockBusy.ok, false);
  assert.match(lockBusy.error, /另一个窗口/);
  assert.equal(readEnhancedPreference(home).enabled, false, '锁冲突不可改变已关闭偏好');

  // Async spawn error event is caught safely without crashing process.
  spawnMode = 'error';
  const spawnFail = await controller.handle({ action: 'relaunch', mode: 'on', confirm: true });
  assert.equal(spawnFail.ok, false);
  assert.match(spawnFail.error, /无法启动后台重启助手/);
  assert.equal(readEnhancedPreference(home).enabled, false, '重启助手启动失败不可更改偏好');
  assert.equal(typeof closePortRel.requestId, 'string');
  assert.equal(spawns[0].args.at(-1), closePortRel.requestId);
  assert.notEqual(closePortRel.requestId, retiredOff.requestId);

  // A real filesystem write error must also fail the instant relaunch shortcut.
  fs.renameSync(prefFile, prefFile + '.bak');
  fs.mkdirSync(prefFile);
  try {
    const blocked = await controller.handle({ action: 'relaunch', mode: 'off', confirm: true });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /无法保存/);
    assert.equal(bridgeEnabled, false);
    const calls = spawns.length;
    const denied = await controller.handle({ action: 'relaunch', mode: 'on', confirm: true });
    assert.equal(denied.ok, false);
    assert.match(denied.error, /无法保存/);
    assert.equal(spawns.length, calls, '偏好不可写时不得派生重启助手');
  } finally {
    fs.rmdirSync(prefFile);
    fs.renameSync(prefFile + '.bak', prefFile);
  }
  checks += 1;

  // Non-macOS platform rejects mutations cleanly.
  const linuxCtrl = createEnhancedController({ platform: 'linux', homeDir: home });
  assert.equal((await linuxCtrl.handle({ action: 'status' })).supported, false);
  assert.equal((await linuxCtrl.handle({ action: 'relaunch', mode: 'on', confirm: true })).ok, false);
  checks += 1;

  // 4. Relaunch worker: P0-1 env scrubbing, P1-1 ps fail-closed + symlink realpath + helper drain, P1-2 TCC timeout and denial, P1-5 outcome validation.
  const realHomeLink = join(temp, 'link-home');
  fs.symlinkSync(home, realHomeLink);
  const linkedBeta = join(realHomeLink, 'Applications', 'Antigravity Beta.app');

  // 4a. Clean env never passes ELECTRON_RUN_AS_NODE / ELECTRON_NO_ASAR / NODE_OPTIONS.
  const cleaned = buildCleanLaunchEnv(home, {
    ELECTRON_RUN_AS_NODE: '1',
    ELECTRON_NO_ASAR: '1',
    NODE_OPTIONS: '--inspect',
    ANTIGRAVITY_USER_DATA_DIR: '/tmp/custom-profile',
    SECRET_TOKEN: 'should-not-pass',
  });
  assert.equal(cleaned.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(cleaned.ELECTRON_NO_ASAR, undefined);
  assert.equal(cleaned.NODE_OPTIONS, undefined);
  assert.equal(cleaned.SECRET_TOKEN, undefined);
  assert.equal(cleaned.ANTIGRAVITY_USER_DATA_DIR, '/tmp/custom-profile');

  // 4b. Happy path with symlinked HOME + Helper drain + scrubbed /usr/bin/open env.
  const myUid = process.getuid?.() ?? 0;
  let psStep = 0;
  const openCalls = [];
  const osascriptCalls = [];
  const killCalls = [];
  const psOutputs = [
    `${101} ${myUid} 1 ${beta}/Contents/MacOS/Electron\n${102} ${myUid} 101 ${beta}/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper\n`,
    `${101} ${myUid} 1 ${beta}/Contents/MacOS/Electron\n${102} ${myUid} 101 ${beta}/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper\n`,
    `${102} ${myUid} 1 ${beta}/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper\n`,
    '',
  ];
  let fakeNow = Date.now();
  const workerRc = await runRelaunchWorker('on', linkedBeta, {
    keepProcessEnv: true,
    platform: 'darwin',
    homeDir: realHomeLink,
    uid: myUid,
    selfPid: 99999,
    sourceEnv: { ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ASAR: '1', NODE_OPTIONS: '--require=x' },
    initialDelayMs: 0,
    settleDelayMs: 0,
    pollIntervalMs: 1,
    quitTimeoutMs: 500,
    helperDrainMs: 500,
    nowFn: () => fakeNow,
    delayFn: async (ms) => { fakeNow += Math.max(1, ms); },
    killFn: (pid, sig) => killCalls.push({ pid, sig }),
    execFileSyncFn: (bin, args, opts) => {
      if (bin === '/bin/ps') return psOutputs[Math.min(psStep++, psOutputs.length - 1)];
      if (bin === '/usr/bin/osascript') {
        osascriptCalls.push({ args, env: opts.env });
        return '';
      }
      if (bin === '/usr/bin/open') {
        openCalls.push({ args, env: opts.env });
        return '';
      }
      throw new Error('unexpected bin ' + bin);
    },
  });
  assert.equal(workerRc, 0, '优雅重启成功路径应返回 0');
  assert.equal(killCalls.length, 0, 'osascript 成功时不得发送 SIGTERM');
  assert.equal(osascriptCalls.length, 1);
  assert.ok(osascriptCalls[0].args.includes(linkedBeta), 'osascript 应精确指向目标应用路径');
  assert.equal(openCalls.length, 1, '应等待主进程和 Helper 排空后调用 /usr/bin/open');
  assert.deepEqual(openCalls[0].args, ['-a', linkedBeta, '--args', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0']);
  assert.equal(openCalls[0].env.ELECTRON_RUN_AS_NODE, undefined, 'P0-1: /usr/bin/open 绝对禁止继承 ELECTRON_RUN_AS_NODE');
  assert.equal(openCalls[0].env.ELECTRON_NO_ASAR, undefined, 'P0-1: /usr/bin/open 绝对禁止继承 ELECTRON_NO_ASAR');
  assert.equal(openCalls[0].env.NODE_OPTIONS, undefined, 'P0-1: /usr/bin/open 绝对禁止继承 NODE_OPTIONS');
  assert.equal(psStep >= 4, true, '必须等待 Helper 进程排空后再重启');
  assert.equal(readLastOutcome(home)?.ok, true);

  // 4c. ps failure must fail-closed (never call open!).
  assert.equal(listAppProcesses(beta, { execFileSyncFn: () => { throw new Error('ps timeout'); } }), null);
  let openOnPsFail = 0;
  const psFailRc = await runRelaunchWorker('on', beta, {
    keepProcessEnv: true,
    platform: 'darwin',
    homeDir: home,
    uid: myUid,
    initialDelayMs: 0,
    delayFn: async () => {},
    execFileSyncFn: (bin) => {
      if (bin === '/usr/bin/open') openOnPsFail += 1;
      throw new Error('ps failed');
    },
  });
  assert.equal(psFailRc, 1);
  assert.equal(openOnPsFail, 0, 'ps 异常时严禁误判已退出而调用 open');
  assert.equal(readLastOutcome(home)?.code, 'ps_failed');

  // 4d. osascript timeout (TCC/save dialog) must NOT send SIGTERM and must write quit_timeout without SIGKILL.
  const tccKills = [];
  let tccOpens = 0;
  let tccClock = Date.now();
  const tccRc = await runRelaunchWorker('off', beta, {
    keepProcessEnv: true,
    platform: 'darwin',
    homeDir: home,
    uid: myUid,
    selfPid: 99999,
    initialDelayMs: 0,
    pollIntervalMs: 100,
    quitTimeoutMs: 250,
    nowFn: () => tccClock,
    delayFn: async (ms) => { tccClock += ms; },
    killFn: (pid, sig) => tccKills.push({ pid, sig }),
    execFileSyncFn: (bin) => {
      if (bin === '/bin/ps') return `${201} ${myUid} 1 ${beta}/Contents/MacOS/Electron\n`;
      if (bin === '/usr/bin/osascript') {
        const err = new Error('timed out');
        err.code = 'ETIMEDOUT';
        throw err;
      }
      if (bin === '/usr/bin/open') tccOpens += 1;
      return '';
    },
  });
  assert.equal(tccRc, 1);
  assert.equal(tccKills.length, 0, 'osascript 超时（可能存在 TCC/未保存弹窗）不得补发 SIGTERM/SIGKILL');
  assert.equal(tccOpens, 0);
  assert.equal(readLastOutcome(home)?.code, 'quit_timeout');

  // 4e. Only a confirmed normal exit permits reopening. Permission
  // denials, cancellations and unknown errors are terminal, with no signals.
  const main = '301 ' + myUid + ' 1 ' + beta + '/Contents/MacOS/Electron\n';
  const helper = '302 ' + myUid + ' 301 ' + beta + '/Contents/Frameworks/Antigravity Beta Helper.app/Contents/MacOS/Antigravity Beta Helper\n';
  for (const [scenario, expected] of [
    ['normal', ''], ['Not authorized (-1743)', 'quit_denied'], ['Cancelled (-128)', 'quit_cancelled'],
    ['unknown error', 'quit_failed'], ['helper', 'helper_timeout'], ['ps failed during drain', 'ps_failed'],
    ['reappeared', 'app_changed'], ['open failed', 'open_failed'],
  ]) {
    assert.equal(writeEnhancedPreference(home, true), true);
    const requestId = randomUUID();
    const fbKills = [], fbOpens = [];
    let fbStep = 0, clock = Date.now();
    const fbRc = await runRelaunchWorker('off', beta, {
      keepProcessEnv: true, platform: 'darwin', homeDir: home, uid: myUid, selfPid: 99999,
      requestId, initialDelayMs: 0, settleDelayMs: 0, pollIntervalMs: 10, quitTimeoutMs: 200, helperDrainMs: 50,
      nowFn: () => clock, delayFn: async (ms) => { clock += ms; },
      killFn: (pid, sig) => fbKills.push({ pid, sig }),
      execFileSyncFn: (bin, args, opts) => {
        if (bin === '/bin/ps') {
          if (++fbStep === 1) return main;
          if (scenario === 'helper') return helper;
          if (scenario === 'ps failed during drain') {
            if (fbStep === 2) return helper;
            throw Error('ps failed');
          }
          if (scenario === 'reappeared' && fbStep > 2) return main;
          return '';
        }
        if (bin === '/usr/bin/osascript' && expected.startsWith('quit_')) throw Error(scenario);
        if (bin === '/usr/bin/open') {
          fbOpens.push({ args, env: opts.env });
          if (scenario === 'open failed') throw Error('open failed');
        }
        return '';
      },
    });
    assert.equal(fbRc, expected ? 1 : 0, scenario);
    assert.deepEqual(fbKills, [], '任何情况下不得补发退出信号 ' + scenario);
    assert.equal(fbOpens.length, !expected || scenario === 'open failed' ? 1 : 0, scenario);
    if (fbOpens.length) assert.deepEqual(fbOpens[0].args, ['-a', beta], '关闭模式重启不得携带调试端口参数');
    assert.equal(readLastOutcome(home)?.requestId, requestId);
    assert.equal(readLastOutcome(home)?.code, expected, scenario);
    assert.equal(readEnhancedPreference(home).enabled, Boolean(expected), '失败应保留原偏好 ' + scenario);
    checks += 1;
  }

  // 4f. Forged outcome strings or loose file permissions are ignored.
  const stateFile = join(home, 'Library', 'Application Support', 'ThreadWarp', 'enhanced-state.json');
  fs.writeFileSync(stateFile, JSON.stringify({ ok: false, mode: 'on', at: Date.now(), code: 'evil', error: 'forged' }), { mode: 0o600 });
  assert.equal(readLastOutcome(home), null, '白名单外错误码必须丢弃');
  fs.writeFileSync(stateFile, JSON.stringify({ ok: false, mode: 'on', at: Date.now(), code: 'quit_timeout' }));
  fs.chmodSync(stateFile, 0o644);
  assert.equal(readLastOutcome(home), null, '权限过宽的状态文件必须拒绝读取');
  checks += 1;

  console.log(JSON.stringify({
    checks,
    launcherVerified: true,
    workerEnvScrubbed: true,
    failClosedVerified: true,
    externalRequests: 0,
    modelCalls: 0,
  }));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
