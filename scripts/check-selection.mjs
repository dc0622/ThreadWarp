#!/usr/bin/env node
// Synthetic transcript, real selection socket, cache, and production UI logic.
// No browser, CLI, model, account, network ports, or saved user preferences.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync,realpathSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {requests,testRows} from './recap-cases.mjs';
import {createRecapReceiver} from '../plugin/bridge/receiver.mjs';
import {navigationAddress} from '../plugin/bridge/navigation.mjs';
import {loadConversationTranscript} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {RecapCache} from '../plugin/sidecars/recap_pane/lib/analyzer.mjs';
import {RecapIntelligence,summaryBatches,summaryResults} from '../plugin/sidecars/recap_pane/lib/intelligence.mjs';
import {agyStats,modelKey,parseModels} from '../plugin/sidecars/recap_pane/lib/agy.mjs';
import {createRecapService} from '../plugin/sidecars/recap_pane/main.mjs';

const read=name=>readFileSync(new URL('../plugin/sidecars/recap_pane/web/'+name,import.meta.url),'utf8');
const app=read('app.js');
function section(from,to){
  const start=app.indexOf(from),end=app.indexOf(to,start+1);
  assert(start>=0 && end>start,from);
  return app.slice(start,end);
}
// Store the fields used by renderTools on the IDs from the actual template.
// This checks rendered labels, visibility and card markup, not pixel layout.
const nodes=new Map();
for(const [,id] of read('index.html').matchAll(/\bid="([^"]+)"/g)){
  const children=new Map(),classes=new Set(),attributes=new Map();
  nodes.set(id,{id,options:[],classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);}},
    setAttribute(name,value){attributes.set(name,String(value));},
    getAttribute(name){return attributes.get(name)??null;},
    querySelector(key){if(!children.has(key))children.set(key,{});return children.get(key);},
    getElementsByClassName(){return [];},prepend(item){this.options.unshift(item);},
    replaceChildren(...items){this.options=items;}});
}
const element=id=>{assert(nodes.has(id),id);return nodes.get(id);};
const document={hidden:false,getElementById:element,querySelectorAll(){return [];}};
const cid=randomUUID();
const calls=[];
let hold;
async function until(test,label,limit=1750){
  const end=Date.now()+limit;
  while(Date.now()<end){if(test())return;await wait(5);}
  throw Error('Selection check timed out: '+label);
}
async function check(root,firstOpen=false){
  const logs=join(root,'brain',cid,'.system_generated','logs');
  mkdirSync(logs,{recursive:true});
  const rows=testRows.slice(4,6);
  writeFileSync(join(logs,'transcript_full.jsonl'),rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
  const parsed=loadConversationTranscript(root,cid);
  assert(parsed.ok);
  const recap=new RecapCache().analyze(parsed);
  const [ask,answer]=requests[2],batch=summaryBatches(parsed.turns)[0];
  const entries=summaryResults(parsed.turns,[batch]).commit(batch,{turns:[{turn:1,pairs:[
    {ask,answer,status:'answered',uQuote:ask,evidence:[{quote:answer}]}
  ]}]});
  assert.equal(entries.length,1);
  assert.equal(entries[0].partial,false);
  const service=new RecapIntelligence(root,{allowModel:false,native:true});
  const catalog=parseModels('fast-high\tFast (High)\nfast-low\tFast Low');
  const [high,low]=catalog;
  for(const model of catalog){
    service.last.set(model.id,model);
    service.cacheSummaries(parsed,model.id,0,0,entries);
  }
  // Test the production native response shape through the real service.
  // Only the synthetic selection socket above is used for model reads.
  const address=navigationAddress(root,cid,'00000000');
  let listening=false,modelReplies=0,pauseRead;
  const desktop={status:id=>({available:listening && existsSync(address.dir),connected:id===cid && listening && modelReplies>0}),
    async renew(){assert(existsSync(address.dir));}};
  const nativeService=createRecapService({appDataDir:root,native:true,desktop,allowModel:false});
  const sidecar={conversationId:cid,async fetch(route,{body}){
    const params=JSON.parse(body);
    assert.equal(route,'/api/assist');
    assert.equal(params.conversationId,cid);
    calls.push(params.action);
    assert(['current','cached'].includes(params.action));
    const result=(firstOpen==='reopen' && params.action==='current')?
      await nativeService.handleAssist(params):await service.handle(parsed,params);
    if(params.action==='current' && pauseRead){
      const held=pauseRead;
      pauseRead=null;
      held.ready.resolve(result);
      await held.release.promise;
    }
    if(params.action==='cached' && hold){
      const gate=hold;
      hold=null;
      gate.ready.resolve(result);
      await gate.resume.promise;
    }
    return Response.json(result);
  }};
  const context={window:{sidecar},document,modelKey,DOMException,recap,AbortController,setTimeout,clearTimeout,
    Option:class {constructor(label,value){this.label=label;this.value=value;}}};
  const ui=vm.runInNewContext([
    section('const $ =','const CHANGE_LABEL'),section('function readBoundConversationId','const urlFlags'),
    section('const state =','function writeBookmarkRecord'),section('const contains =','function renderBanners'),
    read('features.js'),read('conversation.js'),
    'state.recap=recap;state.boundConvId=readBoundConversationId();',
    'function render(){renderTools();$("content").innerHTML=renderChatView();}',
    '({smart,render,afterRecap,syncLive,setLiveModel,fetchCached,quickTarget,chooseModel,clearFeatures,pauseLive})'
  ].join('\n'),context);
  const {smart}=ui;
  const receive=createRecapReceiver(navigationAddress);
  async function select(label){
    const {job}=await receive(root,'fixture',{method:'recap.next',conversationId:cid});
    assert.equal(job?.op,'model');
    const level=label===null?'ambiguous':'model';
    const ack=await receive(root,'fixture',{method:'recap.ack',nonce:job.nonce,level,model:label});
    assert(ack.ok);
    modelReplies++;
  }
  const modelShown=model=>smart.pairs.size===1 && smart.entriesModel?.id===model.id &&
    element('content').innerHTML.includes('AI 复盘');
  const local=()=>!smart.pairs.size && !smart.entriesModel && !element('content').innerHTML.includes('source-tag');
  async function transition(label,model,reload=true){
    ui.syncLive();
    await select(label);
    if(label==='')await select('');
    if(model && reload)await select(label);
    await until(()=>!smart.livePending && (model?modelShown(model):local()),label||'unavailable');
  }

  ui.render();
  assert.equal(element('search-input').getAttribute('aria-describedby'),'search-guide search-usage');
  assert.match(element('search-usage').textContent,/搜索词.*整段会话.*问答.*进度.*账号额度/);
  const start=calls.length;
  ui.afterRecap();
  assert.deepEqual(calls.slice(start),['current']);
  if(firstOpen==='reopen') {
    const checking=()=>{
      assert.doesNotMatch(element('model-label').textContent,/手选|仅参考|最近回复/);
      assert.match(element('model-label').textContent,/正在识别/);
      assert(!smart.liveChecked && !smart.live && local());
      assert(element('quick-row').hidden);
    };
    // A pane can be ready before its parent window starts listening.
    await wait(60);
    checking();
    listening=true;
    await select(high.label);
    await select(high.label);
    await until(()=>modelShown(high),'window appears after first open');
    assert.equal(smart.live,high.label);
    assert.equal(calls.slice(start).filter(a=>a==='cached').length,1);
    const close=()=>{document.hidden=true;ui.pauseLive();checking();};
    const open=()=>{document.hidden=false;ui.syncLive();checking();};
    const heldRead=()=>pauseRead={ready:Promise.withResolvers(),release:Promise.withResolvers()};
    const highSearch=await service.handle(parsed,{action:'local',query:'侧边栏',fingerprint:parsed.fingerprint});
    assert(highSearch.ok && highSearch.hits.length);
    smart.results={hits:highSearch.hits,query:'侧边栏',model:high};
    close();
    assert(!smart.results);
    open();
    await select(high.label);
    await select(high.label);
    await until(()=>smart.entriesModel?.id===high.id && smart.pairs.size===1 &&
      element('content').innerHTML.includes('class="matches"'),'restore search for same model after re-opening');
    assert.equal(smart.results.hits,highSearch.hits);
    // Hold a successful real read until a different window has already won.
    const old=heldRead();
    ui.syncLive();
    await select(high.label);
    assert.equal((await old.ready.promise).live,high.label);
    close();
    open();
    await select(low.label);
    await select(low.label);
    await until(()=>modelShown(low),'new selection after hidden read');
    old.release.resolve();
    await wait(30);
    assert(modelShown(low) && !smart.results && !smart.pausedSearch);
    assert.equal(smart.live,low.label);
    assert.doesNotMatch(element('model-label').textContent,/High|参考/);
    // Retry the empty selector while mounted. Neither a partial model nor
    // a guessed historical model may be used before the live model arrives.
    close();open();
    await select('');await select('');
    await wait(30);checking();
    await select(high.label);await select(high.label);
    await until(()=>modelShown(high),'empty native selector recovered');
    // Two windows are not a temporary absence. Stop immediately and offer
    // an explicit manual model without scheduling another read.
    close();open();
    await select(null);
    await until(()=>!smart.livePending,'ambiguous native selector');
    assert(local() && smart.ambiguous && element('model-label').textContent.includes('多个窗口'));
    // A permanently absent desktop must not keep the model selector waiting.
    listening=false;close();open();
    const missing=calls.length;
    await until(()=>!smart.livePending,'desktop unavailable',3200);
    assert.equal(calls.length-missing,2);
    assert.match(element('model-label').textContent,/手选.*最近回复.*仅参考/);
    assert(!element('connection-help').hidden);
    assert.match(element('connection-help').textContent,/启动增强模式/);
    assert(local());
    // Confirm that even a fetch transport which ignores abort cannot
    // overwrite a later manual selection or leave the panel locked.
    listening=true;close();open();
    const timed=heldRead();
    await select(high.label);
    assert.equal((await timed.ready.promise).live,high.label);
    await until(()=>!smart.livePending,'selection deadline',9800);
    assert.match(element('model-label').textContent,/手选/);
    assert(local());
    smart.list=catalog;
    ui.chooseModel(low.id);
    await until(()=>modelShown(low),'manual selection after timeout');
    timed.release.resolve();
    await wait(25);
    assert.equal(smart.model,low.id);
    assert(modelShown(low));
    ui.chooseModel('follow');
    checking();
    assert.match(element('models-status').textContent,/正在识别/);
    await select(high.label);await select(high.label);
    await until(()=>modelShown(high),'follow after timeout');
    smart.local=true;
    for(const label of ['Fast (XHigh)','Fast 极高','Fast (High)','Fast 低']){
      high.label=label;
      ui.setLiveModel(label);
      ui.render();
      const note=element('quick-note').textContent;
      assert.match(note,/使用账号额度/);
      assert.equal(note.includes('数分钟'),/XHigh|极高/.test(label));
    }
    smart.local=false;
    const stale=heldRead();
    ui.syncLive();
    await select(low.label);
    assert.equal((await stale.ready.promise).live,low.label);
    ui.clearFeatures();ui.render();
    stale.release.resolve();
    await wait(25);
    checking();
    assert(!smart.livePending && !smart.desktop && !smart.list.length);
    assert.equal(agyStats.requests,0);
    return;
  }
  if(firstOpen) {
    await select(high.label);
    await select(high.label);
    await until(()=>modelShown(high),'first open');
    assert.deepEqual(calls.slice(start),['current','cached']);
    assert.match(element('model-label').textContent,/跟随当前对话.*Fast \(High\)/);
    assert.equal(smart.list.length,0);
    return;
  }
  await select(null);
  await until(()=>!smart.livePending,'first ambiguous read');
  assert(local() && smart.ambiguous);
  assert.match(element('model-label').textContent,/多个窗口/);
  assert.match(element('connection-help').textContent,/一个窗口/);
  await transition(high.label,high);
  // An already committed quote must also disappear even if an ambiguity
  // update has an empty label identical to the initial value.
  smart.live='';
  ui.setLiveModel('',true);
  assert(local() && smart.ambiguous);
  await transition(high.label,high);
  const before=calls.length;
  await transition(high.label,high,false);
  assert.equal(calls.length,before+1,'unchanged selection should not refetch');
  await transition('');
  assert.match(element('model-label').textContent,/请手选/);
  await transition(low.id,low);
  assert.equal(smart.list.length,0,'recovery must work without opening the catalog');

  // Hold the real cache response until the selector reports two windows.
  const delayed=hold={ready:Promise.withResolvers(),resume:Promise.withResolvers()};
  const pending=ui.fetchCached();
  await select(low.id);
  assert.equal((await delayed.ready.promise).entries.length,1);
  await transition(null);
  delayed.resume.resolve();
  await pending;
  assert(local() && smart.ambiguous);
  await transition(high.label,high);

  // If the window changes between current and cached, ignore the other model.
  const crossed=ui.fetchCached();
  await select(low.id);
  await crossed;
  assert(modelShown(high));
  assert.equal(smart.retryLiveCache,true);
  await transition(high.label,high);
  await until(()=>!smart.retryLiveCache,'cache mismatch resolved');
  await transition(low.id,low);
  smart.list=catalog;
  ui.render();
  assert.equal(ui.quickTarget(),null);
  assert(element('quick-row').hidden && element('select-fast').hidden);
  ui.chooseModel(high.id);
  await until(()=>modelShown(high),'manual high');
  assert.equal(ui.quickTarget().model.id,low.id);
  assert.equal(element('quick-row').hidden,false);
  assert.match(element('quick-summary').querySelector('span').textContent,/Fast 低/);
  ui.chooseModel(low.id);
  await until(()=>modelShown(low),'manual low');
  ui.setLiveModel('',true);
  assert(modelShown(low),'manual choice must not depend on the live model');
  for(const label of ['Fast Low','Fast (Low)','Fast（低）','Fast 低']){
    low.label=label;
    assert.equal(ui.quickTarget(),null,label);
  }
  low.label='Fast Low';
  ui.chooseModel('follow');
  assert(local());
  await select(high.label);
  await select(high.label);
  await until(()=>modelShown(high),'return to follow');
  assert.equal(element('model-select').value,high.id);
  assert.equal(agyStats.requests,0);
  assert(calls.every(a=>a==='current'||a==='cached'));
  console.log(JSON.stringify({selectionReads:calls.filter(a=>a==='current').length,
    cacheReads:calls.filter(a=>a==='cached').length,modelCalls:agyStats.requests}));
}

assert.equal(process.platform,'darwin','This test uses the macOS selection socket');
const root=mkdtempSync(join(realpathSync('/tmp'),'rcs-'));
const {dir}=navigationAddress(root,cid,'00000000');
try {
  await check(root,'reopen');
  await check(root,true);
  await check(root);
}
finally {
  if(!dir.startsWith(root+'/') && !readdirSync(dir).length)rmSync(dir,{recursive:true});
  rmSync(root,{recursive:true,force:true});
}
