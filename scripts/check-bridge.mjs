import assert from 'node:assert/strict';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtempSync, rmSync, readdirSync, statSync} from 'node:fs';
import {createRecapReceiver} from '../plugin/bridge/receiver.mjs';
import {navigationAddress,jumpAtSource} from '../plugin/bridge/navigation.mjs';
import {RecapIntelligence,inferenceModel} from '../plugin/sidecars/recap_pane/lib/intelligence.mjs';
import {parseTranscriptText} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {RecapCache} from '../plugin/sidecars/recap_pane/lib/analyzer.mjs';
import {testRows} from './recap-cases.mjs';
import {agyStats} from '../plugin/sidecars/recap_pane/lib/agy.mjs';
const cid = 'aabbccddeeff';
const temp = mkdtempSync(resolve(dirname(fileURLToPath(import.meta.url)),'../.socket-test-'));
const receive = createRecapReceiver(navigationAddress);
const {dir} = navigationAddress(temp,cid,'deadbeef');
try {
  assert.equal(statSync(dir).mode & 0o777,0o700);
  for (const level of ['model','quote','fragment','turn','message']) {
    const op=level==='model'?'model':'jump';
    const next = receive(temp, 'primary', {method:'recap.next',conversationId:cid});
    const target = {op,step:0,quote:'恢复对话',speaker:'assistant'};
    const wait = jumpAtSource(temp,cid,target);
    const {job} = await next;
    assert.equal(job.op,op);
    assert.equal(job.step,0);
    assert(!Object.hasOwn(job,'conversationId'));
    const ack = {method:'recap.ack',nonce:job.nonce,level,model:'Model label'};
    assert(!(await receive(temp,'different',ack)).ok);
    assert((await receive(temp,'primary',ack)).ok);
    assert(!(await receive(temp,'primary',ack)).ok);
    const result = await wait;
    assert(result.ok);
    assert.equal(op === 'model'?result.model:result.level,op === 'model'?'Model label':level);
  }
  const pane = new RecapIntelligence(temp,{native:true,allowModel:false});
  const transcript={ok:true,...parseTranscriptText(testRows.map(r=>JSON.stringify(r)).join('\n'),{conversationId:cid})};
  const indexed=new RecapCache().analyze(transcript).turnSummaries[1].aiSide.keywordAnchors;
  const pick=indexed.find(item=>item.label==='中位耗时');
  assert(pick && pick.anchor.exactQuote.includes(pick.label));
  const jump=anchor=>pane.handle(transcript,{action:'jump',anchor,fingerprint:transcript.fingerprint});
  for (const keyword of [pick.label,undefined]) {
    const task=jump({...pick.anchor,...(keyword?{keyword}:{})});
    const {job}=await receive(temp,'primary',{method:'recap.next',conversationId:cid});
    assert.equal(job.op,'jump');
    assert.equal(job.quote,pick.anchor.exactQuote);
    assert.equal(job.keyword,keyword);
    assert.equal(job.turnIndex,2);
    assert.equal(job.speaker,'assistant');
    assert((await receive(temp,'primary',{method:'recap.ack',nonce:job.nonce,level:'quote'})).ok);
    assert.equal((await task).level,'quote');
  }
  for(const keyword of ['',' ','不在引用中的词','a'.repeat(81),null,42,['中位耗时']]) {
    const response=await jump({...pick.anchor,keyword});
    assert(!response.ok && response.message.includes('关键词'));
  }
  assert(!(await jump({...pick.anchor,keyword:pick.label,expectedBlockHash:'stale'})).ok);
  assert(!Object.hasOwn(pick.anchor,'keyword'));
  console.log('✓ 点击的关键词和整句共同抵达主窗口，非关键词入口不串词，错词与过期引用不定位');
  const model={id:transcript.latestModel,label:'Gemini Neon (XHigh)'};
  pane.last.set(model.id,model);
  const action=name=>pane.handle(transcript,{action:name,model:'follow',fingerprint:transcript.fingerprint});
  async function conflict(task) {
    const next=receive(temp,'primary',{method:'recap.next',conversationId:cid});
    const {job}=await next;
    assert.equal(job.op,'model');
    assert((await receive(temp,'primary',{method:'recap.ack',nonce:job.nonce,level:'ambiguous'})).ok);
    return task;
  }
  const current=await conflict(action('current'));
  assert(current.ambiguous && !current.live && current.latest===model.id);
  const cached=await conflict(action('cached'));
  assert(cached.ok && !cached.model && !cached.entries.length);
  await assert.rejects(conflict(inferenceModel([model],'follow',model.id,()=>pane.live(transcript))),/主窗口.*一个窗口/);
  assert.equal((await inferenceModel([model],model.id,model.id,()=>pane.live(transcript))).source,'manual');
  assert.equal(agyStats.requests,0);
  console.log('✓ 多窗歧义阻止跟随、历史回退和错模型缓存，保留手选，模型推理 0');
  const stop = new AbortController();
  const task = jumpAtSource(temp,cid,{op:'model'},stop.signal);
  stop.abort();
  assert(!(await task).ok);
  await new Promise(r=>setTimeout(r,25));
  assert.deepEqual(readdirSync(dir),[]);
  console.log('✓ Local socket • current model • step zero • cross-window and replay refused • abort • cleanup');
} finally {
  if (!dir.startsWith(temp) && readdirSync(dir).length===0) rmSync(dir,{recursive:true});
  rmSync(temp,{recursive:true});
}
