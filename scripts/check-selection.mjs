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
import {RecapCache,computeDeltaSinceTurn} from '../plugin/sidecars/recap_pane/lib/analyzer.mjs';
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
function createPane(sidecar,recap) {
  const nodes=new Map();
  for(const [,id] of read('index.html').matchAll(/\bid="([^"]+)"/g)){
    const children=new Map(),classes=new Set(),attributes=new Map();
    nodes.set(id,Object.assign(new EventTarget(),{id,options:[],classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);}},
      setAttribute(name,value){attributes.set(name,String(value));},
      getAttribute(name){return attributes.get(name)??null;},
      querySelector(key){if(!children.has(key))children.set(key,{});return children.get(key);},
      getElementsByClassName(){return [];},prepend(item){this.options.unshift(item);},
      replaceChildren(...items){this.options=items;}}));
  }
  const element=id=>{assert(nodes.has(id),id);return nodes.get(id);};
  const records=new Map();
  const localStorage={getItem:key=>records.get(key)??null,setItem:(key,value)=>records.set(key,value),removeItem:key=>records.delete(key)};
  const document={hidden:false,getElementById:element,querySelectorAll(){return [];},
    addEventListener(type,handler,capture){if(type==='click' && !capture)this.onClick=handler;}};
  const window=Object.assign(new EventTarget(),{sidecar,scrollTo(){}});
  let poll;
  const context={window,document,navigator:{language:'zh-CN'},modelKey,localStorage,computeDeltaSinceTurn,crypto,
    setInterval(...args){return poll=setInterval(...args);},DOMException,recap,AbortController,setTimeout,clearTimeout,
    Option:class {constructor(label,value){this.label=label;this.value=value;}}};
  const ui=vm.runInNewContext([
    section('const $ =','const CHANGE_LABEL'),section('function readBoundConversationId','const urlFlags'),
    section('const state =','const contains ='),read('marks.js'),section('const contains =','function renderBanners'),
    read('review-status.js'),read('follow-up.js'),read('ai-selection.js'),read('features.js'),read('conversation.js'),read('reading.js'),
    section("document.addEventListener('click', (e) => {",'// ==='),
    'state.recap=recap;state.boundConvId=readBoundConversationId();',
    'function render(){renderTools();$("content").innerHTML=renderChatView();}',
    '({smart,render,installFeatures,getBookmark,afterRecap,syncLive,setLiveModel,fetchCached,quickTarget,chooseModel,clearFeatures,pauseLive})'
  ].join('\n'),context);
  return {ui,element,document,dispose(){clearInterval(poll);clearTimeout(ui.smart.toast);}};
}
const testCatalog=()=>parseModels('fast-high\tFast (High)\nfast-low\tFast Low');
const cid=randomUUID();
const calls=[],startupEvidence=[];
let hold;
async function until(test,label,limit=1750){
  const end=Date.now()+limit;
  while(Date.now()<end){if(test())return;await wait(5);}
  throw Error('Selection check timed out: '+label);
}
// Exercise the resolved shortcut through the real button and service. A local-only
// refusal is required: no cached model response or inference can satisfy this check.
async function checkQuickRange(root){
  const conversationId=randomUUID(),logs=join(root,'brain',conversationId,'.system_generated','logs');
  mkdirSync(logs,{recursive:true});
  writeFileSync(join(logs,'transcript_full.jsonl'),testRows.map(row=>JSON.stringify(row)).join('\n')+'\n');
  const service=createRecapService({appDataDir:root,defaultConversationId:conversationId,lockDefaultConversation:true,allowModel:false});
  assert.equal(service.handleHealth().inferenceEnabled,false);
  const {recap}=service.handleRecap({conversationId});
  assert.equal(recap.turnSummaries.length,5);
  const submissions=[];
  const sidecar={conversationId,async fetch(route,{method,body}){
    const params=JSON.parse(body);
    const request={route,method,params};
    submissions.push(request);
    request.reply=await service.handleAssist(params);
    return Response.json(request.reply);
  }};
  const {ui,element,document,dispose}=createPane(sidecar,recap);
  const click=dataset=>document.onClick({target:{closest:selector=>selector==='button'?{dataset}:null}});
  const quick=element('quick-summary'),evidence=[];
  try {
    ui.installFeatures();
    assert.equal(element('skip-tools').hidden,false);
    ui.smart.list=testCatalog();
    const [high,low]=ui.smart.list;
    click({bookmark:'2'});
    assert.equal(ui.getBookmark(),2);
    for(const base of [2,0]){
      ui.chooseModel(high.id,false);
      click({action:'toggle-since'});
      assert.equal(element('quick-row').hidden,false);
      assert.equal(quick.disabled,false);
      assert.equal(quick.getAttribute('data-base'),String(base));
      assert.equal(quick.querySelector('span').textContent,base?'快速复盘新增 · Fast 低':'快速复盘 · Fast 低');
      assert.match(quick.title,base?/第 2 轮之后.*新增预计 1 批/:/当前会话.*全量预计 1 批/);
      const turns=Array.from(element('content').innerHTML.matchAll(/id="turn-(\d+)"/g),m=>Number(m[1]));
      assert.deepEqual(turns,base?[3,4,5]:[1,2,3,4,5]);
      assert.equal(submissions.length,evidence.length);
      quick.onclick();
      await until(()=>!ui.smart.job && !ui.smart.fastLoading,'quick summary local refusal');
      assert.equal(submissions.length,evidence.length+1);
      const {route,method,params,reply}=submissions.at(-1);
      assert.equal(route,'/api/assist');
      assert.equal(method,'POST');
      assert.match(params.reservationId,/^[a-f0-9]{32}$/);
      assert.deepEqual(params,{conversationId,fingerprint:recap.fingerprint,action:'summary',model:low.id,
        query:'',turn:0,...(base?{sinceTurn:2}:{}),confirm:true,deferStart:true,reservationId:params.reservationId});
      assert.equal(reply.ok,false);
      assert.equal(reply.error,'此环境只启用了本地复盘。');
      assert.equal(ui.smart.issues[0],reply.error);
      assert.equal(ui.smart.model,low.id);
      assert.equal(ui.getBookmark(),2);
      assert.equal(agyStats.requests,0);
      evidence.push({model:params.model,action:params.action,turn:params.turn,sinceTurn:params.sinceTurn,
        deferStart:params.deferStart,visible:turns,refused:!reply.ok});
    }
    assert.notEqual(submissions[0].params.reservationId,submissions[1].params.reservationId);
    return {requests:submissions.length,evidence};
  } finally {dispose();}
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
  const catalog=testCatalog();
  const [high,low]=catalog;
  for(const model of catalog){
    service.last.set(model.id,model);
    service.cacheSummaries(parsed,model.id,0,0,entries);
  }
  // Test the production native response shape through the real service.
  // Only the synthetic selection socket above is used for model reads.
  const address=navigationAddress(root,cid,'00000000');
  let listening=firstOpen==='late-selector'||firstOpen==='late-listener',modelReplies=0,pauseRead;
  const desktop={status:id=>({available:listening && existsSync(address.dir),connected:id===cid && listening && modelReplies>0}),
    async renew(){assert(existsSync(address.dir));}};
  const nativeService=createRecapService({appDataDir:root,native:true,desktop,allowModel:false});
  const sidecar={conversationId:cid,async fetch(route,{body}){
    const params=JSON.parse(body);
    assert.equal(route,'/api/assist');
    assert.equal(params.conversationId,cid);
    calls.push(params.action);
    assert(['current','cached'].includes(params.action));
    const result=(typeof firstOpen==='string' && params.action==='current')?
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
  const {ui,element,document}=createPane(sidecar,recap);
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

  // Record every transition, including brief errors that a final-state check would miss.
  const labels=[],observed=['model-label','live-model','models-status'];
  if(typeof firstOpen==='string' && firstOpen!=='reopen') {
    for(const id of observed) {
      const node=element(id);
      let text=node.textContent;
      Object.defineProperty(node,'textContent',{configurable:true,
        get(){return text;},set(value){text=value;labels.push(value);}});
    }
  }
  ui.render();
  assert.equal(element('search-input').getAttribute('aria-describedby'),'search-guide search-usage');
  assert.match(element('search-usage').textContent,/搜索词.*整段会话.*问答.*进度.*账号额度/);
  const start=calls.length,opened=Date.now();
  ui.afterRecap();
  assert.deepEqual(calls.slice(start),['current']);
  if(typeof firstOpen==='string') {
    const checking=()=>{
      assert.doesNotMatch(element('model-label').textContent,/手选|仅参考|最近回复/);
      assert.match(element('model-label').textContent,/正在识别/);
      assert(!smart.liveChecked && !smart.live && local());
      assert(element('quick-row').hidden);
    };
    if(firstOpen!=='reopen'){
      if(firstOpen==='late-selector'){
        // Each native read of an empty selector does its own second socket check.
        for(let i=0;i<6;i++)await select('');
      }
      if(firstOpen==='late-listener'){
        // The desktop is available but the pane has not yet armed its
        // receiver. Allow both real socket timeouts to expire before listening.
        await until(()=>calls.length===start+2,'recheck the newly attached pane',4500);
        assert.equal(modelReplies,0);
        assert(smart.livePending && !smart.liveChecked && local());
        assert.match(element('model-label').textContent,/连接主窗口.*可指定模型/);
        assert(!element('model-label').disabled);
        await select(high.label);await select(high.label);
        await until(()=>!smart.livePending && modelShown(high),'late native receiver');
        assert.equal(smart.live,high.label);
        assert.deepEqual(calls.slice(start),['current','current','cached']);
        assert.doesNotMatch(labels.join('\n'),/手选|仅参考|最近回复|未识别/);
      }else if(firstOpen==='offline'){
        await until(()=>!smart.livePending,'cold start without enhanced mode',3200);
        assert.match(element('model-label').textContent,/手选.*最近回复.*仅参考/);
        assert(!element('connection-help').hidden && local() && !smart.live);
        assert.match(element('connection-help').textContent,/启动增强模式/);
        assert.equal(modelReplies,0);
        assert(calls.slice(start).every(a=>a==='current'));
      }else{
        await wait(Math.max(0,1300-(Date.now()-opened)));
        checking();
        assert(!calls.slice(start).includes('cached'));
        if(firstOpen==='manual'){
          smart.list=catalog;
          ui.chooseModel(low.id);
          await until(()=>modelShown(low),'manual choice during startup');
          const count=calls.length;
          listening=true;
          await wait(Math.max(0,2600-(Date.now()-opened)));
          assert.equal(calls.length,count);
          assert.equal(smart.model,low.id);
          assert(modelShown(low) && !smart.livePending && !smart.live);
        }else{
          await wait(Math.max(0,2300-(Date.now()-opened)));
          checking();
          listening=true;
          await select(high.label);
          await select(high.label);
          await until(()=>!smart.livePending && modelShown(high),'late first selection');
          assert.equal(smart.live,high.label);
          assert.match(element('model-label').textContent,/跟随当前对话.*Fast \(High\)/);
          assert.equal(calls.slice(start).filter(a=>a==='cached').length,1);
          assert(Date.now()-opened<3200,'late window should recover without the next polling cycle');
        }
        assert.doesNotMatch(labels.join('\n'),/手选|仅参考|最近回复|未识别/);
      }
      for(const id of observed){
        const node=element(id),text=node.textContent;
        delete node.textContent;
        node.textContent=text;
      }
      assert.equal(agyStats.requests,0);
      startupEvidence.push({firstOpen,ms:Date.now()-opened,modelReplies,
        reads:calls.slice(start),labels:[...new Set(labels)]});
      return;
    }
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
    // A window ready near the middle of the startup interval must not
    // wait until the final 2.4 s check. Change the model while hidden.
    for(const delay of [400,800,1200]){
      listening=false;
      close();
      const began=Date.now(),readStart=calls.length;
      open();
      await wait(delay);
      checking();
      listening=true;
      const chosen=delay===800?high:low;
      await select(chosen.label);await select(chosen.label);
      await until(()=>!smart.livePending && modelShown(chosen),'midpoint after reopening');
      assert.equal(smart.live,chosen.label);
      assert.deepEqual(calls.slice(readStart),['current','current','cached']);
      assert(Date.now()-began<1750,'ordinary reopen waited for the final probe');
      startupEvidence.push({firstOpen:'midpoint',delay,ms:Date.now()-began,model:chosen.label});
    }
    // An already identified conversation may reopen before its window.
    // Retain the same three checks for an offline window and no stale cache.
    listening=false;
    close();
    const reopened=Date.now(),firstRead=calls.length;
    open();
    await wait(1300);
    checking();
    await wait(Math.max(0,2300-(Date.now()-reopened)));
    checking();
    listening=true;
    await select(high.label);await select(high.label);
    await until(()=>!smart.livePending && modelShown(high),'slow window after reopening');
    assert.deepEqual(calls.slice(firstRead),['current','current','current','cached']);
    assert(Date.now()-reopened<3200);
    startupEvidence.push({firstOpen:'resumed-window',ms:Date.now()-reopened,reads:calls.slice(firstRead)});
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
    // A manual choice can outlive its original window. Returning to
    // follow should check the new window on the same schedule as reopening.
    ui.chooseModel(low.id);
    await until(()=>modelShown(low),'manual before window restart');
    listening=false;
    const back=Date.now(),restartRead=calls.length;
    ui.chooseModel('follow');
    await wait(1300);
    checking();
    await wait(Math.max(0,2300-(Date.now()-back)));
    checking();
    listening=true;
    await select(high.label);await select(high.label);
    await until(()=>!smart.livePending && modelShown(high),'follow after window restart');
    assert.deepEqual(calls.slice(restartRead),['current','current','current','cached']);
    assert(Date.now()-back<3200);
    startupEvidence.push({firstOpen:'return-to-follow',ms:Date.now()-back,reads:calls.slice(restartRead)});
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
    cacheReads:calls.filter(a=>a==='cached').length,modelCalls:agyStats.requests,quickRange,startupEvidence}));
}

assert.equal(process.platform,'darwin','This test uses the macOS selection socket');
const root=mkdtempSync(join(realpathSync('/tmp'),'rcs-'));
const {dir}=navigationAddress(root,cid,'00000000');
let quickRange;
try {
  quickRange=await checkQuickRange(join(root,'quick'));
  for(const mode of ['late-window','late-selector','offline','manual'])await check(root,mode);
  await check(root,'late-listener');
  await check(root,'reopen');
  await check(root,true);
  await check(root);
}
finally {
  if(!dir.startsWith(root+'/') && !readdirSync(dir).length)rmSync(dir,{recursive:true});
  rmSync(root,{recursive:true,force:true});
}
