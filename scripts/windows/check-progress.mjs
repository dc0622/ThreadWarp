// Run inside check-launchers' isolated HOME and Chrome, once per unpacked kit.
// Never load a personal transcript, open a system picker or log the temporary URL.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {dirname,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function checkProgress({file,rows,open,chrome,send,js,wait,click,key,size,layout,downloadFile,downloadPath}) {
  const line=row=>JSON.stringify(row)+'\r\n';
  const original='\ufeff'+rows.map(line).join('');
  const saved=join(downloadPath,'threadwarp-progress.json');
  const posts=[],sessions=new Set();
  let chooser,salt,deniedSalt,bytes,markSize;
  async function clock(remaining) {
    await js(`Date.now=()=>window.sidecar.readerExpiresAt-(${remaining});
      document.dispatchEvent(new Event('visibilitychange'));true`);
    await wait("document.querySelector('#reader-lifetime').hidden===false");
  }
  await send('DOM.enable');
  await send('Page.setInterceptFileChooserDialog',{enabled:true});
  chrome.on('Page.fileChooserOpened',event=>{chooser=event;});
  chrome.on('Network.requestWillBeSent',({request})=>{
    if(request.url.endsWith('/api/progress'))posts.push(request);
  });
  async function marks(read=0,pins=[]) {
    const actual=await js(`(()=>{
      const key='recap:v1:'+new URL(location.href).searchParams.get('conversationId')+':';
      const stored=kind=>JSON.parse(sessionStorage.getItem(key+kind));
      return [Number(document.querySelector('#resume-panel [role=progressbar]')?.ariaValueNow || 0),
        [...document.querySelectorAll('#content [data-pin][aria-pressed=true]')].map(el=>+el.closest('.turn').dataset.index),
        stored('bookmark')?.turn || 0,stored('pins')?.items.map(item=>item.turn) || [],
        localStorage.getItem(key+'bookmark'),localStorage.getItem(key+'pins')];
    })()`);
    assert.deepEqual(actual,[read,pins,read,pins,null,null]);
  }
  async function visit(turns,expectedPosts,test,input=file) {
    const before=fs.readFileSync(input),start=posts.length;
    const {url,id,origin,request,close}=await open(input);
    try {
      assert(!sessions.has(id));
      if(sessions.size===1) {
        const old=JSON.parse(posts[0].postData);
        for(const body of [old,{conversationId:id,salt,extra:1},{conversationId:id,salt:'invalid'}]) {
          const response=await fetch(origin+'/api/progress',{method:'POST',redirect:'error',
            headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
          assert.equal(response.status,400);
          assert.equal(await response.text(),'');
        }
      }
      sessions.add(id);
      await send('Page.navigate',{url});
      await wait("document.querySelectorAll('#content .turn').length==="+turns);
      await marks();
      assert.equal(posts.length,start,'Reading must not request a progress check');
      await test(request);
      const requests=posts.slice(start);
      assert.equal(requests.length,expectedPosts);
      for(const req of requests) {
        assert(req.method==='POST' && req.url===origin+'/api/progress');
        const data=JSON.parse(req.postData);
        assert.deepEqual(Object.keys(data).sort(),['conversationId','salt']);
        assert(data.conversationId===id && data.salt===(req===posts[0]?deniedSalt:salt));
      }
      assert(fs.readFileSync(input).equals(before),'Reading or merging modified the source');
      const health=await request('health');
      assert(health.readOnly && !health.inferenceEnabled && health.networkCallsMade===0);
      await send('Page.navigate',{url:'about:blank'});
      await wait("location.href==='about:blank'");
    } finally {await close();}
  }
  async function panel() {
    await click('#btn-export');
    await click('#progress-toggle');
    await wait("document.querySelector('#progress-fold').open");
  }
  async function pick(path=saved,invalid=false) {
    chooser=null;
    await click('#progress-pick');
    for(let i=0;i<100 && !chooser;i++)await delay(40);
    assert(chooser?.mode==='selectSingle' && chooser.backendNodeId);
    await send('DOM.setFileInputFiles',{backendNodeId:chooser.backendNodeId,files:[path]});
    await wait("document.activeElement.id==='progress-report' || document.querySelector('#progress-status[data-error]')?.textContent");
    assert.equal(await js("document.querySelector('#progress-review').hidden"),invalid);
    if(invalid)assert(await js("document.querySelector('#progress-pick').checkVisibility()"));
  }
  async function merge(read,pins) {
    // A “from → to” preview must end at the expected read and star counts.
    const preview=await js(`['read','pins'].map(kind=>
      Number(document.getElementById('progress-'+kind).innerText.match(/\\d+/g)?.at(-1)))`);
    assert.deepEqual(preview,[read,pins.length]);
    await click('#progress-confirm');
    await wait("document.querySelector('#tool-panel').hidden");
    await marks(read,pins);
  }
  fs.writeFileSync(file,original,{flag:'wx'});
  await visit(7,2,async request=>{
    await clock(300000);
    const canSave=()=>js("document.querySelector('#reader-marks').checkVisibility()");
    assert(!await canSave());
    for (const type of ['pin','bookmark']) {
      await click('#turn-1 [data-'+type+']');
      assert(await canSave());
      await click('#turn-1 [data-'+type+']');
      assert(!await canSave());
    }
    await click('#turn-7 [data-bookmark]');
    for(const n of [2,6,7])await click('#turn-'+n+' [data-pin]');
    await click('#progress-open');
    await wait("document.querySelector('#progress-fold').open && document.activeElement.id==='progress-toggle'");
    assert(await js("document.querySelector('#progress-open').getAttribute('aria-expanded')==='true'"));
    await key('Escape','Escape',27);
    assert(await js("document.activeElement.id==='progress-open'"));
    await size(280,310);
    assert(await js(`document.querySelector('#reader-marks').innerText==='阅读进度' &&
      document.documentElement.scrollWidth<=innerWidth`));
    await click('#reader-marks');
    await wait("document.activeElement.id==='progress-toggle' && document.querySelector('#progress-fold').open");
    await size(390);
    await chrome.send('Browser.setDownloadBehavior',{behavior:'deny',eventsEnabled:true});
    await downloadFile('#progress-save','canceled');
    deniedSalt=JSON.parse(posts[0].postData).salt;
    assert.match(deniedSalt,/^[0-9a-f]{32}$/);
    assert.deepEqual(fs.readdirSync(downloadPath),[]);
    assert(await js("document.activeElement.id==='progress-save' && document.querySelector('#progress-status').innerText.includes('浏览器下载列表')"));
    await marks(7,[2,6,7]);
    await chrome.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath,eventsEnabled:true});
    await downloadFile('#progress-save');
    assert.equal(await js("document.querySelector('#progress-status').innerText"),
      '已请求下载 threadwarp-progress.json。请在浏览器下载列表确认。');
    const raw=fs.readFileSync(saved,'utf8'),data=JSON.parse(raw);
    bytes=Buffer.byteLength(raw);
    assert.deepEqual(Object.keys(data),['format','salt','total','tail','read','waiting','pins','check']);
    assert.equal(data.format,'ThreadWarp/marks/1');
    assert.equal(data.total,7);
    assert.equal(data.read.length,7);
    assert.deepEqual(data.pins.map(([n])=>n),[2,6,7]);
    assert(data.pins.every(p=>p.length===2));
    const {recap}=await request('recap');
    for(const row of recap.turnSummaries)
      for(const value of [row.prefixHash,row.promptHash,row.contentHash])assert(!value || !raw.includes(value));
    markSize=await js(`(()=>{
      const key=Object.keys(sessionStorage).find(k=>k.endsWith(':bookmark'));
      return key.length+sessionStorage.getItem(key).length;
    })()`);
    salt=data.salt;
    assert.notEqual(salt,deniedSalt);
    assert.match(salt,/^[0-9a-f]{32}$/);
    for(const digest of [data.tail,data.waiting,data.check,...data.read,...data.pins.map(([,v])=>v)])
      assert.match(digest,/^[0-9a-f]{64}$/);
    const proof=await request('progress',{salt});
    assert.deepEqual(Object.keys(proof).sort(),['ok','witness']);
    assert(proof.ok && /^[0-9a-f]{64}$/.test(proof.witness) && !raw.includes(proof.witness));
    assert.equal(raw,JSON.stringify(data)+'\n');
    await marks(7,[2,6,7]);
    await clock(-1);
    assert(await js(`document.activeElement.id==='progress-toggle' &&
      document.querySelector('#progress-open').hidden && document.querySelector('#progress-save').disabled &&
      document.querySelector('#progress-pick').disabled && document.querySelector('#progress-actions').hidden &&
      document.querySelector('#progress-status').innerText.includes('无法再保存')`));
    await click('#progress-toggle');
    await wait("document.querySelector('#progress-fold').hidden && document.activeElement.id==='tray-close'");
    assert(await js("document.querySelector('#export-download').checkVisibility()"));
    await key('Escape','Escape',27);
    assert(await js("document.activeElement.id==='btn-export' && document.querySelector('#reader-marks').hidden"));
    await marks(7,[2,6,7]);
  });

  // A same-path copy of identical bytes still belongs to another physical file.
  fs.renameSync(file,file+'.original');
  fs.copyFileSync(file+'.original',file,fs.constants.COPYFILE_EXCL);
  await visit(7,1,async()=>{
    await panel();
    assert(await js("document.querySelector('#progress-save').disabled"));
    await pick(saved,true);
    await marks();
    await key('Escape','Escape',27);
    // Shift+Tab into the preceding card must override the last jump. After a
    // wheel scroll, the offscreen button must not intercept the next shortcut.
    await click('[data-panel=turns]');
    await click('.turn-pill[data-jump-turn="5"]');
    await wait("document.activeElement.id==='turn-5' && document.querySelector('#turn-counter').textContent==='5/7'");
    await key('Tab','Tab',9,8);
    assert(await js("document.activeElement.matches('#turn-4 :focus-visible')"));
    await key('b','KeyB',66);
    await key('p','KeyP',80);
    await marks(4,[4]);
    await size(320,480);
    await key('?','Slash',191,8);
    assert(await js(`(()=>{
      const tray=document.querySelector('#tool-panel').getBoundingClientRect();
      const grid=document.querySelector('#shortcuts-help .kbd-grid').getBoundingClientRect();
      return document.activeElement.matches('#shortcuts-help summary:focus-visible') &&
        grid.height>0 && grid.top>=tray.top && grid.bottom<=tray.bottom;
    })()`));
    await key('Escape','Escape',27);
    assert(await js("document.activeElement.matches('#turn-4 :focus-visible')"));
    await size(390);
    await key('b','KeyB',66);
    await key('p','KeyP',80);
    await marks();
    await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:80,y:190,deltaX:0,deltaY:40000});
    await wait("document.querySelector('#turn-counter').textContent==='7/7' && document.querySelector('#turn-4').getBoundingClientRect().bottom<0");
    await key('p','KeyP',80);
    await marks(0,[7]);
    await key('?','Slash',191,8);
    await key('Escape','Escape',27);
    assert(await js("document.activeElement.matches('#rail [data-panel=turns]')"));
    await key('p','KeyP',80);
    await marks();
  });
  fs.unlinkSync(file);
  fs.renameSync(file+'.original',file);
  await visit(7,5,async()=>{
    await panel();
    const broken=join(downloadPath,'broken.json');
    fs.writeFileSync(broken,'{',{flag:'wx'});
    await pick(broken,true);
    await key('Tab','Tab',9);
    assert(await js("document.activeElement.id==='tray-close'"));
    await key('Tab','Tab',9,8);
    assert(await js("document.activeElement.id==='progress-pick'"));
    await pick();
    await marks();
    await click('#progress-cancel');
    await marks();
    await pick();
    // A refresh invalidates the preview even if the file turns out unchanged.
    await size(900);
    await click('#refresh-file');
    await wait("!document.querySelector('#progress-fold').open && document.querySelector('#refresh-result').textContent.includes('没有变化')");
    await size(390);
    await panel();
    assert(await js("document.querySelector('#progress-review').hidden"));
    await marks();
    await pick();
    // Leave room for only the bookmark. A failed pin write must undo it.
    assert(await js(`(()=>{
      const fill=n=>sessionStorage.setItem('filler','x'.repeat(n));
      let used=0;
      for(let size=8*1024*1024;size;size>>=1) {
        try {fill(used+size);used+=size;}
        catch(e) {if(e.name!=='QuotaExceededError')throw e;}
      }
      fill(used-${markSize});
      sessionStorage.setItem('m','x'.repeat(${markSize}-1));
      try {sessionStorage.setItem('p','x');return false;}
      catch(e) {return e.name==='QuotaExceededError';}
      finally {sessionStorage.removeItem('m');}
    })()`));
    await click('#progress-confirm');
    await wait("document.querySelector('#progress-status[data-error]')?.textContent");
    await marks();
    await js("sessionStorage.removeItem('filler')");
    await pick();
    await layout('progress');
    await merge(7,[2,6,7]);
    await size(320,256);
    await clock(300000);
    await panel();
    await pick();
    assert(await js("document.querySelector('#progress-confirm').hidden"));
    assert(await js(`(()=>{
      const tray=document.querySelector('#tool-panel').getBoundingClientRect();
      const note=document.querySelector('#progress-status').getBoundingClientRect();
      return note.height>0 && note.top>=tray.top && note.bottom<=tray.bottom;
    })()`));
    await marks(7,[2,6,7]);
    await size(390);
  });

  // A newly completed reply must remain unread. An independent newer mark wins.
  fs.appendFileSync(file,line({...rows[11],step_index:13,content:'审计日志核对完成。'})+
    line({...rows[0],step_index:14,content:'继续核对第八轮。'}));
  await visit(8,1,async()=>{
    // Enter the tray by keyboard from a distant turn. The old target must
    // not intercept P when confirmation moves focus back to the top.
    await click('[data-panel=turns]');
    await click('.turn-pill[data-jump-turn="6"]');
    await wait("document.activeElement.id==='turn-6' && document.querySelector('#turn-counter').textContent==='6/8'");
    await key('?','Slash',191,8);
    await click('#progress-toggle');
    await pick();
    assert.match(await js("document.querySelector('#progress-change').innerText"),/7.*答复/);
    await merge(6,[2,6]);
    await wait("document.querySelector('#turn-counter').textContent==='1/8' && document.querySelector('#turn-6').getBoundingClientRect().top>innerHeight");
    await key('p','KeyP',80);
    await marks(6,[1,2,6]);
    // Shift and Caps Lock produce the same letter with different modifiers.
    await key('P','KeyP',80,8);
    await marks(6,[2,6]);
    await key('r','KeyR',82);
    await wait("document.activeElement.id==='turn-7'");
    await key('K','KeyK',75);
    await wait("document.querySelector('#turn-6.kbd-focus')");
    await key('J','KeyJ',74,8);
    await wait("document.querySelector('#turn-7.kbd-focus')");
    await key('B','KeyB',66);
    await marks(7,[2,6]);
    await key('O','KeyO',79,8);
    await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-title').innerText.includes('第 7/8 轮')");
    await key('B','KeyB',66,8);
    await marks(7,[2,6]);
    await key('Escape','Escape',27);
    await wait("!document.querySelector('#drawer').open");
    for (const init of [{ctrlKey:true},{altKey:true},{metaKey:true},{isComposing:true},{keyCode:229},{repeat:true}]) {
      await js(`['B','P'].forEach(key=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,...${JSON.stringify(init)}})))`);
      await marks(7,[2,6]);
    }
    await key('R','KeyR',82,8);
    await wait("document.activeElement.id==='turn-8'");
  });
  await visit(8,1,async()=>{
    await click('#turn-4 [data-bookmark]');
    await click('[data-action=read-latest]');
    assert(await js("document.querySelector('[data-action=undo-read]')?.checkVisibility()"));
    await click('#turn-3 [data-pin]');
    await panel();
    await pick();
    await marks(8,[3]);
    await merge(8,[2,3,6]);
    // Only pins were added. Keep Undo for the independent mark-to-latest action.
    await click('[data-action=undo-read]');
    await marks(4,[2,3,6]);
  });

  // Edit an earlier answer in place. Preserve later stars whose turn still matches.
  fs.writeFileSync(file,original.replace('190 毫秒','160 毫秒'));
  await visit(7,1,async()=>{
    await panel();
    await pick();
    assert.match(await js("document.querySelector('#progress-change').innerText"),/跳过.*1/);
    // A checked, unchanged preview may still be merged without the service.
    await clock(-1);
    assert(await js("document.activeElement.id==='progress-report' && document.querySelector('#progress-confirm').checkVisibility()"));
    await size(320,320);
    // A keyboard user must be able to browse and keep the last checked preview.
    for (const [id,shift] of [['progress-cancel'],['progress-confirm'],['tray-close'],['progress-confirm',8]]) {
      await key('Tab','Tab',9,shift);
      assert.equal(await js("document.activeElement.id"),id);
    }
    await merge(5,[2,7]);
    assert(await js(`(()=>{
      const next=document.activeElement,box=next.getBoundingClientRect();
      const message=document.querySelector('#toast').getBoundingClientRect();
      const warning=document.querySelector('#reader-lifetime').getBoundingClientRect();
      return next.matches('[data-action=continue-reading]') && box.top>=0 && box.height>0 &&
        message.height>0 && warning.height>0 && box.bottom<=message.top && message.bottom<=warning.top;
    })()`));
    await size(390);
  });
  // Rehearse the README example after restarting the service and moving the log.
  // The original file is still the same one, unlike the byte-identical copy.
  fs.writeFileSync(file,original);
  fs.unlinkSync(saved);
  await visit(7,1,async()=>{
    await click('#turn-4 [data-bookmark]');
    await click('#turn-6 [data-pin]');
    await marks(4,[6]);
    await click('#progress-open');
    await wait("document.querySelector('#progress-fold').open && document.activeElement.id==='progress-toggle'");
    await layout('save-file');
    await downloadFile('#progress-save');
    const next=JSON.parse(fs.readFileSync(saved,'utf8'));
    assert.notEqual(next.salt,salt);
    assert.equal(next.read.length,4);
    assert.deepEqual(next.pins.map(([n])=>n),[6]);
    salt=next.salt;
  });
  const folder=join(dirname(file),'第 2 天'),moved=join(folder,'transcript_full.jsonl');
  fs.mkdirSync(folder);
  fs.renameSync(file,moved);
  await visit(7,1,async()=>{
    await click('#progress-open');
    await pick();
    await marks();
    await layout('resume-file');
    await merge(4,[6]);
    await key('R','KeyR',82);
    await wait("document.activeElement.id==='turn-5'");
  },moved);
  fs.unlinkSync(moved);
  fs.rmdirSync(folder);
  console.log(JSON.stringify({progressSessions:sessions.size,progressBytes:bytes,proofRequests:posts.length,
    movedOriginal:true,resumedFromFile:5,
    canceledDownloadRetried:true,refreshClearedPreview:true,warningShortcut:true,afterWarningMarks:true,expiredSaveStopped:true,expiredPreviewMerged:true,
    keyboardTargetReset:true,uppercaseShortcuts:true,markKeyGuards:true,undoPreserved:true,
    rejectedCopy:true,quotaRollback:true,rejectedRequests:3,restored:7,resumeAfterReply:7,keptLater:8,edited:5,remainingPins:[2,7]}));
}
