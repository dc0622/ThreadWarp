#!/usr/bin/env node
// Exercise only a fresh kit matching this checkout. No CLI, personal browser,
// file picker, model or real transcript is used by this test.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {hostedEdge,hostedEdgeEnvironment,signedEdgeEnvironment} from './check-edge.mjs';
import {checkProgress} from './check-progress.mjs';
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
  for(const baseline of ['0.8.0','0.9.0','0.10.0','0.11.0']) assert(prior[baseline]);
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
  assert(await js(`(()=>{
    const content=document.getElementById('content');
    if (content.querySelector('.single-ai,.turn-actions:empty,.turn svg use')) return false;
    return ['[data-bookmark]','[data-pin]','.read-source'].every(selector=>{
      const svg=content.querySelector('#turn-1 '+selector+' svg[aria-hidden=true]');
      return svg && svg.getBBox().width>0 && svg.getBBox().height>0;
    });
  })()`));
  // Unvisited cards must be accessible before scrolling to them.
  const {root}=await send('DOM.getDocument',{depth:0});
  const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'#turn-'+(count-1)+' [data-bookmark]'});
  const {nodes}=await send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false});
  assert(!nodes[0]?.ignored && nodes[0]?.role?.value==='button' && nodes[0]?.name?.value.includes('标记已读'));
  assert.equal(nodes[0].name.value,'标记已读 第 '+(count-1)+' 轮');
  const markStart=performance.now();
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
  await click('#rail [data-panel=turns]');
  await click('#turn-find');
  await send('Input.insertText',{text:'T'+(count-1)});
  await key('Enter','Enter',13);
  await wait("document.activeElement.id==='turn-"+(count-1)+"' && document.querySelector('#tool-panel').hidden");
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
    initialMs:Math.round(loaded-began),bookmarkMs:Math.round(marked-markStart),resumeMs:Math.round(arrived-start),
    reusedCard:true,turnLookup:'T'+(count-1),sourceTurn:count-1,externalRequests:external.length}));
}

// Both tabs attach to the same in-memory snapshot. Their marks stay private,
// while stale references in either tab must be rechecked before copying.
async function refreshTabs({file,rows,url,first,switchTab,send,js,wait,click,key,size,layout,routes,copies,errors,external}) {
  const encode=entries=>'\ufeff'+entries.map(row=>JSON.stringify(row)+'\r\n').join('');
  const count=()=>routes.filter(path=>path==='/api/refresh').length;
  const checks=()=>routes.filter(path=>path==='/api/file-state').length;
  const toggle=async()=>{
    await js("document.querySelector('#file-alerts').focus();true");
    await key(' ','Space',32);
  };
  const open=async width=>{
    await size(width);
    await send('Page.navigate',{url});
    await wait("document.querySelectorAll('.turn').length===7 && document.querySelector('#refresh-file:not([disabled])')");
    assert(await js('Object.defineProperty(navigator,"clipboard",{value:null});Object.defineProperty(document,"execCommand",{value:null});!navigator.clipboard && !document.execCommand'));
    assert(await js("document.querySelector('#refresh-result[role=status][aria-live=polite]') && document.querySelector('#refresh-file').checkVisibility()"));
  };
  const marked=async (turn,total)=>{
    const bar=await js(`(()=>{
      const b=document.querySelector('#resume-panel [role=progressbar]');
      return b?[+b.ariaValueNow,+b.ariaValueMax]:null;
    })()`);
    assert.deepEqual(bar,turn?[turn,total]:null);
  };
  const refresh=async (message,{fail=false,twice=false}={})=>{
    const before=count();
    if(twice) {
      assert.deepEqual(await js("(()=>{const b=document.querySelector('#refresh-file');b.focus();b.click();b.click();return [b.ariaBusy,b.ariaDisabled]})()"),['true','true']);
    } else await click('#refresh-file');
    await wait("document.querySelector('#refresh-file[aria-busy=false][aria-disabled=false]') && document.querySelector('#refresh-result').textContent.includes("+JSON.stringify(message)+")");
    assert.equal(count(),before+1);
    assert.equal(await js('document.activeElement.id'),'refresh-file');
    assert.equal(await js("document.querySelector('#refresh-result').hasAttribute('data-failed')"),fail);
  };
  // Only hold delivery of the real response. Help keeps focus while open,
  // but its Escape key must return to a surviving card or to navigation.
  const resumeDuringRefresh=async(turn,total,{help=false,removed=false}={})=>{
    const before=count();
    await js(`(()=>{
      const get=window.sidecar.fetch;
      window.sidecar.fetch=async(path,options)=>{
        const reply=await get(path,options);
        if(path==='/api/refresh'){
          window.sidecar.fetch=get;
          await new Promise(resolve=>window.resumeResponse=resolve);
        }
        return reply;
      };
    })()`);
    await click('#refresh-file');
    await wait("window.resumeResponse && document.querySelector('#refresh-file[aria-busy=true]')");
    await key('r','KeyR',82);
    await wait("document.activeElement.id==='turn-"+turn+"' && document.getElementById('turn-counter').innerText==='"+turn+"/"+total+"'");
    if (help) {
      await key('?','Slash',191,8);
      await wait("document.activeElement.matches('#shortcuts-help summary')");
    }
    await js("window.resumeResponse();delete window.resumeResponse;true");
    const message=removed?'日志缩短到 3 轮':'已同步另一页面的快照';
    await wait("document.querySelector('#refresh-file[aria-busy=false][aria-disabled=false]') && document.querySelector('#refresh-result').textContent.includes("+JSON.stringify(message)+")");
    if (help) {
      assert(await js("document.activeElement.matches('#shortcuts-help summary')"));
      await key('Escape','Escape',27);
    }
    if (removed) {
      assert(await js("document.activeElement.matches('#rail [data-panel=turns]') && document.activeElement.checkVisibility()"));
      assert(!await js("document.querySelector('#content [data-pin][aria-pressed=true]')"));
    } else assert.equal(await js('document.activeElement.id'),'turn-'+turn);
    assert.equal(count(),before+1);
    assert(!await js("document.querySelector('#refresh-result').hasAttribute('data-failed')"));
  };
  const find=async text=>{
    await key('f','KeyF',70,2);
    await wait("document.activeElement.id==='search-input'");
    await send('Input.insertText',{text});
    await wait("document.querySelector('#turn-6 .ai .search-hit mark')?.textContent==="+JSON.stringify(text));
    await key('F3','F3',114);
    await click('#turn-6 .ai .search-hit');
    await wait("document.querySelector('#drawer[open] #drawer-body mark')?.textContent==="+JSON.stringify(text));
  };
  const noHit=async ()=>{
    await wait("document.querySelector('#content .empty')?.textContent.includes('没有匹配的原话')");
    assert(!await js("document.querySelector('.search-hit,#drawer-body mark') || document.querySelector('#manual-copy').value"));
    assert.equal(await js("document.querySelector('#search-input').value"),quote);
    assert.equal(await js('document.activeElement.id'),'refresh-file');
    assert(await js("document.querySelector('[data-action=back-to-reading]')===null"));
    await click('#content .query-line [data-action=reset-filters]');
  };
  // Leave an original open in the second tab, with its own progress and pin.
  await open(390);
  const end=await js('window.sidecar.readerExpiresAt');
  assert(Number.isSafeInteger(end) && end>Date.now());
  await click('#turn-7 [data-bookmark]');
  await click('#turn-6 [data-pin]');
  await marked(7,7);
  const next=await switchTab();
  await open(900);
  assert.equal(await js('window.sidecar.readerExpiresAt'),end,'Both tabs must share the launch deadline');
  await marked(0,7);
  assert(!await js("document.querySelector('[data-pin][aria-pressed=true]')"));
  await click('#turn-4 [data-bookmark]');
  await click('#turn-2 [data-pin]');
  await find(quote);
  await switchTab(first);
  assert.equal(count(),0,'No automatic file polling');
  assert(await js("window.oldCard=document.querySelector('#turn-7');window.oldCard.classList.contains('at-bookmark')"));
  fs.appendFileSync(file,'{"step_index":');
  await refresh('已保留上次内容',{fail:true});
  await marked(7,7);
  assert(await js("window.oldCard.isConnected && document.querySelector('#turn-6 [data-pin][aria-pressed=true]')"));
  const backup=file+'.original';
  fs.renameSync(file,backup);
  fs.writeFileSync(file,encode(rows.slice(0,2)),{flag:'wx'});
  await refresh('原文件已更换',{fail:true});
  await marked(7,7);
  fs.unlinkSync(file);
  fs.renameSync(backup,file);
  fs.writeFileSync(file,encode(rows));
  await refresh('文件内容没有变化',{twice:true});
  assert(await js('window.oldCard.isConnected'));
  // A reply to the current turn should be unread even without a new question.
  const reply={...rows[11],step_index:13,content:'审计日志核对完成。'};
  fs.appendFileSync(file,JSON.stringify(reply)+'\r\n');
  await refresh('第 7 轮有新答复');
  await marked(6,7);
  const notice=await js("document.querySelector('#banner-slot').innerText");
  assert.match(notice,/已读位置已回退到第 6 轮/);
  assert.doesNotMatch(notice,/第 7 轮有新答复/,'Announce the new answer only once');
  assert(await js("document.querySelector('#turn-7.first-unread').innerText.includes('审计日志核对完成')"));
  await layout('refresh');
  await key('r','KeyR',82);
  await wait("document.activeElement.id==='turn-7'");
  await find(quote);
  await click('#drawer-close');
  const edited=encode([...rows,reply]).replace('190 毫秒','160 毫秒');
  fs.writeFileSync(file,edited);
  await refresh('第 6 轮起有更新');
  await marked(5,7);
  await noHit();
  assert(!await js("document.querySelector('#turn-6 [data-pin][aria-pressed=true]')"));
  // The old quote still looks valid in this tab, but has changed on disk.
  await switchTab(next);
  await marked(4,7);
  await click('#btn-copy-raw');
  await wait("document.querySelector('#btn-copy-raw').disabled && document.querySelector('#drawer-status').textContent.includes('原文已变更')");
  assert(await js("document.querySelector('#btn-copy').disabled && !document.querySelector('#drawer-body').textContent && !document.querySelector('#manual-copy').value"));
  assert(!await js("document.querySelector('#drawer-excerpt').textContent.includes("+JSON.stringify(quote)+")"));
  assert.equal(await js('document.activeElement.id'),'drawer-close','Focus must remain inside the open drawer');
  assert.deepEqual(copies.map(c=>[c.turn,c.mode,c.text,c.verifyOnly]),[[6,'raw',quote,true]]);
  await click('#drawer-close');
  assert.equal(checks(),0,'Metadata checks are opt-in and local to the current tab');
  assert(await js("document.querySelector('#file-alerts:enabled:not(:checked)').checkVisibility()"));
  const {root:doc}=await send('DOM.getDocument',{depth:0});
  const {nodeId}=await send('DOM.querySelector',{nodeId:doc.nodeId,selector:'#file-alerts'});
  const {nodes:[control]}=await send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false});
  assert.equal(control.name.value,'变动提醒');
  assert.equal(control.role.value,'checkbox');
  assert.match(control.description.value,/每 10 秒.*不自动读正文/);
  await toggle();
  await wait("document.querySelector('#file-alert-note').textContent.includes('另一页')");
  await toggle();
  assert.equal(checks(),1);
  assert(await js("document.querySelector('#file-alerts:not(:checked)') && !document.querySelector('#btn-top[data-alert]')"));
  // Sync must not consume a pending append until an explicit second refresh.
  fs.appendFileSync(file,JSON.stringify({...rows[0],step_index:14,content:'继续核对第八轮。'})+'\r\n');
  await refresh('已同步另一页面的快照');
  await marked(4,7);
  await noHit();
  assert(await js("document.querySelector('#turn-2 [data-pin][aria-pressed=true]')"));
  await js("window.scrollTo({top:0,behavior:'instant'})");
  await layout('sync');
  await refresh('新增 1 轮');
  await marked(4,8);
  await find(quote.replace('190','160'));
  await click('#drawer-close');
  await switchTab(first);
  await resumeDuringRefresh(6,7,{help:true});
  await marked(5,8);
  await key('p','KeyP',80);
  assert.deepEqual(await js("[...document.querySelectorAll('#content [data-pin][aria-pressed=true]')].map(b=>+b.dataset.pin)"),[6]);
  await key('p','KeyP',80);
  assert(!await js("document.querySelector('#content [data-pin][aria-pressed=true]')"));
  const shorter=encode(rows.slice(0,6));
  fs.writeFileSync(file,shorter);
  await resumeDuringRefresh(6,8,{help:true,removed:true});
  await marked(3,3);
  assert.equal(await js("document.querySelectorAll('.turn').length"),3);
  assert.match(await js("document.querySelector('#banner-slot').innerText"),/已读位置已回退到第 3 轮/);
  const changed=shorter.replace('JWT','HTTP');
  fs.writeFileSync(file,changed);
  await refresh('第 1 轮起有更新');
  await marked(0,3);
  assert.match(await js("document.querySelector('#banner-slot').innerText"),/已清除原标记/);
  assert.equal(fs.readFileSync(file,'utf8'),changed);
  assert.equal(count(),10);
  fs.writeFileSync(file,encode(rows.slice(0,1)));
  await refresh('日志缩短到 1 轮');
  await click('#turn-1 [data-bookmark]');
  await marked(1,1);
  fs.appendFileSync(file,JSON.stringify(rows[1])+'\r\n');
  await refresh('第 1 轮有新答复');
  await marked(0,1);
  assert.match(await js("document.querySelector('#banner-slot').innerText"),/已清除原标记/);
  assert.doesNotMatch(await js("document.querySelector('#banner-slot').innerText"),/有新答复/);
  assert.equal(await js("document.querySelectorAll('.turn').length"),1);
  fs.writeFileSync(file,encode(rows));
  await refresh('新增 6 轮');
  await click('#turn-4 [data-bookmark]');
  await marked(4,7);
  await click('[data-action=read-latest]');
  await marked(7,7);
  await refresh('没有变化');
  await click('[data-action=undo-read]');
  await marked(4,7);
  await click('[data-action=read-latest]');
  await marked(7,7);
  const appended=encode([...rows,reply,{...rows[0],step_index:14,content:'下一步核对。'}]);
  fs.writeFileSync(file,appended);
  await refresh('第 7 轮有新答复，新增 1 轮');
  await marked(6,8);
  assert(!await js("document.querySelector('[data-action=undo-read]')"));
  assert(await js("document.querySelector('#turn-7.first-unread') && document.querySelector('#turn-8')"));
  const n=count();
  fs.truncateSync(file,0);
  await key('Enter','Enter',13);
  await wait("document.querySelector('#refresh-result[data-failed]')?.textContent.includes('已保留上次内容')");
  assert.equal(count(),n+1);
  assert.equal(await js('document.activeElement.id'),'refresh-file');
  await marked(6,8);
  assert.equal(await js("document.querySelectorAll('.turn').length"),8);
  fs.writeFileSync(file,appended);
  await key('Enter','Enter',13);
  await wait("document.querySelector('#refresh-result:not([data-failed])')?.textContent.includes('没有变化')");
  assert.equal(count(),n+2);
  await marked(6,8);
  assert.equal(fs.readFileSync(file,'utf8'),appended);
  await layout('extra');

  // A real interval elapses while reading the original snapshot. Neither
  // the current card nor its focus may change before an explicit refresh.
  assert.equal(checks(),1);
  assert(await js("document.visibilityState==='visible' && !document.querySelector('#file-alerts').checked"));
  await size(280,310);
  await js("performance.clearResourceTimings();true");
  await toggle();
  await wait("performance.getEntriesByType('resource').some(e=>e.name.endsWith('/api/file-state'))");
  assert.equal(checks(),2);
  await key('?','Slash',191,8);
  await wait("document.querySelector('#shortcuts-help').open && document.activeElement.matches('#shortcuts-help summary')");
  await key('Escape','Escape',27);
  assert.equal(await js('document.activeElement.id'),'file-alerts');
  await key('r','KeyR',82);
  await wait("document.activeElement.id==='turn-7'");
  assert(await js("document.querySelector('#file-alerts').checked"));
  await js("window.beforeAlert=document.querySelector('#turn-8');window.alertFocus=beforeAlert.querySelector('[data-pin]');alertFocus.focus();true");
  await wait("document.activeElement===window.alertFocus");
  fs.appendFileSync(file,' ');
  await wait("document.querySelector('#file-alert-note[role=status]').textContent.includes('文件有变动')",18000);
  assert.equal(checks(),3);
  assert(await js("document.activeElement===window.alertFocus && beforeAlert===document.querySelector('#turn-8') && beforeAlert.contains(alertFocus)"));
  await marked(6,8);
  assert(await js("document.querySelector('#btn-top[data-alert] span').checkVisibility()"));
  await js("document.querySelector('#btn-top').focus();true");
  const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13};
  await send('Input.dispatchKeyEvent',{...enter,type:'keyDown',text:'\r'});
  await wait("document.activeElement.id==='refresh-file' && scrollY===0");
  await send('Input.dispatchKeyEvent',{...enter,type:'keyDown',text:'\r',autoRepeat:true});
  await send('Input.dispatchKeyEvent',{...enter,type:'keyUp'});
  await size(390);
  await layout('alerts');
  assert(await js("document.querySelector('#btn-top[data-alert]')!==null"));
  await js("document.querySelector('#file-alerts').focus();true");
  await key('?','Slash',191,8);
  await wait("document.querySelector('#shortcuts-help').open && document.activeElement.matches('#shortcuts-help summary')");
  await js("Date.now=()=>window.sidecar.readerExpiresAt+1;document.dispatchEvent(new Event('visibilitychange'));true");
  await key('Escape','Escape',27);
  await wait("document.activeElement.id==='btn-export'");
  assert(await js("document.querySelector('#file-alerts:disabled:not(:checked)') && !document.querySelector('#btn-top[data-alert]')"));
  assert.equal(checks(),3);

  assert.equal(count(),17,'Only an explicit gesture can refresh the selected file');
  // Hold the real response until R reaches the fifth turn. That question
  // did not change. P must still star it even when several cards fit on screen.
  await switchTab(next);
  await size(1440,1200);
  await marked(4,8);
  await resumeDuringRefresh(5,8);
  await key('p','KeyP',80);
  assert.deepEqual(await js("[...document.querySelectorAll('#content [data-pin][aria-pressed=true]')].map(b=>+b.dataset.pin)"),[2,5]);

  // Changing summary length redraws the same visible card. Keep the next
  // keyboard action on that turn, including after reopening shortcut help.
  await key('3','Digit3',51);
  assert(await js("document.querySelector('#tier-switch [data-tier=detailed][aria-pressed=true]') && document.activeElement.id==='turn-5'"));
  await key('?','Slash',191,8);
  await wait("document.activeElement.matches('#shortcuts-help summary')");
  await key('Escape','Escape',27);
  assert.equal(await js('document.activeElement.id'),'turn-5');
  await key('p','KeyP',80);
  assert.deepEqual(await js("[...document.querySelectorAll('#content [data-pin][aria-pressed=true]')].map(b=>+b.dataset.pin)"),[2]);

  // Disabling Refresh before redirecting focus leaves the keyboard on BODY.
  await js("document.querySelector('#refresh-file').focus();true");
  assert.equal(await js('document.activeElement.id'),'refresh-file');
  const beforeExpiry=routes.length;
  await js("Date.now=()=>window.sidecar.readerExpiresAt+1;document.dispatchEvent(new Event('visibilitychange'));true");
  assert(await js("document.querySelector('#refresh-file').disabled && document.activeElement.id==='btn-export'"));
  assert.equal(routes.length,beforeExpiry);
  fs.writeFileSync(file,appended);
  console.log(JSON.stringify({metadataChecks:checks(),readerAlert:true,otherPageAlert:true,heldCard:8,alertShortcutTarget:7,alertHelpFocus:true,expiredHelpFocus:true,expiredRefreshFocus:true,repeatedEnterIgnored:true,expiredAlertCleared:true}));
  console.log(JSON.stringify({firstReplyClearedInvalidMark:true,undoBeforeChange:true,undoExpiredAfterChange:true,
    sameWrite:'answer + new question',recoveredAt:6,total:8,keyboardRefresh:true}));

  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  assert(!routes.includes('/api/assist'));
  assert.equal(count(),18,'The explicit sync is the only additional refresh');
  console.log(JSON.stringify({refreshTabs:2,resumeTarget:5,helpReturnTarget:6,tierTarget:5,retiredTarget:'turns',manualRequests:count(),bookmark:[7,6,5,3,0],secondTabBookmark:4,
    staleCopyBlocked:true,searchUpdated:true,focusRetained:true,drawerFocus:true,externalRequests:external.length}));
}

async function runBrowser(launch,{url,origin,id,refresh,example,checkpoints},long=null) {
  const prefix=long?'long-':example?'example-':refresh?'refresh-':checkpoints?'progress-':'';
  const downloadPath=join(tmpdir(),prefix+'下载');
  fs.mkdirSync(downloadPath);
  const {proc,browserWsUrl,transport,identify}=await launch(join(tmpdir(),prefix+'profile'));
  const exit=once(proc,'exit');
  let chrome,ws,owned=!identify;
  try {
    ws=transport || await connectWs(browserWsUrl);
    chrome=new CDPClient(ws);
    if(transport)transport.addEventListener('close',()=>{
      for(const request of chrome.pending.values())request.reject(Error('Edge pipe closed'));
      chrome.pending.clear();
    },{once:true});
    const {product}=await chrome.send('Browser.getVersion');
    if(identify) {
      await identify(chrome,product);
      owned=true;
    }
    await chrome.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath,eventsEnabled:true});
    const newTab=async()=>{
      const {targetId}=await chrome.send('Target.createTarget',{url:'about:blank'});
      const {sessionId}=await chrome.send('Target.attachToTarget',{targetId,flatten:true});
      return sessionId;
    };
    let sessionId=await newTab();
    const send=(method,params={})=>chrome.send(method,params,sessionId);
    const js=expr=>evalJs(chrome,sessionId,expr);
    const wait=(expr,timeout=10000)=>waitFor(chrome,sessionId,expr,timeout);
    const frames=()=>js('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
    const external=[],errors=[],routes=[],copies=[];
    let download;
    chrome.on('Browser.downloadProgress',event=>{download=event.state;});
    chrome.on('Runtime.exceptionThrown',event=>errors.push(event.exceptionDetails.text));
    chrome.on('Network.webSocketCreated',()=>external.push('WebSocket'));
    let reportUrl;
    const local=address=>address===reportUrl || address.startsWith(origin+'/') || address.startsWith('blob:'+origin+'/') || address.startsWith('data:');
    chrome.on('Network.requestWillBeSent',({request})=>{
      if(request.url===origin+'/api/copy')copies.push(JSON.parse(request.postData));
      if(!local(request.url))external.push('non-local request');
      else if(request.url.startsWith(origin+'/api/'))routes.push(new URL(request.url).pathname);
    });
    chrome.on('Fetch.requestPaused',({requestId,request},sid)=>{
      if(!local(request.url))external.push('blocked non-local request');
      const next=local(request.url)?chrome.send('Fetch.continueRequest',{requestId},sid):
        chrome.send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'},sid);
      next.catch(error=>errors.push(error.message));
    });
    const enable=async()=>{for(const domain of ['Page','Runtime','Network','Fetch'])await send(domain+'.enable');};
    await enable();
    const size=(width,height=840)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    const show=async (selector,block)=>{
      await js('document.querySelector('+JSON.stringify(selector)+')?.scrollIntoView({block:'+JSON.stringify(block)+',behavior:"instant"})');
      await frames();
    };
    async function click(selector,block='center') {
      await show(selector,block);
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
        {type,key,code,modifiers,windowsVirtualKeyCode:number,nativeVirtualKeyCode:number,
          ...(['Enter',' '].includes(key) && type==='keyDown'?{text:key==='Enter'?'\r':' '}:{})});
      await frames();
    }
    async function layout(name) {
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
      await frames();
      const overflow=await js(`[...document.querySelectorAll('html,body,.app,#snapshot-note,#resume-panel,#content,#tool-panel,#export-rendered,#export-choices,#draft-items,#draft-items fieldset,#compat-summary,#drawer,#drawer-body')]
        .filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth).map(el=>el.id || el.tagName)`);
      assert.deepEqual(overflow,[],name+' overflows');
      const active=await js(`[...document.querySelectorAll('[data-assist],[data-panel=model],[data-match=smart],#drawer-host,#enhanced-shortcut,[data-direct],#btn-refresh,#update-shortcut')]
        .filter(el=>el.checkVisibility()).map(el=>el.id || el.textContent)`);
      assert.deepEqual(active,[],name+' shows features unavailable in a snapshot');
      await screenshot(name);
    }
    async function screenshot(name) {
      if(process.env.THREADWARP_PROOF_DIR) {
        await js('document.fonts.ready.then(()=>true)');
        await wait("!document.getAnimations().some(a=>a instanceof CSSTransition && a.playState==='running')");
        await frames();
        const image=await send('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(join(process.env.THREADWARP_PROOF_DIR,'snapshot-'+name+'.png'),
          Buffer.from(image.data,'base64'),{flag:'wx'});
      }
    }
    async function downloadFile(selector,expected='completed') {
      download=null;
      // Keep the button at the bottom edge so a clipped notice fails the test.
      await click(selector,'end');
      for(let i=0;i<250 && !['completed','canceled'].includes(download);i++)await delay(40);
      assert.equal(download,expected);
      const status=selector==='#progress-save'?'progress-status':'export-status';
      assert(await js(`(()=>{
        const panel=document.querySelector('#tool-panel').getBoundingClientRect();
        const message=document.getElementById('${status}').getBoundingClientRect();
        return message.height>0 && message.bottom<=panel.bottom && message.top>=panel.top;
      })()`),
        '下载提示应完整显示在工具面板内');
    }
    if(checkpoints) {
      const open=async input=>{
        const view=await checkpoints.startReader(input,{timed:true});
        const selected=session(view.url);
        origin=selected.origin; // Allow only the current loopback service.
        return {...selected,close:view.close};
      };
      await size(390);
      await checkProgress({...checkpoints,open,chrome,send,js,wait,click,key,size,layout,downloadFile,downloadPath});
      assert(!routes.includes('/api/assist') && !routes.includes('/api/copy'));
      assert.deepEqual(errors,[]);
      assert.deepEqual(external,[]);
      return;
    }
    async function skipToTools() {
      await key('Tab','Tab',9);
      assert(await js("document.activeElement.id==='skip-tools' && document.activeElement.matches(':focus-visible')"));
      await key('Enter','Enter',13);
      assert(await js("document.activeElement.matches('#rail [data-view=chat]:focus-visible') && scrollY===0"));
      await key('Tab','Tab',9);
      assert(await js("document.activeElement.matches('#rail [data-view=decisions]') && scrollY===0"));
    }
    // Only advance the page clock. The real service remains available, so
    // even a successful accidental request after expiry fails this check.
    async function checkReaderDeadline(command) {
      const before=routes.length;
      const jump=async remaining=>{
        await js(`Date.now=()=>window.sidecar.readerExpiresAt-(${remaining});
          document.dispatchEvent(new Event('visibilitychange'));true`);
        await frames();
      };
      const end=await js('window.sidecar.readerExpiresAt');
      assert(Number.isSafeInteger(end) && end>Date.now() && end<=Date.now()+1800000);
      await jump(301000);
      assert(await js("document.querySelector('#reader-lifetime').hidden"));
      await jump(300000);
      assert.match(await js("document.querySelector('#reader-lifetime').innerText"),/将于 \d\d:\d\d:\d\d/);
      await click('#reader-lifetime [data-panel=export]');
      await click('[data-export-scope=handoff]');
      await click('#export-draft');
      await click('#export-choose');
      await click('#draft-items input');
      const source=()=>js("document.querySelector('#export-text').textContent");
      const draft=await source();
      assert(draft && draft.includes('第 6 轮') && !draft.includes('第 1 轮'));
      await jump(-1);
      assert.equal(await source(),draft);
      assert(await js(`document.activeElement.matches('#draft-items input:not(:checked)') &&
        document.querySelector('#export-lifetime').innerText.includes('已结束') &&
        document.querySelector('#refresh-file').disabled && document.querySelector('#btn-refresh').disabled &&
        document.documentElement.scrollWidth<=innerWidth`));
      const bytes=await save('threadwarp-handoff-follow-up.md',draft);
      await click('#tray-close');
      assert((await js("document.querySelector('#reader-lifetime').innerText")).includes(command));
      await click('#rail [data-panel=search]');
      await js("document.querySelector('#search-input').select()");
      await send('Input.insertText',{text:'索引'});
      await wait("document.querySelector('#banner-slot').innerText.includes('摘要') && document.querySelector('#turn-6')");
      assert(!await js("document.body.innerText.includes('Failed to fetch')"));
      assert.equal(routes.length,before);
      console.log(JSON.stringify({deadline:command,draftBytesAfterExpiry:bytes,extraRequests:routes.length-before}));
    }
    if(example) {
      await size(280);
      await send('Page.navigate',{url});
      await wait("document.querySelectorAll('.turn').length===7");
      await skipToTools();
      assert(await js("document.querySelector('#progress-fold').hidden"));
      assert(!await js("document.querySelector('#file-alerts').checkVisibility()"));
      assert.match(await js("document.querySelector('#reader-label').innerText"),/公开样例|Sample/);
      assert(await js("!document.querySelector('#snapshot-note').checkVisibility() && document.querySelector('#example-note summary').innerText.includes('Read.cmd')"));
      await click('#example-note summary');
      const help=await js("document.querySelector('#example-note').innerText");
      for(const item of ['%USERPROFILE%\\.gemini\\antigravity\\brain','.system_generated\\logs','transcript_full.jsonl','96 MiB'])
        assert(help.includes(item),item);
      assert(await js("document.documentElement.scrollWidth<=innerWidth && document.querySelector('#example-note').open"));
      await screenshot('guide');
      for (const path of ['%USERPROFILE%\\.gemini\\antigravity\\brain','.system_generated\\logs\\transcript_full.jsonl']) {
        await key('Tab','Tab',9);
        await key('Enter','Enter',13);
        assert(await js("document.activeElement.matches('#example-paths button')"));
        assert.equal(await js("window.getSelection().toString()"),path);
      }
      await key('Tab','Tab',9,8);
      await key('Tab','Tab',9,8);
      assert(await js("document.activeElement.matches('#example-note summary')"));
      await key('Enter','Enter',13);
      assert(await js("!document.querySelector('#example-note').open"));
      // Open the sample's P99 menu while its scroll event is still queued.
      assert(await js(`(()=>{
        const word=Array.from(document.querySelectorAll('#turn-6 .keyword'))
          .find(button=>button.textContent===${JSON.stringify(quote)});
        const before=scrollY;
        word.scrollIntoView({block:'center',behavior:'instant'});
        word.click();
        return scrollY!==before;
      })()`));
      await frames();
      assert(await js("document.activeElement.matches('#anchor-menu [data-choice=read]')"));
      await key('Enter','Enter',13);
      await wait("document.querySelector('#drawer[open] #drawer-body mark')");
      assert.equal(await js("document.querySelector('#drawer-body mark').textContent"),
        '加了联合索引后，订单列表查询的 P99 耗时从 '+quote+'。');
      assert(await js("document.querySelector('#drawer-body').innerText.includes('生产环境尚未验证。')"));
      await key('Escape','Escape',27);
      assert(await js("document.activeElement.matches('#turn-6 .keyword') && !document.querySelector('#drawer').open"));
      // Leave the keyword's turn for an earlier answer. Closing the drawer
      // must keep the results until the next Esc returns to the reading spot.
      const before=await js("document.querySelector('#turn-6').getBoundingClientRect().top");
      await key('f','KeyF',70,2);
      await send('Input.insertText',{text:'刷新'});
      await wait("document.querySelector('#turn-2 .ai .search-hit mark')");
      await key('Escape','Escape',27);
      assert(await js("document.querySelector('#tool-panel').hidden && document.querySelector('#search-input').value==='刷新' && document.querySelector('[data-action=back-to-reading]')?.innerText==='回第 6 轮'"));
      await key('F3','F3',114,8);
      await wait("document.activeElement.matches('#turn-2 .ai .search-hit')");
      await key('Enter','Enter',13);
      await wait("document.querySelector('#drawer[open] #drawer-body mark')?.textContent==='刷新'");
      await key('Escape','Escape',27);
      assert(await js("document.activeElement.matches('#turn-2 .ai .search-hit') && !document.querySelector('#drawer').open"));
      const submitted=routes.length;
      await key('Escape','Escape',27);
      assert(await js("document.activeElement.id==='turn-6' && document.querySelectorAll('.turn').length===7 && !document.querySelector('#search-input').value"));
      assert(Math.abs(await js("document.querySelector('#turn-6').getBoundingClientRect().top")-before)<=1);
      assert.equal(routes.length,submitted);
      // A shorter second excerpt can reduce the page height while already at
      // the bottom. The resulting scroll clamp must not cancel Shift+F3.
      await size(960,600);
      await key('f','KeyF',70,2);
      await send('Input.insertText',{text:'刷新'});
      await wait("document.querySelector('#turn-2 .ai .search-hit mark')");
      await key('Escape','Escape',27);
      await js('window.scrollTo({top:document.documentElement.scrollHeight,behavior:"instant"})');
      await frames();
      assert(await js('scrollY>0 && scrollY+innerHeight>=document.documentElement.scrollHeight'));
      await key('F3','F3',114,8);
      await wait("document.querySelector('#turn-2 .ai .hit-group[aria-current=true] [role=status]')?.textContent==='第 2 处'");
      assert(await js("document.activeElement.matches('#turn-2 .ai .search-hit')"),'Shift+F3 should focus the shorter excerpt');
      await key('Enter','Enter',13);
      await wait("document.querySelector('#drawer[open] #drawer-body mark')?.textContent==='刷新'");
      await key('Escape','Escape',27);
      await key('Escape','Escape',27);
      await size(280);
      await checkReaderDeadline('Preview.cmd');
      assert(!routes.includes('/api/assist') && !routes.includes('/api/copy'));
      assert.deepEqual(errors,[]);
      assert.deepEqual(external,[]);
      console.log(JSON.stringify({previewTurns:7,fileHelp:true,selectablePaths:2,keyboardTools:true,keywordTurn:6,findReturn:6,lastMatchFocused:true,externalRequests:external.length}));
      return;
    }
    if(refresh) {
      const switchTab=async sid=>{
        sessionId=sid || await newTab();
        if(!sid)await enable();
        await send('Page.bringToFront');
        return sessionId;
      };
      await refreshTabs({...refresh,url,first:sessionId,switchTab,send,js,wait,click,key,size,layout,routes,copies,errors,external});
      return;
    }
    await size(390);
    if (long) {
      await longSnapshot({url,send,js,wait,frames,click,key,routes,errors,external,...long});
      return;
    }
    await send('Page.navigate',{url});
    await wait("document.querySelectorAll('.turn').length===7");
    await skipToTools();
    assert(await js("!document.querySelector('#example-note').checkVisibility()"));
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
    // In a narrow reader the star is icon-only. It still needs its turn,
    // updated action and shortcut in the browser's accessibility tree.
    await size(280,310);
    await frames();
    const {root:doc}=await send('DOM.getDocument',{depth:0});
    for (const [selector,name,key] of [['#turn-4','第 04 轮'],
      ['#turn-4 [data-bookmark]','已读至此 第 04 轮','b'],['#turn-6 [data-pin]','已收藏 第 06 轮','p']]) {
      const {nodeId}=await send('DOM.querySelector',{nodeId:doc.nodeId,selector});
      const {nodes:[item]}=await send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false});
      assert(!item.ignored && item.role.value===(key?'button':'article'));
      assert.equal(item.name.value,name);
      if (key) assert(item.properties.some(p=>p.name==='keyshortcuts' && p.value.value===key));
    }
    await size(390);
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
    // A turn counts once in the list. The draft and full delta still keep
    // their own scope when the list is narrowed down to follow-ups.
    const visibleTurns=()=>js("[...document.querySelectorAll('#content .turn')].map(el=>Number(el.dataset.index))");
    await click('[data-cfilter=follow]');
    assert.deepEqual(await visibleTurns(),[1,6,7]);
    await click('[data-action=toggle-since]');
    assert.deepEqual(await visibleTurns(),[6,7]);
    assert.equal(await js("document.querySelector('#turn-7 .follow-evidence').textContent"),'答复不完整');
    await js("window.scrollTo({top:0,behavior:'instant'})");
    await layout('follow');
    await click('#turn-6 .follow-quote');
    await wait("document.querySelector('#drawer[open] #drawer-body mark')?.textContent==='生产环境尚未验证。'");
    assert.match(await js("document.querySelector('#drawer-title').innerText"),/第 6\/7 轮.*AI 原文/);
    await click('#drawer-close');
    assert(await js("document.activeElement.matches('#turn-6 .follow-quote')"));
    await click('[data-cfilter=all]');
    await click('[data-action=toggle-since]');
    assert.deepEqual(await visibleTurns(),[1,2,3,4,5,6,7]);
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
    async function save(name,source) {
      await downloadFile('#export-download');
      assert(await js("document.querySelector('#export-status').checkVisibility() && document.activeElement.id==='export-download'"),
        '下载不应关闭面板或移走焦点');
      assert.equal(await js("document.querySelector('#export-status').textContent"),'已请求下载 '+name+'。请在浏览器下载列表确认。');
      const bytes=fs.readFileSync(join(downloadPath,name));
      assert(bytes.equals(Buffer.from(source)));
      return bytes.length;
    }
    const previewBytes=await save('threadwarp-delta.md',markdown);
    assert.deepEqual(fs.readdirSync(downloadPath),['threadwarp-delta.md']);
    await size(390);
    await click('#export-draft');
    assert(await js("document.querySelector('#export-page').matches('[hidden]:disabled')"));
    const source=()=>js("document.querySelector('#export-text').textContent");
    const all=await source();
    assert.deepEqual(all.match(/^- 第 .+$/gm),[
      '- 第 6 轮（当时待验证）「生产环境验证过没有？ 当时答复：生产环境尚未验证。」',
      '- 第 7 轮（答复不完整）「发布前再核对一次生产环境指标和审计日志，哪些事项还没收尾？」',
    ]);
    assert(!all.includes(id.slice(0,8)));
    await click('#export-choose');
    assert.equal(await js("document.querySelectorAll('#draft-items input:checked').length"),2);
    await click('#draft-all');
    assert.equal(await source(),'');
    assert(await js("document.querySelector('#export-copy').disabled && document.querySelector('#export-download').disabled"));
    await click('#draft-all');
    assert.equal(await source(),all);
    await js("document.querySelector('#draft-items [data-question=\"1\"]').focus()");
    await key(' ','Space',32);
    assert(await js("document.activeElement.dataset.question==='1' && !document.activeElement.checked && document.querySelector('#export-choose').textContent.includes('1/2')"));
    const chosen=all.slice(0,all.indexOf('- 第 7 轮'));
    assert.equal(await source(),chosen);
    await layout('choices');
    await click('#export-choose');
    const preview=await js("document.querySelector('#export-rendered').innerText");
    assert.match(preview,/第 6 轮.*生产环境尚未验证/);
    assert.doesNotMatch(preview,/第 7 轮/);
    await click('#export-toggle-source');
    assert(await js("document.querySelector('#export-text').checkVisibility()"));
    assert.equal(await source(),chosen);
    // Real browser refusal, followed by a real retry in the same tab. The
    // page cannot distinguish cancellation from acceptance by the browser.
    const draftName='threadwarp-delta-follow-up.md';
    await size(360,460);
    await frames();
    const readingPosition=await js("window.scrollY");
    await chrome.send('Browser.setDownloadBehavior',{behavior:'deny',eventsEnabled:true});
    await downloadFile('#export-download','canceled');
    assert.deepEqual(fs.readdirSync(downloadPath),['threadwarp-delta.md']);
    assert.equal(await source(),chosen);
    assert(await js("document.activeElement.id==='export-download' && !document.activeElement.disabled"));
    assert.equal(await js("document.querySelector('#export-status').innerText"),
      '已请求下载 '+draftName+'。请在浏览器下载列表确认。');
    await chrome.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath,eventsEnabled:true});
    const draftBytes=await save(draftName,chosen);
    assert.equal(await js('window.scrollY'),readingPosition);
    await size(390);
    console.log(JSON.stringify({browserDenied:true,retryBytes:draftBytes,preservedDraft:true}));
    assert.deepEqual(fs.readdirSync(downloadPath).sort(),['threadwarp-delta-follow-up.md','threadwarp-delta.md']);
    await click('#export-draft');
    assert.equal(await source(),markdown);
    await downloadFile('#export-page');
    assert.equal(await source(),markdown);
    assert(await js("document.activeElement.id==='export-page' && document.querySelector('#export-status').innerText.includes('threadwarp-delta.html')"));
    assert.deepEqual(fs.readdirSync(downloadPath).sort(),['threadwarp-delta-follow-up.md','threadwarp-delta.html','threadwarp-delta.md']);
    const reportFile=join(downloadPath,'threadwarp-delta.html');
    const report=fs.readFileSync(reportFile);
    for(const hidden of [id.slice(0,8),'JWT','Redis','out_trade_no','PDF 对账单','http://','https://'])assert(!report.includes(hidden));
    assert.match(await js("document.querySelector('#resume-panel').innerText"),/2 轮待跟进/);
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    assert(['/api/recap','/api/compat','/api/original'].every(path=>routes.includes(path)));
    assert(!routes.includes('/api/assist') && !routes.includes('/api/copy'));
    // Isolate the user's clipboard. With no browser write permission the
    // reader must offer the verified Unicode text, never call an OS writer.
    assert(await js('Object.defineProperty(navigator,"clipboard",{value:null});Object.defineProperty(document,"execCommand",{value:null});!navigator.clipboard && !document.execCommand'));
    await click('#tray-close');
    await click('#rail [data-panel=turns]');
    await click('#turn-find');
    const heading=markdown.match(/^### 第 06 轮 ★$/m)[0];
    await send('Input.insertText',{text:heading});
    await key('Enter','Enter',13);
    await wait("document.activeElement.id==='turn-6' && document.querySelector('#tool-panel').hidden");
    console.log(JSON.stringify({followAll:[1,6,7],followUnread:[6,7],checkedSource:6,heading}));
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
    await click('#drawer-close');
    await checkReaderDeadline('Read.cmd');
    // Permit exactly this downloaded file. A data: URL blocks fragment navigation.
    const beforeReport=routes.length;
    reportUrl=pathToFileURL(reportFile).href;
    await send('Page.navigate',{url:reportUrl});
    await wait("document.querySelector('#turn-7')");
    assert.deepEqual(await js("[...document.querySelectorAll('h3')].map(el=>'### '+el.textContent)"),markdown.match(/^### 第 .+$/gm));
    assert.deepEqual(await js("[...document.querySelectorAll('h2')].map(el=>'## '+el.textContent)"),markdown.match(/^## .+$/gm));
    assert.deepEqual(await js("[...document.querySelectorAll('.pair p')].map(el=>'- **'+el.textContent[0]+'**：'+el.textContent.slice(1))"),
      markdown.match(/^- \*\*[问答]\*\*：.+$/gm));
    assert(!await js("Boolean(document.querySelector('script,link,img,iframe,form,object,embed,[src]'))"));
    assert(await js("[...document.links].every(a=>a.getAttribute('href').startsWith('#') && document.getElementById(a.hash.slice(1)))"));
    assert(await js("document.querySelector('meta[http-equiv=Content-Security-Policy]').content.includes(`default-src 'none'`)"));
    for(const width of [900,280]) {
      await size(width);
      await frames();
      assert(await js("document.documentElement.scrollWidth<=innerWidth && document.querySelector('.follow').innerText.includes('生产环境尚未验证')"));
      await screenshot('report-'+width);
    }
    await key('Tab','Tab',9);
    assert(await js("document.activeElement.matches('.skip:focus-visible') && document.activeElement.clientWidth>40"));
    await key('Enter','Enter',13);
    await wait("document.activeElement.id==='content' && document.querySelector(':target').id==='content'");
    await js("document.querySelector('.follow a').focus();true");
    await key('Enter','Enter',13);
    await wait("document.activeElement.id==='turn-6' && document.querySelector(':target').id==='turn-6'");
    for (const width of [280,830]) {
      await size(width,320);
      await js("document.getElementById('turn-6').scrollIntoView();scrollBy(0,80);true");
      await frames();
      assert(await js(`(()=>{
        const turn=document.getElementById('turn-6'),title=turn.querySelector('h3');
        if(!title || title.textContent!=='第 06 轮 ★' || turn.getAttribute('aria-label')!==title.textContent)return false;
        const {x,y,width,height}=title.getBoundingClientRect();
        return turn.getBoundingClientRect().top<0 && Math.abs(y)<1 && document.elementFromPoint(x+width/2,y+height/2)===title &&
          turn.querySelectorAll('.pair').length===2 && turn.lastElementChild.textContent.includes('生产环境尚未验证');
      })()`),'滚动问答时须能核对当前轮号和收藏');
      await js(`document.querySelector('.numbers [href="#turn-6"]').focus({preventScroll:true});true`);
      await key('Enter','Enter',13);
      await wait("document.activeElement.id==='turn-6' && document.activeElement.getBoundingClientRect().top>=0");
      assert(await js("document.querySelector('#turn-6 .pair').getBoundingClientRect().top<innerHeight"));
    }
    await send('Emulation.setEmulatedMedia',{media:'print'});
    assert(await js(`getComputedStyle(document.querySelector('#turn-6 h3')).display==='table-header-group' &&
      getComputedStyle(document.querySelector('#turn-6')).breakInside==='avoid' &&
      getComputedStyle(document.querySelector('nav')).display==='none'`));
    assert.equal(routes.length,beforeReport);
    const pdf=await send('Page.printToPDF',{preferCSSPageSize:true,paperWidth:8.27,paperHeight:11.69});
    const printed=Buffer.from(pdf.data,'base64');
    assert(printed.length>10000 && printed.subarray(0,5).toString()==='%PDF-' && printed.includes('%%EOF'));
    console.log(JSON.stringify({offlineReportBytes:report.length,keyboardTurn:6,skipLink:true,selected:[5,6,7],retainedTurn:6,printHeading:true,pdfBytes:printed.length}));
    assert(!routes.includes('/api/assist'));
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    console.log(JSON.stringify({browser:product,widths:[390,900],resumedAfter:4,pinned:[6],downloaded:[5,6,7],
      previewBytes,draftBytes,selectedTurns:[6],externalRequests:external.length,tabStorage:true,shortcuts:['Ctrl+F','F3','R'],
      reducedMotion:true,manualCopy:true,copyVerifications:copies.length}));
  } finally {
    const reap=setTimeout(()=>proc.kill('SIGKILL'),5000);
    if(chrome && owned)chrome.send('Browser.close').catch(()=>{});
    else proc.kill();
    await exit;
    clearTimeout(reap);
    ws?.close();
  }
}

// File selection is explicit. Index, search and recap refer to the last
// accepted snapshot even when the next record is only partly on disk.
async function testRefresh(startReader,rows,file) {
  const line=row=>JSON.stringify(row)+'\r\n';
  const first='\ufeff'+rows.slice(0,2).map(line).join('');
  const complete='\ufeff'+rows.map(line).join('');
  fs.writeFileSync(file,first,{flag:'wx'});
  const view=await startReader(file);
  try {
    const {id,request}=session(view.url);
    let {fingerprint}=(await request('recap')).recap;
    const refresh=(params={})=>request('refresh',{fingerprint,...params});
    const unchanged=async state=>{
      const error=await refresh();
      assert(!error.ok && error.state===state && error.conversationId===id);
      assert(!JSON.stringify(error).includes(basename(file)));
      assert((await request('index',{etag:fingerprint})).unchanged);
      assert.equal((await request('recap')).recap.fingerprint,fingerprint);
    };
    const rest=rows.slice(2).map(line).join('');
    // Damaged UTF-8 in a syntactically complete row must leave the last
    // snapshot intact, just like a partial row at the end of a write.
    fs.appendFileSync(file,splitCharacterRow(rows[2]));
    await unchanged('snapshot_unavailable');
    fs.writeFileSync(file,first);
    fs.appendFileSync(file,rest.slice(0,-4));
    await unchanged('snapshot_incomplete');
    fs.appendFileSync(file,rest.slice(-4));
    assert.equal((await request('recap',{force:'1'})).recap.analyzedThroughTurn,1);
    assert.equal((await request('original',{search:quote,fingerprint})).hits.length,0);
    assert.equal((await refresh({path:file})).state,'invalid_refresh');
    assert.equal((await refresh({conversationId:randomUUID()})).state,'cross_session_blocked');
    const both=await Promise.all([refresh({sinceTurn:'1'}),refresh({sinceTurn:'1'})]);
    const appended=both.find(r=>!r.resynced),synced=both.find(r=>r.resynced);
    assert(appended.ok && synced.ok && appended.recap.fingerprint===synced.recap.fingerprint);
    assert.equal(appended.recap.cacheMeta.refreshMode,'incremental_append');
    assert.deepEqual(appended.deltaSinceBookmark.newTurns,[2,3,4,5,6,7]);
    fingerprint=appended.recap.fingerprint;
    assert.equal((await refresh()).recap.cacheMeta.refreshMode,'cached_unchanged');
    assert.equal(fs.readFileSync(file,'utf8'),complete);
    const [hit]=(await request('original',{search:quote,fingerprint})).hits;
    const verify=()=>request('copy',{turn:hit.turnIndex,text:hit.exactQuote,anchor:hit,mode:'raw',verifyOnly:true});
    assert((await verify()).verified);
    const answer=Buffer.from(line({...rows[11],step_index:13,content:'审计日志核对完成。'}));
    const split=answer.indexOf(Buffer.from('核'))+1;
    assert(split>0);
    fs.appendFileSync(file,answer.subarray(0,split));
    await unchanged('snapshot_unavailable');
    fs.appendFileSync(file,answer.subarray(split));
    const answered=await refresh({sinceTurn:7});
    assert(!answered.recap.hasRunningTurn && answered.recap.cacheMeta.divergedAtTurn===7);
    assert.deepEqual(answered.deltaSinceBookmark.newTurns,[]);
    fingerprint=answered.recap.fingerprint;
    const moved=file+'.old';
    fs.renameSync(file,moved);
    await unchanged('snapshot_unavailable');
    fs.writeFileSync(file,first,{flag:'wx'});
    await unchanged('snapshot_replaced');
    assert((await verify()).verified);
    fs.unlinkSync(file);
    fs.renameSync(moved,file);
    const rewritten=fs.readFileSync(file,'utf8').replace('190 毫秒','160 毫秒');
    fs.writeFileSync(file,rewritten);
    const edited=await refresh({sinceTurn:5});
    assert.equal(edited.recap.cacheMeta.divergedAtTurn,6);
    assert.equal((await verify()).state,'stale');
    fingerprint=edited.recap.fingerprint;
    fs.writeFileSync(file,first);
    const rollback=await refresh({sinceTurn:7});
    assert.equal(rollback.recap.cacheMeta.refreshMode,'truncated_rollback');
    assert.equal(rollback.deltaSinceBookmark,null);
    assert.equal(rollback.recap.analyzedThroughTurn,1);
    assert.equal(fs.readFileSync(file,'utf8'),first);
    const health=await request('health');
    assert(health.readOnly && !health.inferenceEnabled && health.networkCallsMade===0);
    console.log(JSON.stringify({manualRefresh:[1,7,7,7,1],partialAppendRetained:true,staleCopyRejected:true,
      replacementBlocked:true,concurrentResync:true,modelCalls:health.networkCallsMade}));
  } finally {await view.close();fs.unlinkSync(file);}
}

// Keep the shipped entry process alive for the existing browser tests.
// The URL stays local to this test. A pipe replaces the user's console.
async function commandView(kit,file='',prompt=false) {
  const title=file?'Read':'Preview',portable=fs.existsSync(join(kit,'reader.json'));
  const script='scripts/windows/'+(portable?'portable':'launch')+'.mjs';
  const flag=prompt?'--prompt':'--no-open',arg=file && !prompt;
  const args=win?['/d','/v:off','/c',title+'.cmd',flag,...(arg?['"%TW_FIXTURE%"']:[])]:
    [script,title.toLowerCase(),flag,...(arg?[file]:[])];
  const child=spawn(win?process.env.ComSpec:process.execPath,args,{
    cwd:kit,windowsHide:true,windowsVerbatimArguments:win,
    env:win && arg?{...process.env,TW_FIXTURE:file}:process.env});
  let output='',failure;
  child.stdout.setEncoding('utf8').on('data',s=>{output+=s;});
  child.stderr.resume();
  child.stdin.on('error',error=>{failure=error;});
  if(prompt)child.stdin.write('"'+file+'"\r\n');
  const exited=new Promise(resolve=>{
    child.once('error',error=>{failure=error;});
    child.once('close',(code,signal)=>resolve([code,signal]));
  });
  async function close() {
    if(!child.stdin.destroyed) {
      if(file)child.stdin.write('\r\n');
      else child.stdin.end();
    }
    const guard=setTimeout(()=>{child.stdin.destroy();child.kill('SIGKILL');},10000);
    try {assert.deepEqual(await exited,[0,null],title+' did not exit normally');}
    finally {clearTimeout(guard);child.stdin.destroy();}
    assert(!failure,title+' pipe failure');
  }
  try {
    for(let i=0;i<600 && !failure && child.exitCode===null;i++) {
      const url=output.split(/\r?\n/).slice(0,-1).find(line=>line.startsWith('http://127.0.0.1:'));
      if(url) {
        const {request}=session(url);
        const guide=output.slice(0,output.indexOf(url));
        assert(guide.includes('本机浏览器') && guide.includes('勿分享此地址') && guide.includes('按回车') &&
          !guide.includes('自动打开') && !guide.includes('http://'));

        const health=await request('health'),compat=await request('compat');
        assert(health.readOnly && !health.inferenceEnabled && health.networkCallsMade===0 && health.version===version);
        assert(compat.offlineReader && !compat.native && compat.snapshot===Boolean(file));
        if(file)assert(!output.includes(basename(file)));
        if(prompt)assert(guide.includes('空行取消') && guide.includes('完整路径'));
        return {url,close:async()=>{
          await close();
          await assert.rejects(request('health'),e=>e.cause?.code==='ECONNREFUSED');
          if(!prompt)console.log(JSON.stringify({entry:title,portable,cmd:win,firstResponse:true,cleanShutdown:true,
            stop:file?'enter':'eof'}));
        }};
      }
      await delay(50);
    }
    throw Error(title+' never printed a local reader URL');
  } catch(error) {await close();throw error;}
}

// Feed the quoted Explorer path to stdin only. The path must not be
// parsed by the command shell or supplied via a fixture variable.
async function testPrompt(kit,file) {
  const portable=fs.existsSync(join(kit,'reader.json'));
  const args=win?['/d','/v:off','/c','Read.cmd','--prompt']:
    ['scripts/windows/'+(portable?'portable':'launch')+'.mjs','read','--prompt'];
  const ask=input=>execFileSync(win?process.env.ComSpec:process.execPath,args,
    {input,cwd:kit,encoding:'utf8',stdio:'pipe',windowsHide:true,timeout:15000});
  const cancel=ask('\r\n');
  assert(cancel.includes('已取消') && !cancel.includes('127.0.0.1'));
  assert.throws(()=>ask(basename(file)+'\r\n'),e=>e.status===1 &&
    e.stderr.includes('完整路径') && !e.stderr.includes(basename(file)) && !e.stdout.includes('127.0.0.1'));
  const view=await commandView(kit,file,true);
  try {
    const {request}=session(view.url);
    const {recap}=await request('recap');
    assert.equal(recap.turnSummaries.length,7);
    const {hits}=await request('original',{fingerprint:recap.fingerprint,search:quote});
    assert.deepEqual(hits.map(hit=>hit.turnIndex),[6]);
  } finally {await view.close();}
  console.log(JSON.stringify({promptedRead:true,portable,cmd:win,quotedPath:true,cancel:true,
    relativeRejected:true,verifiedTurn:6,cleanShutdown:true}));
}

function splitCharacterRow(row) {
  // A missing fourth byte is replaced by three UTF-8 bytes on decoding.
  // Comparing byte counts after the fact cannot detect this case.
  const valid=Buffer.from(JSON.stringify({...row,content:'缺少一个字节 🖨。'})+'\r\n');
  const end=valid.indexOf(Buffer.from('🖨'))+3;
  return Buffer.concat([valid.subarray(0,end),valid.subarray(end+1)]);
}

export async function testReader(kit,edge=false) {
  const launch=edge?hostedEdge():launchChrome;
  const browser=(...args)=>runBrowser(launch,...args);
  const {startReader}=await import(pathToFileURL(join(kit,'scripts/windows/reader.mjs')));
  const {walkthroughRows}=await import(pathToFileURL(join(kit,'scripts/preview.mjs')));
  const {localPathMatches}=await import(pathToFileURL(join(kit,'scripts/windows/paths.mjs')));
  const folder=join(homedir(),'会话 日志 (1) & [100%] !');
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
  const sample=row=>JSON.stringify(row)+'\r\n';
  const literal=sample({...walkthroughRows[0],content:'保留原件中的 \ufffd 字符。'});
  for (const invalidBytes of [Buffer.from(rows,'utf16le'), Buffer.from(sample({type:'USER_INPUT',content:'hello'}),'utf16le'),
      splitCharacterRow(walkthroughRows[0])]) {
    fs.writeFileSync(file,invalidBytes);
    await invalid(file,/UTF-8/);
  }
  fs.writeFileSync(other,literal+'{"type":');
  const legacy=await startReader(other);
  try {
    const {recap}=await session(legacy.url).request('recap');
    assert.equal(recap.stats.malformedLines,1);
    assert(recap.warnings.some(line=>line.includes('跳过 1 行')));
    assert(recap.turnSummaries[0].userSide.medium.includes('\ufffd'));
  } finally {await legacy.close();fs.unlinkSync(other);}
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
  await testPrompt(kit,file);
  assert.deepEqual(identity(file),before);
  assert.equal(fs.readFileSync(file,'utf8'),rows);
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
  const view=await startReader(file,{timed:true});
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
    const checkFile=params=>request('file-state',{fingerprint,...params});
    assert.deepEqual(await checkFile(),{ok:true,state:'changed'});
    for(const extra of [{path:file},{conversationId:randomUUID()},{fingerprint:null}])
      assert.deepEqual(await checkFile(extra),{ok:false,state:'invalid_view'});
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
    assert.deepEqual(await checkFile(),{ok:true,state:'unavailable'});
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
      unanswered:7,invalidFiles:10,encodingChecks:4,modelCalls:health.networkCallsMade,crossSessionBlocked:true}));
  } finally {await view.close();}
  await testRefresh(startReader,walkthroughRows,file);
  fs.writeFileSync(file,rows,{flag:'wx'});
  const refresh=await commandView(kit,file);
  try {
    const selected=session(refresh.url);
    await browser({...selected,refresh:{file,rows:walkthroughRows}});
    const health=await selected.request('health');
    assert(health.readOnly && !health.inferenceEnabled && health.networkCallsMade===0);
  } finally {await refresh.close();fs.unlinkSync(file);}
  await browser({checkpoints:{file,rows:walkthroughRows,startReader}});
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
  const example=await commandView(kit);
  try {await browser({...session(example.url),example:true});}
  finally {await example.close();}
  assert(!fs.readdirSync(tmpdir()).some(name=>name.startsWith('threadwarp-preview-')));
}

// Opt in separately for each kit. Only public fixture screenshots leave
// the isolated profile. The second run must never replace the first.
export function prepareReaderProof(env) {
  if (!process.env.THREADWARP_PROOF_DIR) return;
  const dir=resolve(process.env.THREADWARP_PROOF_DIR);
  fs.mkdirSync(dir,{recursive:true});
  assert(!fs.lstatSync(dir).isSymbolicLink() && !fs.readdirSync(dir).length,'Choose an empty proof directory');
  env.THREADWARP_PROOF_DIR=dir;
}
function run(kit,edge) {
  const browserEnv=edge?signedEdgeEnvironment(kit):{CHROME_BIN:resolveTestShell()};
  const work=fs.mkdtempSync(join(edge?browserEnv.RUNNER_TEMP:fs.realpathSync(tmpdir()),'tw-'));
  try {
    const home=join(work,'home'),temp=join(work,'temp'),copy=join(work,'中文 目录');
    for(const dir of [home,temp])fs.mkdirSync(dir,{mode:0o700});
    verifyKit(kit);
    fs.cpSync(kit,copy,{recursive:true,errorOnExist:true,force:false});
    const env={HOME:home,USERPROFILE:home,TEMP:temp,TMP:temp,TMPDIR:temp,PATH:dirname(process.execPath),
      RECAP_DISABLE_OS_CLIPBOARD:'1',...browserEnv,TZ:'UTC',LANG:'en_US.UTF-8'};
    if(win) {
      const system=process.env.SystemRoot,bin=join(system,'System32');
      Object.assign(env,{SystemRoot:system,WINDIR:system,ComSpec:join(bin,'cmd.exe'),PATH:env.PATH+';'+bin,
        APPDATA:join(home,'Roaming'),LOCALAPPDATA:join(home,'Local'),HOMEDRIVE:home.slice(0,2),HOMEPATH:home.slice(2)});
      for(const path of [env.APPDATA,env.LOCALAPPDATA])fs.mkdirSync(path);
    }
    prepareReaderProof(env);
    execFileSync(process.execPath,[script,copy,edge?'--isolated-edge':'--isolated'],
      {env,cwd:work,stdio:'inherit',windowsHide:true,timeout:edge?240000:150000});
  } finally {fs.rmSync(work,{recursive:true,force:true,maxRetries:8,retryDelay:200});}
}

if(process.argv[1] && fs.realpathSync.native(process.argv[1])===fs.realpathSync.native(script)) {
  const [kit,mode,...extra]=process.argv.slice(2);
  assert(kit && isAbsolute(kit) && !extra.length,
    'Usage: node scripts/windows/check-launchers.mjs <absolute-extracted-kit> [--require-windows|--hosted-edge]');
  if(mode==='--isolated-edge')hostedEdgeEnvironment();
  if(mode==='--isolated' || mode==='--isolated-edge') {
    assert.equal(homedir(),join(process.cwd(),'home'));
    assert.equal(tmpdir(),join(process.cwd(),'temp'));
    assert.equal(process.env.RECAP_DISABLE_OS_CLIPBOARD,'1');
    assert.equal(kit,join(process.cwd(),'中文 目录'));
    launchChecks(kit);
    await testReader(kit,mode==='--isolated-edge');
    verifyKit(kit);
  } else {
    assert(!mode || (['--require-windows','--hosted-edge'].includes(mode) && win),'Native Windows required');
    run(kit,mode==='--hosted-edge');
  }
}
