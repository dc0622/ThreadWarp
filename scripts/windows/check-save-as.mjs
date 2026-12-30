#!/usr/bin/env node
// Companion for check-save-as.ps1. Only a new, pinned Chrome for Testing
// profile on an ephemeral GitHub runner may exercise the native Save As UI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {homedir,tmpdir} from 'node:os';
import {dirname,join,resolve,relative} from 'node:path';
import {createInterface} from 'node:readline';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {connectWs,CDPClient,evalJs,waitFor} from '../test-browser.cjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
export const outputName='第 4 轮后 & [T6] 简报.md';

// Only run the reviewed preview and its packaged runtime. Never open a
// transcript picker, inspect a personal conversation, or spawn the CLI.
export async function sample(kit) {
  const files=JSON.parse(fs.readFileSync(join(root,'scripts/plugin-files.json')));
  const runtime=fs.existsSync(join(kit,'reader.json'))?
    files.filter(name=>name!=='sidecars/recap_pane/sidecar.json' && /^(assets|bridge|sidecars\/recap_pane)\//.test(name)):files;
  for (const rel of ['scripts/preview.mjs',...runtime.map(name=>'plugin/'+name)]) {
    const target=join(kit,rel);
    assert.equal(relative(fs.realpathSync.native(target),target),'');
    assert(fs.lstatSync(target).isFile());
    assert(fs.readFileSync(target).equals(fs.readFileSync(join(root,rel))));
  }
  const {startPreview}=await import(pathToFileURL(join(kit,'scripts/preview.mjs')));
  return startPreview({windowsKit:true,timed:true});
}

export async function exercise(browser,url,folder,dialog) {
  const {origin,searchParams}=new URL(url),id=searchParams.get('conversationId');
  assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(url,origin+'/?conversationId='+id);
  const {targetId}=await browser.send('Target.createTarget',{url:'about:blank'});
  const {sessionId:sid}=await browser.send('Target.attachToTarget',{targetId,flatten:true});
  const send=(method,params={})=>browser.send(method,params,sid);
  const js=expr=>evalJs(browser,sid,expr);
  const wait=expr=>waitFor(browser,sid,expr,10000);
  const local=s=>s.startsWith(origin+'/')||s.startsWith('blob:'+origin+'/')||s.startsWith('data:');
  let external=0,errors=0,state='silent';
  browser.on('Page.downloadWillBegin',()=>{state='began';});
  browser.on('Page.downloadProgress',event=>{
    state=({inProgress:'pending',completed:'completed',canceled:'canceled'})[event.state]||'other';
  });
  browser.on('Network.requestWillBeSent',({request})=>{if(!local(request.url))external++;});
  browser.on('Network.webSocketCreated',()=>external++);
  browser.on('Runtime.exceptionThrown',()=>errors++);
  browser.on('Fetch.requestPaused',({request,requestId})=>{
    if(!local(request.url))external++;
    const response=local(request.url)?send('Fetch.continueRequest',{requestId}):
      send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});
    response.catch(()=>errors++);
  });
  for(const name of ['Page','Network','Runtime','Fetch'])await send(name+'.enable');
  const click=async selector=>{
    const item='document.querySelector('+JSON.stringify(selector)+')';
    await wait(item+'?.checkVisibility()');
    await js(item+'.scrollIntoView({block:"center",behavior:"instant"})');
    await delay(110);
    const pos=await js('(()=>{const b='+item+',r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;'+
      'return !b.disabled && b.contains(document.elementFromPoint(x,y)) ? {x,y}:null})()');
    assert(pos,'control not clickable');
    for (const type of ['mousePressed','mouseReleased'])
      await send('Input.dispatchMouseEvent',{...pos,type,button:'left',clickCount:1});
  };
  await send('Page.navigate',{url});
  await wait("document.querySelectorAll('#content .turn').length===7");
  await click('#turn-6 [data-pin]');
  await click('#turn-4 [data-bookmark]');
  await click('[data-action=resume-export]');
  await wait("document.querySelector('#export-preview').open");
  await click('#export-private');
  const read=()=>js("document.querySelector('#export-text').textContent");
  const markdown=await read(),bytes=Buffer.from(markdown);
  assert.deepEqual(markdown.match(/^### 第 .+$/gm),['### 第 05 轮','### 第 06 轮 ★','### 第 07 轮']);
  assert(markdown.includes('生产环境尚未验证') && markdown.includes('需要跟进（2）') && !markdown.includes(id.slice(0,8)));
  assert.deepEqual(fs.readdirSync(folder),[]);
  // Keep the native dialog and the page's original link. Some Windows
  // Shells omit a known file suffix in the name field. The full proposed
  // name must appear on each click before the native driver may proceed.
  await js(`(()=>{
    window.archiveNames=[];
    document.addEventListener('click',e=>{
      const a=e.target.closest('#tool-panel a[download]');
      if(a && a.href.startsWith('blob:'+location.origin+'/')) archiveNames.push(a.download);
    },true);
  })()`);
  for (const action of ['cancel','save']) {
    state='silent';
    await dialog(action,async()=>{
      await click('#export-download');
      const names=await js('window.archiveNames');
      assert.deepEqual(names,Array(action==='cancel'?1:2).fill('threadwarp-delta.md'));
    });
    assert.equal(await read(),markdown);
    assert(await js("document.querySelector('#export-download:enabled')?.checkVisibility()"));
    assert.equal(await js("document.querySelector('#export-status').textContent"),
      '已请求下载 threadwarp-delta.md。请在浏览器下载列表确认。');
    if (action==='cancel') {
      await delay(1200);
      assert.deepEqual(fs.readdirSync(folder),[]);
    }
  }
  const saved=join(folder,outputName);
  // A download can have its final name before the browser has finished
  // committing it. Do not shut Chrome down at the first directory event.
  const deadline=performance.now()+30000;
  while(performance.now()<deadline) {
    if (state==='completed' && fs.existsSync(saved) && fs.statSync(saved).size>=bytes.length) break;
    await delay(100);
  }
  const files=fs.readdirSync(folder);
  const kind=files.length===0?'empty':files.length>1?'multiple':
    files[0]===outputName?'target':files[0]===outputName+'.md'?'double-extension':
    files[0]==='threadwarp-delta.md'?'suggestion':files[0].endsWith('.crdownload')?'partial':
    files[0].endsWith('.md')?'renamed':'other';
  // Keep diagnostics to fixed categories. Never print a file name or a URL.
  stage='delivery-'+state+'-'+kind;
  assert.equal(state,'completed');
  assert.deepEqual(files,[outputName]);
  assert(fs.lstatSync(saved).isFile() && fs.readFileSync(saved).equals(bytes));
  stage='health';
  const status=await fetch(origin+'/api/health',{redirect:'error',signal:AbortSignal.timeout(3000)});
  const h=await status.json();
  assert(status.ok && h.readOnly && !h.inferenceEnabled && h.networkCallsMade===0);
  assert.equal(external,0);
  assert.equal(errors,0);
  stage='cleanup';
  await send('Fetch.disable');
  return {version:h.version,turns:7,bookmark:4,pinned:6,cancelFiles:0,retry:true,
    unicodeName:true,proposedNames:2,completed:true,verifiedBytes:bytes.length,
    sha256:createHash('sha256').update(bytes).digest('hex'),external,errors,modelCalls:h.networkCallsMade};
}

let stage='guard';
async function native() {
  const [mode,kit,owner]=process.argv.slice(2),pid=Number(owner),dir=process.cwd(),env=process.env;
  assert(process.platform==='win32' && process.arch==='x64' && mode==='--hosted-save-as');
  assert(env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted' &&
    env.RUNNER_OS==='Windows' && env.RUNNER_ARCH==='X64' && env.RECAP_DISABLE_OS_CLIPBOARD==='1');
  assert.equal(dirname(dir),fs.realpathSync(env.RUNNER_TEMP));
  assert.equal(homedir(),join(dir,'home'));
  assert.equal(tmpdir(),join(dir,'tmp'));
  assert(Number.isInteger(pid) && pid>0);
  stage='startup';
  const file=join(dir,'profile','DevToolsActivePort');
  for (let i=0;i<300 && !fs.existsSync(file);i++)await delay(100);
  const [port,path]=fs.readFileSync(file,'utf8').split(/\r?\n/);
  assert.match(port,/^\d{1,5}$/);
  assert.match(path,/^\/devtools\/browser\/[a-f0-9-]+$/);
  const ws=await connectWs('ws://127.0.0.1:'+port+path);
  const browser=new CDPClient(ws),io=createInterface({input:process.stdin});
  const replies=io[Symbol.asyncIterator]();
  const ids=async()=>{
    const {processInfo}=await browser.send('SystemInfo.getProcessInfo');
    assert.deepEqual(processInfo.filter(p=>p.type==='browser').map(p=>p.id),[pid]);
    return processInfo.map(p=>p.id).filter(n=>Number.isSafeInteger(n) && n>0);
  };
  let view;
  try {
    stage='owner';
    await ids();
    const {product}=await browser.send('Browser.getVersion');
    assert.equal(product,'Chrome/159.0.8154.112');
    stage='sample';
    view=await sample(kit);
    stage='controls';
    const evidence=await exercise(browser,view.url,join(dir,'downloads'),async (action,click)=>{
      stage=action;
      await click();
      // Creating the Shell namespace on a cold Windows runner can take
      // much longer than the subsequent Save As dialog. Require both.
      const deadline=performance.now()+75000;
      while(performance.now()<deadline){
        await delay(250);
        console.log(JSON.stringify({action,pids:await ids()}));
        const {value,done}=await replies.next();
        assert(!done);
        if(value==='dismissed'){stage=action+'-check';return;}
        assert.equal(value,'wait');
      }
      throw Error('No native dialog');
    });
    console.log(JSON.stringify({product,...evidence}));
  } finally {
    io.close();
    await Promise.race([browser.send('Browser.close').catch(()=>{}),delay(1500)]);
    ws.close();
    await view?.close();
  }
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {await native();}
  catch {
    // Never forward browser endpoints, IDs, profile paths or page text.
    console.error('Save As diagnostic stopped at '+stage);
    process.exitCode=1;
  }
}
