#!/usr/bin/env node
// Test the exact standard ZIP built by scripts/build.mjs in an isolated home.
// Only the packaged sidecar runs. No agy, desktop app, account or clipboard.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {resolveTestShell} from './test-shell.cjs';
import {launchChrome, connectWs, CDPClient, evalJs, waitFor} from './test-browser.cjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const windows = process.platform === 'win32';
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const sha = data => createHash('sha256').update(data).digest('hex');
const suites = ['source', 'editorial', 'paragraphs', 'headline', 'privacy', 'usage'];

function extract(work, env) {
  const manifest = json(join(root, 'dist/manifest.sha256.json'));
  const {name, version} = json(join(root, 'plugin/plugin.json'));
  const files = json(join(root, 'scripts/plugin-files.json'));
  assert.equal(name, 'conversation-recap-sidecar');
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, version);
  assert.equal(manifest.plugin, name);
  assert.equal(manifest.fileCount, files.length);
  assert.deepEqual(Object.keys(manifest.files).sort(), files);
  const archive = fs.readFileSync(join(root, 'dist', name+'-v'+version+'.zip'));
  assert.equal(archive.length, manifest.zipBytes);
  assert.equal(sha(archive), manifest.zipSha256);
  fs.writeFileSync(join(work, 'plugin.zip'), archive, {flag:'wx'});
  const output = join(work, 'plugin');
  fs.mkdirSync(output);
  const command = windows ? join(env.SystemRoot, 'System32/tar.exe') : '/usr/bin/unzip';
  const args = windows ? ['-xf','plugin.zip','-C','plugin'] : ['-q','plugin.zip','-d','plugin'];
  execFileSync(command, args, {cwd:work, env, timeout:30000, windowsHide:true});
  function list(folder, prefix='') {
    return fs.readdirSync(folder,{withFileTypes:true}).flatMap(entry=>{
      assert(entry.isFile() || entry.isDirectory());
      const rel = prefix + entry.name;
      return entry.isDirectory() ? list(join(folder,entry.name),rel+'/') : [rel];
    });
  }
  assert.deepEqual(list(output).sort(), files);
  for (const rel of files) {
    const bytes = fs.readFileSync(join(output, rel));
    assert.equal(sha(bytes), manifest.files[rel], rel);
    assert(bytes.equals(fs.readFileSync(join(root,'plugin',rel))), rel+' 不属于当前提交');
  }
  console.log(JSON.stringify({platform:process.platform, node:process.versions.node, version,
    zipSha256:manifest.zipSha256, unpackedFiles:files.length}));
}

function runChecks() {
  const work = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'ThreadWarp 预览-'));
  try {
    const home = join(work,'home'), temp = join(work,'tmp'), bin = join(work,'bin');
    const scripts = join(work, 'scripts');
    for (const dir of [home,temp,bin,scripts]) fs.mkdirSync(dir, {mode:0o700});
    const env = {HOME:home, USERPROFILE:home, TMPDIR:temp, TMP:temp, TEMP:temp, PATH:bin,
      RECAP_DISABLE_OS_CLIPBOARD:'1', TZ:'UTC', LANG:'en_US.UTF-8'};
    if (windows) Object.assign(env, {SystemRoot:process.env.SystemRoot, APPDATA:home, LOCALAPPDATA:home});
    extract(work,env);
    const checks = suites.map(name=>'check-'+name+'.mjs');
    for (const file of [...checks,'recap-cases.mjs','preview.mjs','check-windows.mjs','test-shell.cjs','test-browser.cjs']) {
      fs.copyFileSync(join(root,'scripts',file),join(scripts,file),fs.constants.COPYFILE_EXCL);
    }
    const options = {cwd:work,env,timeout:120000,stdio:'inherit',windowsHide:true};
    for (const file of checks) execFileSync(process.execPath,[join(scripts,file)],options);
    const usage = json(join(work,'verification/usage-check.json'));
    assert(usage.modelCalls===0 && usage.passed>0 && usage.passed===usage.checks.length);
    execFileSync(process.execPath,['--experimental-webstorage',join(scripts,'check-windows.mjs'),'--probe'],
      {...options,env:{...env,CHROME_BIN:resolveTestShell()}});
  } finally {
    fs.rmSync(work,{recursive:true,force:true,maxRetries:8,retryDelay:200});
  }
}

// Use the production exporter served by the unpacked ZIP. Node's in-memory
// Web Storage keeps the same bookmark API without a browser user profile.
function checkMarkdown(bundle,recap) {
  const section=(start,stop)=>{
    const from=bundle.indexOf(start),to=bundle.indexOf(stop,from+1);
    assert(from>=0 && to>from,start);
    return bundle.slice(from,to);
  };
  const render=vm.runInNewContext([
    section('const smart =','const stale ='),
    section('const state =','const contains ='),
    section('const storageKey =','function setBookmark('),
    section('const entryFor=','function renderTurn('),
    section('function publishedEntry(','function resetExport('),
    `recap=>{
      Object.assign(state,{recap,boundConvId:recap.conversationId});
      writeBookmarkRecord(state.boundConvId,{turn:2,prefixHash:recap.turnSummaries[1].prefixHash});
      return ['full','decisions','delta'].map(scope=>buildMarkdownExport(scope));
    }`,
  ].join('\n'),{localStorage:globalThis.sessionStorage,offlineReader:true});
  const [full,decisions,delta]=render(recap);
  assert.match(full,/^# ThreadWarp 对话复盘/);
  assert.match(full,/240 毫秒/);
  assert.match(full,/第 01 轮/);
  assert.match(full,/第 05 轮/);
  assert.match(decisions,/决定与待确认清单/);
  assert.match(decisions,/导出/);
  assert.doesNotMatch(decisions,/逐轮问答/);
  assert.match(delta,/第 2 轮后新增问答（3 轮）/);
  assert.match(delta,/第 03 轮/);
  assert.match(delta,/需要跟进[（(]1[）)]/);
  assert.match(delta,/T5 · 答复不完整/);
  assert.doesNotMatch(delta,/早期内容可能不完整/);
  assert.doesNotMatch(delta,/第 0[12] 轮|240 毫秒/);
  for(const [name,markdown] of Object.entries({full,decisions,delta})){
    assert(markdown.isWellFormed());
    const dest=join(tmpdir(),name+'.md');
    fs.writeFileSync(dest,markdown,{flag:'wx'});
    assert.equal(fs.readFileSync(dest,'utf8'),markdown);
  }
}

async function checkBrowser(baseUrl,{path:viewPath,title},conversationId,appendTurn) {
  const downloadPath=join(tmpdir(),'下载');
  fs.mkdirSync(downloadPath);
  const {proc,browserWsUrl}=await launchChrome(join(tmpdir(),'profile'));
  const exited=once(proc,'exit');
  let ws,chrome;
  try {
    ws=await connectWs(browserWsUrl);
    chrome=new CDPClient(ws);
    const {product}=await chrome.send('Browser.getVersion');
    await chrome.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath,eventsEnabled:true});
    const {targetId}=await chrome.send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await chrome.send('Target.attachToTarget',{targetId,flatten:true});
    const send=(method,params={})=>chrome.send(method,params,sessionId);
    const js=expr=>evalJs(chrome,sessionId,expr);
    const wait=expr=>waitFor(chrome,sessionId,expr,8000);
    const frames=()=>js('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
    const errors=[],external=[],routes=[],assets=new Map();
    let download;
    chrome.on('Browser.downloadProgress',event=>{download=event.state;});
    chrome.on('Runtime.exceptionThrown',event=>errors.push(event.exceptionDetails.text));
    chrome.on('Network.webSocketCreated',()=>external.push('WebSocket'));
    chrome.on('Network.responseReceived',({response:{url,status,mimeType}})=>{
      if(url.startsWith(baseUrl+'/'))assets.set(new URL(url).pathname,[status,mimeType]);
    });
    chrome.on('Network.requestWillBeSent',({request:{url}})=>{
      if (url.startsWith(baseUrl+'/')) {
        const {pathname}=new URL(url);
        if (pathname.startsWith('/api/')) routes.push(pathname);
      } else if (!url.startsWith('blob:'+baseUrl+'/') && !url.startsWith('data:')) external.push(new URL(url).origin);
    });
    for (const domain of ['Page','Runtime','Network']) await send(domain+'.enable');
    async function click(selector) {
      const key=JSON.stringify(selector);
      await js(`document.querySelector(${key})?.scrollIntoView({block:'nearest',behavior:'instant'})`);
      await frames();
      const pos=await js(`(()=>{
        const el=document.querySelector(${key});
        if(!el || el.disabled) return null;
        const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
        return r.width && r.height && el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
      })()`);
      assert(pos,'控件不可点击 '+selector);
      for (const type of ['mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent',{...pos,type,button:'left',clickCount:1});
      }
    }
    async function checkLayout(stage) {
      await frames();
      const overflow=await js(`[...document.querySelectorAll('html,body,.app,#content,#tool-panel,#drawer,#drawer-body,#export-text')]
        .filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth)
        .map(el=>[el.id || el.tagName,el.scrollWidth,el.clientWidth])`);
      assert.deepEqual(overflow,[],stage+' 存在横向溢出');
      const forbidden=await js(`[...document.querySelectorAll('[data-assist],[data-panel=model],[data-match=smart],#drawer-host,#enhanced-shortcut,[data-direct]')]
        .filter(el=>el.getClientRects().length).map(el=>el.id || el.textContent)`);
      assert.deepEqual(forbidden,[],stage+' 仍显示模型或桥接控件');
    }
    const size=width=>send('Emulation.setDeviceMetricsOverride',{width,height:820,deviceScaleFactor:1,mobile:false});
    await size(360);
    await send('Page.navigate',{url:baseUrl+viewPath+'?conversationId='+encodeURIComponent(conversationId)});
    await wait("document.querySelectorAll('.turn').length===5");
    assert.equal(await js('location.pathname'),viewPath);
    assert.equal(await js('document.title'),title);
    assert.deepEqual(assets.get(viewPath),[200,'text/html']);
    assert.deepEqual(assets.get('/styles.css'),[200,'text/css']);
    for(const asset of ['/preload.js','/recap.js'])assert.deepEqual(assets.get(asset),[200,'application/javascript']);
    await checkLayout('窄窗复盘');
    assert(await js("document.querySelector('#reader-label').getClientRects().length>0"));
    assert(await js("!document.querySelector('#example-note').checkVisibility()"));
    await click('#rail [data-panel=search]');
    await checkLayout('本机搜索');
    assert(await js("document.querySelector('#literal-options').getClientRects().length>0"));
    await click('#search-input');
    await send('Input.insertText',{text:'240 毫秒'});
    await wait("document.querySelector('#turn-2 .ai .search-hit mark')?.textContent==='240 毫秒'");
    assert.equal(await js("document.querySelectorAll('.turn').length"),1);
    await click('#tray-close');
    await click('#turn-2 .ai .search-hit');
    await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')?.textContent==='240 毫秒'");
    await checkLayout('原文抽屉');
    assert.match(await js("document.querySelector('#drawer-title').innerText"),/第 2\/5 轮.*AI 原文/);
    assert(await js(`(()=>{
      const mark=document.querySelector('#drawer-body mark');
      const rects=[...mark.getClientRects()];
      return rects.length>0 && rects.every(r=>r.width && r.height &&
        mark.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)));
    })()`),'高亮应在抽屉内可见');
    await click('#drawer-close');
    await click('#turn-2 [data-pin]');
    await wait("document.querySelector('#turn-2 [data-pin][aria-pressed=true]')");
    await click('#btn-export');
    await click('[data-export-scope=pinned]');
    const preview=()=>js("document.querySelector('#export-text').textContent");
    const headings=md=>md.match(/^### 第 .+$/gm);
    assert.deepEqual(headings(await preview()),['### 第 02 轮 ★']);
    await click('[data-export-scope=custom]');
    assert(await js("document.querySelector('#export-download').disabled && document.querySelector('#export-page').disabled"));
    await click('#export-range');
    await send('Input.insertText',{text:'4，2-3,2'});
    await click('#export-preview summary');
    await wait("document.querySelector('#export-preview').open");
    const markdown=await preview();
    assert.deepEqual(headings(markdown),['### 第 02 轮 ★','### 第 03 轮','### 第 04 轮']);
    assert.match(markdown,/240 毫秒/);
    await checkLayout('窄窗预览');
    await size(760);
    await checkLayout('宽窗预览');
    await click('#export-download');
    for(let i=0;i<200 && download!=='completed' && download!=='canceled';i++) await delay(40);
    assert.equal(download,'completed','浏览器未完成 Markdown 下载');
    const file='threadwarp-'+conversationId.slice(0,8).replace(/[^a-zA-Z0-9_-]/g,'')+'-custom.md';
    assert.deepEqual(fs.readdirSync(downloadPath),[file]);
    const bytes=fs.readFileSync(join(downloadPath,file));
    assert(bytes.equals(Buffer.from(markdown)),'下载文件与预览内容不一致');
    assert(await js("document.querySelector('#export-status').checkVisibility() && document.activeElement.id==='export-download'"));
    assert.equal(await js("document.querySelector('#export-status').textContent"),'已请求下载 '+file+'。请在浏览器下载列表确认。');
    await click('#compat-fold summary');
    await click('#compat-check');
    await wait("document.querySelectorAll('#compat-summary .compat-row').length>=4");
    assert(!(await js("document.querySelector('#compat-summary').textContent")).includes(conversationId));
    await checkLayout('本机自检');
    await click('#tray-close');
    await click('#rail [data-panel=search]');
    await click('[data-tools=search] [data-action=reset-filters]');
    await wait("document.querySelectorAll('.turn').length===5");
    await size(360);
    await click('#turn-2 [data-bookmark]');
    await wait("document.querySelector('#resume-panel [role=progressbar][aria-valuenow=\"2\"]')");
    await click('[data-action=toggle-since]');
    await wait("document.querySelectorAll('.turn').length===3 && !document.querySelector('#turn-2')");
    await checkLayout('仅看新增');
    appendTurn();
    await click('#btn-refresh');
    await wait("document.querySelector('#turn-6')");
    await send('Page.reload',{ignoreCache:true});
    await wait("document.querySelector('#turn-2 [data-bookmark][aria-pressed=true]') && document.querySelector('#turn-6')");
    await wait("document.querySelector('#resume-panel [role=progressbar][aria-valuenow=\"2\"][aria-valuemax=\"6\"]')");
    await click('[data-action=resume-export]');
    await wait("document.querySelector('#export-preview').open");
    const delta=await preview();
    assert.match(delta,/第 2 轮后新增问答（4 轮）/);
    assert.match(delta,/末轮 🦦 核对/);
    assert.doesNotMatch(delta,/第 0[12] 轮|240 毫秒/);
    await checkLayout('增量简报');
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    assert(routes.includes('/api/recap') && routes.includes('/api/original') && routes.includes('/api/compat'));
    assert(!routes.includes('/api/assist') && !routes.includes('/api/copy'),routes.join(' '));
    console.log(JSON.stringify({browser:product,widths:[360,760],reader:'offline',highlight:'240 毫秒',
      pinned:[2],downloaded:[2,3,4],resumedAfter:2,delta:[3,4,5,6],previewBytes:bytes.length,externalRequests:external.length}));
  } finally {
    const reap=setTimeout(()=>proc.kill('SIGKILL'),5000);
    if(chrome) chrome.send('Browser.close').catch(()=>{});
    else proc.kill();
    await exited;
    clearTimeout(reap);
    ws?.close();
  }
}

async function probe() {
  assert.equal(process.env.RECAP_DISABLE_OS_CLIPBOARD,'1');
  assert.equal(homedir(),join(root,'home'));
  assert.equal(tmpdir(),join(root,'tmp'));
  const pane=join(root,'plugin/sidecars/recap_pane');
  const entry=json(join(pane,'sidecar.json'));
  assert.equal(entry.command,'node');
  assert.deepEqual(entry.args,['main.mjs']);
  assert.equal(entry.has_web_ui,true);
  assert(Array.isArray(entry.ui_config?.views),'sidecar.json 缺少视图配置');
  const views=entry.ui_config.views.filter(view=>view.entrypoint==='SIDECAR_UI_ENTRYPOINT_AUX_PANE');
  assert.equal(views.length,1,'sidecar.json 必须指定唯一的侧栏入口');
  const [paneView]=views;
  assert.equal(paneView.path,'/','sidecar.json 侧栏路径与页面入口不一致');
  assert.equal(paneView.show_in_toolbar,true);
  assert.equal(entry.display_name,'ThreadWarp');
  assert.equal(entry.ui_config.display_name,entry.display_name);
  assert.equal(paneView.title,entry.display_name);
  const {startStandaloneServer,createRecapService}=await import(pathToFileURL(join(pane,entry.args[0])));
  const {resolveAppDataDir,isValidConversationId,MAX_TRANSCRIPT_BYTES}=await import(pathToFileURL(join(pane,'lib/paths.mjs')));
  const {testRows}=await import('./recap-cases.mjs');
  const appDataDir=join(homedir(),'本地 会话');
  const conversationId='v3/cloud/reader/desktop/'+randomUUID();
  if (windows) {
    for (const actor of ['aUx','COM1.txt','reader.','NUL','LPT2']) {
      assert(!isValidConversationId('v1/cloud/'+actor+'/leaf'));
    }
  }
  assert(isValidConversationId(conversationId));
  const dir=join(appDataDir,'brain',conversationId,'.system_generated/logs');
  fs.mkdirSync(dir,{recursive:true});
  assert.equal(resolveAppDataDir({ANTIGRAVITY_SIDECAR_APP_DATA_DIR:appDataDir}),appDataDir);
  const other=join(homedir(),'另一目录');
  const invalid=join(homedir(),'不是目录');
  fs.mkdirSync(join(other,'brain'),{recursive:true});
  fs.mkdirSync(invalid);
  fs.writeFileSync(join(invalid,'brain'),'');
  const host={ANTIGRAVITY_LS_ADDRESS:'localhost',ANTIGRAVITY_SIDECAR_WEB_PORT:'1',RECAP_APP_DATA_DIR:other};
  for (const id of ['recap_pane','conversation-recap-sidecar/recap_pane']) {
    const data=join(appDataDir,'sidecar_data',id,'data');
    fs.mkdirSync(data,{recursive:true});
    const env={...host,ANTIGRAVITY_EXECUTABLE_DATA_DIR:data};
    assert.equal(resolveAppDataDir(env),appDataDir);
    assert.equal(resolveAppDataDir({...env,ANTIGRAVITY_APP_DATA_DIR:other}),other);
    assert.equal(resolveAppDataDir({...env,ANTIGRAVITY_SIDECAR_APP_DATA_DIR:invalid}),appDataDir);
  }
  assert.equal(resolveAppDataDir({...host,ANTIGRAVITY_EXECUTABLE_DATA_DIR:join(appDataDir,'other','id','data'),
    ANTIGRAVITY_APP_DATA_DIR:invalid}),join(appDataDir,'other','id','data'));
  assert.equal(resolveAppDataDir({RECAP_APP_DATA_DIR:other,ANTIGRAVITY_APP_DATA_DIR:appDataDir}),other);
  const offline=createRecapService({appDataDir,offlineReader:true,allowModel:true});
  assert.equal(offline.handleHealth().inferenceEnabled,false);
  assert.equal(offline.handleCompat().logStatus,'unbound');
  const unavailable=createRecapService({appDataDir:invalid}).handleCompat({conversationId});
  assert(!unavailable.storageReady && unavailable.logStatus==='unavailable');
  const status=id=>offline.handleCompat({conversationId:id}).logStatus;
  assert.equal(status(randomUUID()),'missing');
  assert.equal(status(conversationId),'pending');
  const compact=join(dir,'transcript.jsonl');
  fs.writeFileSync(compact,'',{flag:'wx'});
  assert.equal(status(conversationId),'pending');
  fs.writeFileSync(compact,JSON.stringify(testRows[0]));
  assert.equal(status(conversationId),'compact');
  fs.truncateSync(compact,MAX_TRANSCRIPT_BYTES+1);
  assert.equal(status(conversationId),'too_large');
  fs.unlinkSync(compact);
  if (windows) {
    const native=createRecapService({appDataDir,native:true,offlineReader:false,allowModel:true});
    assert(native.handleCompat({conversationId}).offlineReader);
    assert(!native.handleHealth().inferenceEnabled);
    assert.equal((await native.handleAssist({conversationId,action:'current'})).state,'offline');
  }
  const path=join(dir,'transcript_full.jsonl');
  const encode=rows=>rows.map(row=>JSON.stringify(row)+'\r\n').join('');
  const initial=encode(testRows);
  fs.writeFileSync(path,initial,{flag:'wx',mode:0o600});
  const server=await startStandaloneServer({appDataDir,defaultConversationId:conversationId,offlineReader:true});
  try {
    const request=async(route,data)=>{
      const params={signal:AbortSignal.timeout(15000),redirect:'error'};
      if(data)Object.assign(params,{method:'POST',headers:{Origin:server.baseUrl,'Content-Type':'application/json'},
        body:JSON.stringify({conversationId,...data})});
      const result=await fetch(server.baseUrl+route,params);
      assert.equal(result.status,200,route);
      return route.startsWith('/api/') ? result.json() : result.text();
    };
    const html=await request(paneView.path),bundle=await request('/recap.js');
    assert.match(html,/recap\.js/);
    new vm.Script(bundle);
    const compat=await request('/api/compat',{});
    assert(compat.ok && compat.nodeOk && compat.versionAligned && compat.storageReady && !compat.native);
    assert.equal(compat.platform,process.platform);
    assert.equal(compat.windows,windows);
    assert(compat.offlineReader && compat.logStatus==='full');
    assert.equal((await request('/api/compat',{conversationId:randomUUID()})).logStatus,'unbound');
    const report=JSON.stringify(compat);
    for (const privateText of [conversationId,'本地 会话','240 毫秒',homedir().split(/[\\/]/).at(-2)]) {
      assert(!report.includes(privateText),'自检不应包含路径、会话标识或内容');
    }
    for (const action of ['current','models','summary','jump','search','cached','status','cancel']) {
      const result=await request('/api/assist',{action});
      assert(!result.ok && result.state==='offline');
    }
    const {recap}=await request('/api/recap',{});
    assert.equal(recap.turnSummaries.length,5);
    const {fingerprint}=recap;
    const local={action:'local',fingerprint,query:'索引'};
    const ranked=await request('/api/assist',local);
    assert(ranked.ok && ranked.hits.some(hit=>hit.anchor.turnIndex===2),'离线阅读仍需支持本地相似搜索');
    assert.equal((await request('/api/assist',{...local,fingerprint:'stale'})).state,'stale');
    assert.equal((await request('/api/assist',{...local,conversationId:randomUUID()})).state,'cross_session_blocked');
    assert(!(await request('/api/assist',{...local,query:'  '})).ok);
    assert((await request('/api/index',{etag:fingerprint})).statOnlyHit);
    const {hits}=await request('/api/original',{fingerprint,search:'240 毫秒'});
    assert.equal(hits.length,1);
    const [hit]=hits;
    assert.equal(hit.turnIndex,2);
    const citation={turn:hit.turnIndex,speaker:hit.speaker,blockId:hit.blockId,quote:hit.exactQuote,
      blockHash:hit.expectedBlockHash,offset:hit.charOffset};
    const original=await request('/api/original',citation);
    assert(original.resolution.autoJumpAllowed);
    assert.equal(original.resolution.resolvedCharOffset,hit.charOffset);
    assert.equal(original.blocks[0].text.slice(hit.charOffset,hit.charOffset+hit.exactQuote.length),'240 毫秒');
    assert.equal(fs.readFileSync(path,'utf8'),initial);
    checkMarkdown(bundle,recap);
    const added=encode([{...testRows[0],step_index:10,content:'末轮 🦦 核对'}]);
    await checkBrowser(server.baseUrl,paneView,conversationId,()=>{
      assert.equal(fs.readFileSync(path,'utf8'),initial);
      fs.appendFileSync(path,added);
    });
    assert.equal(fs.readFileSync(path,'utf8'),initial+added);
    const changed=await request('/api/recap',{sinceTurn:5});
    assert.deepEqual(changed.deltaSinceBookmark.newTurns,[6]);
    const tail=await request('/api/original',{fingerprint:changed.recap.fingerprint,search:'🦦'});
    assert.equal(tail.hits[0].turnIndex,6);
    fs.writeFileSync(path,encode(testRows.slice(0,4)));
    const restored=await request('/api/recap',{sinceTurn:5});
    assert.equal(restored.recap.turnSummaries.length,2);
    assert.equal(restored.deltaSinceBookmark,null);
    assert.equal(restored.recap.cacheMeta.refreshMode,'truncated_rollback');
    const health=await request('/api/health');
    assert(!health.inferenceEnabled && health.networkCallsMade===0);
    console.log(JSON.stringify({platform:process.platform, offlineSuites:suites.length, service:health.version,
      entrypoint:paneView.entrypoint,viewPath:paneView.path,toolbar:paneView.show_in_toolbar,
      turns:[5,6,2], originalVerified:true, localSearch:true, markdown:['full','decisions','delta'], modelCalls:health.networkCallsMade}));
  } finally {
    await server.close();
  }
}

const args=process.argv.slice(2);
if (args.length===1 && args[0]==='--probe') await probe();
else {
  assert(args.length===0 || args.length===1 && args[0]==='--require-windows','用法：node scripts/check-windows.mjs [--require-windows]');
  if(args.length)assert(windows,'必须在原生 Windows Node.js 上验证');
  runChecks();
}
