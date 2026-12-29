#!/usr/bin/env node
// Exercise only a fresh kit matching this checkout. No CLI, personal browser,
// file picker, model or real transcript is used by this test.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolveTestShell} from '../test-shell.cjs';
import {launchChrome,connectWs,CDPClient,evalJs,waitFor} from '../test-browser.cjs';

const script=fileURLToPath(import.meta.url),root=resolve(dirname(script),'../..');
const win=process.platform==='win32';
const actions=['Preview','Read','Install','Status','Restore'];
const source=name=>fs.readFileSync(join(root,name));
const {version}=JSON.parse(source('plugin/plugin.json'));
const files=JSON.parse(source('scripts/plugin-files.json'));
const quote='1840 毫秒降到 190 毫秒',fullName='Transcript_FULL.JSONL';

function verifyKit(kit) {
  assert(fs.lstatSync(kit).isDirectory(),'Expected a fresh unpacked Windows kit');
  const expected=new Map();
  for(const rel of [...files.map(name=>'plugin/'+name),'scripts/preview.mjs',
    'scripts/windows/launch.mjs','scripts/windows/manage-windows.mjs','scripts/windows/paths.mjs','scripts/windows/reader.mjs'])
    expected.set(rel,source(rel));
  const crlf=path=>source(path).toString().replace(/\r?\n/g,'\r\n');
  const template=crlf('scripts/windows/launcher.cmd');
  for(const name of actions)
    expected.set(name+'.cmd',Buffer.from(template.replace('TW_ACTION',name.toLowerCase())));
  expected.set('README.txt',Buffer.from(crlf('scripts/windows/README.txt')));
  expected.set('manifest.sha256.json',source('dist/manifest.sha256.json'));
  const prior={};
  for(const [,major,minor,patch,hash] of source('scripts/manage.mjs').toString().matchAll(
    /^export const release_(\d+)_(\d+)_(\d+)='([0-9a-f]{64})';\r?$/gm)) {
    if(+major || +minor>=8)prior[[major,minor,patch].join('.')]=hash;
  }
  assert(prior['0.8.0']);
  expected.set('windows-upgrades.json',Buffer.from(JSON.stringify(prior,null,2)+'\n'));
  const list=prefix=>fs.readdirSync(join(kit,prefix),{withFileTypes:true}).flatMap(entry=>{
    assert(entry.isFile() || entry.isDirectory(),'Unexpected link in kit');
    const name=prefix+entry.name;
    if(entry.isFile())return [name];
    const children=list(name+'/');
    assert(children.length,'Unexpected empty directory '+name);
    return children;
  });
  assert.deepEqual(list('').sort(),[...expected.keys()].sort());
  for(const [name,bytes] of expected)assert(fs.readFileSync(join(kit,name)).equals(bytes),name+' differs from source');
  return expected.size;
}

function launchChecks(kit) {
  const count=verifyKit(kit);
  const opts={cwd:kit,encoding:'utf8',timeout:30000,windowsHide:true,stdio:['ignore','pipe','pipe']};
  for(const title of actions) {
    const action=title.toLowerCase();
    const check=output=>{
      const result=JSON.parse(output.trim().split(/\r?\n/).at(-1));
      assert.deepEqual(result,{ok:true,action,version,files:files.length});
    };
    check(execFileSync(process.execPath,['scripts/windows/launch.mjs',action,'--check'],opts));
    if(win)check(execFileSync(process.env.ComSpec,['/d','/c',title+'.cmd','--check'],opts));
  }
  assert.equal(verifyKit(kit),count);
  assert(!fs.existsSync(join(homedir(),'.gemini')));
  assert.deepEqual(fs.readdirSync(tmpdir()),[]);
  console.log(JSON.stringify({platform:process.platform,node:process.versions.node,version,files:count,
    launchers:actions,cmdChecks:win?actions.length:0,jsChecks:actions.length}));
}

function session(url) {
  const {origin,searchParams}=new URL(url),id=searchParams.get('conversationId');
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  assert(id && url===origin+'/?conversationId='+id && /^[0-9a-f-]{36}$/.test(id));
  async function request(route,params={}) {
    const opts={signal:AbortSignal.timeout(12000),redirect:'error'};
    if(route!=='health')Object.assign(opts,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({conversationId:id,...params})});
    const response=await fetch(origin+'/api/'+route,opts);
    assert.equal(response.status,200,route);
    assert.equal(response.headers.get('cache-control'),'no-store');
    return response.json();
  }
  return {url,origin,id,request};
}

// Time the complete interactions on real hardware. Assert the result and the
// absence of a full redraw, without imposing a speed threshold on shared CI.
async function longSnapshot({url,send,js,wait,frames,click,key,routes,errors,external,count,needle}) {
  const middle=count/2, target=middle+1;
  const began=performance.now();
  await send('Page.navigate',{url});
  await wait("document.querySelectorAll('#content .turn').length==="+count,45000);
  await frames();
  const loaded=performance.now();
  await click('#turn-'+middle+' [data-bookmark]');
  await frames();
  const marked=performance.now();
  assert.equal(await js("document.querySelector('#resume-panel [role=progressbar]')?.getAttribute('aria-valuenow')"),String(middle));
  await js("window.scrollTo({top:0,behavior:'instant'});window.nextCard=document.querySelector('#turn-"+target+"');true");
  await frames();
  assert(await js("window.nextCard.getBoundingClientRect().top>innerHeight*10"));
  const start=performance.now();
  await key('r','KeyR',82);
  assert(await js("document.activeElement===window.nextCard && window.nextCard.isConnected && Math.abs(window.nextCard.getBoundingClientRect().top)<32"));
  assert.equal(await js("document.querySelector('#turn-counter').textContent"),'第'+target);
  const arrived=performance.now();
  await key('f','KeyF',70,2);
  await send('Input.insertText',{text:needle});
  const hit='#turn-'+(count-1)+' .ai .search-hit';
  await wait("document.querySelector('"+hit+" mark')");
  assert.equal(await js("document.querySelector('"+hit+" mark')?.textContent"),needle);
  await key('F3','F3',114);
  await click(hit);
  await wait("document.querySelector('#drawer[open] #drawer-body mark')");
  assert.equal(await js("document.querySelector('#drawer-body mark')?.textContent"),needle);
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  assert(routes.includes('/api/recap') && routes.includes('/api/original'));
  assert(!routes.includes('/api/assist') && !routes.includes('/api/copy'));
  console.log(JSON.stringify({platform:process.platform,longSnapshot:count,resumedAt:target,
    initialMs:Math.round(loaded-began),bookmarkMs:Math.round(marked-loaded),resumeMs:Math.round(arrived-start),
    reusedCard:true,sourceTurn:count-1,externalRequests:external.length}));
}

async function browser({url,origin,id},long=null) {
  const downloadPath=join(tmpdir(),long?'长对话下载':'下载');
  fs.mkdirSync(downloadPath);
  const {proc,browserWsUrl}=await launchChrome(join(tmpdir(),long?'long-profile':'profile'));
  const exit=once(proc,'exit');
  let chrome,ws;
  try {
    ws=await connectWs(browserWsUrl);
    chrome=new CDPClient(ws);
    const {product}=await chrome.send('Browser.getVersion');
    await chrome.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath,eventsEnabled:true});
    const {targetId}=await chrome.send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await chrome.send('Target.attachToTarget',{targetId,flatten:true});
    const send=(method,params={})=>chrome.send(method,params,sessionId);
    const js=expr=>evalJs(chrome,sessionId,expr);
    const wait=(expr,timeout=10000)=>waitFor(chrome,sessionId,expr,timeout);
    const frames=()=>js('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
    const external=[],errors=[],routes=[],copies=[];
    let download;
    chrome.on('Browser.downloadProgress',event=>{download=event.state;});
    chrome.on('Runtime.exceptionThrown',event=>errors.push(event.exceptionDetails.text));
    chrome.on('Network.webSocketCreated',()=>external.push('WebSocket'));
    const local=address=>address.startsWith(origin+'/') || address.startsWith('blob:'+origin+'/') || address.startsWith('data:');
    chrome.on('Network.requestWillBeSent',({request})=>{
      if(request.url===origin+'/api/copy')copies.push(JSON.parse(request.postData));
      if(!local(request.url))external.push('non-local request');
      else if(request.url.startsWith(origin+'/api/'))routes.push(new URL(request.url).pathname);
    });
    chrome.on('Fetch.requestPaused',({requestId,request})=>{
      if(!local(request.url))external.push('blocked non-local request');
      const next=local(request.url)?send('Fetch.continueRequest',{requestId}):
        send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
      next.catch(error=>errors.push(error.message));
    });
    for(const domain of ['Page','Runtime','Network','Fetch'])await send(domain+'.enable');
    const size=width=>send('Emulation.setDeviceMetricsOverride',{width,height:840,deviceScaleFactor:1,mobile:false});
    const show=async selector=>{
      await js('document.querySelector('+JSON.stringify(selector)+')?.scrollIntoView({block:"center",behavior:"instant"})');
      await frames();
    };
    async function click(selector) {
      await show(selector);
      const pos=await js(`(()=>{
        const el=document.querySelector(${JSON.stringify(selector)});
        if(!el?.checkVisibility() || el.disabled)return null;
        const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
        return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
      })()`);
      assert(pos,'Not clickable '+selector);
      for(const type of ['mousePressed','mouseReleased'])
        await send('Input.dispatchMouseEvent',{...pos,type,button:'left',clickCount:1});
    }
    async function key(key,code,number,modifiers=0) {
      for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',
        {type,key,code,modifiers,windowsVirtualKeyCode:number,nativeVirtualKeyCode:number});
      await frames();
    }
    async function layout(name) {
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
      await frames();
      const overflow=await js(`[...document.querySelectorAll('html,body,.app,#snapshot-note,#resume-panel,#content,#tool-panel,#export-rendered,#compat-summary,#drawer,#drawer-body')]
        .filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth).map(el=>el.id || el.tagName)`);
      assert.deepEqual(overflow,[],name+' overflows');
      const active=await js(`[...document.querySelectorAll('[data-assist],[data-panel=model],[data-match=smart],#drawer-host,#enhanced-shortcut,[data-direct],#btn-refresh,#update-shortcut')]
        .filter(el=>el.checkVisibility()).map(el=>el.id || el.textContent)`);
      assert.deepEqual(active,[],name+' shows features unavailable in a snapshot');
      if(process.env.THREADWARP_PROOF_DIR) {
        await js('document.fonts.ready.then(()=>true)');
        const image=await send('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(join(process.env.THREADWARP_PROOF_DIR,'snapshot-'+name+'.png'),
          Buffer.from(image.data,'base64'),{flag:'wx'});
      }
    }
    await size(390);
    if (long) {
      await longSnapshot({url,send,js,wait,frames,click,key,routes,errors,external,...long});
      return;
    }
    await send('Page.navigate',{url});
    await wait("document.querySelectorAll('.turn').length===7");
    assert(await js("document.querySelector('#reader-label').innerText.includes('只读快照')"));
    assert(await js("document.querySelector('#snapshot-note').checkVisibility() && document.querySelector('#snapshot-note').innerText.includes('Read.cmd')"));
    await click('#reader-label');
    await wait("document.querySelectorAll('#compat-summary .compat-row').length>=4");
    const info=await js("document.querySelector('#compat-summary').innerText");
    assert.match(info,/只读快照/);
    if(win)assert.match(info,/Windows/);
    assert.match(info,/transcript_full\.jsonl/); // Generic log kind from the UI, never the selected path.
    assert(!info.includes(id) && !info.includes(fullName) && !info.includes('会话 日志') && !info.includes(quote));
    await layout('compat');
    await click('#tray-close');
    await key('f','KeyF',70,2);
    await wait("document.activeElement.id==='search-input'");
    await send('Input.insertText',{text:quote});
    await wait("document.querySelector('#turn-6 .ai .search-hit mark')?.textContent==="+JSON.stringify(quote));
    await key('F3','F3',114);
    await wait("document.querySelector('#turn-6 .hit-group[aria-current=true]')");
    await click('#turn-6 .ai .search-hit');
    await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')?.textContent==="+JSON.stringify(quote));
    assert.match(await js("document.querySelector('#drawer-title').innerText"),/第 6\/7 轮.*AI 原文/);
    assert.match(await js("document.querySelector('#drawer-body').innerText"),/生产环境尚未验证/);
    await wait(`(()=>{
      const mark=document.querySelector('#drawer-body mark'),rects=[...mark.getClientRects()];
      return rects.length>0 && rects.every(r=>r.width && r.height &&
        mark.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)));
    })()`);
    await layout('quote');
    await click('#drawer-close');
    await key('f','KeyF',70,2);
    await wait("document.activeElement.id==='search-input'");
    await click('[data-tools=search] [data-action=reset-filters]');
    await wait("document.querySelectorAll('.turn').length===7 && document.querySelector('#tool-panel').hidden");
    await click('#turn-4 [data-bookmark]');
    await click('#turn-6 [data-pin]');
    const progress="document.querySelector('#resume-panel [role=progressbar][aria-valuenow=\"4\"][aria-valuemax=\"7\"]')";
    await wait(progress);
    await wait("document.querySelector('#turn-6 [data-pin][aria-pressed=true]')");
    for(const kind of ['bookmark','pins']) {
      const key=JSON.stringify('recap:v1:'+id+':'+kind);
      assert(await js('sessionStorage.getItem('+key+') && !localStorage.getItem('+key+')'));
    }
    // A reload acknowledgement alone can still refer to the previous document.
    let loaded=false;
    chrome.on('Page.loadEventFired',()=>{loaded=true;});
    await send('Page.reload',{ignoreCache:true});
    for(let i=0;i<250 && !loaded;i++)await delay(40);
    assert(loaded,'Snapshot did not reload');
    await wait(progress);
    await wait("document.querySelector('#turn-6 [data-pin][aria-pressed=true]')");
    await wait("document.querySelector('#turn-4.at-bookmark [data-bookmark][aria-pressed=true]')");
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert(await js("matchMedia('(prefers-reduced-motion: reduce)').matches"));
    await js("window.scrollTo({top:0,behavior:'instant'});window.firstUnread=document.querySelector('#turn-5');true");
    await frames();
    assert(await js("window.firstUnread.getBoundingClientRect().top>innerHeight"),'未读目标必须在屏幕外');
    await key('r','KeyR',82);
    assert(await js("document.activeElement.id==='turn-5' && document.activeElement===window.firstUnread && window.firstUnread.getBoundingClientRect().top<innerHeight"),
      '减少动态效果时立即定位到已渲染的首轮未读并聚焦');
    await send('Emulation.setEmulatedMedia',{features:[]});
    await size(900);
    await click('[data-action=resume-outline]');
    await wait("document.querySelectorAll('#resume-outline li').length===3");
    assert.match(await js("document.querySelector('#resume-panel').innerText"),/2 轮待跟进/);
    await js('window.scrollTo({top:0,behavior:"instant"})');
    await layout('resume');
    await click('[data-action=resume-export]');
    await wait("document.querySelector('#export-preview').open");
    await click('#export-private');
    const markdown=await js("document.querySelector('#export-text').textContent");
    assert.deepEqual(markdown.match(/^### 第 .+$/gm),['### 第 05 轮','### 第 06 轮 ★','### 第 07 轮']);
    assert.match(markdown,/需要跟进（2）/);
    assert.match(markdown,/末轮尚未答完/);
    assert.match(markdown,/生产环境尚未验证/);
    assert(!markdown.includes(id.slice(0,8)));
    await layout('export');
    await click('#export-download');
    for(let i=0;i<250 && !['completed','canceled'].includes(download);i++)await delay(40);
    assert.equal(download,'completed');
    assert(await js("document.querySelector('#export-status').checkVisibility() && document.activeElement.id==='export-download'"),
      '下载不应关闭面板或移走焦点');
    assert.equal(await js("document.querySelector('#export-status').textContent"),'已开始下载 threadwarp-delta.md');
    assert.deepEqual(fs.readdirSync(downloadPath),['threadwarp-delta.md']);
    const bytes=fs.readFileSync(join(downloadPath,'threadwarp-delta.md'));
    assert(bytes.equals(Buffer.from(markdown)));
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    assert(['/api/recap','/api/compat','/api/original'].every(path=>routes.includes(path)));
    assert(!routes.includes('/api/assist') && !routes.includes('/api/copy'));
    // Isolate the user's clipboard. With no browser write permission the
    // reader must offer the verified Unicode text, never call an OS writer.
    assert(await js('Object.defineProperty(navigator,"clipboard",{value:null});Object.defineProperty(document,"execCommand",{value:null});!navigator.clipboard && !document.execCommand'));
    await click('#tray-close');
    await key('f','KeyF',70,2);
    await wait("document.activeElement.id==='search-input'");
    await send('Input.insertText',{text:quote});
    await wait("document.querySelector('#turn-6 .ai .search-hit mark')?.textContent==="+JSON.stringify(quote));
    await key('F3','F3',114);
    await click('#turn-6 .ai .search-hit');
    await wait("document.querySelector('#drawer').open && !document.querySelector('#btn-copy-raw').disabled");
    await click('#btn-copy-raw');
    await wait("document.activeElement.id==='manual-copy' && !document.activeElement.hidden");
    assert.equal(await js("document.activeElement.value.slice(document.activeElement.selectionStart,document.activeElement.selectionEnd)"),quote);
    assert.deepEqual(copies.map(c=>[c.turn,c.mode,c.text,c.verifyOnly]),[[6,'raw',quote,true]]);
    assert(!routes.includes('/api/assist'));
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    console.log(JSON.stringify({browser:product,widths:[390,900],resumedAfter:4,pinned:[6],downloaded:[5,6,7],
      previewBytes:bytes.length,externalRequests:external.length,tabStorage:true,shortcuts:['Ctrl+F','F3','R'],
      reducedMotion:true,manualCopy:true,copyVerifications:copies.length}));
  } finally {
    const reap=setTimeout(()=>proc.kill('SIGKILL'),5000);
    if(chrome)chrome.send('Browser.close').catch(()=>{});
    else proc.kill();
    await exit;
    clearTimeout(reap);
    ws?.close();
  }
}

async function testReader(kit) {
  const {startReader}=await import(pathToFileURL(join(kit,'scripts/windows/reader.mjs')));
  const {walkthroughRows}=await import(pathToFileURL(join(kit,'scripts/preview.mjs')));
  const {localPathMatches}=await import(pathToFileURL(join(kit,'scripts/windows/paths.mjs')));
  const folder=join(homedir(),'会话 日志 (1)');
  fs.mkdirSync(folder);
  const file=join(folder,fullName),other=join(folder,'另一个 文件.JSONL');
  const rows='\ufeff'+walkthroughRows.map(row=>JSON.stringify(row)+'\r\n').join('');
  const invalid=async(path,pattern)=>assert.rejects(async()=>{
    const view=await startReader(path);
    await view.close();
  },error=>pattern.test(error.message) && !error.message.includes(folder));
  await invalid(file,/权限|无法打开/);
  await invalid(join(folder,'记录.txt'),/jsonl/);
  fs.writeFileSync(file,'',{flag:'wx'});
  await invalid(file,/空/);
  fs.writeFileSync(file,'{}\r\n');
  await invalid(file,/对话轮次/);
  fs.truncateSync(file,96*1024*1024+1);
  await invalid(file,/96 MiB/);
  fs.writeFileSync(file,rows);
  fs.linkSync(file,other);
  await invalid(other,/jsonl/);
  fs.unlinkSync(other);
  // Do not canonicalize before testing. A real Windows temporary directory
  // may contain an 8.3 segment and the selected file still has a long name.
  const canonical=fs.realpathSync.native(file);
  const shortPath=win && /~[1-9]\d*\\/i.test(file);
  if(shortPath)assert.notEqual(file.toLowerCase(),canonical.toLowerCase());
  for(const path of [kit,folder,file,canonical])assert(localPathMatches(path),'Ordinary path rejected');
  const identity=path=>{
    const {dev,ino,size,mtimeNs}=fs.lstatSync(path,{bigint:true});
    return {dev,ino,size,mtimeNs};
  };
  const before=identity(file);
  assert.deepEqual(identity(canonical),before);
  // Same file identity and depth, even a short-looking name, are insufficient
  // if a parent directory is a junction. Test the production reader as well.
  const link=join(homedir(),'ALIAS~1'),throughLink=join(link,fullName);
  fs.symlinkSync(folder,link,win?'junction':'dir');
  try {
    assert(fs.lstatSync(link).isSymbolicLink());
    assert.deepEqual(identity(throughLink),before);
    assert(!localPathMatches(link) && !localPathMatches(throughLink));
    await invalid(throughLink,/jsonl/);
  } finally {fs.unlinkSync(link);}
  assert.deepEqual(identity(file),before);
  const view=await startReader(file);
  try {
    const current=session(view.url);
    const {id,request}=current;
    const dirs=fs.readdirSync(tmpdir());
    assert.equal(dirs.length,1);
    const [temp]=dirs;
    assert.match(temp,/^tw-read-/);
    assert.deepEqual(fs.readdirSync(join(tmpdir(),temp)),[]);
    assert.equal(fs.readFileSync(file,'utf8'),rows);
    assert.deepEqual(identity(file),before);
    console.log(JSON.stringify({shortPath,canonicalMatch:true,selectedFileUnchanged:true,
      rejectedParent:win?'junction':'symlink'}));
    const replacement=JSON.stringify(walkthroughRows[0])+'\r\n';
    fs.writeFileSync(file,replacement);
    const status=await request('compat');
    assert(status.snapshot && !status.native && status.offlineReader && status.storageReady && !status.bridge.available);
    assert.equal(status.logStatus,'full');
    for(const value of [id,folder,quote,basename(file)])assert(!JSON.stringify(status).includes(value));
    const {recap,deltaSinceBookmark}=await request('recap',{sinceTurn:4});
    assert.equal(recap.turnSummaries.length,7);
    assert.equal(recap.turnSummaries.at(-1).replyState,'unanswered');
    assert.deepEqual(deltaSinceBookmark.newTurns,[5,6,7]);
    const {fingerprint}=recap;
    const index=await request('index',{etag:fingerprint});
    assert(index.unchanged && index.turnCount===7 && !index.statOnlyHit);
    const {hits}=await request('original',{fingerprint,search:quote});
    assert.equal(hits.length,1);
    const [hit]=hits;
    assert.equal(hit.turnIndex,6);
    const original=await request('original',{turn:6,speaker:hit.speaker,blockId:hit.blockId,
      blockHash:hit.expectedBlockHash,quote:hit.exactQuote,offset:hit.charOffset});
    const block=original.blocks.find(item=>item.blockId===hit.blockId);
    assert(original.resolution.autoJumpAllowed && block.text.startsWith(quote+'。生产环境尚未验证。',hit.charOffset));
    for(const route of ['index','original','recap'])
      assert.equal((await request(route,{conversationId:randomUUID()})).state,'cross_session_blocked');
    const local=await request('assist',{action:'local',query:'生产环境',fingerprint});
    assert(local.ok && local.hits.some(hit=>hit.anchor.turnIndex===6));
    assert.equal((await request('assist',{action:'current'})).state,'offline');
    fs.renameSync(file,other);
    const reopened=await startReader(other);
    try {
      const changed=session(reopened.url);
      assert.notEqual(changed.id,id);
      assert.equal((await changed.request('compat')).logStatus,'compact');
      assert.equal((await changed.request('index')).stats.turnCount,1);
    } finally {await reopened.close();}
    await browser(current);
    assert.equal(fs.readFileSync(other,'utf8'),replacement);
    assert.deepEqual(fs.readdirSync(join(tmpdir(),temp)),[]);
    const health=await request('health');
    assert(health.readOnly && !health.inferenceEnabled && health.networkCallsMade===0);
    console.log(JSON.stringify({platform:process.platform,snapshotTurns:7,reopenedTurns:1,verifiedTurn:6,
      unanswered:7,invalidFiles:7,modelCalls:health.networkCallsMade,crossSessionBlocked:true}));
  } finally {await view.close();}
  const count=2000,marker=turn=>'TWCASE'+String(turn).padStart(6,'0');
  const lines=[];
  for(let turn=1;turn<count;turn++) {
    const index=2*((turn-1)%6);
    const question=walkthroughRows[index],answer=walkthroughRows[index+1];
    lines.push({...question,step_index:lines.length});
    lines.push({...answer,step_index:lines.length,content:answer.content+'\n\n对账验收编号 '+marker(turn)+'。'});
  }
  lines.push({...walkthroughRows.at(-1),step_index:lines.length});
  const large=lines.map(row=>JSON.stringify(row)+'\r\n').join('');
  fs.writeFileSync(file,large,{flag:'wx'});
  const long=await startReader(file);
  try {
    const selected=session(long.url);
    await browser(selected,{count,needle:marker(count-1)});
    const health=await selected.request('health');
    assert(health.readOnly && !health.inferenceEnabled && health.networkCallsMade===0);
    assert.equal(fs.readFileSync(file,'utf8'),large);
  } finally {await long.close();}
  assert(!fs.readdirSync(tmpdir()).some(name=>name.startsWith('tw-read-')));
}

function run(kit) {
  const work=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'tw-'));
  try {
    const home=join(work,'home'),temp=join(work,'temp'),copy=join(work,'中文 目录');
    for(const dir of [home,temp])fs.mkdirSync(dir,{mode:0o700});
    verifyKit(kit);
    fs.cpSync(kit,copy,{recursive:true,errorOnExist:true,force:false});
    const env={HOME:home,USERPROFILE:home,TEMP:temp,TMP:temp,TMPDIR:temp,PATH:dirname(process.execPath),
      RECAP_DISABLE_OS_CLIPBOARD:'1',CHROME_BIN:resolveTestShell(),TZ:'UTC',LANG:'en_US.UTF-8'};
    if(win) {
      const system=process.env.SystemRoot,bin=join(system,'System32');
      Object.assign(env,{SystemRoot:system,WINDIR:system,ComSpec:join(bin,'cmd.exe'),PATH:env.PATH+';'+bin,
        APPDATA:join(home,'Roaming'),LOCALAPPDATA:join(home,'Local'),HOMEDRIVE:home.slice(0,2),HOMEPATH:home.slice(2)});
      for(const path of [env.APPDATA,env.LOCALAPPDATA])fs.mkdirSync(path);
    }
    if(process.env.THREADWARP_PROOF_DIR) {
      const dir=resolve(process.env.THREADWARP_PROOF_DIR);
      fs.mkdirSync(dir,{recursive:true});
      assert(!fs.lstatSync(dir).isSymbolicLink() && !fs.readdirSync(dir).length,'Choose an empty proof directory');
      env.THREADWARP_PROOF_DIR=dir;
    }
    execFileSync(process.execPath,[script,copy,'--isolated'],
      {env,cwd:work,stdio:'inherit',windowsHide:true,timeout:150000});
  } finally {fs.rmSync(work,{recursive:true,force:true,maxRetries:8,retryDelay:200});}
}

const [kit,mode,...extra]=process.argv.slice(2);
assert(kit && isAbsolute(kit) && !extra.length,
  'Usage: node scripts/windows/check-launchers.mjs <absolute-extracted-kit> [--require-windows]');
if(mode==='--isolated') {
  assert.equal(homedir(),join(process.cwd(),'home'));
  assert.equal(tmpdir(),join(process.cwd(),'temp'));
  assert.equal(process.env.RECAP_DISABLE_OS_CLIPBOARD,'1');
  assert.equal(kit,join(process.cwd(),'中文 目录'));
  launchChecks(kit);
  await testReader(kit);
  verifyKit(kit);
} else {
  assert(!mode || (mode==='--require-windows' && win),'Native Windows required');
  run(kit);
}
