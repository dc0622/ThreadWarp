#!/usr/bin/env node
// A real response is held before the pane learns its reservation ID. No
// model is available, no response is synthesized and no CLI may be invoked.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {launchChrome,connectWs,CDPClient,evalJs,waitFor}=require('./test-browser.cjs');

async function until(test,label,timeout=5500){
  const end=Date.now()+timeout;
  do {if(await test())return;await delay(25);}while(Date.now()<end);
  throw Error('Timeout: '+label);
}
async function run(){
  const work=path.resolve(__dirname,'../.work');
  fs.mkdirSync(work,{recursive:true});
  assert.equal(fs.realpathSync(work),work);
  const dir=fs.mkdtempSync(path.join(work,'stop-'));
  const home=path.join(dir,'home'), data=path.join(dir,'fixture'),profile=path.join(dir,'profile');
  const id=randomUUID(), other=randomUUID();
  const trace=[],wire=[],errors=[],external=[],reservations=new Set(),intents=new Set();
  let app,proc,ws;
  try {
    fs.mkdirSync(home,{mode:0o700});
    process.env.HOME=home;
    process.env.TMPDIR=dir+'/';
    process.env.PATH='/usr/bin:/bin';
    process.env.RECAP_DISABLE_OS_CLIPBOARD='1';
    process.env.RECAP_APP_DATA_DIR=path.join(home,'not-the-fixture');
    function noCLI(){
      assert.equal(os.homedir(),home);
      for(const bin of [path.join(home,'.local/bin/agy'),'/opt/homebrew/bin/agy','/usr/local/bin/agy']){
        assert(!fs.existsSync(bin),'Cannot run reservation UI test with an accessible CLI.');
      }
    }
    noCLI();
    const {testRows}=await import('./recap-cases.mjs');
    const {startStandaloneServer}=await import('../plugin/sidecars/recap_pane/main.mjs');
    const {agyStats}=await import('../plugin/sidecars/recap_pane/lib/agy.mjs');
    const logs=path.join(data,'brain',id,'.system_generated/logs');
    fs.mkdirSync(logs,{recursive:true});
    fs.writeFileSync(path.join(logs,'transcript_full.jsonl'),testRows.map(r=>JSON.stringify(r)).join('\n')+'\n');
    noCLI();
    app=await startStandaloneServer({appDataDir:data,defaultConversationId:id,lockDefaultConversation:true,allowFixtureModel:true});
    // CDP Fetch intercepts *after* bytes reach the browser. Closing a target also
    // detaches Fetch, so a paused response is not proof of an undelivered reply.
    // For the final close only, retain the actual ServerResponse.end payload on
    // the loopback server. Never send, rewrite or replace that payload.
    let holdForClose=false,undelivered=null;
    app.server.on('request',(req,res)=>{
      if(req.url!=='/api/assist')return;
      let body='',data;
      req.on('data',chunk=>{body+=chunk;});
      req.on('end',()=>{data=JSON.parse(body);wire.push(data);});
      if(!holdForClose)return;
      const socket=req.socket,initial=socket.bytesWritten,end=res.end;
      res.end=function(payload,...args){
        if(!holdForClose || data?.action!=='summary')return end.call(this,payload,...args);
        holdForClose=false;
        undelivered={data,result:JSON.parse(payload),res,socket,initial};
        return this;
      };
    });
    const launch=await launchChrome(profile);
    proc=launch.proc;
    assert.match(launch.browserWsUrl,/^ws:\/\/127\.0\.0\.1:\d+\//);
    ws=await connectWs(launch.browserWsUrl);
    const browser=new CDPClient(ws);
    const {targetId}=await browser.send('Target.createTarget',{url:'about:blank'});
    const {sessionId:sid}=await browser.send('Target.attachToTarget',{targetId,flatten:true});
    const send=(method,params={})=>browser.send(method,params,sid);
    const js=expr=>evalJs(browser,sid,expr);
    const wait=expr=>waitFor(browser,sid,expr);
    const pressed=async selector=>{
      const point=await js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');if(!el || el.disabled)return null;const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return r.height&&r.width&&el.contains(document.elementFromPoint(x,y))?{x,y}:null})()');
      assert(point,'Not clickable: '+selector);
      for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
    };
    const paused=[];
    browser.on(sid+':Runtime.exceptionThrown',e=>errors.push(e.exceptionDetails.text));
    browser.on(sid+':Network.requestWillBeSent',({request})=>{
      if(!request.url.startsWith(app.baseUrl+'/'))external.push(request.url);
      if(request.url===app.baseUrl+'/api/assist')trace.push(JSON.parse(request.postData));
    });
    browser.on(sid+':Fetch.requestPaused',event=>{
      const data=JSON.parse(event.request.postData||'{}');
      if(['summary','search','cancel'].includes(data.action))paused.push({data,event});
      else send('Fetch.continueRequest',{requestId:event.requestId}).catch(e=>errors.push(e.message));
    });
    for(const key of ['Page','Network','Runtime'])await send(key+'.enable');
    await send('Emulation.setDeviceMetricsOverride',{width:790,height:810,deviceScaleFactor:1,mobile:false});
    await send('Fetch.enable',{patterns:[{urlPattern:app.baseUrl+'/api/assist',requestStage:'Response'}]});
    await send('Page.navigate',{url:app.baseUrl+'/?conversationId='+id});
    const loaded="document.querySelectorAll('.turn').length===5 && !document.querySelector('#quick-row').hidden";
    await wait(loaded);

    async function response(action){
      await until(()=>paused.length,'actual held HTTP response: '+action);
      const {event,data}=paused.shift();
      assert.equal(data.action,action);
      assert.equal(data.conversationId,id);
      assert.equal(event.responseStatusCode,200);
      assert(event.networkId && !event.responseErrorReason);
      const {body,base64Encoded}=await send('Fetch.getResponseBody',{requestId:event.requestId});
      const result=JSON.parse(base64Encoded?Buffer.from(body,'base64').toString('utf8'):body);
      assert(result.ok && result.conversationId===id && result.jobId);
      return {data,result,release:()=>send('Fetch.continueRequest',{requestId:event.requestId})};
    }
    async function reserve(prior,action='summary',closing=false){
      if(closing)holdForClose=true;
      if(action==='search'){
        await pressed('#rail [data-panel=search]');
        await pressed('#search-input');
        await send('Input.insertText',{text:'原文'});
        await pressed('[data-assist=search]');
      } else await pressed('#run-ai');
      if(closing)await until(()=>undelivered,'actual server response held before write');
      const first=closing?undelivered:await response(action);
      if(closing){
        assert.equal(first.res.statusCode,200);
        assert.equal(first.data.conversationId,id);
        assert.equal(first.data.action,action);
        assert(first.result.ok && first.result.jobId && first.result.conversationId===id);
        assert(!first.res.writableEnded && !first.socket.destroyed);
        assert.equal(first.socket.bytesWritten,first.initial);
      }
      assert.equal(first.data.deferStart,true);
      assert.equal(first.data.confirm,true);
      assert.match(first.data.reservationId,/^[a-f0-9]{32}$/);
      assert(!intents.has(first.data.reservationId));
      intents.add(first.data.reservationId);
      assert.equal(first.result.state,'running');
      assert.equal(first.result.awaitingStart,true);
      assert.equal(first.result.model,null);
      assert.equal(first.result.planned,0);
      if(first.result.jobId!==prior?.result.jobId)assert(!reservations.has(first.result.jobId),'Reused an old reservation');
      reservations.add(first.result.jobId);
      await wait("document.querySelector('#run-ai').innerText.includes('停止')");
      return first;
    }
    const state=first=>app.service.handleAssist({action:'status',conversationId:id,jobId:first.result.jobId});
    const assertHeld=async first=>{
      const r=await state(first);
      const actions=list=>list.filter(a=>a.jobId===first.result.jobId).map(a=>a.confirmStart?'confirmStart':a.action);
      assert(r.ok && r.state==='running' && r.awaitingStart && !r.model && !r.planned,
        'Reservation changed while its reply should be held: '+JSON.stringify({state:r.state,awaitingStart:r.awaitingStart,
          planned:r.planned,model:Boolean(r.model),trace:actions(trace),wire:actions(wire),modelCalls:agyStats.requests}));
    };
    const noStart=()=>{
      noCLI();
      for(const list of [trace,wire]){
        assert(!list.some(r=>r.confirmStart||r.action==='models'||r.action==='status'),'Unexpected selection, start or poll request');
        assert(list.every(r=>['current','cached','summary','cancel','search'].includes(r.action)));
      }
      assert.equal(agyStats.requests,0);
      assert.deepEqual(external,[]);
      assert.deepEqual(errors,[]);
    };
    const stopped=async first=>{
      const cancellation=await response('cancel');
      assert.equal(cancellation.data.jobId,first.result.jobId);
      assert.equal(cancellation.result.jobId,first.result.jobId);
      assert.equal(cancellation.result.state,'cancelled');
      assert.equal((await state(first)).awaitingStart,false);
      return cancellation;
    };
    const locked=async()=>{
      const controls=await js("['#run-ai','#rail-ai','#quick-summary'].map(s=>{const n=document.querySelector(s);return [s,n.disabled,!n.getClientRects().length]})");
      assert(controls.every(([,disabled])=>disabled),'Stop confirmation still pending: '+JSON.stringify(controls));
      const n=trace.length;
      await js("for(const el of document.querySelectorAll('#run-ai,#rail-ai,#quick-summary'))el.click()");
      await delay(70);
      assert(!trace.slice(n).some(r=>['summary','search','models'].includes(r.action)));
      noStart();
    };

    // Stop before the client knows the ID. Try to submit again both before
    // the reservation resolves and while the cancellation reply is held.
    for (let attempt=0;attempt<2;attempt++){
      const first=await reserve();
      await pressed('#run-ai');
      await wait("document.querySelector('#ai-notice').innerText.includes('正在停止')");
      await assertHeld(first);
      await locked();
      await first.release();
      const cancellation=await stopped(first);
      await locked();
      await cancellation.release();
      await wait("document.querySelector('#ai-notice').innerText.includes('已停止') && !document.querySelector('#run-ai').disabled");
      noStart();
    }
    console.log('✓ 停止等待期间两阶段均拒绝重复点击，停止确认后重试使用新任务');
    const search=await reserve(null,'search');
    await pressed('[data-stop]');
    await locked();
    await search.release();
    await (await stopped(search)).release();
    await wait("document.querySelector('#ai-notice').innerText.includes('已停止') && !document.querySelector('#run-ai').disabled");
    assert(!await js("!!document.querySelector('.matches')"));
    noStart();
    console.log('✓ 搜索首响应前停止后不发启动确认、不显示未核对结果');

    async function switchTo(cid){
      await js("window.postMessage({type:'recap-set-conversation',conversationId:"+JSON.stringify(cid)+"},location.origin)");
      await wait('window.sidecar.conversationId==='+JSON.stringify(cid));
    }
    // Returning before the original response reaches the pane is different
    // from returning after the server has accepted the old cancellation.
    const early=await reserve();
    await switchTo(other);
    await wait("!document.querySelector('.turn') && document.querySelector('#content').innerText.includes('固定绑定')");
    await switchTo(id);
    await wait(loaded);
    const renewed=await reserve(early);
    await early.release();
    const late=await stopped(early);
    await late.release();
    const renewedState=await state(renewed);
    assert(early.result.jobId!==renewed.result.jobId && renewedState.awaitingStart &&
      renewedState.state==='running','Late cancellation hit the new reservation: '+JSON.stringify({
        shared:early.result.jobId===renewed.result.jobId,state:renewedState.state,awaitingStart:renewedState.awaitingStart}));
    await pressed('#run-ai');
    await renewed.release();
    await (await stopped(renewed)).release();
    await wait("document.querySelector('#ai-notice').innerText.includes('已停止') && !document.querySelector('#run-ai').disabled");
    noStart();
    console.log('✓ 切回原会话后重试，旧首响应迟到只能取消旧预定');

    const switched=await reserve();
    await switchTo(other);
    await wait("!document.querySelector('.turn') && document.querySelector('#content').innerText.includes('固定绑定')");
    await switched.release();
    const oldCancel=await stopped(switched);
    await switchTo(id);
    await wait(loaded);
    const next=await reserve(null,'summary',true);
    await oldCancel.release();
    await delay(100);
    assert(await js("document.querySelector('#run-ai').innerText.includes('停止') && !document.querySelector('#ai-notice').innerText.includes('已停止')"));
    await assertHeld(next);
    noStart();
    console.log('✓ 切换会话时旧预定取消，旧取消响应晚到不影响新预定');

    const closedAt=Date.now();
    assert((await browser.send('Target.closeTarget',{targetId})).success);
    await until(async()=>!(await browser.send('Target.getTargets')).targetInfos.some(t=>t.targetId===targetId),'test tab closure');
    await assertHeld(next);
    await until(()=>next.socket.destroyed && next.res.destroyed,'undelivered reply disconnected');
    assert(!next.res.writableEnded && !next.res.writableFinished);
    assert.equal(next.socket.bytesWritten,next.initial,'Response bytes escaped before the page closed');
    assert.equal(paused.length,0);
    noStart();
    await delay(26000);
    await assertHeld(next);
    noStart();
    await until(async()=>(await state(next)).state==='cancelled','abandoned reservation expiry',34000);
    const expired=await state(next);
    assert(!expired.awaitingStart && !expired.model && expired.planned===0);
    assert(Date.now()-closedAt>25000,'Expected service-side expiry, not an early cancellation');
    noStart();
    const summaryCount=list=>list.filter(r=>r.action==='summary').length;
    for(const list of [trace,wire]){
      assert.equal(summaryCount(list),6);
      assert.equal(list.filter(r=>r.action==='search').length,1);
      assert.equal(list.filter(r=>r.action==='cancel').length,6);
      const cancelled=new Set(list.filter(r=>r.action==='cancel').map(r=>r.jobId));
      assert.deepEqual(cancelled,new Set([...reservations].filter(jobId=>jobId!==next.result.jobId)));
      assert.deepEqual(new Set(list.filter(r=>r.deferStart).map(r=>r.reservationId)),intents);
    }
    assert.equal(reservations.size,7);
    console.log('✓ 页面关闭后预定从未启动，26 秒仍等待确认，随后由服务自动过期');
    console.log(JSON.stringify({reservations:reservations.size,cancelled:6,expired:1,expiryMs:Date.now()-closedAt,
      closedReplyBytes:next.socket.bytesWritten-next.initial,
      browserStarts:trace.filter(r=>r.confirmStart).length,serverStarts:wire.filter(r=>r.confirmStart).length,
      modelCalls:agyStats.requests,externalRequests:external.length,errors:errors.length}));
  } finally {
    ws?.close();
    if(proc?.exitCode===null && proc.signalCode===null){
      const done=once(proc,'exit');proc.kill('SIGTERM');
      await Promise.race([done,delay(1400,undefined,{ref:false})]);
      if(proc.exitCode===null && proc.signalCode===null){proc.kill('SIGKILL');await done;}
    }
    if(app){app.server.closeAllConnections();await app.close();}
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:70});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
