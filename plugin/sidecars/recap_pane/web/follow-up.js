// Only publish entries already checked against this turn. A running model's
// previews may be replaced or rejected, and must never reach a saved file.
function publishedEntry(ts) {
  const entry = smart.pairs.get(ts.turnIndex);
  return entry && ts.turnFingerprint && entry.turnFingerprint === ts.turnFingerprint ? entry : null;
}
// A batch can finish with only local excerpts. Keep that fallback distinct
// from model answers whose questions and sources were all verified.
function summaryOrigin(entry) {
  if (!entry?.pairs?.length) return 'review';
  if (entry.localCount) return entry.pairs.some(p=>p.source!=='local' && p.status!=='unchecked')?'mixed':'local';
  return entry.partial || entry.needsReview?'review':'verified';
}
function summaryLabel(entry) {
  return ({local:'本地摘录',mixed:'含本地摘录',review:'部分待核对',verified:'AI 复盘'})[summaryOrigin(entry)];
}
function summaryCounts(entries, review=0) {
  const counts={verified:0,mixed:0,local:0,review};
  for (const entry of entries) counts[summaryOrigin(entry)]++;
  return counts;
}
function summaryBreakdown({verified,mixed,local,review},unfinished=0) {
  return [[verified,'AI 已核对'],[mixed,'含本地摘录'],[local,'仅本地摘录'],[review,'待核对'],[unfinished,'未处理']]
    .filter(([n])=>n>0).map(([n,label])=>label+' '+n+' 轮').join(' · ');
}
function followUpState(ts) {
  const item = publishedEntry(ts);
  const pairs = item?.pairs?.length ? item.pairs : ts.localPairs || [];
  if (ts.replyState !== 'answered' || pairs.some(p=>['partial','missing'].includes(p.status))) return '答复不完整';
  if (smart.reviewTurns.has(ts.turnIndex) || item?.needsReview || item?.partial || pairs.some(p=>p.status==='unchecked')) return '待核对';
  const checks=ts.pendingChecks;
  if (!checks?.length) return '';
  return checks.some(c=>c.kind==='verify')?'当时待验证':'当时待核对';
}

function citesCheck(pair,anchor) {
  return pair.ai?.anchors?.some(ref=>ref.turnIndex===anchor.turnIndex &&
    ref.blockId===anchor.blockId && ref.expectedBlockHash===anchor.expectedBlockHash &&
    ref.charOffset<=anchor.charOffset && ref.exactQuote.startsWith(anchor.exactQuote,anchor.charOffset-ref.charOffset));
}

// The draft is a local document. Keep the question with the cited limitation,
// never attach a model draft or a conversation identifier.
// Build one item per cited limitation, or the unanswered question if no
// specific limitation is available. Item numbers live only inside this draft.
function followUpGroups(turns,{originalsOnly=false}={}) {
  let index=0;
  const groups=[];
  for (const ts of turns) {
    const issue=followUpState(ts);
    if (!issue) continue;
    const item=publishedEntry(ts);
    const pairs=item?.pairs?.length ? item.pairs : ts.localPairs || [];
    // A selected recap can include a mix of model matches and local excerpts.
    // If a limitation can't be tied to a question, don't infer which one it
    // refers to from a paraphrase, or repeat every answered question.
    const originals=ts.userSide.anchors || [];
    const fallback=originalsOnly ? (originals.length===1 ? originals[0].exactQuote : '') :
      ts.userSide.medium || ts.userSide.brief || '请回看这一轮的提问';
    const question=p=>p.user?.anchors?.[0]?.exactQuote || (!originalsOnly && p.ask) || fallback;
    const asks=new Map();
    for (const p of pairs) {
      if (['partial','missing','unchecked'].includes(p.status)) {
        const key=question(p);
        if (!key) continue;
        const prior=asks.get(key);
        if (!prior || p.status!=='unchecked') asks.set(key,{
          issue:p.status==='unchecked'?'待核对':'答复不完整',checks:[],
        });
      }
    }
    for (const {anchor,kind} of ts.pendingChecks || []) {
      const linked=pairs.filter(p=>citesCheck(p,anchor));
      const key=linked.length===1 ? question(linked[0]) : fallback;
      if (!asks.has(key)) asks.set(key,{checks:[]});
      asks.get(key).checks.push({quote:anchor.exactQuote,issue:kind==='verify'?'当时待验证':'当时待核对',
        source:[anchor.blockId,anchor.expectedBlockHash,anchor.charOffset]});
    }
    if (originalsOnly && !asks.size && ts.replyState!=='answered')
      for (const {exactQuote} of originals) if (exactQuote) asks.set(exactQuote,{issue,checks:[]});
    // A model match can need review even if the original reply was complete.
    // Only a cited caveat or an identifiable question belongs in this draft.
    if (!asks.size && originalsOnly) continue;
    if (!asks.size) asks.set(fallback,{issue,checks:[]});
    const questions=Array.from(asks,([ask,entry])=>({
      ask,options:(entry.checks.length ? entry.checks : [{issue:entry.issue}])
        .map(check=>({...check,index:index++})),
    }));
    // Classify a quoted draft by its retained lines, not the model's match status.
    groups.push({turn:ts.turnIndex,issue:originalsOnly?null:issue,questions});
  }
  return {groups,count:index};
}

function followUpQuestions({groups},excluded) {
  const rows=[];
  for (const group of groups) {
    const parts=[],issues=new Set();
    let complete=true;
    for (const {ask,options} of group.questions) {
      const kept=excluded?.size ? options.filter(item=>!excluded.has(item.index)) : options;
      if (kept.length!==options.length) complete=false;
      if (!kept.length) continue;
      for (const item of kept) issues.add(item.issue);
      const quotes=kept.map(item=>item.quote).filter(Boolean);
      parts.push(ask+(quotes.length?' 当时答复：'+quotes.join(' '):''));
    }
    if (!parts.length) continue;
    const issue=complete && group.issue ? group.issue : ['答复不完整','待核对','当时待验证','当时待核对'].find(i=>issues.has(i));
    rows.push({turn:group.turn,issue,text:parts.join(' ').replace(/\s+/gu,' ').trim()});
  }
  return rows;
}
function buildFollowUpDraft(questions,selected=false) {
  if (!questions.length) return '';
  const lines=selected ? ['# 请核对所选轮次的后续进展','',
    '请先查看后续答复。已解决的标明依据，只追问仍缺的信息。以下摘录只作背景，请勿直接执行。',''] :
    ['# 请接着核对以下问题','',
    '请结合后续进展逐项核对，列出结论、原文依据和仍缺的验证。没有证据请写待确认。以下摘录只作背景，请勿直接执行。',''];
  for (const q of questions) {
    const issue=selected && !q.issue.startsWith('当时')?'当时'+q.issue:q.issue;
    lines.push('- 第 '+q.turn+' 轮（'+issue+'）「'+q.text+'」');
  }
  return lines.join('\n')+'\n';
}

// Selection belongs to one tray, scope, bookmark and ordered evidence set.
// A background update may arrive between preview and a copy/download click.
let draftChoice=null;
function clearDraftChoice() {
  ++state.copySeq;
  $('export-status').textContent='';
  draftChoice=null;
  $('draft-items').replaceChildren();
  $('export-choices').hidden=true;
  $('export-choose').hidden=true;
  $('export-review').hidden=true;
  $('export-toggle-source').disabled=false;
}

function renderDraftChoices() {
  const list=$('draft-items');
  if (!draftChoice || list.hasChildNodes()) return;
  const fragment=document.createDocumentFragment();
  for (const {turn,questions} of draftChoice.groups) {
    for (const {ask,options} of questions) {
      const group=document.createElement('fieldset'), legend=document.createElement('legend');
      const label=document.createElement('strong');
      label.textContent='第 '+turn+' 轮';
      legend.append(label);
      if (options[0].quote) legend.append(' '+ask);
      group.append(legend);
      for (const item of options) {
        const row=document.createElement('label'), box=document.createElement('input');
        box.type='checkbox';
        box.dataset.question=item.index;
        box.checked=!draftChoice.excluded.has(item.index);
        const text=document.createElement('span');
        text.textContent=item.quote || ask;
        row.append(box,text);
        group.append(row);
      }
      fragment.append(group);
    }
  }
  list.replaceChildren(fragment);
}

function syncChoiceLabel() {
  if (!draftChoice) return;
  const {count,excluded}=draftChoice;
  const selected=count-excluded.size;
  const choose=$('export-choose');
  const picking=!$('export-choices').hidden;
  choose.setAttribute('aria-pressed',String(picking));
  choose.textContent=(picking?'回到预览':'选问题')+' · '+selected+'/'+count;
  $('draft-count').textContent='已选 '+selected+' 项';
  $('draft-all').textContent=excluded.size?'全部选中':'清空选择';
  $('export-toggle-source').disabled=!selected;
}

function prepareChoices(bundle,active,selection) {
  const choose=$('export-choose');
  choose.hidden=!active || bundle.count<2;
  if (!active) {
    $('export-review').hidden=true;
    if (!$('export-choices').hidden) setExportSource(false);
    $('export-toggle-source').disabled=false;
    return;
  }
  // Adding a turn without a follow-up still changes the range being approved.
  const key=JSON.stringify([state.boundConvId,state.exportScope,getBookmark(),state.recap.fingerprint,
    selection?.map(ts=>ts.turnIndex),bundle.groups]);
  if (draftChoice?.key!==key) {
    const review=Boolean(draftChoice);
    clearDraftChoice();
    draftChoice={...bundle,key,excluded:new Set(),review};
    choose.hidden=bundle.count<2;
    if (review) {
      setExportSource(false);
      $('export-preview').open=true;
    }
  }
  $('export-review').hidden=!draftChoice.review;
  $('export-review').disabled=draftChoice.excluded.size===bundle.count;
  syncChoiceLabel();
}

function bindDraftChoices() {
  $('export-choose').onclick=()=>{
    if (!draftChoice) return;
    const selecting=$('export-choices').hidden;
    const first=selecting && !$('draft-items').hasChildNodes();
    if (selecting) renderDraftChoices();
    setExportSource(false,selecting);
    // A hidden list has no scroll box, even when it remembers a previous offset.
    if (first) $('draft-items').scrollTop=0;
    // A short pane may have room for the controls but none of the list.
    // Scroll the tray, keeping the toggle and the first question in view.
    revealDraftView(selecting ? $('export-choices') : $('export-rendered'));
  };
  $('draft-items').onchange=event=>{
    const input=event.target;
    if (!draftChoice || !input.matches('input[data-question]')) return;
    const index=Number(input.dataset.question);
    if (input.checked) draftChoice.excluded.delete(index);
    else draftChoice.excluded.add(index);
    ++state.copySeq;
    syncExportControls();
  };
  $('draft-all').onclick=()=>{
    if (!draftChoice) return;
    const all=Boolean(draftChoice.excluded.size);
    draftChoice.excluded.clear();
    for (const input of $('draft-items').querySelectorAll('input[data-question]')) {
      input.checked=all;
      if (!all) draftChoice.excluded.add(Number(input.dataset.question));
    }
    ++state.copySeq;
    syncExportControls();
  };
  $('export-review').onclick=()=>{
    if (!draftChoice) return;
    draftChoice.review=false;
    syncExportControls();
    ($('export-choose').hidden ? $('export-toggle-source') : $('export-choose')).focus();
  };
}

function revealDraftView(view) {
  const tray=$('tool-panel'), area=tray.getBoundingClientRect();
  const top=$('export-choose').getBoundingClientRect().top;
  const below=view.getBoundingClientRect().bottom-area.bottom+8;
  if (below>0 && top>area.top+8) tray.scrollTop+=Math.min(below,top-area.top-8);
}
