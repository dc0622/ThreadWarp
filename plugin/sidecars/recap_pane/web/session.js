// Conversation binding, revision changes and local transcript refresh.
async function sidecarGetJson(path, signal) {
  requireReader();
  if (!window.sidecar?.fetch) throw new Error('宿主连接尚未就绪，请重新打开 ThreadWarp。');
  const [endpoint, query] = path.split('?');
  const res = await window.sidecar.fetch(endpoint, {
    method: 'POST', signal, cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.fromEntries(new URLSearchParams(query))),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  requireReader();
  if (!data.ok && data.error) throw new Error(data.error);
  return data;
}

// A stale source must not survive a revision, even if the drawer request
// or the browser's clipboard permission dialog has not returned yet.
function resetSource() {
  if ($('drawer').open) closeDrawer();
  else invalidateDrawer();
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
  state.activeQuote = '';
  state.activeRawQuote = '';
  state.activeQuoteAllowed = false;
  state.activeQuoteConvId = '';
  state.activeDrawerTurn = 0;
  state.activeDrawerTotalTurns = 0;
  state.drawerOwner = null;
}

function resetForSessionSwitch(nextConvId) {
  clearFeatures();
  state.requestGen++;
  resetSource();
  state.abortCtrl?.abort();
  state.abortCtrl = null;
  state.pollController?.abort();
  state.pollController=null;
  smart.readerAlerts?.stop();
  fileFeedback('');
  refreshPending(false);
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
  $('search-input').value = '';
  $('turn-find').value = '';
  // Synchronously wipe old session DOM immediately before any async fetch!
  $('banner-slot').innerHTML = '';
  $('content').innerHTML = '<div class="empty">正在切换会话并加载轻量索引…</div>';
  $('status-bar').textContent='';
  $('turn-counter').textContent='';
  renderTopMeta();
  updateReading();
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

    await refreshRecap({ reqGenOverride: reqGen });
  } catch (err) {
    if (err?.name === 'AbortError') return;
    if (reqGen !== state.requestGen || readBoundConversationId() !== convId) return;
    state.phase = 'error';
    state.errorText = `读取当前会话索引失败：${err?.message || err}`;
    render();
  }
}

function fileFeedback(message,failed=false) {
  if (!smart.canRefresh) return;
  const result=$('refresh-result');
  result.textContent=message;
  result.toggleAttribute('data-failed',failed);
}

function refreshPending(pending) {
  if (pending) smart.progressPanel?.onRefresh();
  $('btn-refresh').disabled=pending || readerExpired();
  $('export-refresh').setAttribute('aria-busy',String(pending));
  $('export-refresh').setAttribute('aria-disabled',String(pending || readerExpired()));
  if (!smart.canRefresh) return;
  const button=$('refresh-file');
  const expired=readerExpired();
  if (expired) retireReaderFocus(button);
  button.disabled=expired || state.phase!=='ready' || !state.recap;
  // Keep focus on the button during a manual reload.
  button.setAttribute('aria-busy',String(pending));
  button.setAttribute('aria-disabled',String(pending || button.disabled));
  smart.readerAlerts?.sync(pending);
}

function revisionMessage(previous,next,resynced) {
  const before=previous.turnSummaries, after=next.turnSummaries;
  const prefix=resynced?'已同步另一页面的快照，':'';
  if (after.length<before.length) return prefix+'日志缩短到 '+after.length+' 轮。';
  const changed=before.findIndex((t,i)=>t.turnFingerprint!==after[i].turnFingerprint);
  const added=after.length-before.length;
  const addition=added?'新增 '+added+' 轮':'';
  if (changed<0) return prefix+(addition || '日志信息已更新')+'。';
  const old=before[changed], live=after[changed];
  const replied=old.replyState!=='answered' && live.replyState==='answered' &&
    old.promptHash && old.promptHash===live.promptHash;
  const description='第 '+(changed+1)+' 轮'+(replied?'有新答复':'起有更新');
  return prefix+description+(addition?'，'+addition:'')+'。';
}

// A file refresh or a keyboard change of summary length replaces the cards.
// Rebind only the same visible card or its mark button. A removed or edited
// row, a manual scroll and a change of view must cancel the old target.
function captureReaderTarget(next=state.recap) {
  const previous=state.recap, n=smart.readingTarget;
  if (!previous || !n || state.query || smart.source || state.view!=='chat') return;
  // While shortcut help is open, rebind the return target without taking focus.
  const help=smart.panel==='export' && $('shortcuts-help').open;
  if (smart.panel && !help) return;
  const owner=help ? smart.panelOwner : document.activeElement;
  const card=$('turn-'+n), old=previous.turnSummaries[n-1], now=next.turnSummaries[n-1];
  if (!card?.contains(owner) || !old?.turnFingerprint || !old.prefixHash) return;
  const control=owner.matches('[data-pin]')?'[data-pin]':owner.matches('[data-bookmark]')?'[data-bookmark]':'';
  if (!control && owner!==card) return;
  const visible=el=>{
    const box=el?.getBoundingClientRect();
    return box?.height>0 && box.top<innerHeight && box.bottom>0;
  };
  if (!visible(owner)) return;
  // A changed prefix invalidates the old position. Leave the keyboard on
  // navigation so Esc can never return to a detached or rewritten card.
  const same=old.turnFingerprint===now?.turnFingerprint && old.prefixHash===now.prefixHash;
  if (!same) smart.readingTarget=0;
  return ()=>{
    const replacement=same ? $('turn-'+n) : null;
    const target=same ? (control?replacement?.querySelector(control):replacement) : $('turn-counter').closest('button');
    const interrupted=help ? smart.panelOwner!==owner : document.activeElement!==document.body;
    if (!visible(target) || interrupted) {
      smart.readingTarget=0;
      return;
    }
    if (same && !control) target.tabIndex=-1;
    if (same && card.classList.contains('kbd-focus')) replacement.classList.add('kbd-focus');
    if (help) smart.panelOwner=target;
    else target.focus({preventScroll:true});
  };
}

function applyRecap(data,reloadFile) {
  const previous=state.recap;
  const recap=data.recap;
  const changed=previous && previous.fingerprint!==recap.fingerprint;
  if (reloadFile && !changed) {
    fileFeedback('文件内容没有变化。');
    return;
  }
  const restore=reloadFile && changed && captureReaderTarget(recap);
  if (changed) {
    resetSource();
    state.readUndo=null;
    state.bookmarkNotice='';
    if (!restore) smart.readingTarget=0;
    if (smart.offline) leaveSearch();
  }
  state.recap=recap;
  state.index=null;
  state.pendingNewTurns=0;
  state.phase='ready';
  state.errorText='';
  refreshPins(true);
  searchOriginals();
  const feedback=reloadFile ? revisionMessage(previous,recap,data.resynced) : '';
  const {effectiveTurn}=reconcileBookmarkWithRecap(state.boundConvId,recap,feedback);
  state.delta=computeDeltaSinceTurn(recap,effectiveTurn);
  if (!state.delta?.newTurns.length) state.sinceBookmark=false;
  const cm=recap.cacheMeta || {};
  if (reloadFile) {
    state.lastCacheNote=feedback;
    fileFeedback(feedback);
  } else if (cm.refreshMode==='cached_unchanged') state.lastCacheNote='缓存命中（无新增轮次）';
  else if (cm.refreshMode==='incremental_append') state.lastCacheNote='增量刷新：复用 '+cm.reusedTurnCount+' 轮，新增 '+cm.rebuiltTurnCount+' 轮';
  else if (changed) state.lastCacheNote=revisionMessage(previous,recap,false);
  else state.lastCacheNote='本地离线已生成 '+recap.analyzedThroughTurn+' 轮';
  retainPlace();
  if (restore) restore();
  afterRecap(previous?.fingerprint);
}

async function refreshRecap({reloadFile=false,fromExport=false,reqGenOverride=null}={}) {
  if (readerExpired()) return;
  const convId=readBoundConversationId();
  if (reloadFile && (!smart.canRefresh || !smart.snapshot || !state.recap ||
      state.phase!=='ready' || $('refresh-file').getAttribute('aria-busy')==='true')) return;
  if (!convId || convId!==state.boundConvId) return loadIndexAndMaybeRecap({autoGenerate:true});
  const reqGen=reqGenOverride ?? ++state.requestGen;
  if (!reqGenOverride) {
    state.abortCtrl?.abort();
    state.abortCtrl=new AbortController();
  }
  const current=()=>reqGen===state.requestGen && state.boundConvId===convId && readBoundConversationId()===convId;
  const exportSeq=state.copySeq;
  const sameExport=()=>fromExport && smart.panel==='export' && state.copySeq===exportSeq;
  refreshPending(true);
  if (sameExport()) $('export-status').textContent='正在读取当前对话…';
  if (reloadFile) fileFeedback('正在读取所选文件…');
  try {
    const bm=getBookmark(convId);
    const params=new URLSearchParams({conversationId:convId});
    if (reloadFile) params.set('fingerprint',state.recap.fingerprint);
    if (bm>0) params.set('sinceTurn',String(bm));
    const route=reloadFile?'refresh':'recap';
    const data=await sidecarGetJson('/api/'+route+'?'+params,state.abortCtrl?.signal);
    if (!current()) return;
    if (data.conversationId!==convId || !data.ok || (reloadFile && !data.recap?.turnSummaries?.length)) {
      throw Error('未能核对当前会话，请重试。');
    }
    if (data.state==='empty_conversation' || !data.recap) return showEmptyConversation();
    if (sameExport()) $('export-status').textContent='';
    applyRecap(data,reloadFile);
  } catch (err) {
    if (err?.name==='AbortError' || !current()) return;
    // A stopped server must not turn a ready preview into a blank error
    // state or clear the selection in an open handoff draft.
    if (readerExpiresAt && state.recap && (readerExpired() || err instanceof TypeError)) {
      const message=(readerExpired()?'本机服务已结束。':'无法连接本机服务。')+'已保留上次内容。'+readerRestart();
      if (sameExport()) $('export-status').textContent=message;
      else if (reloadFile) fileFeedback(message,true);
      else toast(message);
      return;
    }
    if (fromExport) {
      if (sameExport()) $('export-status').textContent='未能刷新当前对话，请重试。';
      return;
    }
    if (reloadFile) {
      const message=err instanceof TypeError || /^HTTP /.test(err?.message) ?
        '无法连接本机阅读器，请重新打开 Read.cmd。' : err.message;
      fileFeedback((message || '未能刷新文件。')+' 已保留上次内容。',true);
      return;
    }
    state.phase='error';
    state.errorText='生成本地复盘失败：'+(err?.message || err);
    render();
  } finally {
    if (current()) refreshPending(false);
  }
}

async function pollIndexChanges() {
  if (readerExpiresAt || document.hidden) return;
  const convId = readBoundConversationId();
  if (convId !== state.boundConvId) {
    await loadIndexAndMaybeRecap({ autoGenerate: !lazyInitMode });
    return;
  }
  if (!convId || !state.recap || smart.snapshot || state.pollController) return;
  const ctrl=state.pollController=new AbortController();
  const expectedGen = state.requestGen;
  try {
    const qs = new URLSearchParams({ conversationId: convId, etag: state.recap.fingerprint });
    const res = await sidecarGetJson(`/api/index?${qs.toString()}`,ctrl.signal);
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
    if (state.pollController===ctrl) state.pollController=null;
  }
}
