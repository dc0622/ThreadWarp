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
// Coverage describes what can be read in this view. The service may evict a
// cached entry between requests. Only the completed job knows actual reuse.
function summaryCoverage(turns) {
  if (!turns?.length || !smart.pairs.size || smart.local || !smart.entriesModel?.id ||
      !state.recap || state.pendingNewTurns) return 0;
  if (smart.model==='follow' ? !smart.liveChecked || !matchesLive(smart.entriesModel) :
      smart.model!==smart.entriesModel.id) return 0;
  let count=0;
  for (const n of turns) {
    const ts=state.recap.turnSummaries[n-1];
    if (ts && summaryOrigin(publishedEntry(ts))==='verified') count++;
  }
  return count;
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

// Account only for completed, fully checked entries in this request.
// A previous result for the same turn may still be visible after a retry.
function unverifiedSelection(turns,entries) {
  const verified=new Set(entries.filter(e=>summaryOrigin(e)==='verified').map(e=>e.turn));
  return turns.filter(n=>!verified.has(n));
}
function summaryReuse(reply) {
  if (!reply.reused) return '';
  const all=reply.state==='done' && reply.reused===reply.totalTurns &&
    reply.entries.length===reply.totalTurns && reply.planned===0 && reply.done===0;
  return ' · 复用 '+reply.reused+' 轮'+(all?'，未发起模型推理':'');
}
