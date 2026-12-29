// A selection is a one-shot review of explicit turn numbers. Filling from
// pins or open issues copies the list once. It cannot grow in the background.
function bindAISelection() {
  const input=$('summary-range'), submit=$('summary-submit'), preview=$('summary-preview');
  const page=$('summary-page'), prev=$('summary-prev'), next=$('summary-next'), perPage=16;
  let active=false, pending=null;
  const stamp=()=>JSON.stringify([smart.identity,state.boundConvId,state.recap?.fingerprint,
    state.sinceBookmark,selectedSummaryBase(),state.pendingNewTurns]);
  function select(list) {
    const ranges=[];
    for (let i=0;i<list.length;i++) {
      const first=list[i];
      while (list[i+1]===list[i]+1) i++;
      ranges.push(first===list[i]?first:first+'-'+list[i]);
    }
    return ranges.join(', ');
  }
  function showPage(index) {
    if (!pending?.current()) return sync();
    const rows=pending.rows, offset=index*perPage;
    if (index<0 || index && offset>=rows.length) return;
    if (rows.length>perPage) page.selectedIndex=index;
    const focused=document.activeElement;
    prev.disabled=!index;
    next.disabled=offset+perPage>=rows.length;
    if ((focused===prev || focused===next) && focused.disabled && rows.length>perPage) page.focus({preventScroll:true});
    preview.innerHTML=rows.slice(offset,offset+perPage).map(({ts,skip})=>{
      const title=skip || cleanExcerpt(ts.userSide.medium || ts.userSide.brief || '含附件的提问',86);
      return '<li'+(skip?' class="skip"':'')+'><b>'+smallLabel(ts.turnIndex)+'</b><span>'+esc(title)+'</span></li>';
    }).join('');
    preview.hidden=!rows.length;
    preview.scrollTop=0;
  }
  function inspect(emptyHint='') {
    const all=state.recap?.turnSummaries || [], base=selectedSummaryBase(), text=input.value;
    const {turns,error}=text.length>128*1024 ? {error:'轮号太多，请缩小范围。'} :
      text.trim()?turnRange(all,text.trim()):{error:emptyHint || '输入轮号，或从收藏、待跟进中选取。'};
    const allowed=new Set(state.recap?.summaryScope?.eligible);
    const picked=[], rows=[];
    for (const ts of turns || []) {
      const n=ts.turnIndex;
      const skip=n<=base?'已读，不发送':!allowed.has(n)?'暂无完整问答，不发送':'';
      if (!skip) picked.push(n);
      rows.push({ts,skip});
    }
    const stale=state.pendingNewTurns || state.sinceBookmark && !base;
    const exact=picked.length && picked.length<=6?'将复盘第 '+picked.join('、')+' 轮':'可复盘 '+picked.length+' 轮';
    const summary=(base?'仅第 '+base+' 轮之后 · ':'')+exact+
      (rows.length>picked.length?' · 跳过 '+(rows.length-picked.length)+' 轮':'');
    const tooBig=JSON.stringify(picked).length>120*1024;
    $('summary-selected').textContent=stale?'对话已变化，请刷新后重新选择。':tooBig?'轮号太多，请缩小范围。':error || summary;
    input.setAttribute('aria-invalid',String(Boolean(text && error)));
    const scope=stamp();
    pending={text,base,rows,turns:stale||tooBig?[]:picked,current:()=>scope===stamp()};
    $('summary-pages').hidden=rows.length<=perPage;
    const options=[];
    if (rows.length>perPage) for (let i=0;i<rows.length;i+=perPage)
      options.push(new Option((i+1)+'–'+Math.min(i+perPage,rows.length)+' / '+rows.length));
    page.replaceChildren(...options);
    showPage(0);
  }
  // When the selection grows, keep the confirmation next to its input.
  // A short pane still needs the field and its focus ring above the fold.
  function showSelection() {
    const tray=$('tool-panel');
    if (!pending?.turns.length || tray.scrollHeight<=tray.clientHeight) return;
    const box=tray.getBoundingClientRect();
    const missing=submit.getBoundingClientRect().bottom-box.bottom+12;
    const room=input.getBoundingClientRect().top-box.top-14;
    if (missing>0 && room>0) tray.scrollTop+=Math.min(room,Math.ceil(missing));
  }
  function sync(checking=smart.model==='follow' && !smart.liveChecked) {
    $('summary-default').textContent=state.sinceBookmark?'仅新增':'全部问答';
    $('summary-custom').disabled=!!smart.job || smart.stopping || !state.recap;
    if (!active) return;
    if (!pending?.current()) {
      input.value='';
      inspect('已读位置或原文已变，请重新选择。');
    }
    const count=pending.turns.length;
    const verified=summaryCoverage(pending.turns);
    $('model-usage').textContent='只提交所选问答的可见文字，不附带文件。'+
      (verified?'已核对 '+verified+'/'+count+' 轮，结果可复用。重新请求会使用账号额度。':'可复用已核对结果，长文可能分批使用账号额度。');
    submit.textContent=count?'只复盘所选 '+count+' 轮':'只复盘所选';
    submit.disabled=!count || checking || smart.stopping || !!smart.job;
  }
  function toggle(on) {
    if (on===active) return;
    if (on) { cancelPendingQuick();toast(''); }
    active=on;
    $('summary-default').setAttribute('aria-pressed',String(!on));
    $('summary-custom').setAttribute('aria-pressed',String(on));
    $('summary-selection').hidden=submit.hidden=!on;
    $('model-run').hidden=$('model-privacy').hidden=on;
    input.value='';
    if (on) inspect();
    else {
      preview.replaceChildren();
      page.replaceChildren();
      $('summary-selected').textContent='';
      pending=null;
    }
    renderTools();
    if (on) input.focus();
  }
  function fill(test,hint) {
    if (!active || !state.recap) return;
    const list=state.recap.turnSummaries.filter(test).map(t=>t.turnIndex);
    input.value=select(list);
    inspect(hint);
    sync();
    input.focus();
    showSelection();
  }
  $('summary-default').onclick=()=>toggle(false);
  $('summary-custom').onclick=()=>toggle(true);
  $('summary-pins').onclick=()=>fill(t=>isPinned(t.turnIndex),'暂时没有收藏。');
  $('summary-follow').onclick=()=>fill(followUpState,'暂时没有待跟进的轮次。');
  input.oninput=()=>{if (active) {inspect();sync();showSelection();}};
  page.onchange=()=>showPage(page.selectedIndex);
  prev.onclick=()=>showPage(page.selectedIndex-1);
  next.onclick=()=>showPage(page.selectedIndex+1);
  $('ai-notice').onchange=event=>{
    if (event.target.id!=='summary-jump' || !event.target.value) return;
    const n=Number(event.target.value);
    event.target.value='';
    jumpToTurnCard(n);
  };
  submit.onclick=()=>{
    if (!active || smart.panel!=='model' || !pending?.turns.length || smart.job || smart.stopping) return;
    if (!pending.current() || pending.text!==input.value) {
      input.value='';
      inspect('范围已变化，请重新选择。');
      return renderTools();
    }
    void startJob('summary',0,pending.base,pending);
  };
  function result(turns,entries) {
    const range=select(turns);
    const retry=unverifiedSelection(turns,entries);
    const review=retry.length?'<button id="summary-recheck" type="button" title="预览所选范围内仍需核对的问答，确认后才会复盘">选出待复查的 '+retry.length+' 轮</button>':'';
    const jump=turns.length<=6 ?
      turns.map(n=>'<button type="button" data-jump-turn="'+n+'">'+smallLabel(n)+'</button>').join('') :
      '<select id="summary-jump" aria-label="回看所选轮次"><option value="">跳至所选轮次</option>'+
      turns.map(n=>'<option value="'+n+'">'+smallLabel(n)+'</option>').join('')+'</select>';
    const html='<div class="summary-jumps" role="group" aria-label="回看本次所选轮次">'+
      '<button id="summary-export" type="button" aria-label="预览所选 '+turns.length+' 轮的 Markdown">导出所选</button>'+review+jump+'</div>';
    return {range,retry,html,fingerprint:state.recap.fingerprint};
  }
  function currentResult() {
    const item=smart.selectedResult;
    if (item && item.fingerprint===state.recap?.fingerprint && !state.pendingNewTurns &&
        state.boundConvId===readBoundConversationId()) return item;
    toast('对话已变化，请刷新后再选择。');
  }
  function recheck(button) {
    const item=currentResult();
    if (!item?.retry.length || smart.job || smart.stopping) return;
    // Prefill only. A moved bookmark may further restrict the preview.
    setPanel('model',button);
    toggle(true);
    input.value=select(item.retry);
    inspect();
    sync();
    input.focus();
    showSelection();
  }
  function openExport(button) {
    const item=currentResult();
    if (!item) return;
    state.exportDraft=false;
    state.exportScope='custom';
    $('export-range').value=item.range;
    $('export-range').dataset.summary=item.fingerprint;
    setPanel('export',button);
    setExportSource(false);
    $('export-preview').open=true;
    renderExportPreview();
  }
  return {sync,result,recheck,openExport,close:()=>toggle(false),get active(){return active;}};
}
