#!/usr/bin/env node
// Offline service test. Build every transcript from the public examples only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runInNewContext} from 'node:vm';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {requests,testRows} from './recap-cases.mjs';
import {createRecapService} from '../plugin/sidecars/recap_pane/main.mjs';
import {parseTranscriptText,loadConversationTranscript} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {RecapIntelligence,usageEstimate,summaryScope,summaryInput,summaryBatches,summaryResults,summaryDisplay,semanticBatches,verifyHits} from '../plugin/sidecars/recap_pane/lib/intelligence.mjs';
import {resolveAnchorLocally} from '../plugin/sidecars/recap_pane/lib/anchor.mjs';
import {agyStats} from '../plugin/sidecars/recap_pane/lib/agy.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const plugin=join(root,'plugin'),pane=join(plugin,'sidecars/recap_pane');
const version=JSON.parse(fs.readFileSync(join(plugin,'plugin.json'),'utf8')).version;
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const inputs=()=>Object.fromEntries(['main.mjs','lib/transcript.mjs','lib/intelligence.mjs','lib/evidence.mjs','lib/analyzer.mjs']
  .map(file=>['sidecars/recap_pane/'+file,hash(join(pane,file))]));
const sources=inputs(),checks=[],cases={};
const check=(label,ok)=>{assert(ok,label);checks.push(label);};
const sample=count=>Array.from({length:2*count},(_,step_index)=>({...testRows[step_index%testRows.length],step_index}));
const waiting=()=>testRows.slice(-2).map((row,step_index)=>({...row,step_index}));
// Repack from scratch after cutting the transcript. Compare the actual
// numbered prompt data, not just a count or a range label in the pane.
function checkSuffixes({turns,recap},boundaries) {
  const all=summaryBatches(turns);
  for (const sinceTurn of boundaries) {
    const scoped=summaryBatches(turns,{sinceTurn});
    const fresh=summaryBatches(turns.filter(t=>t.turnIndex>sinceTurn));
    assert.deepEqual(scoped.map(summaryInput),fresh.map(summaryInput));
    assert.deepEqual(scoped,all.map(b=>b.filter(r=>r.turn>sinceTurn)).filter(b=>b.length));
    const eligible=recap.summaryScope.eligible.filter(n=>n>sinceTurn);
    const starts=recap.summaryScope.batchStarts.filter(n=>n>sinceTurn);
    assert.deepEqual([...new Set(scoped.flat().map(r=>r.turn))].reverse(),eligible);
    assert.deepEqual(scoped.map(b=>Math.max(...b.map(r=>r.turn))),starts);
    assert(scoped.flat().every(r=>r.turn>sinceTurn));
  }
}
const work=join(root,'.work');
fs.mkdirSync(work,{recursive:true});
const appDataDir=fs.mkdtempSync(join(work,'usage-'));
try {
  const svc=createRecapService({appDataDir,allowModel:false,native:false});
  const a=randomUUID(),b=randomUUID();
  // Replacing the inode also exercises edits that preserve the number of bytes.
  function fixture(id,rows){
    assert(rows.every(row=>!row.tool_calls));
    const dir=join(appDataDir,'brain',id,'.system_generated/logs');
    fs.mkdirSync(dir,{recursive:true});
    const file=join(dir,'transcript_full.jsonl'),text=rows.map(row=>JSON.stringify(row)).join('\n')+'\n';
    fs.writeFileSync(file+'.new',text,{flag:'wx',mode:0o600});
    fs.renameSync(file+'.new',file);
    const parsed=parseTranscriptText(text,{conversationId:id,logSource:'transcript_full'});
    assert.equal(parsed.stats.malformedLines,0);
    assert.equal(parsed.turns.length,rows.filter(row=>row.type==='USER_INPUT').length);
    return parsed.turns;
  }
  function read(id){
    const result=svc.handleRecap({conversationId:id});
    assert(result.ok && result.state==='ready');
    const {recap}=result;
    assert.equal(result.conversationId,id);
    assert.equal(recap.conversationId,id);
    assert.equal(recap.networkCallsMade,0);
    assert(Object.isFrozen(recap.usage));
    const scope=recap.summaryScope;
    assert.deepEqual(Object.keys(scope).sort(),['batchStarts','eligible']);
    assert(Object.isFrozen(scope) && Object.isFrozen(scope.eligible));
    assert(scope.batchStarts===null || Object.isFrozen(scope.batchStarts));
    assert(scope.eligible.every((n,i)=>Number.isSafeInteger(n) && n>(scope.eligible[i-1]||0)));
    assert(scope.batchStarts===null || scope.batchStarts.every((n,i)=>Number.isSafeInteger(n) &&
      scope.eligible.includes(n) && (i===0 || n<=scope.batchStarts[i-1])));
    assert.equal(scope.batchStarts?.length ?? null,recap.usage.summary);
    return recap;
  }
  function run(name,id,rows){
    const turns=fixture(id,rows);
    const n=turns.reduce((sum,t)=>sum+[...t.userBlocks,...t.aiBlocks].reduce((len,x)=>len+x.text.length,0),0);
    const skip=n>2_000_000 || turns.length>1000;
    const expected=skip?{summary:null,search:null}:
      {summary:summaryBatches(turns).length,search:semanticBatches(turns).length};
    const recap=read(id);
    assert.equal(recap.stats.turnCount,turns.length);
    assert.deepEqual(recap.usage,expected,name);
    const parsed={turns};
    const scope=summaryScope(parsed);
    assert.deepEqual(scope,recap.summaryScope,name);
    assert.deepEqual(usageEstimate(parsed),expected);
    assert.strictEqual(summaryScope({turns}),scope);
    cases[name]={turns:turns.length,visibleCharacters:n,eligible:scope.eligible.length,...recap.usage};
    return {turns,recap,usage:recap.usage};
  }
  const empty=parseTranscriptText('',{conversationId:randomUUID()});
  assert.deepEqual(usageEstimate(empty),{summary:0,search:0});
  assert.deepEqual(summaryScope(empty),{eligible:[],batchStarts:[]});
  check('空会话未分批，轮次与批次列表只读',Object.isFrozen(summaryScope(empty).eligible) &&
    Object.isFrozen(summaryScope(empty).batchStarts));
  const five=run('five',a,sample(5));
  check('公开样例 5 轮，按正式分批函数核对复盘和搜索',five.usage.summary===1 && five.usage.search===1);
  const cached=read(a);
  check('重复读取复用冻结的估算对象',cached.cacheMeta.refreshMode==='cached_unchanged' && cached.usage===five.usage);
  assert.deepEqual(cached.summaryScope,{eligible:[1,2,3,4],batchStarts:[4]});
  checkSuffixes(five,[0,1,2,3,4,5]);
  const unread=summaryBatches(five.turns,{sinceTurn:2}).map(summaryInput);
  assert.deepEqual(unread.flat().map(row=>row.turn),[4,3]);
  assert(!JSON.stringify(unread).includes('240 毫秒') && !JSON.stringify(unread).includes('4.6.1'));
  check('已读至第二轮仅带出第三、四轮，末轮进度不进入复盘，范围复用同一缓存',cached.summaryScope===five.recap.summaryScope);
  const sixty=run('sixty',b,sample(60));
  check('60 轮按 48 个有效答复分批，搜索仍计入进度',
    summaryBatches(sixty.turns).flat().length===48 && sixty.usage.summary===3 &&
    semanticBatches(sixty.turns).flat().filter(r=>r.kind==='progress').length===12 && sixty.usage.search>0);
  check('切换会话后不复用另一份估算',sixty.usage!==five.usage && read(a).usage===five.usage);
  checkSuffixes(sixty,Array.from({length:61},(_,i)=>i));
  assert.deepEqual(sixty.recap.summaryScope.batchStarts,[59,39,19]);
  check('60 轮逐一核对 61 个已读位置，重复问答仍按本轮编号分批',
    sixty.recap.summaryScope.eligible.length===48 && read(a).summaryScope===cached.summaryScope);
  // A deferred request exercises service validation without ever sending
  // confirmStart. No model listing, selection or execution takes place.
  const engine=new RecapIntelligence(appDataDir,{allowModel:true,native:false});
  const parsed=loadConversationTranscript(appDataDir,a);
  assert(parsed.ok && parsed.fingerprint===five.recap.fingerprint);
  assert.strictEqual(summaryScope(parsed),cached.summaryScope);
  assert.strictEqual(usageEstimate(parsed),cached.usage);
  const reserve=options=>engine.handle(parsed,{action:'summary',fingerprint:parsed.fingerprint,
    confirm:true,deferStart:true,...options});
  for(const sinceTurn of [-1,1.5,5,6,'2',null,false,NaN]) assert.equal((await reserve({sinceTurn})).ok,false);
  assert.equal((await reserve({turn:3,sinceTurn:2})).ok,false);
  assert.equal((await reserve({action:'search',query:'索引',sinceTurn:2})).ok,false);
  assert.equal(engine.jobs.size,0);
  const scoped=await reserve({turn:0,sinceTurn:2});
  assert(scoped.ok && scoped.awaitingStart && scoped.planned===0 && !scoped.model);
  const repeated=await reserve({turn:0,sinceTurn:2}),full=await reserve({turn:0,sinceTurn:0});
  assert.equal(repeated.jobId,scoped.jobId);
  assert(full.ok && full.awaitingStart && full.jobId!==scoped.jobId);
  for(const {jobId} of [scoped,full]) assert.equal((await engine.handle(parsed,{action:'cancel',jobId})).state,'cancelled');
  check('拒绝越界、单轮与增量混用，增量和全量预定相互独立，未发启动确认',agyStats.requests===0);
  const pick=(turn,options={})=>reserve({turn,reservationId:'a'.repeat(32),...options});
  for (const turn of [[],[1,1],[2,1],[0],[3.5],[null],['2'],[1,5],[2,6],Array(2)])
    assert.equal((await pick(turn)).ok,false);
  for (const options of [{action:'search',query:'索引'},{deferStart:false},{reservationId:''},
    {sinceTurn:2},{turns:[1]},{selectedTurns:[1]}]) assert.equal((await pick([2,4],options)).ok,false);
  const ids=[2,4],chosen=await pick(ids),replacement=await pick([1,3]);
  ids.splice(0,2,1);
  assert(chosen.ok && chosen.awaitingStart && chosen.jobId!==replacement.jobId && replacement.ok);
  assert.deepEqual(chosen.selectedTurns,[2,4]);
  assert.equal((await pick([2,4],{sinceTurn:1})).jobId,chosen.jobId);
  const normal=await reserve({turn:2});
  assert(normal.ok && normal.jobId!==chosen.jobId && !normal.selectedTurns);
  const input=summaryBatches(parsed.turns,engine.jobs.get(chosen.jobId)).map(summaryInput);
  assert.deepEqual(input.flat().map(row=>row.turn),[4,2]);
  assert(!JSON.stringify(input).includes('4.6.1') && !JSON.stringify(input).includes('侧边栏'));
  // Between view() and HTTP serialization a cached model catalog can resolve
  // and append a reused turn. Exercise the same boundary without starting a job.
  const running={...engine.jobs.get(chosen.jobId),awaitingStart:false,entries:[]};
  const firstStatus=engine.view(running);
  running.model={id:'fixture'};
  running.revision++;
  running.reused++;
  running.entries.push({turn:2});
  const laterStatus=engine.view(running);
  running.entries.push({turn:4});
  const search={...running,action:'search',entries:[],hits:[{score:85}]};
  engine.view(search).hits.length=0;
  check('状态回执只包含当次复盘结果，取出的检索列表不改写缓存',
    firstStatus.model===null && !firstStatus.reused && !firstStatus.entries.length &&
    laterStatus.model.id==='fixture' && laterStatus.reused===1 && laterStatus.entries.length===1 &&
    laterStatus.entries[0].turn===2 && running.entries.length===2 && search.hits.length===1);
  for (const {jobId} of [chosen,replacement,normal]) assert.equal((await engine.handle(parsed,{action:'cancel',jobId})).state,'cancelled');
  for (let mask=0;mask<32;mask++) {
    const selectedTurns=[1,2,3,4,5].filter(n=>mask & (1<<(n-1)));
    const batches=summaryBatches(parsed.turns,{selectedTurns});
    assert.deepEqual(batches,summaryBatches(parsed.turns.filter(t=>selectedTurns.includes(t.turnIndex))));
  }
  check('自选范围严格按轮号核对，拒绝未答、越界、无效范围和非预约任务，32 种组合逐字比较提交材料',agyStats.requests===0);
  // Empty model evidence can still yield a useful local paragraph, never a verified AI turn.
  const web=fs.readFileSync(join(pane,'web/review-status.js'),'utf8');
  const status={smart:{model:'one',entriesModel:{id:'one'},pairs:new Map()},state:{recap:five.recap}};
  const {summaryCounts,summaryBreakdown,summaryCoverage,unverifiedSelection,summaryReuse}=runInNewContext(
    web+'\n;({summaryCounts,summaryBreakdown,summaryCoverage,unverifiedSelection,summaryReuse})',status);
  const batches=summaryBatches(parsed.turns,{selectedTurns:[1,2,3,4]});
  const gather=summaryResults(parsed.turns,batches);
  const fallback=summaryDisplay(batches.flatMap(batch=>gather.commit(batch,{turns:[]})));
  const totals=summaryCounts(fallback.entries,fallback.reviewTurns.length);
  check('缺少模型证据时，保留的摘录、待核对和未处理均不计作 AI 已核对',
    !totals.verified && !totals.mixed && totals.local+totals.review===4 &&
    !summaryBreakdown(totals,2).includes('AI 已核对') && summaryBreakdown(totals,2).endsWith('未处理 2 轮'));
  const local={source:'local',status:'answered'}, answered={status:'answered'};
  const mixed=summaryCounts([{pairs:[answered]},{pairs:[local],partial:true,localCount:1},
    {pairs:[local,answered],partial:true,localCount:1},{pairs:[answered],partial:true,needsReview:true}],1);
  check('混合补充和仅本地摘录分开，完整问答只记一次',
    summaryBreakdown(mixed)==='AI 已核对 1 轮 · 含本地摘录 1 轮 · 仅本地摘录 1 轮 · 待核对 2 轮');
  const checkedTurn={turn:2,pairs:[answered],turnFingerprint:five.recap.turnSummaries[1].turnFingerprint};
  const retryEntries=[checkedTurn,{turn:3,pairs:[local],partial:true,localCount:1},
    {turn:4,pairs:[local,answered],partial:true,localCount:1}];
  for (const e of retryEntries) status.smart.pairs.set(e.turn,e);
  const picked=[1,2,3,4];
  assert.equal(summaryCoverage(picked),1);
  assert.equal(summaryCoverage([1,3,4]),0);
  assert.deepEqual([...unverifiedSelection(picked,retryEntries)],[1,3,4]);
  assert.deepEqual([...unverifiedSelection([2,4],retryEntries)],[4]);
  assert.deepEqual([...unverifiedSelection([2],[])],[2]);
  status.smart.model='two';
  assert.equal(summaryCoverage(picked),0);
  status.smart.model='one';
  status.state.pendingNewTurns=true;
  assert.equal(summaryCoverage(picked),0);
  status.state.pendingNewTurns=false;
  status.smart.pairs.set(2,{...checkedTurn,turnFingerprint:'outdated'});
  check('已核对比例限定当前模型、原文和范围，复查仅保留本次未完整核对的轮次',summaryCoverage(picked)===0);
  const receipt={state:'done',totalTurns:1,reused:1,entries:[checkedTurn],planned:0,done:0};
  assert.equal(summaryReuse(receipt),' · 复用 1 轮，未发起模型推理');
  for (const change of [{state:'partial'},{state:'cancelled'},{planned:1},{done:1},{entries:[]},{totalTurns:2}])
    assert.equal(summaryReuse({...receipt,...change}),' · 复用 1 轮');
  check('只有全量命中且完成的零批次任务标明未发起模型推理',summaryReuse({...receipt,reused:0})==='');
  const blocked=createRecapService({appDataDir,defaultConversationId:a,lockDefaultConversation:true,allowModel:false});
  check('固定会话拒绝跨会话读取',blocked.handleRecap({conversationId:b}).state==='cross_session_blocked');
  const long=sample(5);
  long[1].content=requests[0][1].repeat(1500);
  const edited=run('editedLongAnswer',a,long);
  check('编辑原答复后重新估算，长文分段同时改变复盘和检索批次',
    edited.usage.summary>five.usage.summary && edited.usage.search>five.usage.search &&
    edited.recap.fingerprint!==five.recap.fingerprint && edited.recap.cacheMeta.refreshMode==='fork_or_edit_rebuild' &&
    edited.recap.cacheMeta.divergedAtTurn===1 && summaryBatches(edited.turns).flat().filter(r=>r.turn===1).length>1);
  check('一段会话被重写不影响另一段的缓存',read(b).usage===sixty.usage);
  checkSuffixes(edited,[0,1,2,4,5]);
  assert.deepEqual(edited.recap.summaryScope.batchStarts,[4,1,1]);
  for (const selectedTurns of [[1],[2,3],[1,4]]) {
    assert.deepEqual(summaryBatches(edited.turns,{selectedTurns}).map(summaryInput),
      summaryBatches(edited.turns.filter(t=>selectedTurns.includes(t.turnIndex))).map(summaryInput));
  }
  const split=run('oneLongReply',randomUUID(),long.slice(0,2));
  checkSuffixes(split,[0,1]);
  assert.deepEqual(split.recap.summaryScope.eligible,[1]);
  assert.deepEqual(split.recap.summaryScope.batchStarts,[1,1,1]);
  check('一轮长答复拆成三批，读完该轮不残留任何分片',split.usage.summary===3);
  const restored=run('shortAgain',a,sample(5));
  check('撤销长文后不沿用旧批次',restored.usage!==edited.usage && restored.usage.summary===five.usage.summary &&
    restored.usage.search===five.usage.search);
  assert.notStrictEqual(edited.recap.summaryScope,restored.recap.summaryScope);
  assert.deepEqual(restored.recap.summaryScope,five.recap.summaryScope);
  const progress=run('progress',randomUUID(),waiting());
  check('仅有进度时不生成复盘批次，保留检索批次',progress.usage.summary===0 && progress.usage.search===1);
  assert.deepEqual(progress.recap.summaryScope,{eligible:[],batchStarts:[]});
  const pending=run('unanswered',randomUUID(),sample(1).slice(0,1));
  assert.deepEqual(pending.recap.summaryScope,{eligible:[],batchStarts:[]});
  check('没有最终答复时不生成复盘数据',!summaryBatches(pending.turns).length && !summaryBatches(progress.turns).length);
  const records=semanticBatches(progress.turns).flat(),entry=records.find(r=>r.kind==='progress');
  assert.equal(entry.text,'正在等待结果返回。');
  // Deliberately misleading candidate, supplied directly to the public validator.
  const [hit]=verifyHits(progress.turns,records,{hits:[{id:entry.id,quote:entry.text,score:95,reason:'来源已核实。'}]});
  check('检索命中的等待记录仅提示进度，不把虚构的核实结论呈现给用户',
    hit?.kind==='progress' && hit.reason.includes('进度') && !hit.reason.includes('已核实') &&
    hit.anchor.exactQuote===entry.text && resolveAnchorLocally(progress.turns,hit.anchor).autoJumpAllowed);
  const turnsId=randomUUID();
  const boundaryRows=sample(1001);
  // Complete the 1000th turn before appending: an unfinished tail is part
  // of the fingerprint and would be rebuilt when the next question arrives.
  for(const i of [1998,1999])boundaryRows[i]={...testRows[i%2],step_index:i};
  const limit=run('turnLimit',turnsId,boundaryRows.slice(0,-2));
  check('恰好 1000 轮仍按正式批次估算',limit.usage.summary>0 && limit.usage.search>0);
  const overflow=run('turnOverflow',turnsId,boundaryRows);
  check('追加到 1001 轮停止估算，保留本地复盘',overflow.usage.summary===null && overflow.usage.search===null &&
    overflow.recap.turnSummaries.length===1001 && overflow.recap.cacheMeta.refreshMode==='incremental_append');
  assert.deepEqual(overflow.recap.summaryScope,{eligible:[...limit.recap.summaryScope.eligible,1001],batchStarts:null});
  const afterWaiting=run('appendAfterProgress',a,sample(6));
  check('等待中追加下一轮，仅重建原末轮及新增轮次',afterWaiting.recap.cacheMeta.divergedAtTurn===5 &&
    afterWaiting.recap.cacheMeta.reusedTurnCount===4 && afterWaiting.recap.cacheMeta.rebuiltTurnCount===2);
  checkSuffixes(afterWaiting,[0,4,5,6]);
  assert.deepEqual(afterWaiting.recap.summaryScope,{eligible:[1,2,3,4,6],batchStarts:[6]});
  assert.deepEqual(cached.summaryScope,{eligible:[1,2,3,4],batchStarts:[4]});
  // Include a completed answer as well as a large, visible in-progress block.
  // The boundary is measured on parsed messages, excluding JSON and user tags.
  function sized(n){
    const rows=sample(1),remaining=n-requests[0][0].length-requests[0][1].length;
    const seed=requests.at(-1)[1];
    rows.splice(1,0,{...testRows.at(-1),step_index:1,status:'RUNNING',
      content:seed.repeat(Math.ceil(remaining/seed.length)).slice(0,remaining)});
    rows[2].step_index=2;
    return rows;
  }
  const sizeId=randomUUID();
  const exact=run('characterLimit',sizeId,sized(2_000_000));
  check('可见文本恰好 200 万字符仍精确分批',cases.characterLimit.visibleCharacters===2_000_000 &&
    exact.usage.search>1 && exact.usage.summary===1);
  const large=run('characterOverflow',sizeId,sized(2_000_001));
  check('超出 200 万字符后两项估算均跳过，已有本地答复仍可读',
    cases.characterOverflow.visibleCharacters===2_000_001 && large.usage.summary===null && large.usage.search===null &&
    large.recap.turnSummaries[0].replyState==='answered');
  assert.deepEqual(large.recap.summaryScope,{eligible:[1],batchStarts:null});
  check('超出轮数或字符上限仍给出可处理的轮号，未估算的批数为 null',
    overflow.recap.summaryScope.eligible.length===802 && large.recap.summaryScope.eligible.length===1);
  check('全程未发起模型请求或工具调用',svc.handleHealth().networkCallsMade===0 && agyStats.requests===0 &&
    agyStats.successes===0 && agyStats.rejectedTools===0);
  assert.deepEqual(inputs(),sources,'测试期间生产代码发生变化，请重跑');
  const report={generatedAt:new Date().toISOString(),pluginVersion:version,fixture:'scripts/recap-cases.mjs',
    passed:checks.length,checks,cases,progressReason:hit.reason,modelCalls:agyStats.requests,sourceSha256:sources};
  const out=join(root,'verification/usage-check.json');
  fs.mkdirSync(join(root,'verification'),{recursive:true});
  fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');
  assert.deepEqual(JSON.parse(fs.readFileSync(out,'utf8')),report);
  console.log(JSON.stringify({passed:report.passed,modelCalls:report.modelCalls,cases,progressReason:hit.reason}));
} finally {
  fs.rmSync(appDataDir,{recursive:true,force:true});
}
