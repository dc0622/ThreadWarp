const smart = {offline:typeof offlineReader==='boolean' && offlineReader,panel:'',model:'follow',live:'',liveChecked:false,ambiguous:false,list:[],desktop:null,quickSeq:0,fastLoading:false,reviewTurns:new Set(),livePending:false,liveTime:0,entriesModel:null,pairs:new Map(),mode:'smart',
  results:null,searchBack:null,findPlace:null,job:null,stopping:false,noticeFor:'',readingTarget:0,readRevision:0,sequence:0,source:null,drawerSource:null,selection:null,notice:'',issues:[],
  snapshot:typeof readerSnapshot==='boolean' && readerSnapshot,
  aiSelection:null,selectedResult:null,progressPanel:null,canRefresh:typeof readerCanRefresh==='boolean' && readerCanRefresh,
  pendingOnly:false,viewScroll:{},liveGen:0,cacheGen:0,retryLiveCache:false,toast:0,identity:0,menuOwner:null,menuX:0,menuY:0,query:'',local:false,jumpSeq:0,modelGen:0};
const stale = () => new DOMException('会话已改变','AbortError');
const sleepUI = ms => new Promise(r=>setTimeout(r,ms));
async function postTo(route,data,signal) {
  if (smart.offline) requireReader();
  const res=await window.sidecar.fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json'},
    cache:'no-store',body:JSON.stringify(data),signal});
  if (!res.ok) throw Error('未能连接复盘服务。');
  if (!smart.offline) return res.json();
  const payload=await res.json();
  requireReader();
  return payload;
}
async function assist(action,params={},signal) {
  const conversationId=state.boundConvId, fingerprint=state.recap?.fingerprint, session=smart.identity;
  if (!conversationId || !fingerprint || readBoundConversationId()!==conversationId) throw stale();
  const response=await postTo('assist',{conversationId,fingerprint,action,...params},signal);
  if (signal?.aborted || session!==smart.identity || conversationId!==readBoundConversationId() ||
      conversationId!==state.boundConvId || fingerprint!==state.recap?.fingerprint ||
      (response.conversationId && response.conversationId!==conversationId)) {
    if((action==='summary'||action==='search')&&response.jobId)void postTo('assist',{action:'cancel',conversationId,jobId:response.jobId}).catch(()=>{});
    throw stale();
  }
  if (response.desktop && !['current','cached','models'].includes(action)) smart.desktop=response.desktop;
  if (!response.ok) throw Error(response.error || response.message || '暂时无法完成。');
  return response;
}
function toast(message) {
  const n=$('toast');
  clearTimeout(smart.toast);
  n.textContent=message;
  n.hidden=!message;
  if (message) smart.toast=setTimeout(()=>n.hidden=true,4700);
}
function closeKeyword(restore=false) {
  $('anchor-menu').hidden=true;
  if (restore && smart.menuOwner?.isConnected) smart.menuOwner.focus({preventScroll:true});
  smart.menuOwner=null;smart.source=null;
}
function keywordPreview(quote,word,size) {
  const text=cleanExcerpt(quote,quote.length+1);
  if(text.length<=size || !word || !text.includes(word))return shortText(text,size);
  const chars=Array.from(text);
  const pos=Array.from(text.slice(0,text.indexOf(word))).length;
  const length=Array.from(word).length;
  const width=Math.max(size-2,length);
  const start=Math.max(0,Math.min(chars.length-width,pos-Math.floor((width-length)/2)));
  return (start?'…':'')+chars.slice(start,start+width).join('')+(start+width<chars.length?'…':'');
}
function showKeyword(button) {
  const linked=state.links[Number(button.dataset.keyword)];
  if (!linked || readBoundConversationId()!==state.boundConvId) return;
  setPanel('');
  toast('');
  const menu=$('anchor-menu');
  const quote=linked.anchor.exactQuote, label=linked.label;
  const keyword=typeof label==='string' && label.length<=80 && label.trim() && quote.includes(label)?label:'';
  // Copy per click. Multiple buttons can share an anchor, and a later
  // "original text" action must not inherit an earlier button's word.
  smart.source=keyword?{...linked,anchor:{...linked.anchor,keyword}}:linked;
  smart.menuOwner=button;
  smart.menuX=window.scrollX;
  smart.menuY=window.scrollY;
  const preview=size=>smallLabel(linked.anchor.turnIndex)+' · '+keywordPreview(quote,keyword,size);
  $('choice-text').textContent=preview(72);
  delete menu.dataset.compact;
  const width=document.documentElement.clientWidth;
  menu.style.maxWidth=Math.max(0,width-16)+'px';
  menu.hidden=false;
  const r=button.getBoundingClientRect();
  const above=r.top-15,below=innerHeight-r.bottom-15;
  let box=menu.getBoundingClientRect();
  if(box.height>Math.max(above,below)) {
    menu.dataset.compact='true';
    $('choice-text').textContent=preview(32);
    box=menu.getBoundingClientRect();
  }
  menu.style.left=Math.max(8,Math.min(width-box.width-8,r.left+r.width/2-box.width/2))+'px';
  menu.style.top=Math.max(8,Math.min(innerHeight-box.height-8,below>=box.height || below>above?r.bottom+7:r.top-box.height-7))+'px';
  menu.querySelector('button:not([hidden])').focus({preventScroll:true});
}
function setJumpBusy(busy) {
  smart.jumpBusy=busy;
  // Keep keyboard focus in the menu. A second jump may only start after
  // the previous navigation has finished. Read and copy remain available.
  const action=$('keyword-jump');
  action.setAttribute('aria-disabled',String(busy));
  action.querySelector('span').textContent=busy?'定位中…':'跳到主对话';
  $('drawer-host').disabled=busy || !state.activeQuoteAllowed;
  for(const el of document.querySelectorAll('[data-direct]'))el.disabled=busy;
}
async function jump(anchor,drawer=false) {
  if (!anchor || smart.jumpBusy) return;
  const ticket=++smart.jumpSeq;
  const sameTarget=()=>ticket===smart.jumpSeq && (!drawer || ($('drawer').open && smart.drawerSource===anchor));
  const announce=msg=>{if (drawer && $('drawer').open) $('copy-notice').textContent=msg;else toast(msg);};
  setJumpBusy(true);
  announce('正在定位第 '+anchor.turnIndex+' 轮…');
  try {
    const res=await assist('jump',{anchor});
    if (!sameTarget() || smart.source || (!drawer && $('drawer').open)) return;
    if (drawer && $('drawer').open) $('drawer').close();
    announce(res.level==='quote'?'主对话已高亮原句':res.level==='message'?'已定位到主对话中的这条消息。若原文折叠，请展开后再试。':res.level==='fragment'?'主对话已高亮原文片段':'已定位到第 '+anchor.turnIndex+' 轮，原句可能已折叠。');
  } catch(e) {
    if (!sameTarget() || smart.source || (!drawer && $('drawer').open) || e.name==='AbortError') return;
    // Opening the original is a separate user action. A failed main-chat
    // jump must never scroll the recap or cover it with the source drawer.
    announce(e.message);
  } finally { if (ticket===smart.jumpSeq) setJumpBusy(false); }
}
async function quickCopy(anchor) {
  const conversationId=state.boundConvId;
  if (!anchor || readBoundConversationId()!==conversationId) return;
  const key=++state.copySeq;
  const isCurrent=()=>key===state.copySeq && conversationId===state.boundConvId && conversationId===readBoundConversationId();
  try {
    const request={conversationId,turn:anchor.turnIndex,mode:'raw',text:anchor.exactQuote,anchor};
    // The loopback reader has no OS clipboard writer. Check the exact
    // occurrence first, then let the user's browser handle a local copy.
    let result=await postTo('copy',smart.offline?{...request,verifyOnly:true}:request);
    if (!isCurrent()) return;
    if (smart.offline && result.ok) {
      if (!result.verified || result.conversationId!==conversationId || result.turnIndex!==anchor.turnIndex || result.mode!=='raw') throw stale();
      result=await copyLightQuoteWithVerify(anchor.exactQuote,{isCurrent});
      if (!isCurrent()) return;
    }
    if(!result.ok) throw Error(result.error || '复制失败。');
    toast(result.verifiedByReadback?'已复制原句，剪贴板内容已核对。':'已复制原句。');
  } catch {
    if (isCurrent()) {
      await openOriginalDrawer({anchor});
      if ($('drawer').open) $('copy-notice').textContent='未能直接复制，请在原文中确认后重试。';
    }
  }
}
function activeTurn() {
  const cards=$('content').getElementsByClassName('turn');
  if(!cards.length)return;
  const target=smart.readingTarget && $('turn-'+smart.readingTarget);
  if(target){
    const box=target.getBoundingClientRect();
    if(box.bottom>0 && box.top<innerHeight)return target;
  }
  if (scrollY>1 && scrollY+innerHeight>=document.documentElement.scrollHeight-2) return cards[cards.length-1];
  const line=innerHeight*.22;
  let low=0,high=cards.length-1;
  while(low<high){
    const middle=(low+high)>>>1;
    if(cards[middle].getBoundingClientRect().bottom>line) high=middle;
    else low=middle+1;
  }
  return cards[low];
}
function shortcutTurn() {
  // A second keystroke can arrive before smooth scrolling reaches the new card.
  return (smart.readingTarget && $('turn-' + smart.readingTarget)) || activeTurn();
}
let readFrame=0;
function updateReading() {
  if(readFrame)return;
  readFrame=requestAnimationFrame(()=>{
    readFrame=0;
    const counter=$('turn-counter'), rail=$('rail');
    const total=state.recap?.turnSummaries.length||0;
    const current=state.phase==='ready' && state.view==='chat'&&!smart.results ? activeTurn() : null;
    const index=current?.dataset.index;
    const value=index&&total>1?(total<100?index+'/'+total:'第'+index):'';
    if(counter.textContent!==value)counter.textContent=value;
    const full=document.documentElement.scrollHeight-innerHeight;
    const fraction=full>0?Math.min(1,Math.max(0,scrollY/full)):0;
    rail.style.setProperty('--read-through',(fraction*100).toFixed(1)+'%');
    const button=counter.closest('button');
    const desc=index?'当前第 '+index+' 轮，共 '+total+' 轮。打开轮次导航':'轮次导航';
    if(button.title!==desc)button.title=desc;
  });
}
function retainPlace(draw=render) {
  const current=activeTurn();
  const top=current?.getBoundingClientRect().top;
  const folds=Array.from(document.querySelectorAll('.turn details[open]')).map(x=>[x.closest('article').id,x.classList.contains('unpaired')?'unpaired':'fold']);
  const name=current?.id;
  const indexTop=$('turn-rail').scrollTop;
  draw();
  for (const [id,kind] of folds) {const el=$(id)?.querySelector('details.'+kind); if(el) el.open=true;}
  const after=name&&$(name);
  if (after && window.scrollY>45 && top<innerHeight*.72) window.scrollBy({top:after.getBoundingClientRect().top-top,behavior:'instant'});
  $('turn-rail').scrollTop=indexTop;
}
function closePanel() {
  const owner=smart.panelOwner;
  setPanel('');
  if(owner?.isConnected)owner.focus({preventScroll:true});
}
function setPanel(kind,owner) {
  closeKeyword();
  if (smart.panel==='model' && kind!=='model') smart.aiSelection?.close();
  if (smart.panel==='export') smart.progressPanel?.close();
  if (smart.panel==='export' && kind!=='export') {
    clearDraftChoice();
    if (state.exportDraft) {
      state.exportDraft=false;
      setExportSource(false);
    }
  }
  if (kind) window.__twCloseEnhanced?.();
  if (smart.panel==='compat' && kind!=='compat') $('compat-fold').open=smart.compatWasOpen;
  if (kind==='compat' && smart.panel!=='compat') smart.compatWasOpen=$('compat-fold').open;
  smart.panel=kind;
  smart.panelOwner=kind?(owner||document.querySelector('[data-panel="'+kind+'"]')):null;
  const tray=$('tool-panel');
  tray.hidden=!kind;
  for (const el of document.querySelectorAll('[data-panel]')) el.setAttribute('aria-expanded',String(el.dataset.panel===kind));
  if (!kind) return;
  tray.dataset.open=kind;
  $('tool-title').textContent={model:'模型',search:'搜索',turns:'轮次导航',export:'导出与工具',compat:'本机自检'}[kind];
  const section=kind==='compat'?'export':kind;
  for (const el of document.querySelectorAll('[data-tools]')) el.hidden=el.dataset.tools!==section;
  tray.scrollTop=0;
  // With a keyboard the next Tab should reach the opened controls. Leave
  // focus alone when a connection warning opens the model panel by itself.
  if(owner && kind!=='search') $('tray-close').focus({preventScroll:true});
  if (kind==='compat') {
    $('compat-fold').open=true;
    $('compat-check').textContent='重新检查';
    void runCompatCheck();
  }
  if (kind==='export') {
    $('compat-check').textContent='运行自检';
    $('export-status').textContent='';
    syncExportControls();
  }
  if (kind==='search') {
    if (state.view!=='chat' || smart.offline) smart.mode='literal';
    syncSearchMode();
    $('search-input').focus({preventScroll:true});
    $('search-input').select();
  }
  if (kind==='model') { renderTools();void modelList(false); }
  if (kind==='turns') {
    $('turn-find').value='';
    filterTurnRail();
    const n=activeTurn()?.dataset.index;
    for (const el of document.querySelectorAll('.turn-pill')) el.classList.toggle('active-jump',el.dataset.jumpTurn===n);
    $('turn-rail').querySelector('.active-jump')?.scrollIntoView({block:'nearest'});
  }
}
function syncSearchMode() {
  const ai=smart.mode==='smart';
  $('smart-options').hidden=!ai;
  $('literal-hint').hidden=ai;
  syncLiteralOptions();
  $('search-input').setAttribute('aria-describedby',ai?'search-guide search-usage':'literal-hint');
  for (const b of document.querySelectorAll('[data-match]')) b.setAttribute('aria-pressed',String(b.dataset.match===smart.mode));
  $('search-input').placeholder=ai?'例如，后来快了多少？':state.view==='chat'?'搜索摘要与原文':'搜索决定、模块或原因';
}
function leaveSearch() {
  if (smart.job?.action==='search') cancelJob(false);
  if (smart.noticeFor==='search') {
    smart.notice='';smart.issues=[];smart.noticeFor='';toast('');
  }
  smart.results=null;smart.pausedSearch=null;smart.searchBack=null;
}
// Keep just one completed ranking in this pane. Never resubmit the query or
// persist quotes. A result preview or a cancelled search must not be revived.
function rememberSearch() {
  if(!smart.results?.complete || smart.job || smart.stopping || !state.recap)return null;
  return {results:smart.results,scroll:window.scrollY,notice:smart.notice,issues:smart.issues,
    conversationId:state.boundConvId,fingerprint:state.recap.fingerprint,model:smart.model,sequence:smart.sequence};
}
function canReturnToSearch() {
  const saved=smart.searchBack;
  return saved && !smart.job && !smart.stopping && saved.sequence===smart.sequence &&
    saved.conversationId===state.boundConvId && saved.conversationId===readBoundConversationId() &&
    saved.fingerprint===state.recap?.fingerprint && saved.model===smart.model &&
    (saved.results.local || (saved.model==='follow'?matchesLive(saved.results.model):saved.results.model?.id===saved.model));
}
function returnToSearch() {
  if(!canReturnToSearch()){smart.searchBack=null;render();return;}
  const saved=smart.searchBack;
  smart.searchBack=null;smart.results=saved.results;
  smart.readingTarget=0;smart.noticeFor='search';smart.notice=saved.notice;smart.issues=saved.issues;
  state.sinceBookmark=false;
  $('search-input').value=saved.results.query;
  render();
  window.scrollTo({top:saved.scroll,behavior:'instant'});
}
function switchSearch(mode) {
  if (smart.offline) mode='literal';
  const q=$('search-input').value.trim();
  // Choosing a search mode before typing must keep the selected card, even
  // at the bottom of a tall window where the next turn is visible too.
  if (state.query || q || state.view!=='chat') smart.readingTarget=0;
  leaveSearch();
  smart.mode=mode;
  if (mode==='smart') {
    state.searchSpeaker='all';
    state.matchCase=false;
  }
  syncSearchMode();
  state.query=q;
  if (mode==='smart') state.view='chat';
  searchOriginals(true);
  render();
  $('search-input').focus({preventScroll:true});
}
function uiModel(id) {
  return smart.list.find(m=>m.id===id)?.label || (smart.savedModel?.id===id && smart.savedModel?.label) || id || '';
}
function catalogMatches(value) {
  if(!value)return [];
  const byId=smart.list.find(m=>m.id===value);
  return byId?[byId]:smart.list.filter(m=>modelKey(m.label)===modelKey(value));
}
function matchesLive(model) {
  if (!model || !smart.live || smart.ambiguous)return false;
  const matches=catalogMatches(smart.live);
  if(matches.length)return matches.length===1 && matches[0].id===model.id;
  // Following a live selection does not require opening the model catalog.
  return smart.live===model.id || modelKey(smart.live)===modelKey(model.label);
}
// The shortcut names its target before a request. It can only switch to
// the exact announced model in the user's catalog, never the next available one.
function quickTarget() {
  if(smart.model==='follow' && !smart.liveChecked)return null;
  const input=smart.model==='follow'?smart.live:uiModel(smart.model);
  const selected=catalogMatches(smart.model==='follow'?input:smart.model);
  if(selected.length>1)return null;
  const label=selected[0]?.label||input;
  const match=label.match(/^(.{2,75}?)(?:\s*[(（]\s*|\s+)(XHigh|High|Medium|Low|极高|高|中等?|低)\s*[）)]?$/iu);
  if(match && /^(?:Low|低)$/iu.test(match[2]))return null;
  // A disconnected pane still offers an explicit, named shortcut. It is
  // independent of the historical model and never claims to be following.
  const target=match?match[1].trim()+' (Low)':!input?'Gemini Neon (Low)':'';
  if(!target)return null;
  const matches=smart.list.filter(m=>modelKey(m.label)===modelKey(target));
  if(smart.list.length && matches.length!==1)return null;
  const name=target.replace(/ \(Low\)$/i,' 低');
  return {name,label:target,model:matches[0],slow:/^(?:XHigh|极高)$/iu.test(match?.[2]||'')};
}
function cancelPendingQuick() {
  if(!smart.fastLoading)return;
  ++smart.quickSeq;
  smart.fastLoading=false;
  renderTools();
}
// Bind submission to the range actually displayed, including while the
// catalog is loading. A cleared or changed read position must not widen it.
function selectedSummaryBase() {
  return state.sinceBookmark ? getBookmark() : 0;
}
function incrementalScope(bm) {
  const scope=state.recap?.summaryScope;
  const eligible=scope?.eligible.filter(n=>n>bm) || [];
  const batches=eligible.length ? scope.batchStarts?.filter(n=>n>bm).length ?? null : 0;
  return {eligible,batches};
}
async function runQuick() {
  if(smart.stopping)return;
  if(smart.fastLoading){cancelPendingQuick();toast('已取消，未提交复盘。');return;}
  const target=quickTarget();
  if(!target || smart.job || smart.fastLoading || !state.recap)return;
  const sinceTurn=Number($('quick-summary').getAttribute('data-base'));
  if (sinceTurn && state.pendingNewTurns) return toast('对话已变化，请先点「增量刷新」核对范围。');
  if (sinceTurn!==selectedSummaryBase() || (state.sinceBookmark && !sinceTurn)) return;
  const seq=++smart.quickSeq, cid=state.boundConvId, snapshot=state.recap.fingerprint;
  smart.fastLoading=true;
  renderTools();
  const active=()=>seq===smart.quickSeq && !smart.job && !document.hidden && cid===readBoundConversationId() &&
    cid===state.boundConvId && snapshot===state.recap?.fingerprint && sinceTurn===selectedSummaryBase();
  try {
    if(!target.model) await modelList(false);
    if(!active())return;
    const match=smart.list.filter(m=>modelKey(m.label)===modelKey(target.label));
    if(match.length!==1 || quickTarget()?.label!==target.label){
      toast('快速档不可用或当前选择已变化，请在「模型」中确认。');
      return;
    }
    smart.fastLoading=false;
    chooseModel(match[0].id,false);
    await startJob('summary',0,sinceTurn);
  } finally {
    if(seq===smart.quickSeq){smart.fastLoading=false;renderTools();}
  }
}
function progressMarkup(job) {
  const elapsed=Math.max(0,Math.floor((Date.now()-job.start)/1000));
  const stage={catalog:'确认模型',start:'连接模型',waiting:'等待模型回答',
    generating:job.action==='search'?'查找相关原话':'正在生成复盘',checking:'正在核对原文'}[job.stage]||'准备中';
  const total=job.action==='summary'?job.totalTurns:job.planned;
  const amount=job.action==='summary'?job.completed:job.done;
  const parts=[];
  if(total>0)parts.push((job.action==='summary'?'已处理 ':'已完成 ')+(amount||0)+'/'+total+(job.action==='summary'?' 轮':' 批'));
  if(job.previews.size)parts.push('可预览 '+job.previews.size+' 轮');
  if(job.action==='summary' && job.planned>1)parts.push(job.done+'/'+job.planned+' 批');
  if(job.stage==='waiting' && elapsed>=12)parts.push('模型还在思考，可先看下方已有内容');
  else if(job.stage==='catalog' && elapsed>=7)parts.push('正在读取账号可用的模型');
  const bar=total>0?'<progress class="ai-progress" max="'+total+'" value="'+(amount||0)+'" aria-label="复盘进度"></progress>':'';
  return '<div class="processing"><span class="spinner"></span><strong>'+stage+' · '+elapsed+
    ' 秒</strong><button class="text-link" data-stop="1">停止</button></div>'+bar+
    (parts.length?'<div class="ai-facts">'+parts.join(' · ')+'</div>':'');
}
function renderTools() {
  if (smart.panel==='export') syncExportControls();
  else smart.progressPanel?.sync();
  if (smart.offline) return syncSearchMode();
  const job=smart.job, busy=Boolean(job);
  const tier=smart.model==='follow';
  const name=tier?smart.live:uiModel(smart.model);
  const recent=uiModel(state.recap?.latestModel);
  const checking=tier && !smart.liveChecked;
  const connecting=checking && smart.desktop?.available && smart.desktop.connected===false;
  const unknown=tier && smart.liveChecked && !smart.live;
  const usage=state.recap?.usage;
  const bm=selectedSummaryBase();
  const scope=state.sinceBookmark ? (bm?incrementalScope(bm):{eligible:[],batches:0}) : state.recap?.summaryScope;
  const batches=state.sinceBookmark ? scope.batches : usage?.summary;
  const verified=busy?0:summaryCoverage(scope?.eligible);
  const coverage=verified?'已核对 '+verified+'/'+scope.eligible.length+' 轮':'';
  const multi=(n,range='全量')=>n>1?range+'预计 '+n+' 批':n===null?'长对话可能分多批':'';
  const plan=bm?(batches===1?'新增预计 1 批':batches===0?'新增暂无答复':multi(batches,'新增')):
    batches===1?'全量预计 1 批':multi(batches);
  const lookup=multi(usage?.search);
  const range=bm?'第 '+bm+' 轮之后有最终答复的':'当前会话的';
  const estimate=$('batch-estimate');
  estimate.hidden=busy || !(coverage || plan) || !!smart.aiSelection?.active;
  estimate.textContent=coverage || plan;
  estimate.title=(coverage?(bm?'新增':'全部')+'有最终答复的问答中，'+coverage+'。':'')+
    '预计批数按首次复盘估算。可复用同一模型的核对结果，缓存失效后会重新请求。';
  $('model-label').textContent=connecting?'正在连接主窗口 · 可指定模型':checking?'正在识别当前模型…':unknown && smart.ambiguous?'多个窗口 · 请手选模型':unknown?('请手选模型'+(recent?' · 最近回复（仅参考）'+recent:'')):
    (tier?'跟随当前对话':'指定')+(name?' · '+name:'');
  $('model-label').title=$('model-label').textContent+'。更换模型。点击 AI 操作会使用 Antigravity 账号额度。';
  const fast=quickTarget(), quick=$('quick-summary');
  $('quick-note').textContent=fast?.slow?'极高档可能需数分钟 · 快速档不改主聊天 · 使用账号额度':'使用账号额度';
  const picking=Boolean(smart.aiSelection?.active), afterPick=Boolean(smart.selectedResult);
  quick.disabled=smart.stopping || picking;
  if (!smart.fastLoading) quick.setAttribute('data-base',bm);
  $('select-fast').disabled=smart.stopping;
  $('quick-row').hidden=!smart.fastLoading && (busy || !state.recap || !fast || batches===0 || (!smart.liveChecked&&tier));
  $('select-fast').hidden=!fast?.model || busy || smart.fastLoading;
  if(smart.fastLoading) {
    quick.querySelector('span').textContent='正在确认快速档 · 取消';
    quick.title='取消等待，不提交本次复盘。';
  } else if(fast) {
    quick.querySelector('span').textContent=(bm?'快速复盘新增 · ':afterPick?'快速复盘全部 · ':'快速复盘 · ')+fast.name;
    quick.title='将复盘模型切到 '+fast.label+' 并复盘'+range+'问答。'+(plan?plan+'，每批':'')+'使用账号额度，主聊天保持不变。';
    $('select-fast').textContent='选用快速档 · '+fast.name;
    $('select-fast').title='仅选择此模型，点击复盘或提交搜索时才会使用额度。';
  }
  const help=$('connection-help');
  const retired=smart.desktop?.retiredVersion;
  help.hidden=!retired && (checking || (!smart.desktop && !smart.ambiguous) || !!smart.live);
  help.textContent=retired?'插件已更新，此窗口仍在运行 ThreadWarp '+retired+'。请保存草稿，完全退出并重新打开 Antigravity。':
    smart.ambiguous?'请只在一个窗口展开这段对话的复盘，再跟随模型或跳回主对话。也可以直接手选模型。':
    smart.desktop?.disabled?'增强模式已关闭。点侧栏顶部「增强模式」可立即重新开启，或直接手选模型。':
    smart.desktop?.available?'请保持对话在主栏打开。暂时无法识别时仍可手选。':'跟随模型和跳回主聊天需要「启动增强模式」。请仅在信任本机其他程序时开启。';
  $('live-model').textContent=smart.ambiguous?'无法确认是哪个窗口':smart.live || (!smart.liveChecked?'正在识别主窗口选择':recent?'最近回复 · '+recent+'（仅参考）':'未识别当前模型，请手选');
  $('run-ai').querySelector('span').textContent=smart.stopping?'正在停止':busy?'停止':bm?'复盘新增':afterPick?'复盘全部':smart.pairs.size?'更新复盘':'AI 复盘';
  $('rail-ai').querySelector('span').textContent=busy||smart.stopping?'停止':bm?'新增':afterPick?'全部':'复盘';
  $('rail-ai').setAttribute('aria-label',busy||smart.stopping?'停止当前任务':bm?'AI 复盘新增':afterPick?'AI 复盘全部':'AI 复盘');
  $('model-run').textContent=bm?'用此模型复盘新增':'用此模型复盘';
  $('rail-ai').classList.toggle('is-busy',busy);
  $('run-ai').classList.toggle('is-busy',busy);
  const searchUsage='提交后将搜索词和整段会话的可见问答、进度交给'+(name?' '+name+' ':'所选模型')+
    '，'+(lookup?lookup+'，每批':'')+'使用账号额度。';
  for(const b of document.querySelectorAll('[data-assist]')) {
    const global=b.dataset.assist==='summary' && !b.dataset.turn && !b.dataset.sinceTurn;
    if (global) b.dataset.base=String(bm);
    b.disabled=smart.stopping || picking || !state.recap || b.dataset.eligible==='0' || (busy && !['rail-ai','run-ai'].includes(b.id)) ||
      (!busy && (checking || (global && batches===0)));
    if(b.dataset.assist==='search')b.title=searchUsage;
    else if (global) b.title=busy?'停止当前任务':checking?'正在识别当前模型…':batches===0?'还没有可复盘的最终答复。':
      coverage ? (bm?'新增':'全部')+'可复盘问答，'+coverage+'。可复用同一模型的结果，缓存失效后重新请求会使用账号额度。' :
      '将'+range+'可见问答交给 '+(name||'所选模型')+'，'+(plan?plan+'，每批':'')+'使用账号额度。';
  }
  $('model-usage').textContent=coverage ?
    (bm?'第 '+bm+' 轮之后':'全部可复盘问答')+'，'+coverage+'。同一模型可复用已有结果，重新请求会使用账号额度。' :
    bm && batches===0?'新增轮次还没有可复盘的最终答复。':
    (bm?'仅复盘第 '+bm+' 轮之后的问答':'AI 复盘')+(plan?' · '+plan+'，每批':'和语义搜索')+
      '使用 Antigravity 账号额度。'+(plan?'也可只选一轮。':'');
  if (smart.panel==='model') smart.aiSelection?.sync(checking);
  $('search-usage').textContent=searchUsage;
  $('local-mode').hidden=!smart.pairs.size;
  $('local-mode').disabled=busy || smart.stopping;
  for (const radio of document.querySelectorAll('[name=mode]')) {
    radio.checked=(radio.value==='follow')===tier;
    radio.disabled=busy || smart.stopping || (radio.value==='manual' && !smart.list.length);
  }
  $('model-select').disabled=busy || smart.stopping || !smart.list.length;
  const notice=$('ai-notice');
  notice.hidden=!(job || smart.notice || smart.issues.length);
  let html='';
  notice.classList.toggle('working',busy);
  if (job) html=progressMarkup(job);
  else if (smart.notice) html='<span>'+esc(smart.notice)+'</span>';
  if (!job && smart.notice && smart.selectedResult) html+=smart.selectedResult.html;
  if (smart.issues.length) html+='<div class="problem">'+esc(smart.issues[0])+(smart.issues.length>1?' 另有 '+(smart.issues.length-1)+' 项。':'')+'</div>';
  if (!job && html) html+='<button class="dismiss" data-dismiss-ai="1" aria-label="收起提示">'+icon('ic-close')+'</button>';
  if (notice.innerHTML!==html) notice.innerHTML=html;
  syncSearchMode();
}
async function modelList(force) {
  if (!state.recap) return;
  const gen=++smart.modelGen,liveGen=smart.liveGen;
  $('models-status').textContent='正在读取 Antigravity 模型…';
  $('reload-models').disabled=true;
  const slow=setTimeout(()=>{
    if(gen===smart.modelGen)$('models-status').textContent='正在读取 Antigravity 模型… 目录响应较慢，仍可使用本地功能。';
  },6500);
  try {
    const response=await assist('models',{refresh:force});
    if (gen!==smart.modelGen) return;
    smart.list=response.list;
    if(liveGen===smart.liveGen && !smart.job && !smart.livePending && !document.hidden){
      if(response.desktop)smart.desktop=response.desktop;
      if(smart.model==='follow' && response.desktop && !response.live && !response.ambiguous && (!smart.liveChecked || smart.live)){
        setLiveModel('',false,false);
        void syncLive();
      } else setLiveModel(response.live,response.ambiguous);
    }
    const select=$('model-select');
    select.replaceChildren(...smart.list.map(m=>new Option(m.label,m.id)));
    reflectSelection();
    renderTools();
  } catch(e) {
    if (e.name!=='AbortError' && gen===smart.modelGen) $('models-status').textContent=e.message;
  } finally {
    clearTimeout(slow);
    if(gen===smart.modelGen)$('reload-models').disabled=false;
  }
}
function reflectSelection() {
  if(!smart.list.length)return;
  const following=smart.model==='follow',select=$('model-select');
  const exact=catalogMatches(smart.live);
  select.value=following?(exact.length===1?exact[0].id:''):smart.model;
  if(!select.value && !Array.from(select.options).some(n=>!n.value)) {
    const choose=new Option('请选择复盘模型','',true,true);
    choose.disabled=true;select.prepend(choose);select.value='';
  }
  const hint=!select.value?(following?(!smart.liveChecked?' · 正在识别当前模型…':' · 无法确认当前选择，请手选'):' · 原模型不可用，请重新选择'):'';
  $('models-status').textContent=smart.list.length+' 个可用模型'+hint;
}
function chooseModel(id,readCache=true) {
  if (smart.job || smart.stopping) return;
  if (!id) {
    renderTools();
    const selector=$('model-select');
    selector.focus();
    try { selector.showPicker(); } catch {}
    return;
  }
  cancelLiveRead();++smart.quickSeq;++smart.cacheGen;
  smart.fastLoading=false;smart.retryLiveCache=false;smart.reviewTurns.clear();
  smart.model=id;
  if(id==='follow'){
    // A standalone preview has no parent window. Preserve its confirmed
    // manual-only state while rechecking, never a previous live selection.
    const standalone=smart.liveChecked && !smart.live && !smart.ambiguous && smart.standalone===true;
    smart.live='';smart.liveChecked=standalone;smart.ambiguous=false;
    if(!standalone)smart.liveTime=0;
  }
  reflectSelection();
  if(id==='follow')syncLive();
  const chosen=smart.list.find(m=>m.id===id);
  try {
    if(chosen) {smart.savedModel={id,label:chosen.label};localStorage.setItem('recap:last-model-label',JSON.stringify(smart.savedModel));}
    localStorage.setItem('recap:model:v2',id);
  } catch {}
  smart.entriesModel=null;smart.pairs.clear();leaveSearch();smart.notice='';smart.selectedResult=null;smart.issues=[];smart.local=false;
  retainPlace();
  if(readCache && id!=='follow')void fetchCached();
}
async function fetchCached() {
  if (!state.recap || smart.local || smart.job) return;
  if (smart.model==='follow' && (!smart.live || smart.ambiguous))return;
  const model=smart.model, seq=smart.sequence, gen=++smart.cacheGen;
  try {
    const res=await assist('cached',{model});
    if (seq!==smart.sequence || gen!==smart.cacheGen || model!==smart.model || smart.local || smart.job) return;
    if (model==='follow' && res.model && !matchesLive(res.model)) {
      // The window can change while the cache lookup reads the selector.
      // Retry on the next confirmed selection, never in a tight loop.
      smart.retryLiveCache=true;
      return;
    }
    smart.retryLiveCache=false;
    if(!res.entries?.length) {
      if(smart.entriesModel?.id && res.model?.id!==smart.entriesModel.id){
        smart.pairs.clear();smart.entriesModel=null;smart.issues=[];smart.notice='';retainPlace();
      }
      return;
    }
    if (smart.entriesModel?.id && smart.entriesModel.id!==res.model?.id) {smart.notice='';smart.issues=[];}
    const previous=smart.entriesModel?.id===res.model?.id?smart.pairs:new Map();
    smart.pairs=new Map(res.entries.map(e=>[e.turn,e]));
    for(const [turn,e] of previous)if(e.partial && !smart.pairs.has(turn)&&state.recap.turnSummaries[turn-1]?.turnFingerprint===e.turnFingerprint)smart.pairs.set(turn,e);
    smart.entriesModel=res.model;
    retainPlace();
  } catch {}
}
function afterRecap(previous) {
  if(!state.recap || smart.offline) return;
  if (previous && previous!==state.recap.fingerprint) {
    cancelJob(false);leaveSearch();smart.reviewTurns.clear();smart.issues=[];smart.notice='';smart.selectedResult=null;
    for (const [i,e] of smart.pairs) if(state.recap.turnSummaries[i-1]?.turnFingerprint!==e.turnFingerprint) smart.pairs.delete(i);
    render();
  }
  void fetchCached();
  if(previous!==state.recap.fingerprint) syncLive();
}
function setLiveModel(value,ambiguous=false,checked=true) {
  const old=smart.live, wasAmbiguous=smart.ambiguous;
  smart.liveChecked=checked;
  smart.ambiguous=ambiguous===true;
  smart.live=smart.ambiguous?'':value||'';
  if (smart.model!=='follow' || smart.job) return;
  if(!$('reload-models').disabled)reflectSelection();
  if(smart.live && smart.issues.length===1 &&
    /^(?:主窗口当前模型读取失败|主窗口未连接|主窗口无法唯一确认|无法跟随主聊天)/.test(smart.issues[0])){
    if($('toast').textContent===smart.issues[0])toast('');
    smart.issues=[];
  }
  // A temporary hide must not discard a search the user paid for, or
  // redisplay it under another model, conversation or transcript revision.
  if(checked && smart.pausedSearch){
    const paused=smart.pausedSearch;
    smart.pausedSearch=null;
    if(!smart.results && paused.fingerprint===state.recap?.fingerprint && matchesLive(paused.results.model)){
      smart.results=paused.results;
      retainPlace();
    }
  }
  // Results belong to the model that produced them. A new live selection
  // invalidates any old search or cached answer, even in the same chat.
  const source=smart.results?.model;
  const staleSummary=smart.entriesModel && !matchesLive(smart.entriesModel);
  const staleSearch=source && !matchesLive(source);
  const staleBack=smart.searchBack && (old!==smart.live || wasAmbiguous!==smart.ambiguous || !checked || !canReturnToSearch());
  const retry=smart.retryLiveCache;
  smart.retryLiveCache=false;
  if(old===smart.live && !staleSummary && !staleSearch && !staleBack) {
    if(retry && smart.live)void fetchCached();
    return;
  }
  ++smart.cacheGen;
  smart.reviewTurns.clear();
  if(staleSummary || staleSearch || staleBack) {
    if(staleBack)smart.searchBack=null;
    if(staleSummary){smart.pairs.clear();smart.entriesModel=null;}
    if(staleSearch){
      if(!checked)smart.pausedSearch={results:smart.results,fingerprint:state.recap?.fingerprint};
      smart.results=null;
    }
    smart.notice='';smart.issues=[];retainPlace();
  }
  if(smart.live)void fetchCached();
}
function cancelLiveRead() {
  ++smart.liveGen;
  smart.liveReader?.abort();
  smart.liveReader=null;
  smart.livePending=false;
}
function pauseLive() {
  if(smart.model!=='follow' || smart.job)return;
  cancelLiveRead();
  ++smart.cacheGen;
  smart.liveTime=0;
  smart.desktop=null;
  setLiveModel('',false,false);
  renderTools();
}
async function syncLive() {
  if (smart.offline) return;
  if (!state.recap || smart.model!=='follow' || smart.job || smart.livePending || document.hidden || smart.fastLoading) return;
  const gen=++smart.liveGen,reader=smart.liveReader=new AbortController();
  const current=()=>gen===smart.liveGen && smart.model==='follow' && !smart.job && !document.hidden &&
    state.boundConvId===readBoundConversationId();
  // The sidecar can become visible before the parent has a live selector.
  // Retry only local selection reads, never the model catalog or an AI job.
  // Bound the entire probe even if the host fetch ignores AbortSignal.
  const deadline=setTimeout(()=>reader.abort(),7600);
  const stopped=new Promise((_,reject)=>reader.signal.addEventListener('abort',()=>reject(stale()),{once:true}));
  const read=()=>Promise.race([assist('current',{},reader.signal),stopped]);
  // Measure from entry, including time already spent reading the host.
  const started=Date.now(),opening=!smart.liveChecked && !smart.liveTime;
  const probes=opening?[0,260,1220,2400]:!smart.liveChecked || smart.live?[0,260,1160]:[0];
  smart.livePending=true;
  try {
    for(const [index,at] of probes.entries()){
      const delay=at-(Date.now()-started);
      if(delay>0)await Promise.race([sleepUI(delay),stopped]);
      if(!current())return;
      let res;
      try { res=await read(); }
      catch(e){
        if(!current() || e.name==='AbortError' || reader.signal.aborted || index+1===probes.length)throw e;
        setLiveModel('',false,false);
        renderTools();
        continue;
      }
      if(!current())return;
      // The desktop may be up before its pane listens. Both 1.7 s
      // socket timeouts can elapse in a single native read. Recheck
      // once without a new timer or extending the original deadline.
      if(opening && res.desktop?.available && res.desktop.connected===false &&
        !res.live && !res.ambiguous && Date.now()-started>=probes.at(-1)){
        smart.desktop=res.desktop;
        renderTools();
        res=await read();
        if(!current())return;
      }
      smart.standalone=!Object.hasOwn(res,'desktop') && !res.live && !res.ambiguous;
      if(res.desktop)smart.desktop=res.desktop;
      const missing=res.desktop && !res.live && !res.ambiguous;
      // A returning, completely offline window gets three evenly spaced
      // checks. Keep the early 260 ms retry for a live but empty selector.
      if(index===0 && opening && missing && !res.desktop.available && smart.probedIdentity===smart.identity)
        probes.splice(1,1);
      const retry=missing && index+1<probes.length && (!opening || Date.now()-started<probes.at(-1));
      if(!retry)smart.probedIdentity=smart.identity;
      setLiveModel(res.live,res.ambiguous,!retry);
      renderTools();
      if(!retry)return;
    }
  } catch(e) {
    if(!current() || (e.name==='AbortError' && !reader.signal.aborted))return;
    setLiveModel('');
    renderTools();
  } finally {
    clearTimeout(deadline);
    if(gen===smart.liveGen){
      smart.liveTime=Date.now();smart.livePending=false;smart.liveReader=null;
    }
  }
}
async function requestStop(job) {
  if(!job?.jobId)return false;
  try {
    const response=await postTo('assist',{action:'cancel',conversationId:job.conversationId,jobId:job.jobId});
    return response.ok && response.conversationId===job.conversationId && response.state!=='running';
  } catch {return false;}
}
function cancelJob(show=true) {
  smart.searchBack=null;
  cancelPendingQuick();
  if(smart.stopping && show)return;
  const j=smart.job, ticket=++smart.sequence;
  smart.job=null;
  smart.stopping=!!(j && show);
  if(!j)return;
  let timeout;
  const finish=ok=>{
    clearTimeout(timeout);
    if(!show || ticket!==smart.sequence || !smart.stopping)return;
    smart.stopping=false;
    if(j.conversationId!==readBoundConversationId())return;
    smart.notice=j.localOnly?'已停止本地相似搜索。':ok?'已停止，保留已核对的结果。':'暂时无法确认停止，请勿重复提交。';
    renderTools();toast(smart.notice);
  };
  if(show) {
    // Without a remote job ID the local fallback cannot acknowledge a
    // cancellation. The ticket above already discards its eventual reply.
    if(j.localOnly){smart.issues=[];return finish(true);}
    timeout=setTimeout(()=>finish(false),10000);
    smart.notice='正在停止…';smart.issues=[];
    if(j.previews?.size)retainPlace();else renderTools();
  }
  if(j.jobId)void requestStop(j).then(finish);
  else j.onStop=finish;
}
function clearFeatures() {
  cancelJob(false);
  smart.selectedResult=null;
  smart.viewScroll={};smart.noticeFor='';smart.readingTarget=0;smart.retryLiveCache=false;++smart.cacheGen;cancelLiveRead();
  ++smart.identity;++smart.modelGen;++smart.jumpSeq;++smart.quickSeq;setJumpBusy(false);
  smart.desktop=null;smart.standalone=false;smart.fastLoading=false;smart.livePending=false;smart.liveTime=0;smart.reviewTurns.clear();
  toast('');
  smart.pendingOnly=false;smart.live='';smart.liveChecked=false;smart.ambiguous=false;smart.results=null;smart.pausedSearch=null;smart.entriesModel=null;smart.pairs.clear();smart.list=[];
  smart.notice='';smart.issues=[];smart.mode=smart.offline?'literal':'smart';smart.drawerSource=null;smart.local=false;
  $('model-select').replaceChildren(new Option('读取可用模型',''));
  $('models-status').textContent='';
  $('reload-models').disabled=false;
  setPanel('');
  $('ai-notice').hidden=true;
}
async function startJob(action,focus=0,sinceTurn=0,selection=null) {
  if (smart.offline) return;
  if (selection && (action!=='summary' || focus || !selection.turns.length || !selection.current())) return;
  if(smart.stopping)return;
  if (smart.job) return cancelJob();
  if (!state.recap || state.boundConvId!==readBoundConversationId()) return;
  if (action==='summary' && !focus && state.sinceBookmark && !sinceTurn) return;
  if (sinceTurn && state.pendingNewTurns) return toast('对话已变化，请先点「增量刷新」核对范围。');
  if (sinceTurn && (getBookmark()!==sinceTurn || !state.recap.summaryScope?.eligible.some(n=>n>sinceTurn))) return;
  if(smart.model==='follow' && !smart.liveChecked)return toast('正在识别当前模型，请稍后再试。');
  const query=action==='search'?$('search-input').value.trim():'';
  if (action==='search' && !query) return $('search-input').focus();
  const ticket=++smart.sequence;
  const current=()=>ticket===smart.sequence && state.boundConvId===readBoundConversationId();
  ++smart.quickSeq;smart.fastLoading=false;
  const job=smart.job={action,start:Date.now(),conversationId:state.boundConvId,stage:'catalog',previews:new Map(),completed:0};
  smart.issues=[];smart.notice='';smart.noticeFor=action;smart.local=false;smart.selectedResult=null;
  if (!focus) smart.readingTarget=0;
  smart.results=null;smart.searchBack=null;smart.pausedSearch=null;
  state.view='chat';
  if (!focus) {
    smart.pendingOnly=false;state.query='';state.sinceBookmark=sinceTurn>0;
    if (sinceTurn || selection) state.chatFilter='all';
    if (action!=='search') $('search-input').value='';
    searchOriginals();
  }
  setPanel('');
  if (!focus) window.scrollTo(0,0);
  retainPlace();
  try {
    const reservationId=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    let reply=await assist(action,{model:smart.model,query,turn:selection?.turns || focus,...(sinceTurn>0?{sinceTurn}:{}),confirm:true,deferStart:true,reservationId});
    job.jobId=reply.jobId;
    if (!current()) {
      const stopped=await requestStop(job);
      job.onStop?.(stopped);
      return;
    }
    // The first reply only reserves a job. Send the start confirmation once
    // the pane knows how to cancel it and still shows the same conversation.
    if (selection && (!reply.awaitingStart || !selection.current() ||
        JSON.stringify(reply.selectedTurns)!==JSON.stringify(selection.turns)))
      throw Error('自选轮次有变化，未确认启动。请重新核对。');
    if(reply.awaitingStart) reply=await assist('status',{jobId:job.jobId,confirmStart:true});
    for (;;) {
      if (!current()) return;
      job.stage=reply.stage||job.stage;
      job.totalTurns=reply.totalTurns||0;
      job.received=reply.received||0;
      if (!reply.unchanged) {
        const oldCount=job.completed, oldPreviews=job.previews;
        job.revision=reply.revision;job.planned=reply.planned;job.done=reply.done;
        job.previews=new Map((reply.previews||[]).map(e=>[e.turn,e]));
        if (reply.model?.source==='live') setLiveModel(reply.model.label);
        let redraw=false;
        if(reply.model && smart.entriesModel && smart.entriesModel.id!==reply.model.id) {
          smart.pairs.clear();smart.reviewTurns.clear();smart.entriesModel=null;redraw=true;
        }
        if (action==='summary') {
          job.completed=(reply.entries?.length||0)+(reply.reviewTurns?.length||0);
          for (const turn of reply.reviewTurns||[]) {
            smart.reviewTurns.add(turn);
            smart.pairs.delete(turn);
          }
          for (const e of reply.entries||[]) {
            smart.pairs.set(e.turn,e);smart.reviewTurns.delete(e.turn);
          }
          if (job.completed) smart.entriesModel=reply.model;
          redraw ||= job.completed!==oldCount || job.previews.size!==oldPreviews.size || [...job.previews.keys()].some(n=>!oldPreviews.has(n)) || !!reply.reviewTurns?.length;
        }
        smart.issues=reply.issues || [];
        if (action==='search' && reply.model && (reply.hits?.length || reply.state==='done')) {
          smart.results={hits:reply.hits||[],query,local:false,model:reply.model,complete:reply.state==='done'};redraw=true;
        }
        if (reply.state!=='running') {job.finished=true;break;}
        if(redraw && !smart.source && !$('drawer').open && !window.getSelection()?.toString())retainPlace();
        else renderTools();
      } else renderTools();
      await sleepUI(job.stage==='generating' || job.stage==='checking'?270:job.stage==='catalog'||job.stage==='start'?180:650);
      if (!current()) return;
      reply=await assist('status',{jobId:job.jobId,revision:job.revision});
    }
    if (reply.state==='cancelled') { smart.notice='已停止，保留已核对的结果。';return; }
    const review=reply.reviewTurns?.length || 0;
    if (reply.state==='error' && !(action==='summary' && review))
      throw Error(reply.issues?.[0] || '未收到有效结果。');
    const outcome=action==='search'?reply.hits.length+' 条原文':
      summaryBreakdown(summaryCounts(reply.entries,review),job.totalTurns-job.completed);
    const reuse=action==='summary'?summaryReuse(reply):reply.reused?' · 复用上次结果':'';
    const elapsed=Date.now()-job.start;
    const duration=elapsed<1000?'不到 1 秒':Math.round(elapsed/1000)+' 秒';
    smart.notice=[reply.model?.label,outcome+reuse,duration].filter(Boolean).join(' · ');
    if (selection) smart.selectedResult=smart.aiSelection.result(selection.turns,reply.entries);
    if (window.scrollY>160 || focus) toast(smart.notice);
  } catch(e) {
    const stopped=job.jobId && !job.finished?await requestStop(job):null;
    if(!current() || e.name==='AbortError'){job.onStop?.(stopped===true);return;}
    smart.issues=[(e.message||'暂时无法连接模型。')+(stopped===false?' 暂时无法确认停止，请勿重复提交。':'')];
    if (action==='search') {
      try {
        job.localOnly=!job.jobId;
        const local=await assist('local',{query});
        if (current()) {smart.results={hits:local.hits,query,local:true,complete:true};smart.notice='已改用本地相似搜索';}
      } catch {}
    }
    if (current()) {
      if(action==='summary' && smart.model==='follow' && /^(?:主窗口|无法跟随主聊天)/.test(smart.issues[0]) &&
        !smart.panel && !smart.source && !$('drawer').open && !document.hidden) setPanel('model');
      toast(smart.issues[0]);
    }
  } finally {
    if (ticket===smart.sequence) {
      smart.job=null;
      if(!smart.source)retainPlace();
      else renderTools();
      if (smart.model==='follow') syncLive();
    }
  }
}

function installFeatures() {
  if (!smart.offline) smart.aiSelection=bindAISelection();
  const skip=$('skip-tools');
  const english=/^en\b/i.test(navigator.language);
  skip.hidden=false;
  skip.onclick=()=>$('rail').querySelector('[data-view]').focus();
  if (english) {
    skip.lang='en';
    skip.textContent='Skip to tools';
  }
  if (smart.offline) {
    document.documentElement.dataset.reader='offline';
    if (smart.snapshot && typeof bindProgress==='function') smart.progressPanel=bindProgress();
    installReaderLifetime();
    smart.mode='literal';
    $('keyword-jump').hidden=true;
    $('drawer-host').hidden=true;
    const label=$('reader-label');
    label.hidden=false;
    if (typeof windowsExample==='boolean' && windowsExample) {
      const note=$('example-note');
      note.hidden=false;
      label.querySelector('span').textContent=english?'Sample':'公开样例';
      if (english) {
        note.lang='en';
        note.querySelector('summary').textContent='Read.cmd · Find my log';
        $('example-help').textContent='Run Read.cmd. Select a path below and press Ctrl+C to copy.';
        $('example-folder').textContent='1 · Paste this default location into the address bar.';
        $('example-file').textContent='2 · Open your conversation folder. Paste this in File name.';
        $('example-limit').textContent='Use your custom directory if set. You can also open transcript.jsonl, which may omit earlier turns. Up to 96 MiB.';
      }
      // Select only these static strings, even when browser clipboard access is unavailable.
      for (const button of note.querySelectorAll('#example-paths button')) {
        button.onclick=()=>window.getSelection()?.selectAllChildren(button.querySelector('code'));
      }
    }
    if (smart.snapshot) {
      label.querySelector('span').textContent='只读快照';
      label.setAttribute('aria-describedby','snapshot-note');
      $('snapshot-note').hidden=false;
      $('btn-refresh').hidden=true;
      if (smart.canRefresh) {
        $('refresh-file').hidden=false;
        $('refresh-file').title='只重读本次选择的文件，不会自动同步';
        $('snapshot-help').textContent=smart.progressPanel ?
          '进度默认只留本页。换文件请用 Read.cmd。' :
          '已读和收藏仅在此标签页有效。换文件请用 Read.cmd。';
      }
    }
    label.setAttribute('aria-label',label.textContent+' · 本机自检');
    if (english) {
      label.title=smart.canRefresh?'Read-only snapshot · Click for local diagnostics. Use 刷新文件 to reload the selected file.':
        smart.snapshot?'Read-only snapshot · Click for local diagnostics. Reopen Read.cmd to load changes.':
        'Offline reader · Click for local diagnostics. No AI calls.';
    }
    $('btn-export').title=smart.progressPanel?'导出 Markdown、保存或恢复阅读进度 · ?':'导出 Markdown 与离线自检 · ?';
    $('compat-summary').textContent='检查本机版本与日志读取状态。';
    document.querySelector('[data-panel="search"]').title='在本机搜索摘要和原文 · '+(isMacKeyboard()?'⌘F':'Ctrl+F');
    syncSearchMode();
  }
  try {
    const storedModel=localStorage.getItem('recap:model:v2')||'follow';
    smart.model=/^[a-zA-Z0-9_.:/-]{1,128}$/.test(storedModel)?storedModel:'follow';
    const storedTier=localStorage.getItem('recap:tier:v1');
    if(['brief','medium','detailed'].includes(storedTier))state.tier=storedTier;
    const saved=JSON.parse(localStorage.getItem('recap:last-model-label')||'null');
    if(typeof saved?.label==='string' && saved.label.length<=120 && typeof saved.id==='string')smart.savedModel=saved;
  } catch {}
  document.addEventListener('click',e=>{
    const b=e.target.closest('button');
    const d=b?.dataset || {};
    if (d.keyword!==undefined) { showKeyword(b);return; }
    if(d.choice) {
      if(d.choice==='jump' && smart.jumpBusy)return;
      const source=smart.source;closeKeyword(true);
      if(!source) return;
      if(d.choice==='read') void openOriginalDrawer(source);
      if(d.choice==='jump') void jump(source.anchor);
      if(d.choice==='copy') void quickCopy(source.anchor);
      return;
    }
    if (!e.target.closest('#anchor-menu')) closeKeyword();
    if (b?.id==='progress-open' || b?.id==='reader-marks') return smart.progressPanel?.open(b);
    if (b?.id==='summary-export') return smart.aiSelection?.openExport(b);
    if (b?.id==='summary-recheck') return smart.aiSelection?.recheck(b);
    if (d.action==='resume-export') return;
    if (d.panel) return setPanel(smart.panel===d.panel?'':d.panel,b);
    if (!e.target.closest('#tool-panel') || d.jumpTurn || d.end || d.action==='reset-filters') setPanel('');
    if (d.pending) {
      leaveSearch();
      smart.readingTarget=0;
      smart.pendingOnly=smart.pendingOnly?false:d.pending;
      if(smart.pendingOnly)smart.lastPos=window.scrollY;
      render();window.scrollTo(0,smart.pendingOnly?0:smart.lastPos||0);return;
    }
    if (d.action==='back-to-search')return returnToSearch();
    if (d.match) return switchSearch(d.match);
    if (d.openSmart) {switchSearch('smart');setPanel('search');return;}
    if (d.assist) return void startJob(d.assist,Number(d.turn)||0,Number(d.sinceTurn || d.base)||0);
    if (d.stop) return cancelJob();
    if (d.dismissAi) {smart.notice='';smart.issues=[];renderTools();return;}
    if (d.direct!==undefined) return void jump(state.links[Number(d.direct)]?.anchor);
    if (d.end) return jumpToTurnCard(d.end==='last'?state.recap?.turnSummaries.length:1);
    if (d.view || d.action==='reset-filters') leaveSearch();
    if (b) return;
    const box=e.target.closest('[data-bubble]');
    if (box && !window.getSelection()?.toString()) void openOriginalDrawer(state.links[Number(box.dataset.bubble)]);
  },true);
  $('drawer-host').onclick=()=>{ if (state.activeQuoteAllowed) void jump(smart.drawerSource,true); };
  $('tray-close').onclick=closePanel;
  $('quick-summary').onclick=()=>void runQuick();
  $('select-fast').onclick=()=>{const fast=quickTarget();if(fast?.model)chooseModel(fast.model.id);};
  $('reload-models').onclick=()=>void modelList(true);
  $('local-mode').onclick=()=>{
    cancelPendingQuick();
    smart.pairs.clear();smart.reviewTurns.clear();smart.entriesModel=null;smart.local=true;smart.issues=[];smart.notice='';smart.selectedResult=null;leaveSearch();
    setPanel('');retainPlace();
  };
  $('model-select').onchange=e=>chooseModel(e.target.value);
  for(const r of document.querySelectorAll('[name=mode]')) r.onchange=()=>chooseModel(r.value==='follow'?'follow':$('model-select').value);
  document.addEventListener('keydown',e=>{
    // Let the input method own its keys, including Enter and Escape.
    if (e.isComposing || e.keyCode===229 || !e.key) return;
    const k=e.key.toLowerCase();
    if(e.key==='Tab' && !$('anchor-menu').hidden && $('anchor-menu').contains(e.target)) {
      const actions=$('anchor-menu').querySelectorAll('button:not([hidden])');
      const first=actions[0],last=actions[actions.length-1];
      if(e.target===(e.shiftKey?first:last)) {
        e.preventDefault();
        closeKeyword(true);
      }
    } else if(e.key==='Escape') {
      if(!$('anchor-menu').hidden) closeKeyword(true);
      else if(smart.panel) {
        // A native search input can clear itself after losing focus on Esc.
        if (e.target===$('search-input')) e.preventDefault();
        closePanel();
      } else if (!e.defaultPrevented && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey &&
                 !$('drawer').open && !e.target?.matches('input:not(#file-alerts),textarea,select') && !e.target?.isContentEditable &&
                 state.query && state.view==='chat' && smart.mode==='literal' && !smart.pendingOnly && !smart.results &&
                 state.boundConvId===readBoundConversationId()) {
        e.preventDefault();
        clearLiteralQuery();
      }
    } else if ((e.metaKey||e.ctrlKey) && !e.altKey && !e.shiftKey && k==='f' && !$('drawer').open) {
      e.preventDefault(); setPanel('search');
    } else if (e.key==='F3' && !e.metaKey && !e.ctrlKey && !e.altKey &&
               state.query && state.view==='chat' && !smart.results && !smart.source && !$('drawer').open &&
               (!smart.panel || smart.panel==='search') && $('enhanced-card').hidden && $('update-card').hidden) {
      e.preventDefault();
      if (smart.panel) setPanel('');
      void stepMatch(e.shiftKey ? -1 : 1);
    } else if(e.key==='Enter' && e.target===$('search-input')) {
      e.preventDefault();
      if (smart.mode==='smart') { if (!smart.job && !e.repeat) void startJob('search'); }
      else {closePanel();if(state.query)revealSearchMatch();}
    } else if ($('drawer').open && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target?.matches('input,textarea,select,[contenteditable=true]')) {
      if (e.key === '[' && !$('drawer-prev')?.disabled) { e.preventDefault(); $('drawer-prev').click(); }
      else if (e.key === ']' && !$('drawer-next')?.disabled) { e.preventDefault(); $('drawer-next').click(); }
    } else if (!$('drawer').open && !smart.panel && !smart.source && (!$('enhanced-card') || $('enhanced-card').hidden) &&
               (!$('update-card') || $('update-card').hidden) && !e.metaKey && !e.ctrlKey && !e.altKey &&
               !e.target?.matches('input:not(#file-alerts),textarea,select') && !e.target?.isContentEditable) {
      if (k==='r' && getBookmark() && state.phase==='ready') {
        e.preventDefault();
        continueReading();
      } else if (k === '?') {
        e.preventDefault();
        // Esc should return to the caller unless scrolling left it offscreen.
        const owner=e.target?.closest?.('button,summary,[tabindex],#file-alerts') || $('btn-export');
        const box=owner.getBoundingClientRect();
        setPanel('export',box.bottom>0 && box.top<innerHeight?owner:$('turn-counter').closest('button'));
        const help=$('shortcuts-help');
        help.open=true;
        help.querySelector('summary').focus({preventScroll:true});
        help.scrollIntoView({block:'start',behavior:'instant'});
      } else if (state.phase === 'ready' && state.view === 'chat' && !smart.results) {
        if (k === 'j' || k === 'k') {
          const cards = Array.from($('content').getElementsByClassName('turn'));
          if (!cards.length) return;
          const cur = shortcutTurn() || cards[0];
          const idx = Math.max(0, cards.indexOf(cur));
          const next = cards[Math.max(0, Math.min(cards.length - 1, idx + (k === 'j' ? 1 : -1)))];
          if (next) {
            e.preventDefault();
            $('content').querySelector('.kbd-focus')?.classList.remove('kbd-focus');
            next.classList.add('kbd-focus');
            smart.readingTarget = Number(next.dataset.index) || 0;
            scrollToCard(next);
          }
        } else if (k === 'o' || k === 'b' || k === 'p') {
          if (e.repeat) return;
          const n = Number(shortcutTurn()?.dataset.index);
          if (!n) return;
          e.preventDefault();
          if (k === 'o') openTurnInDrawer(n, 'assistant');
          else if (k === 'b') setBookmark(getBookmark() === n ? 0 : n);
          else togglePin(n);
        } else if (k === '1' || k === '2' || k === '3') {
          const tiers = { '1': 'brief', '2': 'medium', '3': 'detailed' };
          state.tier = tiers[k];
          try { localStorage.setItem('recap:tier:v1', state.tier); } catch {}
          e.preventDefault();
          const restore=captureReaderTarget();
          retainPlace();
          restore?.();
        }
      }
    }
  });
  const manualRead=()=>{++smart.readRevision;smart.readingTarget=0;updateReading();};
  // Tab can focus a button on a different card without scrolling. Follow that
  // keyboard selection until the next manual scroll, just like a J/K jump.
  $('content').addEventListener('focusin',e=>{
    const card=e.target.closest('.turn');
    if (!card || card===e.target || !e.target.matches(':focus-visible')) return;
    const n=Number(card.dataset.index);
    if (smart.readingTarget===n) return;
    $('content').querySelector('.kbd-focus')?.classList.remove('kbd-focus');
    ++smart.readRevision;
    smart.readingTarget=n;
    updateReading();
  });
  for (const type of ['wheel','touchstart','pointerdown']) window.addEventListener(type,e=>{
    if(!e.target.closest?.('#rail,#tool-panel,#drawer,#anchor-menu'))manualRead();
  },{passive:true});
  window.addEventListener('keydown',e=>{
    if(['PageUp','PageDown','Home','End','ArrowUp','ArrowDown',' '].includes(e.key) && !$('drawer').open && !smart.panel)manualRead();
  });
  window.addEventListener('scroll',()=>{
    updateReading();
    // A queued event can describe the scroll that brought the word into view.
    if (smart.source && (!smart.menuOwner?.isConnected ||
        smart.menuX!==window.scrollX || smart.menuY!==window.scrollY)) closeKeyword();
  },{passive:true});
  window.addEventListener('resize',()=>{updateReading();closeKeyword();});
  window.addEventListener('pagehide',()=>{cancelJob(false);pauseLive();});
  if (smart.offline) return;
  const syncVisible=()=>{if(!document.hidden && state.boundConvId===readBoundConversationId())syncLive();};
  // Focus can stay in the main editor while its model changes. This only
  // reads the local selector while visible. It never refreshes the catalog.
  setInterval(()=>{
    // A desktop that was offline at the last startup check may have
    // appeared since. Use the next regular tick, without another timer.
    const offline=!smart.live && smart.desktop?.available===false;
    if(!smart.job && (offline || Date.now()-smart.liveTime>(smart.live?5500:2200)))syncVisible();
  },3000);
  window.addEventListener('focus',syncVisible);
  window.addEventListener('pageshow',syncVisible);
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){cancelPendingQuick();pauseLive();}
    else syncVisible();
  });
}
