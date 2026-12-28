#!/usr/bin/env node
/**
 * Development check included only in the source archive. Uses this script's
 * own temporary Chrome profile, loopback fixture server and public sample.
 * Desktop identity checks remain untouched: production must reject Chrome.
 * Separately exercise the unmodified window transport inside a test worker.
 */
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,readdirSync,writeFileSync,existsSync} from 'node:fs';
import {createServer} from 'node:http';
import {registerHooks} from 'node:module';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';
import {requests,testRows} from './recap-cases.mjs';
import {resolveTestShell,freshProfile} from './test-shell.cjs';

async function until(fn,what,limit=6000) {
  const end=Date.now()+limit;
  do {
    const value=await fn();
    if(value) return value;
    await delay(40);
  } while(Date.now()<end);
  throw Error('Timed out: '+what);
}

async function bridgeWorker(){
  const {root,port,origin}=workerData;
  assert.equal(homedir(),root);
  const url=new URL('../plugin/bridge/host.mjs',import.meta.url).href;
  // Append named exports only. Neither discovery, the renderer nor any
  // signature/permission check is patched or replaced in this process.
  const hook=registerHooks({load(specifier,context,next){
    const result=next(specifier,context);
    if(specifier!==url) return result;
    assert.equal(result.format,'module');
    return {...result,source:Buffer.from(result.source).toString('utf8')+'\nexport {windows,openWindow,trackWindows};\n'};
  }});
  const {windows,openWindow,trackWindows}=await import(url);
  hook.deregister();
  const {createRecapReceiver}=await import('../plugin/bridge/receiver.mjs');
  const {navigationAddress}=await import('../plugin/bridge/navigation.mjs');
  const receive=createRecapReceiver(navigationAddress);
  const entries=new Map();
  async function handle(op,id) {
    if(op==='discover'){
      const {tabs,conversations}=id;
      const {createRecapService}=await import('../plugin/sidecars/recap_pane/main.mjs');
      const tracker=trackWindows(root);
      const discover=async(ids)=>{
        const targets=(await windows(port)).filter(t=>ids.includes(t.id)&&t.origin===origin);
        assert.equal(targets.length,ids.length);
        tracker.attach(port,targets);
      };
      try {
        await discover(tabs.slice(0,1));
        await until(()=>tracker.connected(conversations[0]),'first pane active');
        assert(tracker.connected()&&!tracker.connected(conversations[1]));
        let discoveries=0;
        const desktop={
          status:cid=>({available:true,connected:tracker.connected(cid)}),
          renew:async()=>{discoveries++;await discover(tabs);}
        };
        const service=createRecapService({appDataDir:root,native:true,allowModel:false,desktop});
        const conversationId=conversations[1];
        const {recap}=service.handleRecap({conversationId});
        const args={conversationId,fingerprint:recap.fingerprint,action:'current'};
        const current=await service.handleAssist(args);
        assert.equal(discoveries,1);
        assert(current.desktop.connected);
        const {hits}=service.handleOriginal({...args,search:'生产环境尚未验证'});
        assert.equal(hits.length,1);
        const result=await service.handleAssist({...args,action:'jump',anchor:hits[0]});
        assert(result.ok&&result.level==='quote');
        assert.equal(discoveries,1);
        assert.equal(service.handleHealth().networkCallsMade,0);
        return current.live;
      } finally {tracker.clear();}
    }
    if(op==='close') {
      const entry=entries.get(id);
      assert(entry);
      entry.close();
      await until(()=>!entries.has(id),'host closed');
      return true;
    }
    assert.equal(op,'attach');
    const list=await windows(port);
    const target=list.find(t=>t.id===id&&t.origin===origin);
    if(!target)return false;
    assert(!entries.has(id));
    return new Promise(resolve=>{
      const entry=openWindow(port,target,root,receive,()=>entries.get(id)===entry,connected=>{
        if(!connected)entries.delete(id);
        resolve(connected);
      },entries);
      entries.set(id,entry);
    });
  }
  parentPort.on('message',async ({op,id})=>{
    try {parentPort.postMessage({value:await handle(op,id)});}
    catch(e){parentPort.postMessage({error:e.message});}
  });
}

function fixture(id,question,answer,model,brand) {
  return `<!doctype html><meta charset="utf-8"><title>Local recap fixture</title>
    <main data-testid="conversation-view" data-cascade-id="${id}" style="width:420px;height:195px;overflow:auto">
      <div style="height:900px"></div>
      <div data-testid="user-input-step" data-step-index="0"><div data-testid="user-message-bubble">${question}</div></div>
      <div data-testid="agent-response"><p data-markdown-root>${answer}</p></div>
      <div style="height:600px"></div></main>
    <form class="surface-composer-card" data-cascade-id="${id}" style="width:430px">
      <textarea>草稿</textarea><div style="display:flex">
      <button type="button" data-testid="model-selector-trigger">${model}</button></div></form>
    <button id="open" aria-label="Open ${brand}">Open</button>
    <button id="close" aria-label="Close ${brand}" hidden>Close</button>
    <script>
      const closeButton=document.getElementById('close');
      function setPanel(open) {
        history.replaceState(null,'',location.pathname+(open?'?tab=sidecar__conversation-recap-sidecar/recap_pane__/':''));
        closeButton.hidden=!open;
        dispatchEvent(new PopStateEvent('popstate'));
      }
      document.getElementById('open').onclick=()=>setPanel(true);
      closeButton.onclick=()=>setPanel(false);
      window.state=()=>{
        const mark=CSS.highlights.get('recap-source')?.values().next().value;
        const button=document.querySelector('[data-testid=recap-composer]');
        const main=document.querySelector('main');
        return {
          hidden:document.hidden,
          life:document.querySelectorAll('[data-testid=recap-lifetime]').length,
          count:document.querySelectorAll('[data-testid=recap-composer],[data-testid=recap-open]').length,
          pressed:button?.getAttribute('aria-pressed'),draft:document.querySelector('textarea').value,
          styles:[...document.querySelectorAll('style')].filter(el=>el.textContent.includes('recap-source')).length,
          visible:!!mark&&main.contains(mark.startContainer)&&[...mark.getClientRects()].some(r=>
            main.contains(document.elementFromPoint(r.left+1,r.top+r.height/2))),
          highlight:mark?.toString()||'',scroll:main.scrollTop
        };
      };
    </script>`;
}

async function protocol(url) {
  const ws=new WebSocket(url);
  await once(ws,'open',{signal:AbortSignal.timeout(6000)});
  const pending=new Map();
  let seq=0;
  ws.addEventListener('message',ev=>{
    const msg=JSON.parse(ev.data), ticket=pending.get(msg.id);
    if(!ticket)return;
    pending.delete(msg.id);clearTimeout(ticket.timer);
    if(msg.error)ticket.reject(Error(msg.error.message));else ticket.resolve(msg.result);
  });
  return {close:()=>ws.close(),send:(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq;
    const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout '+method));},6000);
    pending.set(id,{resolve,reject,timer});
    ws.send(JSON.stringify({method,params,id}));
  })};
}

async function run(){
  assert.equal(process.platform,'darwin','Desktop navigation uses macOS Unix sockets');
  const bin=resolveTestShell();
  const browserHome=homedir();
  const root=mkdtempSync(join(realpathSync('/tmp'),'rh-'));
  const profile=join(root,'Library','Application Support','Antigravity');
  mkdirSync(profile,{recursive:true,mode:0o700});
  freshProfile(profile);
  process.env.HOME=root;
  assert.equal(homedir(),root);
  const pageIds=[randomUUID(),randomUUID()];
  const labels=['Gemini Neon (XHigh)','Gemini Neon (High)'];
  const pages=new Map();
  for(const [i,id] of pageIds.entries()) {
    const dir=join(root,'brain',id,'.system_generated','logs');
    mkdirSync(dir,{recursive:true});
    const rows=testRows.slice(2*i,2*i+2).map((row,step_index)=>({...row,step_index}));
    writeFileSync(join(dir,'transcript_full.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
    pages.set('/c/'+id,fixture(id,...requests[i],labels[i],i?'ThreadWarp':'对话复盘'));
  }
  const server=createServer((req,res)=>{
    const html=pages.get(req.url);
    if(!html||req.method!=='GET'){res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"});
    res.end(html);
  });
  const clients=[], workers=new Set();
  let chrome;
  try {
    server.listen(0,'127.0.0.1');await once(server,'listening');
    const origin='http://127.0.0.1:'+server.address().port;
    // Keep the system HOME for the dedicated shell only. The desktop bridge
    // sees the isolated HOME, and the shell gets a fresh, empty profile.
    chrome=spawn(bin,['--no-first-run','--no-default-browser-check','--disable-extensions',
      '--use-mock-keychain','--password-store=basic',
      '--disable-background-networking','--disable-component-update','--disable-sync','--enable-automation',
      '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1','--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{
        env:{HOME:browserHome,TMPDIR:root+'/',LANG:'en_US.UTF-8',PATH:'/usr/bin:/bin'},stdio:['ignore','ignore','pipe']});
    let output='';
    chrome.stderr.setEncoding('utf8').on('data',chunk=>{output=(output+chunk).slice(-8192);});
    const endpoint=await until(()=>output.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\/[\w-]+)/),'isolated Chrome',10000);
    const port=Number(endpoint[2]);
    const browser=await protocol(endpoint[1]);clients.push(browser);
    const args=(await browser.send('Browser.getBrowserCommandLine')).arguments;
    for(const flag of ['--user-data-dir='+profile,'--disable-extensions','--use-mock-keychain','--password-store=basic','--disable-sync']) {
      assert(args.includes(flag),'Missing isolation flag: '+flag);
    }
    assert(!existsSync(join(root,'.gemini','config','plugins')));
    const {connectDesktop,desktopStatus,desktopWindows}=await import('../plugin/bridge/host.mjs');
    const {createRecapService}=await import('../plugin/sidecars/recap_pane/main.mjs');
    const {navigationAddress,jumpAtSource}=await import('../plugin/bridge/navigation.mjs');
    const {dir}=navigationAddress(root,pageIds[0],'00000000');
    assert(dir.startsWith(root+'/'));
    const targetData=(service,i)=>{
      const conversationId=pageIds[i];
      const {recap}=service.handleRecap({conversationId});
      const args={conversationId,fingerprint:recap.fingerprint};
      const search=i?'生产环境尚未验证':'核对过提交记录';
      const {hits}=service.handleOriginal({...args,search});
      assert.equal(hits.length,1);
      return {...args,action:'jump',anchor:hits[0]};
    };
    assert(existsSync(join(profile,'DevToolsActivePort')));
    assert.equal(desktopStatus().ready,false);
    assert.deepEqual(await desktopWindows(),{available:false,conversation:false});
    const production=connectDesktop(root);
    try{
      await production.renew();
      assert.deepEqual(production.status(),{available:false,connected:false});
      const checked=createRecapService({appDataDir:root,native:true,desktop:production});
      const refused=await checked.handleAssist(targetData(checked,0));
      assert.equal(refused.state,'disconnected');assert(!refused.ok);
      assert.deepEqual(readdirSync(dir),[]);
    } finally {production.dispose();}
    console.log('✓ 临时 HOME 内原生产入口拒绝 Chrome，按需刷新仍拒绝，未创建定位请求');
    function bridge(){
      const worker=new Worker(new URL(import.meta.url),{workerData:{root,port,origin}});
      workers.add(worker);
      return {
        async send(op,id) {
          const reply=once(worker,'message',{signal:AbortSignal.timeout(9000)});
          worker.postMessage({op,id});
          const [result]=await reply;
          if(result.error)throw Error(result.error);
          return result.value;
        },
        async stop(){await worker.terminate();workers.delete(worker);}
      };
    }
    const service=createRecapService({appDataDir:root,native:true,allowModel:false});
    async function tab(i){
      const {targetId:id}=await browser.send('Target.createTarget',{url:'about:blank',newWindow:true});
      assert(/^[a-f0-9]{32}$/i.test(id));
      const client=await protocol('ws://127.0.0.1:'+port+'/devtools/page/'+id);clients.push(client);
      const page=await client.send('Page.navigate',{url:origin+'/c/'+pageIds[i]});
      assert(!page.errorText,page.errorText);
      const js=async expression=>{
        const reply=await client.send('Runtime.evaluate',{expression,returnByValue:true});
        if(reply.exceptionDetails)throw Error(reply.exceptionDetails.text);
        return reply.result.value;
      };
      await until(()=>js('typeof window.state==="function"'),'fixture loaded');
      const state=()=>js('window.state()');
      async function mounted(){
        await until(async()=>{const s=await state();return s.life===1&&s.count===1&&s.styles===1;},'single entry');
        assert.equal(await js('document.querySelector("[data-testid=recap-composer]").getAttribute("aria-label")'),'ThreadWarp');
      }
      async function clean(timeout=5000){
        await until(async()=>{const s=await state();return !s.life&&!s.count&&!s.styles&&!s.highlight;},'complete cleanup',timeout);
      }
      async function click(open) {
        await client.send('Page.bringToFront');
        const point=await js('(()=>{const r=document.querySelector("[data-testid=recap-composer]").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()');
        for(const type of ['mousePressed','mouseReleased'])await client.send('Input.dispatchMouseEvent',{...point,type,button:'left',clickCount:1});
        await until(async()=>(await state()).pressed===String(open),'panel toggle');
      }
      async function jump() {
        await client.send('Page.bringToFront');
        const request=targetData(service,i);
        const current=await service.handleAssist({...request,action:'current'});
        assert.equal(current.live,labels[i],JSON.stringify(current));
        const result=await service.handleAssist(request);
        assert(result.ok&&result.level==='quote',JSON.stringify(result));
        const s=await state();
        assert.equal(s.draft,'草稿');
        assert(s.visible&&s.scroll>0&&s.highlight===request.anchor.exactQuote);
      }
      return {id,mounted,clean,click,jump,state,js,native:opened=>js('setPanel('+JSON.stringify(opened)+')'),
        front:()=>client.send('Page.bringToFront'),
        model:label=>js('document.querySelector("[data-testid=model-selector-trigger]").textContent='+JSON.stringify(label)),
        reset:()=>js('CSS.highlights.clear();document.querySelector("main").scrollTop=0')};
    }
    const host=bridge();
    const first=await tab(0);
    const second=await tab(1);
    await first.native(true);await second.native(true);
    assert.equal(await host.send('discover',{tabs:[first.id,second.id],conversations:pageIds}),labels[1]);
    await Promise.all([first.clean(),second.clean()]);
    await first.native(false);await second.native(false);
    console.log('✓ 旧窗已连接，第二会话首次读取按需发现新窗，模型和原句定位准确，额外刷新 0');
    assert(await host.send('attach',first.id));await first.mounted();
    const duplicate=bridge();
    assert.equal(await duplicate.send('attach',first.id),false);
    await duplicate.stop();await first.mounted();
    await first.click(true);await first.jump();
    console.log('✓ 无第三方插件、单一挂载、拒绝重复窗口连接、真实点击与高亮');
    await first.click(false);
    assert(await host.send('attach',second.id));await second.mounted();
    assert.equal(await first.js('document.getElementById("open").getAttribute("aria-label")'),'Open 对话复盘');
    assert.equal(await second.js('document.getElementById("open").getAttribute("aria-label")'),'Open ThreadWarp');
    await second.click(true);await second.jump();
    await second.click(false);await second.click(true);await second.jump();
    console.log('✓ 旧版对话复盘与新版 ThreadWarp 两窗并存，真实开关与原句定位互不干扰');
    assert.equal((await first.state()).highlight,'');
    const replacement=await tab(0);
    assert(await host.send('attach',replacement.id));await replacement.mounted();
    await replacement.click(true);await replacement.jump();
    assert.equal((await first.state()).highlight,'');
    console.log('✓ 两段独立对话、三个窗口、旧窗口释放、模型档位与原句均未串线');
    await first.model('Gemini Neon (Low)');
    await first.click(true);
    const request=targetData(service,0);
    const both=()=>Promise.all([first.state(),replacement.state()]);
    async function rejectBoth(active,scenario) {
      await Promise.all([first.reset(),replacement.reset()]);
      await active.front();
      const before=await both();
      const model=await jumpAtSource(root,request.conversationId,{op:'model'});
      const current=await service.handleAssist({...request,action:'current'});
      const result=await service.handleAssist(request);
      const after=await both();
      const observed=JSON.stringify({scenario,pressed:before.map(s=>s.pressed),model:model.model||model.code,
        live:current.live,ambiguous:current.ambiguous,jump:result.code||result.level,scroll:after.map(s=>s.scroll)});
      assert(before.every(s=>!s.hidden && s.pressed==='true'),observed);
      assert(!model.ok && model.code==='ambiguous' && !model.model,observed);
      assert.equal(current.live,'');
      assert.equal(current.ambiguous,true);
      assert.equal(result.ok,false);
      assert.equal(result.code,'ambiguous');
      assert.match(result.message,/无法唯一确认主窗口/);
      assert(after.every(s=>s.highlight==='' && s.scroll===0 && s.draft==='草稿'));
    }
    for(const active of [first,replacement])await rejectBoth(active,'routed panels');

    // The native side panel may have no route or iframe. Its selected title
    // and visible controlled panel persist when a hover-only close disappears.
    function nativeLayout(){
      const open=document.getElementById('open'),close=document.getElementById('close');
      open.hidden=true;
      history.replaceState(null,'',location.pathname);
      const aside=document.createElement('aside');
      aside.dataset.testid='aux-pane-split';
      aside.innerHTML='<div role="tablist"><div role="tab" id="tab" aria-selected="true" aria-controls="recap-body"><span>对话复盘</span></div></div><section id="recap-body" role="tabpanel" aria-labelledby="tab">原文 · 第 1 轮</section>';
      aside.querySelector('[role="tab"]').append(close);
      document.body.append(aside);
      dispatchEvent(new PopStateEvent('popstate'));
    }
    function panelVisible(){
      const tab=document.getElementById('tab'),panel=document.getElementById(tab.getAttribute('aria-controls'));
      return !location.search && document.getElementById('open').hidden && tab.getAttribute('aria-selected')==='true' &&
        tab.checkVisibility() && panel.checkVisibility() && panel.getAttribute('aria-labelledby')===tab.id;
    }
    await first.js('('+nativeLayout+')()');
    for(const mode of ['visible','transparent','hidden','restored']){
      await first.js('document.getElementById("close").style.opacity='+(mode==='transparent'?'0':'1')+
        ';document.getElementById("close").hidden='+(mode==='hidden'));
      await delay(200);
      assert(await first.js('('+panelVisible+')()'));
      assert.equal(await first.js('document.getElementById("close").checkVisibility({checkOpacity:true})'),
        mode==='visible'||mode==='restored');
      await rejectBoth(first,'native close '+mode);
      if(mode==='hidden')await rejectBoth(replacement,'native close hidden in background');
    }
    await first.js('document.getElementById("close").hidden=true');
    await replacement.click(false);
    await first.front();
    await Promise.all([first.reset(),replacement.reset()]);
    await delay(200);
    assert(await first.js('('+panelVisible+')() && document.getElementById("close").hidden'));
    const low='Gemini Neon (Low)';
    const unique=await jumpAtSource(root,request.conversationId,{op:'model'});
    assert(unique.ok && unique.model===low,JSON.stringify(unique));
    const selected=await service.handleAssist({...request,action:'current'});
    assert.equal(selected.ambiguous,false);
    assert.equal(selected.live,low);
    const exact=await service.handleAssist(request);
    assert(exact.ok && exact.level==='quote');
    const [only,closed]=await both();
    assert(!only.hidden && only.pressed==='true' && only.draft==='草稿');
    assert(only.visible && only.scroll>0 && only.highlight===request.anchor.exactQuote);
    assert(closed.pressed==='false' && closed.draft==='草稿' && !closed.highlight && closed.scroll===0);
    assert.equal(service.handleHealth().networkCallsMade,0);
    function restoreLayout(){
      const open=document.getElementById('open'),close=document.getElementById('close');
      open.after(close);
      close.removeAttribute('style');
      document.querySelector('[data-testid="aux-pane-split"]').remove();
      open.hidden=false;
      setPanel(true);
    }
    await first.js('('+restoreLayout+')()');
    await first.reset();
    await replacement.click(true);
    await rejectBoth(first,'restored routed panels');
    console.log('✓ 原生标题与受控面板可见、关闭按钮隐藏时双窗拒绝跟随和跳转，收起一侧后唯一前窗 Low 精确高亮');
    await first.click(false);
    await second.front();
    const restored=await service.handleAssist({...request,action:'current'});
    assert.equal(restored.live,labels[0]);
    assert.equal(restored.ambiguous,false);
    assert.equal((await service.handleAssist(request)).level,'quote');
    assert.equal((await replacement.state()).highlight,request.anchor.exactQuote);
    assert.equal((await first.state()).scroll,0);
    console.log('✓ 同一会话双面板，轮流前置均拒绝跟随和跳转，双窗滚动 0，收起一侧后唯一后台面板恢复');
    assert(await host.send('close',replacement.id));await replacement.clean();
    assert(await host.send('attach',replacement.id));await replacement.mounted();await replacement.jump();
    console.log('✓ 主动停用后入口、样式、高亮移除，按需重新发现并绑定窗口');
    assert(await host.send('close',first.id));await first.clean();
    assert(await host.send('close',second.id));await second.clean();
    const since=Date.now();
    await host.stop();
    await replacement.clean(21000);
    const elapsed=Date.now()-since;
    assert(elapsed>=10000 && elapsed<=21000);
    const renewed=bridge();
    assert(await renewed.send('attach',replacement.id));
    await replacement.mounted();
    const partial=await service.handleAssist(request);
    assert(!partial.ok && partial.code==='ambiguous' && partial.message.includes('无法唯一确认主窗口'));
    assert.equal((await replacement.state()).highlight,'');
    assert(await renewed.send('attach',first.id));await first.mounted();
    await replacement.jump();
    assert(await renewed.send('close',first.id));await first.clean();
    console.log('✓ 重连期间，同会话窗口尚未核实则拒绝，全部重新挂载后恢复模型和跳转');
    assert(await renewed.send('close',replacement.id));await replacement.clean();await renewed.stop();
    assert.equal(service.handleHealth().networkCallsMade,0);
    await until(()=>!readdirSync(dir).length,'IPC cleanup');
    console.log('✓ 异常退出后自动清理 '+elapsed+'ms，独立重连成功，IPC 残留 0，模型推理 0');
  } finally {
    await Promise.all([...workers].map(w=>w.terminate()));
    for(const client of clients)client.close();
    if(chrome?.pid&&chrome.exitCode===null&&chrome.signalCode===null){
      const done=once(chrome,'exit');chrome.kill();await done;
    }
    server.closeAllConnections();server.close();
    rmSync(root,{recursive:true,force:true,maxRetries:4,retryDelay:120});
  }
}

if(isMainThread)await run();else await bridgeWorker();
