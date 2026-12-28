#!/usr/bin/env node
// Offline service test. Build every transcript from the public examples only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {requests,testRows} from './recap-cases.mjs';
import {createRecapService} from '../plugin/sidecars/recap_pane/main.mjs';
import {parseTranscriptText} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {summaryBatches,semanticBatches,verifyHits} from '../plugin/sidecars/recap_pane/lib/intelligence.mjs';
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
    cases[name]={turns:turns.length,visibleCharacters:n,...recap.usage};
    return {turns,recap,usage:recap.usage};
  }
  const five=run('five',a,sample(5));
  check('公开样例 5 轮，按正式分批函数核对复盘和搜索',five.usage.summary===1 && five.usage.search===1);
  const cached=read(a);
  check('重复读取复用冻结的估算对象',cached.cacheMeta.refreshMode==='cached_unchanged' && cached.usage===five.usage);
  const sixty=run('sixty',b,sample(60));
  check('60 轮按 48 个有效答复分批，搜索仍计入进度',
    summaryBatches(sixty.turns).flat().length===48 && sixty.usage.summary===3 &&
    semanticBatches(sixty.turns).flat().filter(r=>r.kind==='progress').length===12 && sixty.usage.search>0);
  check('切换会话后不复用另一份估算',sixty.usage!==five.usage && read(a).usage===five.usage);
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
  const restored=run('shortAgain',a,sample(5));
  check('撤销长文后不沿用旧批次',restored.usage!==edited.usage && restored.usage.summary===five.usage.summary &&
    restored.usage.search===five.usage.search);
  const progress=run('progress',randomUUID(),waiting());
  check('仅有进度时不生成复盘批次，保留检索批次',progress.usage.summary===0 && progress.usage.search===1);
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
  const afterWaiting=run('appendAfterProgress',a,sample(6));
  check('等待中追加下一轮，仅重建原末轮及新增轮次',afterWaiting.recap.cacheMeta.divergedAtTurn===5 &&
    afterWaiting.recap.cacheMeta.reusedTurnCount===4 && afterWaiting.recap.cacheMeta.rebuiltTurnCount===2);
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
