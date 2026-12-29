// Served together with copyLightQuoteWithVerify in the native-compatible recap.js.

const $ = (id) => document.getElementById(id);
const isMacKeyboard = () => /^mac/i.test(navigator.userAgentData?.platform || navigator.platform);
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const shortText = (s, n = 16) => {
  if (s.length <= n) return s;
  const cut = s.slice(0,n-1).replace(/[\uD800-\uDBFF]$/,'');
  return cut+'…';
};

const BADGE_LABEL = {
  executed_change: '已修改',
  proposal_only: '方案',
  investigation_finding: '调研',
  verification_result: '验证',
  clarification: '澄清',
  pending_reply: '待回复', progress: '仅有进度', interrupted: '已中断',
};
const CHANGE_LABEL = {
  created: '首次提出', refined: '调整', deferred: '暂缓', superseded: '已替代',
  retroactive_correction: '修正早先理解', rolled_back: '回滚', verified: '确认结果', reaffirmed: '重申',
};
const STATUS_LABEL = {
  active: '生效',
  deferred: '暂缓',
  rejected: '已否决',
  superseded: '已替代',
  pending_confirmation: '待确认',
  discussion_only: '讨论中',
  not_applicable: '不适用',
  executed: '已执行',
  not_started: '未见执行证据',
  rolled_back: '已回滚',
  partially_executed: '部分执行',
  verified: '已验证',
  partially_verified: '部分验证',
  failed: '未通过',
  unverified: '未验证',
  result_accepted: '结果已认可',
  result_rejected: '结果被退回',
  plan_approved_result_pending: '已批准·待验收',
  explicitly_approved: '已同意',
  unconfirmed_pending: '未确认',
  partial_or_conditional: '附条件暂缓',
  explicitly_rejected: '已拒绝',
};
const SCOPE_LABEL = {
  turn_scoped: '单轮限定',
  persistent: '持续生效',
  conditional: '附条件暂缓',
  item_scoped: '条目级',
};
const fmtStatus = (val, dimIdx) =>
  val === 'not_applicable' ? (dimIdx === 1 ? '无写操作' : dimIdx === 2 ? '无需验证' : '不适用') : STATUS_LABEL[val] || val;

// =========================================================================
// Theme Sync (follows Antigravity preload.js injected CSS vars + OS fallback)
// =========================================================================
function syncThemeFromHost() {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--background, #fdfdfb)';
  document.documentElement.appendChild(probe);
  if (!getComputedStyle(document.documentElement).getPropertyValue('--background')) {
    probe.remove();
    document.documentElement.dataset.theme=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
    return;
  }
  const c = getComputedStyle(probe).color;
  probe.remove();
  const nums = (c.match(/[\d.]+/g) || []).map(Number);
  if (nums.length >= 3) {
    const scale = c.startsWith('color(') ? 1 : 255;
    const [r, g, b] = nums.slice(0, 3).map((n) => n / scale);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const theme = lum < 0.5 ? 'dark' : 'light';
    if (document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
  }
}
syncThemeFromHost();
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change',syncThemeFromHost);
new MutationObserver(syncThemeFromHost).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });

// =========================================================================
// Bound Conversation Identity & Strict Session Isolation
// =========================================================================
function readBoundConversationId() {
  if (typeof window.sidecar?.conversationId === 'string' && window.sidecar.conversationId.trim()) {
    return window.sidecar.conversationId.trim();
  }
  if (typeof window.__ANTIGRAVITY_SIDECAR_CONFIG__?.conversationId === 'string' && window.__ANTIGRAVITY_SIDECAR_CONFIG__.conversationId.trim()) {
    return window.__ANTIGRAVITY_SIDECAR_CONFIG__.conversationId.trim();
  }
  const rawSearch =
    (typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === 'string' && window.__ANTIGRAVITY_SIDECAR_SEARCH__) ||
    window.location.search ||
    '';
  const params = new URLSearchParams(rawSearch);
  return (params.get('conversationId') || '').trim();
}

const urlFlags = new URLSearchParams(
  (typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === 'string' && window.__ANTIGRAVITY_SIDECAR_SEARCH__) ||
    window.location.search ||
    '',
);
const lazyInitMode = urlFlags.get('lazy') === '1';

const state = {
  boundConvId: '',
  requestGen: 0,
  drawerReqGen: 0,
  drawerTarget: 0,
  drawerController: null,
  abortCtrl: null,
  phase: 'boot', // boot | no_identity | empty | indexed_only | ready | error
  errorText: '',
  index: null,
  recap: null,
  delta: null,
  resumeExpanded: false,
  readUndo: null,
  bookmarkNotice: '',
  pendingNewTurns: 0,
  view: 'chat', // chat | decisions | history
  tier: 'medium', // brief | medium | detailed
  chatFilter: 'all', // all | changed | failed | attached | pinned
  exportScope: 'full',
  exportPrivate: false,
  exportDraft: false,
  pins: new Set(),
  searchSpeaker: 'all',
  matchCase: false,
  decisionFilter: 'active', // active | pending | deferred | closed | all
  moduleFilter: 'all',
  sinceBookmark: false,
  query: '',
  searchHits: new Map(),
  searchNote: '',
  links: [],
  activeQuote: '',
  activeRawQuote: '',
  activeQuoteAllowed: false,
  activeQuoteConvId: '',
  activeDrawerTurn: 0,
  activeDrawerSpeaker: 'user',
  activeDrawerTotalTurns: 0,
  drawerOwner: null,
  copySeq: 0,
  lastCacheNote: '',
  pollInFlight: false,
};

const storageKey = (convId) => `recap:v1:${convId}:bookmark`;
const pinStorageKey = (convId) => `recap:v1:${convId}:pins`;
const LRU_INDEX_KEY = 'recap:v1:lru';
// A selected file belongs only to this tab. A reload can restore its read
// marks, but reopening the file starts a separate snapshot and scope.
const readingStore = () => smart.snapshot ? sessionStorage : localStorage;

function touchStorageLru(convId) {
  if (!convId || smart.snapshot) return;
  try {
    const raw = JSON.parse(localStorage.getItem(LRU_INDEX_KEY) || '[]');
    const list = Array.isArray(raw) ? raw.filter((id) => typeof id === 'string' && id !== convId) : [];
    list.push(convId);
    while (list.length > 64) {
      const evicted = list.shift();
      try {
        localStorage.removeItem(storageKey(evicted));
        localStorage.removeItem(pinStorageKey(evicted));
      } catch {}
    }
    localStorage.setItem(LRU_INDEX_KEY, JSON.stringify(list));
  } catch {}
}

// Cache validated turn numbers in memory. Older releases only stored numbers,
// so they can be bound to the current content once, at first successful load.
function readPins() {
  const raw = JSON.parse(readingStore().getItem(pinStorageKey(state.boundConvId)) || '[]');
  if (Array.isArray(raw)) return raw.map(turn => ({turn, legacy:true}));
  return raw?.version === 2 && Array.isArray(raw.items) ? raw.items : [];
}

function savePins(items) {
  const key = pinStorageKey(state.boundConvId);
  if (items.length) {
    readingStore().setItem(key, JSON.stringify({version:2, items}));
    touchStorageLru(state.boundConvId);
  } else readingStore().removeItem(key);
}

function refreshPins(migrate = false) {
  state.pins.clear();
  const turns = state.recap?.turnSummaries || [];
  if (!turns.length || !state.boundConvId) return;
  try {
    const items = readPins();
    const valid = [];
    for (const item of items) {
      const n = item?.turn;
      if (!Number.isSafeInteger(n) || n < 1 || state.pins.has(n)) continue;
      const hash = turns[n - 1]?.contentHash;
      if (!hash || (!item.legacy && item.hash !== hash)) continue;
      state.pins.add(n);
      valid.push({turn:n, hash});
    }
    if (migrate && items.some(item => item?.legacy)) savePins(valid);
    if (migrate && items.length > valid.length) toast('原文已变更或截断，已隐藏不匹配的收藏。');
  } catch {
    if (migrate) toast('无法读取或迁移本地收藏，请检查存储空间。');
  }
  if (state.chatFilter === 'pinned' && !state.pins.size) state.chatFilter = 'all';
}

function isPinned(turnNum) {
  return state.pins.has(turnNum);
}

function togglePin(turnNum) {
  const hash = state.recap?.turnSummaries[turnNum - 1]?.contentHash;
  if (!hash || !state.boundConvId || readBoundConversationId() !== state.boundConvId || !Number.isInteger(turnNum)) return;
  try {
    // An older window may have a shorter snapshot. Preserve unrelated pins.
    const items = readPins().filter(item => Number.isSafeInteger(item?.turn) && item.turn > 0);
    const next = items.filter(item => item.turn !== turnNum).map(item => item.legacy ?
      {turn:item.turn, hash:state.recap.turnSummaries[item.turn - 1]?.contentHash} : item)
      .filter(item => typeof item.hash === 'string');
    if (!items.some(item => item.turn === turnNum && (item.legacy || item.hash === hash))) {
      next.push({turn:turnNum, hash});
    }
    savePins(next.sort((a,b)=>a.turn-b.turn));
    refreshPins();
    retainPlace();
  } catch {
    toast('本地存储不可用，无法保存收藏状态。');
  }
}

function getBookmarkRecord(convId = state.boundConvId) {
  if (!convId) return null;
  try {
    const raw = readingStore().getItem(storageKey(convId));
    if (!raw) return null;
    if (/^\d+$/.test(raw)) {
      const n = Number(raw);
      return Number.isInteger(n) && n >= 1 ? { turn: n, prefixHash: '', prefixHashes: [] } : null;
    }
    const parsed = JSON.parse(raw);
    if (parsed && Number.isInteger(parsed.turn) && parsed.turn >= 1) {
      return {
        turn: parsed.turn,
        prefixHash: typeof parsed.prefixHash === 'string' ? parsed.prefixHash : '',
        prefixHashes: Array.isArray(parsed.prefixHashes) ? parsed.prefixHashes : [],
      };
    }
    return null;
  } catch {
    return null;
  }
}

function getBookmark(convId = state.boundConvId) {
  const record = getBookmarkRecord(convId);
  if (!record) return 0;
  if (state.recap && convId === state.boundConvId) {
    const turn = state.recap.turnSummaries[record.turn - 1];
    if (!turn || (record.prefixHash && record.prefixHash !== turn.prefixHash)) return 0;
  }
  return record.turn;
}

function writeBookmarkRecord(convId, record) {
  if (!convId) return;
  try {
    if (record && Number.isInteger(record.turn) && record.turn >= 1) {
      readingStore().setItem(storageKey(convId), JSON.stringify(record));
      touchStorageLru(convId);
    } else {
      readingStore().removeItem(storageKey(convId));
    }
    return true;
  } catch {
    toast('本地存储不可用，无法保存已读位置。');
    return false;
  }
}

function setBookmark(turnNum, {undo=false}={}) {
  if (!state.boundConvId || readBoundConversationId()!==state.boundConvId || !state.recap) return;
  cancelPendingQuick();
  const before=getBookmark();
  state.bookmarkNotice = '';
  if (turnNum > 0) {
    const summaries = state.recap?.turnSummaries || [];
    const prefixHashes = summaries.slice(0, turnNum).map((t) => t.prefixHash || '');
    const prefixHash = prefixHashes[turnNum - 1] || '';
    if (!prefixHash || !writeBookmarkRecord(state.boundConvId, { turn: turnNum, prefixHash, prefixHashes })) return;
  } else {
    if (!writeBookmarkRecord(state.boundConvId, null)) return;
    state.sinceBookmark = false;
  }
  state.readUndo=undo ? {before,after:turnNum,fingerprint:state.recap.fingerprint} : null;
  state.resumeExpanded=false;
  if (turnNum>=state.recap.turnSummaries.length) state.sinceBookmark=false;
  // Compute delta locally so toggling a bookmark never interrupts an active AI job.
  if (state.recap) {
    state.delta = turnNum > 0 ? computeDeltaSinceTurn(state.recap, turnNum) : null;
    retainPlace();
  } else {
    render();
  }
}

/**
 * Reconciles a persisted bookmark `{ turn, prefixHash, prefixHashes }` against the live recap.
 * If the bookmarked turn was edited, truncated, or forked (prefix mismatch or out-of-bounds),
 * rolls back to the last intact matching prefix turn (or clears) and surfaces a clear notice!
 */
function reconcileBookmarkWithRecap(convId, recap) {
  const rec = getBookmarkRecord(convId);
  if (!rec) return { changed: false, effectiveTurn: 0 };
  const summaries = recap?.turnSummaries || [];
  const total = summaries.length;

  const outOfBounds = rec.turn > total;
  const liveAtTurn = !outOfBounds ? summaries[rec.turn - 1] : null;
  const hashMismatch = Boolean(!outOfBounds && rec.prefixHash && liveAtTurn?.prefixHash && liveAtTurn.prefixHash !== rec.prefixHash);

  if (!outOfBounds && !hashMismatch) {
    return { changed: false, effectiveTurn: rec.turn };
  }

  // Find longest still-matching prefix before the edited/forked turn
  let intactTurn = 0;
  if (Array.isArray(rec.prefixHashes) && rec.prefixHashes.length > 0) {
    const limit = Math.min(rec.prefixHashes.length, total);
    while (intactTurn < limit && rec.prefixHashes[intactTurn] && summaries[intactTurn]?.prefixHash === rec.prefixHashes[intactTurn]) {
      intactTurn++;
    }
  } else if (!outOfBounds && rec.turn > 1) {
    intactTurn = rec.turn - 1;
  }

  if (intactTurn > 0) {
    const newHashes = summaries.slice(0, intactTurn).map((t) => t.prefixHash || '');
    writeBookmarkRecord(convId, { turn: intactTurn, prefixHash: newHashes[intactTurn - 1] || '', prefixHashes: newHashes });
    state.bookmarkNotice = `原已读标记（第 ${rec.turn} 轮）所处内容已变更或分叉，已自动回退已读基准至第 ${intactTurn} 轮，以便查看后续变化。`;
    return { changed: true, effectiveTurn: intactTurn };
  }

  writeBookmarkRecord(convId, null);
  state.sinceBookmark = false;
  state.bookmarkNotice = `原已读标记（第 ${rec.turn} 轮）已失效（原文变更或超界），已自动清除，当前展示全量变化。`;
  return { changed: true, effectiveTurn: 0 };
}

window.addEventListener('storage', event => {
  if (smart.snapshot) return;
  const id = state.boundConvId;
  if (!id || !state.recap || readBoundConversationId() !== id) return;
  if (event.key !== null && ![pinStorageKey(id),storageKey(id)].includes(event.key)) return;
  refreshPins();
  if (event.key!==pinStorageKey(id)) cancelPendingQuick();
  state.readUndo=null;
  // Never move another window's bookmark back using an older snapshot.
  const bm = getBookmark();
  state.delta = computeDeltaSinceTurn(state.recap, bm);
  if (!state.delta?.newTurns.length) state.sinceBookmark = false;
  retainPlace();
});

async function sidecarGetJson(path, signal) {
  if (!window.sidecar?.fetch) throw new Error('宿主连接尚未就绪，请重新打开 ThreadWarp。');
  const [endpoint, query] = path.split('?');
  const res = await window.sidecar.fetch(endpoint, {
    method: 'POST', signal, cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.fromEntries(new URLSearchParams(query))),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok && data.error) throw new Error(data.error);
  return data;
}

function resetForSessionSwitch(nextConvId) {
  clearFeatures();
  state.requestGen++;
  invalidateDrawer();
  state.copySeq++;
  if (state.abortCtrl) {
    try { state.abortCtrl.abort(); } catch {}
    state.abortCtrl = null;
  }
  if ($('drawer').open) closeDrawer();
  $('drawer-body').replaceChildren();
  $('drawer-excerpt').textContent = '';
  resetDrawerDetails();
  for (const id of ['drawer-title','drawer-status','copy-notice']) $(id).textContent = '';
  $('drawer-host').disabled = true;
  $('drawer-candidates').hidden = true;
  $('drawer-candidates').innerHTML = '';
  $('manual-copy').hidden = true;
  $('manual-copy').value = '';
  $('btn-copy').disabled = true;
  if ($('btn-copy-raw')) $('btn-copy-raw').disabled = true;
  if ($('turn-rail')) {
    $('turn-rail').hidden = true;
    $('turn-rail').innerHTML = '';
  }
  if ($('export-status')) $('export-status').textContent = '';
  if ($('compat-summary')) $('compat-summary').textContent = smart.offline ? '检查本机版本与日志读取状态。' : '检查本机版本、日志和增强模式状态。';

  state.pins.clear();
  state.readUndo=null;
  state.resumeExpanded=false;
  state.searchSpeaker = 'all';
  state.matchCase = false;
  resetExport();
  state.boundConvId = nextConvId;
  state.phase = 'boot';
  state.index = null;
  state.recap = null;
  state.delta = null;
  state.bookmarkNotice = '';
  state.pendingNewTurns = 0;
  state.errorText = '';
  state.sinceBookmark = false;
  state.chatFilter = 'all';
  state.decisionFilter = 'active';
  state.moduleFilter = 'all';
  state.lastCacheNote = '';
  state.query = '';
  searchOriginals();
  state.links = [];
  state.activeQuote = '';
  state.activeRawQuote = '';
  state.activeQuoteAllowed = false;
  state.activeQuoteConvId = '';
  state.activeDrawerTurn = 0;
  state.activeDrawerTotalTurns = 0;
  $('search-input').value = '';
  $('turn-find').value = '';
  // Synchronously wipe old session DOM immediately before any async fetch!
  $('banner-slot').innerHTML = '';
  $('content').innerHTML = '<div class="empty">正在切换会话并加载轻量索引…</div>';
  renderTopMeta();
}

function showEmptyConversation() {
  // Dropping all turns also invalidates quotes and rankings, even if the
  // same conversation is later restored with the exact same fingerprint.
  if (state.recap) resetForSessionSwitch(state.boundConvId);
  state.phase = 'empty';
  render();
}

async function loadIndexAndMaybeRecap({ autoGenerate = !lazyInitMode } = {}) {
  const convId = readBoundConversationId();
  if (convId !== state.boundConvId) {
    resetForSessionSwitch(convId);
  }
  if (!convId) {
    state.phase = 'no_identity';
    state.errorText = '当前侧栏未绑定有效会话 ID，已拒绝猜测或读取其他会话。请在具体会话的右侧栏打开本插件。';
    render();
    return;
  }

  const reqGen = ++state.requestGen;
  if (state.abortCtrl) {
    try { state.abortCtrl.abort(); } catch {}
  }
  const ctrl = new AbortController();
  state.abortCtrl = ctrl;

  try {
    const idxRes = await sidecarGetJson(`/api/index?conversationId=${encodeURIComponent(convId)}`, ctrl.signal);
    // Drop stale response immediately if session switched or newer request superseded
    if (reqGen !== state.requestGen || readBoundConversationId() !== convId || idxRes.conversationId !== convId) return;

    if (!idxRes.ok) {
      state.phase = idxRes.state === 'no_identity' ? 'no_identity' : 'error';
      state.errorText = idxRes.error || '无法读取当前会话索引。';
      render();
      return;
    }

    state.index = idxRes;
    state.pendingNewTurns = 0;

    if (idxRes.state === 'empty_conversation' || (idxRes.turnIndex || []).length === 0) {
      return showEmptyConversation();
    }

    if (!autoGenerate) {
      state.phase = 'indexed_only';
      render();
      return;
    }

    await refreshRecap({ force: false, reqGenOverride: reqGen });
  } catch (err) {
    if (err?.name === 'AbortError') return;
    if (reqGen !== state.requestGen || readBoundConversationId() !== convId) return;
    state.phase = 'error';
    state.errorText = `读取当前会话索引失败：${err?.message || err}`;
    render();
  }
}

async function refreshRecap({ force = false, silent = false, reqGenOverride = null } = {}) {
  const convId = readBoundConversationId();
  if (!convId) {
    resetForSessionSwitch('');
    state.phase = 'no_identity';
    render();
    return;
  }
  if (convId !== state.boundConvId) {
    resetForSessionSwitch(convId);
  }

  const reqGen = reqGenOverride ?? ++state.requestGen;
  if (!reqGenOverride) {
    if (state.abortCtrl) {
      try { state.abortCtrl.abort(); } catch {}
    }
    state.abortCtrl = new AbortController();
  }
  const signal = state.abortCtrl?.signal;
  if (!silent) $('btn-refresh').disabled = true;

  try {
    const bm = getBookmark(convId);
    const qs = new URLSearchParams({ conversationId: convId });
    if (force) qs.set('force', '1');
    if (bm > 0) qs.set('sinceTurn', String(bm));

    const data = await sidecarGetJson(`/api/recap?${qs.toString()}`, signal);
    // Strict stale-async guard: drop if session or generation changed!
    if (reqGen !== state.requestGen || readBoundConversationId() !== convId || data.conversationId !== convId) return;

    if (!data.ok) {
      state.phase = data.state === 'no_identity' ? 'no_identity' : 'error';
      state.errorText = data.error || '生成复盘失败。';
      render();
      return;
    }
    if (data.state === 'empty_conversation' || !data.recap) {
      return showEmptyConversation();
    }

    const previous=state.recap?.fingerprint;
    state.recap = data.recap;
    if (previous!==data.recap.fingerprint) state.readUndo=null;
    refreshPins(true);
    searchOriginals();
    const bmSync = reconcileBookmarkWithRecap(convId, data.recap);
    state.delta = computeDeltaSinceTurn(data.recap, bmSync.effectiveTurn);
    if (!state.delta?.newTurns.length) state.sinceBookmark=false;
    state.pendingNewTurns = 0;
    state.phase = 'ready';

    const cm = data.recap.cacheMeta || {};
    if (cm.refreshMode === 'cached_unchanged') state.lastCacheNote = '缓存命中（无新增轮次）';
    else if (cm.refreshMode === 'incremental_append') state.lastCacheNote = `增量刷新：复用 ${cm.reusedTurnCount} 轮，新增 ${cm.rebuiltTurnCount} 轮`;
    else if (cm.refreshMode === 'fork_or_edit_rebuild') state.lastCacheNote = `分叉/编辑重建：保留前 ${cm.reusedTurnCount} 轮，从第 ${cm.divergedAtTurn} 轮起重建`;
    else state.lastCacheNote = `本地离线已生成 ${data.recap.analyzedThroughTurn} 轮`;

    retainPlace();
    afterRecap(previous);
  } catch (err) {
    if (err?.name === 'AbortError') return;
    if (reqGen !== state.requestGen || readBoundConversationId() !== convId) return;
    state.phase = 'error';
    state.errorText = `生成本地复盘失败：${err?.message || err}`;
    render();
  } finally {
    $('btn-refresh').disabled = false;
  }
}

async function pollIndexChanges() {
  if (document.hidden || state.pollInFlight) return;
  const convId = readBoundConversationId();
  if (convId !== state.boundConvId) {
    await loadIndexAndMaybeRecap({ autoGenerate: !lazyInitMode });
    return;
  }
  if (!convId || !state.recap || smart.snapshot) return;
  state.pollInFlight = true;
  const expectedGen = state.requestGen;
  try {
    const qs = new URLSearchParams({ conversationId: convId, etag: state.recap.fingerprint });
    const res = await sidecarGetJson(`/api/index?${qs.toString()}`);
    if (expectedGen !== state.requestGen || readBoundConversationId() !== convId || res.conversationId !== convId) return;
    if (res.ok && !res.unchanged && res.fingerprint !== state.recap.fingerprint) {
      const diff = Math.max(0, (res.stats?.turnCount || 0) - (state.recap.analyzedThroughTurn || 0));
      state.pendingNewTurns = diff > 0 ? diff : -1; // -1 means edit/fork/update on existing turns
      cancelPendingQuick();
      renderBanners();
      renderTools();
    } else if (res.ok && state.pendingNewTurns && (res.unchanged || res.fingerprint===state.recap.fingerprint)) {
      state.pendingNewTurns=0;
      renderBanners();
      renderTools();
    }
  } catch {} finally {
    state.pollInFlight = false;
  }
}

// =========================================================================
// Rendering
// =========================================================================
const contains = (s, q = state.query) => state.matchCase ? String(s ?? '').includes(q)
  : String(s ?? '').toLowerCase().includes(q.toLowerCase());
function marked(text) {
  if (!state.query) return esc(text);
  try {
    const re = new RegExp(`(${state.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, state.matchCase ? 'gu' : 'giu');
    return String(text ?? '')
      .split(re)
      .map((p, i) => (i % 2 ? `<mark>${esc(p)}</mark>` : esc(p)))
      .join('');
  } catch {
    return esc(text);
  }
}

function registerRef(anchor, label) {
  return state.links.push({ anchor, label }) - 1;
}

function refChip(anchor, labelHtml, cls = 'chip-btn', extra = '') {
  if (!anchor) return '';
  const idx = registerRef(anchor, typeof labelHtml === 'string' ? labelHtml : '');
  const tip = `第 ${anchor.turnIndex} 轮 · ${anchor.speaker === 'user' ? '用户' : 'AI'} · ${anchor.blockId} · 点击高亮原文`;
  const details = extra || `title="${esc(tip)}"`;
  return `<button type="button" class="${cls}" data-ref="${idx}" ${details}>${labelHtml}</button>`;
}

function renderBanners() {
  const banners = [];
  if (state.view === 'chat' && state.searchNote) {
    banners.push(`<div class="banner info" role="status">${esc(state.searchNote)}</div>`);
  }
  if (state.bookmarkNotice) {
    banners.push(`<div class="banner warn"><span>${esc(state.bookmarkNotice)}</span><button type="button" data-action="dismiss-bm-notice">知道了</button></div>`);
  }
  if (state.pendingNewTurns !== 0) {
    const msg =
      state.pendingNewTurns > 0
        ? `检测到新增 ${state.pendingNewTurns} 轮对话，点击增量刷新同步摘要。`
        : '对话有变化，请刷新复盘。';
    banners.push(`<div class="banner info"><span>${esc(msg)}</span><button type="button" data-action="refresh-now">增量刷新</button></div>`);
  }
  const srcObj = state.recap || state.index;
  if (state.view !== 'chat' && state.phase === 'ready') {
    banners.push('<div class="sub">按原话和工具记录自动归类。涉及授权或验收时，请点开原文核对。</div>');
  }
  const warnings = srcObj?.warnings || [];
  if (srcObj && !srcObj.isHistoryComplete && state.phase === 'ready') {
    const message = srcObj.completeness === 'full_history_complete' ? '' : '部分记录不完整，决定清单为非终稿。';
    if(message) banners.push(`<div class="banner warn"><span>${message}</span></div>`);
  }
  // Keep the transcript in view on narrow panels. All source details stay accessible.
  if (warnings.length && state.phase === 'ready' && srcObj.completeness !== 'full_history_complete') {
    banners.push(`<details class="fold"><summary>日志说明（${warnings.length}）</summary>${warnings.map(w=>`<p>${esc(w)}</p>`).join('')}</details>`);
  }
  $('banner-slot').innerHTML = banners.join('');
}

// Derive the controls and cards from the same bookmark snapshot. Text search
// narrows the cards further, independently of the available category counts.
function itemScope(cutoff) {
  if (!state.recap || state.view === 'chat') return null;
  const view = state.recap.effectiveDecisionsView;
  const expired = new Set(view.expiredTurnScopedIds);
  const all = (state.recap.items || []).filter(it => (!cutoff || it.lastUpdatedAtTurn > cutoff) &&
    (state.view === 'history' || it.status4D?.requirementStatus !== 'discussion_only'));
  if (state.view === 'history') return { all, expired, cutoff };
  const group = ids => {
    const members = new Set(ids);
    return all.filter(it => members.has(it.id));
  };
  const groups = {
    active: group(view.activeIds),
    pending: group(view.pendingConfirmationIds),
    deferred: group(view.deferredIds),
    closed: group([...expired, ...view.supersededOrRejectedIds]),
    all,
  };
  return { groups, expired, cutoff };
}

function renderTopMeta(bm = getBookmark(), scope = null) {
  ($('update-brand') || $('page-title')).textContent=({chat:'ThreadWarp',decisions:'决定清单',history:'模块演变'})[state.view];
  renderTools();
  const shortId = state.boundConvId ? state.boundConvId.slice(0, 8) : '未绑定';
  const turnsCount = state.recap?.analyzedThroughTurn ?? state.index?.stats?.turnCount ?? 0;
  const summaryCount=Array.from(smart.pairs.values()).filter(e=>!e.partial && !e.localCount).length;
  $('session-meta').textContent = state.boundConvId ? `${turnsCount} 轮 · ${summaryCount ? "AI 已核对 "+summaryCount+" 轮" : "本地摘要"}` : '未绑定当前会话';
  if (state.boundConvId) {
    const identifier=document.createElement('span');
    identifier.className='session-hint';
    identifier.textContent=' · #'+shortId;
    $('session-meta').append(identifier);
  }
  $('session-meta').title = state.boundConvId ? `当前会话 #${shortId}` : '';

  const pill = $('completeness-pill');
  const srcObj = state.recap || state.index;
  if (!srcObj || state.phase === 'no_identity' || state.phase === 'error') {
    pill.hidden = true;
  } else if (srcObj.hasRunningTurn) {
    pill.hidden = false;
    pill.className = 'pill warn';
    pill.textContent = '末轮还没答完';
  } else if (srcObj.isHistoryComplete) {
    pill.hidden = true;
    pill.className = 'pill ok';
    pill.textContent = '完整日志';
  } else {
    pill.hidden = false;
    pill.className = 'pill warn';
    pill.textContent = '非终稿';
  }

  document.querySelectorAll('nav [data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
  document.querySelectorAll('#tier-switch [data-tier]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tier === state.tier)));
  $('tier-switch').hidden = state.view !== 'chat';

  const controls = [];
  if (state.view === 'chat' && state.recap && !smart.results) {
    const all = state.recap.turnSummaries || [];
    const turns = state.sinceBookmark ? all.slice(bm) : all;
    const pinCount = turns.filter((t) => matchesChatFilter(t, 'pinned')).length;
    const changedCount = turns.filter((t) => matchesChatFilter(t, 'changed')).length;
    const failedCount = turns.filter((t) => matchesChatFilter(t, 'failed')).length;
    const attachedCount = turns.filter((t) => matchesChatFilter(t, 'attached')).length;
    const chatOpts = [
      ['changed', `改动 ${changedCount}`, changedCount],
      ['failed', `报错/中断 ${failedCount}`, failedCount],
      ['attached', `附件/引用 ${attachedCount}`, attachedCount],
      ['pinned', `收藏 ${pinCount}`, pinCount],
    ].filter(([, , n]) => n > 0);
    if (state.chatFilter !== 'all' && !chatOpts.some(([key]) => key === state.chatFilter)) {
      state.chatFilter = 'all';
    }
    if (chatOpts.length) {
      controls.push(`<button type="button" data-cfilter="all" aria-pressed="${state.chatFilter === 'all' && !smart.pendingOnly}">全部 ${turns.length}</button>`);
      controls.push(...chatOpts.map(([k, l]) => `<button type="button" data-cfilter="${k}" aria-pressed="${state.chatFilter === k && !smart.pendingOnly}">${esc(l)}</button>`));
    }
  } else if (state.view === 'decisions' && scope) {
    const { groups } = scope;
    const opts = [
      ['active', `生效 ${groups.active.length}`],
      ['pending', `待确认 ${groups.pending.length}`],
      ['deferred', `暂缓 ${groups.deferred.length}`],
      ['closed', `过期/否决 ${groups.closed.length}`],
      ['all', `全部 ${groups.all.length}`],
    ];
    controls.push(...opts.map(([k, l]) => `<button type="button" data-dfilter="${k}" aria-pressed="${state.decisionFilter === k}">${esc(l)}</button>`));
  } else if (state.view === 'history' && scope) {
    const mods = [...new Set(scope.all.map((i) => i.module))];
    if (state.moduleFilter !== 'all' && !mods.includes(state.moduleFilter)) state.moduleFilter = 'all';
    controls.push(
      `<select id="mod-select" aria-label="按模块筛选"><option value="all">全部模块 (${mods.length})</option>${mods
        .map((m) => `<option value="${esc(m)}" ${state.moduleFilter === m ? 'selected' : ''}>${esc(m)}</option>`)
        .join('')}</select>`,
    );
  }
  renderResume(bm);
  $('sub-controls').innerHTML = controls.join('');

  const rail = $('turn-rail');
  if (rail) {
    const turns = state.recap?.turnSummaries || [];
    if (state.phase === 'ready' && turns.length > 0) {
      rail.hidden = false;
      rail.innerHTML =
        '' +
        turns
          .map(
            (t) =>
              `<button type="button" class="turn-pill" data-jump-turn="${t.turnIndex}" title="跳至第 ${t.turnIndex}/${turns.length} 轮"><span>${String(t.turnIndex).padStart(2, '0')}</span>${esc(shortText(t.userSide.brief,32))}${bm===t.turnIndex?'<span class="rail-bookmark">已读至此</span>':''}${isPinned(t.turnIndex)?'<span class="rail-star" aria-label="已收藏">★</span>':''}</button>`,
          )
          .join('');
      if (smart.panel==='turns') filterTurnRail();
    } else {
      rail.hidden = true;
      rail.innerHTML = '';
    }
  }
}

function renderStatusTags(item, expiredSet) {
  const st = item.status4D || {};
  const dims = ['requirementStatus', 'executionStatus', 'verificationStatus', 'userEndorsementStatus'];
  const pills = dims.map((k, idx) => {
    const val = st[k];
    const cls = ['active', 'verified', 'executed', 'result_accepted', 'explicitly_approved'].includes(val)
      ? ''
      : ['failed', 'result_rejected'].includes(val)
        ? 'danger'
        : ['deferred', 'pending_confirmation', 'plan_approved_result_pending', 'partial_or_conditional', 'unconfirmed_pending', 'rolled_back'].includes(val)
          ? 'caution'
          : 'neutral';
    return `<span class="tag ${cls}">${['要求', '执行', '验证', '用户'][idx]} · ${esc(fmtStatus(val, idx))}</span>`;
  });
  if (expiredSet.has(item.id)) {
    pills[0] = `<span class="tag caution">要求 · 已过期（限第 ${item.activeThroughTurn} 轮）</span>`;
  }
  const sc = SCOPE_LABEL[item.scope] || item.scope || '未声明';
  pills.push(`<span class="tag neutral">范围 · ${esc(sc)}</span>`);
  return `<div class="tags">${pills.join('')}</div>`;
}

function renderRevisionChain(revs) {
  if (!revs.length) return '';
  return `<div class="chain">${revs
    .map((r) => {
      const chips = (r.anchors || []).map((a) => refChip(a, `${icon('ic-target')}T${a.turnIndex} ${esc(shortText(a.exactQuote, 12))}`)).join('');
      return `<div class="step">
        <small>第 ${r.atTurn} 轮 · ${esc(CHANGE_LABEL[r.changeType] || '更新')}</small>
        ${
          r.before
            ? `<div class="pair"><div><label>之前</label>${marked(r.before)}</div><div><label>之后</label>${marked(r.after)}</div></div>`
            : `<div class="single">${marked(r.after)}</div>`
        }
        ${r.reason ? `<div class="why">${marked(r.reason)}</div>` : ''}
        ${chips ? `<div class="chips">${chips}</div>` : ''}
      </div>`;
    })
    .join('')}</div>`;
}

function renderDecisionsOrHistory(scope) {
  const { cutoff: bm, expired: expiredSet } = scope;
  const items = state.view === 'decisions' ? scope.groups[state.decisionFilter] : scope.all;
  const filtered = items
    .filter((it) => {
      if (state.view === 'history' && state.moduleFilter !== 'all' && it.module !== state.moduleFilter) return false;
      if (!state.query) return true;
      return (
        contains(it.title) ||
        contains(it.currentStatement) ||
        contains(it.module) ||
        (it.revisionHistory || []).some((r) => r.atTurn > bm && (contains(r.before) || contains(r.after) || contains(r.reason)))
      );
    })
    .sort((a, b) => b.lastUpdatedAtTurn - a.lastUpdatedAtTurn);

  if (!filtered.length) {
    return `<div class="empty"><div>当前筛选条件下没有匹配条目。</div><button type="button" class="primary-btn" data-action="reset-filters">显示全部</button></div>`;
  }

  return filtered
    .map((it) => {
      const anchorsHtml = (it.anchors || []).map((a) => refChip(a, `${icon('ic-target')}T${a.turnIndex} ${esc(shortText(a.exactQuote, 14))}`)).join('');
      const evHtml = (it.evidenceIds || []).length
        ? `<div class="meta-strip"><span>直接证据：</span>${it.evidenceIds.map((e) => `<span class="meta-tag">${esc(e)}</span>`).join('')}</div>`
        : '';
      const revisions = (it.revisionHistory || []).filter(r => r.atTurn > bm);
      const chainHtml = renderRevisionChain(revisions);
      const normalize = text => String(text || '').trim().replace(/[。！？.!?]+$/u,'');
      const detail = normalize(it.title) === normalize(it.currentStatement) ? '' : '<p>'+marked(it.currentStatement)+'</p>';

      return `<article class="card">
        <div class="card-mod" title="${esc(it.id)}">${marked(it.module)}${it.reaffirmedAtTurns?.length ? ` · 重申于 T${it.reaffirmedAtTurns.join(', T')}` : ''}</div>
        <div class="row-head">
          <h3>${marked(it.title)}</h3>
          <button type="button" class="tiny" data-jump-turn="${it.lastUpdatedAtTurn}">T${it.lastUpdatedAtTurn} ${icon('ic-arrow')}</button>
        </div>
        ${
          state.view === 'decisions'
            ? `${detail}${renderStatusTags(it, expiredSet)}${evHtml}${anchorsHtml ? `<div class="chips">${anchorsHtml}</div>` : ''}${
                chainHtml ? `<details class="fold"${state.query ? ' open' : ''}><summary>变化与原因（${revisions.length} 条）</summary>${chainHtml}</details>` : ''
              }`
            : `${renderStatusTags(it, expiredSet)}${chainHtml}`
        }
      </article>`;
    })
    .join('');
}

function render() {
  closeKeyword();
  state.links = [];
  const bm = getBookmark();
  const scope = itemScope(state.sinceBookmark ? bm : 0);
  renderTopMeta(bm, scope);
  renderBanners();

  let html = '';
  if (state.phase === 'boot') {
    html = '<div class="empty">正在读取当前对话…</div>';
  } else if (state.phase === 'no_identity') {
    html = `<div class="empty"><strong>请先打开一段对话</strong><div>${esc(state.errorText)}</div><button type="button" class="primary-btn" data-action="refresh-now">重新检测当前会话</button></div>`;
  } else if (state.phase === 'error') {
    html = `<div class="empty"><strong>读取失败</strong><div>${esc(state.errorText)}</div><button type="button" class="primary-btn" data-action="refresh-now">重试</button></div>`;
  } else if (state.phase === 'empty') {
    html = '<div class="empty"><strong>当前会话暂无对话记录</strong><div>发送首条消息后，点击刷新即可按需生成本地复盘。</div><button type="button" class="primary-btn" data-action="refresh-now">刷新检查</button></div>';
  } else if (state.phase === 'indexed_only') {
    const cnt = state.index?.stats?.turnCount || 0;
    html = `<div class="empty"><strong>本地轻量索引已就绪（共 ${cnt} 轮）</strong><div>当前会话尚未生成复盘摘要，点击下方按钮立即离线生成（不联网、零费用）。</div><button type="button" class="primary-btn" data-action="generate-now">按需生成本地复盘</button></div>`;
  } else if (state.phase === 'ready' && state.recap) {
    html = state.view === 'chat' ? renderChatView() : renderDecisionsOrHistory(scope);
  }

  $('content').innerHTML = html;
  renderTools();
  updateReading();
  $('status-bar').textContent = smart.results ? '点击命中的原句查看完整上下文' : smart.pairs.size ? '由 '+(smart.entriesModel?.label||'所选模型')+' 归纳，点击关键词可核对原文。' : state.lastCacheNote || '本地复盘';
}

// =========================================================================
// Original Text Highlight Drawer + Verified Light-Quote Copy
// =========================================================================
function showDrawerDetails(open) {
  $('drawer-details').setAttribute('aria-expanded', String(open));
  $('drawer-detail-body').hidden = !open;
  if (open) $('drawer-detail-body').scrollTop = 0;
}

function resetDrawerDetails() {
  showDrawerDetails(false);
  $('drawer-meta').replaceChildren();
  $('drawer-pos').textContent = '';
}

function scrollDrawerToMark() {
  const source = $('drawer-body').querySelector('.drawer-source');
  const focus = source?.querySelector('mark');
  if (!focus) return;
  const r = focus.getBoundingClientRect();
  const top = r.top - source.getBoundingClientRect().top + source.scrollTop;
  // Keep the start of a multi-line match in view without shifting the question or footer.
  source.scrollTop = Math.max(0, top - Math.max(6, (source.clientHeight - r.height) / 2));
}

function setCopyPermission({ allowed, quote = '', rawQuote = '', convId = '', message = '' }) {
  state.activeQuoteAllowed = Boolean(allowed && quote);
  state.activeQuote = state.activeQuoteAllowed ? quote : '';
  state.activeRawQuote = state.activeQuoteAllowed ? (rawQuote || quote) : '';
  state.activeQuoteConvId = state.activeQuoteAllowed ? convId : '';
  $('btn-copy').disabled = !state.activeQuoteAllowed;
  $('drawer-host').disabled = !state.activeQuoteAllowed || !!smart.jumpBusy;
  if ($('btn-copy-raw')) $('btn-copy-raw').disabled = !state.activeQuoteAllowed;
  $('drawer-excerpt').textContent = state.activeQuoteAllowed ? quote : message || '当前定位未确认，已禁用复制旧引用';
  $('manual-copy').hidden = true;
  $('manual-copy').value = '';
  $('copy-notice').textContent = state.activeQuoteAllowed ? '复制引用会附上会话和轮次，不会自动发送。' : message || '定位未确认前不可复制旧引用';
}

function renderDrawerBlocks(data, selectedOffset = null) {
  const source = document.createElement('div');
  source.className = 'drawer-source';
  source.tabIndex = 0;
  source.setAttribute('role', 'region');
  source.setAttribute('aria-label', data.speaker === 'user' ? '你的原文' : 'AI 回复原文');
  const metadata = document.createDocumentFragment();
  function addLocation(b, offset = null) {
    const cap = document.createElement('div');
    cap.textContent = `${b.blockId} · ${b.speaker === 'user' ? '用户发言' : 'AI 回复'}${b.sourceLine ? ` · 日志第 ${b.sourceLine} 行` : ''} · 共 ${b.text.length} 字`;
    if (offset !== null) cap.textContent += ` · 从本段第 ${offset + 1} 个字符开始`;
    metadata.appendChild(cap);
  }
  const chunks = [source];
  const res = data.resolution;
  const highlightOffset =
    Number.isInteger(selectedOffset)
      ? selectedOffset
      : res && res.autoJumpAllowed && Number.isInteger(res.resolvedCharOffset)
        ? res.resolvedCharOffset
        : null;

  let highlightedOk = false;
  for (const b of data.blocks || []) {
    const pre = document.createElement('pre');
    if (
      b.blockId === data.targetBlockId &&
      highlightOffset !== null &&
      data.quote &&
      b.text.slice(highlightOffset, highlightOffset + data.quote.length) === data.quote
    ) {
      const mk = document.createElement('mark');
      mk.textContent = data.quote;
      pre.append(b.text.slice(0, highlightOffset), mk, b.text.slice(highlightOffset + data.quote.length));
      highlightedOk = true;
    } else {
      pre.textContent = b.text;
    }
    source.appendChild(pre);
    addLocation(b, b.blockId === data.targetBlockId && highlightedOk ? highlightOffset : null);
  }

  if (Array.isArray(data.siblingBlocks) && data.siblingBlocks.length > 0) {
    const det = document.createElement('details');
    det.className = 'drawer-sibling';
    det.open = true;
    const sum = document.createElement('summary');
    sum.textContent = data.siblingSpeaker === 'user' ? '你当时说' : '这一轮的 AI 回复';
    det.appendChild(sum);
    for (const sb of data.siblingBlocks) {
      addLocation(sb);
      const pre = document.createElement('pre');
      pre.textContent = sb.text;
      det.appendChild(pre);
    }
    chunks.push(det);
  }

  $('drawer-meta').replaceChildren(metadata);
  $('drawer-body').replaceChildren(...chunks);
  $('drawer-body').scrollTop = 0;
  return highlightedOk;
}

function jumpToTurnCard(turnNum, fromResults=false) {
  const n = Number(turnNum);
  if (!Number.isInteger(n) || n < 1) return;
  if ($('drawer').open) closeDrawer();
  // With no change in scope, keep the cards, open details and source links.
  // Search, filters and other views must still rebuild the complete chat.
  const reusable=state.view==='chat' && state.phase==='ready' && state.chatFilter==='all' &&
    !smart.pendingOnly && !smart.results && !smart.searchBack && !smart.pausedSearch &&
    !smart.job && !state.query && !state.searchNote && !smart.noticeFor && $('turn-'+n);
  smart.pendingOnly=false;
  const saved=fromResults?rememberSearch():null;
  leaveSearch();
  smart.searchBack=saved;
  smart.readingTarget=n;
  state.chatFilter = 'all';
  state.view = 'chat';
  if (state.sinceBookmark && n<=getBookmark()) {
    cancelPendingQuick();
    state.sinceBookmark = false;
  }
  state.query = '';
  searchOriginals();
  $('search-input').value = '';
  if (reusable) {
    closeKeyword();
    $('content').querySelector('.kbd-focus')?.classList.remove('kbd-focus');
    if (!state.resumeExpanded && $('resume-outline')?.hidden===false) renderResume(getBookmark());
  } else render();
  const el = $(`turn-${n}`);
  if (el) {
    scrollToCard(el);
    el.classList.remove('jump-flash');
    void el.offsetWidth;
    el.classList.add('jump-flash');
    setTimeout(() => el.classList.remove('jump-flash'), 1100);
  }
  document.querySelectorAll('.turn-pill.active-jump').forEach((p) => p.classList.remove('active-jump'));
  const pill = document.querySelector(`.turn-pill[data-jump-turn="${n}"]`);
  if (pill) {
    pill.classList.add('active-jump');
    pill.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
}

function openTurnInDrawer(turnIndex, preferredSpeaker = 'user') {
  const ts = (state.recap?.turnSummaries || []).find((t) => t.turnIndex === turnIndex);
  if (!ts) return;
  const primary =
    preferredSpeaker === 'assistant'
      ? ts.aiSide.anchors?.[0] || ts.aiSide.keywordAnchors?.[0]?.anchor || ts.userSide.anchors?.[0]
      : ts.userSide.anchors?.[0] || ts.aiSide.anchors?.[0] || ts.aiSide.keywordAnchors?.[0]?.anchor;
  if (primary) openOriginalDrawer({ anchor: primary, label: `T${turnIndex}` });
}

function invalidateDrawer() {
  ++state.drawerReqGen;
  ++state.copySeq;
  state.drawerTarget=0;
  state.drawerController?.abort();
  state.drawerController=null;
  smart.drawerSource=null;
}
function closeDrawer(){
  const owner = state.drawerOwner;
  state.drawerOwner = null;
  invalidateDrawer();
  $('drawer').close();
  if (owner && owner.isConnected && typeof owner.focus === 'function') {
    try { owner.focus({ preventScroll: true }); } catch {}
  }
}
async function openOriginalDrawer(linkEntry) {
  const convId = readBoundConversationId();
  if (!convId || state.boundConvId !== convId || !linkEntry?.anchor) return;
  const anc = linkEntry.anchor;
  const reqGen = state.requestGen;
  const wasOpen = $('drawer').open;
  if (!wasOpen && document.activeElement && !$('drawer').contains(document.activeElement)) {
    state.drawerOwner = document.activeElement;
  }
  const prevSnapshot = wasOpen ? {
    source: smart.drawerSource,
    allowed: state.activeQuoteAllowed,
    quote: state.activeQuote,
    rawQuote: state.activeRawQuote,
    convId: state.activeQuoteConvId,
    status: $('drawer-status').textContent,
  } : null;
  invalidateDrawer();
  const drawerGen=state.drawerReqGen;
  const controller=state.drawerController=new AbortController();
  state.drawerTarget=anc.turnIndex;
  resetDrawerDetails();
  if(wasOpen){
    setCopyPermission({allowed:false,message:'正在读取所选原文…'});
    $('drawer-status').textContent='正在读取第 '+anc.turnIndex+' 轮…';
    $('drawer-candidates').hidden=true;
    $('drawer-candidates').onclick=null;
    $('drawer-prev').disabled=anc.turnIndex<=1;
    $('drawer-next').disabled=anc.turnIndex>=state.recap.turnSummaries.length;
    $('drawer-jump-card').disabled=true;
  }

  const qs = new URLSearchParams({
    conversationId: convId,
    turn: String(anc.turnIndex),
    speaker: anc.speaker,
    blockId: anc.blockId,
    quote: anc.exactQuote,
  });
  if (Number.isInteger(anc.resolvedCharOffset ?? anc.charOffset)) qs.set('offset', String(anc.resolvedCharOffset ?? anc.charOffset));
  if (anc.expectedBlockHash) qs.set('blockHash', anc.expectedBlockHash);
  if (anc.contextHint) qs.set('contextHint', anc.contextHint);

  try {
    const data = await sidecarGetJson(`/api/original?${qs.toString()}`,controller.signal);
    // Strict guard: discard stale success response if session switched or newer drawer opened!
    if (reqGen !== state.requestGen || drawerGen !== state.drawerReqGen || readBoundConversationId() !== convId || data.conversationId !== convId) {
      return;
    }
    if (!data.ok) {
      throw Error(data.error || '无法读取该轮原文。');
    }

    const res = data.resolution;
    const totalTurns = data.totalTurns || state.recap?.turnSummaries?.length || data.turnIndex;
    const pct = Math.max(1, Math.round((data.turnIndex / Math.max(1, totalTurns)) * 100));
    state.activeDrawerTurn = data.turnIndex;
    state.activeDrawerSpeaker = data.speaker;
    state.activeDrawerTotalTurns = totalTurns;
    if ($('drawer-prev')) $('drawer-prev').disabled = data.turnIndex <= 1;
    if ($('drawer-next')) $('drawer-next').disabled = data.turnIndex >= totalTurns;

    const lightQuote = `[Ref #${convId.slice(0, 8)}#T${data.turnIndex}] ${anc.exactQuote}`;
    $('drawer-pos').textContent = `会话 #${convId.slice(0, 8)} · 第 ${data.turnIndex}/${totalTurns} 轮（约 ${pct}%）· ${data.speaker === 'user' ? '用户原文' : 'AI 原文'}`;
    $('drawer-title').textContent = `第 ${data.turnIndex}/${totalTurns} 轮 · ${data.speaker === 'user' ? '你的原文' : 'AI 原文'}`;

    const candBar = $('drawer-candidates');
    candBar.hidden = true;
    candBar.onclick = null;
    candBar.innerHTML = '';

    let canCopy = false;
    let copyLockMsg = '';

    if (res?.status === 'stale_source_edited') {
      $('drawer-status').textContent = '原文已变更，旧坐标已失效（已禁止高亮与复制旧引用），请刷新重新索引。';
      copyLockMsg = '原文已修改，旧引用已失效，禁止复制。';
    } else if (res?.status === 'ambiguous_user_pick_required') {
      const shownCandidates = res.candidates.slice(0, 50);
      $('drawer-status').textContent = `同块存在 ${res.candidates.length} 处重复命中，请先手动选定目标位置：`;
      copyLockMsg = '存在多处同名命中，请先选定具体位置再复制。';
      candBar.hidden = false;
      candBar.innerHTML = `<span>存在多处命中${res.candidates.length > 50 ? `（显示前 50/${res.candidates.length} 处）` : ''}：</span>${shownCandidates
        .map((off, i) => `<button type="button" class="icon-btn" data-pick-offset="${off}">位置 ${i + 1}（第 ${off + 1} 字）</button>`)
        .join('')}`;
      candBar.onclick = (ev) => {
        if (readBoundConversationId() !== convId) return;
        const b = ev.target.closest('[data-pick-offset]');
        if (!b) return;
        const picked = Number(b.dataset.pickOffset);
        const okHighlight = renderDrawerBlocks(data, picked);
        if (okHighlight) {
          smart.drawerSource={...anc,expectedBlockHash:res.blockHash,charOffset:picked,resolvedCharOffset:picked};
          $('drawer-status').textContent = '已高亮所选原句';
          setCopyPermission({ allowed: true, quote: lightQuote, rawQuote: anc.exactQuote, convId });
          requestAnimationFrame(scrollDrawerToMark);
        }
      };
    } else if (res?.status === 'not_found_no_jump') {
      $('drawer-status').textContent = '未在当前原文块找到逐字匹配（已取消高亮与复制）。';
      copyLockMsg = '原文未命中，禁止复制失配引用。';
    } else if (res && res.autoJumpAllowed && Number.isInteger(res.resolvedCharOffset)) {
      $('drawer-status').textContent = '已高亮原句';
      canCopy = true;
    } else {
      $('drawer-status').textContent = '定位未确认（禁止复制旧引用）';
      copyLockMsg = '定位未确认，禁止复制。';
    }

    smart.drawerSource=canCopy ? {...anc,expectedBlockHash:res.blockHash,
      charOffset:res.resolvedCharOffset,resolvedCharOffset:res.resolvedCharOffset} : null;
    const highlighted = renderDrawerBlocks(data);
    if (canCopy && !highlighted) {
      smart.drawerSource = null;
      $('drawer-status').textContent = copyLockMsg = '原句与当前内容不符，请刷新后重试。';
    }
    setCopyPermission({ allowed: canCopy && highlighted, quote: lightQuote, rawQuote: anc.exactQuote, convId, message: copyLockMsg });
    state.copySeq++;
    // Show dialog BEFORE measuring/scrolling so long text has full expanded geometry!
    if (!$('drawer').open) $('drawer').showModal();
    if (highlighted) {
      requestAnimationFrame(scrollDrawerToMark);
    }
  } catch (err) {
    // Strict guard: discard stale error response if session switched!
    if (reqGen !== state.requestGen || drawerGen !== state.drawerReqGen || readBoundConversationId() !== convId) return;
    const message='读取原文失败，请刷新后重试。';
    $('status-bar').textContent=message;
    if($('drawer').open){
      if (prevSnapshot?.allowed && prevSnapshot.convId === convId) {
        smart.drawerSource = prevSnapshot.source;
        setCopyPermission({ allowed: true, quote: prevSnapshot.quote, rawQuote: prevSnapshot.rawQuote, convId });
      }
      $('drawer-status').textContent=message;
    } else toast(message);
  } finally {
    if(drawerGen===state.drawerReqGen){
      state.drawerTarget=0;
      state.drawerController=null;
      $('drawer-jump-card').disabled=false;
      $('drawer-prev').disabled=state.activeDrawerTurn<=1;
      $('drawer-next').disabled=state.activeDrawerTurn>=state.activeDrawerTotalTurns;
    }
  }
}

async function performVerifiedCopy(mode = 'ref') {
  const curConv = readBoundConversationId();
  const payload = mode === 'raw' ? state.activeRawQuote : state.activeQuote;
  const anchor = smart.drawerSource;
  const turnNum = state.activeDrawerTurn;
  if (!curConv || !payload || !anchor || anchor.turnIndex !== turnNum) return;
  const seq = ++state.copySeq;
  const isCurrent = () => seq === state.copySeq && $('drawer').open && state.activeQuoteAllowed &&
    smart.drawerSource === anchor && state.activeDrawerTurn === turnNum &&
    state.activeQuoteConvId === curConv && state.boundConvId === curConv && readBoundConversationId() === curConv;
  if (!isCurrent()) return;
  const request = { conversationId: curConv, turn: turnNum, mode, text: payload, anchor };
  const lockStale = () => {
    invalidateDrawer();
    const message = '原文已变更，请刷新后重新定位。';
    setCopyPermission({ allowed: false, message });
    $('drawer-status').textContent = message;
    $('drawer-candidates').hidden = true;
    $('drawer-candidates').onclick = null;
    $('drawer-body').replaceChildren();
    resetDrawerDetails();
  };

  $('manual-copy').hidden = true;
  $('manual-copy').value = '';
  $('copy-notice').textContent = '正在核对原文…';
  let result;
  try {
    const check = await postTo('copy', { ...request, verifyOnly: true });
    if (!isCurrent()) return;
    if (check.state === 'stale') return lockStale();
    if (!check.ok || !check.verified || check.conversationId !== curConv || check.turnIndex !== turnNum || check.mode !== mode) {
      $('copy-notice').textContent = check.error || '未能核对原文，请重试。';
      return;
    }
    result = await copyLightQuoteWithVerify(payload, {
      container: $('drawer'), isCurrent, backendCopy: smart.offline ? undefined : () => postTo('copy', request)
    });
  } catch {
    if (isCurrent()) $('copy-notice').textContent = '未能核对原文，请重试。';
    return;
  }
  if (!isCurrent()) return;
  if (result.state === 'stale') return lockStale();

  if (result.ok) {
    $('manual-copy').hidden = true;
    const tag = mode === 'raw' ? '原句' : '引用';
    $('copy-notice').textContent = result.verifiedByReadback
      ? `已复制${tag}，回读核对一致。按 ${isMacKeyboard()?'⌘V':'Ctrl+V'} 粘贴。`
      : `已写入${tag}，系统未回读核对。`;
  } else {
    const box = $('manual-copy');
    box.hidden = false;
    box.value = payload;
    box.focus();
    box.select();
    $('copy-notice').textContent = '已选中下方文本，请按 '+(isMacKeyboard()?'⌘C':'Ctrl+C')+' 手动复制。';
  }
}

// =========================================================================
// Event Wiring
// =========================================================================
$('btn-refresh').onclick = () => refreshRecap({ force: false });
$('btn-top').onclick = () => {
  ++smart.readRevision;
  smart.readingTarget=0;
  window.scrollTo({top:0,behavior:readingMotion(window.scrollY)});
  updateReading();
};
$('drawer-close').onclick = closeDrawer;
$('drawer-details').onclick = () => showDrawerDetails($('drawer-detail-body').hidden);
$('drawer').oncancel = invalidateDrawer;
if ($('drawer-prev')) $('drawer-prev').onclick = () => openTurnInDrawer((state.drawerTarget || state.activeDrawerTurn) - 1, state.activeDrawerSpeaker);
if ($('drawer-next')) $('drawer-next').onclick = () => openTurnInDrawer((state.drawerTarget || state.activeDrawerTurn) + 1, state.activeDrawerSpeaker);
if ($('drawer-jump-card')) $('drawer-jump-card').onclick = () => jumpToTurnCard(state.activeDrawerTurn,true);
$('drawer').onclick = (e) => {
  if (e.target === $('drawer') && e.clientX < $('drawer').getBoundingClientRect().left) closeDrawer();
};
$('drawer').onclose = () => {
  if($('drawer').open || state.drawerTarget)return;
  state.copySeq++;
  state.activeQuote = '';
  state.activeRawQuote = '';
  state.activeQuoteAllowed = false;
  state.activeQuoteConvId = '';
  $('manual-copy').hidden = true;
  $('manual-copy').value = '';
};
$('btn-copy').onclick = () => performVerifiedCopy('ref');
if ($('btn-copy-raw')) $('btn-copy-raw').onclick = () => performVerifiedCopy('raw');

bindReading();

document.addEventListener('change', (e) => {
  if (e.target.id === 'mod-select') {
    state.moduleFilter = e.target.value;
    render();
  }
});

document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const d = btn.dataset;
  if (d.occurrence) return void stepMatch(Number(d.occurrence),btn.closest('.hit-group'));
  if (d.ref !== undefined) return openOriginalDrawer(state.links[Number(d.ref)]);
  if (d.view) {
    smart.pendingOnly=false;
    smart.viewScroll[state.view]=window.scrollY;
    state.view = d.view;
    if (state.view !== 'chat') state.searchSpeaker = 'all';
    searchOriginals();
    render();
    window.scrollTo(0, smart.viewScroll[state.view]||0);
    return;
  }
  if (d.tier) {
    state.tier = d.tier;
    try { localStorage.setItem('recap:tier:v1', state.tier); } catch {}
    retainPlace();
    return;
  }
  if (d.cfilter) {
    smart.pendingOnly = false;
    state.chatFilter = d.cfilter;
    render();
    return;
  }
  if (d.pin) {
    togglePin(Number(d.pin));
    return;
  }
  if (d.exportScope) {
    state.exportDraft = false;
    state.exportScope = d.exportScope;
    $('export-status').textContent = '';
    syncExportControls();
    if (d.exportScope === 'custom') $('export-range').focus();
    return;
  }
  if (d.dfilter) {
    state.decisionFilter = d.dfilter;
    render();
    return;
  }
  if (d.bookmark) {
    const n = Number(d.bookmark);
    setBookmark(getBookmark() === n ? 0 : n);
    return;
  }
  if (d.jumpTurn) {
    jumpToTurnCard(d.jumpTurn,!!btn.closest('.matches'));
    return;
  }
  if (d.action === 'refresh-now') return loadIndexAndMaybeRecap({ autoGenerate: true });
  if (d.action === 'generate-now') return refreshRecap({ force: false });
  if (d.action === 'dismiss-bm-notice') {
    state.bookmarkNotice = '';
    renderBanners();
    return;
  }
  if (['continue-reading','resume-outline','resume-export','resume-follow','read-latest','undo-read'].includes(d.action)) return resumeAction(d.action);
  if (d.action === 'toggle-since') {
    cancelPendingQuick();
    state.sinceBookmark = !state.sinceBookmark;
    render();
    return;
  }
  if (d.action === 'expand-search') {
    cancelPendingQuick();
    state.sinceBookmark=false;
    render();
    return;
  }
  if (d.action === 'clear-bookmark') return setBookmark(0);
  if (d.action === 'reset-filters') {
    cancelPendingQuick();
    smart.pendingOnly=false;
    state.chatFilter = 'all';
    state.searchSpeaker = 'all';
    state.matchCase = false;
    state.query = '';
    searchOriginals();
    $('search-input').value = '';
    state.sinceBookmark = false;
    state.decisionFilter = 'all';
    state.moduleFilter = 'all';
    render();
  }
});

// =========================================================================
// Structured Markdown Export & Read-Only Environment Compatibility Check
// =========================================================================
function logCheck(res) {
  switch (res.logStatus) {
    case 'full': return ['transcript_full.jsonl', true, ''];
    case 'compact': return [res.snapshot ? '未确认完整性' : 'transcript.jsonl', false,
      '可能缺少早期记录。需要完整历史时，请核对同一会话的 transcript_full.jsonl。'];
    case 'pending': return ['等待写入', false, '等待第一轮写入本机日志后，点击刷新。'];
    case 'missing': return ['未找到会话', false, '请确认当前会话已同步到本机，再从该会话打开侧栏。'];
    case 'unbound': return ['未绑定', false, '请从具体会话打开侧栏。不会自动读取其他对话。'];
    case 'unavailable': return ['无法读取', false, '请确认本机会话目录存在，且当前账号有读取权限。'];
    case 'too_large': return ['超过 96 MiB', false, res.windows ?
      '用 Read.cmd 选择较小的 transcript.jsonl，只查看可读部分。' : '请改用较小的会话。'];
    default: return ['未知', false, '请重新打开 ThreadWarp 后再检查。'];
  }
}

let compatCheckId = 0;
async function runCompatCheck() {
  const box = $('compat-summary');
  if (!box) return;
  const id = ++compatCheckId, identity = smart.identity, conversationId = state.boundConvId;
  const current = () => id === compatCheckId && identity === smart.identity &&
    conversationId === state.boundConvId && conversationId === readBoundConversationId();
  box.textContent = '正在检查本机环境…';
  try {
    const res = await postTo('compat', { conversationId });
    if (!current()) return;
    if (!res?.ok) throw Error('自检失败');
    const bridgeMap = {
      ok: '已连接增强模式',
      pane_not_open: '端口就绪，侧栏待同步',
      attaching: '正在连接主窗口',
      no_devtools_port: '标准侧栏（未开增强端口）',
      retired: '已换版，请重启客户端',
      standalone: '独立预览模式',
      unsupported_platform: '当前系统仅支持标准模式',
    };
    const [log, logOk, advice] = logCheck(res);
    const local = smart.offline || res.offlineReader;
    const platform = res.windows ? 'Windows' : ({darwin:'macOS', linux:'Linux'})[res.platform] || res.platform;
    const mode = res.snapshot ? '只读快照' : res.native ? '原生侧栏' : '独立浏览器';
    const rows = [
      ['插件版本', `v${res.version}${res.versionAligned ? '（与磁盘一致）' : `（磁盘 v${res.installedVersion}，需重启）`}`, res.versionAligned],
      ['Node.js', `v${res.node}`, res.nodeOk],
      ...(local ? [['运行模式', platform+' · '+mode, true]] : [
        ['Antigravity', res.antigravityVersion || '未检测', true],
        ['官方 CLI (agy)', res.cliAvailable ? '可用' : '未找到（仅本地模式）', res.cliAvailable],
      ]),
      res.snapshot ? ['读取范围', '所选文件 · 仅内存', res.storageReady] :
        ['会话目录', res.storageReady ? '只读就绪' : '未检测到 brain/', res.storageReady],
      ['当前日志', log, logOk],
      local ? ['本地阅读', '不调用模型', true] :
        ['主对话桥接', bridgeMap[res.bridge?.reason] || (res.bridge?.connected ? '已连接' : '标准模式'), res.bridge?.reason !== 'retired'],
    ];
    box.innerHTML = rows.map(([k, v, ok]) =>
      `<div class="compat-row"><span>${esc(k)}</span><b class="${ok ? 'compat-ok' : 'compat-warn'}">${esc(v)}</b></div>`
    ).join('') + (advice ? '<p class="compat-advice">'+esc(advice)+'</p>' : '');
  } catch {
    if (!current()) return;
    box.textContent = smart.snapshot ? '无法连接本地阅读器。请重新打开 Read.cmd 选择文件。' : '无法读取环境信息，请刷新复盘后重试。';
  }
  if (document.activeElement === $('compat-check')) $('compat-fold').scrollIntoView({block:'nearest'});
}

bindExport();
if ($('compat-check')) {
  $('compat-check').onclick = () => void runCompatCheck();
}

// React cleanly to panel reopen, tab focus, or host session switch (debounced)
let resumeDebounce;
const onResumeCheck = () => {
  if (document.hidden) return;
  clearTimeout(resumeDebounce);
  resumeDebounce = setTimeout(() => {
    if (document.hidden) return;
    const curId = readBoundConversationId();
    if (curId !== state.boundConvId) {
      loadIndexAndMaybeRecap({ autoGenerate: !lazyInitMode });
    } else {
      pollIndexChanges();
    }
  }, 140);
};
document.addEventListener('visibilitychange', onResumeCheck);
window.addEventListener('focus', onResumeCheck);
window.addEventListener('pageshow', onResumeCheck);
window.addEventListener('popstate', onResumeCheck);
window.addEventListener('message', (ev) => {
  if (ev.data?.type === 'recap-set-conversation') onResumeCheck();
});
if (!smart.snapshot) setInterval(pollIndexChanges, 4000);

// Initial boot
if(typeof runtimeVersion==='string' && $('runtime-version')){
  $('runtime-version').textContent='v'+runtimeVersion;
  $('page-title').title='ThreadWarp '+runtimeVersion;
}
installFeatures();
if(typeof nativeUpdates==='boolean' && nativeUpdates)installUpdateControls();
if(typeof nativeEnhanced==='boolean' && nativeEnhanced)installEnhancedControls();
loadIndexAndMaybeRecap({ autoGenerate: !lazyInitMode });
