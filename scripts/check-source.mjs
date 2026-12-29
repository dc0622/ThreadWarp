#!/usr/bin/env node
// Offline service smoke test. Only the bundled examples enter a fresh home.
// Note: O_NOFOLLOW & symlink_escape_blocked policy -> .agents/notes/implemented/privacy/2026-12-29-safe-transcript-reads-and-balanced-redaction.md
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {testRows} from './recap-cases.mjs';
import {walkthroughRows} from './preview.mjs';
import {eligibleWindow,isTrustedAntigravityExecutable} from '../plugin/bridge/host.mjs';
import {createRecapService,startStandaloneServer} from '../plugin/sidecars/recap_pane/main.mjs';
import {promptForJump,expandSummary,localRanking,summaryBatches} from '../plugin/sidecars/recap_pane/lib/intelligence.mjs';
import {parseTranscriptText,buildLightweightIndex} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {buildVerifiedAnchor,resolveAnchorLocally} from '../plugin/sidecars/recap_pane/lib/anchor.mjs';
import {isValidConversationId,resolveTranscriptFiles} from '../plugin/sidecars/recap_pane/lib/paths.mjs';
import {parseModelAnswer,parseModels} from '../plugin/sidecars/recap_pane/lib/agy.mjs';
import {RecapCache,computeDeltaSinceTurn} from '../plugin/sidecars/recap_pane/lib/analyzer.mjs';

function checkToolResults(conversationId) {
  function parse(calls,...rows) {
    const planner={...testRows[1],content:'',tool_calls:calls};
    const raw=[testRows[0],planner,...rows].map(r=>JSON.stringify(r)).join('\n');
    return parseTranscriptText(raw,{conversationId}).turns[0];
  }
  const command=id=>({name:'run_command',id});
  const result=(id,code=0)=>({type:'GENERIC',tool_call_id:id,content:'Command exited with code '+code});
  const calls=[command('A'),command('B')];
  const evidence=(tools,...rows)=>parse(tools,...rows).executionEvidence.map(e=>[e.pairingStatus,e.exitCode]);
  const unknown=['unpaired_or_ambiguous',null],ok=['paired_id_verified',0],failed=['paired_id_verified',1];
  // A missing result must never steal B's identified result, even when counts match.
  assert.deepEqual(evidence(calls,result('B')),[unknown,ok]);
  assert.deepEqual(evidence(calls,result('B'),result('C',1)),[unknown,ok]);
  assert.deepEqual(evidence(calls,result('B'),result('A',1)),[failed,ok]);
  assert.deepEqual(evidence(calls,result('B'),result('B',1)),[unknown,unknown]);
  assert.deepEqual(evidence([command('B'),command('B')],result('B')),[unknown,unknown]);
  assert.deepEqual(evidence([command('A')],{...result('A'),call_id:'B'}),[unknown]);
  assert.deepEqual(evidence([command('A')],{...result('A'),id:'event-id'}),[ok]);
  assert.deepEqual(evidence([command('A')],{...result(),id:'A'}),[ok]);
  assert.deepEqual(evidence([command('A')],{...result('A'),content:'Showing lines 1-3'}),[unknown]);
  assert.deepEqual(evidence(calls,result()),[unknown,unknown]);
  assert.deepEqual(evidence(calls,result('B'),result(undefined,1)),[['paired_compatible_verified',1],ok]);
  assert.deepEqual(evidence([...calls,command('C')],result('C'),result(undefined,1),result()),[unknown,unknown,ok]);
  assert.deepEqual(evidence([command(),command()],result(),result(undefined,1)),
    [['paired_positional_verified',0],['paired_positional_verified',1]]);
  assert.deepEqual(evidence([command(),{name:'read_file'}],result()),[['paired_compatible_verified',0],unknown]);
  assert.deepEqual(evidence([command()],result(),result(undefined,1)),[unknown]);
  assert.deepEqual(evidence([command('A')],{type:'USER_INPUT',content:'下一轮'},result('A')),[unknown]);
  assert.deepEqual(evidence([{name:'run_command',call_id:0}],{...result(),call_id:0}),[ok]);
  const question={name:'ask_question',id:'Q'};
  const answer={type:'GENERIC',tool_call_id:'Q',content:'A1: 只检查本地结果'};
  assert.equal(parse([question],{...answer,tool_call_id:'other'}).userBlocks.length,1);
  assert.equal(parse([question],answer,answer).userBlocks.length,1);
  const stdout={...result('B'),content:'Command output:\nA1: 日志里的旧回答'};
  assert.equal(parse([question,command('B')],stdout,result('Q')).userBlocks.length,1);
  assert.equal(parse([question],answer).userBlocks[1].text,answer.content);
  assert.equal(parse([{name:'ask_question'}],{...answer,tool_call_id:undefined}).userBlocks[1].text,answer.content);
  const legacyAnswer={...answer,tool_call_id:undefined};
  const printed={...stdout,tool_call_id:undefined};
  const legacy=[{name:'ask_question'},command()];
  assert.equal(parse(legacy,printed,legacyAnswer).userBlocks.length,1);
  assert.equal(parse(legacy,legacyAnswer,printed).userBlocks[1].text,answer.content);
  assert.equal(parse([question],{...answer,status:'ERROR'}).userBlocks.length,1);
  assert.equal(parse([question],{...answer,exit_code:1}).userBlocks.length,1);
  const exit=(id,exit_code)=>({...result(id),exit_code,content:''});
  assert.deepEqual(evidence(calls,exit('B',1),exit('A',0)),[ok,failed]);
  assert.deepEqual(evidence(calls,exit('B',1),exit('B',0)),[unknown,unknown]);
  assert.deepEqual(evidence([question],exit('Q',0)),[unknown]);
}

function checkPendingChecks(conversationId) {
  const prod='生产环境尚未验证。',audit='审计日志还需单独核对。';
  const samples=[
    [prod+audit,[prod,audit]],['预发环境已验证。'+prod,[prod]],
    [prod+prod,[prod]],['生产环境未验证。',['生产环境未验证。']],
    ['生产环境已验证。审计日志已核对。',[]],
    ['示例：\n'+prod+audit,[]],['只是举例。\n'+audit,[]],
    ['如果生产环境尚未验证，请暂缓。',[]],['生产环境不是尚未验证。',[]],
    ['生产环境尚未验证？',[]],['原话是「'+prod+'」',[]],
    ['> '+prod,[]],['~~~text\n'+prod+'\n~~~',[]],
    ['假设'+prod,[]],['生产环境无需进一步验证。',[]],
    ['我没有说生产环境尚未验证。',[]],['请勿将此句视为验证结果：'+prod,[]],
  ];
  const rows=samples.flatMap(([content],i)=>[
    {...testRows[0],step_index:i*2,content:'发布前还缺哪些检查？'},
    {...testRows[1],step_index:i*2+1,content},
  ]);
  const data=parseTranscriptText(rows.map(r=>JSON.stringify(r)).join('\n'),{conversationId});
  const summaries=new RecapCache().analyze(data).turnSummaries;
  assert.equal(summaries.length,samples.length);
  for (const [i,[answer,expected]] of samples.entries()) {
    const ts=summaries[i];
    assert.equal(ts.localPairs.length,0);
    const checks=ts.pendingChecks||[];
    assert.deepEqual(checks.map(c=>c.anchor.exactQuote),expected,answer);
    for(const {kind,anchor} of checks) {
      assert.equal(kind,anchor.exactQuote===audit?'review':'verify');
      assert.equal(anchor.turnIndex,i+1);
      assert.equal(anchor.speaker,'assistant');
      assert.equal(anchor.charOffset,answer.indexOf(anchor.exactQuote));
      assert.equal(resolveAnchorLocally(data.turns,anchor).resolvedCharOffset,anchor.charOffset);
    }
  }
}

function checkSourceBoundaries(conversationId) {
  const parse=rows=>parseTranscriptText(rows.map(row=>JSON.stringify(row)).join('\n'),{conversationId});
  const single=content=>parse([{...testRows[0],content}]);
  const interrupted=parse([testRows[0],{type:'ERROR_MESSAGE',content:'操作中止'}]);
  assert.equal(interrupted.turns[0].replyState,'interrupted');
  assert(!interrupted.hasRunningTurn && !interrupted.turns[0].awaitingReply);
  assert(!interrupted.warnings.some(s=>s.includes('还没有回复')));
  assert(single('刚发出').hasRunningTurn);

  const x=single('甲'.repeat(47)+'🦦'+'乙'.repeat(78)+'🐢');
  assert(buildLightweightIndex({...x,ok:true}).turnIndex[0].userPreview.isWellFormed());
  assert(promptForJump(x.turns,x.turns[0]).prompt.isWellFormed());
  for (const text of ['İ'.repeat(220)+'Needle','🦦'+'甲'.repeat(23)+'Needle'+'乙'.repeat(55)+'🐢']) {
    const {turns}=single(text);
    const [hit]=localRanking(turns,'needle');
    assert(hit?.anchor.exactQuote.includes('Needle') && hit.anchor.exactQuote.isWellFormed());
    assert.equal(resolveAnchorLocally(turns,hit.anchor).resolvedCharOffset,hit.anchor.charOffset);
  }
  assert.deepEqual(localRanking(single('🦦🐢').turns,'🦦🙈'),[]);
  const repeated=single('🦦'+'甲'.repeat(13)+'对照'.repeat(5000));
  const block=repeated.turns[0].userBlocks[0];
  for(const i of [0,1,4999]){
    const ref=buildVerifiedAnchor(1,'user',block,'对照',15+2*i);
    assert.equal(ref.matchIndex,i);
    assert(ref.contextHint?.isWellFormed());
    const found=resolveAnchorLocally(repeated.turns,ref);
    assert.equal(found.resolvedCharOffset,ref.charOffset);
    assert.equal(found.hitCount,5000);
  }
  const overlap=single('哈哈哈哈').turns[0].userBlocks[0];
  assert.equal(buildVerifiedAnchor(1,'user',overlap,'哈哈',2).matchIndex,2);
  const selection=single('第一处：索引。'+'中'.repeat(40)+'第二处：索引。');
  const message=selection.turns[0].userBlocks[0];
  const selected=buildVerifiedAnchor(1,'user',message,'索引',message.text.lastIndexOf('索引'));
  const chosen=resolveAnchorLocally(selection.turns,{...selected,contextHint:'第一处'});
  assert.equal(chosen.resolvedCharOffset,selected.charOffset);
  assert(!resolveAnchorLocally(selection.turns,{...selected,charOffset:2}).autoJumpAllowed);
  assert(!resolveAnchorLocally(selection.turns,{...selected,charOffset:null,contextHint:''}).autoJumpAllowed);

  // Long questions and answers share a batch row without a Cartesian product.
  const user='提'.repeat(11999)+'🦦中间要求'+'问'.repeat(12000);
  const long=parse([{...testRows[0],content:user},{...testRows[1],content:'答'.repeat(100000)}]);
  const pieces=summaryBatches(long.turns).flat();
  assert(pieces.every(row=>row.u.isWellFormed() && row.a.isWellFormed()));
  assert(pieces.some(row=>row.u.includes('🦦中间要求')));
  assert.equal(pieces.length,4);

  const initial=parse(testRows);
  const shifted=parseTranscriptText('\n'+testRows.map(r=>JSON.stringify(r)).join('\n'),{conversationId});
  const rc=new RecapCache();
  const original=rc.analyze(initial),changed=rc.analyze(shifted);
  assert.notEqual(original.fingerprint,changed.fingerprint);
  for (const [i,t] of changed.turnSummaries.entries()) {
    assert.equal(t.prefixHash,original.turnSummaries[i].prefixHash,'line shifts preserve bookmarks');
    assert.match(t.contentHash,/^[a-f0-9]{16}$/);
    assert.equal(t.contentHash,original.turnSummaries[i].contentHash,'line shifts preserve pins');
    assert.notEqual(t.turnFingerprint,original.turnSummaries[i].turnFingerprint);
    assert.equal(t.userSourceLine,2*i+2);
    for(const a of t.userSide.anchors)assert.equal(a.sourceLine,t.userSourceLine);
  }
  assert.equal(computeDeltaSinceTurn(changed,6),null);
  assert.deepEqual(computeDeltaSinceTurn(changed,5).newTurns,[]);
  assert.deepEqual(computeDeltaSinceTurn(changed,1).newTurns,[2,3,4,5]);
  const moved=parse(testRows.map(row=>({...row,step_index:row.step_index+1})));
  assert.equal(moved.turns[0].contentHash,initial.turns[0].contentHash);
  assert.notEqual(moved.turns[0].turnFingerprint,initial.turns[0].turnFingerprint);
  assert.notEqual(single('改动后的提问').turns[0].contentHash,initial.turns[0].contentHash);
}

function checkSearchOccurrences(home) {
  const conversationId=randomUUID();
  const dir=join(home,'brain',conversationId,'.system_generated/logs');
  mkdirSync(dir,{recursive:true});
  const mark='{Tag}', query='{tag}';
  const text='🦦'+'甲'.repeat(15)+mark+'乙'.repeat(21)+'🐢'+query.repeat(49);
  const rows=[
    {...testRows[0],content:text},
    {...testRows[1],content:mark.repeat(50),status:'RUNNING'},
    {...testRows[1],content:'🦦'+query+mark},
    {...testRows[1],content:'结论'+query},
    {...testRows[0],content:'末轮'+mark},
  ];
  const path=join(dir,'transcript_full.jsonl');
  writeFileSync(path,rows.map(r=>JSON.stringify(r)).join('\n'),{mode:0o600,flag:'wx'});
  const service=createRecapService({appDataDir:home,defaultConversationId:conversationId,
    lockDefaultConversation:true,allowModel:false,native:false});
  const {fingerprint}=service.handleIndex({conversationId});
  const find=options=>service.handleOriginal({conversationId,fingerprint,search:query,...options});
  const all=find({}).hits;
  assert.deepEqual(all.map(h=>[h.turnIndex,h.speaker,h.hitCount,h.hitCountCapped,h.hasNext]),[
    [1,'user',50,false,true],[1,'assistant',50,true,true],[2,'user',1,false,false],
  ]);
  assert.equal(all[0].exactQuote,mark);
  assert.equal(all[0].charOffset,17);
  assert.equal(all[0].contextBefore,'…'+'甲'.repeat(15));
  assert.equal(all[0].contextAfter,'乙'.repeat(21)+'…');
  assert.equal(find({matchCase:'1',speaker:'user'}).hits[0].hitCount,49);
  assert.equal(find({matchCase:'1',speaker:'assistant'}).hits[0].hitCount,2);
  const here={turn:'1',speaker:'assistant'};
  for (const [occurrence,block,offset,inner,index] of [
    ['1',0,0,0,1],['2',0,5,1,2],['50',0,245,49,50],
    ['51',1,2,0,51],['52',1,7,0,52],['last',2,2,0,53],
  ]) {
    const {hits}=find({...here,occurrence});
    assert.equal(hits.length,1);
    const [ref]=hits;
    assert.deepEqual([ref.occurrence,ref.hasNext,ref.hitCount,ref.hitCountCapped],[index,index<53,50,true]);
    assert.deepEqual([ref.blockId,ref.charOffset,ref.matchIndex],['T01-A'+block,offset,inner]);
    const resolved=service.handleOriginal({conversationId,...here,blockId:ref.blockId,quote:ref.exactQuote,
      offset:ref.charOffset,blockHash:ref.expectedBlockHash,contextHint:ref.contextHint}).resolution;
    assert(resolved.autoJumpAllowed && resolved.resolvedCharOffset===offset && resolved.resolvedMatchIndex===inner);
    assert(service.handleCopy({conversationId,turn:1,mode:'raw',text:ref.exactQuote,anchor:ref,verifyOnly:true}).verified);
  }
  const missing=find({...here,occurrence:54});
  assert(missing.ok && !missing.hits.length);
  for(const occurrence of [0,-1,1.5,'abc',Number.MAX_SAFE_INTEGER+1])assert(!find({...here,occurrence}).ok);
  assert(!find({occurrence:1}).ok);
  assert(!find({turn:1,occurrence:1}).ok);
  assert(!find({speaker:'assistant',occurrence:1}).ok);
  assert(!find({search:'🦦'.repeat(129)}).ok);
  assert(find({search:'🦦'.repeat(128)}).ok);
  assert(!find({search:'🦦'.slice(0,1)}).ok);
  assert.equal(service.handleHealth().networkCallsMade,0);
}

function checkDecisionQuestions(conversationId) {
  const parse=rows=>parseTranscriptText(rows.map(row=>JSON.stringify(row)).join('\n'),{conversationId});
  const analyze=rows=>new RecapCache().analyze(parse(rows));
  const sequence=(...texts)=>analyze(texts.flatMap((text,i)=>[
    {...testRows[0],step_index:i*2,content:text},
    {...testRows[1],step_index:i*2+1,content:'已记录。'},
  ]));
  const group=(view,key='activeIds')=>view.effectiveDecisionsView[key].map(id=>view.items.find(it=>it.id===id));
  const statements=(view,key)=>group(view,key).map(it=>it.currentStatement);
  const discussion=(view,n)=>{
    const topics=view.items.filter(it=>it.status4D.requirementStatus==='discussion_only');
    assert.equal(topics.length,n);
    for(const topic of topics){
      assert.equal(topic.status4D.executionStatus,'not_applicable');
      assert.equal(topic.status4D.userEndorsementStatus,'unconfirmed_pending');
      assert.deepEqual(topic.evidenceIds,[]);
      assert(topic.anchors.length>0);
      for(const ids of Object.values(view.effectiveDecisionsView)) {
        if(Array.isArray(ids)) assert(!ids.includes(topic.id));
      }
    }
  };
  const five=analyze(testRows);
  discussion(five,7);
  assert.deepEqual(statements(five),['先核查旧版数据的来源。']);
  assert.deepEqual(group(five,'supersededOrRejectedIds'),[]);
  assert.deepEqual(group(five,'pendingConfirmationIds').map(it=>it.origin),['ai_proposal']);
  assert.match(statements(five,'pendingConfirmationIds')[0],/导出 PDF.*尚未经用户确认/);

  // The public walkthrough is also a regression fixture. Append every turn
  // separately to exercise expiration, opposite actions and mixed questions.
  const cache=new RecapCache();
  let view;
  for(let i=0;i<walkthroughRows.length;i+=2) {
    const input=walkthroughRows.slice(0,i+2);
    view=cache.analyze(parse(input));
    const cold=analyze(input);
    for(const key of ['items','effectiveDecisionsView','moduleEvolutionCards']) assert.deepEqual(view[key],cold[key]);
    if(input.length===8) assert(statements(view).some(text=>/CSV.*两位小数/.test(text)));
  }
  assert.equal(view.turnSummaries.length,7);
  discussion(view,8);
  assert.deepEqual(group(view).map(it=>it.introducedAtTurn),[2,3,5,6,7]);
  const active=statements(view);
  assert.match(active[0],/^改用.*SingleFlight/);
  assert.match(active[1],/^确认接入 out_trade_no/);
  assert.match(active[2],/核对慢查询.*不要改生产配置/);
  assert.match(active[3],/^确认.*联合索引.*3 秒/);
  assert.match(active[4],/^发布前再核对.*审计日志$/);
  // Both answers report a successful change. Neither supplies tool evidence.
  const noEvidence=it=>{
    assert.equal(it.kind,'execution_task',it.currentStatement);
    assert.equal(it.status4D.executionStatus,'not_started',it.currentStatement);
    assert.equal(it.status4D.verificationStatus,'unverified',it.currentStatement);
    assert.deepEqual(it.evidenceIds,[]);
  };
  noEvidence(group(view)[1]);
  noEvidence(group(view)[3]);
  assert(!active.some(text=>/[？?]|Redis|CSV|两位小数/.test(text)));
  assert.deepEqual(statements(view,'deferredIds'),['PDF 对账单先暂缓。']);
  assert.deepEqual(statements(view,'expiredTurnScopedIds'),['这一轮只交付 CSV，金额列保留两位小数。']);
  assert.deepEqual(statements(view,'supersededOrRejectedIds'),['同意彻底否决 Redis SETNX 分布式锁方案']);
  const {turns}=parse(walkthroughRows);
  for(const it of view.items) {
    assert(it.anchors.length>0);
    for(const anchor of it.anchors) assert(resolveAnchorLocally(turns,anchor).autoJumpAllowed);
  }
  for(const text of ['回滚修改了吗？','确认过暂缓开发吗','请问是否已批准启动插件研发？','是否验证完成',
    '订单是否支持重放','当前是否允许启动插件研发','此前否决的导出方案，最后复查了吗？',
    '如果批准启动插件研发，能否按期上线？','Was the release approved?']) {
    const q=sequence(text);
    assert.equal(q.items.length,1,text);
    discussion(q,1);
  }
  const mixed=sequence('确认接入服务，验证完成了吗？','可否启用导出，请你先核查成本。');
  assert.deepEqual(statements(mixed),['确认接入服务','请你先核查成本。']);
  noEvidence(group(mixed)[0]);
  discussion(mixed,2);
  for(const text of ['确认采用联合索引方案。','同意保留现有布局。','确认接入方案。','确认不接入外部服务。']) {
    const [choice]=group(sequence(text));
    assert.equal(choice.kind,'design_decision',text);
    assert.equal(choice.status4D.executionStatus,'not_applicable',text);
    assert.equal(choice.status4D.verificationStatus,'not_applicable',text);
  }
  const apply=group(sequence('确认采用联合索引方案。','确认补建联合索引。'));
  assert.equal(apply.length,1);
  noEvidence(apply[0]);
  const withTools=(content,tools,...results)=>group(analyze([
    {...testRows[0],content},
    {...testRows[1],content:'',tool_calls:tools},
    ...results.map(content=>({type:'GENERIC',content})),
    {...testRows[1],content:'已经改好，测试通过。'},
  ].map((row,step_index)=>({...row,step_index}))))[0];
  noEvidence(withTools('确认给查询服务接入缓存。',[{name:'read_file',args:{Path:'cache.ts'}}],
    'Showing lines 1-3'));
  const request='确认修改 index.sql 并补建联合索引。';
  noEvidence(withTools(request,[{name:'write_file',args:{Path:'pool.ts'}}],'Created file pool.ts'));
  const withProof=withTools(request,[{name:'write_file',args:{Path:'index.sql'}},
    {name:'run_command',args:{CommandLine:'npm test -- index.sql'}}],
    'Created file index.sql','Command exited with code 0');
  assert.equal(withProof.status4D.executionStatus,'executed');
  assert.equal(withProof.status4D.verificationStatus,'verified');
  assert.deepEqual(withProof.evidenceIds,['E-T01-01','E-T01-02']);
  const follow=sequence('索引是否已经修改？','请修改联合索引。','联合索引已经验收通过了吗？');
  assert.deepEqual(statements(follow),['请修改联合索引。']);
  assert.equal(group(follow)[0].lastUpdatedAtTurn,2);
  discussion(follow,2);
  const gate=['暂停插件研发。','是否批准启动插件研发？','请核实是否已批准启动插件研发？'];
  const held=sequence(...gate);
  assert(group(held).some(it=>it.holdFamily==='dev_implementation'));
  assert.deepEqual(group(held,'supersededOrRejectedIds'),[]);
  assert.equal(group(held).at(-1).kind,'execution_task');
  const lifted=sequence(...gate,'批准启动插件研发。');
  assert.deepEqual(group(lifted,'supersededOrRejectedIds').map(it=>it.lastUpdatedAtTurn),[4]);
  // A shared authorization can close two holds. Only its anchor object is
  // shared. Appending it must not also append to the original revisions.
  const holds=sequence('暂停插件研发。','暂停侧栏插件研发。','批准启动插件研发。').items
    .filter(it=>it.holdFamily==='dev_implementation');
  assert.equal(holds.length,2);
  assert.notEqual(holds[0].anchors,holds[1].anchors);
  assert.equal(holds[0].anchors[1],holds[1].anchors[1]);
  for(const [i,item] of holds.entries()) {
    assert.deepEqual(item.anchors.map(a=>a.turnIndex),[i+1,3]);
    assert.deepEqual(item.revisionHistory.map(h=>h.anchors.map(a=>a.turnIndex)),[[i+1],[3]]);
  }
  const rejected=['同意支持导出 PDF。','否决导出 PDF。','以前否决过的 PDF 导出复查了吗？'];
  const old=sequence(...rejected,'请复查以前否决过的 PDF 导出。');
  assert.deepEqual(statements(old,'supersededOrRejectedIds'),['否决导出 PDF。']);
  assert.deepEqual(statements(old),['请复查以前否决过的 PDF 导出。']);
  const correction=sequence(...rejected,'不是要砍掉 PDF 导出，还是要保留 PDF 导出。');
  assert.deepEqual(group(correction,'supersededOrRejectedIds'),[]);
  assert.equal(group(correction)[0].revisionHistory.at(-1).changeType,'retroactive_correction');
  // A coordinated clause can revise one item twice at the same position.
  // Keep both revisions, but only the first identical anchor in the item.
  const [layout]=sequence('确认改进导出时的对账单布局。','确认改进 PDF 和 CSV 两种对账单布局。').items;
  assert.equal(layout.revisionHistory.length,3);
  assert.deepEqual(layout.anchors.map(a=>a.turnIndex),[1,2]);
  assert.equal(layout.anchors[1],layout.revisionHistory[1].anchors[0]);
  assert.deepEqual(layout.anchors[1],layout.revisionHistory[2].anchors[0]);
  const [pool]=sequence('确认调整连接池超时。','确认调整连接池超时。确认将连接池上限调整为 40。').items;
  assert.deepEqual(pool.anchors.map(a=>[a.turnIndex,a.charOffset]),[[1,0],[2,0],[2,10]]);
  const restored=sequence('同意支持导出 PDF。','暂缓 PDF 导出。','同意恢复 PDF 导出。');
  assert.deepEqual(statements(restored),['同意恢复 PDF 导出。']);
  assert.deepEqual(group(restored,'deferredIds'),[]);
  assert.equal(group(restored)[0].scope,'item_scoped');
  const keep=sequence('暂缓 PDF 导出。','确认暂不恢复 PDF 导出。');
  assert.deepEqual(statements(keep),[]);
  assert.equal(group(keep,'deferredIds').length,1);

  // Separate files stay separate. A later clause listing them in reverse
  // order still breaks an equal score in favour of the earliest item.
  const revisions = (...texts) => sequence(...texts).items.map(it => it.revisionHistory.map(h => h.atTurn));
  const left = '请修改 left.ts 的菜单。', right = '请修改 right.ts 的菜单。';
  assert.deepEqual(revisions(left,right,'请修改 right.ts 和 left.ts 的菜单。'),[[1,3],[2]]);
  // A revision can add a filename. A title without a filename must remain
  // eligible even after the current statement mentions a concrete file.
  assert.deepEqual(revisions(left,'请将 left.ts 的菜单改为 nav.ts 的弹窗。','请修改 nav.ts 的弹窗。'),[[1,2,3]]);
  assert.deepEqual(revisions('请调整菜单颜色。','请调整 left.ts 的菜单颜色。','请修改 right.ts 的菜单颜色。'),[[1,2,3]]);
  assert.deepEqual(revisions('请修改 left.ts 的菜单颜色。','请调整菜单颜色。','请调整 right.ts 的菜单颜色。'),[[1,2],[3]]);
}

// Compare the exact large HTTP body against the service's own JSON,
// including cache metadata, Unicode, the final partial group and the delta.
async function checkLargeRecap(home) {
  const conversationId = randomUUID();
  const rows = Array.from({length:514}, (_, step_index) => ({...testRows[step_index % testRows.length],step_index}));
  rows[63].content = '核对 🦦 与中文。\n原句 "42"。';
  const parsed = parseTranscriptText(rows.map(row => JSON.stringify(row)).join('\n'), {conversationId});
  assert.equal(parsed.turns.length,257);
  const server = await startStandaloneServer({
    appDataDir:home, defaultConversationId:conversationId, offlineReader:true,
    snapshot:{...parsed,ok:true,state:'ready'},
  });
  try {
    const params = {conversationId,sinceTurn:255};
    const request = () => fetch(server.baseUrl+'/api/recap', {
      method:'POST', headers:{Origin:server.baseUrl,'Content-Type':'application/json'},
      body:JSON.stringify(params), signal:AbortSignal.timeout(15000), redirect:'error',
    });
    const first = await request();
    assert.equal(first.status,200);
    assert.equal(first.headers.get('cache-control'),'no-store');
    const initial = await first.json();
    assert.deepEqual(initial.deltaSinceBookmark.newTurns,[256,257]);
    assert.equal(initial.recap.cacheMeta.refreshMode,'full_build');
    assert.equal(initial.recap.networkCallsMade,0);
    const partial = await request();
    await partial.body.cancel();
    const expected = JSON.stringify(server.service.handleRecap(params));
    const retry = await request();
    assert.equal(retry.status,200);
    assert((await retry.text()) === expected,'Large recap differs from the cached service response');
  } finally {
    await server.close();
  }
}

function checkDecisionAppend(conversationId) {
  const rows=[
    {...testRows[0],content:'请修改 index.sql 文件并实现联合索引。'},
    {...testRows[1],content:'',tool_calls:[{name:'write_file',args:{Path:'index.sql'}}]},
    {type:'GENERIC',content:'Created file index.sql'},
    {...testRows[1],content:'已加入联合索引。'},
    {...testRows[0],content:'暂缓修改 index.sql 文件和联合索引。'},
    {...testRows[1],content:'已暂停。'},
    ...testRows,
  ].map((row,step_index)=>({...row,step_index}));
  const cache=new RecapCache();
  const check=(input,mode)=>{
    const parsed=parseTranscriptText(input.map(r=>JSON.stringify(r)).join('\n'),{conversationId});
    const warm=cache.analyze(parsed),cold=new RecapCache().analyze(parsed);
    assert.equal(warm.cacheMeta.refreshMode,mode);
    for (const key of ['turnSummaries','items','effectiveDecisionsView','moduleEvolutionCards']) {
      assert.deepEqual(warm[key],cold[key],mode+' '+key);
    }
    return warm;
  };
  const original=check(rows.slice(0,4),'full_build'),saved=structuredClone(original);
  const deferred=check(rows.slice(0,6),'incremental_append');
  assert.equal(deferred.items[0].status4D.requirementStatus,'deferred');
  assert.equal(deferred.items[0].status4D.executionStatus,'executed');
  assert.deepEqual(deferred.items[0].evidenceIds,['E-T01-01']);
  assert.deepEqual(computeDeltaSinceTurn(deferred,1).changedItemIds,[original.items[0].id]);
  assert.deepEqual(original,saved,'later decisions must not mutate prior snapshots');
  assert.notEqual(deferred.items[0].anchors,original.items[0].anchors);
  assert.notEqual(deferred.items[0].anchors[0],original.items[0].anchors[0]);
  assert.equal(deferred.items[0].anchors[0],deferred.items[0].revisionHistory[0].anchors[0]);
  check(rows,'incremental_append');
  const restored=check(rows.slice(0,4),'truncated_rollback');
  assert.deepEqual(restored.items,original.items);
  const fork=structuredClone(rows);
  fork[2].status='ERROR';
  const changed=check(fork,'fork_or_edit_rebuild');
  assert.equal(changed.cacheMeta.divergedAtTurn,1);
  assert.deepEqual(changed.items[0].evidenceIds,[]);
  check(fork,'cached_unchanged');
}

function checkTranscriptEncoding(home) {
  const id=randomUUID(),dir=join(home,'brain',id,'.system_generated','logs');
  mkdirSync(dir,{recursive:true});
  const service=createRecapService({appDataDir:home,defaultConversationId:id,
    lockDefaultConversation:true,allowModel:false,native:false});
  const line=(row,content)=>JSON.stringify({...row,content})+'\r\n';
  const first=Buffer.from('\ufeff'+line(walkthroughRows[0],'正常文本中可以出现 \ufffd 和转义的 \0。'));
  const reply=Buffer.from(line(walkthroughRows[1],'请保留 🖨 和原句。'));
  const at=reply.indexOf(Buffer.from('🖨'));
  assert(at>0);
  for (const name of ['transcript.jsonl','transcript_full.jsonl']) {
    const file=join(dir,name);
    const replace=bytes=>writeFileSync(file,bytes,{mode:0o600});
    replace(first);
    const question=service.handleRecap();
    assert.equal(question.recap.stats.turnCount,1);
    assert.equal(question.recap.stats.malformedLines,0);
    assert(question.recap.turnSummaries[0].userSide.medium.includes('\ufffd'));
    for (const bytes of [1,2,3]) {
      replace(Buffer.concat([first,reply.subarray(0,at+bytes)]));
      const partial=service.handleRecap();
      assert(partial.ok && partial.recap.hasRunningTurn);
      assert.equal(partial.recap.stats.malformedLines,1);
      assert(partial.recap.warnings.some(s=>s.includes('跳过 1 行')));
      assert.equal(partial.recap.turnSummaries[0].contentHash,question.recap.turnSummaries[0].contentHash);
    }
    const good=Buffer.concat([first,reply]);
    const missing=Buffer.concat([good.subarray(0,first.length+at+3),good.subarray(first.length+at+4)]);
    assert.equal(Buffer.byteLength(missing.toString('utf8')),missing.length);
    for(const bytes of [missing,Buffer.concat([first,Buffer.from([0xff])]),Buffer.from('{"type":"USER_INPUT"}','utf16le')]){
      replace(bytes);
      for(const result of [service.handleIndex({etag:question.recap.fingerprint}),service.handleRecap(),service.handleOriginal({turn:1})]){
        assert.equal(result.ok,false);
        assert.equal(result.state,'invalid_encoding');
        assert.match(result.error,/UTF-8/);
        assert(!JSON.stringify(result).includes(dir));
      }
      const copy=service.handleCopy({turn:1,mode:'raw',text:'正常文本',verifyOnly:true});
      assert(!copy.ok && copy.state==='stale');
      assert(readFileSync(file).equals(bytes));
    }
    replace(good);
    const ready=service.handleRecap();
    assert(ready.ok && !ready.recap.hasRunningTurn);
    assert.equal(ready.recap.stats.malformedLines,0);
    assert.equal(service.handleOriginal({search:'🖨',fingerprint:ready.recap.fingerprint}).hits[0].turnIndex,1);
    assert(service.handleIndex({etag:ready.recap.fingerprint}).statOnlyHit);
    assert(readFileSync(file).equals(good));
  }
}

const readJSON=path=>JSON.parse(readFileSync(new URL('../plugin/'+path,import.meta.url),'utf8'));
const {version}=readJSON('plugin.json');
assert.equal(readJSON('sidecars/recap_pane/package.json').version,version);
const home=mkdtempSync(join(tmpdir(),'recap-check-'));
try {
  const conversationId=randomUUID();
  // Exercise only the local target filter. No desktop or HTTP calls.
  for(const dir of ['/Applications',join(homedir(),'Applications')]){
    for(const channel of ['',' Beta',' Canary',' Next',' Insiders']){
      for(const binary of ['Antigravity','Electron']){
        const app='Antigravity'+channel+'.app/Contents/MacOS/'+binary;
        assert(isTrustedAntigravityExecutable(dir+'/'+app));
        for(const prefix of ['', '-copy/', '/Other/', '/../', '//'])
          assert(!isTrustedAntigravityExecutable(dir+prefix+app));
      }
    }
    for(const suffix of ['Antigravity Helper','Antigravity/other','Electron Canary'])
      assert(!isTrustedAntigravityExecutable(dir+'/Antigravity.app/Contents/MacOS/'+suffix));
  }
  const target={id:randomUUID().replaceAll('-',''),type:'page',title:'Antigravity',
    url:'http://127.0.0.1:4321/c/'+conversationId};
  assert(eligibleWindow(target));
  assert(!eligibleWindow({...target,type:'iframe'}));
  assert(!eligibleWindow({...target,title:'SSH: remote'}));
  assert(!eligibleWindow({...target,url:target.url.replace('127.0.0.1','recap.invalid')}));
  assert(!eligibleWindow({...target,url:target.url.replace('/c/','/other/')}));
  const log=join(home,'brain',conversationId,'.system_generated','logs');
  mkdirSync(log,{recursive:true});
  const file=join(log,'transcript_full.jsonl');
  const raw=testRows.map(row=>JSON.stringify(row)).join('\n')+'\n';
  writeFileSync(file,raw,{mode:0o600,flag:'wx'});
  if(process.platform!=='win32') {
    const alias=randomUUID(),other=randomUUID();
    symlinkSync(conversationId,join(home,'brain',alias));
    assert.equal(resolveTranscriptFiles(home,alias).reason,'symlink_escape_blocked');
    const extra=join(home,'brain',other,'.system_generated','logs');
    mkdirSync(extra,{recursive:true});
    const linked=join(extra,'transcript_full.jsonl');
    symlinkSync(file,linked);
    assert.equal(resolveTranscriptFiles(home,other).transcript,null);
    rmSync(linked);
    linkSync(file,linked);
    assert.equal(resolveTranscriptFiles(home,other).transcript,null);
    rmSync(linked);
    assert.equal(resolveTranscriptFiles(home,conversationId).hasFullLog,true);
  }
  const service=createRecapService({appDataDir:home,defaultConversationId:conversationId,
    lockDefaultConversation:true,allowModel:false,native:false});
  assert.equal(service.handleHealth().version,version);
  assert(!service.handleHealth().inferenceEnabled);
  assert(!service.handleRecap({conversationId:randomUUID()}).ok);
  const view=service.handleRecap({conversationId});
  assert(view.ok&&view.state==='ready');
  assert.equal(view.recap.stats.turnCount,5);
  assert.equal(view.recap.turnSummaries.length,5);
  const {fingerprint}=view.recap;
  const poll=()=>service.handleIndex({conversationId,etag:fingerprint});
  assert.equal(poll().statOnlyHit,true);
  // Identical conversation IDs in independent data directories need independent cache slots.
  const otherHome=join(home,'second');
  const otherLog=join(otherHome,'brain',conversationId,'.system_generated','logs');
  mkdirSync(otherLog,{recursive:true});
  writeFileSync(join(otherLog,'transcript.jsonl'),raw,{mode:0o600,flag:'wx'});
  const otherService=createRecapService({appDataDir:otherHome,defaultConversationId:conversationId});
  const compact=otherService.handleIndex({conversationId,etag:fingerprint});
  assert(compact.ok && !compact.unchanged && compact.fingerprint!==fingerprint);
  assert.equal(otherService.handleIndex({conversationId,etag:compact.fingerprint}).statOnlyHit,true);
  assert.equal(poll().statOnlyHit,true);
  writeFileSync(join(otherLog,'transcript_full.jsonl'),raw,{mode:0o600,flag:'wx'});
  const full=otherService.handleIndex({conversationId,etag:compact.fingerprint});
  assert(full.ok && !full.unchanged && full.fingerprint===fingerprint);
  checkToolResults(conversationId);
  checkPendingChecks(conversationId);
  checkSourceBoundaries(conversationId);
  checkSearchOccurrences(home);
  checkTranscriptEncoding(home);
  checkDecisionQuestions(conversationId);
  checkDecisionAppend(conversationId);
  await checkLargeRecap(home);
  const search={conversationId,fingerprint,search:'240 毫秒'};
  const original=service.handleOriginal(search);
  assert.equal(original.hits.length,1);
  const hit=original.hits[0];
  assert.equal(hit.turnIndex,2);
  assert.equal(hit.speaker,'assistant');
  for (const native of [false,true]) {
    let writes=0;
    const offline=createRecapService({appDataDir:home,defaultConversationId:conversationId,lockDefaultConversation:true,
      offlineReader:true,native,clipboardWriter(){writes++;return {ok:true};}});
    const request={conversationId,turn:hit.turnIndex,mode:'raw',text:hit.exactQuote,anchor:hit};
    assert(offline.handleCopy({...request,verifyOnly:true}).verified);
    assert.equal(offline.handleCopy({...request,anchor:{...hit, resolvedCharOffset:hit.charOffset+1}}).state,'stale');
    assert.equal(offline.handleCopy(request).error,'browser_copy_only');
    assert.equal(writes,0);
  }
  assert.equal(hit.hitCount,1);
  assert(typeof hit.contextBefore==='string' && typeof hit.contextAfter==='string' &&
    (hit.contextBefore+hit.exactQuote+hit.contextAfter).includes('240 毫秒'));
  const compat=service.handleCompat({conversationId});
  assert(compat.ok && compat.version===version && compat.nodeOk && compat.storageReady);
  const compatJson=JSON.stringify(compat);
  assert(!compatJson.includes(home) && !compatJson.includes(conversationId));
  // Forward-compatibility checks for Antigravity updates & model CLI output variants.
  assert(isValidConversationId('v3/cloud/user@org/hint-1/leaf_01'));
  assert(!isValidConversationId('v3/cloud/../leaf'));
  assert.equal(parseModels('[{"id":"m-1","label":"Model One"}]')[0]?.id,'m-1');
  assert.equal(parseModels('MODEL   LABEL\nm-2   Model Two\n')[0]?.id,'m-2');
  assert.deepEqual(parseModelAnswer('```json\n{"ok":true}\n```\n```json\n{"ok":true}\n```'),{ok:true});
  const expanded=expandSummary({turn:'2',pairs:[{u:'1',q:'问',s:'answered',a:'答',e:['1','1','1','1']}]},
    {turn:2,u:{1:'原问'},a:{1:'原答'}});
  assert.equal(expanded?.turn,2);
  assert.equal(expanded?.pairs.length,1);
  assert.equal(expanded?.pairs[0].evidence.length,3);
  const rc=new RecapCache();
  const parsedTwo=parseTranscriptText(testRows.slice(0,4).map(r=>JSON.stringify(r)).join('\n'),{conversationId,logSource:'transcript_compact_fallback'});
  rc.analyze(parsedTwo);
  const upgraded=rc.analyze({...parsedTwo,logSource:'transcript_full',fingerprint:'upgraded-fp'});
  assert.equal(upgraded.cacheMeta.refreshMode,'metadata_refresh');
  assert.equal(upgraded.cacheMeta.divergedAtTurn,null);
  const truncated=rc.analyze(parseTranscriptText(testRows.slice(0,2).map(r=>JSON.stringify(r)).join('\n'),{conversationId}));
  assert.equal(truncated.cacheMeta.refreshMode,'truncated_rollback');
  assert.equal(truncated.cacheMeta.divergedAtTurn,null);
  const request={conversationId,turn:hit.turnIndex,speaker:hit.speaker,blockId:hit.blockId,
    quote:hit.exactQuote,offset:hit.charOffset,blockHash:hit.expectedBlockHash};
  const exact=service.handleOriginal(request);
  assert(exact.resolution.autoJumpAllowed);
  assert.equal(exact.resolution.resolvedCharOffset,hit.charOffset);
  const local=await service.handleAssist({conversationId,fingerprint,action:'local',query:'索引'});
  assert(local.ok&&local.hits.some(x=>x.anchor.turnIndex===2));
  const {turns}=parseTranscriptText(raw,{conversationId});
  assert(promptForJump(turns,turns[1]).promptUnique);
  assert.deepEqual(promptForJump([...turns,structuredClone(turns[1])],turns[1]),{promptUnique:false,prompt:''});
  assert.equal(readFileSync(file,'utf8'),raw);
  writeFileSync(file,raw.replace('240 毫秒','241 毫秒'));
  const changed=poll();
  assert(changed.ok && !changed.unchanged && changed.fingerprint!==fingerprint);
  assert.equal(service.handleIndex({conversationId,etag:changed.fingerprint}).statOnlyHit,true);
  assert(!service.handleOriginal(search).ok);
  assert.equal(service.handleOriginal(request).resolution.status,'stale_source_edited');
  assert.equal(service.handleHealth().networkCallsMade,0);
  console.log('✓ '+version+' 离线复盘、工具结果归属、日志缓存刷新、决定增量与回滚、本机窗口范围、跨会话隔离、原文与本地搜索、50+ 逐处定位、Unicode、重复提问、过期引用、模型请求 0');
} finally {
  rmSync(home,{recursive:true,force:true});
}
