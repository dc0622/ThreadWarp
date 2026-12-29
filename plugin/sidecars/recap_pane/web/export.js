// Collect structured, visible fields only for an explicit offline page request.
// Never parse a user's Markdown-looking text as a heading or navigation target.
function buildMarkdownExport(scope = state.exportScope, followUps = null, page = null) {
  const {recap} = state;
  if (!recap) return '';
  const bm = getBookmark();
  const selection = exportSelection(scope, bm);
  if (selection.error) return '';
  const {turns, title} = selection;
  const shortId = state.boundConvId ? state.boundConvId.slice(0, 8) : 'session';
  const caption=title+(state.exportPrivate?'':' (#'+shortId+')');
  const lines = ['# ThreadWarp '+caption, '',
    '- 轮次：共 '+recap.analyzedThroughTurn+' 轮'+(bm > 0 ? ' · 已读基准 T'+bm : '')];
  if (recap.completeness !== 'full_history_complete') lines.push('- 仅基于当前可读日志，早期内容可能不完整。');
  if (recap.hasRunningTurn && !['custom','pinned'].includes(scope)) lines.push('- 末轮尚未答完。');
  const entries=turns.map(publishedEntry).filter(Boolean);
  const review=turns.filter(ts=>smart.reviewTurns.has(ts.turnIndex) && !publishedEntry(ts)).length;
  const counts=summaryCounts(entries,review);
  const usesModel=entries.some(entry=>summaryOrigin(entry)!=='local');
  const source=usesModel && smart.entriesModel?.label || '本地离线摘要';
  const engine=source+(entries.length || review?'（'+summaryBreakdown(counts)+'）':'');
  lines.push('- 复盘引擎：'+engine, '');
  page?.push({kind:'title',caption,meta:lines.slice(2,-1).map(line=>line.slice(2))});
  const section=text=>{
    lines.push('## '+text,'');
    page?.push({kind:'section',text});
  };
  const note=text=>{
    lines.push(text,'');
    page?.push({kind:'note',text});
  };

  if (['decisions','delta','handoff'].includes(scope)) {
    const view = recap.effectiveDecisionsView || {};
    const items = (recap.items || []).filter(it => scope !== 'delta' || it.lastUpdatedAtTurn > bm);
    let decisionCount = 0;
    const groups = [['当前生效',view.activeIds],['待确认',view.pendingConfirmationIds],['已暂缓',view.deferredIds]];
    if (scope==='decisions') groups.push(['仅限当轮，已过期',view.expiredTurnScopedIds]);
    if (scope!=='handoff') groups.push(['已替代或否决',view.supersededOrRejectedIds]);
    for (const [heading, ids] of groups) {
      const idSet = new Set(ids || []);
      const subset = items.filter(it => idSet.has(it.id));
      if (!subset.length) continue;
      decisionCount += subset.length;
      section(heading+'（'+subset.length+'）');
      for (const it of subset) {
        const same = text => String(text || '').trim().replace(/[。！？.!?]+$/u,'');
        const title = same(it.title)===same(it.currentStatement) ? '' : it.title;
        const execution = {not_started:'未见执行证据',executed:'已执行',partially_executed:'部分执行',rolled_back:'已回滚'};
        const verification = {verified:'已验证',unverified:'未验证',partially_verified:'部分验证',failed:'验证未通过'};
        const stateLabel = [execution[it.status4D?.executionStatus],verification[it.status4D?.verificationStatus]].filter(Boolean);
        if (scope==='delta') stateLabel.unshift(it.introducedAtTurn>bm?'新增':'更新');
        const suffix = stateLabel.length ? ' · '+stateLabel.join(' · ') : '';
        const label='['+it.module+']'+(title?' '+title:'');
        lines.push('- **'+label+'**（T'+it.lastUpdatedAtTurn+suffix+'）：'+it.currentStatement);
        page?.push({kind:'decision',turn:it.lastUpdatedAtTurn,label,suffix,text:it.currentStatement});
      }
      lines.push('');
    }
    if (!decisionCount && scope !== 'delta') note('当前没有生效、待确认或暂缓的决定。');
    if (scope === 'decisions') return lines.join('\n').trim() + '\n';
  }

  if (scope === 'handoff' || scope === 'delta') {
    const follow = followUpQuestions(followUps || followUpGroups(scope==='delta' ? turns : recap.turnSummaries));
    section('需要跟进（'+follow.length+'）');
    for (const {turn,issue,text} of follow) {
      lines.push('- T'+turn+' · '+issue+' · '+text);
      page?.push({kind:'follow',turn,label:issue,text});
    }
    if (follow.length) lines.push('');
    else note('当前没有标记为待跟进的轮次。');
    if (!turns.length) return lines.join('\n').trim() + '\n';
  }
  const heading = scope === 'delta' ? '第 '+bm+' 轮后新增问答' :
    scope === 'pinned' || scope === 'handoff' ? '收藏问答' : scope === 'custom' ? '自选问答' : '逐轮问答';
  section(heading+'（'+turns.length+' 轮）');
  const pair=(ask,answer)=>{
    lines.push('- **问**：'+ask,'- **答**：'+answer);
    page?.push({kind:'pair',ask,answer});
  };
  for (const ts of turns) {
    const entry = publishedEntry(ts);
    const pairs = entry?.pairs?.length ? entry.pairs : ts.localPairs;
    const text='第 '+String(ts.turnIndex).padStart(2,'0')+' 轮'+(isPinned(ts.turnIndex)?' ★':'');
    lines.push('### '+text);
    page?.push({kind:'turn',turn:ts.turnIndex,text});
    if (pairs?.length) {
      for (const row of pairs) {
        const tag = row.label ? '['+row.label+'] ' : '';
        pair(row.ask,tag+row.answer);
      }
    } else {
      pair(ts.userSide[state.tier] || ts.userSide.medium,ts.aiSide[state.tier] || ts.aiSide.medium);
    }
    lines.push('');
  }
  return lines.join('\n').trim() + '\n';
}

function exportSelection(scope, bm) {
  const all = state.recap?.turnSummaries || [];
  if (!all.length) return {error:'打开有内容的对话后即可导出。'};
  if (scope === 'decisions') return {title:'决定与待确认清单',turns:[]};
  if (scope === 'full') return {title:'对话复盘',turns:all};
  if (scope === 'delta') {
    if (!bm) return {error:'请先在对话中标记「已读至此」，再导出后续轮次。'};
    const turns = all.filter(t=>t.turnIndex > bm);
    return turns.length ? {title:'第 '+bm+' 轮后增量简报',turns} : {error:'已读位置之后没有新增轮次。'};
  }
  if (scope === 'pinned' || scope === 'handoff') {
    const turns = all.filter(t=>isPinned(t.turnIndex));
    if (scope === 'handoff') return {title:'交接简报',turns};
    return turns.length ? {title:'收藏复盘',turns} : {error:'点轮次右上角的星标后，即可只导出收藏。'};
  }
  if (scope !== 'custom') return {error:'请选择导出范围。'};
  const input=$('export-range');
  if (input.dataset.summary && (input.dataset.summary!==state.recap.fingerprint || state.pendingNewTurns))
    return {error:state.pendingNewTurns?'对话已变化，请刷新后重新核对自选轮次。':'对话已变化，请重新输入轮号或重新复盘。'};
  return {title:'自选复盘',...turnRange(all,input.value.trim())};
}

function resetExport() {
  clearDraftChoice();
  state.exportScope = 'full';
  state.exportDraft = false;
  $('export-draft').hidden = true;
  state.exportPrivate = false;
  $('export-private').checked = false;
  $('export-rendered').replaceChildren();
  $('export-range').value = '';
  delete $('export-range').dataset.summary;
  $('export-range-row').hidden = true;
  $('export-preview').open = false;
  $('export-text').textContent = '';
  setExportSource(false);
  $('export-size').textContent = '';
  $('export-status').textContent = '';
}

function syncExportControls(page=null) {
  smart.progressPanel?.sync();
  const focused=document.activeElement;
  const inTray=smart.panel==='export' && $('tool-panel').contains(focused);
  const scope = state.exportScope;
  for (const el of document.querySelectorAll('[data-export-scope]')) {
    el.setAttribute('aria-pressed', String(el.dataset.exportScope === scope));
  }
  $('export-range-row').hidden = scope !== 'custom';
  const selection = exportSelection(scope, getBookmark());
  const ready = state.phase === 'ready' && state.boundConvId && state.boundConvId === readBoundConversationId();
  const custom=scope==='custom';
  const hasFollow = custom || scope==='delta' || scope==='handoff';
  const bundle = ready && !selection.error && hasFollow ?
    followUpGroups(scope==='handoff' ? state.recap.turnSummaries : selection.turns,{originalsOnly:custom}) : {groups:[],count:0};
  const rounds=bundle.groups.length;
  const draft = state.exportDraft && hasFollow;
  const needsRefresh=Boolean(ready && state.pendingNewTurns && hasFollow && (!custom || draft));
  $('export-refresh').hidden=!needsRefresh;
  const emptyDraft=custom?'所选轮次没有待跟进的原句。':'当前范围已没有待跟进的问题。';
  const blocked = !ready ? '读取当前对话后即可导出。' : needsRefresh ? '对话有变化，刷新后再核对本次导出的内容。' :
    selection.error || (draft && !rounds ? emptyDraft : '');
  const active=draft && !blocked;
  prepareChoices(bundle,active,custom ? selection.turns : undefined);
  const md = blocked ? '' : active ? buildFollowUpDraft(followUpQuestions(bundle,draftChoice.excluded),custom) :
    buildMarkdownExport(scope,bundle,page);
  const error=blocked || (active && !md ? '请至少选一项再复制或下载。' :
    active && draftChoice.review ? '原文或范围已变化，请核对所选问题再确认。' : '');
  const toggle=$('export-draft');
  toggle.hidden=!draft && (!rounds || Boolean(error));
  toggle.setAttribute('aria-pressed',String(draft));
  const back=custom?'返回自选复盘':scope==='delta'?'返回增量简报':'返回交接简报';
  toggle.textContent=draft?back:'查看追问草稿 · '+rounds+' 轮';
  const offlinePage=$('export-page');
  offlinePage.hidden=draft || window.sidecar?.browserDownloads!==true || typeof readingReport!=='function';
  offlinePage.disabled=offlinePage.hidden || !md || Boolean(error);
  $('export-title').textContent=draft?'追问草稿':offlinePage.hidden?'预览 Markdown':'预览导出内容';
  $('export-private').parentElement.hidden=draft;
  $('export-copy').lastChild.textContent=draft?'复制追问草稿':'复制 Markdown';
  const purpose = {
    full:'逐轮问答 · '+(selection.turns?.length || 0)+' 轮',
    delta:'已读后的决定变化、待跟进和问答',
    decisions:'当前决定、待确认事项和已关闭的记录',
    handoff:'决定、待跟进的问题和收藏问答',
    pinned:'收藏问答 · '+(selection.turns?.length || 0)+' 轮',
    custom:'已选 '+(selection.turns?.length || 0)+' 轮，按原顺序去重',
  };
  const range=custom?'所选 '+(selection.turns?.length || 0)+' 轮':scope==='delta'?'仅已读后':'全对话';
  $('export-hint').textContent = error || (draft?range+' · '+rounds+' 轮待跟进 · 不会自动发送':
    purpose[scope]+' · 仅在本机生成');
  $('export-range').setAttribute('aria-invalid',String(Boolean(custom && $('export-range').value && selection.error)));
  const pre = $('export-text');
  if (pre.textContent !== md) {
    // Invalidate any pending permission result, even if the user immediately
    // toggles the same setting back and the text becomes identical again.
    ++state.copySeq;
    pre.textContent = md;
    pre.scrollTop = 0;
    $('export-status').textContent = '';
    let characters = 0;
    for (const _ of md) characters++;
    $('export-size').textContent = md ? characters.toLocaleString()+' 字符' : '';
    $('export-rendered').replaceChildren();
    if ($('export-preview').open) renderExportPreview();
  }
  $('export-preview').hidden = !md && !active;
  $('export-copy').disabled = $('export-download').disabled = !md || Boolean(error);
  // An edit or a bookmark change in a second window can remove the focused
  // checkbox or disable a download button. Stay inside this tray.
  if (inTray && (!focused.isConnected || focused.disabled || focused.closest('[hidden]'))) {
    const next=[$('export-refresh'),$('export-review'),$('export-draft'),
      $('export-scope').querySelector('[aria-pressed=true]')].find(b=>b && !b.hidden && !b.disabled);
    next?.focus();
  }
  return error ? '' : md;
}

// Only render the headings, lists and emphasis that ThreadWarp writes.
// Quotes remain inert text, including any HTML, image URLs or source code.
function renderExportPreview() {
  const target = $('export-rendered');
  if (target.hasChildNodes() || target.hidden || !$('export-preview').open) return;
  if (state.exportDraft && !$('export-text').textContent && draftChoice?.count) {
    const empty=document.createElement('p');
    empty.textContent='还没有选中问题。点「选问题」勾选本次要追问的事项。';
    target.append(empty);
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const line of $('export-text').textContent.split('\n')) {
    if (!line) continue;
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    const el = document.createElement(heading ? 'h'+(heading[1].length+2) : 'p');
    if (heading) el.textContent = heading[2];
    else {
      const bullet = line.startsWith('- ') ? line.slice(2) : line;
      const emphasis = /^\*\*(.+?)\*\*(.*)$/.exec(bullet);
      if (emphasis) {
        const label = document.createElement('strong');
        label.textContent = emphasis[1];
        el.append(label,emphasis[2]);
      } else el.textContent = bullet;
    }
    fragment.append(el);
  }
  target.replaceChildren(fragment);
  target.scrollTop = 0;
}

function setExportSource(source,choosing=false) {
  $('export-choices').hidden=!choosing;
  syncChoiceLabel();
  $('export-toggle-source').setAttribute('aria-pressed',String(source));
  $('export-toggle-source').textContent = source ? '看预览' : '看源码';
  $('export-text').hidden = !source;
  $('export-rendered').hidden = source || choosing;
  if (!source && !choosing) renderExportPreview();
}

function downloadExport(blob,name) {
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;
  link.download=name;
  // Keep the synthetic download click inside the tray's capture boundary.
  $('tool-panel').appendChild(link);
  try {link.click();}
  finally {link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  // A download link has no completion callback. Only the standalone reader
  // can point to the browser's download list. The desktop app handles its own UI.
  return '已请求下载 '+name+'。'+(window.sidecar?.browserDownloads===true ?
    '请在浏览器下载列表确认。' : '请确认文件已保存。');
}

function bindExport() {
  bindDraftChoices();
  $('export-refresh').onclick=()=>{
    if (state.pendingNewTurns && !$('btn-refresh').disabled) return refreshRecap({fromExport:true});
  };
  $('export-draft').onclick = () => {
    state.exportDraft = !state.exportDraft;
    setExportSource(false);
    $('export-preview').open = true;
    syncExportControls();
    renderExportPreview();
  };
  $('export-preview').ontoggle = renderExportPreview;
  $('export-private').onchange = event => {
    state.exportPrivate = event.target.checked;
    syncExportControls();
  };
  $('export-toggle-source').onclick = ()=>setExportSource($('export-text').hidden);

  $('export-range').oninput = () => {
    delete $('export-range').dataset.summary;
    syncExportControls();
  };
  $('export-copy').onclick = async () => {
    const md = syncExportControls();
    if (!md) return;
    const id = state.boundConvId, seq = ++state.copySeq;
    const isCurrent=()=>seq===state.copySeq && smart.panel==='export' && state.boundConvId===id &&
      id===readBoundConversationId() && $('export-text').textContent===md;
    const res = await copyLightQuoteWithVerify(md, { container: $('tool-panel'), isCurrent });
    if (!isCurrent()) return;
    $('export-status').textContent = res.ok ? '已复制 Markdown，可直接粘贴。' : '剪贴板写入受限，请使用「下载 .md 文件」。';
    if (res.ok) toast(state.exportDraft?'已复制草稿，未发送':'已复制 Markdown 复盘');
  };
  function save(page=null) {
    const md=syncExportControls(page);
    if (!md || (page && $('export-page').disabled)) return;
    ++state.copySeq;
    const shortId = state.boundConvId.slice(0,8).replace(/[^a-zA-Z0-9_-]/g,'');
    const name=state.exportDraft?'threadwarp-'+state.exportScope+'-follow-up.md':
      'threadwarp-'+(state.exportPrivate?'':shortId+'-')+state.exportScope+(page?'.html':'.md');
    const blob=page ? readingReport(page) : new Blob([md],{type:'text/markdown;charset=utf-8'});
    $('export-status').textContent=downloadExport(blob,name);
    $('export-status').scrollIntoView({block:'nearest',behavior:'instant'});
  }
  $('export-download').onclick=()=>save();
  $('export-page').onclick=()=>save([]);
}
