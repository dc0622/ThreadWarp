#!/usr/bin/env node
// Real headless Chrome, the standalone page and its bundled JS. Only the native
// flag and the release scenarios use an isolated UI contract fixture. The
// preference and activity checks use the real controller and disposable homes.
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
  const {latestRelease,communityActivity}=await import('../plugin/sidecars/recap_pane/lib/github-release.mjs');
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
    const controller=installedVersion=>createUpdates({current,installedVersion,home:fs.realpathSync(dir),lookup:deny,activity:deny,download:deny,install:deny});
    let local=controller();
    const allowed=new Set(['status','poll','check','configure','install','skip','later','shown']);
    let delayed,expectedFeedMode,preferenceRead;
    chrome.on(sid+':Network.loadingFinished',e=>{
      if(preferenceRead?.networkId===e.requestId)preferenceRead.finished=true;
    });
    chrome.on(sid+':Network.loadingFailed',e=>{
      if(delayed?.networkId===e.requestId && e.canceled && e.errorText==='net::ERR_ABORTED')delayed.cancelled=true;
    });
    async function intercept({requestId,networkId,request:r}){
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
      const feed=mode==='community' && action==='activity' && ['releases','commits'].includes(data.feed);
      assert(allowed.has(action) || feed);
      const expected=feed?{action,feed:data.feed}:['install','skip','later','shown'].includes(action)?{action,version:latest}:
        action==='configure'?{action,enabled:!enabled}:{action};
      if(feed && expectedFeedMode)expected.mode=expectedFeedMode;
      assert.deepEqual(data,expected,'只能携带动作、目标版本或开关');
      requests.push(data);
      if(mode==='preferences' && (action==='poll' || action==='status')){
        assert(networkId);
        preferenceRead={action,networkId,finished:false};
      }
      if(['preferences','restore','receipt','community'].includes(mode)){
        const result=await local.handle(data);
        if(mode==='community' && action==='configure')enabled=result.enabled;
        if(feed && delayed?.feed===data.feed && !delayed.networkId){
          delayed.networkId=networkId;
          await delayed.gate;
          if(delayed.cancelled)return;
        }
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
    // The switch can show a default or a previous value while the new read
    // is in flight. Let that response reach this page before a click or reload.
    async function openPreferences(){
      async function completed(action){
        for(let i=0;i<200;i++){
          if(preferenceRead?.action===action && preferenceRead.finished)return frames();
          await delay(20);
        }
        throw Error('未收到当前页面的更新设置响应 '+action);
      }
      preferenceRead=null;
      await open('preferences');
      await completed('poll');
      await click('#update-brand');
      await completed('status');
    }
    await size(378,560);
    await open('standalone');
    await delay(2200);
    await check('独立网页保留原版号且不检查更新','document.querySelector("#update-open").hidden && !document.querySelector("#update-brand") && document.querySelector("#runtime-version").innerText==="v'+current+'"');
    await check('独立网页隐藏顶部更新与社区入口','document.querySelector("#update-shortcut").hidden && document.querySelector("#update-card").hidden');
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
    await capture('manual');
    await check('280 像素宽手动检查与开关可操作','[...document.querySelectorAll("#update-settings button,#update-settings input")].every(b=>{const r=b.getBoundingClientRect();return r.width>0 && r.height>0 && b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})');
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
    await openPreferences();
    await wait('document.getElementById("update-auto").checked');
    await click('#update-auto');
    await wait('!document.getElementById("update-auto").checked && document.getElementById("update-auto").getAttribute("aria-disabled")==="false"');
    assert.equal((await local.handle({action:'status'})).enabled,false);
    await check('真实控制器已保存关闭自动检查','document.querySelector("#update-card").dataset.state==="idle"');
    local.dispose();
    local=controller();
    await openPreferences();
    await wait('document.getElementById("update-auto").getAttribute("aria-disabled")==="false"');
    await check('重建真实控制器并重开网页后仍保留关闭选择','!document.getElementById("update-auto").checked');
    local.dispose();
    // The real journal must suppress a second window after the temporary
    // reservation expires. Only the release metadata and clock are fixtures.
    const bytes=fs.readFileSync(path.join(root,'plugin','plugin.json'));
    const offer={version:latest,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
    let now=Date.now();
    const home=fs.realpathSync(fs.mkdtempSync(path.join(dir,'receipt-')));
    const deps={current,home,lookup:()=>offer,now:()=>now,download:deny,install:deny,activity:deny};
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

    // Feed GitHub-shaped metadata through the real parser, controller and UI.
    // The only transport here is an in-memory response, never a network fetch.
    const repo='https://github.com/dc0622/ThreadWarp/', api='https://api.github.com/repos/dc0622/ThreadWarp/';
    const archive='conversation-recap-mac-v'+current+'.zip', beta='v'+latest+'-beta.1';
    const stable={tag_name:'v'+current,html_url:repo+'releases/tag/v'+current,draft:false,prerelease:false,
      published_at:'2026-01-01T00:00:00Z',name:'ThreadWarp <em>稳定版</em>',body:'- **原文定位**\n- [更新说明]('+repo+')',
      assets:[{name:archive,state:'uploaded',size:offer.size,digest:'sha256:'+offer.sha256,
        browser_download_url:repo+'releases/download/v'+current+'/'+archive}]};
    const preview={...stable,tag_name:beta,html_url:repo+'releases/tag/'+beta,prerelease:true,name:'预览 <b>Beta</b>'};
    const releases=[preview,stable,{...stable,draft:true}];
    const sha=createHash('sha1').update(bytes).digest('hex');
    const commits=[{sha,commit:{committer:{date:stable.published_at},message:'调整 <code>导航</code>\n详细说明'}}];
    let unavailable=false, rateLimited=false;
    const visited=[];
    async function metadata(url,options){
      assert.equal(options.credentials,'omit');
      assert.equal(options.referrerPolicy,'no-referrer');
      assert.equal(options.method,'GET');
      assert(!options.body);
      assert.deepEqual(Object.keys(options.headers).sort(),['Accept','User-Agent']);
      visited.push(url);
      if(url===api+'releases/latest')return Response.json(stable);
      if(url===api+'releases?per_page=5')return Response.json(releases);
      assert.equal(url,api+'commits?sha=main&per_page=5');
      if(rateLimited)return new Response(null,{status:429,headers:{'retry-after':'60'}});
      return Response.json(unavailable?{}:commits);
    }
    local=createUpdates({...deps,home:fs.realpathSync(fs.mkdtempSync(path.join(dir,'activity-'))),
      lookup:()=>latestRelease(metadata),activity:feed=>communityActivity(feed,metadata)});
    const start=requests.length;
    await size(780,650);
    await open('community');
    await check('原生顶部更新入口可见且标明目标面板',
      'document.querySelector("#update-shortcut[aria-controls=update-card][aria-expanded=false]").getClientRects().length===1');
    await click('#update-shortcut');
    await wait(shown+' && '+at('update-close')+' && '+state('idle'));
    await click('#update-check');
    await wait(state('current')+' && document.querySelector("#activity-list li")');
    const list='document.getElementById("activity-list")',selector='document.getElementById("activity-feed")';
    const link='document.getElementById("activity-link")', refresh='document.getElementById("activity-refresh")';
    const settled='!'+list+'.hasAttribute("aria-busy") && '+refresh+'.getAttribute("aria-disabled")!=="true"';
    // Verify the real keyboard activation path, cancelling browser navigation
    // at the final anchor so no request ever leaves the isolated page.
    await js('window.destinations=[];document.getElementById("community").addEventListener("click",e=>{'+
      'const a=e.target.closest("a");if(a){e.preventDefault();window.destinations.push(a.href)}})');
    const safeLink='a=>a.target==="_blank"&&a.relList.contains("noopener")&&a.relList.contains("noreferrer")&&a.referrerPolicy==="no-referrer"';
    await check('稳定版复用检查结果，发布标题按纯文本展示，说明仅保留链接文字',
      selector+'.value==="stable" && '+refresh+'.hidden && '+list+'.innerText.includes("<em>稳定版</em>") && '+
      '!'+list+'.querySelector("em,a") && Array.from('+list+'.querySelectorAll("li"),e=>e.innerText).join()==="原文定位,更新说明" && '+
      link+'.href==='+JSON.stringify(stable.html_url)+' && '+link+'.referrerPolicy==="no-referrer"');
    assert.deepEqual(visited,[api+'releases/latest']);
    await capture('community-stable');
    await check('稳定版标题提供键盘入口并复用已核对的发布页链接',
      '('+safeLink+')('+link+') && !!'+list+'.querySelector("button[role=link]")');
    await js(list+'.querySelector("button[role=link]").focus()');
    await press('Enter');
    assert.deepEqual(await js('window.destinations'),[stable.html_url]);
    await click('#update-auto');
    await wait('!document.getElementById("update-auto").checked && document.getElementById("update-auto").getAttribute("aria-disabled")==="false"');
    assert.equal((await local.handle({action:'status'})).enabled,false);
    await press('Tab');
    await check('关闭自动检查后，Tab 可进入社区来源选择器',at('activity-feed'));
    const select=async(feed,initial)=>{
      expectedFeedMode=undefined;
      await focus('activity-feed');
      await send('Input.dispatchKeyEvent',{type:'char',text:initial});
      await wait(selector+'.value==='+JSON.stringify(feed));
    };
    const refreshFeed=async()=>{
      expectedFeedMode='refresh';
      await click('#activity-refresh');
    };
    await select('releases','发');
    await wait(list+'.querySelectorAll("strong").length===2');
    await check('发布记录显示正式版和预发布，过滤草稿并按文本显示标题',
      list+'.innerText.includes("预发布 '+beta+'") && '+list+'.innerText.includes("正式版 v'+current+'") && '+
      list+'.innerText.includes("<b>Beta</b>") && !'+list+'.querySelector("b,em") && '+link+'.href==="'+repo+'releases"');
    assert.deepEqual(await js('Array.from('+list+'.querySelectorAll("strong a"),a=>a.href)'),[preview.html_url,stable.html_url]);
    await check('发布标题逐条链接到对应标签，日期可读，预发布和正式版分别标识',
      '[...'+list+'.querySelectorAll("a")].every('+safeLink+') && '+list+'.querySelectorAll(".activity-row time[datetime]").length===2 && '+
      list+'.querySelector("#activity-synced[datetime]") && '+
      list+'.querySelector("[data-kind=preview] .activity-badge").innerText.includes("预发布") && '+
      list+'.querySelector("[data-kind=release] .activity-badge").innerText.includes("正式版")');
    await press('Tab');
    await press('Tab');
    await press('Enter');
    assert.deepEqual(await js('window.destinations'),[stable.html_url,preview.html_url]);
    await focus('activity-feed');
    for(const [w,h,dark] of [[780,650,false],[378,320,true],[280,310,false]]){
      await size(w,h,dark);
      await js(selector+'.scrollIntoView({block:"center"})');
      await frames();
      await capture('community-'+w+'x'+h);
      await check('社区动态可切换、刷新且未遮住工具栏 '+w+'×'+h,
        '(()=>{const c=document.getElementById("update-card"),r=c.getBoundingClientRect();'+
        'const a='+selector+'.getBoundingClientRect(),b='+refresh+'.getBoundingClientRect();'+
        'return a.right<=b.left && a.bottom>b.top && b.bottom>a.top && c.scrollWidth<=c.clientWidth && r.left>=0 && r.top>=0 && r.bottom<=innerHeight && '+
        'r.right<=document.getElementById("rail").getBoundingClientRect().left && ['+selector+','+refresh+'].every(b=>{'+
        'const x=b.getBoundingClientRect();return x.width && x.height && !b.disabled && b.contains(document.elementFromPoint(x.left+x.width/2,x.top+x.height/2))})})()');
    }
    // Hold an already parsed release list and switch to commits before it arrives.
    now+=16000;
    delayed={feed:'releases',gate:new Promise(r=>{release=r;})};
    await refreshFeed();
    for(let i=0;i<100 && !delayed.networkId;i++)await delay(20);
    assert(delayed.networkId);
    await select('commits','主');
    await wait(list+'.innerText.includes("'+sha.slice(0,7)+'")');
    for(let i=0;i<100 && !delayed.cancelled;i++)await delay(20);
    assert(delayed.cancelled,'切换社区来源时未取消旧请求');
    release();
    await frames();
    await check('切换到主线提交取消迟到的发布请求，标题只显示首行且无 HTML',
      list+'.innerText.includes("调整 <code>导航</code>") && !'+list+'.querySelector("code") && '+
      '!/详细说明|预发布/.test('+list+'.innerText) && '+link+'.href==="'+repo+'commits/main/" && '+at('activity-feed'));
    await check('提交显示短 SHA，链接使用完整提交标识并在新窗口打开',
      '('+safeLink+')('+list+'.querySelector("strong a")) && '+list+'.querySelector("strong a").href==="'+repo+'commit/'+sha+'" && '+
      list+'.querySelector(".activity-badge").textContent==="'+sha.slice(0,7)+'"');
    await size(780,650);
    const lastSync='document.getElementById("activity-synced").dateTime';
    await js('window.latestLink='+list+'.querySelector("a");window.latestTime='+lastSync);
    now+=16000;
    unavailable=true;
    await refreshFeed();
    await wait(list+'.innerText.includes("无法读懂")');
    await check('手动刷新失败保留同一条原链接和上次成功的时间，并告知失败原因',
      settled+' && '+list+'.querySelector("a")===latestLink && '+lastSync+'===latestTime && '+
      list+'.innerText.includes("刷新失败") && '+list+'.innerText.includes("上次同步")');
    await check('社区动态错误不影响稳定版状态或自动检查开关',
      state('current')+' && !'+refresh+'.disabled && !document.getElementById("update-auto").checked && document.getElementById("update-actions").hidden');
    now+=6000;
    unavailable=false;
    await refreshFeed();
    await wait(settled+' && '+list+'.innerText.includes("'+sha.slice(0,7)+'")');
    await check('结果不变时手动重试复用原链接，更新时间并清除错误',
      list+'.querySelector("a")===latestLink && '+lastSync+'!==latestTime && !'+list+'.innerText.includes("刷新失败")');
    await select('stable','最');
    await check('手动刷新可恢复，切回稳定版时复用发布说明',
      refresh+'.hidden && '+link+'.href==='+JSON.stringify(stable.html_url)+' && '+list+'.querySelectorAll("li").length===2');
    await press('Escape');
    await check('关闭社区面板后焦点返回顶部入口',at('update-shortcut')+' && document.getElementById("update-card").hidden');
    assert(requests.slice(start).every(r=>['status','poll','check','configure','activity'].includes(r.action)));
    assert.equal(visited.filter(url=>url===api+'releases/latest').length,1);
    assert.equal(visited.filter(url=>url===api+'releases?per_page=5').length,2);
    assert.equal(visited.filter(url=>url===api+'commits?sha=main&per_page=5').length,3);
    checks.push('浏览社区动态只读取匿名元数据，未安装、跳过或推迟任何版本');

    // Advance both clocks while retaining the real controller cache and the
    // UI's visibility listener. A user can disable polling in another pane.
    const advance=async ms=>{
      now+=ms;
      await js('Date.now=(()=>{const before=Date.now;return ()=>before()+('+ms+')})()');
    };
    const wake=async(action='status')=>{
      const before=count(action);
      await js('document.dispatchEvent(new Event("visibilitychange"))');
      await received(action,before+1);
      await frames();
    };
    const commitCalls=()=>visited.filter(url=>url===api+'commits?sha=main&per_page=5').length;
    await click('#update-shortcut');
    await wait(shown+' && '+state('current'));
    await select('commits','主');
    await wait(settled+' && '+list+'.innerText.includes("'+sha.slice(0,7)+'")');
    assert.equal(commitCalls(),3,'重开面板应复用刚读过的列表');
    expectedFeedMode='auto';
    await advance(121000);
    await wake();
    assert.equal(commitCalls(),3,'自动检查已关闭，不得后台读取社区动态');
    unavailable=true;
    await click('#update-auto');
    await wait('document.getElementById("activity-time").innerText.includes("刷新失败")');
    await check('后台刷新失败时保留列表并标明旧结果',
      list+'.innerText.includes("'+sha.slice(0,7)+'") && !'+refresh+'.disabled && '+state('current'));
    assert.equal(commitCalls(),4);
    unavailable=false;
    await refreshFeed();
    await wait(settled+' && '+list+'.innerText.includes("'+sha.slice(0,7)+'") && !'+refresh+'.disabled');
    assert.equal(commitCalls(),5,'手动刷新应立即绕过刚才的失败缓存');
    await check('恢复联网后可立即手动刷新，清除过时提示',
      '!document.getElementById("activity-time").innerText.includes("刷新失败")');
    expectedFeedMode='auto';
    await advance(-180000);
    await wake();
    await wait(settled+' && !'+refresh+'.disabled && '+list+'.innerText.includes("'+sha.slice(0,7)+'")');
    assert.equal(commitCalls(),6,'系统时间回拨后不能长时间停用动态刷新');
    await press('Escape');
    await advance(121000);
    await wake('poll');
    assert.equal(commitCalls(),6,'收起更新面板后不应刷新动态');
    assert.equal((await local.handle({action:'status'})).state,'current');
    checks.push('开关、时钟回拨、收起面板均遵守自动刷新边界，不改变安装状态');

    // Public history from this repository. Newer entries arrive while the
    // reader is partway down the list in a small window.
    const history=[
      ['0097a004aec459bc49962a1b844093548189c8e2','20:52:55','Add LINUX DO community acknowledgments to bilingual READMEs'],
      ['4c245771f9b19a7921a7237e9a3fa2f494b31f10','15:53:51','Make macOS Enhanced Mode an instant hot-toggle with persistent preference (0.7.1)'],
      ['433b233940b7bd87a1dc33e571e7fb14c0ef287c','15:30:03','Add in-UI macOS Enhanced Mode toggle and direct-launch app icon (0.7.0)'],
      ['a39d7e23d9b23eaf648cd501b8c6b0b839b5965c','14:52:37','Revamp bilingual README with representative 7-turn engineering walkthrough screenshots'],
      ['2c50ae9a1262efe05f24b43371248dec9be95d5c','14:29:31','Restore enhanced mode detection for macOS Applications folders (0.6.2)']
    ].map(([sha,clock,message])=>({sha,commit:{committer:{date:'2026-12-29T'+clock+'+08:00'},message}}));
    commits.splice(0,commits.length,...history.slice(1));
    await size(378,352,true);
    await click('#update-shortcut');
    await wait(shown+' && '+state('current'));
    await select('commits','主');
    await wait(list+'.querySelectorAll("a").length===4');
    const card='document.getElementById("update-card")';
    await js('window.readingLink='+list+'.querySelectorAll("a")[2];readingLink.focus();readingLink.scrollIntoView({block:"center"})');
    await frames();
    const startTop=await js(card+'.scrollTop'), viewportY=await js('readingLink.getBoundingClientRect().top');
    assert(startTop>0);
    expectedFeedMode='auto';
    const refreshTimeline=async()=>{
      const before=count('activity');
      await advance(121000);
      await wake();
      await received('activity',before+1);
      await wait('!'+list+'.hasAttribute("aria-busy")');
    };
    await refreshTimeline();
    await check('列表无变化时保留原链接、键盘焦点和滚动位置',
      'document.activeElement===readingLink && '+card+'.scrollTop==='+startTop);
    commits.unshift(history[0]);
    await refreshTimeline();
    await check('新增提交时显示数量，保留原提交焦点和屏幕位置',
      'document.getElementById("activity-time").innerText.includes("新增 1 条") && '+
      'document.activeElement.href===readingLink.href && Math.abs(document.activeElement.getBoundingClientRect().top-'+viewportY+')<=1');
    assert.deepEqual(await js('Array.from('+list+'.querySelectorAll("strong a"),a=>a.href)'),history.map(item=>repo+'commit/'+item.sha));
    await press('Enter');
    assert.deepEqual(await js('window.destinations'),[stable.html_url,preview.html_url,repo+'commit/'+history[3].sha]);
    for(const [w,h,dark] of [[780,840,false],[378,720,true],[280,360,false]]){
      await size(w,h,dark);
      await js(selector+'.focus();'+list+'.scrollIntoView({block:"start"})');
      await frames();
      await check('长提交标题自然换行，时间线在 '+w+' 像素宽度内无横向溢出',
        card+'.scrollWidth<='+card+'.clientWidth && [...'+list+'.querySelectorAll("a")].every(a=>a.scrollWidth<=a.clientWidth+1)');
      await capture('timeline-'+w+'x'+h);
    }
    assert.equal(commitCalls(),9);
    // Exercise long Chinese headings using published tags and local changelog
    // titles. Selecting releases must never change the approved stable link.
    const tags=[
      ['v0.7.1','15:53:51','增强模式改为零重启即时热开关与偏好持久化'],
      ['v0.7.0','15:34:07','侧栏内置增强模式一键开关与直启图标'],
      ['v0.6.2','14:29:31','恢复 Mac 增强模式入口'],
      ['v0.6.1','14:19:53','修复 Mac 客户端内安装失败']
    ].map(([tag_name,clock,name])=>({tag_name,name,published_at:'2026-12-29T'+clock+'+08:00',
      html_url:repo+'releases/tag/'+tag_name,prerelease:false,draft:false}));
    const originalTitle=tags[0].name;
    tags[0].name='ThreadWarp '+tags[0].tag_name.slice(1)+' · '+originalTitle;
    releases.splice(0,releases.length,...tags);
    await select('releases','发');
    await wait(list+'.querySelectorAll("a").length===4');
    assert.deepEqual(await js('Array.from('+list+'.querySelectorAll("a"),a=>a.href)'),tags.map(item=>item.html_url));
    assert.deepEqual(await js('[...'+list+'.querySelectorAll("a")].map(a=>[a.textContent,a.title])'),
      [[originalTitle,tags[0].name],...tags.slice(1).map(r=>[r.name,''])]);
    checks.push('仅去掉与发布标记重复的标题前缀，悬停可读原题');
    for(const [w,h,dark] of [[780,730,false],[378,740,true],[280,430,false]]){
      await size(w,h,dark);
      await js(selector+'.scrollIntoView({block:"start"})');
      await frames();
      await check('中文发布标题及日期在 '+w+' 像素宽度内无横向溢出',
        card+'.scrollWidth<='+card+'.clientWidth && [...'+list+'.querySelectorAll("a")].every(a=>a.scrollWidth<=a.clientWidth+1)');
      await capture('tags-'+w+'x'+h);
    }
    // Remember only the last successful page for each source. A delayed
    // response, a failed manual check and a rate limit must not erase it.
    await press('Escape');
    await wait(selector+'.value==="stable" && document.getElementById("update-card").hidden');
    assert.equal(await js(link+'.href'),stable.html_url);
    await size(378,430,true);
    await click('#update-shortcut');
    await wait(shown+' && '+state('current'));
    now+=16000;
    rateLimited=true;
    delayed={feed:'commits',gate:new Promise(r=>{release=r;})};
    await select('commits','主');
    for(let i=0;i<100 && !delayed.networkId;i++)await delay(20);
    assert(delayed.networkId);
    const timeline='Array.from('+list+'.querySelectorAll("strong a"),a=>a.href)';
    assert.deepEqual(await js(timeline),history.map(item=>repo+'commit/'+item.sha));
    await check('重开面板后切回同一来源，读取期间可读原列表且无其他来源的记录',
      list+'.innerText.includes("正在刷新") && '+refresh+'.getAttribute("aria-disabled")==="true"');
    await focus('activity-refresh');
    await press('Enter');
    assert.equal(commitCalls(),10);
    release();
    await wait(settled+' && '+list+'.innerText.includes("请求受限")');
    const retryAt=Math.ceil((now+60000)/60000)*60000;
    await check('限流时可以继续阅读，重试时间向上取整到分钟，焦点停在刷新按钮',
      at('activity-refresh')+' && '+list+'.innerText.includes(new Date('+retryAt+').toLocaleString("zh-CN",'+
      '{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})+" 后再试")');
    await capture('community-limited');
    now+=59000;
    rateLimited=false;
    expectedFeedMode='refresh';
    await press('Enter');
    await wait(settled);
    assert.equal(commitCalls(),10,'限流期间重试不得额外查询');
    assert.deepEqual(await js(timeline),history.map(item=>repo+'commit/'+item.sha));
    now+=1001;
    commits.unshift({sha,commit:{committer:{date:stable.published_at},message:'新的主线提交'}});
    await press('Enter');
    await wait(settled+' && '+list+'.innerText.includes("新增 1 条")');
    assert.equal(commitCalls(),11);
    await check('重试成功后按标识突出新增记录，并清除限流提示',
      list+'.querySelectorAll("[data-new]").length===1 && '+list+'.querySelector("[data-new]").dataset.id==="'+sha+'" && '+
      list+'.querySelector("[data-new] a").getAttribute("aria-description")==="本次新增" && !'+list+'.innerText.includes("请求受限")');

    // A reader who scrolls without clicking a link also needs continuity.
    await size(280,310);
    await wait(selector+'.value==="commits" && '+settled+' && '+list+'.querySelectorAll("a").length===5');
    await js('document.activeElement.blur();window.reference='+list+'.querySelectorAll(".activity-row")[1];'+
      card+'.scrollTop+=reference.getBoundingClientRect().top-'+card+'.getBoundingClientRect().top-10');
    await frames();
    const anchor=await js('reference.querySelector("a").getBoundingClientRect().top');
    commits.unshift(commits.pop());
    expectedFeedMode='auto';
    await refreshTimeline();
    await check('滚动阅读时插入新记录，原文链接留在原位且不抢焦点',
      'document.activeElement===document.body && Math.abs('+list+'.querySelectorAll("a")[2].getBoundingClientRect().top-'+anchor+')<=1 && '+
      list+'.querySelectorAll("a")[2].href===reference.querySelector("a").href');
    await js(list+'.querySelectorAll("a")[4].focus()');
    commits.unshift(commits.pop());
    await refreshTimeline();
    await check('键盘正在读的记录移出列表后，可见的来源选择器接住焦点',
      at('activity-feed')+' && '+selector+'.getBoundingClientRect().top>='+card+'.getBoundingClientRect().top && '+
      selector+'.getBoundingClientRect().bottom<='+card+'.getBoundingClientRect().bottom');

    releases.unshift(preview);
    await select('releases','发');
    await wait(settled+' && '+list+'.innerText.includes("新增 1 条")');
    assert.deepEqual(await js(timeline),[preview.html_url,...tags.map(item=>item.html_url)]);
    await check('重新选择发布记录只与上次的发布列表比较，预发布仍然不能安装',
      list+'.querySelector("[data-new]").dataset.id==='+JSON.stringify(beta)+' && document.getElementById("update-actions").hidden');

    await press('Escape');
    await wait(selector+'.value==="stable" && document.getElementById("update-card").hidden');
    assert.equal(await js(link+'.href'),stable.html_url);
    assert(requests.slice(start).every(r=>['status','poll','check','configure','activity'].includes(r.action)));
    local.dispose();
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
