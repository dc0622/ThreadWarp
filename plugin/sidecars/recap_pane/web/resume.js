// The read position is explicit. Scrolling, opening a quote or finishing a
// model job must never advance it. A change in another window cancels undo.
function resumeFacts(bm) {
  const {recap}=state;
  const delta=state.delta?.baselineTurn===bm ? state.delta : computeDeltaSinceTurn(recap,bm);
  const turns=delta.newTurns.map(n=>recap.turnSummaries[n-1]);
  const {eligible,batches}=incrementalScope(bm);
  const touched=new Set([...delta.addedItemIds,...delta.changedItemIds]);
  const updates=new Map();
  const current=recap.effectiveDecisionsView || {};
  const expired=new Set(current.expiredTurnScopedIds || []);
  const decisions=(recap.items || []).filter(item=>touched.has(item.id) &&
    item.status4D?.requirementStatus!=='discussion_only' && !expired.has(item.id));
  for (const item of decisions) {
    const turn=item.lastUpdatedAtTurn;
    if (!updates.has(turn)) updates.set(turn,[]);
    const status=item.status4D?.requirementStatus;
    const label=status==='active' ? (item.introducedAtTurn>bm?'新增要求':'更新要求') : STATUS_LABEL[status] || '决定变化';
    updates.get(turn).push({label,text:item.currentStatement});
  }
  const follow=turns.filter(followUpState).length;
  const verified=eligible.filter(n=>summaryOrigin(publishedEntry(recap.turnSummaries[n-1]))==='verified').length;
  return {turns,eligible,batches,decisions,updates,follow,verified};
}

function resumeOutline(facts) {
  return facts.turns.map(ts=>{
    const n=ts.turnIndex;
    const changes=facts.updates.get(n) || [];
    const checked=publishedEntry(ts);
    const issue=followUpState(ts);
    const label=issue==='答复不完整'?'未答完':issue;
    const answer=checked?.pairs?.filter(p=>p.status!=='unchecked').map(p=>p.answer).filter(Boolean).join(' ');
    const local=ts.replyState==='answered' ? ts.aiSide.medium || ts.aiSide.brief : '';
    const subject=shortText(ts.userSide.medium || ts.userSide.brief || '查看本轮内容',86);
    const primary='<span class="resume-subject">'+esc(subject)+'</span>';
    const same=text=>String(text).replace(/[，。；？！、\s]/gu,'');
    const notes=changes.filter(change=>change.label!=='新增要求' || !same(subject).includes(same(change.text)))
      .map(change=>'<small><b>'+esc(change.label)+'</b> '+esc(shortText(change.text,90))+'</small>').join('');
    const excerpt=answer||local;
    const reply=excerpt?'<small><b>'+(answer?summaryLabel(checked):'本地摘录')+'</b> '+esc(shortText(excerpt,160))+'</small>':'';
    return '<li><button type="button" data-jump-turn="'+n+'" title="跳至第 '+n+' 轮">'+
      '<span class="resume-index">'+String(n).padStart(2,'0')+'</span><span>'+
      (label?'<span class="resume-state'+(issue==='答复不完整'?' incomplete':'')+'">'+label+'</span>':'')+
      primary+reply+notes+'</span></button></li>';
  }).join('');
}

let resumeMarkup='';
function renderResume(bm) {
  const panel=$('resume-panel');
  const turns=state.recap?.turnSummaries || [];
  const total=turns.length;
  const counter=$('turn-counter');
  counter.toggleAttribute('data-unread',Boolean(bm && bm<total));
  if (state.phase!=='ready' || !bm || bm>total || smart.results) {
    panel.hidden=true;
    resumeMarkup='';
    if (panel.hasChildNodes()) panel.replaceChildren();
    return;
  }
  const facts=resumeFacts(bm);
  const count=facts.turns.length;
  const expanded=state.resumeExpanded && count>0;
  const undo=state.readUndo?.fingerprint===state.recap.fingerprint && state.readUndo.after===bm;
  const progress='<div class="resume-progress" role="progressbar" aria-label="已读 '+bm+' 轮，共 '+total+' 轮"'+
    ' aria-valuenow="'+bm+'" aria-valuemin="0" aria-valuemax="'+total+'">'+
    '<span style="width:'+(100*bm/total).toFixed(2)+'%"></span></div>';
  const action=(id,label)=>'<button type="button" data-action="'+id+'">'+label+'</button>';
  const position='<button type="button" class="resume-position" data-jump-turn="'+bm+'" title="返回已读标记">'+icon('ic-save')+
    '已读至第 '+bm+' 轮</button>';
  const unread='<strong>'+(count?count+' 轮未读':'已读到最新')+'</strong>';
  const next='<button type="button" class="resume-primary" data-action="continue-reading" aria-keyshortcuts="r" title="从已读位置继续 · 快捷键 r">'+
    (count?'继续第 '+(bm+1)+' 轮'+icon('ic-arrow'):'回到第 '+bm+' 轮')+'</button>';
  const filter='<button type="button" data-action="toggle-since" aria-pressed="'+state.sinceBookmark+'">'+
    (state.sinceBookmark?'显示全部':'只看新增')+'</button>';
  const follow=facts.follow?'<button type="button" data-action="resume-follow" aria-label="根据未读的 '+facts.follow+' 轮待跟进问题生成追问草稿" title="只为未读的 '+facts.follow+' 轮生成追问草稿，不会自动发送">'+
    facts.follow+' 轮待跟进'+icon('ic-arrow')+'</button>':'';
  const summary=count?'<div class="resume-changes"><button type="button" data-action="resume-outline" aria-controls="resume-outline" aria-expanded="'+expanded+'">'+
    '<span><b>'+(expanded?'收起':'查看')+'变化</b> · '+facts.decisions.length+' 项决定</span>'+icon('ic-arrow')+'</button>'+follow+'</div>':'';
  const ai=count&&!smart.offline?'<button type="button" data-assist="summary" data-since-turn="'+bm+'" data-eligible="'+facts.eligible.length+
    '" aria-describedby="resume-plan">'+icon('ic-spark')+'AI 复盘新增 '+count+' 轮</button>':'';
  const estimate=facts.batches===null?'批数按内容长度计算':'预计 '+facts.batches+' 批';
  const plan=!facts.eligible.length?['新增轮次还没有可复盘的最终答复。']:
    ['仅 '+facts.eligible.length+' 轮可复盘',estimate,'使用账号额度'];
  if (facts.verified) plan.push('AI 已核对 '+facts.verified+' 轮');
  const range='第 '+(bm+1)+' 至 '+total+' 轮，仅发送有最终答复的可见问答。按未使用缓存估计，实际调用可能更少。';
  const foot='<div class="resume-footer">'+(count?action('resume-export',icon('ic-export')+'增量简报'):'')+
    (undo?action('undo-read','撤销已读'):count?action('read-latest','标到最新'):'')+
    action('clear-bookmark','清除已读')+'</div>';
  const html='<div class="resume-start">'+position+next+'</div>'+
    '<div class="resume-head">'+progress+unread+(count?filter:'')+'</div>'+
    (ai?'<div class="resume-actions">'+ai+'<p id="resume-plan" title="'+range+'">'+
      plan.map(part=>'<span>'+esc(part)+'</span>').join(' ')+'</p></div>':'')+foot+summary+
    '<ol id="resume-outline" aria-label="新增轮次和决定变化"'+(expanded?'':' hidden')+'>'+(expanded?resumeOutline(facts):'')+'</ol>';
  panel.hidden=false;
  if (html===resumeMarkup) return;
  resumeMarkup=html;
  const scroll=$('resume-outline')?.scrollTop || 0;
  const old=panel.contains(document.activeElement)?document.activeElement.dataset:null;
  panel.innerHTML=html;
  if (expanded) $('resume-outline').scrollTop=scroll;
  const selector=old?.action?'[data-action="'+old.action+'"]':old?.jumpTurn?'[data-jump-turn="'+old.jumpTurn+'"]':
    old?.assist?'[data-assist]':'';
  if (selector) panel.querySelector(selector)?.focus({preventScroll:true});
}

function continueReading() {
  const bm=getBookmark();
  if (!bm || state.boundConvId!==readBoundConversationId()) return;
  const next=Math.min(bm+1,state.recap.turnSummaries.length);
  state.resumeExpanded=false;
  jumpToTurnCard(next);
}

function resumeAction(action) {
  const bm=getBookmark();
  if (!bm || !state.recap || state.boundConvId!==readBoundConversationId()) return;
  if (action==='continue-reading') return continueReading();
  if (action==='resume-outline') {
    state.resumeExpanded=!state.resumeExpanded;
    renderResume(bm);
    renderTools();
    return;
  }
  if (action==='resume-export' || action==='resume-follow') {
    state.exportScope='delta';
    state.exportDraft=action==='resume-follow';
    setPanel('export',document.querySelector('[data-action="'+action+'"]'));
    setExportSource(false);
    $('export-preview').open=true;
    renderExportPreview();
    return;
  }
  if (action==='read-latest') {
    if (state.pendingNewTurns) return toast('对话有变化，请先点「增量刷新」核对新增内容。');
    const last=state.recap.turnSummaries.length;
    if (bm<last) setBookmark(last,{undo:true});
    return;
  }
  if (action==='undo-read') {
    const prior=state.readUndo;
    if (prior && prior.fingerprint===state.recap.fingerprint && bm===prior.after) setBookmark(prior.before);
  }
}
