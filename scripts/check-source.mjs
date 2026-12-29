#!/usr/bin/env node
// Offline service smoke test. Only the bundled examples enter a fresh home.
// Note: O_NOFOLLOW & symlink_escape_blocked policy -> .agents/notes/implemented/privacy/2026-12-29-safe-transcript-reads-and-balanced-redaction.md
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {testRows} from './recap-cases.mjs';
import {eligibleWindow,isTrustedAntigravityExecutable} from '../plugin/bridge/host.mjs';
import {createRecapService} from '../plugin/sidecars/recap_pane/main.mjs';
import {promptForJump,expandSummary} from '../plugin/sidecars/recap_pane/lib/intelligence.mjs';
import {parseTranscriptText} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {isValidConversationId,resolveTranscriptFiles} from '../plugin/sidecars/recap_pane/lib/paths.mjs';
import {parseModelAnswer,parseModels} from '../plugin/sidecars/recap_pane/lib/agy.mjs';
import {RecapCache} from '../plugin/sidecars/recap_pane/lib/analyzer.mjs';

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
  const search={conversationId,fingerprint,search:'240 毫秒'};
  const original=service.handleOriginal(search);
  assert.equal(original.hits.length,1);
  const hit=original.hits[0];
  assert.equal(hit.turnIndex,2);
  assert.equal(hit.speaker,'assistant');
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
  console.log('✓ '+version+' 离线复盘、工具结果归属、日志缓存刷新、本机窗口范围、跨会话隔离、原文和本地搜索、重复提问、过期引用、模型请求 0');
} finally {
  rmSync(home,{recursive:true,force:true});
}
