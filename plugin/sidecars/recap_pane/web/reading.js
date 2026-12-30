let searchTimer;
let searchController, occurrenceController;
let currentMatch = '';

// Long animated jumps make the document race past the reader. Preserve the
// short visual transition only for nearby targets when motion is welcome.
function readingMotion(distance) {
  return Math.abs(distance)>innerHeight*1.5 || matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'instant' : 'smooth';
}
function scrollToCard(card) {
  // A pending file refresh can replace the card before smooth scrolling reaches it.
  const pending=smart.canRefresh && $('refresh-file').getAttribute('aria-busy')==='true';
  card.scrollIntoView({block:'start',behavior:pending?'instant':readingMotion(card.getBoundingClientRect().top)});
  card.tabIndex=-1;
  card.focus({preventScroll:true});
  updateReading();
}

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
function readerSearchNotice(speaker,error) {
  if (!smart.offline || !readerExpiresAt || (!readerExpired() && !(error instanceof TypeError))) return '';
  const reason=readerExpired()?'服务已结束。':'无法连接本机服务。';
  return reason+(speaker==='all'?'当前仅匹配已加载的摘要。':
    '按发言方查找需要原文，请选「全部发言」查本页摘要。');
}
// Keep one position while a local query is edited. Never retain a DOM node,
// an old transcript or a copy of the search text.
function rememberReadingPlace() {
  if (state.phase!=='ready' || smart.mode!=='literal' || state.view!=='chat' || smart.pendingOnly || smart.results) return;
  const card=activeTurn();
  if (!card) return;
  const box=card.getBoundingClientRect();
  smart.findPlace={turn:Number(card.dataset.index),top:box.top,scroll:scrollY,
    visible:box.bottom>0 && box.top<innerHeight,id:state.boundConvId,fingerprint:state.recap.fingerprint};
}
function restoreReadingPlace(place) {
  const card=$('turn-'+place.turn);
  if (!card) return;
  if (!place.visible) {
    window.scrollTo({top:place.scroll,behavior:'instant'});
    if (!smart.panel) document.querySelector('[data-panel=search]').focus({preventScroll:true});
    return;
  }
  const box=card.getBoundingClientRect();
  const top=place.top<=-box.height || place.top>=innerHeight ? 12 : place.top;
  window.scrollBy({top:box.top-top,behavior:'instant'});
  smart.readingTarget=place.turn;
  if (!smart.panel) {
    card.tabIndex=-1;
    card.focus({preventScroll:true});
  }
}
// Esc and the result bar can return to the original reading position.
function exitFind() {
  $('search-input').value='';
  filterSearch();
}
function resetSearchOptions() {
  state.searchSpeaker='all';
  state.matchCase=false;
}
// Navigation supplies its own destination. A semantic search keeps its
// input for editing even though it no longer filters the conversation.
function discardQuery({resetOptions=false,keepInput=false}={}) {
  if (resetOptions) resetSearchOptions();
  if (!keepInput) $('search-input').value='';
  refreshQuery({query:''});
}
// Changing the filter retires its original-text lookup and F3 cursor together.
// View and transcript refreshes use the applied filter even with a draft in the input.
function refreshQuery({query=state.query,reveal=false}={}) {
  state.query=query;
  if (state.view!=='chat') state.searchSpeaker='all';
  clearTimeout(searchTimer);
  searchController?.abort();
  occurrenceController?.abort();
  currentMatch = '';
  state.searchHits.clear();
  state.searchNote = '';
  const {boundConvId, recap, view, searchSpeaker, matchCase} = state;
  if (!query || view!=='chat' || smart.mode!=='literal' || recap?.fingerprint!==smart.findPlace?.fingerprint) {
    smart.findPlace=null;
  }
  if (!query || !recap || view !== 'chat') return;
  state.searchNote=readerSearchNotice(searchSpeaker);
  if (state.searchNote) return;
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
    const params = new URLSearchParams({ conversationId:boundConvId, search:query, fingerprint:recap.fingerprint, speaker:searchSpeaker, matchCase:matchCase?"1":"0" });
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
      state.searchNote = readerSearchNotice(searchSpeaker,error) || '当前只显示摘要匹配。' + error.message;
    }
    const align=reveal && smart.readRevision===readAtStart && window.scrollY===position;
    render();
    if (smart.panel==='search') syncLiteralOptions();
    if(align)revealSearchMatch();
  }, 140);
}
// F3 walks visible hits in reading order (question then answer). The small
// arrow buttons cycle within one side. No raw conversation is cached here.
function visibleMatches() {
  const groups = Array.from($('content').querySelectorAll('.hit-group'));
  return groups.map(group => {
    const turn = Number(group.closest('.turn').dataset.index);
    return {group,turn,side:group.dataset.side,hit:state.searchHits.get(turn)?.[group.dataset.side]};
  }).filter(item=>item.hit).sort((a,b)=>a.turn-b.turn || (a.side==='user'?-1:1));
}

async function stepMatch(direction, localGroup = null) {
  const groups = visibleMatches();
  if (!groups.length) return;
  const index = groups.findIndex(g=>localGroup ? g.group===localGroup : g.group.dataset.hit===currentMatch);
  let item = groups[index] || (direction>0 ? groups[0] : groups.at(-1));
  let occurrence = direction>0 ? 1 : 'last';
  if (index>=0) {
    if (direction>0 ? item.hit.hasNext : item.hit.occurrence>1) occurrence=item.hit.occurrence+direction;
    else if (!localGroup) item=groups[(index+direction+groups.length)%groups.length];
  }
  const {group, turn, side, hit} = item;
  const key = group.dataset.hit;
  const {query, boundConvId, recap, matchCase}=state;
  occurrenceController?.abort();
  const ctrl=occurrenceController=new AbortController();
  const stillCurrent=()=>!ctrl.signal.aborted && state.recap===recap && state.query===query &&
    readBoundConversationId()===boundConvId && state.view==='chat' && !smart.results &&
    !$('drawer').open && !smart.source && state.searchHits.get(turn)?.[side]===hit;
  const atStart=smart.readRevision, position=window.scrollY;
  let scrolled=false;
  if (occurrence==='last' && !hit.hitCountCapped) occurrence=hit.hitCount;
  if (occurrence!==hit.occurrence) {
    const params = new URLSearchParams({conversationId:boundConvId,search:query,fingerprint:recap.fingerprint,
      turn, speaker:side, occurrence, matchCase:matchCase?'1':'0'});
    try {
      const result = await sidecarGetJson('/api/original?'+params,ctrl.signal);
      if (!stillCurrent() || result.conversationId!==boundConvId) return;
      const next = result.hits?.[0];
      if (!next || next.turnIndex!==turn || next.speaker!==side ||
          (occurrence!=='last' && next.occurrence!==occurrence)) throw Error('该处原文已变化，请刷新复盘。');
      // Read the scroll position before our redraw. A shorter excerpt can
      // clamp scrollY at the bottom even when the reader did not move.
      scrolled=Math.abs(window.scrollY-position)>2;
      state.searchHits.get(turn)[side]=next;
      retainPlace();
    } catch (error) {
      if (stillCurrent()) toast(readerSearchNotice(state.searchSpeaker,error) || error.message);
      return;
    }
  }
  const target=$('content').querySelector('[data-hit="'+key+'"]');
  if (!target) return;
  currentMatch=key;
  for (const el of $('content').querySelectorAll('[data-hit][aria-current]')) el.removeAttribute('aria-current');
  target.setAttribute('aria-current','true');
  if (smart.readRevision!==atStart || scrolled || smart.panel) return;
  const focus = localGroup ? target.querySelector('[data-occurrence="'+direction+'"]') : target.querySelector('.search-hit');
  focus?.focus({preventScroll:true});
  target.querySelector('mark')?.scrollIntoView({block:'nearest',behavior:'instant'});
}

function syncLiteralOptions() {
  const ai = smart.mode==='smart';
  const chat = state.view==='chat';
  $('literal-options').hidden=ai;
  $('search-speaker').hidden=!chat;
  $('search-speaker').value=state.searchSpeaker;
  $('match-case').setAttribute('aria-pressed',String(state.matchCase));
  if (chat && smart.offline && readerExpired()) {
    $('literal-hint').textContent='服务已结束。选「全部发言」可查本页摘要。';
    return;
  }
  $('literal-hint').textContent=chat ?
    (state.searchSpeaker==='all'?'本机查找摘要与原话。':'只查所选发言方的原话。')+'F3 下一处，⇧ F3 上一处。Esc 收起，再按返回。' :
    '在决定、模块和原因中查找。';
}

// Only standalone references count as turn numbers. Keep sentences such
// as “第 2 轮为什么” searchable, even when they mention another turn.
function turnNumber(text) {
  const ref=/^(?:[#t]?(\d+)|(?:###\s+)?第\s*(\d+)\s*轮(?:\s*★)?)$/i.exec(text.trim());
  return ref ? Number(ref[1] || ref[2]) : null;
}

// Used by local export and the explicit AI preview. Check every term before
// materializing the selection. Overlapping ranges traverse the transcript once.
function turnRange(all,range) {
  if (!range) return {error:'输入轮号或范围，如 1, 3-5。'};
  const spans=[];
  for (const part of range.split(/[,，、]/)) {
    const bounds=part.split(/[-–—至]/).map(turnNumber);
    if (bounds.length>2 || bounds.includes(null)) return {error:'请用逗号分隔轮号或范围，如 1, 3-5。'};
    const [start,end=start]=bounds;
    if (start<1 || end>all.length || end<start) return {error:'请输入 1 至 '+all.length+' 内的轮号，范围从小到大。'};
    spans.push([start,end]);
  }
  spans.sort((a,b)=>a[0]-b[0]);
  let i=0;
  return {turns:all.filter(({turnIndex:n})=>{
    while (i<spans.length && spans[i][1]<n) i++;
    return i<spans.length && spans[i][0]<=n;
  })};
}

function filterTurnRail() {
  const query=$('turn-find').value.trim().toLowerCase();
  const turn=turnNumber(query);
  let count=0, match;
  for (const el of $('turn-rail').querySelectorAll('.turn-pill')) {
    const n=Number(el.dataset.jumpTurn);
    const title=state.recap?.turnSummaries[n-1]?.userSide?.brief || '';
    el.hidden=turn!==null ? n!==turn : !title.toLowerCase().includes(query);
    if (!el.hidden) {count++;match=el;}
  }
  const status=$('turn-empty');
  status.hidden=!query || count===1;
  if (!status.hidden) status.textContent=count ? '匹配 '+count+' 轮，点选或按 Tab 选择。' : '没有匹配轮次。';
  return query && count===1 ? match : null;
}

function filterSearch() {
  const query=$('search-input').value.trim();
  if (!state.query && query) rememberReadingPlace();
  const place=!query && readingPlace();
  // A hit can still be loading when Esc returns to the conversation.
  if (state.drawerTarget && !$('drawer').open) {
    state.drawerOwner=null;
    invalidateDrawer();
  }
  smart.pendingOnly=false;
  leaveSearch();
  if (state.query || query) smart.readingTarget=0;
  refreshQuery({query,reveal:true});
  render();
  if (place) restoreReadingPlace(place);
}
function bindReading() {
  $('search-input').oninput=filterSearch;
  $('search-speaker').onchange=()=>{
    state.searchSpeaker=$('search-speaker').value;
    syncLiteralOptions();
    filterSearch();
  };
  $('match-case').onclick=()=>{
    state.matchCase=!state.matchCase;
    syncLiteralOptions();
    filterSearch();
  };
  $('turn-find').oninput=()=>{
    filterTurnRail();
    $('turn-rail').scrollTop=0;
  };
  $('turn-find').onkeydown=e=>{
    if (e.key!=='Enter' || e.isComposing || e.keyCode===229) return;
    e.preventDefault();
    filterTurnRail()?.click();
  };
}
