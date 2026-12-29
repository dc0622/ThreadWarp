#!/usr/bin/env node
// Headless Chrome, synthetic conversations, isolated offline sidecar. No model or OS clipboard.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {launchChrome, connectWs, CDPClient, evalJs, waitFor} = require('./test-browser.cjs');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'verification', 'interaction-check.json');
const report = {generatedAt:new Date().toISOString(), fixture:'scripts/recap-cases.mjs', checks:[], errors:[]};
function check(name, ok, evidence) {
  report.checks.push({name, ok:Boolean(ok), evidence});
  console.log(ok ? '✓' : '✗', name, ok ? '' : JSON.stringify(evidence));
}
async function run() {
  process.env.RECAP_DISABLE_OS_CLIPBOARD = '1';
  const {startStandaloneServer} = await import('../plugin/sidecars/recap_pane/main.mjs');
  const {agyStats} = await import('../plugin/sidecars/recap_pane/lib/agy.mjs');
  const {testRows, requests} = await import('./recap-cases.mjs');
  const work = path.join(root, '.work');
  fs.mkdirSync(work, {recursive:true});
  const dir = fs.mkdtempSync(path.join(work, 'interactions-'));
  const id = randomUUID();
  let expectedId=id;
  let server, proc, ws;
  let external = 0, copyRequests = 0, wrongConversation = 0, recapReplies=0;
  const searches=[], jumps=[];
  try {
    const logs = path.join(dir, 'brain', id, '.system_generated/logs');
    fs.mkdirSync(logs, {recursive:true});
    fs.writeFileSync(path.join(logs,'transcript_full.jsonl'), testRows.map(row=>JSON.stringify(row)).join('\n')+'\n');
    server = await startStandaloneServer({appDataDir:dir, defaultConversationId:id, lockDefaultConversation:true, allowFixtureModel:false});
    const launch = await launchChrome(path.join(dir, 'profile'));
    proc = launch.proc;
    ws = await connectWs(launch.browserWsUrl);
    const chrome = new CDPClient(ws);
    report.browser = (await chrome.send('Browser.getVersion')).product;
    const {targetId} = await chrome.send('Target.createTarget',{url:'about:blank'});
    const {sessionId:sid} = await chrome.send('Target.attachToTarget',{targetId,flatten:true});
    const send = (method, params={})=>chrome.send(method, params, sid);
    const js = expr=>evalJs(chrome,sid,expr);
    const wait = expr=>waitFor(chrome,sid,expr);
    const frames = ()=>js('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))');
    const size = (width,height)=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    chrome.on(sid+':Runtime.exceptionThrown',e=>report.errors.push(e.exceptionDetails.text));
    chrome.on(sid+':Network.responseReceived',e=>{
      if(e.response.url.endsWith('/api/recap') && e.response.status===200) recapReplies++;
    });
    chrome.on(sid+':Network.requestWillBeSent',({request:r})=>{
      if (!r.url.startsWith(server.baseUrl+'/')) external++;
      if (r.url.endsWith('/api/copy')) copyRequests++;
      const data=JSON.parse(r.postData||'{}');
      if (r.url.endsWith('/api/assist') && ['local','search'].includes(data.action)) searches.push(data.action);
      if (r.url.endsWith('/api/assist') && data.action==='jump') jumps.push(data.anchor);
      if (r.url.endsWith('/api/original') && data.search) searches.push('original');
      if (r.url.includes('/api/') && JSON.parse(r.postData||'{}').conversationId!==expectedId) wrongConversation++;
    });
    for (const domain of ['Page','Runtime','Network']) await send(domain+'.enable');

    // Hold one actual HTTP response until after the next user intent. Nothing is synthesized.
    let hold;
    const finished = new Map();
    chrome.on(sid+':Network.loadingFinished',e=>finished.set(e.requestId,{state:'finished'}));
    chrome.on(sid+':Network.loadingFailed',e=>finished.set(e.requestId,{state:'failed',canceled:e.canceled,error:e.errorText}));
    chrome.on(sid+':Fetch.requestPaused',event=>{
      const data = JSON.parse(event.request.postData||'{}');
      if (hold && !hold.event && hold.match(data)) {
        hold.event = event;
        return;
      }
      send('Fetch.continueRequest',{requestId:event.requestId}).catch(e=>report.errors.push(e.message));
    });
    const intercept=()=>send('Fetch.enable',{patterns:['assist','original','copy'].map(route=>({
      urlPattern:server.baseUrl+'/api/'+route, requestStage:'Response'
    }))});
    await intercept();
    async function until(test, failure) {
      for (let i=0;i<200;i++) {
        if (test()) return;
        await delay(20);
      }
      throw Error(failure);
    }
    async function release({aborted=false}={}) {
      const e = hold?.event;
      hold = null;
      if (!e) return;
      if(!e.networkId || e.responseStatusCode!==200 || e.responseErrorReason)throw Error('未捕获成功的本地 HTTP 响应');
      // Closing the drawer or selecting another turn aborts this exact fetch.
      // Chromium can drop its Fetch ID before the Network event is delivered.
      // A vanished ID alone never counts as proof of a browser cancellation.
      if(aborted && e.request.url!==server.baseUrl+'/api/original')throw Error('只有原文读取可以预期取消');
      if(!finished.has(e.networkId)){
        try{await send('Fetch.continueRequest',{requestId:e.requestId});}
        catch(err){
          if(!aborted || err.message!=='CDP -32602: Invalid InterceptionId.')throw err;
        }
      }
      await until(()=>finished.has(e.networkId),'未收到同一请求的网络终态');
      const result=finished.get(e.networkId);
      if(aborted ? !(result.state==='failed' && result.canceled===true && result.error==='net::ERR_ABORTED')
        : result.state!=='finished')throw Error('响应终态异常 '+JSON.stringify(result));
      await frames();
      return {status:e.responseStatusCode,...result};
    }
    async function click(selector) {
      const target = await js(`(()=>{
        const el=document.querySelector(${JSON.stringify(selector)});
        if (!el || el.disabled) return null;
        const r=el.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
        return r.width && r.height && el.contains(document.elementFromPoint(x,y)) ? {x,y} : null;
      })()`);
      if (!target) throw Error('按钮不可见或不可点击 '+selector);
      for (const type of ['mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent',{...target,button:'left',type,clickCount:1});
      }
    }
    async function scenario(name, task, width=760, height=760, turns=5) {
      try {
        expectedId=id;
        await size(width,height);
        await send('Page.navigate',{url:server.baseUrl+'/?conversationId='+id+'&case='+encodeURIComponent(name)});
        await wait(`new URLSearchParams(location.search).get('case')===${JSON.stringify(name)} && document.querySelectorAll('.turn').length===${turns}`);
        await frames();
        await task();
      } catch(e) {
        check(name,false,e.message);
      } finally {
        await release();
      }
    }
    const snapshot = ()=>js(`(()=>{
      const q=s=>document.querySelector(s);
      const rect=q('#turn-5')?.getBoundingClientRect();
      const visibleText=s=>q(s)?.getClientRects().length ? q(s).innerText : '';
      return {
        turns:[...document.querySelectorAll('.turn')].map(t=>Number(t.dataset.index)),
        matches:!!q('.matches'), input:q('#search-input').value,
        mode:q('[data-match][aria-pressed=true]')?.dataset.match,
        notice:visibleText('#ai-notice'), toast:visibleText('#toast'),
        counter:visibleText('#turn-counter'), busy:q('#rail-ai').classList.contains('is-busy'),
        lastTop:rect && Math.round(rect.top), lastVisible:!!rect && rect.top<innerHeight && rect.bottom>0,
        highlighted:!!q('#turn-2 .search-hit mark')
      };
    })()`);
    const clean = s=>!s.matches && !s.notice && !s.toast && !s.busy;
    const allTurns = s=>clean(s) && s.turns.join(',')==='1,2,3,4,5' && !s.input;
    async function search(pause=true,query='索引') {
      await click('#rail [data-panel=search]');
      await click('#search-input');
      await send('Input.insertText',{text:query});
      if (pause) hold={match:data=>data.action==='local' && data.query===query};
      await click('[data-assist=search]');
      if (pause) await until(()=>hold.event,'未捕获离线相似搜索响应');
    }
    async function latest() {
      await click('#rail [data-panel=turns]');
      await click('[data-end=last]');
    }
    await scenario('运行版本',async()=>{
      const version=require('../plugin/plugin.json').version;
      const view=await js(`(()=>{
        const label=document.querySelector('footer #runtime-version');
        const rect=label.getBoundingClientRect();
        return {version:label.innerText,title:document.querySelector('#page-title').title,
          fits:rect.width>0 && rect.height>0 && rect.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth};
      })()`);
      check('窄窗页脚与标题显示正在运行的版本',view.fits && view.version==='v'+version &&
        view.title==='ThreadWarp '+version,view);
    },280,310);
    await scenario('窄窗键盘焦点',async()=>{
      const press=async(key,shift=false)=>{
        const code={Enter:13,Tab:9,Escape:27}[key];
        for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{
          type,key,code:key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code,modifiers:shift?8:0,
          ...(type==='keyDown'&&key==='Enter'?{text:'\r'}:{})
        });
        await frames();
      };
      const focus=async selector=>{
        await js('document.querySelector('+JSON.stringify(selector)+').focus()');
        await frames();
      };
      const at=selector=>js('document.activeElement.matches('+JSON.stringify(selector)+')');
      const panels=[];
      for(const opener of ['#rail [data-panel=model]','#rail [data-panel=turns]','#model-label']){
        await focus(opener);
        await press('Enter');
        const inside=await at('#tray-close');
        if(opener==='#model-label')await press('Enter');
        else {
          await press('Tab');
          if(!await at('#tool-panel section :focus'))throw Error('Tab 离开已打开的工具栏 '+opener);
          await press('Escape');
        }
        panels.push(inside && await at(opener) && await js("document.querySelector('#tool-panel').hidden"));
      }
      const owner='#turn-2 .ai .keyword';
      await focus(owner);
      const back=async()=>await at(owner) && await js("document.querySelector('#anchor-menu').hidden");
      await press('Enter');
      const opened=await at('#keyword-jump');
      await press('Tab',true);
      const previous=await back();
      await press('Enter');
      await press('Tab');
      const read=await at('[data-choice=read]');
      await press('Tab');
      const copy=await at('[data-choice=copy]');
      await press('Tab');
      const next=await back();
      await press('Enter');
      await press('Escape');
      const escape=await back(),label=await js("document.querySelector('#rail-ai').getAttribute('aria-label')");
      check('窄窗键盘可进入模型和轮次，收起返回原入口，关键词菜单边界可退出',
        panels.every(Boolean) && opened && previous && read && copy && next && escape && label==='AI 复盘',
        {panels,opened,previous,read,copy,next,escape,label});
    },280,310);
    await scenario('精确搜索',async()=>{
      await search();
      await click('#rail [data-panel=search]');
      await click('[data-match=literal]');
      await release();
      await wait("document.querySelector('#turn-2 .search-hit mark') || document.querySelector('.matches')");
      const s=await snapshot();
      check('语义结果晚到时保留精确命中和原文高亮',clean(s) && s.mode==='literal' && s.input==='索引' && s.turns.join(',')==='2' && s.highlighted,s);
    });
    await scenario('窄窗搜索命中位置',async()=>{
      const field='#rail [data-panel=search]';
      const read=()=>js(`(()=>{
        const visible=selector=>{
          const el=document.querySelector(selector),r=el.getBoundingClientRect();
          return r.top>=0 && r.bottom<=innerHeight && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        };
        return {closed:document.querySelector('#tool-panel').hidden,bar:visible('.query-line'),hit:visible('#turn-1 .mine .search-hit mark'),y:scrollY,
          text:document.querySelector('#turn-1 .mine .search-hit mark').innerText};
      })()`);
      await latest();
      await delay(850);
      const start=await snapshot();
      await click(field);
      await click('[data-match=literal]');
      await send('Input.insertText',{text:'4.6.1'});
      await wait("document.querySelectorAll('#turn-1 .search-hit mark').length===2");
      await click('#tray-close');
      const closed=await read();
      // Prove that Enter repositions a hit, even if automatic alignment
      // already ran before the input regained focus.
      await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:66,y:182,deltaX:0,deltaY:-1100});
      await wait('window.scrollY===0');await frames();
      const away=await read();
      await click(field);
      for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{
        type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,...(type==='keyDown'?{text:'\r'}:{})
      });
      await frames();
      const submitted=await read();
      await click(field);
      hold={match:data=>data.search==='4.6'};
      await send('Input.insertText',{text:'4.6'});
      await until(()=>hold.event,'未捕获原文定位响应');
      await click('#tray-close');
      await js("window.scrollTo({top:0,behavior:'instant'})");
      await frames();
      const response=await release();
      const moved=await read();
      check('窄窗从末轮精确搜索，收起或回车均可见首处原文，迟到结果不拉回已滚动的页面',
        start.lastVisible && start.counter==='5/5' && !away.hit && [closed,submitted].every(v=>v.closed&&v.bar&&v.hit&&v.text==='4.6.1') &&
        response.state==='finished' && moved.text==='4.6' && moved.y===0,{closed,away,submitted,moved,response});
    },280,310);
    // Each boundary case uses only the public sample and the same temporary log.
    const longChinese=requests[2][1].repeat(9).slice(0,256);
    const longWord=testRows[1].model.replace(/[^a-z]/g,'').repeat(22).slice(0,256);
    const longEnglish=(testRows[1].model.replace(/-/g,' ')+' ').repeat(13).slice(0,255).trimEnd();
    for (const [label,text] of [['原句',requests[0][1]],['长段',longChinese],['单词',longWord],['英文',longEnglish]]) {
      const name='窄窗精确搜索完整显示'+label;
      fs.writeFileSync(path.join(logs,'transcript_full.jsonl'),testRows.map((r,i)=>JSON.stringify(i===1?{...r,content:text}:r)).join('\n')+'\n');
      await scenario(name,async()=>{
        await latest();await delay(850);
        const start=await snapshot();
        await click('#rail [data-panel=search]');await click('[data-match=literal]');
        await send('Input.insertText',{text});
        await wait("!!document.querySelector('#turn-1 .ai .search-hit')");
        await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,text:'\r'});
        await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
        await frames();
        const read=()=>js('('+function(){
          const mark=document.querySelector('#turn-1 .ai .search-hit mark');
          if(!mark)return {count:0};
          const range=document.createRange();range.selectNodeContents(mark);
          const rows=Array.from(range.getClientRects()).filter(r=>r.width&&r.height);
          const seen=rows.map(r=>r.left>=0&&r.right<=document.documentElement.clientWidth&&r.top>=0&&r.bottom<=innerHeight&&
            [.1,.5,.9].every(f=>mark.contains(document.elementFromPoint(r.x+r.width*f,r.y+r.height/2))));
          return {count:rows.length,word:mark.textContent,first:seen[0],last:seen.at(-1),all:seen.every(Boolean),
            fits:rows.at(-1).bottom-rows[0].top<=innerHeight-24,top:rows[0].top,bottom:rows.at(-1).bottom,
            hidden:document.querySelector('#tool-panel').hidden,y:scrollY,
            overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth};
        }+')()');
        const hit=await read();
        if(hit.count&&!hit.fits){
          await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:66,y:182,deltaX:0,deltaY:Math.ceil(hit.bottom-255)});
          await wait('window.scrollY>'+hit.y);await frames();
        }
        const end=await read();
        check(name,start.lastVisible && start.counter==='5/5' && hit.count>=2 && hit.word===text && hit.hidden && !hit.overflow && hit.first &&
          (hit.fits?hit.all:end.y>hit.y&&end.last) && (!['长段','单词'].includes(label)||text.length===256),{hit,end});
      },280,310);
    }
    fs.writeFileSync(path.join(logs,'transcript_full.jsonl'),testRows.map(r=>JSON.stringify(r)).join('\n')+'\n');
    await scenario('窄窗输入后立即滚动',async()=>{
      await latest();await delay(850);
      const start=await snapshot(),field='#rail [data-panel=search]';
      await click(field);await click('[data-match=literal]');
      hold={match:data=>data.search==='4.6.1'};
      await send('Input.insertText',{text:'4.6.1'});
      const filtered=await js('window.scrollY');
      await click('#tray-close');
      // Scroll before waiting for the request. The result must respect a
      // gesture even if it happened during the 140 ms input debounce.
      await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:66,y:182,deltaX:0,deltaY:-1100});
      await wait('window.scrollY===0');
      await until(()=>hold.event,'未捕获快速滚动前的原文检索响应');
      const response=await release();
      const read=()=>js('('+function(){
        const mark=document.querySelector('#turn-1 .mine .search-hit mark'),r=mark.getBoundingClientRect();
        return {text:mark.textContent,closed:document.querySelector('#tool-panel').hidden,y:scrollY,
          visible:r.top>=0&&r.bottom<=innerHeight&&mark.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
      }+')()');
      const moved=await read();
      await click(field);
      for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{
        type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,...(type==='keyDown'?{text:'\r'}:{})
      });
      await frames();
      const entered=await read();
      check('输入后立即滚动保留当前位置，再按回车主动回到命中',
        start.lastVisible && start.counter==='5/5' && filtered>0 && response.state==='finished' &&
        moved.y===0 && !moved.visible && entered.visible && entered.y>0 && [moved,entered].every(v=>v.closed && v.text==='4.6.1'),
        {filtered,response,moved,entered});
    },280,310);
    await scenario('末轮跳转',async()=>{
      await search();
      await latest();
      await release();
      await delay(850);
      const s=await snapshot();
      check('语义结果晚到时不覆盖末轮跳转',allTurns(s) && s.lastVisible && s.counter==='5/5',s);
    });
    await scenario('返回对话',async()=>{
      await search(false);
      await wait("document.querySelector('.matches .match')");
      const hit=await js("document.querySelector('.matches .match').innerText");
      check('离线搜索实际命中第二轮耗时原文',/第 02 轮/.test(hit) && /240.*60/.test(hit),hit);
      await click('.matches [data-action=reset-filters]');
      await frames();
      const s=await snapshot();
      check('返回对话清除搜索结果、提示和报错',allTurns(s),s);
    });
    await scenario('分开核对',async()=>{
      const tags=await js("Array.from(document.querySelectorAll('.headline [data-pending]'),b=>b.innerText.trim())");
      await click('[data-pending=toggle]');
      const pending=await snapshot();
      await click('.pending-view [data-pending]');
      await click('[data-pending=review]');
      const review=await snapshot();
      const question=await js("document.querySelector('.state-tag.unchecked')?.closest('.pair').querySelector('.mine .bubble').innerText");
      await click('.pending-view [data-pending]');
      check('未收到最终答复和本地未配对分开计数、筛选，保留待核对的问题原文',
        tags.join('|')==='1 轮答复不完整|1 轮待核对' && pending.turns.join()==='5' && review.turns.join()==='1' &&
        question==='以前否决过的方案复查了吗？' && requests[0][0].includes(question) && allTurns(await snapshot()),
        {tags,pending:pending.turns,review:review.turns,question});
    });
    const back='[data-action=back-to-search]';
    const hasBack=()=>js("!!document.querySelector('[data-action=back-to-search]')");
    async function ranking(query) {
      await wait("!document.querySelector('#run-ai').disabled");
      await search(false,query);
      await wait("document.querySelector('.matches .match') && !document.querySelector('#rail-ai.is-busy')");
      await frames();
    }
    async function context(query) {
      await ranking(query);
      await click('.matches [data-jump-turn]');
      await wait("document.querySelector('[data-action=back-to-search]')");
    }
    await scenario('保留搜索结果',async()=>{
      const start=searches.length;
      await ranking();
      await js("window.scrollTo({top:document.body.scrollHeight,behavior:'instant'})");
      await frames();
      const read=()=>js("({text:document.querySelector('.matches').innerText,top:window.scrollY,notice:document.querySelector('#ai-notice').innerText})");
      const before=await read(), submitted=searches.length;
      await click('.matches .match:last-of-type [data-jump-turn]');
      await delay(850);
      const card=await snapshot();
      const layout=await js("({overflow:document.documentElement.scrollWidth-innerWidth,bar:document.querySelector('.search-back').getBoundingClientRect().bottom,turn:document.querySelector('#turn-2').getBoundingClientRect().top})");
      await click(back);
      await frames();
      const after=await read(), restored=await snapshot();
      check('窄窗看这轮可原位返回完整排序和来源，不重复提交或遮挡标题',
        before.top>0 && before.text.includes('本地相似结果') && before.text.includes('第 02 轮') &&
        allTurns(card) && card.counter==='2/5' && layout.overflow<=0 && layout.bar<=layout.turn &&
        submitted>start && searches.length===submitted && searches.slice(start).includes('local') &&
        after.top===before.top && after.text===before.text && after.notice===before.notice && restored.input==='索引',
        {before,after,card,layout,requests:searches.slice(start)});
      await js("window.scrollTo({top:0,behavior:'instant'})");
      await frames();
      await click('.matches .quote-match');
      await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')");
      const quote=await js("document.querySelector('#drawer-body mark').innerText");
      await click('#drawer-jump-card');
      await delay(850);
      const located=await snapshot();
      await click(back);
      await frames();
      const drawer=await read();
      await click('.matches [data-action=reset-filters]');
      check('查看原文后定位列表卡片仍可返回，主动清除后删除旧搜索入口',
        quote && requests[1][1].includes(quote) && allTurns(located) && located.counter==='2/5' &&
        drawer.top===0 && drawer.text===before.text && searches.length===submitted &&
        allTurns(await snapshot()) && !await hasBack(),{quote,located,drawer,requests:searches.slice(start)});
    },378,620);
    await scenario('精确搜索上下文和命中数',async()=>{
      await click('#rail [data-panel=search]');
      await click('[data-match=literal]');
      await send('Input.insertText',{text:'以前'});
      await wait("document.querySelector('#turn-1 .mine .search-hit mark')");
      const hits=await js("Array.from(document.querySelectorAll('.search-hit'),el=>({text:el.innerText,marks:Array.from(el.querySelectorAll('mark'),m=>m.textContent)}))");
      check('同一侧两个匹配给出计数和前后文，只高亮首处',
        hits.length===1 && hits[0].marks.length===1 && hits[0].marks[0]==='以前' &&
        hits[0].text.includes('2处') && hits[0].text.includes('25 日以前是不是一直沿用旧方法'),hits);
    });
    await scenario('缺少已读基准',async()=>{
      const downloadPath=path.join(dir,'without-bookmark');
      fs.mkdirSync(downloadPath);
      await chrome.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath});
      await click('#btn-export');
      await click('[data-export-scope=delta]');
      const controls=await js("({download:document.querySelector('#export-download').disabled,copy:document.querySelector('#export-copy').disabled,hint:document.querySelector('#export-hint').textContent})");
      if (!controls.download) {
        await click('#export-download');
        await until(()=>fs.readdirSync(downloadPath).some(name=>name.endsWith('.md')),'未下载 Markdown');
      }
      const files=fs.readdirSync(downloadPath).map(name=>fs.readFileSync(path.join(downloadPath,name),'utf8'));
      const turns=files.map(md=>md.match(/^### 第 .*轮/gm));
      check('缺少已读基准时禁止导出，避免增量简报包含全部问答',
        controls.copy && controls.download && controls.hint.includes('已读') && !files.length,{controls,turns});
    });
    await scenario('收藏与已读基准',async()=>{
      await click('#turn-2 [data-pin]');
      await click('#turn-2 [data-bookmark]');
      const pending=await js("document.querySelector('[data-since-turn]')?.innerText");
      await click('[data-cfilter=pinned]');
      const filtered=await snapshot();
      await send('Page.reload');
      await wait("document.querySelectorAll('.turn').length===5 && document.querySelector('#turn-2 [data-pin][aria-pressed=true]')");
      await frames();
      const saved=await js("!!document.querySelector('#turn-2 [data-bookmark][aria-pressed=true]')");
      check('收藏可单独筛选，重新打开保留星标和已读基准',
        filtered.turns.join()==='2' && pending==='AI 复盘新增 3 轮' && saved,{filtered,pending,saved});
      const downloadPath=path.join(dir,'exports');
      fs.mkdirSync(downloadPath);
      await chrome.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath});
      await click('#btn-export');
      const read=async scope=>{
        const filename=path.join(downloadPath,'threadwarp-'+id.slice(0,8)+'-'+scope+'.md');
        if(await js("document.querySelector('#tool-panel').hidden"))await click('#btn-export');
        await click('[data-export-scope='+scope+']');
        await click('#export-download');
        await until(()=>fs.existsSync(filename),'未下载 Markdown '+scope);
        return fs.readFileSync(filename,'utf8');
      };
      const full=await read('full'),decisions=await read('decisions'),delta=await read('delta');
      if(!await js("document.querySelector('#tool-panel').hidden"))await click('#tray-close');
      const turns=md=>Array.from(md.matchAll(/^### 第 (\d+) 轮/gm),m=>Number(m[1]));
      check('下载的 Markdown 区分完整、决定和增量范围，保留星标及未验证条件',
        turns(full).join()==='1,2,3,4,5' && full.includes('第 02 轮 ★') && full.includes('尚未验证') &&
        decisions.startsWith('# ThreadWarp 决定与待确认清单') && decisions.includes('尚未经用户确认') && !turns(decisions).length &&
        turns(delta).join()==='3,4,5' && delta.includes('第 2 轮后新增问答（3 轮）') && !delta.includes('联合索引') &&
        [full,decisions,delta].every(md=>!md.includes(id) && !/undefined|\[object Object\]/.test(md)),
        {full:turns(full),decisions:turns(decisions),delta:turns(delta)});
      await click('[data-cfilter=pinned]');
      await click('#turn-2 [data-pin]');
      await frames();
      const all=await snapshot();
      check('取消最后一个收藏后自动返回全部轮次',
        all.turns.join()==='1,2,3,4,5' && await js("!document.querySelector('[data-cfilter=pinned]')"),all);
      hold={match:data=>data.action==='summary'};
      await click('[data-since-turn="2"]');
      await until(()=>hold.event,'未捕获离线侧栏增量请求');
      const req=JSON.parse(hold.event.request.postData);
      const scoped=await snapshot();
      await release();
      await wait("!document.querySelector('#rail-ai').classList.contains('is-busy')");
      check('按下增量复盘仅请求已读基准之后的轮次，禁用模型时不调用模型',
        req.sinceTurn===2 && req.turn===0 && req.deferStart===true && req.confirm===true &&
        scoped.turns.join()==='3,4,5' && !agyStats.requests,{scoped,sinceTurn:req.sinceTurn});
      await click('[data-action=clear-bookmark]');
    },900,1200);
    async function letter(key) {
      for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key,code:'Key'+key.toUpperCase()});
    }
    await scenario('连续切轮收藏',async()=>{
      await letter('j');
      await letter('p');
      const pinned=await js("document.querySelector('[data-pin][aria-pressed=true]')?.dataset.pin");
      await letter('p');
      check('窄窗切轮后立即按收藏，滚动途中也选中目标轮次',pinned==='2',{pinned});
    },280,310);
    await scenario('快捷键跨轮次',async()=>{
      await letter('j');
      await wait("document.querySelector('#turn-2.kbd-focus')");
      await latest();
      await wait("document.querySelector('#turn-counter').textContent==='5/5'");
      await letter('p');
      const pinned=await js("document.querySelector('[data-pin][aria-pressed=true]')?.dataset.pin");
      await letter('p');
      await letter('b');
      const bookmark=await js("document.querySelector('[data-bookmark][aria-pressed=true]')?.dataset.bookmark");
      await letter('b');
      await letter('o');
      await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-pos').innerText.includes('/5 轮')");
      const drawer=await js("document.querySelector('#drawer-pos').innerText.split(' · ')[1]");
      check('键盘切轮后用轮次导航跳到末轮，收藏、已读和原文快捷键跟随当前轮',
        pinned==='5' && bookmark==='5' && drawer.startsWith('第 5/5 轮'),{pinned,bookmark,drawer});
    });
    await scenario('已读范围',async()=>{
      await click('#turn-2 [data-bookmark]');
      try {
        await wait("document.querySelector('[data-action=toggle-since]')");
        await click('[data-action=toggle-since]');
        await click('#rail [data-panel=search]');
        await click('[data-match=literal]');
        await send('Input.insertText',{text:'生产环境'});
        await wait("document.querySelector('[data-action=expand-search]')");
        await click('#tray-close');
        const before=await snapshot(), submitted=searches.length;
        const line=await js("document.querySelector('#content').innerText");
        const nudge=await js("!!document.querySelector('[data-open-smart]')");
        await click('[data-action=expand-search]');
        const after=await snapshot();
        const mark=await js("document.querySelector('#turn-2 .ai .search-hit mark')?.innerText");
        const kept=await js("document.querySelector('#turn-2 [data-bookmark]').getAttribute('aria-pressed')");
        await click('[data-action=toggle-since]');
        const scoped=await snapshot();
        check('已读部分有结果时标明范围，一键显示原文并保留已读位置和关键词',
          !before.turns.length && /第 2 轮之后.*0 轮/.test(line) && line.includes('已读部分匹配 1 轮') && !nudge &&
          after.turns.join()==='2' && before.input===after.input && mark==='生产环境' && mark===after.input && kept==='true' &&
          !scoped.turns.length && scoped.input===mark && searches.length===submitted,{line,before,after,mark,kept,scoped});
      } finally { await click('[data-action=clear-bookmark]'); }
    },900,1200);
    async function reloadTranscript() {
      const previous=recapReplies;
      await click('#btn-refresh');
      await until(()=>recapReplies>previous,'未收到刷新后的复盘');
      await wait("!document.querySelector('#btn-refresh').disabled");
      await frames();
    }
    await scenario('修订原文',async()=>{
      await context();
      await reloadTranscript();
      const unchanged=await hasBack(), file=path.join(logs,'transcript_full.jsonl'), original=fs.readFileSync(file);
      try {
        fs.writeFileSync(file,testRows.slice(0,-2).map(row=>JSON.stringify(row)).join('\n')+'\n');
        await reloadTranscript();
        const changed=await snapshot();
        const cleared=!await hasBack();
        fs.writeFileSync(file,original);
        await reloadTranscript();
        check('版本不变可返回，内容修订再还原也不复活旧搜索',
          unchanged && changed.turns.join()==='1,2,3,4' && clean(changed) && !changed.input && cleared &&
          allTurns(await snapshot()) && !await hasBack(),{unchanged,changed,cleared});
      } finally { fs.writeFileSync(file,original); }
    });
    await scenario('清空原文',async()=>{
      await context();
      const file=path.join(logs,'transcript_full.jsonl'), original=fs.readFileSync(file);
      try {
        fs.writeFileSync(file,'');
        await reloadTranscript();
        const empty=await js("document.querySelector('#content').innerText");
        fs.writeFileSync(file,original);
        await reloadTranscript();
        const back=await hasBack(), restored=await snapshot();
        check('清空会话后即使载回相同原文，也不复活已清除的搜索',
          empty.includes('暂无对话记录') && !back && allTurns(restored),{empty,back,restored});
      } finally { fs.writeFileSync(file,original); }
    });
    await scenario('停止后不恢复旧搜索',async()=>{
      await context();
      await search(true,'侧边栏');
      await click('#rail-ai');
      const response=await release();
      const s=await snapshot();
      const enabled=await js("!document.querySelector('#rail-ai').disabled");
      check('本地回退期间停止，迟到结果和上次搜索均不会恢复，允许继续操作',
        !s.matches && !s.busy && !await hasBack() && enabled && s.notice.includes('已停止'),{s,enabled,response});
    });
    await scenario('轮次读数',async()=>{
      await latest();
      await delay(850);
      const s=await snapshot();
      await click('#rail [data-panel=turns]');
      const active=await js("document.querySelector('#turn-rail .active-jump')?.dataset.jumpTurn");
      check('末轮可见且右栏计数和导航高亮一致',s.lastVisible && s.counter==='5/5' && active==='5',{...s,active});
    });
    async function next() {
      await click('#turn-1 .ai .read-source');
      await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')");
      hold={match:data=>Number(data.turn)===2 && data.speaker==='assistant'};
      await click('#drawer-next');
      await until(()=>hold.event,'未捕获第二轮原文响应');
    }
    await scenario('抽屉连点',async()=>{
      await next();
      await click('#drawer-next');
      const original=await release({aborted:true});
      await wait("document.querySelector('#drawer-pos').innerText.includes('第 3/5 轮') || document.querySelector('#drawer-pos').innerText.includes('第 2/5 轮')");
      await frames();
      const s=await js(`({open:document.querySelector('#drawer').open,
        position:document.querySelector('#drawer-pos').innerText.split(' · ').slice(1).join(' · '),
        mark:document.querySelector('#drawer-body mark')?.textContent})`);
      check('第一轮连按两次下一轮后展示第三轮 AI 高亮原文',s.open && /第 3\/5 轮.*AI/.test(s.position) && s.mark && requests[2][1].includes(s.mark),{...s,original});
    });
    await scenario('抽屉关闭',async()=>{
      await next();
      await click('#drawer-close');
      const closed=await js("!document.querySelector('#drawer').open");
      const original=await release({aborted:true});
      const reopened=await js("document.querySelector('#drawer').open");
      check('关闭后迟到的原文响应不会重开抽屉',closed && !reopened,{closed,reopened,original});
    });
    for (const height of [570,320]) await scenario('右栏 '+height,async()=>{
      const s=await js(`(()=>{
        const rail=document.querySelector('#rail'), counter=document.querySelector('#turn-counter');
        const controls=[...rail.querySelectorAll('button')];
        const unavailable=controls.filter(el=>{
          const r=el.getBoundingClientRect();
          return el.disabled || !r.width || !r.height || r.left<0 || r.right>innerWidth ||
            r.top<0 || r.bottom>innerHeight || !el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        }).map(el=>el.id||el.textContent.trim());
        const r=counter.getBoundingClientRect();
        return {height:rail.clientHeight,scrollHeight:rail.scrollHeight,scrollTop:rail.scrollTop,
          controls:controls.length,unavailable, counter:r.width && r.height && r.top>=0 && r.bottom<=innerHeight ? counter.innerText : ''};
      })()`);
      check('378×'+height+' 右栏数字和全部按钮无需滚动即可使用',
        s.controls===12 && !s.unavailable.length && !s.scrollTop && s.scrollHeight<=s.height && s.counter==='1/5',s);
    },378,height);
    for(const [width,height,theme] of [[280,310,'dark'],[378,320,'light']]) {
      await scenario('矮窗口菜单 '+width,async()=>{
        const selector='#turn-2 .ai .keyword';
        await js("document.documentElement.dataset.theme='"+theme+"'; document.querySelector('"+selector+"').scrollIntoView({block:'center',behavior:'instant'})");
        await frames();
        await click(selector);
        await frames();
        const evidence=await js(`(()=>{
          const owner=document.querySelector('#turn-2 .ai .keyword'), menu=document.querySelector('#anchor-menu');
          const r=owner.getBoundingClientRect(), box=menu.getBoundingClientRect();
          const hits=el=>{
            const b=el.getBoundingClientRect();
            return b.width>0 && b.height>0 && b.top>=0 && b.left>=0 && b.right<=innerWidth && b.bottom<=innerHeight &&
              el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));
          };
          return {word:owner.innerText,preview:document.querySelector('#choice-text').innerText,
            disjoint:box.top>=r.bottom || box.bottom<=r.top,reachable:hits(owner),
            actions:[...menu.querySelectorAll('button')].filter(hits).map(el=>el.dataset.choice),
            overflow:menu.scrollWidth>menu.clientWidth || menu.scrollHeight>menu.clientHeight};
        })()`);
        await click('[data-choice=read]');
        await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')");
        const visible=await js("document.querySelector('#drawer-body mark').innerText");
        check(width+'×'+height+' '+theme+' 菜单不挡关键词且三项均可点击',
          evidence.word && evidence.preview.includes(evidence.word) && visible.includes(evidence.word) &&
          evidence.disjoint && evidence.reachable && !evidence.overflow && evidence.actions.join(',')==='jump,read,copy',evidence);
      },width,height);
    }
    await scenario('跳转时切换关键词',async()=>{
      const target='#turn-2 .ai .keyword';
      const pos=jumps.length;
      await js("document.querySelector('"+target+"').scrollIntoView({block:'center',behavior:'instant'})");
      await frames();
      await click(target);
      hold={match:data=>data.action==='jump'};
      await click('#keyword-jump');
      await until(()=>hold.event,'未捕获真实的主窗口定位响应');
      await click(target);
      await click('#keyword-jump');
      const readMenu=()=>js(`(()=>{
        const menu=document.querySelector('#anchor-menu'), button=document.querySelector('#keyword-jump');
        const toast=document.querySelector('#toast'),box=menu.getBoundingClientRect();
        return {visible:!menu.hidden,disabled:button.getAttribute('aria-disabled'),label:button.innerText,
          toastVisible:!toast.hidden && getComputedStyle(toast).visibility==='visible',
          fits:box.left>=8 && box.right<=document.documentElement.clientWidth-8 && box.bottom<=innerHeight};
      })()`);
      const during=await readMenu();
      const network=await release();
      const after=await readMenu();
      await click('[data-choice=read]');
      await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')");
      const quote=await js("document.querySelector('#drawer-body mark').innerText");
      check('重复点击不会丢掉菜单，旧定位提示不遮挡操作，响应后原地恢复',
        during.visible && during.disabled==='true' && during.label.includes('定位中') && during.fits &&
        !during.toastVisible && after.visible && after.disabled==='false' && after.label.includes('跳到主对话') &&
        after.fits && !after.toastVisible && jumps.length===pos+1 && quote===jumps[pos].exactQuote,
        {during,after,network});
    },280,310);
    await scenario('跳转时换轮',async()=>{
      await click('#turn-1 .ai .read-source');
      await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')");
      hold={match:data=>data.action==='jump'};
      await click('#drawer-host');
      await until(()=>hold.event,'未捕获抽屉跳转响应');
      await click('#drawer-next');
      await wait("document.querySelector('#drawer-pos').innerText.includes('第 2/5 轮') && document.querySelector('#drawer-body mark')");
      const readDrawer=()=>js(`({open:document.querySelector('#drawer').open,
        disabled:document.querySelector('#drawer-host').disabled,mark:document.querySelector('#drawer-body mark')?.innerText,
        note:document.querySelector('#copy-notice').innerText})`);
      const during=await readDrawer(),network=await release(),after=await readDrawer();
      check('定位回复晚到不覆盖下一轮原句或状态',
        during.disabled && !after.disabled && during.open && after.open && during.mark===after.mark &&
        requests[1][1].includes(after.mark) && during.note===after.note && !after.note.includes('主窗口'),
        {during,after,network});
    });
    // Replace only this temporary synthetic transcript. Keep all original five-turn tests unchanged.
    const samples = [
      ['-17%', '-17% 是订单量的同比变化吗？', '-17% 是订单量的同比变化。'],
      ['4.6.1', '4.6.1 是当前版本吗？', '4.6.1 是本机安装的版本。'],
      ['2.5 秒', '2.5 秒是中位耗时吗？', '2.5 秒是本轮的中位耗时。'],
    ];
    const numericRows=samples.flatMap(([,ask,answer],i)=>[
      {...testRows[0],step_index:2*i,content:'<USER_REQUEST>\n'+ask+'\n</USER_REQUEST>'},
      {...testRows[1],step_index:2*i+1,content:answer}
    ]);
    report.numericFixture='scripts/check-interactions.cjs';
    fs.writeFileSync(path.join(logs,'transcript_full.jsonl'),numericRows.map(row=>JSON.stringify(row)).join('\n')+'\n');
    async function numericCase(name, task) {
      await scenario(name,task,900,1200,samples.length);
    }
    for (const tier of ['brief','medium','detailed']) await numericCase('数字三档 '+tier,async()=>{
      await click('[data-tier='+tier+']');
      await size(280,740);
      await frames();
      const rows=await js(`Array.from(document.querySelectorAll('.turn'),t=>({
        ask:t.querySelector('.mine .bubble').innerText,answer:t.querySelector('.ai .bubble').innerText
      }))`);
      const narrow=await js(`(()=>{
        const rail=document.querySelector('#rail').getBoundingClientRect().left;
        const quantities=[...document.querySelectorAll('.turn .quantity')].map(el=>{
          const range=document.createRange();
          range.selectNodeContents(el);
          const bounds=range.getBoundingClientRect();
          return {text:el.innerText,lines:range.getClientRects().length,
            fits:bounds.width>0 && bounds.left>=0 && bounds.right<=rail};
        });
        return {width:innerWidth,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),quantities};
      })()`);
      const selected=await js("document.querySelector('#tier-switch [aria-pressed=true]').dataset.tier");
      // The brief tier normalizes punctuation. Compare the complete sentence before it.
      const sentence=s=>s.replace(/[。？]$/u,'');
      check(tier+' 本地摘要逐轮保留提问和答复开头的负号、版本和小数单位',
        narrow.width===280 && narrow.overflow===0 && narrow.quantities.every(q=>q.fits && q.lines===1) &&
        ['-17%','2.5 秒'].every(token=>narrow.quantities.filter(q=>q.text===token).length===2) &&
        selected===tier && rows.length===samples.length && rows.every(({ask,answer},i)=>
          sentence(ask)===sentence(samples[i][1]) && sentence(answer)===sentence(samples[i][2])),{rows,narrow});
    });
    const drawerEvidence=async()=>{
      await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')");
      await frames();
      return js(`(()=>{
        const mark=document.querySelector('#drawer-body mark');
        const r=mark.getBoundingClientRect(), b=document.querySelector('#drawer-body').getBoundingClientRect();
        return {mark:mark.innerText,visible:r.bottom>b.top && r.top<b.bottom && r.width>0 && r.height>0,
          position:document.querySelector('#drawer-pos').innerText.split(' · ').slice(1).join(' · ')};
      })()`);
    };
    await numericCase('点击的关键词传到主聊天',async()=>{
      const target='#turn-1 .ai .keyword';
      const selected=await js("document.querySelector('#turn-1 .ai .keyword').innerText");
      const pos=jumps.length;
      await click(target);
      await click('[data-choice=jump]');
      await until(()=>jumps.length===pos+1,'未收到关键词跳转');
      await wait("document.querySelector('#toast').innerText.includes('主窗口')");
      const initial=await js("!document.querySelector('#drawer').open");
      await click(target);
      await click('[data-choice=read]');
      const drawer=await drawerEvidence();
      await click('#drawer-host');
      await until(()=>jumps.length===pos+2,'未收到抽屉跳转');
      await wait("document.querySelector('#copy-notice').innerText.includes('主窗口')");
      await click('#drawer-close');
      await click('#turn-1 .ai .read-source');
      await drawerEvidence();
      await click('#drawer-host');
      await until(()=>jumps.length===pos+3,'未收到普通原文跳转');
      const [direct,fromDrawer,plain]=jumps.slice(pos);
      check('关键词菜单与原文抽屉传递同一关键词，普通原文不沿用旧关键词',
        initial && !!selected && drawer.mark.includes(selected) && direct.keyword===selected &&
        fromDrawer.keyword===selected && direct.exactQuote===drawer.mark && fromDrawer.exactQuote===drawer.mark &&
        !Object.hasOwn(plain,'keyword'),{selected,direct:direct.keyword,fromDrawer:fromDrawer.keyword,plain:plain.keyword??null});
    });
    for (const [i,[token,ask,answer]] of samples.entries()) {
      const turn=i+1, tag='第 '+String(turn).padStart(2,'0')+' 轮';
      const isTarget=d=>d.visible && d.position.startsWith('第 '+turn+'/'+samples.length+' 轮') && d.position.endsWith('AI 原文');
      await numericCase('原文预览 '+token,async()=>{
        await click('#turn-'+turn+' .ai .keyword');
        const preview=await js("document.querySelector('#choice-text').innerText");
        await click('[data-choice=read]');
        const drawer=await drawerEvidence();
        check(token+' 关键词预览和同轮抽屉高亮与原文一致',
          preview===tag+' · '+answer && isTarget(drawer) && drawer.mark===answer,{preview,drawer});
      });
      await numericCase('精确搜索 '+token,async()=>{
        await click('#rail [data-panel=search]');
        await click('[data-match=literal]');
        await click('#search-input');
        await send('Input.insertText',{text:token});
        await wait("document.querySelectorAll('.turn .search-hit mark').length===2");
        await click('#tray-close');
        const hits=await js("Array.from(document.querySelectorAll('.search-hit mark'),el=>[el.closest('.turn').id,el.innerText,el.closest('.mine')?'user':'assistant'])");
        await click('#turn-'+turn+' .ai .search-hit');
        const drawer=await drawerEvidence();
        check(token+' 精确匹配问答两侧并只高亮目标数字',
          hits.length===2 && new Set(hits.map(hit=>hit[2])).size===2 &&
          hits.every(([id,text])=>id==='turn-'+turn && text===token) &&
          isTarget(drawer) && drawer.mark===token,{hits,drawer});
      });
      await numericCase('相似搜索 '+token,async()=>{
        await click('#rail [data-panel=search]');
        await click('#search-input');
        await send('Input.insertText',{text:token});
        await click('[data-assist=search]');
        await wait("document.querySelector('.matches .match')");
        const hits=await js(`Array.from(document.querySelectorAll('.matches .match'),el=>({
          title:el.querySelector('.marker').innerText,quote:el.querySelector('.quote-match').innerText
        }))`);
        const local=await js("document.querySelector('.matches .lead').innerText.includes('本地相似结果')");
        const ai=hits.findIndex(hit=>hit.title.includes(tag+' · AI 答复'));
        if (ai<0) throw Error('未命中目标轮次的 AI 原文，搜索词 '+token);
        await click('.matches .match:nth-of-type('+(ai+1)+') .quote-match');
        const drawer=await drawerEvidence();
        check(token+' 本地相似结果与原始问答逐字一致，点击答复定位同轮原句',
          local && hits[ai].quote===answer &&
          hits.some(hit=>hit.title.includes(tag+' · 我') && hit.quote===ask) &&
          isTarget(drawer) && drawer.mark===answer,{hits,drawer});
      });
    }
    // Eight short rounds fit one request. Eight 13k answers use two for each task.
    const batchActions=[];
    chrome.on(sid+':Network.requestWillBeSent',({request:r})=>{
      if (r.url.endsWith('/api/assist')) batchActions.push(JSON.parse(r.postData).action);
    });
    report.batchFixture='scripts/check-interactions.cjs';
    for (const [length,summary,searchCount] of [[0,1,1],[13000,2,2]]) {
      batchActions.length=0;
      const rows=Array.from({length:8},(_,i)=>{
        const ask='第 '+(i+1)+' 章的阅读练习写好了吗？';
        const sentence='本章练习要求读者在纸上列出不同角色的出场顺序，并用自己的话简述本章情节。';
        const answer='已写好第 '+(i+1)+' 章的练习。'+sentence.repeat(Math.floor(length/sentence.length));
        return [{...testRows[0],step_index:2*i,content:'<USER_REQUEST>\n'+ask+'\n</USER_REQUEST>'},
                {...testRows[1],step_index:2*i+1,content:answer}];
      }).flat();
      fs.writeFileSync(path.join(logs,'transcript_full.jsonl'),rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
      const kind=length?'八轮长答':'八轮短答';
      await scenario(kind+'用量提示',async()=>{
        const readHint=selector=>js(`(()=>{
          const el=document.querySelector(${JSON.stringify(selector)});
          const bounds=el.getBoundingClientRect(), area=el.closest('.tray,.heading');
          const range=document.createRange();
          range.selectNodeContents(el);
          const text=range.getBoundingClientRect(), box=area.getBoundingClientRect();
          const rail=document.querySelector('#rail').getBoundingClientRect().left;
          return {text:el.innerText,width:innerWidth,lines:range.getClientRects().length,
            visible:el.contains(document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2)),
            fits:bounds.width>0 && text.width>0 && text.left>=Math.max(0,box.left)-1 &&
              text.right<=Math.min(rail,box.right)+1 && text.top>=Math.max(0,box.top)-1 &&
              text.bottom<=Math.min(innerHeight,box.bottom)+1 && area.scrollWidth<=area.clientWidth &&
              document.documentElement.scrollWidth<=innerWidth};
        })()`);
        const visible=hint=>hint.width===280 && hint.fits && hint.visible;
        const planned='全量预计 '+summary+' 批';
        const header=await readHint('#batch-estimate');
        const controls=await js(`['run-ai','rail-ai'].map(id=>document.getElementById(id).title)`);
        check(kind+' 280px 复盘批次可见且与两个入口一致',
          visible(header) && header.text===planned && header.lines===1 &&
          controls.every(title=>title.includes(planned) && title.includes('账号额度')),{header,controls});
        await click('#rail [data-panel=model]');
        await wait("!document.querySelector('#reload-models').disabled");
        const model=await readHint('#model-usage');
        check(kind+' 模型面板明确复盘批次和每批额度',
          visible(model) && model.text.includes(planned) && /每批.*账号额度/.test(model.text),model);
        await click('#rail [data-panel=search]');
        await click('#search-input');
        await send('Input.insertText',{text:'练习'});
        await wait("document.querySelectorAll('.turn .search-hit mark').length===16");
        await frames();
        const lookup=await readHint('#smart-options .usage');
        const searchHint=await js(`(()=>{
          const input=document.querySelector('#search-input');
          const button=document.querySelector('[data-assist=search]');
          const usage=document.querySelector('#search-usage');
          return input.getAttribute('aria-describedby').split(' ').includes(usage.id) &&
            button.getAttribute('aria-describedby')===usage.id && button.title===usage.textContent &&
            !!(usage.compareDocumentPosition(button)&Node.DOCUMENT_POSITION_FOLLOWING);
        })()`);
        check(kind+' 提交前明确整段搜索范围，输入框与提交按钮均关联额度提示',
          searchHint && /搜索词.*整段会话.*问答.*进度/.test(lookup.text),lookup);
        const keyTest=await js(`(()=>{
          const field=document.querySelector('#search-input');
          return [{isComposing:true,keyCode:13},{isComposing:false,keyCode:229}].map(init=>{
            const event=new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...init});
            return {ignored:field.dispatchEvent(event),code:event.keyCode,composing:event.isComposing};
          });
        })()`);
        await frames();
        check(kind+' 输入法确认候选词时不提交搜索',
          keyTest.every(v=>v.ignored) && keyTest[0].composing && keyTest[1].code===229 &&
          !batchActions.includes('search') && !agyStats.requests,keyTest);
        const expected=searchCount>1?lookup.text.includes('全量预计 '+searchCount+' 批') && /每批.*账号额度/.test(lookup.text):
          !lookup.text.includes('批') && lookup.text.includes('账号额度');
        check(kind+' 语义搜索按自身批次提示额度，预览不发起推理',
          visible(lookup) && expected && batchActions.includes('models') &&
          batchActions.every(a=>['models','current','cached'].includes(a)) &&
          agyStats.requests===0,{lookup,actions:[...batchActions],modelCalls:agyStats.requests});
      },280,820,8);
    }
    report.modelCalls=agyStats.requests;
    check('零模型调用、零外部请求、零复制请求、仅访问合成会话',
      !report.modelCalls && !external && !copyRequests && !wrongConversation,{modelCalls:report.modelCalls,external,copyRequests,wrongConversation});

    // Separate clipboard regression. Disable browser access before loading the page.
    // Count API probes without simulating any successful clipboard operation.
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.copyProbes=0;
      for(const [target,key] of [[navigator,'clipboard'],[document,'execCommand']]){
        Object.defineProperty(target,key,{get(){window.copyProbes++;return undefined;}});
      }
    `});
    const copies=[];
    chrome.on(sid+':Network.requestWillBeSent',({request:r})=>{
      if (r.url.endsWith('/api/copy')) copies.push(JSON.parse(r.postData));
    });
    const writeRows=edited=>fs.writeFileSync(path.join(logs,'transcript_full.jsonl'),
      numericRows.map((row,i)=>JSON.stringify(i===1 && edited ? {...row,content:row.content+'口径改为月度。'} : row)).join('\n')+'\n');
    async function copyCase(name,task) {
      writeRows(false);
      await numericCase(name,async()=>{
        copies.length=0;
        await click('#turn-1 .ai .read-source');
        const {mark}=await drawerEvidence();
        if (!samples[0][2].includes(mark)) throw Error('抽屉未显示第一轮原文');
        await task(mark);
      });
    }
    const copyView=()=>js(`(()=>{
      const q=s=>document.querySelector(s), box=q('#manual-copy');
      return {open:q('#drawer').open,probes:window.copyProbes,notice:q('#copy-notice').innerText,
        locked:['#btn-copy','#btn-copy-raw','#drawer-host'].every(s=>q(s).disabled),
        mark:!!q('#drawer-body mark'),hidden:box.hidden,empty:!box.value,
        selected:box.value.slice(box.selectionStart,box.selectionEnd)};
    })()`);
    const staleView=s=>s.open && s.locked && !s.mark && s.hidden && s.empty && s.notice.includes('原文已变更');
    for(const [mode,selector] of [['raw','#btn-copy-raw'],['ref','#btn-copy']]){
      await copyCase(mode+' 原文核对',async mark=>{
        await click(selector);
        await wait("!document.querySelector('#manual-copy').hidden");
        const s=await copyView(), expected=mode==='raw'?mark:'[Ref #'+id.slice(0,8)+'#T1] '+mark;
        check(mode+' 核验后携同一坐标请求本机写入，系统禁用时精确选中待复制文本',
          copies.length===2 && copies[0].verifyOnly===true && !copies[1].verifyOnly &&
          copies.every(c=>c.mode===mode && c.turn===1 && c.text===expected && c.anchor?.exactQuote===mark &&
            c.anchor.speaker==='assistant' && c.anchor.expectedBlockHash && c.anchor.charOffset===0) &&
          JSON.stringify(copies[0].anchor)===JSON.stringify(copies[1].anchor) &&
          s.open && !s.locked && s.probes>0 && s.selected===expected,{...s,requests:copies.length});
      });
      await copyCase(mode+' 旧引用拦截',async()=>{
        writeRows(true);
        await click(selector);
        await wait("document.querySelector('#btn-copy').disabled");
        const s=await copyView();
        check(mode+' 原句仍在但同段内容已改，禁止所有复制路径并撤销旧高亮',
          copies.length===1 && copies[0].verifyOnly===true && !s.probes && staleView(s),s);
      });
    }
    await copyCase('抽屉关闭时核验晚到',async()=>{
      hold={match:data=>data.verifyOnly===true};
      await click('#btn-copy');
      await until(()=>hold.event,'未捕获只读核验');
      await click('#drawer-close');
      await release();
      const s=await copyView();
      check('关闭抽屉后晚到的核验不再触发浏览器或本机写入',
        !s.open && !s.probes && s.hidden && s.empty && copies.length===1 && copies[0].verifyOnly===true,s);
    });
    await copyCase('本机写入前重验',async()=>{
      hold={match:data=>data.verifyOnly===true};
      await click('#btn-copy');
      await until(()=>hold.event,'未捕获只读核验');
      writeRows(true);
      await release();
      await wait("document.querySelector('#btn-copy').disabled");
      const s=await copyView();
      check('核验后原文再次变化，本机写入拒绝并阻止旧文本手动回退',
        copies.length===2 && !copies[1].verifyOnly && staleView(s),s);
    });
    report.modelCalls=agyStats.requests;
    check('隔离复制测试无模型调用、无外部请求、仅使用合成会话且系统剪贴板禁用',
      !report.modelCalls && !external && !wrongConversation && copyRequests===9 && process.env.RECAP_DISABLE_OS_CLIPBOARD==='1',
      {modelCalls:report.modelCalls,external,copyRequests,wrongConversation});

    async function holdVerification() {
      hold={match:data=>data.verifyOnly===true && data.turn===1 && data.mode==='raw'};
      await click('#btn-copy-raw');
      await until(()=>hold.event,'未捕获原句只读核验');
      const {body,base64Encoded}=await send('Fetch.getResponseBody',{requestId:hold.event.requestId});
      const result=JSON.parse(base64Encoded?Buffer.from(body,'base64').toString('utf8'):body);
      if(!result.ok || !result.verified || result.conversationId!==id || result.turnIndex!==1 || result.mode!=='raw'){
        throw Error('未捕获旧会话第一轮真实核验成功响应');
      }
    }
    const verificationOnly=s=>copies.length===1 && copies[0].verifyOnly===true &&
      copies[0].conversationId===id && copies[0].turn===1 && !s.probes && s.hidden && s.empty;
    await copyCase('切换轮次时核验晚到',async()=>{
      await holdVerification();
      await click('#drawer-next');
      await wait("document.querySelector('#drawer-pos').innerText.includes('第 2/3 轮')");
      const response=await release();
      const s=await copyView(), drawer=await drawerEvidence();
      check('晚到的第一轮复制核验不覆盖第二轮原句，也不写入剪贴板',
        verificationOnly(s) && s.open && !s.locked && s.mark && drawer.visible &&
        drawer.mark===samples[1][2] && copyRequests===10,{...s,drawer,response,copyRequests});
    });

    // Keep the pinned single-conversation tests above intact. Use an isolated
    // two-conversation server only here to exercise the real preload switch.
    await send('Fetch.disable');
    await server.close();
    const otherId=randomUUID();
    const otherLogs=path.join(dir,'brain',otherId,'.system_generated/logs');
    fs.mkdirSync(otherLogs,{recursive:true});
    fs.writeFileSync(path.join(otherLogs,'transcript_full.jsonl'),testRows.map(r=>JSON.stringify(r)).join('\n')+'\n');
    process.env.RECAP_APP_DATA_DIR=path.join(dir,'isolated-default');
    fs.mkdirSync(path.join(process.env.RECAP_APP_DATA_DIR,'brain'),{recursive:true});
    server=await startStandaloneServer({appDataDir:dir,allowFixtureModel:false});
    await intercept();
    async function switchSession(){
      expectedId=otherId;
      await js(`window.postMessage({type:'recap-set-conversation',conversationId:${JSON.stringify(otherId)}},location.origin)`);
      await wait(`window.sidecar.conversationId===${JSON.stringify(otherId)} &&
        document.querySelectorAll('.turn').length===5 && document.querySelector('#turn-2').innerText.includes('索引')`);
      await frames();
    }
    const wiped=s=>!s.open && !s.mark && !s.probes && s.empty && s.hidden && s.locked && !s.notice;
    async function newSessionIntact(){
      const state=await snapshot();
      return allTurns(state) && await js(`!document.querySelector('#drawer-body').textContent &&
        !document.querySelector('#drawer-excerpt').textContent &&
        ['drawer-pos','drawer-title','drawer-status','copy-notice'].every(k=>!document.getElementById(k).textContent) &&
        document.querySelector('#btn-copy').disabled && document.querySelector('#btn-copy-raw').disabled &&
        !document.querySelector('#content').innerText.includes('-17%')`);
    }
    async function reopenNewSession(){
      await click('#turn-1 .ai .read-source');
      const drawer=await drawerEvidence();
      return drawer.visible && drawer.position.startsWith('第 1/5 轮') && requests[0][1].includes(drawer.mark) &&
        await js(`document.querySelector('#drawer-pos').textContent.includes(${JSON.stringify(otherId.slice(0,8))}) &&
          ['btn-copy','btn-copy-raw','drawer-host'].every(k=>!document.getElementById(k).disabled) &&
          !window.copyProbes`);
    }
    writeRows(false);
    await numericCase('换会话丢弃上次搜索',async()=>{
      await context(samples[0][0]);
      await switchSession();
      const s=await snapshot();
      check('切换会话后不显示旧查询、旧来源和旧搜索入口',
        allTurns(s) && !await hasBack() && !await js("document.querySelector('#content').innerText.includes('-17%')"),s);
    });
    await copyCase('切换会话时原文晚到',async()=>{
      hold={match:data=>Number(data.turn)===2 && data.speaker==='assistant'};
      await click('#drawer-next');
      await until(()=>hold.event,'未捕获切换前的原文请求');
      await switchSession();
      const response=await release({aborted:true});
      const s=await copyView(), intact=await newSessionIntact(), reopened=await reopenNewSession();
      check('切换会话取消旧原文，保留新会话五轮内容且抽屉不重开',
        wiped(s) && intact && reopened && !copies.length && copyRequests===10,{...s,intact,reopened,response,copyRequests});
    });
    await copyCase('切换会话时核验晚到',async()=>{
      await holdVerification();
      await switchSession();
      const response=await release();
      const s=await copyView(), intact=await newSessionIntact(), reopened=await reopenNewSession();
      report.modelCalls=agyStats.requests;
      check('切换后旧会话复制核验成功返回也不再写入，不串会话',
        wiped(s) && intact && reopened && verificationOnly(s) && copyRequests===11 &&
        !report.modelCalls && !external && !wrongConversation && process.env.RECAP_DISABLE_OS_CLIPBOARD==='1',
        {...s,intact,reopened,response,copyRequests,modelCalls:report.modelCalls,external,wrongConversation});
    });
  } finally {
    if (ws) ws.close();
    if (proc && proc.exitCode===null && proc.signalCode===null) await new Promise(resolve=>{
      const timer=setTimeout(()=>proc.kill('SIGKILL'),2500);
      proc.once('exit',()=>{ clearTimeout(timer); resolve(); });
      proc.kill('SIGTERM');
    });
    if (server) await server.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:90});
  }
}
run().catch(e=>report.errors.push(e.message)).finally(()=>{
  const expected=71;
  report.passed=!report.errors.length && report.checks.length===expected &&
    new Set(report.checks.map(c=>c.name)).size===expected && report.checks.every(c=>c.ok);
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
  if (!report.passed) {
    console.error('回归测试失败，共 '+report.checks.length+' 项，预期 '+expected+' 项，失败 '+report.checks.filter(c=>!c.ok).length+' 项',report.errors);
    process.exitCode=1;
  }
});
