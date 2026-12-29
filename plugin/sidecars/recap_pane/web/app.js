// Served together with copyLightQuoteWithVerify in the native-compatible recap.js.

const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id) => `<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const shortText = (s, n = 16) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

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
  not_started: '未执行',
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
  bookmarkNotice: '',
  pendingNewTurns: 0,
  view: 'chat', // chat | decisions | history
  tier: 'medium', // brief | medium | detailed
  chatFilter: 'all', // all | changed | failed | attached | pinned
  exportScope: 'full', // full | decisions | delta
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
  kbdTurn: 0,
};

const storageKey = (convId) => `recap:v1:${convId}:bookmark`;
const pinStorageKey = (convId) => `recap:v1:${convId}:pins`;
const LRU_INDEX_KEY = 'recap:v1:lru';

function touchStorageLru(convId) {
  if (!convId) return;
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

function getPins(convId = state.boundConvId) {
  if (!convId) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(pinStorageKey(convId)) || '[]');
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.filter((n) => Number.isInteger(n) && n >= 1))].sort((a, b) => a - b);
  } catch {
    return [];
  }
}

function isPinned(turnNum, convId = state.boundConvId) {
  return getPins(convId).includes(turnNum);
}

function togglePin(turnNum) {
  if (!state.boundConvId || !Number.isInteger(turnNum) || turnNum < 1) return;
  const current = new Set(getPins(state.boundConvId));
  if (current.has(turnNum)) current.delete(turnNum);
  else current.add(turnNum);
  const next = [...current].sort((a, b) => a - b);
  try {
    if (next.length) {
      touchStorageLru(state.boundConvId);
      localStorage.setItem(pinStorageKey(state.boundConvId), JSON.stringify(next));
    } else {
      localStorage.removeItem(pinStorageKey(state.boundConvId));
      if (state.chatFilter === 'pinned') state.chatFilter = 'all';
    }
  } catch {
    toast('本地存储空间不足，无法保存收藏状态。');
  }
  retainPlace();
}

function getBookmarkRecord(convId = state.boundConvId) {
  if (!convId) return null;
  try {
    const raw = localStorage.getItem(storageKey(convId));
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
  return getBookmarkRecord(convId)?.turn || 0;
}

function writeBookmarkRecord(convId, record) {
  if (!convId) return;
  try {
    if (record && Number.isInteger(record.turn) && record.turn >= 1) {
      touchStorageLru(convId);
      localStorage.setItem(storageKey(convId), JSON.stringify(record));
    } else {
      localStorage.removeItem(storageKey(convId));
    }
  } catch {
    toast('本地存储空间不足，无法保存已读位置。');
  }
}

function setBookmark(turnNum) {
  if (!state.boundConvId) return;
  state.bookmarkNotice = '';
  if (turnNum > 0) {
    const summaries = state.recap?.turnSummaries || [];
    const prefixHashes = summaries.slice(0, turnNum).map((t) => t.prefixHash || '');
    const prefixHash = prefixHashes[turnNum - 1] || '';
    writeBookmarkRecord(state.boundConvId, { turn: turnNum, prefixHash, prefixHashes });
  } else {
    writeBookmarkRecord(state.boundConvId, null);
    state.sinceBookmark = false;
  }
  // Compute delta locally so toggling a bookmark never interrupts an active AI job.
  if (state.recap) {
    state.delta = turnNum > 0 ? computeLocalDelta(state.recap, turnNum) : null;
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

function computeLocalDelta(recap, baselineTurn) {
  const base = Number(baselineTurn);
  if (!recap || !Number.isInteger(base) || base < 1) return null;
  const items = recap.items || [];
  const turns = recap.turnSummaries || [];
  return {
    baselineTurn: base,
    newTurns: turns.filter((t) => t.turnIndex > base).map((t) => t.turnIndex),
    addedItemIds: items.filter((i) => i.introducedAtTurn > base).map((i) => i.id),
    changedItemIds: items.filter((i) => i.introducedAtTurn <= base && i.lastUpdatedAtTurn > base).map((i) => i.id),
    completedItemIds: items.filter((i) => i.lastUpdatedAtTurn > base && ['executed', 'rolled_back'].includes(i.status4D?.executionStatus)).map((i) => i.id),
    newPendingItemIds: items.filter((i) => i.lastUpdatedAtTurn > base && (i.status4D?.requirementStatus === 'pending_confirmation' || i.status4D?.userEndorsementStatus === 'plan_approved_result_pending')).map((i) => i.id),
  };
}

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
  if ($('compat-summary')) $('compat-summary').textContent = '点击下方按钮检查 Node、CLI 与增强模式状态。';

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
  state.kbdTurn = 0;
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
    searchOriginals();
    const bmSync = reconcileBookmarkWithRecap(convId, data.recap);
    state.delta = bmSync.changed ? computeLocalDelta(data.recap, bmSync.effectiveTurn) : data.deltaSinceBookmark || computeLocalDelta(data.recap, bmSync.effectiveTurn);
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
  if (!convId || !state.recap) return;
  state.pollInFlight = true;
  const expectedGen = state.requestGen;
  try {
    const qs = new URLSearchParams({ conversationId: convId, etag: state.recap.fingerprint });
    const res = await sidecarGetJson(`/api/index?${qs.toString()}`);
    if (expectedGen !== state.requestGen || readBoundConversationId() !== convId || res.conversationId !== convId) return;
    if (res.ok && !res.unchanged && res.fingerprint !== state.recap.fingerprint) {
      const diff = Math.max(0, (res.stats?.turnCount || 0) - (state.recap.analyzedThroughTurn || 0));
      state.pendingNewTurns = diff > 0 ? diff : -1; // -1 means edit/fork/update on existing turns
      renderBanners();
    }
  } catch {} finally {
    state.pollInFlight = false;
  }
}

// =========================================================================
// Rendering
// =========================================================================
const contains = (s, q = state.query) => String(s ?? '').toLowerCase().includes(q.toLowerCase());
function marked(text) {
  if (!state.query) return esc(text);
  try {
    const re = new RegExp(`(${state.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'giu');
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

function renderTopMeta() {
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

  const bm = getBookmark();
  const controls = [];
  if (state.view === 'chat' && state.recap && !smart.results) {
    const turns = state.recap.turnSummaries || [];
    const pinCount = turns.filter((t) => isPinned(t.turnIndex)).length;
    const changedCount = turns.filter((t) => matchesChatFilter(t, 'changed')).length;
    const failedCount = turns.filter((t) => matchesChatFilter(t, 'failed')).length;
    const attachedCount = turns.filter((t) => matchesChatFilter(t, 'attached')).length;
    const chatOpts = [
      ['changed', `改动 ${changedCount}`, changedCount],
      ['failed', `报错/中断 ${failedCount}`, failedCount],
      ['attached', `附件/引用 ${attachedCount}`, attachedCount],
      ['pinned', `收藏 ${pinCount}`, pinCount],
    ].filter(([, , n]) => n > 0);
    if (chatOpts.length) {
      controls.push(`<button type="button" data-cfilter="all" aria-pressed="${state.chatFilter === 'all' && !smart.pendingOnly}">全部 ${turns.length}</button>`);
      controls.push(...chatOpts.map(([k, l]) => `<button type="button" data-cfilter="${k}" aria-pressed="${state.chatFilter === k && !smart.pendingOnly}">${esc(l)}</button>`));
    }
  } else if (state.view === 'decisions' && state.recap) {
    const viewData = state.recap.effectiveDecisionsView;
    const opts = [
      ['active', `生效 ${viewData.activeIds.length}`],
      ['pending', `待确认 ${viewData.pendingConfirmationIds.length}`],
      ['deferred', `暂缓 ${viewData.deferredIds.length}`],
      ['closed', `过期/否决 ${viewData.expiredTurnScopedIds.length + viewData.supersededOrRejectedIds.length}`],
      ['all', `全部 ${state.recap.items.length}`],
    ];
    controls.push(...opts.map(([k, l]) => `<button type="button" data-dfilter="${k}" aria-pressed="${state.decisionFilter === k}">${esc(l)}</button>`));
  } else if (state.view === 'history' && state.recap) {
    const mods = [...new Set(state.recap.items.map((i) => i.module))];
    controls.push(
      `<select id="mod-select" aria-label="按模块筛选"><option value="all">全部模块 (${mods.length})</option>${mods
        .map((m) => `<option value="${esc(m)}" ${state.moduleFilter === m ? 'selected' : ''}>${esc(m)}</option>`)
        .join('')}</select>`,
    );
  }
  if (bm > 0 && state.recap) {
    const d = state.delta;
    const newCount = d?.newTurns?.length || 0;
    const deltaLabel = d
      ? `仅看 T${bm} 后变化 (+${newCount}轮/${d.addedItemIds.length + d.changedItemIds.length}项)`
      : `仅看 T${bm} 后变化`;
    controls.push(
      `<button type="button" data-action="toggle-since" aria-pressed="${state.sinceBookmark}">${esc(deltaLabel)}</button>`,
      ...(newCount > 0 ? [`<button type="button" data-assist="summary" data-since-turn="${bm}" title="仅对第 ${bm} 轮之后的新增 ${newCount} 轮发起 AI 复盘，节省额度">AI 复盘新增 ${newCount} 轮</button>`] : []),
      `<button type="button" data-action="clear-bookmark">清除已读</button>`,
    );
  }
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
              `<button type="button" class="turn-pill" data-jump-turn="${t.turnIndex}" title="跳至第 ${t.turnIndex}/${turns.length} 轮"><span>${String(t.turnIndex).padStart(2, '0')}</span>${esc(shortText(t.userSide.brief,32))}</button>`,
          )
          .join('');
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

function renderRevisionChain(item, cutoffTurn) {
  const revs = (item.revisionHistory || []).filter((r) => r.atTurn > cutoffTurn);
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

function renderDecisionsOrHistory() {
  const bm = state.sinceBookmark ? getBookmark() : 0;
  const viewData = state.recap.effectiveDecisionsView;
  const expiredSet = new Set(viewData.expiredTurnScopedIds || []);
  const activeSet = new Set(viewData.activeIds || []);
  const pendingSet = new Set(viewData.pendingConfirmationIds || []);
  const deferredSet = new Set(viewData.deferredIds || []);
  const closedSet = new Set([...(viewData.expiredTurnScopedIds || []), ...(viewData.supersededOrRejectedIds || [])]);

  const filtered = (state.recap.items || [])
    .filter((it) => {
      if (bm > 0 && it.lastUpdatedAtTurn <= bm) return false;
      if (state.view === 'decisions') {
        if (state.decisionFilter === 'active' && !activeSet.has(it.id)) return false;
        if (state.decisionFilter === 'pending' && !pendingSet.has(it.id)) return false;
        if (state.decisionFilter === 'deferred' && !deferredSet.has(it.id)) return false;
        if (state.decisionFilter === 'closed' && !closedSet.has(it.id)) return false;
      } else if (state.moduleFilter !== 'all' && it.module !== state.moduleFilter) {
        return false;
      }
      if (!state.query) return true;
      return (
        contains(it.title) ||
        contains(it.currentStatement) ||
        contains(it.module) ||
        (it.revisionHistory || []).some((r) => contains(r.before) || contains(r.after) || contains(r.reason))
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
      const chainHtml = renderRevisionChain(it, bm);

      return `<article class="card">
        <div class="card-mod">${marked(it.module)} · ${esc(it.id)}${it.reaffirmedAtTurns?.length ? ` · 重申于 T${it.reaffirmedAtTurns.join(', T')}` : ''}</div>
        <div class="row-head">
          <h3>${marked(it.title)}</h3>
          <button type="button" class="tiny" data-jump-turn="${it.lastUpdatedAtTurn}">T${it.lastUpdatedAtTurn} ${icon('ic-arrow')}</button>
        </div>
        ${
          state.view === 'decisions'
            ? `<p>${marked(it.currentStatement)}</p>${renderStatusTags(it, expiredSet)}${evHtml}${anchorsHtml ? `<div class="chips">${anchorsHtml}</div>` : ''}${
                chainHtml ? `<details class="fold"${state.query ? ' open' : ''}><summary>变化与原因（${it.revisionHistory.length} 条）</summary>${chainHtml}</details>` : ''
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
  renderTopMeta();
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
    html = state.view === 'chat' ? renderChatView() : renderDecisionsOrHistory();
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
  smart.pendingOnly=false;
  const n = Number(turnNum);
  if (!Number.isInteger(n) || n < 1) return;
  if ($('drawer').open) closeDrawer();
  const saved=fromResults?rememberSearch():null;
  leaveSearch();
  smart.searchBack=saved;
  smart.readingTarget=n;
  state.view = 'chat';
  state.sinceBookmark = false;
  state.query = '';
  searchOriginals();
  $('search-input').value = '';
  render();
  const el = $(`turn-${n}`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
      container: $('drawer'), isCurrent, backendCopy: () => postTo('copy', request)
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
      ? `已复制${tag}并回读系统剪贴板核对一致，可直接 ⌘V 粘贴。`
      : `已写入${tag}，系统未回读核对。`;
  } else {
    const box = $('manual-copy');
    box.hidden = false;
    box.value = payload;
    box.focus();
    box.select();
    $('copy-notice').textContent = '自动写入剪贴板失败，已选中下方文本，请按 ⌘C / Ctrl+C 手动复制。';
  }
}

// =========================================================================
// Event Wiring
// =========================================================================
$('btn-refresh').onclick = () => refreshRecap({ force: false });
$('btn-top').onclick = () => {++smart.readRevision;smart.readingTarget=0;window.scrollTo({ top: 0, behavior: 'smooth' });updateReading();};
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

let searchTimer;
let searchController;
// Narrow panes put the question above the answer, reversing their DOM order.
// Keep the filter count with the first visible source whenever both will fit.
function revealSearchMatch() {
  if(!state.query || state.view!=='chat')return window.scrollTo(0,0);
  if(smart.results || smart.source || $('drawer').open)return;
  const line=$('content').querySelector('.query-line');
  const first=$('content').querySelector('.turn');
  const hits=Array.from(first?.querySelectorAll('.search-hit mark')||[]);
  const match=hits.map(el=>el.getBoundingClientRect()).sort((a,b)=>a.top-b.top)[0] ||
    first?.querySelector('.bubble mark')?.getBoundingClientRect();
  if(!line || !match)return line?.scrollIntoView({block:'nearest',behavior:'instant'});
  const top=line.getBoundingClientRect().top;
  if(top>=0 && match.bottom<=innerHeight-12)return;
  // A long pasted quote needs room below its first line. Keep it all in view
  // when possible, otherwise start at the top and let the page scroll normally.
  const inset=Math.max(12,Math.min(innerHeight*.35,(innerHeight-match.height)/2));
  window.scrollBy({top:match.bottom-top<=innerHeight-28?top-12:match.top-inset,behavior:'instant'});
}
function searchOriginals(reveal=false) {
  clearTimeout(searchTimer);
  searchController?.abort();
  state.searchHits.clear();
  state.searchNote = '';
  const {query, boundConvId, recap, view} = state;
  if (!query || !recap || view !== 'chat') return;
  const ctrl = searchController = new AbortController();
  state.searchNote = '正在搜索当前会话原文…';
  const isCurrent = () => !ctrl.signal.aborted && state.recap === recap && state.query === query &&
    state.view === 'chat' && readBoundConversationId() === boundConvId;
  // A manual scroll can precede the request. Filtering itself can shrink
  // the page, so leave the scroll position check until the request starts.
  const readAtStart=smart.readRevision;
  searchTimer = setTimeout(async () => {
    if (!isCurrent()) return;
    const position=window.scrollY;
    const params = new URLSearchParams({ conversationId:boundConvId, search:query, fingerprint:recap.fingerprint });
    try {
      const result = await sidecarGetJson('/api/original?' + params.toString(), ctrl.signal);
      if (!isCurrent() || result.conversationId !== boundConvId) return;
      for (const hit of result.hits) {
        const pair = state.searchHits.get(hit.turnIndex) || {};
        pair[hit.speaker] = hit;
        state.searchHits.set(hit.turnIndex, pair);
      }
      state.searchNote = '';
    } catch (error) {
      if (!isCurrent()) return;
      state.searchNote = '当前只显示摘要匹配。' + error.message;
    }
    const align=reveal && smart.readRevision===readAtStart && window.scrollY===position;
    render();
    if(align)revealSearchMatch();
  }, 140);
}
$('search-input').oninput = (e) => {
  smart.pendingOnly=false;
  leaveSearch();
  smart.readingTarget=0;
  state.query = e.target.value.trim();
  searchOriginals(true);
  render();
};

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
  if (d.ref !== undefined) return openOriginalDrawer(state.links[Number(d.ref)]);
  if (d.view) {
    smart.pendingOnly=false;
    smart.viewScroll[state.view]=window.scrollY;
    state.view = d.view;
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
    state.exportScope = d.exportScope;
    for (const el of document.querySelectorAll('[data-export-scope]')) {
      el.setAttribute('aria-pressed', String(el.dataset.exportScope === state.exportScope));
    }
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
  if (d.action === 'toggle-since') {
    state.sinceBookmark = !state.sinceBookmark;
    render();
    return;
  }
  if (d.action === 'expand-search') {
    state.sinceBookmark=false;
    render();
    return;
  }
  if (d.action === 'clear-bookmark') return setBookmark(0);
  if (d.action === 'reset-filters') {
    smart.pendingOnly=false;
    state.chatFilter = 'all';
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
function buildMarkdownExport(scope = state.exportScope) {
  const recap = state.recap;
  if (!recap) return '';
  const shortId = state.boundConvId ? state.boundConvId.slice(0, 8) : 'session';
  const bm = getBookmark();
  const lines = [];
  const titleMap = { full: '对话复盘', decisions: '决定与待确认清单', delta: bm > 0 ? `第 ${bm} 轮后增量简报` : '对话复盘' };
  lines.push(`# ThreadWarp ${titleMap[scope] || '对话复盘'} (#${shortId})`, '');
  lines.push(`- 轮次：共 ${recap.analyzedThroughTurn} 轮${bm > 0 ? ` · 已读基准 T${bm}` : ''}`);
  if (smart.entriesModel?.label) lines.push(`- 复盘引擎：${smart.entriesModel.label}（AI 已核对 ${smart.pairs.size} 轮）`);
  else lines.push('- 复盘引擎：本地离线摘要');
  lines.push('');

  if (scope === 'decisions' || scope === 'delta') {
    const view = recap.effectiveDecisionsView || {};
    const items = (recap.items || []).filter((it) => scope !== 'delta' || bm === 0 || it.lastUpdatedAtTurn > bm);
    const groups = [
      ['当前生效', new Set(view.activeIds || [])],
      ['待确认', new Set(view.pendingConfirmationIds || [])],
      ['已暂缓', new Set(view.deferredIds || [])],
    ];
    for (const [heading, idSet] of groups) {
      const subset = items.filter((it) => idSet.has(it.id));
      if (!subset.length) continue;
      lines.push(`## ${heading}（${subset.length}）`, '');
      for (const it of subset) {
        lines.push(`- **[${it.module}] ${it.title}**（T${it.lastUpdatedAtTurn}）：${it.currentStatement}`);
      }
      lines.push('');
    }
    if (scope === 'decisions') return lines.join('\n').trim() + '\n';
  }

  const turns = (recap.turnSummaries || []).filter((ts) => scope !== 'delta' || bm === 0 || ts.turnIndex > bm);
  lines.push(scope === 'delta' && bm > 0 ? `## 第 ${bm} 轮后新增问答（${turns.length} 轮）` : `## 逐轮问答（${turns.length} 轮）`, '');
  for (const ts of turns) {
    const enhanced = entryFor(ts.turnIndex);
    const pairs = enhanced?.pairs?.length ? enhanced.pairs : ts.localPairs?.length ? ts.localPairs : null;
    lines.push(`### 第 ${String(ts.turnIndex).padStart(2, '0')} 轮${isPinned(ts.turnIndex) ? ' ★' : ''}`);
    if (pairs) {
      for (const p of pairs) {
        const tag = p.label ? `[${p.label}] ` : '';
        lines.push(`- **问**：${p.ask}`);
        lines.push(`- **答**：${tag}${p.answer}`);
      }
    } else {
      lines.push(`- **问**：${ts.userSide[state.tier] || ts.userSide.medium}`);
      lines.push(`- **答**：${ts.aiSide[state.tier] || ts.aiSide.medium}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim() + '\n';
}

async function runCompatCheck() {
  const box = $('compat-summary');
  if (!box) return;
  box.textContent = '正在检查运行环境与 Antigravity 兼容性…';
  try {
    const res = await postTo('compat', { conversationId: state.boundConvId });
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
    const rows = [
      ['插件版本', `v${res.version}${res.versionAligned ? '（与磁盘一致）' : `（磁盘 v${res.installedVersion}，需重启）`}`, res.versionAligned],
      ['Node.js', `v${res.node}`, res.nodeOk],
      ['Antigravity', res.antigravityVersion || '未检测', true],
      ['官方 CLI (agy)', res.cliAvailable ? '可用' : '未找到（仅本地模式）', res.cliAvailable],
      ['会话目录', res.storageReady ? '只读就绪' : '未检测到 brain/', res.storageReady],
      ['主对话桥接', bridgeMap[res.bridge?.reason] || (res.bridge?.connected ? '已连接' : '标准模式'), res.bridge?.reason !== 'retired'],
    ];
    box.innerHTML = rows.map(([k, v, ok]) =>
      `<div class="compat-row"><span>${esc(k)}</span><b class="${ok ? 'compat-ok' : 'compat-warn'}">${esc(v)}</b></div>`
    ).join('');
  } catch {
    box.textContent = '无法读取环境信息，请刷新复盘后重试。';
  }
}

if ($('export-copy')) {
  $('export-copy').onclick = async () => {
    const md = buildMarkdownExport(state.exportScope);
    if (!md) return;
    const status = $('export-status');
    const res = await copyLightQuoteWithVerify(md, { container: $('tool-panel') });
    if (res.ok) {
      status.textContent = `已复制 Markdown（${md.length} 字），可直接粘贴。`;
      toast('已复制 Markdown 复盘');
    } else {
      status.textContent = '剪贴板写入受限，请改用下方「下载 .md 文件」。';
    }
  };
}
if ($('export-download')) {
  $('export-download').onclick = () => {
    const md = buildMarkdownExport(state.exportScope);
    if (!md) return;
    const shortId = (state.boundConvId || 'session').slice(0, 8).replace(/[^a-zA-Z0-9_-]/g, '');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `threadwarp-${shortId}-${state.exportScope}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('export-status').textContent = `已开始下载 ${a.download}`;
  };
}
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
setInterval(pollIndexChanges, 4000);

// Only the native sidecar has an update service. No conversation fields,
// links or filenames are needed for any of these requests.
function installUpdateControls() {
  const card=$('update-card'), title=$('page-title'), entry=$('update-open');
  const brand=document.createElement('button');
  brand.type='button';
  brand.id='update-brand';
  brand.textContent=title.textContent;
  brand.setAttribute('aria-controls',card.id);
  brand.setAttribute('aria-expanded','false');
  title.replaceChildren(brand);
  entry.prepend($('runtime-version'));
  entry.hidden=false;
  const close=$('update-close'), auto=$('update-auto'), install=$('update-install'), check=$('update-check');
  const actions=$('update-actions'), later=$('update-later'), skip=$('update-skip');
  const labels={
    idle:'ThreadWarp 更新', checking:'正在检查更新', current:'已是最新版本',
    available:'ThreadWarp 有新版本', installing:'正在更新 ThreadWarp',
    installed:'新版已安装', error:'更新遇到问题', unsupported:'当前无法更新',
  };
  let info={state:'idle',current:runtimeVersion}, owner=null, offer=null, frame=0, active=null, timer, awaitingInstall=false;
  const write=(node,text)=>{if(node.textContent!==text)node.textContent=text;};
  const working=()=>info.state==='checking' || info.state==='installing';
  const canPrompt=()=>!document.hidden && !smart.panel && !smart.source && !smart.job &&
    !smart.fastLoading && !smart.jumpBusy && !$('drawer').open && $('toast').hidden &&
    !document.activeElement?.matches('input,textarea,select,[contenteditable=true]');
  function paint(){
    const focused=document.activeElement;
    const stage=active?.action==='install'?'installing':active?.action==='check'?'checking':info.state;
    const busy=stage==='installing' || stage==='checking';
    const ready=stage==='available', retry=stage==='error' && info.canRetry===true && !!info.latest;
    const offered=ready || retry;
    const restart=stage==='installed' || (stage==='unsupported' && !!info.latest);
    const badge=(ready && info.enabled && !info.muted) || restart || retry;
    const label=restart?'重启后生效':stage==='installing'?'更新中':badge?'有新版本':'版本与更新';
    brand.toggleAttribute('data-badge',badge);
    brand.title='ThreadWarp '+runtimeVersion+' · '+label;
    brand.setAttribute('aria-description',brand.title);
    write($('update-label'),label);
    card.dataset.state=stage;
    card.setAttribute('aria-busy',String(busy));
    write($('update-heading'),restart && stage==='unsupported'?'重启后生效':labels[stage]);
    write($('update-current'),'当前 v'+runtimeVersion);
    const next=$('update-new');
    next.hidden=!info.latest || info.latest===runtimeVersion || !(offered || stage==='installed' || stage==='installing');
    write(next,next.hidden?'':'v'+info.latest);
    const when=new Date(info.checkedAt);
    const message={
      idle:'检查是否有可用的新版本。', checking:'正在向 GitHub 查询正式版。',
      current:info.checkedAt>0 && !isNaN(when)
        ?'上次检查 '+when.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'已完成检查。',
      available:'安装后，请完全退出并重新打开 Antigravity。',
      installing:'正在下载、校验并安装。请保持 Antigravity 运行。',
      installed:'请先另存未发送的草稿，等回复结束并保存工作，再用 ⌘Q 完全退出并重新打开 Antigravity。',
      unsupported:info.error || '请在 Mac 版 Antigravity 中检查更新。',
      error:info.error || '暂时无法检查更新，请稍后重试。',
    };
    write($('update-info'),message[stage]);
    actions.hidden=!offered && stage!=='installing';
    later.hidden=skip.hidden=!ready;
    write(install,retry?'重试更新':stage==='installing'?'正在更新…':'立即更新');
    $('update-settings').hidden=stage==='installed' || stage==='unsupported';
    write(check,stage==='checking'?'正在检查…':stage==='error'?'重新检查':'检查更新');
    if(active?.action!=='configure')auto.checked=info.enabled===true;
    const locked=busy || !!active && !active.read;
    for(const button of [install,check,later,skip])button.setAttribute('aria-disabled',String(locked));
    auto.setAttribute('aria-disabled',String(stage==='installing' || !!active && !active.read || typeof info.enabled!=='boolean'));
    if(!card.hidden && card.contains(focused) && !focused.getClientRects().length)
      close.focus({preventScroll:true});
  }
  function clearOffer(){
    offer=null;
    if(frame)cancelAnimationFrame(frame);
    frame=0;
  }
  function show(button){
    if(button)clearOffer();
    owner=button;
    card.toggleAttribute('data-prompt',!button);
    card.hidden=false;
    card.scrollTop=0;
    for(const item of [entry,brand])item.setAttribute('aria-expanded','true');
    // A background prompt never grabs focus from the reader.
    if(button)close.focus({preventScroll:true});
  }
  function dismiss(restore=false,action='',silent=false){
    if(card.hidden)return;
    // A manual visit may have shown a new release before the next poll.
    // Closing it should not immediately produce a second, automatic prompt.
    const defer=action || (info.state==='available' && !info.muted && (!offer || restore)?'later':'');
    const target=owner;
    card.hidden=true;
    clearOffer();
    owner=null;
    for(const item of [entry,brand])item.setAttribute('aria-expanded','false');
    if(restore)target?.focus({preventScroll:true});
    if(defer && !silent)void request(defer,{version:info.latest});
  }
  function expireOffer(){
    if(!offer)return;
    // Count from the start of the poll. A suspended or slow window cannot
    // revive an old 90-second reservation now owned by another window.
    const age=Date.now()-offer.start;
    if(age>=0 && age<90000)return;
    clearOffer();
    if(!owner && !card.hidden)dismiss(false,'',true);
  }
  function presentOffer(){
    expireOffer();
    if(!offer || owner || !canPrompt())return;
    if(card.hidden)show(null);
    if(frame)return;
    const ticket=offer;
    // Allow a paint before checking that the prompt actually reached the
    // visible pane. A hidden window or covered button is not an impression.
    frame=requestAnimationFrame(()=>{
      frame=requestAnimationFrame(()=>{
        frame=0;
        expireOffer();
        if(offer!==ticket || owner || !canPrompt() || card.hidden || !card.isConnected ||
           card.dataset.state!=='available' || info.latest!==ticket.version ||
           !card.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return;
        const r=install.getBoundingClientRect();
        if(!r.width || !r.height || !install.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))return;
        clearOffer();
        // This receipt cannot lock the controls or redraw over a later click.
        void postTo('update',{action:'shown',version:ticket.version},AbortSignal.timeout(5000)).catch(()=>{});
      });
    });
  }
  async function request(action,params={}){
    const read=action==='status' || action==='poll';
    if(active && (read || !active.read))return;
    active?.controller.abort();
    clearTimeout(timer);
    const task=active={action,read,start:Date.now(),controller:new AbortController()};
    if(!read)paint();
    let timeout;
    try{
      const result=await Promise.race([
        postTo('update',{action,...params},task.controller.signal),
        new Promise((_,reject)=>{timeout=setTimeout(()=>{task.controller.abort();reject(Error());},action==='install'?90000:20000);}),
      ]);
      if(active!==task)return;
      if(!result || !Object.hasOwn(labels,result.state) || result.current!==runtimeVersion ||
        (result.latest && (typeof result.latest!=='string' || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(result.latest))) ||
        (result.state==='available' && (!result.latest || result.ok!==true)))throw Error();
      // Other windows share these preferences. Retire a muted or superseded
      // offer without writing a new snooze over the other window's choice.
      if(action==='status' && !card.hidden && !owner && info.state==='available' && result.state!=='unsupported'){
        if(result.muted || !result.enabled || result.state==='current' || result.state==='idle' ||
           (result.state==='available' && result.latest!==info.latest))dismiss(false,'',true);
        else if(result.state==='checking' || result.state==='error' && !result.canRetry)return;
      }
      info=result;
      if(action==='poll' && result.prompt===true && card.hidden)offer={version:result.latest,start:task.start};
      if(info.state!=='available' || info.latest!==offer?.version || info.muted || !info.enabled)clearOffer();
    }catch{
      if(active!==task)return;
      info={...info,ok:false,state:'error',canRetry:false,error:'未能连接更新服务。请稍后重新检查。'};
      clearOffer();
    }finally{
      clearTimeout(timeout);
      if(active===task){
        active=null;
        paint();
        presentOffer();
        // A user may have put the progress card away while reading.
        if(awaitingInstall && !working() && (!card.hidden || canPrompt())){
          awaitingInstall=false;
          if(card.hidden)show(null);
        }
        if((action==='later' || action==='skip') && !info.ok)toast('未能保存提醒设置，请稍后重试。');
        if(working() && !document.hidden)timer=setTimeout(refresh,1000);
      }
    }
  }
  function refresh(){
    expireOffer();
    if(document.hidden)return;
    void request(card.hidden && !working() && canPrompt()?'poll':'status');
  }
  for(const button of [entry,brand])button.onclick=()=>{
    if(!card.hidden && owner){dismiss();return;}
    show(button);
    void request('status');
  };
  check.onclick=()=>{if(check.getAttribute('aria-disabled')!=='true')void request('check');};
  auto.onclick=e=>{
    if(auto.getAttribute('aria-disabled')==='true'){e.preventDefault();return;}
    void request('configure',{enabled:auto.checked});
  };
  install.onclick=e=>{
    if(!e.isTrusted || card.hidden || actions.hidden || install.getAttribute('aria-disabled')==='true' || !info.latest ||
       !(info.state==='available' || (info.state==='error' && info.canRetry===true)))return;
    awaitingInstall=true;
    void request('install',{version:info.latest});
  };
  close.onclick=()=>dismiss(true);
  for(const [button,action] of [[later,'later'],[skip,'skip']]){
    button.onclick=()=>{if(button.getAttribute('aria-disabled')!=='true')dismiss(true,action);};
  }
  document.addEventListener('click',e=>{
    if(!card.hidden && !card.contains(e.target) && !entry.contains(e.target) && !brand.contains(e.target))dismiss();
  },true);
  document.addEventListener('keydown',e=>{
    if(card.hidden || $('drawer').open)return;
    if(e.key==='Escape' && !e.isComposing){
      e.preventDefault();
      e.stopPropagation();
      dismiss(card.contains(e.target));
    }else if((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='f')dismiss();
    else if(e.key==='Tab' && card.contains(e.target)){
      const buttons=[...card.querySelectorAll('button,input')].filter(el=>el.getClientRects().length);
      if(e.target===(e.shiftKey?buttons[0]:buttons.at(-1))){
        if(owner)e.preventDefault();
        dismiss(true);
      }
    }
  },true);
  paint();
  refresh();
  setTimeout(refresh,2000);
  setTimeout(refresh,8000);
  setInterval(refresh,15000);
  document.addEventListener('visibilitychange',refresh);
  card.addEventListener('scroll',presentOffer,{passive:true});
  window.addEventListener('resize',presentOffer);
}

// Initial boot
if(typeof runtimeVersion==='string' && $('runtime-version')){
  $('runtime-version').textContent='v'+runtimeVersion;
  $('page-title').title='ThreadWarp '+runtimeVersion;
}
installFeatures();
if(typeof nativeUpdates==='boolean' && nativeUpdates)installUpdateControls();
loadIndexAndMaybeRecap({ autoGenerate: !lazyInitMode });
