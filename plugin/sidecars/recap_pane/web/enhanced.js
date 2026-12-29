// macOS native-only Enhanced Mode toggle card. Never auto-restarts Antigravity
// without an explicit trusted click from the user.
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
  const launcherBtn = $('enhanced-launcher-btn');
  const launcherDesc = $('enhanced-launcher-desc');
  if (!card || !entry || !toggle) return;

  let info = {
    supported: true,
    active: false,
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

  function applyOutcome(res) {
    const out = res?.lastOutcome;
    if (!out || out.ok || !out.error || !Number.isFinite(out.at)) return;
    // Ignore stale failed outcomes once actual client state already matches the requested mode.
    if (!res.retired && ((out.mode === 'on' && res.active) || (out.mode === 'off' && !res.active))) {
      seenOutcomeAt = Math.max(seenOutcomeAt, out.at);
      return;
    }
    if (busy && relaunchStartedAt && out.at >= relaunchStartedAt - 1000) {
      clearRelaunchTimers();
      busy = false;
      pendingMode = '';
      relaunchStartedAt = 0;
      seenOutcomeAt = out.at;
      setNotice(out.error, true);
      return;
    }
    if (!busy && out.at > seenOutcomeAt) {
      seenOutcomeAt = out.at;
      setNotice(out.error, true);
    }
  }

  function paint() {
    const focused = document.activeElement;
    const active = Boolean(info.active);
    const retired = Boolean(info.retired);
    entry.classList.toggle('is-active', active && !retired);
    entry.querySelector('span:last-child').textContent = retired
      ? '需重启'
      : active
        ? '增强已开'
        : '增强模式';
    entry.title = retired
      ? '插件已换版，请重启 Antigravity 生效'
      : active
        ? 'macOS 增强模式已开启 · 点击管理或关闭'
        : 'macOS 增强模式未开启 · 点击一键开启';

    card.dataset.active = String(active && !retired);
    card.setAttribute('aria-busy', String(busy));

    if (!info.supported) {
      stateLabel.textContent = '当前环境不可用';
      stateDesc.textContent = '请将 Antigravity 安装在系统或个人的「应用程序」目录后重试。';
    } else if (retired) {
      const ver = info.retiredVersion ? `（v${info.retiredVersion}）` : '';
      stateLabel.textContent = `插件已换版${ver} · 需重启生效`;
      stateDesc.textContent = '磁盘上的插件版本已更新。拨动开关并确认即可重启 Antigravity，以增强模式或标准模式重新加载新版。';
    } else if (active) {
      stateLabel.textContent = info.connected ? '已开启 · 桥接已连接' : '已开启 · 调试端口就绪';
      stateDesc.textContent = '已启用输入框开关、主聊天模型跟随，以及关键词一键跳回主对话高亮原句。';
    } else {
      stateLabel.textContent = '未开启 · 当前为标准侧栏';
      stateDesc.textContent = '开启后将获得输入框旁一键开关、自动跟随主模型，以及跳回主聊天高亮原句。';
    }

    toggle.checked = pendingMode ? pendingMode === 'on' : active;
    toggle.disabled = busy || !info.supported;

    if (pendingMode) {
      confirmBox.hidden = false;
      confirmText.textContent = pendingMode === 'on'
        ? `开启增强模式需要优雅重启一次 ${info.appName || 'Antigravity'}（请先保存未发送草稿并等回复结束）。调试接口仅监听本机 127.0.0.1，请仅在可信电脑开启。`
        : `关闭增强模式需要正常重启一次 ${info.appName || 'Antigravity'} 以关闭本机调试接口，请先保存未发送草稿。`;
      confirmRun.textContent = busy
        ? '正在重启客户端…'
        : pendingMode === 'on'
          ? '立即重启并开启'
          : '立即重启并关闭';
      confirmRun.disabled = busy;
      confirmCancel.disabled = busy;
    } else {
      confirmBox.hidden = true;
    }

    const managed = Boolean(info.launcher?.managed);
    const conflict = Boolean(info.launcher?.exists && !managed);
    if (launcherBtn && launcherDesc) {
      launcherBtn.disabled = busy || !info.supported || conflict;
      launcherBtn.textContent = managed ? '删除直启图标' : '生成直启图标';
      launcherDesc.textContent = managed
        ? '已生成 ~/Applications/Antigravity (ThreadWarp).app，从启动台或聚焦搜索打开即默认进入增强模式。'
        : conflict
          ? '个人「应用程序」目录已存在同名外部应用，为避免覆盖已停用此项。'
          : '在 ~/Applications 生成直启图标，以后点它启动默认即为增强模式，无需再手动重启。';
    }
    if (!card.hidden && card.contains(focused) && (focused.disabled || !focused.getClientRects().length)) {
      close?.focus({ preventScroll: true });
    }
  }

  async function refresh() {
    const gen = reqGen;
    try {
      const res = await postTo('enhanced', { action: 'status' }, AbortSignal.timeout(5000));
      if (gen !== reqGen) return;
      if (res && res.ok) {
        info = res;
        if (!busy && pendingMode && !info.retired && ((pendingMode === 'on' && info.active) || (pendingMode === 'off' && !info.active))) {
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

  // Silent mutual-exclusion hook so panels/update card can close this card without stealing focus.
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

  toggle.onchange = () => {
    if (busy || !info.supported) return;
    const want = toggle.checked ? 'on' : 'off';
    setNotice('');
    if (!info.retired && ((want === 'on' && info.active) || (want === 'off' && !info.active))) {
      pendingMode = '';
    } else {
      pendingMode = want;
    }
    paint();
    if (pendingMode) {
      confirmBox.scrollIntoView({ block: 'nearest' });
      confirmRun?.focus({ preventScroll: true });
    }
  };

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
    clearRelaunchTimers();
    setNotice(mode === 'on' ? '正在优雅重启 Antigravity 并开启增强模式…' : '正在优雅重启 Antigravity 并关闭增强模式…', false);
    paint();
    try {
      const res = await postTo('enhanced', { action: 'relaunch', mode, confirm: true }, AbortSignal.timeout(10000));
      if (!res?.ok) throw Error(res?.error || '未能启动重启流程。');
      if (res.relaunching) {
        if (Number.isFinite(res.startedAt)) relaunchStartedAt = res.startedAt;
        setNotice(`已通知 ${res.appName || 'Antigravity'} 优雅重启，几秒后将自动重新打开…`, false);
        paint();
        // Poll during graceful quit so any 18s abort/timeout surfaces immediately even if card stays open.
        relaunchPoll = setInterval(() => { if (!document.hidden && busy) void refresh(); }, 2500);
        relaunchTimer = setTimeout(() => {
          clearRelaunchTimers();
          if (!busy) return;
          busy = false;
          pendingMode = '';
          relaunchStartedAt = 0;
          void refresh();
          paint();
        }, 21000);
      } else {
        busy = false;
        pendingMode = '';
        relaunchStartedAt = 0;
        info = { ...info, ...res };
        if (res.message) setNotice(res.message, false);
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
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !busy) void refresh(); });
}
