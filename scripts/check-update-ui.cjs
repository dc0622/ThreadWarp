#!/usr/bin/env node
// Real headless Chrome, the standalone page and its bundled JS. Only the native
// flag and the release scenarios use an isolated UI contract fixture. The
// final preference check uses the real controller and a disposable home.
// No GitHub access, downloads, real installations, model calls or user data.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {launchChrome,connectWs,CDPClient,evalJs,waitFor}=require('./test-browser.cjs');
const root=path.resolve(__dirname,'..');
const current=require('../plugin/plugin.json').version;
const latest=current.split('.').map((n,i)=>i===2?Number(n)+1:n).join('.');
const checks=[], requests=[], errors=[];
const count=action=>requests.filter(x=>x.action===action).length;

async function run(){
  process.env.RECAP_DISABLE_OS_CLIPBOARD='1';
  const {startStandaloneServer}=await import('../plugin/sidecars/recap_pane/main.mjs');
  const {createUpdates}=await import('../plugin/sidecars/recap_pane/lib/updates.mjs');
  const {agyStats}=await import('../plugin/sidecars/recap_pane/lib/agy.mjs');
  const {testRows}=await import('./recap-cases.mjs');
  const work=path.join(root,'.work');
  fs.mkdirSync(work,{recursive:true});
  const dir=fs.mkdtempSync(path.join(work,'update-ui-'));
  let server,proc,ws;
  try{
    const cid=randomUUID();
    const logs=path.join(dir,'brain',cid,'.system_generated','logs');
    fs.mkdirSync(logs,{recursive:true});
    fs.writeFileSync(path.join(logs,'transcript_full.jsonl'),testRows.map(x=>JSON.stringify(x)).join('\n')+'\n');
    server=await startStandaloneServer({appDataDir:dir,defaultConversationId:cid,lockDefaultConversation:true});
    const base=server.baseUrl;
    const bundle=await (await fetch(base+'/recap.js',{redirect:'error'})).text();
    const flag=/\bconst nativeUpdates\s*=\s*false\s*;/g;
    assert.equal(bundle.match(flag)?.length,1,'找不到隔离环境的更新开关');
    const native=bundle.replace(flag,'const nativeUpdates=true;');
    const launch=await launchChrome(path.join(dir,'profile'));
    proc=launch.proc;
    ws=await connectWs(launch.browserWsUrl);
    const chrome=new CDPClient(ws);
    const {targetId}=await chrome.send('Target.createTarget',{url:'about:blank'});
    const {sessionId:sid}=await chrome.send('Target.attachToTarget',{targetId,flatten:true});
    const send=(method,params={})=>chrome.send(method,params,sid);
    const js=expr=>evalJs(chrome,sid,expr);
    const wait=(expr,ms=4500)=>waitFor(chrome,sid,expr,ms);
    const frames=()=>js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
    const check=async(name,test)=>{assert(await js(test),name);checks.push(name);};
    const received=async(action,expected)=>{
      for(let i=0;i<100 && count(action)<expected;i++)await delay(20);
      assert.equal(count(action),expected,action+' 请求数量不匹配');
    };
    const state=name=>'document.querySelector("#update-card").dataset.state==='+JSON.stringify(name);
    const shown='!document.querySelector("#update-card").hidden';
    const at=id=>'document.activeElement.id==='+JSON.stringify(id);
    const focus=id=>js('document.getElementById('+JSON.stringify(id)+').focus()');
    const size=async(width,height,dark=false)=>{
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:dark?'dark':'light'}]});
      await frames();
    };
    const capture=async name=>{
      if(process.env.THREADWARP_UI_PREVIEW!=='1')return;
      const folder=path.join(root,'verification');
      fs.mkdirSync(folder,{recursive:true});
      const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
      fs.writeFileSync(path.join(folder,'update-contract-'+name+'.png'),Buffer.from(shot.data,'base64'));
    };
    async function click(selector){
      const point=await js('(()=>{const b=document.querySelector('+JSON.stringify(selector)+');'+
        'const r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;'+
        'return r.width && r.height && b.contains(document.elementFromPoint(x,y))?{x,y}:null})()');
      assert(point,'无法点击 '+selector);
      for(const type of ['mousePressed','mouseReleased'])await send('Input.dispatchMouseEvent',{...point,button:'left',type,clickCount:1});
    }
    async function press(key,shift=false){
      const code={Enter:13,Tab:9,Escape:27}[key];
      for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{
        type,key,code:key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code,modifiers:shift?8:0,
        ...(type==='keyDown' && key==='Enter'?{text:'\r'}:{})
      });
      await frames();
    }
    let mode='standalone', stage='available', enabled=true, muted=false, prompt=true;
    let retry=false, holdPoll, holdShown, failNext=false, receiptSaved=false;
    const deny=()=>{errors.push('本地开关测试触发了联网或安装');throw Error();};
    const controller=installedVersion=>createUpdates({current,installedVersion,home:fs.realpathSync(dir),lookup:deny,download:deny,install:deny});
    let local=controller();
    const allowed=new Set(['status','poll','check','configure','install','skip','later','shown']);
    async function intercept({requestId,request:r}){
      const fulfill=(text,type='application/json',responseCode=200)=>send('Fetch.fulfillRequest',{
        requestId,responseCode,body:Buffer.from(text).toString('base64'),
        responseHeaders:[{name:'Content-Type',value:type+'; charset=utf-8'},{name:'Cache-Control',value:'no-store'}]
      });
      assert(r.url.startsWith(base+'/'),'出现非本机请求');
      if(mode!=='standalone' && r.url===base+'/recap.js')return fulfill(native,'application/javascript');
      if(r.url!==base+'/api/update')return send('Fetch.continueRequest',{requestId});
      assert.notEqual(mode,'standalone','隔离网页不应请求更新');
      assert.equal(r.method,'POST');
      const data=JSON.parse(r.postData),{action}=data;
      assert(allowed.has(action));
      const expected=['install','skip','later','shown'].includes(action)?{action,version:latest}:
        action==='configure'?{action,enabled:!enabled}:{action};
      assert.deepEqual(data,expected,'只能携带动作、目标版本或开关');
      requests.push(data);
      if(['preferences','restore','receipt'].includes(mode)){
        const result=await local.handle(data);
        if(action==='shown' && result.ok)receiptSaved=true;
        return fulfill(JSON.stringify(result));
      }
      if(failNext && action==='check'){failNext=false;return fulfill('','text/plain',503);}
      if(action==='configure')enabled=data.enabled;
      if(action==='skip' || action==='later')muted=true;
      if(action==='install')stage='installing';
      const body={ok:stage!=='error',current,latest:stage==='current'?current:latest,
        state:stage,checkedAt:Date.now(),enabled,muted,canRetry:retry,
        prompt:action==='poll' && enabled && prompt && !muted && stage==='available'};
      if(body.prompt)prompt=false;
      if(stage==='error')body.error='未能完成安装。上个版本已保留。';
      if(action==='poll' && holdPoll)await holdPoll;
      if(action==='shown' && holdShown)await holdShown;
      return fulfill(JSON.stringify(body));
    }
    chrome.on(sid+':Runtime.exceptionThrown',e=>errors.push(e.exceptionDetails.text));
    chrome.on(sid+':Fetch.requestPaused',e=>{
      intercept(e).catch(err=>{
        errors.push(String(err));
        send('Fetch.failRequest',{requestId:e.requestId,errorReason:'Aborted'}).catch(()=>{});
      });
    });
    for(const domain of ['Page','Runtime','Network'])await send(domain+'.enable');
    await send('Network.setCacheDisabled',{cacheDisabled:true});
    await send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Request'}]});
    async function open(name){
      mode=name;
      await send('Page.navigate',{url:base+'/?conversationId='+cid+'&case='+name});
      await wait('new URLSearchParams(location.search).get("case")==='+JSON.stringify(name)+' && document.querySelectorAll(".turn").length===5');
      await frames();
    }
    await size(378,560);
    await open('standalone');
    await delay(2200);
    await check('独立网页保留原版号且不检查更新','document.querySelector("#update-open").hidden && !document.querySelector("#update-brand") && document.querySelector("#runtime-version").innerText==="v'+current+'"');
    assert.equal(requests.length,0);
    await open('automatic');
    await wait(shown+' && '+state('available'));
    await received('shown',1);
    await check('提醒显示当前与新版且不抢焦点','document.activeElement===document.body && document.getElementById("update-current").innerText.includes("v'+current+'") && document.getElementById("update-new").innerText==="v'+latest+'" && scrollY===0');
    for(const [w,h,dark] of [[780,540,false],[378,570,false],[378,320,true],[280,310,true]]){
      await size(w,h,dark);
      await check('提醒及操作不遮挡右侧工具 '+w+'×'+h,'(()=>{const c=document.getElementById("update-card"),r=c.getBoundingClientRect();'+
        'return document.documentElement.dataset.theme==="'+(dark?'dark':'light')+'" && document.documentElement.scrollWidth<=innerWidth && r.top>=0 && r.left>=0 && r.bottom<=innerHeight && r.right<=document.getElementById("rail").getBoundingClientRect().left && c.scrollWidth<=c.clientWidth && r.height<180 && [...c.querySelectorAll("#update-close,#update-actions button")].every(b=>{const x=b.getBoundingClientRect();return x.width>0 && x.height>0 && b.contains(document.elementFromPoint(x.left+x.width/2,x.top+x.height/2))})})()');
      await capture(w+'x'+h);
    }
    assert.equal(count('shown'),1);
    checks.push('真实展示后确认一次，调整窗口大小不重复发送');
    await click('#update-later');
    await wait('document.querySelector("#update-card").hidden && !document.querySelector("#update-brand").hasAttribute("data-badge")');
    assert.equal(count('later'),1);
    assert.equal(count('install'),0);
    await open('muted');
    await check('稍后不自动重弹，页脚可手动查看','document.querySelector("#update-card").hidden && !document.querySelector("#update-open").hidden');
    await js('document.getElementById("update-open").scrollIntoView({block:"center"})');
    await click('#update-open');
    await wait(shown+' && '+at('update-close'));
    await check('280 像素宽手动检查与开关可操作','[...document.querySelectorAll("#update-settings button,#update-settings input")].every(b=>{const r=b.getBoundingClientRect();return r.width>0 && r.height>0 && b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})');
    await capture('manual');
    await press('Tab',true);
    await check('键盘退出回到页脚入口',at('update-open')+' && document.querySelector("#update-card").hidden');
    await press('Enter');
    await press('Tab');
    await check('键盘可直接进入更新操作',at('update-install'));
    await press('Escape');
    await check('Esc 收起不安装',at('update-open')+' && document.querySelector("#update-card").hidden');
    assert.equal(count('install'),0);
    await press('Enter');
    await click('#update-skip');
    await wait('document.querySelector("#update-card").hidden');
    await received('skip',1);
    await open('manual');
    await click('#update-brand');
    await wait(shown+' && '+state('available'));
    await click('#update-auto');
    await wait('!document.querySelector("#update-auto").checked && document.querySelector("#update-auto").getAttribute("aria-disabled")==="false"');
    assert.equal(count('configure'),1);
    assert.equal(enabled,false);
    stage='checking';
    await click('#update-check');
    await wait(state('checking'));
    await click('#update-check');
    await check('手动检查不重复请求，焦点不被进度刷新打断',at('update-check'));
    assert.equal(count('check'),1);
    stage='current';
    await wait(state('current'));
    await check('关闭自动检查后仍能手动查看结果',at('update-check')+' && document.querySelector("#update-info").innerText.includes("上次检查") && !document.querySelector("#update-auto").checked');
    await click('#update-auto');
    await wait('document.querySelector("#update-auto").checked && document.querySelector("#update-auto").getAttribute("aria-disabled")==="false"');
    assert.equal(count('configure'),2);
    failNext=true;
    await click('#update-check');
    await wait(state('error'));
    await check('服务不可用时提示重新检查，无误导安装按钮','document.querySelector("#update-actions").hidden && document.querySelector("#update-check").innerText==="重新检查"');
    stage='available';
    await click('#update-check');
    await wait(state('available'));
    await js('document.querySelector("#update-install").click()');
    await frames();
    assert.equal(count('install'),0,'脚本生成的点击不能确认更新');
    await focus('update-install');
    await press('Enter');
    await wait(state('installing'));
    await press('Enter');
    await click('#update-install');
    await delay(1250);
    await check('真实键盘确认后不可重复安装，轮询保持焦点',at('update-install')+' && '+state('installing'));
    assert.equal(count('install'),1);
    stage='error';
    retry=true;
    await wait(state('error'));
    await check('可重试的安装错误保留错误说明和同版重试','document.querySelector("#update-info").innerText.includes("上个版本") && document.querySelector("#update-install").innerText==="重试更新"');
    await capture('retry');
    await click('#update-install');
    await wait(state('installing'));
    await received('install',2);
    await click('#update-close');
    await check('可收起安装进度卡片继续阅读','document.querySelector("#update-card").hidden');
    stage='installed';
    await wait(state('installed')+' && '+shown);
    assert.equal(count('install'),2);
    await check('安装完成提示保存草稿和完整重启','document.querySelector("#update-actions").hidden && /草稿.*完全退出.*重新打开/.test(document.querySelector("#update-info").innerText)');
    await capture('installed');
    await click('#update-close');
    stage='current';retry=false;muted=false;prompt=true;
    await open('manual-latest');
    await click('#rail [data-view=decisions]');
    await check('决定视图保留正确标题与入口','document.getElementById("update-brand").innerText==="决定清单"');
    await click('#update-brand');
    await wait(shown+' && '+state('current'));
    stage='error';
    await click('#update-check');
    await wait(state('error'));
    await check('无法重试时只显示重新检查','document.getElementById("update-actions").hidden && document.getElementById("update-check").innerText==="重新检查"');
    stage='available';
    await click('#update-check');
    await wait(state('available'));
    await click('#update-close');
    await received('later',2);
    await open('manual-muted');
    await check('手动发现新版本后收起不立刻重弹','document.getElementById("update-card").hidden && !document.getElementById("update-brand").hasAttribute("data-badge")');
    assert.equal(count('shown'),1);
    checks.push('手动打开和检查都不发送自动提示确认');
    stage='available';retry=false;muted=false;prompt=true;
    let release;
    holdPoll=new Promise(r=>{release=r;});
    await size(378,570);
    await open('search');
    await click('#rail [data-panel=search]');
    await send('Input.insertText',{text:'索引'});
    release();
    holdPoll=null;
    await delay(250);
    await check('迟到提醒不遮挡正在输入的搜索',at('search-input')+' && document.querySelector("#search-input").value==="索引" && document.querySelector("#update-card").hidden');
    assert.equal(count('shown'),1);
    await press('Escape');
    await wait(shown+' && '+state('available'));
    await received('shown',2);
    await check('收起搜索后补发提示，无焦点抢占','!document.getElementById("update-card").contains(document.activeElement)');
    assert.equal(count('install'),2);
    prompt=true;
    await open('other-window');
    await wait(shown+' && '+state('available'));
    await received('shown',3);
    muted=true;
    await wait('document.getElementById("update-card").hidden');
    await check('另一窗口已跳过时自动收起，不覆盖该选择','!document.getElementById("update-brand").hasAttribute("data-badge")');
    assert.equal(count('later'),2);
    assert.equal(count('skip'),1);
    // Hold the first poll while a search is opened, then simulate a sleeping
    // window whose wall clock passes the reservation deadline.
    muted=false;prompt=true;
    holdPoll=new Promise(r=>{release=r;});
    await open('expired');
    await click('#rail [data-panel=search]');
    release();
    holdPoll=null;
    await wait(state('available'));
    await js('Date.now=(()=>{const now=Date.now;return ()=>now()+91000})()');
    await press('Escape');
    const prior=count('poll');
    await js('document.dispatchEvent(new Event("visibilitychange"))');
    await received('poll',prior+1);
    await frames();
    await check('等待超过 90 秒时丢弃旧提示，无权重复弹窗','document.getElementById("update-card").hidden');
    assert.equal(count('shown'),3);
    // This time the card exists, but a real foreground element obscures it.
    prompt=true;
    holdPoll=new Promise(r=>{release=r;});
    await open('covered');
    await js('(()=>{const el=document.createElement("div");el.id="cover";el.style.cssText="position:fixed;inset:0;z-index:99;background:white";document.body.append(el)})()');
    release();
    holdPoll=null;
    await wait(shown+' && '+state('available'));
    await frames();
    assert.equal(count('shown'),3);
    checks.push('提示被覆盖时不提前确认');
    holdShown=new Promise(r=>{release=r;});
    await js('document.getElementById("cover").remove()');
    await size(380,570);
    await received('shown',4);
    await click('#update-install');
    await received('install',3);
    await wait(state('installing'));
    release();
    holdShown=null;
    await frames();
    await check('展示确认迟到时仍可点击一次立即更新，焦点和进度不被覆盖',at('update-install')+' && '+state('installing'));
    stage='installed';
    await wait(state('installed'));
    // An older installation can be restored outside this sidecar. Use the
    // actual controller to generate the exact notice the stale window sees.
    stage='available';prompt=true;
    await open('before-restore');
    await received('shown',5);
    local.dispose();
    local=controller(()=>'0.3.10');
    const restored=await local.handle({action:'status'});
    assert.equal(restored.state,'unsupported');
    assert.match(restored.error,/已恢复到.*完全退出.*重新打开/);
    mode='restore';
    await js('document.dispatchEvent(new Event("visibilitychange"))');
    await wait(state('unsupported'));
    await check('实际控制器检测到旧版恢复，显示其重启说明并撤下安装操作',shown+' && document.getElementById("update-info").innerText==='+JSON.stringify(restored.error)+' && document.getElementById("update-actions").hidden && document.getElementById("update-settings").hidden');
    await capture('restored');
    local.dispose();
    local=controller();
    await open('preferences');
    await click('#update-brand');
    await wait('document.getElementById("update-auto").checked');
    await click('#update-auto');
    await wait('!document.getElementById("update-auto").checked && document.getElementById("update-auto").getAttribute("aria-disabled")==="false"');
    assert.equal((await local.handle({action:'status'})).enabled,false);
    await check('真实控制器已保存关闭自动检查','document.querySelector("#update-card").dataset.state==="idle"');
    local.dispose();
    local=controller();
    await open('preferences');
    await click('#update-brand');
    await wait('document.getElementById("update-auto").getAttribute("aria-disabled")==="false"');
    await check('重建真实控制器并重开网页后仍保留关闭选择','!document.getElementById("update-auto").checked');
    local.dispose();
    // The real journal must suppress a second window after the temporary
    // reservation expires. Only the release metadata and clock are fixtures.
    const bytes=fs.readFileSync(path.join(root,'plugin','plugin.json'));
    const offer={version:latest,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
    let now=Date.now();
    const home=fs.realpathSync(fs.mkdtempSync(path.join(dir,'receipt-')));
    const deps={current,home,lookup:()=>offer,now:()=>now,download:deny,install:deny};
    local=createUpdates(deps);
    assert.equal((await local.handle({action:'check'})).state,'available');
    await open('receipt');
    await wait(shown+' && '+state('available'));
    await received('shown',6);
    for(let i=0;i<100 && !receiptSaved;i++)await delay(20);
    assert(receiptSaved);
    now+=91000;
    const other=createUpdates(deps);
    const again=await other.handle({action:'poll'});
    assert.equal(again.state,'available');
    assert.equal(again.muted,false);
    assert.equal(again.prompt,false);
    checks.push('浏览器确认已写入真实控制器，超过 90 秒后另一窗口仍不重复提醒');
    local.dispose();
    other.dispose();
    assert.deepEqual(errors,[]);
    assert.equal(agyStats.requests,0);
    console.log(JSON.stringify({version:current,mode:'isolated UI contract',checks,passed:checks.length,
      requests:requests.length,modelCalls:agyStats.requests,errors},null,2));
  }finally{
    ws?.close();
    if(proc && proc.exitCode===null && proc.signalCode===null)await new Promise(resolve=>{
      const timer=setTimeout(()=>proc.kill('SIGKILL'),2500);
      proc.once('exit',()=>{clearTimeout(timer);resolve();});
      proc.kill('SIGTERM');
    });
    if(server)await server.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:90});
  }
}
run().catch(err=>{console.error(err,errors);process.exitCode=1;});
