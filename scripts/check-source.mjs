#!/usr/bin/env node
// Offline service smoke test. Only the bundled examples enter a fresh home.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {testRows} from './recap-cases.mjs';
import {eligibleWindow} from '../plugin/bridge/host.mjs';
import {createRecapService} from '../plugin/sidecars/recap_pane/main.mjs';
import {promptForJump} from '../plugin/sidecars/recap_pane/lib/intelligence.mjs';
import {parseTranscriptText} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {resolveTranscriptFiles} from '../plugin/sidecars/recap_pane/lib/paths.mjs';

const readJSON=path=>JSON.parse(readFileSync(new URL('../plugin/'+path,import.meta.url),'utf8'));
const {version}=readJSON('plugin.json');
assert.equal(readJSON('sidecars/recap_pane/package.json').version,version);
const home=mkdtempSync(join(tmpdir(),'recap-check-'));
try {
  const conversationId=randomUUID();
  // Exercise only the local target filter. No desktop or HTTP calls.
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
  const search={conversationId,fingerprint,search:'240 毫秒'};
  const original=service.handleOriginal(search);
  assert.equal(original.hits.length,1);
  const hit=original.hits[0];
  assert.equal(hit.turnIndex,2);
  assert.equal(hit.speaker,'assistant');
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
  assert(!service.handleOriginal(search).ok);
  assert.equal(service.handleOriginal(request).resolution.status,'stale_source_edited');
  assert.equal(service.handleHealth().networkCallsMade,0);
  console.log('✓ '+version+' 离线复盘、本机窗口范围、跨会话隔离、原文和本地搜索、重复提问、过期引用、模型请求 0');
} finally {
  rmSync(home,{recursive:true,force:true});
}
