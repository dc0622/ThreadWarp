// macOS native-only Enhanced Mode instant hot-toggle card.
// Turning Enhanced Mode OFF (or ON when the debug port is already listening)
// takes effect immediately without restarting Antigravity and persists across
// restarts. Graceful restart is requested only when enabling without an open
// debug port, when plugin version retired, or when the user explicitly chooses
// to close the underlying debug port.
function installEnhancedControls() {
  const card = $('enhanced-card');
  const entry = $('enhanced-shortcut');
  const close = $('enhanced-close');
  const toggle = $('enhanced-toggle');
  const stateLabel = $('enhanced-state-label');
  const stateDesc = $('enhanced-state-desc');
  const confirmBox = $('enhanced-confirm');
  const confirmText = $('enhanced-confirm-text');
  const confirmRun = $('enhanced-confirm-run');
  const confirmCancel = $('enhanced-confirm-cancel');
  const feedback = $('enhanced-feedback');
  const portRow = $('enhanced-port-row');
  const portBtn = $('enhanced-port-btn');
  const launcherBtn = $('enhanced-launcher-btn');
  const launcherDesc = $('enhanced-launcher-desc');
  if (!card || !entry || !toggle) return;

  let info = {
    supported: true,
    enabled: true,
    active: false,
    portAvailable: false,
    connected: false,
    retired: false,
    retiredVersion: '',
    reason: 'no_devtools_port',
    appName: 'Antigravity',
    launcher: { exists: false, managed: false, name: 'Antigravity (ThreadWarp).app' },
    lastOutcome: null,
  };
  let pendingMode = ''; // '' | 'on' | 'off'
  let busy = false;
  let owner = null;
  let reqGen = 0;
  let relaunchStartedAt = 0;
  let relaunchId = '';
  let seenOutcomeAt = 0;
  let relaunchTimer = 0;
  let relaunchPoll = 0;

  function clearRelaunchTimers() {
    if (relaunchTimer) { clearTimeout(relaunchTimer); relaunchTimer = 0; }
    if (relaunchPoll) { clearInterval(relaunchPoll); relaunchPoll = 0; }
  }

  function setNotice(text, isError = false) {
    feedback.textContent = text || '';
    feedback.hidden = !text;
    feedback.classList.toggle('is-error', Boolean(isError));
  }

  function syncSidecarBridgeUI() {
    if (typeof syncLive === 'function') void syncLive();
  }

  function applyOutcome(res) {
    const out = res?.lastOutcome;
    if (!out || !Number.isFinite(out.at)) return;
    if (busy) {
      // A different window may still have a recent result on disk. Only
      // the current request can end this window's wait.
      if (!relaunchStartedAt || out.mode !== pendingMode || (relaunchId
        ? out.requestId !== relaunchId : out.at < relaunchStartedAt)) return;
      clearRelaunchTimers();
      busy = false;
      pendingMode = '';
      relaunchStartedAt = 0;
      relaunchId = '';
      if (out.ok) setNotice('已请求重新打开客户端，请在重开后核对增强模式状态。');
    }
    // A background poll must not consume the warning before the card opens.
    if (out.ok || !out.error || card.hidden || document.hidden || out.at <= seenOutcomeAt) return;
    seenOutcomeAt = out.at;
    setNotice(out.error, true);
  }

  function paint() {
    const focused = document.activeElement;
    const retired = Boolean(info.retired);
    const turnedOff = info.enabled === false;
    const requested = !turnedOff && info.portAvailable && !retired;
    const active = Boolean(requested && info.active && info.connected);
    entry.classList.toggle('is-active', active && !retired);
    entry.querySelector('span:last-child').textContent = retired
      ? '需重启'
      : active
        ? '增强已开'
        : turnedOff
          ? '增强已关'
          : requested ? '未连接' : '增强模式';
    entry.title = retired
      ? '插件已换版，请重启 Antigravity 生效'
      : active
        ? 'macOS 增强模式已开启 · 点击可即时关闭或管理'
        : turnedOff
          ? 'macOS 增强模式已关闭 · 点击可立即重新开启'
          : requested ? '已开启增强模式，当前会话尚未连接' : 'macOS 增强模式未开启 · 点击开启';

    card.dataset.active = String(active && !retired);
    card.setAttribute('aria-busy', String(busy));

    if (!info.supported) {
      stateLabel.textContent = '当前环境不可用';
      stateDesc.textContent = '请将 Antigravity 安装在系统或个人的「应用程序」目录后重试。';
    } else if (retired) {
      const ver = info.retiredVersion ? `（v${info.retiredVersion}）` : '';
      stateLabel.textContent = `插件已换版${ver} · 需重启生效`;
      stateDesc.textContent = '磁盘上的插件版本已更新。拨动开关并确认即可重启 Antigravity 加载新版。';
    } else if (active) {
      stateLabel.textContent = '已开启 · 桥接已连接';
      stateDesc.textContent = '关闭后会立即断开桥接并移除输入框按钮，无需重启 Antigravity。';
    } else if (requested) {
      stateLabel.textContent = '调试端口就绪 · 当前会话未连接';
      stateDesc.textContent = '请在主聊天打开当前会话并稍候。连接前仍可使用标准侧栏。';
    } else if (turnedOff && info.portAvailable) {
      stateLabel.textContent = '已关闭 · 当前为标准侧栏';
      stateDesc.textContent = '已停止挂载输入框按钮与主对话跳转；再次打开可立即生效，无需重启。';
    } else {
      stateLabel.textContent = '未开启 · 当前为标准侧栏';
      stateDesc.textContent = '当前客户端未开放调试端口；拨动开启后只需优雅重启一次即可启用下方功能。';
    }

    toggle.checked = pendingMode ? pendingMode === 'on' : requested;
    toggle.disabled = busy || !info.supported;

    if (pendingMode) {
      confirmBox.hidden = false;
      confirmText.textContent = retired
        ? '插件已换版，需要重启 Antigravity 加载新版。请先保存未发送的草稿并等回复结束。开启后仅监听本机 127.0.0.1，请仅在可信电脑开启。'
        : pendingMode === 'on'
        ? `当前 ${info.appName || 'Antigravity'} 未开启本机调试端口，需优雅重启一次以生效（请先保存未发送草稿并等回复结束）。调试接口仅监听本机 127.0.0.1，请仅在可信电脑开启。`
        : `将优雅重启一次 ${info.appName || 'Antigravity'} 以关闭底层调试端口（请先保存草稿）。注意：若同时安装了 agy-powertools 等带自动重启的插件，重启后可能由其他插件重新开启该端口。`;
      confirmRun.textContent = busy
        ? '正在重启客户端…'
        : pendingMode === 'on'
          ? '立即重启并开启'
          : '立即重启并关闭端口';
      confirmRun.disabled = busy;
      confirmCancel.disabled = busy;
    } else {
      confirmBox.hidden = true;
    }

    if (portRow && portBtn) {
      const showPortRow = Boolean(info.supported && !retired && turnedOff && info.portAvailable && pendingMode !== 'off');
      portRow.hidden = !showPortRow;
      portBtn.disabled = busy;
    }

    const managed = Boolean(info.launcher?.managed);
    const conflict = Boolean(info.launcher?.exists && !managed);
    if (launcherBtn && launcherDesc) {
      launcherBtn.disabled = busy || !info.supported || conflict;
      launcherBtn.textContent = managed ? '删除直启图标' : '生成直启图标';
      launcherDesc.textContent = managed
        ? '已生成 ~/Applications/Antigravity (ThreadWarp).app。冷启动时会打开本机调试端口，已保存的关闭偏好仍然有效。'
        : conflict
          ? '个人「应用程序」目录已存在同名外部应用，为避免覆盖已停用此项。'
          : '直启图标会在冷启动时打开本机调试端口，保留增强模式开关设置。';
    }
    if (!card.hidden && card.contains(focused) && (focused.disabled || !focused.getClientRects().length)) {
      close?.focus({ preventScroll: true });
    }
  }

  async function refresh() {
    if (busy && !relaunchPoll) return;
    const gen = ++reqGen;
    try {
      const res = await postTo('enhanced', { action: 'status' }, AbortSignal.timeout(5000));
      if (gen !== reqGen) return;
      if (res && res.ok) {
        info = res;
        if (!busy && pendingMode && !info.retired && ((pendingMode === 'on' && info.enabled && info.portAvailable) || (pendingMode === 'off' && !info.portAvailable))) {
          pendingMode = '';
        }
        applyOutcome(res);
        paint();
      }
    } catch {
    } finally {
      if (entry.hidden) {
        entry.hidden = false;
        paint();
      }
    }
  }

  function dismiss(restore = false) {
    if (card.hidden) return;
    const target = owner;
    card.hidden = true;
    if (!busy) pendingMode = '';
    owner = null;
    entry.setAttribute('aria-expanded', 'false');
    paint();
    if (restore) target?.focus({ preventScroll: true });
  }

  window.__twCloseEnhanced = () => dismiss(false);

  function show(button) {
    closePanel();
    closeKeyword();
    window.__twCloseUpdates?.();
    owner = button || entry;
    card.hidden = false;
    if (!busy) {
      setNotice('');
      pendingMode = '';
    }
    entry.setAttribute('aria-expanded', 'true');
    paint();
    close?.focus({ preventScroll: true });
    void refresh();
  }

  entry.onclick = () => {
    if (!card.hidden) { dismiss(false); return; }
    show(entry);
  };
  close.onclick = () => dismiss(true);

  toggle.onchange = async (e) => {
    if (!e.isTrusted || busy || !info.supported) {
      paint();
      return;
    }
    const want = toggle.checked;
    setNotice('');

    // Retired plugin version always requires one restart to load the new build.
    if (info.retired) {
      pendingMode = want ? 'on' : 'off';
      paint();
      confirmBox.scrollIntoView({ block: 'nearest' });
      confirmRun?.focus({ preventScroll: true });
      return;
    }

    // Turning ON when no debug port is currently open needs one graceful restart.
    if (want && !info.portAvailable) {
      pendingMode = 'on';
      paint();
      confirmBox.scrollIntoView({ block: 'nearest' });
      confirmRun?.focus({ preventScroll: true });
      return;
    }

    // Instant hot-toggle: turning OFF (always zero-restart!) or turning ON while port is ready.
    pendingMode = '';
    reqGen += 1;
    busy = true;
    paint();
    try {
      const res = await postTo('enhanced', { action: 'toggle', enabled: want }, AbortSignal.timeout(8000));
      if (!res?.ok) throw Error(res?.error || '切换增强模式失败。');
      info = res;
      if (res.needsRestart && want) {
        pendingMode = 'on';
        setNotice(res.message || '当前未检测到调试端口，需重启一次客户端以开启。', false);
      } else {
        setNotice(res.message || (want ? '已立即开启增强模式。' : '已立即关闭增强模式。'), false);
        syncSidecarBridgeUI();
      }
    } catch (err) {
      setNotice(err?.message || '切换失败，请稍后重试。', true);
    } finally {
      busy = false;
      paint();
      if (pendingMode) {
        confirmBox.scrollIntoView({ block: 'nearest' });
        confirmRun?.focus({ preventScroll: true });
      }
    }
  };

  if (portBtn) {
    portBtn.onclick = (e) => {
      if (!e.isTrusted || busy || !info.supported) return;
      setNotice('');
      pendingMode = 'off';
      paint();
      confirmBox.scrollIntoView({ block: 'nearest' });
      confirmRun?.focus({ preventScroll: true });
    };
  }

  confirmCancel.onclick = () => {
    if (busy) return;
    pendingMode = '';
    setNotice('');
    paint();
    toggle.focus({ preventScroll: true });
  };

  confirmRun.onclick = async (e) => {
    if (!e.isTrusted || busy || !pendingMode) return;
    const mode = pendingMode;
    reqGen += 1;
    busy = true;
    relaunchStartedAt = Date.now();
    relaunchId = '';
    clearRelaunchTimers();
    setNotice(mode === 'on' ? '正在优雅重启 Antigravity 并开启增强模式…' : '正在优雅重启 Antigravity 以关闭底层调试端口…', false);
    paint();
    try {
      const res = await postTo('enhanced', { action: 'relaunch', mode, confirm: true }, AbortSignal.timeout(10000));
      if (!res?.ok) throw Error(res?.error || '未能启动重启流程。');
      if (res.relaunching) {
        if (Number.isFinite(res.startedAt)) relaunchStartedAt = res.startedAt;
        relaunchId = res.requestId || '';
        setNotice(`已通知 ${res.appName || 'Antigravity'} 优雅重启，正在等待客户端正常退出…`, false);
        paint();
        relaunchPoll = setInterval(() => { if (!document.hidden && busy) void refresh(); }, 2500);
        relaunchTimer = setTimeout(() => {
          clearRelaunchTimers();
          if (!busy) return;
          busy = false;
          pendingMode = '';
          relaunchStartedAt = 0;
          relaunchId = '';
          setNotice('尚未收到重启结果。请检查是否有未保存提示，并核对客户端状态。', true);
          void refresh();
          paint();
        }, 60000);
      } else {
        busy = false;
        pendingMode = '';
        relaunchStartedAt = 0;
        info = { ...info, ...res };
        if (res.message) setNotice(res.message, false);
        syncSidecarBridgeUI();
        paint();
      }
    } catch (err) {
      clearRelaunchTimers();
      busy = false;
      relaunchStartedAt = 0;
      setNotice(err?.message || '重启失败，请先保存草稿后手动重启。', true);
      paint();
    }
  };

  if (launcherBtn) {
    launcherBtn.onclick = async (e) => {
      if (!e.isTrusted || busy || !info.supported) return;
      const action = info.launcher?.managed ? 'remove_launcher' : 'install_launcher';
      reqGen += 1;
      busy = true;
      setNotice('');
      paint();
      try {
        const res = await postTo('enhanced', { action }, AbortSignal.timeout(10000));
        if (!res?.ok) throw Error(res?.error || '操作失败。');
        info = res;
        setNotice(res.message || (action === 'install_launcher' ? '已生成直启图标。' : '已删除直启图标。'), false);
      } catch (err) {
        setNotice(err?.message || '操作失败，请检查目录权限。', true);
      } finally {
        busy = false;
        paint();
      }
    };
  }

  document.addEventListener('click', (e) => {
    if (!card.hidden && !card.contains(e.target) && !entry.contains(e.target)) dismiss(false);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (card.hidden || $('drawer').open) return;
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      dismiss(card.contains(e.target) || Boolean(owner));
    } else if (card.contains(e.target) && !e.ctrlKey && !e.metaKey && e.key !== 'Tab') {
      e.stopPropagation();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      dismiss(false);
    } else if (e.key === 'Tab' && card.contains(e.target)) {
      const buttons = [...card.querySelectorAll('button:not(:disabled),input:not(:disabled)')].filter((el) => el.getClientRects().length);
      if (buttons.length && e.target === (e.shiftKey ? buttons[0] : buttons.at(-1))) {
        if (owner) e.preventDefault();
        dismiss(true);
      }
    }
  }, true);

  void refresh();
  setTimeout(() => { if (!busy) void refresh(); }, 2500);
  setInterval(() => { if (!document.hidden && !busy) void refresh(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
}
