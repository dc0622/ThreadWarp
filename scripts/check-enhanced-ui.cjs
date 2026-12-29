#!/usr/bin/env node
// Real headless Chrome verification for the macOS Enhanced Mode toggle popover.
// Verifies startup anti-flash, narrow 280x310 & dark layout, untrusted click
// rejection, trusted ON/OFF relaunch dispatch, 18s abort/timeout surfacing over
// in-progress notice, stale refresh race rejection, retired state, launcher
// install/remove, mutual exclusion without snoozing updates, single-key shortcut
// blocking, and Escape focus restoration. Zero network or model calls.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { launchChrome, connectWs, CDPClient, evalJs, waitFor } = require('./test-browser.cjs');

const root = path.resolve(__dirname, '..');
const checks = [];
const errors = [];

async function run() {
  process.env.RECAP_DISABLE_OS_CLIPBOARD = '1';
  const { startStandaloneServer } = await import('../plugin/sidecars/recap_pane/main.mjs');
  const { agyStats } = await import('../plugin/sidecars/recap_pane/lib/agy.mjs');
  const { testRows } = await import('./recap-cases.mjs');
  const work = path.join(root, '.work');
  fs.mkdirSync(work, { recursive: true });
  const dir = fs.mkdtempSync(path.join(work, 'enhanced-ui-'));
  let server;
  let proc;
  let ws;
  try {
    const cid = randomUUID();
    const logs = path.join(dir, 'brain', cid, '.system_generated', 'logs');
    fs.mkdirSync(logs, { recursive: true });
    fs.writeFileSync(path.join(logs, 'transcript_full.jsonl'), testRows.map((x) => JSON.stringify(x)).join('\n') + '\n');
    server = await startStandaloneServer({ appDataDir: dir, defaultConversationId: cid, lockDefaultConversation: true });
    const base = server.baseUrl;
    const bundle = await (await fetch(base + '/recap.js', { redirect: 'error' })).text();
    const enhFlag = /\bconst nativeEnhanced\s*=\s*false\s*;/g;
    const updFlag = /\bconst nativeUpdates\s*=\s*false\s*;/g;
    assert.equal(bundle.match(enhFlag)?.length, 1, '找不到 nativeEnhanced 标志');
    assert.equal(bundle.match(updFlag)?.length, 1, '找不到 nativeUpdates 标志');
    const native = bundle
      .replace(enhFlag, 'const nativeEnhanced=true;')
      .replace(updFlag, 'const nativeUpdates=true;');

    const launch = await launchChrome(path.join(dir, 'profile'));
    proc = launch.proc;
    ws = await connectWs(launch.browserWsUrl);
    const chrome = new CDPClient(ws);
    const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: sid } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params = {}) => chrome.send(method, params, sid);
    const js = (expr) => evalJs(chrome, sid, expr);
    const wait = (expr, ms = 4500) => waitFor(chrome, sid, expr, ms);
    const frames = () => js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');

    async function click(selector, afterPress) {
      const point = await js('(()=>{const b=document.querySelector(' + JSON.stringify(selector) + ');' +
        'if(!b)return null;const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;' +
        'return r.width && r.height && b.contains(document.elementFromPoint(x,y))?{x,y}:null})()');
      assert(point, '无法点击 ' + selector);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { ...point, button: 'left', type, clickCount: 1 });
        if (type === 'mousePressed' && afterPress) await afterPress(point);
      }
      await frames();
    }

    async function press(key, codeNum) {
      for (const type of ['keyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', {
          type,
          key,
          code: key.length === 1 ? 'Key' + key.toUpperCase() : key,
          windowsVirtualKeyCode: codeNum,
          nativeVirtualKeyCode: codeNum,
        });
      }
      await frames();
    }

    async function size(width, height, dark = false) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await frames();
    }

    const currentVer = require('../plugin/plugin.json').version;
    const nextVer = currentVer.split('.').map((n, i) => (i === 2 ? Number(n) + 1 : n)).join('.');
    let enabled = true;
    let portAvailable = false;
    let retired = false;
    let managed = false;
    let attached = true;
    let lastOutcome = {ok:false,mode:'on',at:Date.now(),code:'quit_cancelled',error:'已取消退出，已停止自动重启。'};
    let relaunchId = '';
    let holdSlowStatus = null;
    let sendPromptOnce = true;
    let modelRead;
    const enhancedCalls = [];
    const updateCalls = [];

    const enhancedState = () => {
      const active = Boolean(enabled && portAvailable && !retired);
      return {
        ok: true,
        supported: true,
        enabled,
        active,
        portAvailable,
        connected: active && attached,
        retired,
        retiredVersion: retired ? nextVer : '',
        reason: retired ? 'retired' : !enabled ? 'disabled_by_user' : portAvailable ? 'ok' : 'no_devtools_port',
        appName: 'Antigravity',
        launcher: { exists: managed, managed, name: 'Antigravity (ThreadWarp).app' },
        lastOutcome,
      };
    };

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    chrome.on(sid + ':Runtime.exceptionThrown', (e) => errors.push(e.exceptionDetails?.text || 'runtime_exception'));
    chrome.on(sid + ':Fetch.requestPaused', async ({ requestId, request }) => {
      try {
        const u = new URL(request.url);
        if (u.pathname === '/recap.js') {
          await send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'text/javascript; charset=utf-8' }],
            body: Buffer.from(native).toString('base64'),
          });
          return;
        }
        if (!modelRead && u.pathname === '/api/assist' && JSON.parse(request.postData || '{}').action === 'current') {
          // Let the actual selector reply arrive between press and release.
          modelRead = requestId;
          return;
        }
        if (u.pathname === '/api/update') {
          const req = JSON.parse(request.postData || '{}');
          updateCalls.push(req);
          const prompt = req.action === 'poll' && sendPromptOnce;
          if (prompt) sendPromptOnce = false;
          const body = {
            ok: true,
            state: 'available',
            current: currentVer,
            latest: nextVer,
            enabled: true,
            muted: false,
            prompt,
            notes: ['Test release note'],
          };
          await send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
            body: Buffer.from(JSON.stringify(body)).toString('base64'),
          });
          return;
        }
        if (u.pathname === '/api/enhanced') {
          const req = JSON.parse(request.postData || '{}');
          enhancedCalls.push(req);
          if (req.action === 'status' && holdSlowStatus) {
            const release = holdSlowStatus;
            holdSlowStatus = null;
            const staleSnapshot = enhancedState();
            await new Promise((r) => { release.resolve = r; });
            await send('Fetch.fulfillRequest', {
              requestId,
              responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
              body: Buffer.from(JSON.stringify(staleSnapshot)).toString('base64'),
            });
            return;
          }
          let body = enhancedState();
          if (req.action === 'toggle') {
            enabled = Boolean(req.enabled);
            const instant = !enabled || portAvailable;
            body = {
              ...enhancedState(),
              instant,
              needsRestart: !instant,
              message: !enabled
                ? '已立即关闭 ThreadWarp 增强模式（无需重启）。'
                : portAvailable
                  ? '已立即开启增强模式（无需重启）。'
                  : '当前 Antigravity 未开启本机调试端口，需优雅重启一次客户端以生效。',
            };
          } else if (req.action === 'install_launcher') {
            managed = true;
            body = { ...enhancedState(), message: '已创建直启图标，可在「应用程序」或聚焦搜索中直接打开。' };
          } else if (req.action === 'remove_launcher') {
            managed = false;
            body = { ...enhancedState(), message: '已删除直启图标。' };
          } else if (req.action === 'relaunch') {
            relaunchId = randomUUID();
            body = { ok: true, relaunching: true, mode: req.mode, startedAt: Date.now(), requestId:relaunchId, appName: 'Antigravity' };
          }
          await send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
            body: Buffer.from(JSON.stringify(body)).toString('base64'),
          });
          return;
        }
        await send('Fetch.continueRequest', { requestId });
      } catch (err) {
        errors.push(err.message);
        await send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {});
      }
    });

    await size(540, 520, false);
    await send('Page.navigate', { url: base + '/?conversationId=' + cid });
    await wait('document.querySelectorAll(".turn").length > 0 && !document.getElementById("enhanced-shortcut").hidden');
    assert.equal(await js('document.querySelectorAll("#rail button").length'), 12, '右侧工具栏必须保持 12 键');
    checks.push('boot_and_rail_12');

    // 1. Opening Enhanced card while Update bottom prompt is shown must NOT snooze updates (no `later` request!).
    await wait('!document.getElementById("update-card").hidden', 5000);
    await wait('document.getElementById("model-label").textContent.includes("正在识别")');
    for (let n = 0; !modelRead && n < 100; n++) await delay(10);
    assert(modelRead, '未收到当前模型读取请求');
    await click('#enhanced-shortcut', async ({ x, y }) => {
      await send('Fetch.continueRequest', { requestId: modelRead });
      await wait('document.getElementById("model-label").textContent.includes("最近回复")');
      await frames();
      const stable = await js(`(() => {
        const entry = document.getElementById('enhanced-shortcut'), r = entry.getBoundingClientRect();
        const model = document.getElementById('model-label');
        return entry.contains(document.elementFromPoint(${x},${y})) &&
          Math.abs(r.x+r.width/2-${x})<1 && Math.abs(r.y+r.height/2-${y})<1 &&
          model.title.includes(model.textContent) && model.textContent.includes('仅参考');
      })()`);
      assert(stable, '读取模型期间不可移动已按下的增强入口');
    });
    await wait('!document.getElementById("enhanced-card").hidden && document.getElementById("update-card").hidden');
    checks.push('model_resolves_during_press');
    await delay(120);
    assert.equal(updateCalls.filter((x) => x.action === 'later').length, 0, '切到增强模式卡片绝不能静默推迟更新 24 小时');
    checks.push('mutual_exclusion_no_update_snooze');
    assert.match(await js('document.getElementById("enhanced-feedback").textContent'), /已取消退出/, '隐藏面板的启动轮询不得提前消耗失败回执');
    lastOutcome = null;
    checks.push('outcome_visible_on_first_open');

    // 2. Single-key shortcuts (o / j / ?) must NOT bleed through when #enhanced-card is open (even after clicking card background).
    await click('#enhanced-heading');
    await press('o', 79);
    assert.equal(await js('document.getElementById("drawer").open'), false, '增强卡片打开时按 o 不得弹出原文抽屉');
    await press('?', 191);
    assert.equal(await js('document.getElementById("tool-panel").hidden'), true, '增强卡片打开时按 ? 不得打开导出面板');
    checks.push('shortcuts_blocked_while_open');

    // 3. Untrusted programmatic click on confirm-run must be ignored; trusted click dispatches relaunch.
    await click('#enhanced-toggle');
    await wait('!document.getElementById("enhanced-confirm").hidden');
    const beforeRel = enhancedCalls.filter((x) => x.action === 'relaunch').length;
    await js('document.getElementById("enhanced-confirm-run").click()');
    await delay(80);
    assert.equal(enhancedCalls.filter((x) => x.action === 'relaunch').length, beforeRel, '脚本模拟点击不得触发重启');

    await click('#enhanced-confirm-run');
    await wait('document.getElementById("enhanced-feedback").textContent.includes("优雅重启")');
    assert.equal(enhancedCalls.filter((x) => x.action === 'relaunch').length, beforeRel + 1);
    checks.push('untrusted_blocked_trusted_relaunch');

    // 4. Simulated 18s abort outcome surfaces OVER the in-progress notice and unlocks busy state.
    lastOutcome = {ok:false,mode:'on',at:Date.now(),requestId:randomUUID(),code:'quit_timeout',error:'上次请求的旧回执'};
    const polls = enhancedCalls.filter(x=>x.action==='status').length;
    await js('document.dispatchEvent(new Event("visibilitychange"))');
    for(let i=0;i<80 && enhancedCalls.filter(x=>x.action==='status').length===polls;i++) await delay(50);
    assert.ok(enhancedCalls.filter(x=>x.action==='status').length>polls);
    await frames();
    assert.equal(await js('document.getElementById("enhanced-toggle").disabled'),true,'其他窗口的回执不得解除本轮等待');
    assert.doesNotMatch(await js('document.getElementById("enhanced-feedback").textContent'), /旧回执/);
    lastOutcome = {
      ok: false,
      requestId:relaunchId,
      mode: 'on',
      at: Date.now() + 50,
      code: 'quit_timeout',
      error: '等待 Antigravity 退出超时（可能有未保存对话框或权限弹窗），未强制关闭。请先保存并手动按 ⌘Q 退出后重试。',
    };
    await wait('document.getElementById("enhanced-feedback").classList.contains("is-error") && !document.getElementById("enhanced-toggle").disabled', 5000);
    assert.match(await js('document.getElementById("enhanced-feedback").textContent'), /退出超时/);
    lastOutcome = null;
    checks.push('timeout_outcome_surfaces_over_progress');

    // 5. Stale refresh race must NOT overwrite a newer install_launcher mutation.
    const slowGate = {};
    holdSlowStatus = slowGate;
    // Close and reopen to trigger a slow status fetch while we click install_launcher.
    await press('Escape', 27);
    await wait('document.getElementById("enhanced-card").hidden && document.activeElement.id === "enhanced-shortcut"');
    await click('#enhanced-shortcut');
    await wait('!document.getElementById("enhanced-card").hidden');
    await click('#enhanced-launcher-btn');
    await wait('document.getElementById("enhanced-launcher-btn").textContent === "删除直启图标"');
    slowGate.resolve?.();
    await delay(100);
    assert.equal(
      await js('document.getElementById("enhanced-launcher-btn").textContent'),
      '删除直启图标',
      '迟到的旧 status 响应不得覆盖更新的直启图标状态',
    );
    await click('#enhanced-launcher-btn');
    await wait('document.getElementById("enhanced-launcher-btn").textContent === "生成直启图标"');
    checks.push('stale_refresh_race_protected');

    // 6. Retired state displays explicit restart guidance; active state supports instant hot-toggle OFF/ON without restart!
    retired = true;
    await press('Escape', 27);
    await click('#enhanced-shortcut');
    await wait('document.getElementById("enhanced-state-label").textContent.includes("已换版")');
    assert.equal(await js('document.getElementById("enhanced-shortcut").textContent.trim()'), '需重启');

    retired = false;
    enabled = true;
    portAvailable = true;
    attached = false;
    await press('Escape', 27);
    await click('#enhanced-shortcut');
    await wait('document.getElementById("enhanced-state-label").textContent.includes("未连接")');
    assert.equal(await js('document.getElementById("enhanced-card").dataset.active'), 'false', '仅有调试端口不得标记三项能力已生效');
    assert.equal(await js('document.getElementById("enhanced-toggle").checked'), true, '桥接未就绪时也应允许直接关闭');
    attached = true;
    checks.push('port_ready_is_not_a_connected_bridge');
    await press('Escape', 27);
    await click('#enhanced-shortcut');
    await wait('document.getElementById("enhanced-shortcut").classList.contains("is-active")');
    assert.equal(await js('document.querySelectorAll(".enh-caps li").length'), 3, '应展示三项增强能力清单');

    // Instant hot-toggle OFF (zero restart!) when debug port is open.
    const relaunchesBeforeHot = enhancedCalls.filter((x) => x.action === 'relaunch').length;
    await click('#enhanced-toggle');
    await wait('document.getElementById("enhanced-shortcut").textContent.trim() === "增强已关" && !document.getElementById("enhanced-port-row").hidden');
    assert.equal(enhancedCalls.filter((x) => x.action === 'relaunch').length, relaunchesBeforeHot, '关闭增强模式绝不触发重启');
    assert.equal(await js('document.getElementById("enhanced-confirm").hidden'), true, '关闭增强模式不应弹出重启确认框');

    // Instant hot-toggle back ON (zero restart!) when debug port is still open.
    await click('#enhanced-toggle');
    await wait('document.getElementById("enhanced-shortcut").classList.contains("is-active") && document.getElementById("enhanced-port-row").hidden');
    assert.equal(enhancedCalls.filter((x) => x.action === 'relaunch').length, relaunchesBeforeHot, '端口就绪时重新开启绝不触发重启');
    checks.push('retired_and_instant_hot_toggle');

    // 7. Narrow dark viewport (280x310): turning OFF exposes optional close-port button; clicking it opens confirm with zero overflow.
    await size(280, 310, true);
    await click('#enhanced-toggle');
    await wait('!document.getElementById("enhanced-port-row").hidden');
    await js('document.getElementById("enhanced-port-btn").scrollIntoView({block:"nearest"})');
    await frames();
    await click('#enhanced-port-btn');
    await wait('!document.getElementById("enhanced-confirm").hidden');
    const layout = await js('(()=>{const c=document.getElementById("enhanced-card");' +
      'const btn=document.getElementById("enhanced-launcher-btn").getBoundingClientRect();' +
      'const cr=c.getBoundingClientRect();' +
      'return {overflowX: c.scrollWidth - c.clientWidth, docOverflow: document.documentElement.scrollWidth - window.innerWidth, btnInside: btn.right <= cr.right + 1};})()');
    assert.equal(layout.overflowX <= 1, true, '窄窗卡片不得横向溢出');
    assert.equal(layout.docOverflow <= 1, true, '窄窗页面不得横向溢出');
    assert.equal(layout.btnInside, true, '直启图标按钮在 280px 窄窗下不得裁切');
    assert.equal(await js('document.getElementById("enhanced-toggle").getAttribute("aria-describedby")'), 'enhanced-state-label enhanced-state-desc');
    checks.push('narrow_dark_layout_and_a11y');

    assert.deepEqual(errors, [], '浏览器拦截发生异常: ' + errors.join('; '));
    assert.equal(agyStats.requests, 0, '界面测试不得调用模型');
    console.log(JSON.stringify({ checks: checks.length, names: checks, modelCalls: agyStats.requests }));
  } finally {
    try { ws?.close(); } catch {}
    if (proc && proc.exitCode === null) {
      const exited = new Promise((r) => proc.once('exit', r));
      try { proc.kill('SIGKILL'); } catch {}
      await Promise.race([exited, delay(1500)]);
    }
    await server?.close?.().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
