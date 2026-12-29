// Persist only the reading position and pins. Storage is scoped to the bound conversation.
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
    const draw = markRedraw(turnNum);
    refreshPins();
    retainMarkPlace(draw);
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
        waitingFor: typeof parsed.waitingFor === 'string' ? parsed.waitingFor : '',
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

function bookmarkRecord(summaries,turn) {
  const last=summaries[turn-1];
  if (!last?.prefixHash) return null;
  const prefixHashes=summaries.slice(0,turn).map(t=>t.prefixHash || '');
  const record={turn,prefixHash:last.prefixHash,prefixHashes};
  if (last.replyState!=='answered' && last.promptHash) record.waitingFor=last.promptHash;
  return record;
}

function setBookmark(turnNum, {undo=false}={}) {
  if (!state.boundConvId || readBoundConversationId()!==state.boundConvId || !state.recap) return;
  cancelPendingQuick();
  const before=getBookmark();
  const draw = markRedraw();
  state.bookmarkNotice = '';
  if (turnNum > 0) {
    const record=bookmarkRecord(state.recap.turnSummaries,turnNum);
    if (!record || !writeBookmarkRecord(state.boundConvId,record)) return;
  } else {
    if (!writeBookmarkRecord(state.boundConvId, null)) return;
    state.sinceBookmark = false;
  }
  state.readUndo=undo ? {before,after:turnNum,fingerprint:state.recap.fingerprint} : null;
  state.resumeExpanded=false;
  if (turnNum>=state.recap.turnSummaries.length) state.sinceBookmark=false;
  // Compute delta locally so toggling a bookmark never interrupts an active AI job.
  state.delta = turnNum > 0 ? computeDeltaSinceTurn(state.recap, turnNum) : null;
  retainMarkPlace(draw);
}

/**
 * Reconciles a persisted bookmark `{ turn, prefixHash, prefixHashes }` against the live recap.
 * If the bookmarked turn was edited, truncated, or forked (prefix mismatch or out-of-bounds),
 * rolls back to the last intact matching prefix turn (or clears) and surfaces a clear notice!
 */
function reconcileBookmarkWithRecap(convId, recap,feedback='') {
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
    const limit = Math.min(rec.prefixHashes.length, total, rec.turn-1);
    while (intactTurn < limit && rec.prefixHashes[intactTurn] && summaries[intactTurn]?.prefixHash === rec.prefixHashes[intactTurn]) {
      intactTurn++;
    }
  }

  const answered=rec.waitingFor && rec.waitingFor===liveAtTurn?.promptHash &&
    liveAtTurn.replyState==='answered' && intactTurn===rec.turn-1;
  const record=bookmarkRecord(summaries,intactTurn);
  if (!writeBookmarkRecord(convId,record)) {
    state.sinceBookmark=false;
    state.bookmarkNotice='已读位置已失效，未能更新本机记录。请重新标记。';
    return {changed:true,effectiveTurn:0};
  }
  if (!intactTurn) state.sinceBookmark=false;
  const reason=answered ? `第 ${rec.turn} 轮有新答复` :
    outOfBounds ? `日志缩短到 ${total} 轮` : `第 ${intactTurn+1} 轮起有更新`;
  const position=intactTurn ? `已读位置已回退到第 ${intactTurn} 轮。` : '已清除原标记，请从第 1 轮开始核对。';
  state.bookmarkNotice=feedback.includes(reason) ? position : reason+'，'+position;
  return {changed:true,effectiveTurn:intactTurn};
}

// A focused button may be on the card just below the reading anchor. Keep
// it under the pointer when the resume panel or unread divider moves.
function retainMarkPlace(draw) {
  const owner=document.activeElement;
  const top=draw && owner?.matches('[data-bookmark],[data-pin]')?owner.getBoundingClientRect().top:-1;
  retainPlace(draw);
  if (top>=0 && top<innerHeight && owner.isConnected) window.scrollBy({top:owner.getBoundingClientRect().top-top,behavior:'instant'});
}

// Decide before a write clears an active filter. Let retainPlace use its
// normal full render whenever the list or the source links could change.
function markRedraw(pin=0) {
  if (state.phase!=='ready' || state.view!=='chat' || state.chatFilter!=='all' ||
      state.sinceBookmark || state.query || state.searchNote || state.bookmarkNotice ||
      smart.pendingOnly || smart.results || smart.searchBack || smart.job ||
      smart.panel || smart.source || $('drawer').open) return;
  const prior=Number($('content').querySelector('.at-bookmark')?.dataset.index)||0;
  const pins=pin && new Set(state.pins);
  return ()=>{
    const bm=getBookmark();
    // Another window may have written to storage before its event arrived.
    if (pin && (bm!==prior || [...pins,...state.pins].some(n=>n!==pin && pins.has(n)!==isPinned(n)))) return render();
    const owner=document.activeElement;
    const turns=new Set(pin?[pin]:[prior,prior && prior+1,bm,bm && bm+1]);
    for (const n of turns) {
      if (!n || n>state.recap.turnSummaries.length) continue;
      const card=$('turn-'+n), pill=$('turn-rail').children[n-1];
      if (!card || Number(pill?.dataset.jumpTurn)!==n) return render();
      const kind=pin?'pin':'bookmark';
      const button=card.querySelector('[data-'+kind+']');
      const on=pin?isPinned(n):n===bm;
      const {title,text}=markLabel(kind,on);
      button.setAttribute('aria-pressed',String(on));
      button.title=title;
      button.querySelector('span').textContent=text;
      pill.querySelector('.rail-bookmark')?.remove();
      pill.querySelector('.rail-star')?.remove();
      pill.insertAdjacentHTML('beforeend',turnBadges(n,bm));
      if (pin) continue;
      const first=bm>0 && n===bm+1;
      card.classList.toggle('at-bookmark',on);
      card.classList.toggle('first-unread',first);
      if (card.previousElementSibling?.classList.contains('unread-line')) card.previousElementSibling.remove();
      if (first) card.insertAdjacentHTML('beforebegin',unreadLine);
    }
    if (pin) {
      renderFilters(bm);
      smart.progressPanel?.sync();
    } else {
      renderResume(bm);
      renderTools();
      const next={'read-latest':'undo-read','undo-read':'read-latest'}[owner?.dataset.action];
      if (next) $('resume-panel').querySelector('[data-action="'+next+'"]')?.focus({preventScroll:true});
      if (owner?.dataset.action==='clear-bookmark') $('turn-counter').closest('button')?.focus({preventScroll:true});
    }
    updateReading();
  };
}

function syncMarksFromStorage(event) {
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
}
