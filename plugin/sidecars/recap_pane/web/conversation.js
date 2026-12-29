// The classic-script bundle shares this file with app.js and features.js.
// Keep short amounts together without changing the underlying text or link offsets.
function inlineText(text) {
  if (state.query) return marked(text);
  return esc(text).replace(/(?<![\d.])(?:[+−-]?\d{1,6}(?:\.\d{1,3})?)[ \t]?(?:毫秒|微秒|纳秒|分钟|小时|秒钟?|天|倍|次|轮|项|个|[％%]|ms\b|[KGM]i?B\b)/gu,
    part=>'<span class="quantity">'+part+'</span>');
}
function inlineSources(text,links) {
  const ranges=[];
  for(const link of links || []) {
    const word=link.label;
    if(!word || !link.anchor) continue;
    let at=Number.isInteger(link.start)?link.start:text.indexOf(word);
    if(text.slice(at,at+word.length)!==word) continue;
    if(ranges.some(item=>item.start<at+word.length&&item.end>at))continue;
    if(at<0) continue;
    ranges.push({start:at,end:at+word.length,anchor:link.anchor,label:word});
  }
  let html='', last=0;
  for(const item of ranges.sort((a,b)=>a.start-b.start)) {
    html+=inlineText(text.slice(last,item.start));
    const key=registerRef(item.anchor,item.label);
    // Keep Chinese punctuation together with a short inline action.
    const suffix=text.slice(item.end).match(/^[，。！？、；：,.!?]{1,2}/)?.[0]||'';
    const glue=suffix && Array.from(item.label).length<=9;
    if(glue)html+='<span class="word-group">';
    html+='<button type="button" class="keyword" aria-haspopup="dialog" data-keyword="'+key+'" title="跳转、查看或复制原句">'+inlineText(item.label)+'</button>';
    if(glue)html+=esc(suffix)+'</span>';
    last=item.end+(glue?suffix.length:0);
  }
  return html+inlineText(text.slice(last));
}
function cleanExcerpt(text,max=124) {
  // This is an excerpt of the source. Signs, underscores, issue numbers and
  // flags are data. Strip only matched Markdown delimiters, never a leading '-'.
  const source=String(text || '').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1')
    .replace(/(\*{2}|\x60{1,3})([^\n]+?)\1/g,'$2')
    .replace(/^\s*#{1,6}\s+/,'').replace(/\s+/g,' ').trim();
  return shortText(source,max);
}
function smallLabel(index) {
  return '第 '+String(index).padStart(2,'0')+' 轮';
}
function pairedSide(p,who) {
  const isAI=who==='assistant', side=isAI?p.ai:p.user;
  const short=isAI?p.briefAnswer:p.briefAsk;
  if (state.tier==='brief' && short?.text) return {...side,text:short.text,links:short.links};
  return {...side,text:isAI?p.answer:p.ask};
}

function sideBlock(ts,side,data,aiInfo,match) {
  const isMe=side==='user';
  const label=isMe?'我':'AI';
  const who=isMe?'用户发言':'AI 回复';
  const anchors=data.anchors||[];
  const anchor=match || data.links?.find(l=>data.text.includes(l.label))?.anchor || anchors[0];
  const total=state.recap.turnSummaries.length;
  const tip='第 '+ts.turnIndex+' 轮（共 '+total+' 轮）· '+who+(anchor?
    ' · 日志第 '+anchor.sourceLine+' 行 · 从本段第 '+(anchor.charOffset+1)+' 字符起 · 点击定位原文':'');
  const key=anchor?registerRef(anchor,who):null;
  const link=anchor ? '<button type="button" data-ref="'+key+'" class="chip-btn read-source" title="'+esc(tip)+
    '" aria-label="查看第 '+ts.turnIndex+' 轮'+who+'原文">原文'+icon('ic-pop')+'</button>' : '';
  const repeated=match?.hitCount>1;
  const hitBadge=repeated?' ('+match.hitCount+(match.hitCountCapped?'+':'')+'处)':'';
  const matchHtml=match?(typeof match.contextBefore==='string' && typeof match.contextAfter==='string'
    ? esc(match.contextBefore)+'<mark>'+esc(match.exactQuote)+'</mark>'+esc(match.contextAfter)
    : marked(match.exactQuote)):'';
  const navigation=repeated?'<div class="hit-nav">'+
    '<button type="button" data-occurrence="-1" aria-label="此发言上一处">‹</button>'+
    '<span role="status">第 '+match.occurrence+' 处</span>'+
    '<button type="button" data-occurrence="1" aria-label="此发言下一处">›</button></div>':'';
  const matching=match?'<div class="hit-group" data-side="'+side+'" data-hit="'+ts.turnIndex+'-'+side+'">'+
    refChip(match,icon('ic-target')+'原文'+hitBadge+' · '+matchHtml,'chip-btn search-hit')+navigation+'</div>':'';
  const details=state.tier==='detailed' && aiInfo ? anchors.map(ref=>{
    const excerpt=cleanExcerpt(ref.exactQuote,190);
    if (!excerpt || excerpt===data.text) return '';
    return refChip(ref,esc(excerpt),'evidence-line');
  }).join(''):'';
  const kind=aiInfo?.status || ts.replyState;
  const status=isMe?'':(aiInfo?.label || BADGE_LABEL[ts.aiSide.displayBadge] || '回复');
  const badge=status?'<span class="state-tag '+esc(kind)+'">'+esc(status)+'</span>':'';
  const bubble='<div class="bubble" title="'+esc(tip)+'"'+(anchor?' data-bubble="'+key+'"':'')+'>'+
    (state.query && state.searchSpeaker!=='all' && state.searchSpeaker!==side ? esc(data.text) : inlineSources(data.text,data.links))+'</div>';
  return '<div class="talk '+(isMe?'mine':'ai')+'"><div class="face"><span class="who">'+label+'</span>'+badge+link+'</div>'+
    bubble+details+matching+'</div>';
}
function turnFooter(ts) {
  const evidence=ts.aiSide.evidenceSummary||[];
  const other=(ts.quotedReferences||[]).map(r=>'<div class="reference">引用原话　'+esc(cleanExcerpt(r.excerpt,95))+'</div>').join('')+
    (ts.attachments||[]).map(a=>'<div class="reference">附件　'+esc(a.name)+' · 未分析图片内容</div>').join('');
  const merge=(ts.subagentMerges || []).map(sm=>'<div class="ev-row">'+esc(sm.role)+' · '+esc(cleanExcerpt(sm.finalOutcome,115))+'</div>').join('');
  const steps=evidence.map(e=>'<div class="ev-row"><b>'+esc(e.toolName)+'</b> · '+
      (e.outcomeStatus==='succeeded'?'成功':e.outcomeStatus==='failed'?'失败':'未确认')+
      (e.exitCode!=null?' ('+esc(e.exitCode)+')':'')+(e.targetPaths?.length?'　'+esc(e.targetPaths.join(' · ')):'')+'</div>').join('');
  const fold=ts.toolNoiseCount||evidence.length||merge?'<details class="fold"><summary>过程与记录 · '+
    Math.max(ts.toolNoiseCount,evidence.length)+' 步</summary><div class="ev-list">'+(steps||'仅记录了状态变化。')+merge+'</div></details>':'';
  const assist=!smart.offline && ts.replyState==='answered'?'<button class="single-ai" type="button" data-assist="summary" data-turn="'+ts.turnIndex+'" title="仅将本轮问答交给所选模型，消耗账号额度">'+icon('ic-spark')+'复盘这轮</button>':'';
  return other+(fold || assist ? '<div class="turn-actions">'+fold+assist+'</div>' : '');
}
const entryFor=turn=>smart.job?.previews?.get(turn) || smart.pairs.get(turn);
const unreadLine='<div class="unread-line"><span>从这里续读</span></div>';
function turnBadges(num,bm) {
  return (num===bm?'<span class="rail-bookmark">已读至此</span>':'')+
    (isPinned(num)?'<span class="rail-star" aria-label="已收藏">★</span>':'');
}
function markLabel(kind,on) {
  return kind==='bookmark' ?
    {text:on?'已读至此':'标记已读',title:(on?'取消已读标记':'标记已读至此轮')+' · 快捷键 b'} :
    {text:on?'已收藏':'收藏',title:(on?'取消收藏':'收藏此轮')+' · 快捷键 p'};
}
function markButton(kind,num,on) {
  const {text,title}=markLabel(kind,on);
  const bookmark=kind==='bookmark', label=kind+'-label-'+num;
  return '<button type="button" class="'+kind+'-btn" data-'+kind+'="'+num+'" aria-pressed="'+on+'"'+
    ' aria-keyshortcuts="'+(bookmark?'b':'p')+'" aria-labelledby="'+label+' turn-label-'+num+'" title="'+title+'">'+
    icon(bookmark?'ic-save':'ic-pin')+'<span id="'+label+'">'+text+'</span></button>';
}
// Link to each original qualifier, even when the card's brief omits it.
function followEvidence(ts) {
  const issue=followUpState(ts);
  const tag=issue==='答复不完整' || issue==='待核对' ? '<span>'+issue+'</span>' : '';
  const quotes=(ts.pendingChecks || []).map(({kind,anchor})=>{
    const label=kind==='verify'?'当时待验证':'当时待核对';
    return refChip(anchor,'<b>'+label+'</b><span>'+esc(anchor.exactQuote)+'</span>'+icon('ic-pop'),'follow-quote');
  });
  const more=quotes.length>2 ? '<details><summary>另有 '+(quotes.length-2)+' 条原句</summary>'+
    quotes.slice(2).join('')+'</details>' : '';
  return '<div class="follow-evidence">'+tag+quotes.slice(0,2).join('')+more+'</div>';
}
function renderTurn(ts,bm) {
  const u=ts.userSide,a=ts.aiSide, num=ts.turnIndex;
  const matches=state.searchHits.get(num) || {};
  const enhanced=entryFor(num);
  const provisional=smart.job?.previews?.has(num);
  const review=smart.reviewTurns.has(num) || (enhanced?.needsReview??enhanced?.partial);
  const source=!enhanced?'':provisional?'AI 预览':summaryLabel(enhanced);
  const marker=bm===num?' at-bookmark':bm && bm+1===num?' first-unread':'';
  const mark='<div class="marker"><span class="num" id="turn-label-'+num+'">'+smallLabel(num)+'</span>'+
    (source?'<span class="source-tag">'+icon('ic-spark')+source+'</span>':'')+
    markButton('bookmark',num,bm===num)+markButton('pin',num,isPinned(num))+'</div>';
  const local=(obj)=>({text:obj[state.tier],links:obj.links?.[state.tier],anchors:obj.anchors});
  const pairs=enhanced?.pairs?.length?enhanced.pairs:ts.localPairs?.length?ts.localPairs:[null];
  const unpaired=pairs.filter(p=>p?.status==='unchecked');
  const group=unpaired.length>1 && unpaired.length<pairs.length && !state.query;
  const visible=group?pairs.filter(p=>p?.status!=='unchecked'):pairs;
  const matchIndex=(key,ref)=>{
    if (!ref) return -1;
    const idx=visible.findIndex(p=>p?.[key]?.anchors?.some(r=>r.blockId===ref.blockId &&
      r.charOffset<=ref.charOffset && r.charOffset+r.exactQuote.length>=ref.charOffset+ref.exactQuote.length));
    return Math.max(0,idx);
  };
  const ma=matchIndex('ai',matches.assistant),mu=matchIndex('user',matches.user);
  const evidence=state.chatFilter==='follow' && !smart.pendingOnly ? followEvidence(ts) : '';
  const body=visible.map((p,i)=>{
    const left=p?pairedSide(p,'assistant'):local(a);
    const right=p?pairedSide(p,'user'):local(u);
    return '<div class="pair">'+
      sideBlock(ts,'assistant',left,p,i===ma?matches.assistant:null)+
      sideBlock(ts,'user',right,p,i===mu?matches.user:null)+'</div>';
  }).join('');
  const missed=group?'<details class="unpaired"><summary>另有 '+unpaired.length+' 项待核对</summary>'+
    unpaired.map(p=>'<div class="evidence-note">'+inlineSources(p.ask,p.user?.links)+' '+
      refChip(p.user?.anchors?.[0],'查看提问','text-link')+'</div>').join('')+'</details>':'';
  const missing=review?'<p class="recheck">'+(enhanced?'部分要求还需核对。':'暂时无法逐问确认，保留本地摘录。')+
    refChip(a.anchors?.[0],'查看完整答复','text-link')+'</p>':'';
  const unread=marker===' first-unread' && !state.query && !smart.pendingOnly && state.chatFilter==='all' ? unreadLine:'';
  return unread+'<article class="turn'+marker+'" id="turn-'+num+'" data-index="'+num+'" aria-labelledby="turn-label-'+num+'">'+mark+evidence+body+missed+missing+turnFooter(ts)+'</article>';
}
function needsReply(t) {
  return t.replyState!=='answered' || entryFor(t.turnIndex)?.pairs.some(p=>p.status==='missing'||p.status==='partial');
}
// A gap in the summary or a rejected citation does not establish a missing
// answer. Count the pairs displayed on the card and avoid double counting.
function needsVerification(t) {
  if(needsReply(t))return false;
  const item=entryFor(t.turnIndex);
  const pairs=item?.pairs?.length?item.pairs:t.localPairs;
  return smart.reviewTurns.has(t.turnIndex) || (item?.needsReview??item?.partial) ||
    pairs?.some(p=>p.status==='unchecked');
}
// A unit and a change verb must belong to the same quantity. A release
// number, test tally or turn index is never a measurement by itself.
const amountChange=/(?:提速|提[升高]|增加|增长|减少|缩短|降低|回落|加快|节省|增|减|降|升|涨|延长|下降|上升|调整|变|改|→|->)(?:了|至|到|为)?\s*[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:%|％|个?百分点|毫秒|微秒|纳秒|秒|分钟|小时|天|倍|[万亿]?元|[美欧]元|[千公]米|公斤|千克|人|例|分(?!钟)|[kmgt]?i?b\b|ms\b|[μu]s\b|s\b|mmHg\b|px\b|kg\b|km\b|fps\b|qps\b)/i;
const forecast=/(?:预计|估计|估算|预期|理论上|有望|如果|假如|若(?!干)|建议|或许|目标|尚无数据|未(?:实际)?(?:实施|执行|落地)|仍需审批|计划|拟(?:将|议|通过|采用|把|从|提|降|减|增)|预估|假设|举例|示例|可能|将(?:会|从|由|降|提)|无法证实|不能确认|未能证实)/;
const deniedChange=/(?:没有|从未|并非|不曾|不可能|无法|不能|未能|没能|未曾|并未|未|不会|不是|尚未)[^，。；]{0,22}(?:提速|提[升高]|增|减|降|改|升|缩短|节省|变为)/;
const testStatistic=/(?:测试|回归|验收|校验|用例|检查|断言).{0,9}(?:通过|成功|覆盖|失败)|(?:通过率|用例数|通过数|断言数|版本号)/;
const scopeOnly=/^(?:但(?:是)?|不过|目前|仍然|这(?:一)?项)?[，,\s]*(?:(?:生产|正式|线上|实际|真实|本地|测试)(?:环境)?|上线后)?(?:尚未|仍未|暂未|还没(?:有)?|未经|未|没有|无法)(?:在(?:生产|正式|线上|实际|真实|本地)(?:环境)?)?(?:进行|完成|通过|经过)?(?:上线|生产|线上|现场|实际)?(?:验证|实测|测试|核实|确认|复测|复核)[。；.!！]?$/;
function headlineMetric(value) {
  return value.split(/[，。；;\n]/).some(part=>amountChange.test(part) && !testStatistic.test(part));
}
function headlineCandidate(p) {
  if(['missing','unchecked'].includes(p.status)||!p.ai?.anchors?.length||!p.answer)return null;
  const refs=p.ai.anchors;
  const parts=p.answer.match(/[^。；;\n]+[。；;]?/g)||[];
  const i=parts.findIndex(headlineMetric);
  const proof=i>=0 && refs.find(a=>headlineMetric(a.exactQuote));
  const measured=parts[i]||'';
  const blocked=p.status==='proposed'||p.status==='declined'||p.status==='partial';
  const supported=s=>!forecast.test(s) && !deniedChange.test(s);
  const fact=!blocked && !!proof && supported(measured) && supported(proof.exactQuote);
  const action=/已(?:经)?(?:恢复|修复|改为|修改|更新|移除|加入|解决|实现|新增|调整|删除|替换|启用|关闭|完成.{0,12}(?:修改|修复|调整|适配|迁移|优化))|修复了|改成了|(?:上限|下限|阈值|并发数|容量|配额).{0,6}\d+\s*(?:调|改|增|减|提升|提高)(?:整)?(?:为|至|到)\s*\d/;
  const changed=!blocked && supported(p.answer) && (p.status==='changed' && !testStatistic.test(p.answer) ||
    p.answer.split(/[，。；;]/).some(s=>action.test(s) && !testStatistic.test(s)));
  let text=p.answer, links=p.ai.links;
  if(fact) {
    // Local briefs can concatenate independent topics. Use a complete
    // measured sentence and keep its own restrictions and source offsets.
    const scope=s=>scopeOnly.test(s)||/^(?:仅限|仅在|只在|只适用|不代表|未上线|尚未上线)/.test(s);
    const before=scope(parts[i-1])?parts[i-1]:'';
    const after=scope(parts[i+1])?parts[i+1]:'';
    const start=text.indexOf(before||measured);
    text=(before+measured+after).replace(/[；;]$/,'。')
      .replace(/，(?:[\p{L} ]{1,16}(?:功能|模块|服务|方案|系统)(?:尚未|仍未|还没|未)|(?:日志显示|回归测试|测试用例|单元测试).{0,15}\d+\s*\/\s*\d+)[^，。；]*[。；]?$/u,'。');
    if(start>0)links=links?.map(l=>({...l,start:l.start-start})).filter(l=>l.start>=0 && l.start<text.length);
  } else if(changed) {
    text=text.replace(/，(?:测试|回归测试|单元测试|验收)?\s*(?:\d+\s*\/\s*\d+\s*)?(?:全部)?(?:通过|成功)[。！]?$/,'。');
  }
  return {p,text,links,fact,changed,proof};
}
function matchingScope(item,items) {
  if (!item.fact || /未|无法|仅限|只在|还没|不代表|不能/.test(item.text) ||
      items.filter(v=>v.fact).length!==1)return null;
  // Only a subjectless follow-up on verification can qualify another
  // answer. An independently named feature, even in this turn, cannot.
  const generic=/^(?:那|是否|有无|有没有|已经|已|还|在|做|进行|过|了|吗|没有|呢|嘛|上线|线上|生产|实际|真实|正式|环境|验证|实测|测试|确认|核实|复测|通过|[？?，,\s])+$/;
  // Generated questions sometimes supply or drop a subject. Use the same
  // user quote the keyword opens, retaining a subject explicitly named there.
  const originalQuestion=p=>p.user?.anchors?.[0]?.exactQuote || p.ask;
  return items.find(({p})=>p!==item.p && !['proposed','declined'].includes(p.status) &&
    scopeOnly.test(p.answer) && generic.test(originalQuestion(p)) &&
    p.ai.anchors.some(a=>a.blockId===item.proof.blockId &&
      Math.min(Math.abs(a.charOffset-item.proof.charOffset-item.proof.exactQuote.length),
        Math.abs(item.proof.charOffset-a.charOffset-a.exactQuote.length))<=4))?.p;
}
function renderHeadline(rows) {
  if (state.query || rows.length<2 || smart.pendingOnly) return '';
  const answered=rows.filter(t=>t.replyState==='answered');
  const newest=answered.at(-1);
  const pending=rows.filter(needsReply);
  const review=rows.filter(needsVerification);
  const toggle=(pending.length?'<button class="pending-link" data-pending="toggle" title="仅查看部分答复、漏答或没有最终答复的轮次">'+
    pending.length+' 轮答复不完整'+icon('ic-arrow')+'</button>':'')+
    (review.length?'<button class="pending-link" data-pending="review" title="部分问题无法逐一确认，请核对原文">'+
    review.length+' 轮待核对'+icon('ic-arrow')+'</button>':'');
  if(!newest)return toggle?'<div class="query-line">'+toggle+'</div>':'';
  // Keep the original order on screen. For a conversation with a measurable
  // result, show the latest such result first, always naming its actual turn.
  const options=[];
  for (const t of [...answered].reverse()) {
    const entry=entryFor(t.turnIndex);
    const pairs=entry?.pairs?.length?entry.pairs:t.localPairs;
    const side=t.aiSide;
    const tier=!pairs?.length && side.medium && headlineMetric(side.medium) &&
      (!headlineMetric(side.brief)||forecast.test(side.medium)&&!forecast.test(side.brief))?'medium':'brief';
    const candidates=pairs?.length ? pairs : [{
      answer:side[tier],ai:{anchors:side.anchors,links:side.links?.[tier]},status:'excerpt'}];
    const items=candidates.map(headlineCandidate).filter(Boolean);
    for(const item of items) {
      const {p,fact,changed,text,links}=item;
      if(!fact&&!changed&&t!==newest)continue;
      const limit=matchingScope(item,items);
      options.push({turn:t.turnIndex,rank:fact?5:changed?4:3,caption:fact?'效果变化':changed?'最近改动':
        p.status==='proposed'?'最近建议':entry?'最近结论':'最近答复',text,links,limit});
    }
    if(t===newest && !options.length && t.aiSide.brief)options.push({turn:t.turnIndex,rank:1,caption:'最近答复',text:t.aiSide.brief,links:t.aiSide.links?.brief});
    if(items.some(item=>item.fact))break;
  }
  const chosen=options.sort((a,b)=>b.rank-a.rank)[0];
  if(!chosen)return toggle?'<div class="query-line">'+toggle+'</div>':'';
  const latest=chosen.turn!==newest.turnIndex?'<button class="text-link" data-jump-turn="'+newest.turnIndex+'">最近答复 · '+smallLabel(newest.turnIndex)+icon('ic-arrow')+'</button>':'';
  // Keep the result and its source turn together. A separate latest answer
  // and its filters stay below the result in the same DOM and Tab order.
  return '<section class="headline"><div class="lead"><span>'+chosen.caption+
    '<button type="button" class="text-link" data-jump-turn="'+chosen.turn+'">'+smallLabel(chosen.turn)+icon('ic-arrow')+'</button></span>'+
    (latest?'':toggle)+'</div>'+
    '<h2>'+inlineSources(chosen.text,chosen.links)+'</h2>'+
    (chosen.limit?'<p class="evidence-note">'+inlineSources(chosen.limit.answer,chosen.limit.ai.links)+'</p>':'')+
    (latest?'<div class="headline-meta">'+latest+toggle+'</div>':'')+'</section>';
}
function resultCard(hit,index) {
  const a=hit.anchor;
  const key=registerRef(a,'匹配原话');
  return '<article class="match"><div class="marker"><span class="result-num">'+(index+1)+'</span>'+smallLabel(a.turnIndex)+' · '+
    (a.speaker==='user'?'我':hit.kind==='progress'?'AI 进度':'AI 答复')+'</div><h3>'+esc(hit.reason)+'</h3>'+
    '<button type="button" class="quote-match" data-ref="'+key+'">'+marked(cleanExcerpt(a.exactQuote,240))+'</button>'+
    '<div class="match-actions"><button type="button" class="text-link" data-direct="'+key+'"'+(smart.jumpBusy?' disabled':'')+'>跳到主对话'+icon('ic-pop')+'</button>'+
    '<button type="button" class="text-link" data-ref="'+key+'">查看原文</button>'+
    '<button type="button" class="text-link" data-jump-turn="'+a.turnIndex+'">看这轮</button></div></article>';
}
function renderMatches() {
  const {hits,query,local}=smart.results;
  const caption=local?'本地相似结果':'AI 相关度排序';
  return '<section class="matches"><div class="lead">'+caption+' · '+hits.length+' 条<button class="text-link" data-action="reset-filters">返回对话</button></div>'+
    '<h2>'+esc(query)+'</h2>'+ (hits.length?hits.map(resultCard).join(''):'<div class="empty">没有找到足够相关的原话。</div>')+'</section>';
}
function matchesChatFilter(ts, filter) {
  if (!filter || filter === 'all') return true;
  if (filter === 'follow') return Boolean(followUpState(ts));
  if (filter === 'pinned') return isPinned(ts.turnIndex);
  if (filter === 'changed') return ts.aiSide.displayBadge === 'executed_change' || entryFor(ts.turnIndex)?.pairs?.some(p => p.status === 'changed');
  if (filter === 'failed') return ts.replyState === 'interrupted' || (ts.aiSide.evidenceSummary || []).some(e => e.outcomeStatus === 'failed');
  if (filter === 'attached') return (ts.attachments?.length || 0) > 0 || (ts.quotedReferences?.length || 0) > 0;
  return true;
}
function readingPlace(bm) {
  const place=smart.findPlace;
  if (!place || !state.query || smart.pendingOnly || smart.results || place.id!==state.boundConvId ||
      place.id!==readBoundConversationId() || place.fingerprint!==state.recap?.fingerprint) return;
  const turn=state.recap.turnSummaries[place.turn-1];
  if (turn && matchesChatFilter(turn,state.chatFilter) && (!state.sinceBookmark || place.turn>(bm??getBookmark()))) return place;
}
function clearQueryButton(follow,bm) {
  const place=readingPlace(bm);
  const action=follow?'clear-follow-query':place?'back-to-reading':'reset-filters';
  const label=!place?'清除':place.visible?'回第 '+place.turn+' 轮':'返回阅读';
  const help=place?' aria-keyshortcuts="Escape" title="清除搜索并返回 · Esc" aria-label="清除搜索，'+label+'"':'';
  return '<button data-action="'+action+'" class="text-link"'+help+'>'+label+'</button>';
}
function renderChatView() {
  if (smart.results) return renderMatches();
  const bm=state.sinceBookmark?getBookmark():0;
  const review=smart.pendingOnly==='review';
  const follow=state.chatFilter==='follow' && !smart.pendingOnly;
  const matches=(state.recap.turnSummaries||[]).filter(ts=>{
    if (smart.pendingOnly && !(review?needsVerification(ts):needsReply(ts))) return false;
    if (!smart.pendingOnly && state.chatFilter && state.chatFilter !== 'all' && !matchesChatFilter(ts, state.chatFilter)) return false;
    if (!state.query || state.searchHits.has(ts.turnIndex)) return true;
    const u=ts.userSide,a=ts.aiSide;
    if (state.searchSpeaker !== 'all') return false;
    return [u.brief,u.medium,u.detailed,a.brief,a.medium,a.detailed].some(v=>contains(v)) ||
      (entryFor(ts.turnIndex)?.pairs||ts.localPairs)?.some(p=>contains(p.ask)||contains(p.answer)) ||
      a.evidenceSummary?.some(e=>contains(e.summary)||contains(e.targetPaths.join(' ')));
  });
  const rows=bm?matches.filter(t=>t.turnIndex>bm):matches;
  const earlier=state.query?matches.length-rows.length:0;
  if (!rows.length && state.searchNote) return '';
  const filters=(state.searchSpeaker==='user'?'我的提问 · ':state.searchSpeaker==='assistant'?'AI 回复 · ':'')+(state.matchCase?'Aa · ':'');
  const exact=smart.pendingOnly?'<div class="query-line pending-view"><span>'+(review?'待核对':'答复不完整')+' · '+rows.length+' 轮</span><button class="text-link" data-pending="toggle">返回全部</button></div>':state.query?'<div class="query-line"><span>“'+esc(shortText(state.query,30))+'” · '+filters+(bm?'第 '+bm+' 轮之后 · ':'')+rows.length+' 轮</span>'+
    clearQueryButton(follow,bm)+'</div>':'';
  const expand=earlier?'<div class="query-line"><span>已读部分匹配 '+earlier+' 轮</span>'+
    '<button class="text-link" data-action="expand-search">查看全部匹配</button></div>':'';
  if (!rows.length && earlier)return exact+expand;
  if (!rows.length && follow) {
    const note=state.query?'待跟进的轮次中没有匹配的原话。':bm?'已读位置之后没有待跟进的问题。':'当前对话没有待跟进的问题。';
    const back=state.query?'取消待跟进筛选':bm?'显示全部新增':'显示全部轮次';
    return exact+'<div class="empty" role="status">'+note+'<button type="button" class="quiet" data-action="leave-follow">'+back+'</button></div>';
  }
  if(!rows.length && smart.pendingOnly)return exact+'<div class="empty">没有需要继续核对的轮次。</div>';
  if (!rows.length) return exact+'<div class="empty">'+(state.query?'没有匹配的原话。<br><button class="text-link" data-open-smart="true">改用 AI 理解这句话</button>':
    bm && bm>=state.recap.turnSummaries.length?'已读位置之后还没有新对话。':'当前筛选条件下没有匹配轮次。')+
    '<br><button type="button" class="quiet" data-action="reset-filters">显示全部</button></div>';
  const back=smart.searchBack && canReturnToSearch()?'<div class="query-line search-back">'+
    '<button class="text-link" data-action="back-to-search">← 返回搜索结果</button>'+
    '<span>'+esc(smart.searchBack.results.query)+'</span></div>':'';
  const bookmark=getBookmark();
  return back+exact+expand+(follow?'':renderHeadline(rows))+rows.map(t=>renderTurn(t,bookmark)).join('');
}

// Keep the unread cards and their exact reference IDs. A normal redraw
// replaces the divider and releases its detached prefix and old headline.
const readPrefixes=new WeakMap();
function toggleReadPrefix() {
  if (state.phase!=='ready' || state.view!=='chat' || state.chatFilter!=='all' ||
      state.boundConvId!==readBoundConversationId() || state.query || state.searchNote ||
      smart.pendingOnly || smart.results || smart.searchBack || smart.pausedSearch ||
      smart.job || smart.stopping || smart.panel || smart.source || $('drawer').open) return false;
  const bm=getBookmark(), turns=state.recap.turnSummaries, content=$('content');
  // Don't keep more detached turns than visible ones, or reuse model previews.
  if (!bm || bm*2>turns.length || smart.pairs.size || smart.reviewTurns.size || content.querySelector('.source-tag')) return false;
  const line=$('turn-'+(bm+1))?.previousElementSibling;
  if (!line?.classList.contains('unread-line') || line.parentElement!==content) return false;
  const range=document.createRange();
  range.setStart(content,0);
  range.setEndBefore(line);
  if (state.sinceBookmark) {
    if (!$('turn-'+bm)?.classList.contains('at-bookmark')) return false;
    readPrefixes.set(line,{fragment:range.extractContents(),length:state.links.length});
    line.insertAdjacentHTML('beforebegin',renderHeadline(turns.slice(bm)));
  } else {
    const prior=readPrefixes.get(line);
    if (!prior) return false;
    range.deleteContents();
    line.before(prior.fragment);
    state.links.length=prior.length;
    readPrefixes.delete(line);
  }
  content.querySelector('.kbd-focus')?.classList.remove('kbd-focus');
  renderFilters(bm);
  renderResume(bm);
  renderTools();
  updateReading();
  return true;
}
