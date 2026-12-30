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
    const observeRequest=({request:r})=>{
      if (!r.url.startsWith(server.baseUrl+'/')) external++;
      if (r.url.endsWith('/api/copy')) copyRequests++;
      const data=JSON.parse(r.postData||'{}');
      if (r.url.endsWith('/api/assist') && ['local','search'].includes(data.action)) searches.push(data.action);
      if (r.url.endsWith('/api/assist') && data.action==='jump') jumps.push(data.anchor);
      if (r.url.endsWith('/api/original') && data.search) searches.push('original');
      if (r.url.includes('/api/') && data.conversationId!==expectedId) {
        wrongConversation++;
        console.error('请求与当前测试会话不符',new URL(r.url).pathname,data.action||'',expectedId===id?'首个':'第二个');
      }
    };
    chrome.on(sid+':Network.requestWillBeSent',observeRequest);
    chrome.on(sid+':Page.frameNavigated',({frame})=>{
      // The previous document may still be active while the test resizes.
      if (!frame.parentId && frame.url.startsWith(server.baseUrl+'/?')) expectedId=id;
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
    async function bringIntoView(selector) {
      await wait('document.querySelector('+JSON.stringify(selector)+')?.checkVisibility()');
      await js('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"center",behavior:"instant"})');
      await frames();
    }
    async function activate(selector) {
      await bringIntoView(selector);
      await click(selector);
      await frames();
    }
    async function scenario(name, task, width=760, height=760, turns=5) {
      try {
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
      await press('Tab');
      const skip=await at('#skip-tools:focus-visible');
      await press('Enter');
      check('首个 Tab 与回车跳过长正文，窄窗键盘直达复盘工具',
        skip && await at('#rail [data-view=chat]:focus-visible') && await js('scrollY===0'),
        await js('({skip:'+skip+',active:document.activeElement.outerHTML.slice(0,110),top:scrollY})'));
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
      const read=()=>js(`({text:document.querySelector('.matches').innerText,top:window.scrollY,
        notice:document.querySelector('#ai-notice').innerText,input:document.querySelector('#search-input').value})`);
      const before=await read(), submitted=searches.length;
      await click('.matches .match:last-of-type [data-jump-turn]');
      await delay(850);
      const card=await snapshot();
      const layout=await js("({overflow:document.documentElement.scrollWidth-innerWidth,bar:document.querySelector('.search-back').getBoundingClientRect().bottom,turn:document.querySelector('#turn-2').getBoundingClientRect().top})");
      await click(back);
      await frames();
      const after=await read(), restored=await snapshot();
      check('窄窗看这轮可原位返回完整排序和来源，不重复提交或遮挡标题',
        before.top>0 && before.input==='索引' && before.text.includes('本地相似结果') && before.text.includes('第 02 轮') &&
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
    async function readingKey(key,shift=false) {
      const code={Enter:13,Tab:9,Escape:27,F3:114}[key];
      for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{
        type,key,code:key,windowsVirtualKeyCode:code,nativeVirtualKeyCode:code,modifiers:shift?8:0,
        ...(type==='keyDown' && key==='Enter'?{text:'\r'}:{})
      });
      await frames();
    }
    async function typeOver(selector,text) {
      await js('document.querySelector('+JSON.stringify(selector)+').select()');
      await send('Input.insertText',{text});
    }
    async function exact(query) {
      await click('#rail [data-panel=search]');
      await click('[data-match=literal]');
      await send('Input.insertText',{text:query});
      await wait("document.querySelector('.search-hit mark')");
      await click('#tray-close');
    }
    const occurrenceAt=n=>wait("document.querySelector('[data-hit=\"1-user\"] [role=status]')?.textContent==='第 "+n+" 处'");
    const currentHit=()=>js("document.querySelector('.hit-group[aria-current=true]')?.dataset.hit");
    async function pauseSecondHit() {
      await exact('以前');
      hold={match:data=>data.search==='以前' && data.speaker==='user' && Number(data.occurrence)===2};
      await click('[data-occurrence="1"]');
      await until(()=>hold.event,'未收到第二处原文的定位响应');
      const {body,base64Encoded}=await send('Fetch.getResponseBody',{requestId:hold.event.requestId});
      const result=JSON.parse(base64Encoded?Buffer.from(body,'base64').toString('utf8'):body);
      const hit=result.hits?.[0];
      if (!result.ok || result.conversationId!==id || hit?.turnIndex!==1 || hit.speaker!=='user' ||
          hit.occurrence!==2 || hit.charOffset!==requests[0][0].lastIndexOf('以前') || !hit.expectedBlockHash) {
        throw Error('未捕获第一轮提问第二处真实匹配');
      }
      return hit;
    }
    await scenario('逐处定位',async()=>{
      const hit=await pauseSecondHit();
      await release();
      await occurrenceAt(2);
      hold={match:data=>data.quote==='以前'};
      await click('.mine .search-hit');
      await until(()=>hold.event,'未捕获抽屉原文请求');
      const req=JSON.parse(hold.event.request.postData);
      await release();
      await wait("document.querySelector('#drawer[open] .drawer-source pre mark')");
      const mark=await js(`(()=>{
        const hits=document.querySelectorAll('#drawer-body mark'), m=hits[0];
        const box=m.getBoundingClientRect(), source=m.closest('.drawer-source').getBoundingClientRect();
        return {count:hits.length,word:m.textContent,text:m.parentElement.textContent,
          offset:m.previousSibling.textContent.length,visible:m.checkVisibility() && box.top<source.bottom && box.bottom>source.top};
      })()`);
      check('第二处原文从搜索到抽屉保留同一块、字符偏移和唯一高亮',
        mark.visible && mark.count===1 && mark.text===requests[0][0] && mark.word==='以前' &&
        mark.offset===mark.text.lastIndexOf(mark.word) && mark.offset>mark.text.indexOf(mark.word) &&
        Number(req.offset)===mark.offset && req.blockHash===hit.expectedBlockHash && req.blockId===hit.blockId &&
        Number(req.turn)===1 && req.speaker==='user',{mark,offset:req.offset});
      await click('#drawer-close');
      const order=[];
      for (const [key,n] of [['-1',1],['F3',2],['Shift F3',1],['-1',2],['1',1]]) {
        if(key.includes('F3')) await readingKey('F3',key.startsWith('Shift'));
        else await click('[data-occurrence="'+key+'"]');
        await occurrenceAt(n);
        order.push(await currentHit());
      }
      check('上下处按钮可首尾循环，F3 与 Shift F3 在同侧按正确方向定位',order.every(k=>k==='1-user'),order);
    });
    await scenario('精确搜索返回阅读',async()=>{
      await latest();
      await wait("document.activeElement.id==='turn-5' && document.querySelector('#turn-counter').textContent==='5/5'");
      const before=await snapshot();
      await click('#rail [data-panel=search]');
      await click('[data-match=literal]');
      await send('Input.insertText',{text:'4.6.1'});
      await wait("document.querySelector('#turn-1 .mine .search-hit mark')");
      await readingKey('Escape');
      const closed=await snapshot();
      const back='[data-action=back-to-reading]';
      check('收起精确搜索仍保留框内原词，并显示进入搜索前的轮号',
        before.lastVisible && closed.input==='4.6.1' && closed.turns.join()==='1' &&
        await js("document.querySelector('#tool-panel').hidden && document.querySelector('"+back+"')?.innerText==='回第 5 轮'"),
        {before,closed});
      await readingKey('F3');
      hold={match:data=>data.quote==='4.6.1'};
      await readingKey('Enter');
      await until(()=>hold.event,'未捕获第一处原句');
      const submitted=searches.length;
      await readingKey('Escape');
      const response=await release({aborted:true});
      const after=await snapshot();
      check('从命中项按 Esc 回到原轮并取消迟到的原文，不重跑搜索',
        allTurns(after) && after.counter==='5/5' && Math.abs(after.lastTop-before.lastTop)<=1 &&
        await js("document.activeElement.id==='turn-5' && !document.querySelector('#drawer[open],.query-line')") &&
        searches.length===submitted,{before,after,response});
    },390,540);
    await scenario('搜索前选择的轮次',async()=>{
      // At the bottom both the selected card and the final turn fit.
      await click('#rail [data-panel=turns]');
      await typeOver('#turn-find','T4');
      await readingKey('Enter');
      // Sample the settled page edge. The return check below allows one pixel of drift.
      await wait("document.activeElement.id==='turn-4' && document.querySelector('#turn-counter').textContent==='4/5' && scrollY+innerHeight>=document.documentElement.scrollHeight");
      const before=await snapshot();
      await click('#rail [data-panel=search]');
      await click('[data-match=literal]');
      await click('#match-case');
      await click('#search-input');
      await send('Input.insertText',{text:'4.6.1'});
      await wait("document.querySelector('#turn-1 .mine .search-hit mark')");
      await readingKey('Enter');
      const back='[data-action=back-to-reading]';
      const label=await js("document.querySelector('"+back+"')?.innerText");
      await activate(back);
      const after=await snapshot();
      check('页底同时可见两轮，先选择精确和大小写也返回指定的前一轮',
        before.lastVisible && label==='回第 4 轮' && allTurns(after) && after.counter==='4/5' &&
        Math.abs(after.lastTop-before.lastTop)<=1 && await js("document.activeElement.id==='turn-4'"),
        {before,label,after});
    },780,1000);
    const searchOptions=()=>js(`({
      speaker:document.querySelector('#search-speaker').value,
      sensitive:document.querySelector('#match-case').getAttribute('aria-pressed')==='true'
    })`);
    async function selectSpeaker(side) {
      await js("document.querySelector('#search-speaker').focus()");
      const label=side==='user'?'我':'A';
      await send('Input.dispatchKeyEvent',{type:'char',key:label,text:label,unmodifiedText:label});
    }
    async function exactBySpeaker(side) {
      await click('#rail [data-panel=search]');
      await click('[data-match=literal]');
      await click('#match-case');
      await selectSpeaker(side);
      await wait("document.querySelector('#search-speaker').value==='"+side+"'");
      await typeOver('#search-input','索引');
    }
    await scenario('搜索期间切换阅读目标',async()=>{
      hold={match:data=>data.search==='索引' && data.speaker==='assistant' && data.matchCase==='1'};
      await exactBySpeaker('assistant');
      await until(()=>hold.event,'未收到限定 AI 回复的精确查找');
      await latest();
      const response=await release({aborted:true});
      await wait(`document.activeElement.id==='turn-5' && document.querySelector('#turn-counter').textContent==='5/5' &&
        document.querySelector('#turn-5').getBoundingClientRect().top<innerHeight`);
      const card=await snapshot();
      await click('#rail [data-panel=search]');
      const kept=await searchOptions();
      await typeOver('#search-input','索引');
      await wait("document.querySelector('#turn-2 .ai .search-hit mark')");
      const sides=await js("Array.from(document.querySelectorAll('.hit-group'),g=>g.dataset.side)");
      check('跳到末轮取消旧词的原文请求，下一次仍按原发言方和大小写查找',
        allTurns(card) && card.lastVisible && kept.speaker==='assistant' && kept.sensitive &&
        sides.join()==='assistant',{card,response,kept,sides});
      await click('#tool-panel [data-action=reset-filters]');
      await frames();
      const reset=await snapshot();
      await click('#rail [data-panel=search]');
      const cleared=await searchOptions();
      await typeOver('#search-input','pdf');
      await wait("document.querySelector('#turn-4 .ai .search-hit mark')?.textContent==='PDF'");
      check('清除搜索与筛选同时复位发言方和大小写，下一次可匹配大写原话',
        allTurns(reset) && cleared.speaker==='all' && !cleared.sensitive,{reset,cleared});
    });
    await scenario('搜索视图往返',async()=>{
      await exactBySpeaker('user');
      await wait("document.querySelector('#turn-2 .mine .search-hit mark') && document.querySelector('[data-action=back-to-reading]')");
      await readingKey('F3');
      const before=await currentHit(), count=searches.length;
      await click('#rail [data-view=decisions]');
      await click('#rail [data-view=chat]');
      await wait("document.querySelector('#turn-2 .ai .search-hit mark')");
      const fresh=await js("!document.querySelector('.hit-group[aria-current],[data-action=back-to-reading]')");
      await readingKey('F3');
      const after=await currentHit();
      await click('#rail [data-panel=search]');
      const options=await searchOptions(), view=await snapshot();
      check('跨视图沿用搜索词和大小写，恢复全部发言，F3 从首处开始且不复活旧阅读位置',
        before==='2-user' && fresh && after==='2-user' && options.speaker==='all' && options.sensitive &&
        view.input==='索引' && searches.slice(count).join()==='original',{before,fresh,after,options,view});
    });
    await scenario('按发言方和大小写查找',async()=>{
      await exact('4.6.1');
      const sequence=[];
      for(const shift of [false,false,true]) {
        await readingKey('F3',shift);
        sequence.push(await currentHit());
      }
      await click('#rail [data-panel=search]');
      const speakers=[];
      for (const side of ['user','assistant']) {
        // Use the native select's label type-ahead, allowing Blink to forget
        // the preceding prefix before typing the next option.
        if(side==='assistant') await delay(1100);
        await selectSpeaker(side);
        await wait("document.querySelector('#search-speaker').value==='"+side+"' && document.querySelector('.hit-group[data-side="+side+"] mark')");
        speakers.push(await js("Array.from(document.querySelectorAll('.hit-group'),g=>g.dataset.side)"));
      }
      check('F3 先提问再答复，反向回到提问，限定发言只显示所选一侧',
        sequence.join()==='1-user,1-assistant,1-user' && speakers[0].join()==='user' && speakers[1].join()==='assistant',
        {sequence,speakers});
      await typeOver('#search-input','pdf');
      await wait("document.querySelector('#turn-4 .ai .search-hit mark')?.textContent==='PDF'");
      await click('#match-case');
      await wait("document.querySelector('.query-line')?.textContent.includes('Aa · 0 轮')");
      const none=await snapshot();
      await typeOver('#search-input','PDF');
      await wait("document.querySelector('#turn-4 .ai .search-hit mark')?.textContent==='PDF'");
      const found=await snapshot();
      check('小写 pdf 默认命中原文 PDF，区分大小写后仅大写匹配 AI 第四轮',
        none.input==='pdf' && !none.turns.length && found.input==='PDF' && found.turns.join()==='4' &&
        await js(`document.querySelector('#match-case').getAttribute('aria-pressed')==='true' &&
          document.querySelector('#search-speaker').value==='assistant'`),{none,found});
    });
    await scenario('换词时逐处请求晚到',async()=>{
      await pauseSecondHit();
      await click('#rail [data-panel=search]');
      await typeOver('#search-input','索引');
      await wait("document.querySelector('#turn-2 .ai .search-hit mark')");
      const response=await release({aborted:true});
      const s=await snapshot();
      check('换词取消上一处定位，保留新词命中和输入焦点',
        s.input==='索引' && s.turns.join()==='2' && s.highlighted &&
        await js(`document.activeElement.id==='search-input' && !document.querySelector('.hit-group[aria-current]') &&
          !document.querySelector('#drawer').open`),{response,s});
    });
    await scenario('按轮号和提问标题定位',async()=>{
      const selected=[];
      for(const [query,turn] of [['#4',4],['索引',2],['3',3],['T4',4],[' t02 ',2],['第 03 轮',3],['### 第 04 轮 ★',4],['4.6.1',1]]) {
        await click('#rail [data-panel=turns]');
        await typeOver('#turn-find',query);
        const choices=await js("Array.from(document.querySelectorAll('.turn-pill:not([hidden])'),el=>Number(el.dataset.jumpTurn))");
        await readingKey('Enter');
        await wait("document.querySelector('#tool-panel').hidden && document.querySelector('#turn-"+turn+".jump-flash')");
        await wait("document.querySelector('#turn-counter').textContent==='"+turn+"/5'");
        selected.push({query,turn,choices,focus:await js('document.activeElement.id')});
      }
      check('轮号和提问标题各筛出唯一一轮，回车跳到对应卡片',
        selected.every(({turn,choices,focus})=>choices.length===1 && choices[0]===turn && focus==='turn-'+turn),selected);
    },378,540);
    await scenario('轮次查找保留选择',async()=>{
      await click('#rail [data-panel=turns]');
      const inspect=()=>js(`({
        open:!document.querySelector('#tool-panel').hidden,
        field:document.activeElement.id==='turn-find',
        turns:Array.from(document.querySelectorAll('.turn-pill:not([hidden])'),el=>Number(el.dataset.jumpTurn)),
        hint:document.querySelector('#turn-empty').hidden?'':document.querySelector('#turn-empty').textContent
      })`);
      await typeOver('#turn-find','T2');
      const ime=await js(`[{isComposing:true},{keyCode:229}].every(init=>
        document.querySelector('#turn-find').dispatchEvent(new KeyboardEvent('keydown',
          {key:'Enter',bubbles:true,cancelable:true,...init})))`);
      const composing=await inspect();
      const attempts=[];
      for (const query of ['  ','T0','第 999 轮','版']) {
        await typeOver('#turn-find',query);
        await readingKey('Enter');
        attempts.push(await inspect());
      }
      const [blank,zero,missing,many]=attempts;
      await readingKey('Tab');
      await readingKey('Tab');
      const chosen=await js('Number(document.activeElement.dataset.jumpTurn)');
      await readingKey('Enter');
      const focus=await js('document.activeElement.id');
      check('输入法确认、空白、越界和多条匹配不误跳，可按 Tab 选择第二条',
        ime && composing.turns.join()==='2' && [composing,...attempts].every(a=>a.open && a.field) &&
        blank.turns.length===5 && !blank.hint && [zero,missing].every(a=>!a.turns.length && a.hint.includes('没有匹配')) &&
        many.turns.join()==='1,5' && many.hint.includes(many.turns.length+' 轮') &&
        chosen===many.turns[1] && focus==='turn-'+chosen && !(await inspect()).open,
        {ime,composing,attempts,chosen,focus});
    },378,540);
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
    await scenario('普通对话标记局部更新',async()=>{
      const evidence=[];
      try {
        const tracked=await js(`(()=>{
          const selector='#content .turn,#content [data-ref],#content [data-keyword],#content [data-pin],#content [data-bookmark],#turn-rail .turn-pill';
          window.trackedMarks=[...document.querySelectorAll(selector)].map(el=>[el,JSON.stringify(el.dataset)]);
          return trackedMarks.length;
        })()`);
        for (const [selector,bookmark,pin,focus] of [
          ['#turn-2 [data-pin]',0,2],['#turn-2 [data-bookmark]',2,2],['#turn-3 [data-bookmark]',3,2],
          ['#turn-2 [data-bookmark]',2,2],['#turn-2 [data-pin]',2,0],['#turn-2 [data-bookmark]',0,0],
          ['#turn-1 [data-bookmark]',1,0],['[data-action=read-latest]',5,0,'[data-action=undo-read]'],
          ['[data-action=undo-read]',1,0,'[data-action=read-latest]'],['[data-action=clear-bookmark]',0,0,'#rail [data-panel=turns]']
        ]) {
          await activate(selector);
          const current=await js(`(()=>{
            const indexes=(sel,field)=>Array.from(document.querySelectorAll(sel),e=>e.closest('[data-'+field+']').getAttribute('data-'+field)).join();
            return {
              kept:trackedMarks.every(([el,key])=>el.isConnected && JSON.stringify(el.dataset)===key),
              focus:document.activeElement.matches(${JSON.stringify(focus||selector)}),
              bookmark:indexes('.at-bookmark [data-bookmark][aria-pressed=true]','bookmark'),
              pin:indexes('[data-pin][aria-pressed=true]','pin'),
              marked:indexes('.rail-bookmark','jump-turn'),star:indexes('.rail-star','jump-turn'),
              next:indexes('.unread-line+.first-unread','index'),lines:document.querySelectorAll('.unread-line').length
            };
          })()`);
          const next=bookmark && bookmark<5 ? bookmark+1 : 0;
          const ok=current.kept && current.focus && current.bookmark===String(bookmark||'') && current.marked===current.bookmark &&
            current.pin===String(pin||'') && current.star===current.pin && current.next===String(next||'') && current.lines===Number(!!next);
          evidence.push({selector,ok,...current});
        }
        await activate('#turn-2 .ai .read-source');
        await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')");
        const original=await js("document.querySelector('#drawer-title').innerText.startsWith('第 2/5 轮') && document.querySelector('#drawer-body').innerText.includes('联合索引')");
        check('移动或撤销已读、切换收藏均保留卡片、原文和导航节点，焦点可连续操作',
          tracked>20 && evidence.every(item=>item.ok) && original,{tracked,original,failed:evidence.filter(item=>!item.ok)});
      } finally {
        await js("delete window.trackedMarks;localStorage.removeItem('recap:v1:"+id+":pins');localStorage.removeItem('recap:v1:"+id+":bookmark')");
      }
    },390,610);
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
    await scenario('滚动到关键词后立即打开菜单',async()=>{
      // Scroll events are queued. Open the menu before the browser delivers
      // the event for moving the target into view, then scroll once more.
      const opened=await js(`(()=>{
        const word=document.querySelector('#turn-2 .ai .keyword');
        const start=scrollY;
        window.menuScrollEvents=0;
        window.addEventListener('scroll',()=>{++window.menuScrollEvents},{passive:true});
        word.scrollIntoView({block:'center',behavior:'instant'});
        word.click();
        return {moved:scrollY!==start,top:scrollY,pending:!window.menuScrollEvents};
      })()`);
      await frames();
      const retained=await js(`(()=>{
        const menu=document.querySelector('#anchor-menu');
        return {delivered:window.menuScrollEvents>0,visible:!menu.hidden,
          focused:menu.contains(document.activeElement),top:scrollY};
      })()`);
      await js("window.scrollBy({top:-24,behavior:'instant'})");
      await frames();
      const closed=await js("document.querySelector('#anchor-menu').hidden && scrollY<"+opened.top);
      check('已排队的滚动事件保留刚打开的关键词菜单，再次滚动才收起',
        opened.moved && opened.pending && retained.delivered && retained.visible && retained.focused &&
        opened.top===retained.top && closed,{opened,retained,closed});
    },378,320);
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
    await scenario('精选导出与预览',async()=>{
      const downloadPath=path.join(dir,'selected-exports');
      fs.mkdirSync(downloadPath);
      await chrome.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath});
      const scope=async name=>{
        if(await js("document.querySelector('#tool-panel').hidden")) await click('#btn-export');
        await click('[data-export-scope='+name+']');
      };
      const disabled=()=>js(`document.querySelector('#export-copy').disabled &&
        document.querySelector('#export-download').disabled && document.querySelector('#export-preview').hidden &&
        !document.querySelector('#export-text').textContent && !document.querySelector('#export-rendered').textContent`);
      async function download(filename) {
        const file=path.join(downloadPath,filename);
        await js("document.querySelector('#export-download').scrollIntoView({block:'nearest',behavior:'instant'})");
        await frames();
        await click('#export-download');
        await until(()=>fs.existsSync(file),'未下载精选 Markdown '+filename);
        return fs.readFileSync(file);
      }
      await click('#btn-export');
      await scope('pinned');
      check('没有收藏时禁用复制下载并清空预览',await disabled() && !fs.readdirSync(downloadPath).length);
      await click('#tray-close');
      try {
        await click('#turn-2 [data-pin]');
        await js("document.querySelector('#turn-4 [data-pin]').scrollIntoView({block:'center',behavior:'instant'})");
        await frames();
        await click('#turn-4 [data-pin]');
        await js("window.scrollTo({top:0,behavior:'instant'})");
        await frames();
        await click('#btn-export');
        const previews=[];
        let handoffSource='';
        const labels={pinned:'仅收藏',custom:'自选轮次按原序去重',handoff:'交接简报含决定、待核对和未完成答复'};
        for (const name of Object.keys(labels)) {
          await scope(name);
          if (name==='custom') {
            const invalid=[];
            await typeOver('#export-range','1');
            await wait("!document.querySelector('#export-download').disabled");
            for (const text of ['3-2','2,,4','1,a','0','1,6','2-999999999']) {
              await typeOver('#export-range',text);
              const flagged=await js(`document.querySelector('#export-range').getAttribute('aria-invalid')==='true' &&
                !!document.querySelector('#export-hint').textContent`);
              invalid.push({text,blocked:await disabled() && flagged});
            }
            check('倒序、格式错误和越界轮号都撤销有效预览并禁用导出',invalid.every(item=>item.blocked),invalid);
            await typeOver('#export-range','4,2-3,2');
          }
          if(!await js("document.querySelector('#export-preview').open")) await click('#export-preview summary');
          await wait("document.querySelector('#export-rendered:not([hidden]) h3')?.checkVisibility()");
          const headings=await js(`Array.from(document.querySelectorAll('#export-rendered :is(h3,h4,h5)'),h=>h.textContent)`);
          await click('#export-toggle-source');
          await wait("document.querySelector('#export-text').checkVisibility() && document.querySelector('#export-rendered').hidden");
          const md=await js("document.querySelector('#export-text').innerText");
          const sourceHeadings=md.split('\n').filter(line=>line.startsWith('#')).map(h=>h.replace(/^#+ /,''));
          previews.push({name,headings,matched:headings.length>1 && JSON.stringify(headings)===JSON.stringify(sourceHeadings)});
          if (name==='handoff') handoffSource=md;
          await click('#export-toggle-source');
          await wait("document.querySelector('#export-rendered').checkVisibility() && document.querySelector('#export-text').hidden");
          const downloaded=await download('threadwarp-'+id.slice(0,8)+'-'+name+'.md');
          const order=Array.from(md.matchAll(/^### 第 (\d+) 轮/gm),m=>Number(m[1]));
          const correct=name==='custom' ? order.join()==='2,3,4' && md.includes('自选问答（3 轮）') :
            order.join()==='2,4' && md.includes('收藏问答（2 轮）') && !md.includes('### 第 03 轮');
          const handoff=name!=='handoff' || (md.startsWith('# ThreadWarp 交接简报') &&
            md.includes('尚未经用户确认') && md.includes('## 需要跟进（3）') &&
            md.includes('T2 · 当时待验证 · 上线验证过没有？ 当时答复：生产环境尚未验证。') &&
            md.includes('T1 · 待核对') && md.includes('T5 · 答复不完整'));
          const identical=downloaded.equals(Buffer.from(md));
          check(labels[name]+'，预览与下载逐字节一致',
            correct && handoff && identical && !md.includes(id) && md.includes('第 02 轮 ★') && md.includes('第 04 轮 ★'),
            {order,bytes:downloaded.length,identical});
        }
        check('阅读预览默认可见，切换 Markdown 源码前后三种导出标题与轮次一致',
          previews.length===3 && previews.every(view=>view.matched),previews);
        await scope('handoff');
        if(!await js("document.querySelector('#export-preview').open")) await click('#export-preview summary');
        await click('#export-private');
        const hiddenTitle=await js("document.querySelector('#export-rendered h3').innerText");
        await click('#export-toggle-source');
        const source=await js("document.querySelector('#export-text').innerText");
        const redacted=await download('threadwarp-handoff.md');
        const suffix=' (#'+id.slice(0,8)+')';
        check('隐藏会话编号同时更新阅读标题、Markdown 源码和文件名，正文保持不变',
          handoffSource.split('\n')[0].endsWith(suffix) && source===handoffSource.replace(suffix,'') &&
          !source.includes(id.slice(0,8)) && hiddenTitle==='ThreadWarp 交接简报' && redacted.equals(Buffer.from(source)),
          {hiddenTitle,bytes:redacted.length,filename:'threadwarp-handoff.md'});
      } finally {
        await js("localStorage.removeItem('recap:v1:"+id+":pins')");
      }
    },900,1300);
    await scenario('收藏迁移、跨窗和同轮改写',async()=>{
      const file=path.join(logs,'transcript_full.jsonl'), original=fs.readFileSync(file);
      const pins='recap:v1:'+id+':pins', bookmark='recap:v1:'+id+':bookmark';
      const pinned="Array.from(document.querySelectorAll('[data-pin][aria-pressed=true]'),el=>Number(el.dataset.pin))";
      let peer;
      try {
        // Seed the exact integer-array format written by older plugin versions.
        await js("localStorage.setItem('"+pins+"','[2,4]')");
        await send('Page.reload');
        await wait("document.querySelectorAll('.turn').length===5 && JSON.parse(localStorage.getItem('"+pins+"'))?.version===2");
        const migrated=await js("JSON.parse(localStorage.getItem('"+pins+"'))");
        const hashes=server.service.handleRecap({conversationId:id}).recap.turnSummaries.map(t=>t.contentHash);
        check('旧整数星标首次读取后绑定实际轮次内容指纹',
          migrated.items.map(p=>p.turn).join()==='2,4' && migrated.items.every(p=>p.hash && p.hash===hashes[p.turn-1]) &&
          (await js(pinned)).join()==='2,4',{turns:migrated.items.map(p=>p.turn),version:migrated.version});

        // Two real pages on the same origin. Only the first writes state.
        peer=await chrome.send('Target.createTarget',{url:'about:blank',newWindow:true});
        const {sessionId:other}=await chrome.send('Target.attachToTarget',{targetId:peer.targetId,flatten:true});
        chrome.on(other+':Runtime.exceptionThrown',e=>report.errors.push(e.exceptionDetails.text));
        chrome.on(other+':Network.requestWillBeSent',observeRequest);
        for(const domain of ['Page','Runtime','Network'])await chrome.send(domain+'.enable',{},other);
        await chrome.send('Page.navigate',{url:server.baseUrl+'/?conversationId='+id},other);
        await waitFor(chrome,other,pinned+".join()==='2,4'");
        await send('Page.bringToFront');
        await frames();
        await activate('#turn-3 [data-pin]');
        await activate('#turn-2 [data-bookmark]');
        const activeBookmark="document.querySelector('[data-bookmark][aria-pressed=true]')?.dataset.bookmark";
        await waitFor(chrome,other,pinned+".join()==='2,3,4' && "+activeBookmark+"==='2'");
        const synced=await evalJs(chrome,other,`({pins:${pinned},bookmark:${activeBookmark},
          delta:document.querySelector('[data-since-turn]')?.textContent,
          progress:document.querySelector('#resume-panel [role=progressbar]')?.getAttribute('aria-valuenow')})`);
        // The resume panel adds height above the third turn after marking T2.
        // Scroll to the actual button before repeating the pointer hit test.
        await activate('#turn-3 [data-pin]');
        await activate('#turn-2 [data-bookmark]');
        await waitFor(chrome,other,pinned+".join()==='2,4' && !("+activeBookmark+")");
        check('另一窗口自动同步收藏、已读和新增轮数，取消后同步撤销',
          synced.pins.join()==='2,3,4' && synced.bookmark==='2' && synced.delta==='AI 复盘新增 3 轮' &&
          synced.progress==='2' && await evalJs(chrome,other,
            "!document.querySelector('[data-since-turn]') && document.querySelector('#resume-panel').hidden"),synced);
        await chrome.send('Target.closeTarget',{targetId:peer.targetId});
        peer=null;
        await js("window.scrollTo({top:0,behavior:'instant'})");
        await frames();
        const edited=testRows.map((row,i)=>i===3?{...row,content:'查询已改用另一份测试数据，结果待复核。'}:row);
        fs.writeFileSync(file,edited.map(row=>JSON.stringify(row)).join('\n')+'\n');
        await reloadTranscript();
        const remaining=await js(pinned);
        const revised=server.service.handleRecap({conversationId:id}).recap.turnSummaries;
        await click('#btn-export');
        await click('[data-export-scope=pinned]');
        const exported=await js("document.querySelector('#export-text').textContent");
        check('同一轮答复改写后隐藏失配星标，保留未变轮次并只导出有效收藏',
          remaining.join()==='4' && revised[1].contentHash!==hashes[1] && revised[3].contentHash===hashes[3] &&
          exported.includes('第 04 轮 ★') && !exported.includes('第 02 轮'),{remaining});
      } finally {
        if (peer) await chrome.send('Target.closeTarget',{targetId:peer.targetId});
        fs.writeFileSync(file,original);
        await js("localStorage.removeItem('"+pins+"');localStorage.removeItem('"+bookmark+"')");
      }
    },900,1300);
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

    fs.writeFileSync(path.join(logs,'transcript_full.jsonl'),testRows.map(row=>JSON.stringify(row)).join('\n')+'\n');
    await scenario('等待复制权限时更改导出设置',async()=>{
      await js(`(()=>{
        window.pendingCopy=[];
        window.oldCopies=0;
        Object.defineProperty(navigator,'clipboard',{value:{
          writeText(text){return new Promise((_,reject)=>window.pendingCopy.push(()=>reject(Error('拒绝测试权限'))));}
        }});
        Object.defineProperty(document,'execCommand',{value:()=>{window.oldCopies++;return false;}});
        return true;
      })()`);
      const offset=copyRequests;
      await activate('#btn-export');
      await activate('#export-preview summary');
      const start=async()=>{
        await activate('#export-copy');
        await wait("window.pendingCopy.length===1");
      };
      const refuse=async()=>{
        await js('window.pendingCopy.shift()();true');
        await frames();
      };
      await start();
      await activate('#export-private');
      await activate('#export-private');
      await refuse();
      await start();
      await activate('#tray-close');
      await activate('#btn-export');
      await refuse();
      await start();
      await activate('[data-export-scope=decisions]');
      await refuse();
      const state=await js("({calls:window.oldCopies,status:document.querySelector('#export-status').textContent,pending:window.pendingCopy.length})");
      check('隐藏编号后还原、关闭后重开或切换范围都会取消旧导出复制的后续尝试和提示',
        state.calls===0 && !state.status && !state.pending && copyRequests===offset,state);
    });
    await scenario('旧草稿刷新失败与新的复制反馈',async()=>{
      const file=path.join(logs,'transcript_full.jsonl'), original=fs.readFileSync(file);
      const status=()=>js("document.querySelector('#export-status').textContent");
      try {
        // Keep the copy entirely in this page. No browser or system clipboard.
        await js(`Object.defineProperty(navigator,'clipboard',{value:{
          async writeText(text){window.lastExport=text},async readText(){return window.lastExport}
        }});
        Object.defineProperty(document,'execCommand',{value:()=>false});true`);
        await activate('#turn-2 [data-bookmark]');
        await activate('[data-action=resume-follow]');
        fs.writeFileSync(file,original.toString().replace('生产环境尚未验证。','生产环境已验证。'));
        await js("window.dispatchEvent(new Event('focus'))");
        await wait("document.querySelector('#export-refresh')?.checkVisibility()");
        // Only this case injects a 503. Wait for the app's actual /api/recap
        // response and deliver the failure after the second export action.
        await send('Fetch.enable',{patterns:[{urlPattern:server.baseUrl+'/api/recap',requestStage:'Response'}]});
        hold={match:data=>data.conversationId===id && Number(data.sinceTurn)===2};
        await activate('#export-refresh');
        await until(()=>hold.event,'未捕获面板内的本地刷新响应');
        const paused=hold.event;
        await activate('[data-export-scope=full]');
        await activate('#export-copy');
        const copied=await status();
        await send('Fetch.fulfillRequest',{requestId:paused.requestId,responseCode:503,
          body:Buffer.from('Unavailable').toString('base64')});
        hold=null;
        await wait("!document.querySelector('#btn-refresh').disabled");
        await frames();
        const after=await status();
        check('草稿刷新晚到的 503 不覆盖新范围的复制成功提示',
          paused.responseStatusCode===200 && paused.request.url===server.baseUrl+'/api/recap' &&
          copied.startsWith('已复制') && after===copied && !copyRequests && !agyStats.requests && !external &&
          await js("window.lastExport.startsWith('# ThreadWarp 对话复盘') && window.lastExport===document.querySelector('#export-text').textContent"),
          {copied,after,copyRequests});
      } finally {
        fs.writeFileSync(file,original);
        await js("localStorage.removeItem('recap:v1:"+id+":bookmark')");
        await release();
        await intercept();
      }
    });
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
    // Changing expectedId before postMessage is delivered mistakes a last
    // valid poll of the old document for a cross-conversation request.
    await send('Runtime.addBinding',{name:'bindingObserved'});
    let pendingBinding=null;
    chrome.on(sid+':Runtime.bindingCalled',({name,payload})=>{
      if (name!=='bindingObserved') return;
      if (!pendingBinding || pendingBinding!==payload) {
        report.errors.push('测试绑定与宿主实际切换不符');
        return;
      }
      expectedId=pendingBinding;
      pendingBinding=null;
    });
    async function switchBinding(target) {
      pendingBinding=target;
      const cleared=await js(`new Promise(resolve=>{
        const next=${JSON.stringify(target)};
        function observed(event) {
          if(event.data?.type!=='recap-set-conversation')return;
          window.removeEventListener('message',observed);
          bindingObserved(window.sidecar.conversationId);
          const el=id=>document.getElementById(id);
          resolve(window.sidecar.conversationId===next && el('session-meta').title.includes(next.slice(0,8)) &&
            !document.querySelector('.turn') && !el('turn-rail').childElementCount && !el('turn-counter').textContent &&
            !el('resume-panel').childElementCount && !el('sub-controls').childElementCount &&
            !el('search-input').value && !el('drawer').open && !el('drawer-body').textContent &&
            !el('export-text').textContent && el('tool-panel').hidden);
        }
        window.addEventListener('message',observed);
        window.postMessage({type:'recap-set-conversation',conversationId:next},location.origin);
      })`);
      if(!cleared || expectedId!==target || pendingBinding!==null) throw Error('切换当帧仍有上个会话的内容或绑定不符');
    }
    async function switchSession(){
      await switchBinding(otherId);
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
    fs.writeFileSync(path.join(logs,'transcript_full.jsonl'),testRows.map(row=>JSON.stringify(row)).join('\n')+'\n');
    await scenario('逐处查找时切换会话',async()=>{
      await pauseSecondHit();
      await switchSession();
      const response=await release({aborted:true});
      const s=await snapshot();
      check('切换会话取消旧命中，即使新会话原文相同也不带入上个查询和定位',
        allTurns(s) && !await js("document.querySelector('.hit-group,.query-line,#drawer[open]')!==null") &&
        !external && !wrongConversation && !agyStats.requests && copyRequests===11,{response,s,external,wrongConversation,copyRequests});
    });
    // Reuse both same-origin sessions, with identical transcripts so a
    // bookmark keyed only by turn number or content cannot pass.
    const resumeCalls=[];
    chrome.on(sid+':Network.requestWillBeSent',({request:r})=>{
      if (!r.url.endsWith('/api/assist')) return;
      const {action,confirmStart}=JSON.parse(r.postData);
      if (['summary','search','start'].includes(action) || confirmStart) resumeCalls.push(action);
    });
    const readKey=cid=>'recap:v1:'+cid+':bookmark';
    const savedRead=(cid=id)=>js("JSON.parse(localStorage.getItem('"+readKey(cid)+"'))");
    const panelText=()=>js("document.querySelector('#resume-panel')?.innerText.replace(/\\s+/g,'') || ''");
    const resumeAction=action=>activate('[data-action='+action+']');
    async function resumeCase(name,task,{turn=2,width=378,height=620,turns=5}={}) {
      await scenario(name,async()=>{
        try {
          await activate('#turn-'+turn+' [data-bookmark]');
          if((await savedRead())?.turn!==turn) throw Error('已读基准未保存到当前会话');
          await task();
        } finally {
          const keys=[readKey(id),readKey(otherId),'recap:v1:'+id+':pins'];
          await js(JSON.stringify(keys)+'.forEach(k=>localStorage.removeItem(k))');
        }
      },width,height,turns);
    }
    async function landed(turn) {
      await wait("document.querySelector('#turn-counter').textContent==='"+turn+"/5' && "+
        "document.querySelector('#turn-"+turn+"')?.getBoundingClientRect().top<innerHeight && "+
        "document.querySelector('#turn-"+turn+"').getBoundingClientRect().bottom>0");
      return (await savedRead())?.turn===2 && await js("!!document.querySelector('#turn-2 [data-bookmark][aria-pressed=true]')");
    }
    await resumeCase('续读统计与筛选',async()=>{
      const panel=await panelText();
      const plan=await js("document.querySelector('#resume-plan')?.innerText.replace(/\\s+/g,'') || ''");
      check('第 2 轮后有 3 轮未读，仅 2 轮可复盘，预计 1 批',
        await js("document.querySelector('#resume-panel')?.checkVisibility() && document.querySelector('#resume-plan')?.checkVisibility()") &&
        panel.includes('已读至第2轮') && /3轮未读|未读3轮/.test(panel) &&
        /2轮可复盘|可复盘2轮/.test(plan) && plan.includes('预计1批'),{panel,plan});
      await resumeAction('toggle-since');
      const filtered=await snapshot();
      await resumeAction('toggle-since');
      const restored=await snapshot();
      check('仅看未读与全部可往返切换，保留第 2 轮基准',
        filtered.turns.join()==='3,4,5' && restored.turns.join()==='1,2,3,4,5' && (await savedRead())?.turn===2,
        {filtered:filtered.turns,restored:restored.turns});
    });
    await resumeCase('只看新增保留原文坐标',async()=>{
      await js(`window.prefixProbe={
        old:document.querySelector('#turn-1'),
        recent:document.querySelector('#turn-3 .ai .read-source'),
        key:document.querySelector('#turn-3 .ai .read-source').dataset.ref
      };true`);
      const inspect=()=>js(`(()=>{
        const source=document.querySelector('#turn-3 .ai .read-source');
        return {old:prefixProbe.old.isConnected,recent:source===prefixProbe.recent && source.dataset.ref===prefixProbe.key,
          focus:document.activeElement.dataset.action,first:document.querySelector('.turn').id};
      })()`);
      await resumeAction('toggle-since');
      const filtered=await inspect();
      await activate('#turn-3 .ai .read-source');
      await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')");
      const original=await js("document.querySelector('#drawer-title').innerText.startsWith('第 3/5 轮') && document.querySelector('#drawer-body').innerText.includes('滚到最后也能切换')");
      await activate('#drawer-close');
      await resumeAction('toggle-since');
      const restored=await inspect();
      await js('delete window.prefixProbe');
      check('只看新增会移走已读卡片，切回后恢复原节点，保留未读引用和筛选按钮焦点',
        !filtered.old && filtered.first==='turn-3' && restored.old && restored.first==='turn-1' && original &&
        [filtered,restored].every(s=>s.recent && s.focus==='toggle-since'),{filtered,restored,original});
    });
    await resumeCase('续读解除筛选',async()=>{
      await activate('#turn-1 [data-pin]');
      await activate('[data-cfilter=pinned]');
      const pinned=await snapshot();
      await resumeAction('continue-reading');
      const moved=await landed(3), resumed=await snapshot();
      check('从仅收藏继续阅读会解除遮挡筛选，定位首轮未读且不推进基准',
        pinned.turns.join()==='1' && moved && resumed.turns.join()==='1,2,3,4,5',{pinned:pinned.turns,resumed});
      await exact('索引');
      const matched=await snapshot();
      await letter('r');
      const viaKey=await landed(3), after=await snapshot();
      check('R 从当前精确查找返回首轮未读，清除旧词但保留基准',
        matched.turns.join()==='2' && viaKey && !after.input && after.turns.join()==='1,2,3,4,5',{matched,after});
    });
    await resumeCase('展开变化不挤走续读和额度提示',async()=>{
      await js("window.scrollTo({top:0,behavior:'instant'});document.querySelector('[data-action=resume-outline]').focus()");
      await frames();
      const positions=()=>js(`(()=>{
        const q=s=>document.querySelector(s);
        const controls=[...q('#resume-panel').querySelectorAll('button:not(#resume-outline button),#resume-plan')];
        const ready=controls.includes(q('#resume-plan')) && controls.every(el=>{
          const r=el.getBoundingClientRect();
          return r.top>=0 && r.bottom<=innerHeight && r.right<=q('#rail').getBoundingClientRect().left &&
            (el.id==='resume-plan'?el.innerText.includes('使用账号额度'):r.height>=24 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)));
        });
        const current=document.activeElement;
        return {ready,y:controls.map(el=>el.getBoundingClientRect().top),focus:current.dataset.action,
          expanded:current.getAttribute('aria-expanded'),shortcut:q('.resume-primary').getAttribute('aria-keyshortcuts')};
      })()`);
      const closed=await positions();
      await click('[data-action=resume-outline]');
      await frames();
      const opened=await positions();
      const {root:doc}=await send('DOM.getDocument',{depth:0});
      const {nodeId}=await send('DOM.querySelector',{nodeId:doc.nodeId,selector:'#resume-panel [role=progressbar]'});
      const {nodes:[bar]}=await send('Accessibility.getPartialAXTree',{nodeId,fetchRelatives:false});
      check('320px 下展开目录不移动原操作，焦点保留，继续阅读、额度及导出均可见',
        !bar.ignored && bar.name.value==='已读 2 轮，共 5 轮' && bar.value.value===2 &&
        closed.ready && opened.ready && opened.y.join()===closed.y.join() && opened.shortcut==='r' &&
        closed.focus==='resume-outline' && opened.focus===closed.focus && closed.expanded==='false' && opened.expanded==='true',
        {closed,opened,progress:bar.name.value});
      await click('[data-action=continue-reading]');
      check('展开时直接继续定位到首轮未读，收起目录且不推进已读位置',
        await landed(3) && await js("document.activeElement.id==='turn-3' && document.querySelector('#resume-outline').hidden"));
    },{width:320,height:568});
    await resumeCase('续读目录',async()=>{
      await resumeAction('resume-outline');
      const outline=await js("Array.from(document.querySelectorAll('#resume-outline [data-jump-turn]'),el=>el.checkVisibility()?Number(el.dataset.jumpTurn):0)");
      await activate('#resume-outline [data-jump-turn="4"]');
      const jumped=await landed(4);
      await activate('#resume-panel [data-jump-turn="2"]');
      check('未读目录仅列第 3 至 5 轮，点第 4 轮后可从已读标题回到第 2 轮',
        outline.join()==='3,4,5' && jumped && await landed(2),{outline,jumped,position:(await snapshot()).counter});
    });
    await resumeCase('续读增量预览',async()=>{
      await resumeAction('resume-export');
      await wait("document.querySelector('#export-preview[open] #export-rendered h3')?.checkVisibility()");
      const selected=await js("document.querySelector('[data-export-scope][aria-pressed=true]')?.dataset.exportScope");
      const md=await js("document.querySelector('#export-text').textContent");
      const headings=await js("Array.from(document.querySelectorAll('#export-rendered h5'),el=>el.textContent)");
      const turns=Array.from(md.matchAll(/^### 第 (\d+) 轮/gm),m=>Number(m[1]));
      check('续读直接展开增量简报，阅读预览和源码都只包含基准后的问答',
        selected==='delta' && turns.join()==='3,4,5' && headings.join()==='第 03 轮,第 04 轮,第 05 轮' &&
        md.includes('第 2 轮后新增问答（3 轮）') && !md.includes('联合索引') && (await savedRead())?.turn===2,
        {selected,headings,turns});
    });
    await resumeCase('已读撤销',async()=>{
      const original=await savedRead();
      await resumeAction('read-latest');
      const latest=await savedRead();
      await resumeAction('undo-read');
      const undo=await savedRead(), restored=await panelText();
      await resumeAction('clear-bookmark');
      const visible=await js("Boolean(document.querySelector('#resume-panel')?.checkVisibility())");
      check('标到最新后可撤销至原有前缀，清除已读同时清空保存位置和面板',
        latest.turn===5 && latest.prefixHashes.length===5 && JSON.stringify(undo)===JSON.stringify(original) &&
        restored.includes('已读至第2轮') && !visible && !await savedRead(),{latest:latest.turn,undo:undo.turn,restored,visible});
    });
    await resumeCase('未完成末轮',async()=>{
      const blocked=await js("Array.from(document.querySelectorAll('[data-since-turn]')).every(el=>el.disabled || !el.checkVisibility())");
      const panel=await panelText();
      check('只剩第 5 轮未答完时仍可续读，增量 AI 复盘不可用',
        blocked && /1轮未读|未读1轮/.test(panel) && await js("document.querySelector('[data-action=continue-reading]')?.checkVisibility()"),
        {blocked,panel});
    },{turn:4});
    await resumeCase('窄栏已读标记',async()=>{
      await bringIntoView('#turn-2 [data-bookmark]');
      const label=await js("(()=>{const el=document.querySelector('#turn-2 [data-bookmark] span'),r=el.getBoundingClientRect();"+
        "return {text:el.innerText,width:r.width,height:r.height,shown:el.checkVisibility(),"+
        "inside:r.left>=0 && r.right<=document.querySelector('#rail').getBoundingClientRect().left && r.top>=0 && r.bottom<=innerHeight,"+
        "hit:el.parentElement.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),overflow:document.documentElement.scrollWidth-innerWidth}})()");
      check('280px 窄栏的已读文字实际可见、可点且不被工具栏遮住',
        label.text.includes('已读') && label.width>0 && label.height>0 && label.shown && label.inside && label.hit && label.overflow<=0,label);
    },{width:280,height:310});
    await resumeCase('追加与分叉的续读基准',async()=>{
      const file=path.join(logs,'transcript_full.jsonl'), original=fs.readFileSync(file);
      const write=rows=>fs.writeFileSync(file,rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
      const initial=await savedRead();
      try {
        const appended=[...testRows,...testRows.slice(2,4).map((row,i)=>({...row,step_index:testRows.length+i}))];
        write(appended);
        await reloadTranscript();
        const added=await panelText(), extended=await savedRead();
        check('追加第 6 轮后保留已读前缀，未读数量从 1 更新为 2',
          extended.turn===4 && extended.prefixHash===initial.prefixHash && /2轮未读|未读2轮/.test(added) &&
          (await snapshot()).turns.join()==='1,2,3,4,5,6',{turn:extended.turn,added});
        write(appended.map((row,i)=>i===5?{...row,content:'导航改到顶部，工具栏位置仍待核对。'}:row));
        await reloadTranscript();
        const fork=await savedRead(), panel=await panelText();
        const notice=await js("document.querySelector('#banner-slot').innerText");
        check('改写第 3 轮后回退到第 2 轮的已验证前缀，重算未读并提示用户',
          fork.turn===2 && fork.prefixHash===initial.prefixHashes[1] && fork.prefixHashes.length===2 &&
          panel.includes('已读至第2轮') && /4轮未读|未读4轮/.test(panel) && notice.includes('回退'),
          {turn:fork.turn,panel,notice});
      } finally {fs.writeFileSync(file,original);}
    },{turn:4});
    await resumeCase('跨会话续读',async()=>{
      const first=await savedRead();
      await switchSession();
      // The preload changes its ID before the new data has arrived.
      // Equal transcript text alone cannot distinguish these two sessions.
      await wait("document.querySelector('#session-meta').title.includes('"+otherId.slice(0,8)+"')");
      const clean=!await js("Boolean(document.querySelector('#resume-panel')?.checkVisibility() || document.querySelector('[data-bookmark][aria-pressed=true]'))");
      await activate('#turn-4 [data-bookmark]');
      const second=await savedRead(otherId);
      await switchBinding(id);
      await wait("document.querySelector('#session-meta').title.includes('"+id.slice(0,8)+"') && "+
        "document.querySelector('#turn-2 [data-bookmark][aria-pressed=true]')");
      const restored=await panelText();
      check('同内容不同会话各自续读，返回原会话恢复正确位置，全程不发起推理、复制或外部请求',
        clean && second.turn===4 && (await savedRead(otherId)).turn===4 && (await savedRead()).prefixHash===first.prefixHash &&
        restored.includes('已读至第2轮') && !resumeCalls.length && !agyStats.requests && !external && !wrongConversation && copyRequests===11,
        {clean,restored,other:second.turn,resumeCalls:[...resumeCalls],external,wrongConversation,copyRequests,modelCalls:agyStats.requests});
    });
    // Keep the real sidecar in local-only mode. Capture the outgoing payload
    // from its actual HTTP response, before the pane can handle the refusal.
    const modelSummary='[data-tools=model] [data-assist=summary]';
    const filtered=()=>js("document.querySelector('[data-action=toggle-since]')?.getAttribute('aria-pressed')==='true'");
    const displayRange=selector=>js(`(()=>{
      const btn=document.querySelector(${JSON.stringify(selector)});
      return {label:btn.innerText,title:btn.title,base:btn.dataset.base};
    })()`);
    const advertisesDelta=info=>info.base==='2' && info.label.includes('新增') &&
      /第\s*2\s*轮之后/.test(info.title) && /新增预计\s*1\s*批/.test(info.title) && info.title.includes('账号额度');
    async function captureAction(selector,action='summary') {
      const offset=resumeCalls.length;
      hold={match:data=>data.action===action};
      await activate(selector);
      await until(()=>hold.event,'未捕获已提交的 '+selector);
      const req=JSON.parse(hold.event.request.postData);
      const submitted=await snapshot();
      await release();
      await wait("!document.querySelector('#rail-ai.is-busy')");
      const calls=resumeCalls.slice(offset);
      if(req.conversationId!==id || !req.fingerprint || req.confirm!==true || req.deferStart!==true ||
        !/^[a-f0-9]{32}$/.test(req.reservationId) || !submitted.busy || calls.join()!==action || agyStats.requests) {
        throw Error('提交记录异常 '+selector+' '+JSON.stringify({calls,busy:submitted.busy,modelCalls:agyStats.requests}));
      }
      return {selector,turn:req.turn,sinceTurn:req.sinceTurn,query:req.query,turns:submitted.turns.join(),calls};
    }
    await resumeCase('只看新增的各复盘入口',async()=>{
      const entries=[];
      for(const selector of ['#run-ai','#rail-ai',modelSummary]){
        if(!await filtered())await resumeAction('toggle-since');
        if(selector===modelSummary){
          await activate('#rail [data-panel=model]');
          await wait("!document.querySelector('#reload-models').disabled");
        }
        const shown=await displayRange(selector);
        entries.push({...await captureAction(selector),shown,retained:await filtered()});
      }
      check('只看新增时顶部、侧栏和用此模型复盘均仅提交第 2 轮之后的范围',
        entries.every(e=>advertisesDelta(e.shown) && e.turn===0 && e.sinceTurn===2 && e.turns==='3,4,5' && e.retained) &&
        (await savedRead())?.turn===2,entries);
      if(await filtered())await resumeAction('toggle-since');
      const shown=await displayRange('#run-ai');
      const full=await captureAction('#run-ai');
      check('切回全部后复盘不再携带增量范围，原已读位置仍在',
        shown.base==='0' && !shown.label.includes('新增') && shown.title.includes('全量预计') &&
        full.turn===0 && full.sinceTurn===undefined && full.turns==='1,2,3,4,5' && (await savedRead())?.turn===2,{shown,full});
    });
    await resumeCase('单轮与语义查找的范围',async()=>{
      await resumeAction('toggle-since');
      const single=await captureAction('#turn-3 .single-ai');
      await activate('#rail [data-panel=search]');
      await click('#search-input');
      await send('Input.insertText',{text:'联合索引'});
      const before=await filtered();
      const lookup=await captureAction('[data-assist=search]','search');
      await wait("document.querySelector('.matches .match')");
      const prior=await js(`Array.from(document.querySelectorAll('.matches .match')).some(card=>
        card.querySelector('[data-jump-turn]')?.dataset.jumpTurn==='2' &&
        card.querySelector('.quote-match')?.innerText.includes('联合索引'))`);
      check('只看新增时单轮仅提交第 3 轮，语义查找不限范围，本地回退命中已读第 2 轮',
        single.turn===3 && single.sinceTurn===undefined && single.turns==='3,4,5' && before &&
        lookup.query==='联合索引' && lookup.turn===0 && lookup.sinceTurn===undefined && lookup.turns==='1,2,3,4,5' && prior,{single,before,lookup,prior});
    });
    await resumeCase('快速档等待期间切换范围',async()=>{
      const pending=()=>js("document.querySelector('#quick-summary').innerText.includes('取消')");
      const tests=[];
      for(const via of ['显示全部','清除搜索与筛选']){
        await resumeAction('toggle-since');
        const offset=resumeCalls.length;
        const quick=await displayRange('#quick-summary');
        hold={match:data=>data.action==='models'};
        await activate('#quick-summary');
        await until(()=>hold.event,'快速档未请求模型目录');
        const waiting=await pending();
        if(via==='显示全部')await resumeAction('toggle-since');
        else {
          await activate('#rail [data-panel=search]');
          await activate('[data-tools=search] [data-action=reset-filters]');
        }
        const cancelled=!await pending() && !await filtered() && await js("document.querySelector('#reload-models').disabled");
        const response=await release();
        await wait("!document.querySelector('#reload-models').disabled");
        const after=await snapshot();
        tests.push({via,quick,waiting,cancelled,response,calls:resumeCalls.slice(offset),busy:after.busy,
          turns:after.turns.join(),toast:after.toast,bookmark:(await savedRead())?.turn});
      }
      check('快速档确认目录时显示全部或清除筛选会立即取消，迟到目录不再提交复盘',
        tests.every(t=>advertisesDelta(t.quick) && t.waiting && t.cancelled && !t.calls.length && !t.busy &&
          t.turns==='1,2,3,4,5' && !t.toast.includes('快速档不可用') && t.bookmark===2) && !agyStats.requests,tests);
    });
    await resumeCase('只看新增且没有已答完的轮次',async()=>{
      const offset=resumeCalls.length;
      await resumeAction('toggle-since');
      const blocked=selector=>js('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');return !!el && (el.disabled || !el.checkVisibility())})()');
      const top=await blocked('#run-ai'),rail=await blocked('#rail-ai'),quick=await blocked('#quick-summary');
      await activate('#rail [data-panel=model]');
      await wait("!document.querySelector('#reload-models').disabled");
      const model=await blocked(modelSummary);
      report.modelCalls=agyStats.requests;
      check('仅剩未答完的第 5 轮时四个复盘入口均不可提交，未回退到整段会话',
        top && rail && quick && model && (await snapshot()).turns.join()==='5' && resumeCalls.length===offset &&
        !report.modelCalls && !external && !wrongConversation && copyRequests===11,
        {top,rail,quick,model,modelCalls:report.modelCalls,external,wrongConversation,copyRequests});
    },{turn:4});
    const draftOffset=resumeCalls.length;
    const followButton=()=>js("document.querySelector('[data-action=resume-follow]')?.innerText.trim()");
    const outlineRows=()=>js(`Array.from(document.querySelectorAll('#resume-outline [data-jump-turn]'),el=>({
      turn:Number(el.dataset.jumpTurn),subject:el.querySelector('.resume-subject').innerText,
      label:el.querySelector('.resume-state')?.innerText||'',
      excerpt:Array.from(el.querySelectorAll('small')).find(s=>s.querySelector('b')?.innerText==='本地摘录')?.innerText || ''
    }))`);
    const readExport=()=>js(`(()=>{
      const q=s=>document.querySelector(s),draft=q('#export-draft');
      return {scope:q('[data-export-scope][aria-pressed=true]')?.dataset.exportScope,
        draft:draft.getAttribute('aria-pressed')==='true',toggle:draft.innerText,
        title:q('#export-title').innerText,hint:q('#export-hint').innerText,
        rendered:q('#export-rendered').checkVisibility(),privateHidden:!q('#export-private').checkVisibility(),
        lines:Array.from(q('#export-rendered').children,n=>n.innerText),md:q('#export-text').textContent};
    })()`);
    async function verifyDraft(scope,questions,downloadPath,turn) {
      await wait("document.querySelector('#export-preview[open] #export-rendered h3')?.checkVisibility()");
      const view=await readExport();
      await activate('#export-toggle-source');
      await wait("document.querySelector('#export-text').checkVisibility()");
      const md=await js("document.querySelector('#export-text').innerText");
      const lines=md.split('\n').filter(Boolean).map(line=>line.replace(/^(?:# |\- )/,''));
      const items=md.split('\n').filter(line=>line.startsWith('- ')).map(line=>line.slice(2));
      const filename='threadwarp-'+scope+'-follow-up.md';
      const file=path.join(downloadPath,filename);
      await activate('#export-download');
      await until(()=>fs.existsSync(file),'未下载追问草稿 '+filename);
      const bytes=fs.readFileSync(file);
      const identical=bytes.equals(Buffer.from(md)) && md===view.md && JSON.stringify(view.lines)===JSON.stringify(lines);
      const feedback=await js("document.querySelector('#export-status').checkVisibility() && document.activeElement.id==='export-download' && document.querySelector('#export-status').textContent");
      const reopened=await readExport();
      const delta=scope==='delta';
      const valid=view.scope===scope && view.draft && view.rendered && view.privateHidden && view.title==='追问草稿' &&
        view.toggle==='返回'+(delta?'增量':'交接')+'简报' && view.hint.includes(delta?'仅已读后':'全对话') &&
        view.hint.includes(questions.length+' 轮待跟进') && view.hint.includes('不会自动发送') &&
        feedback==='已请求下载 '+filename+'。请在浏览器下载列表确认。' && identical && reopened.draft && reopened.md===md &&
        JSON.stringify(items)===JSON.stringify(questions) && !md.includes(id.slice(0,8)) &&
        !md.includes(otherId.slice(0,8)) && !md.includes('(#') && (await savedRead())?.turn===turn &&
        !await js("window.copyProbes") && !agyStats.requests && !external && !wrongConversation &&
        copyRequests===11 && resumeCalls.length===draftOffset;
      return {valid,items,filename,feedback,identical,bytes:bytes.length,hint:view.hint,toggle:view.toggle};
    }
    async function draftFolder(){
      const downloadPath=fs.mkdtempSync(path.join(dir,'draft-'));
      await chrome.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath});
      return downloadPath;
    }
    await resumeCase('从续读到交接的追问草稿',async()=>{
      const downloadPath=await draftFolder();
      const follow=await followButton();
      await resumeAction('resume-outline');
      const outline=await outlineRows();
      check('未读目录显示侧栏改动和 PDF 尚未实施的本地摘录，未答完只列具体原问',
        outline.map(t=>t.turn).join()==='3,4,5' && outline[0].excerpt.includes('把搜索和轮次导航固定到右侧') &&
        outline[1].excerpt.includes('建议支持导出 PDF，还没有实施') && outline[2].subject===requests[4][0] &&
        outline[2].label==='未答完' && !outline[2].excerpt,outline);
      await resumeAction('resume-follow');
      const fifth='第 5 轮（答复不完整）「'+requests[4][0]+'」';
      const delta=await verifyDraft('delta',[fifth],downloadPath,2);
      check('第 2 轮后仅追问第 5 轮的具体问题，预览与无会话编号的下载逐字节一致',
        follow==='1 轮待跟进' && delta.valid,{follow,delta});
      await activate('#export-draft');
      const brief=await readExport();
      check('从草稿返回增量简报会恢复阅读预览、范围和待跟进原问',
        !brief.draft && brief.rendered && !brief.privateHidden && brief.scope==='delta' &&
        brief.md.includes('## 需要跟进（1）') && brief.md.includes('- T5 · 答复不完整 · '+requests[4][0]) &&
        brief.md.includes('第 2 轮后新增问答（3 轮）') && !brief.md.includes('以前否决过的方案') &&
        !brief.md.includes('生产环境尚未验证'),{scope:brief.scope,title:brief.title,toggle:brief.toggle});
      await activate('[data-export-scope=handoff]');
      await activate('#export-draft');
      const handoff=await verifyDraft('handoff',[
        '第 1 轮（待核对）「以前否决过的方案复查了吗？」',
        '第 2 轮（当时待验证）「上线验证过没有？ 当时答复：生产环境尚未验证。」',fifth
      ],downloadPath,2);
      check('交接草稿覆盖第 1、2、5 轮，去掉已答子问，预览和无会话编号的下载一致',
        handoff.valid && fs.readdirSync(downloadPath).length===2,handoff);
      await switchSession();
      await wait("document.querySelector('#session-meta').title.includes('"+otherId.slice(0,8)+"')");
      const cleared=await js(`document.querySelector('#tool-panel').hidden && document.querySelector('#export-draft').hidden &&
        !document.querySelector('#export-preview').open && !document.querySelector('#export-text').textContent &&
        !document.querySelector('#export-rendered').textContent && !document.querySelector('#export-status').textContent`);
      await activate('#btn-export');
      const reopened=await readExport();
      check('切到同内容的另一会话会清空草稿和下载提示，重新打开默认为新会话完整复盘',
        cleared && reopened.scope==='full' && !reopened.draft && reopened.md.startsWith('# ThreadWarp 对话复盘 (#'+otherId.slice(0,8)+')') &&
        !reopened.md.includes(id.slice(0,8)) && !await savedRead(otherId) && (await savedRead())?.turn===2 &&
        !await js("window.copyProbes") && !external && !wrongConversation && !agyStats.requests &&
        resumeCalls.length===draftOffset && copyRequests===11,{cleared,scope:reopened.scope,draft:reopened.draft});
    });
    // Reuse the published seven-turn example, including the exact historical
    // qualifications. Do not replace an answered turn with an unfinished one.
    const {walkthroughRows}=await import('./preview.mjs');
    report.walkthroughFixture='scripts/preview.mjs';
    const draftFile=path.join(logs,'transcript_full.jsonl'),beforeDraft=fs.readFileSync(draftFile);
    try {
      // Place the unpaired question after the bookmark without changing
      // any question or answer. That status must not hide partial evidence.
      const shifted=[...testRows.slice(4,6),...testRows.slice(2,4),...testRows.slice(0,2),...testRows.slice(6)];
      fs.writeFileSync(draftFile,shifted.map((row,step_index)=>JSON.stringify({...row,step_index})).join('\n')+'\n');
      await resumeCase('未读目录的待核对状态',async()=>{
        await resumeAction('resume-outline');
        const outline=await outlineRows();
        check('未配对的子问标为待核对，保留同轮已答的本地摘录并与未答完区分',
          outline.map(t=>t.turn).join()==='3,4,5' && outline[0].label==='待核对' &&
          outline[0].subject.includes('以前否决过的方案复查了吗？') && outline[0].excerpt.includes('4.6.1 只说明这台电脑安装的版本') &&
          outline[2].label==='未答完' && await followButton()==='2 轮待跟进',outline);
      });
      const singleAsk='发布前还缺什么检查？', checks='生产环境尚未验证。审计日志还需单独核对。';
      const extended=[...testRows.slice(0,4),...[
        [singleAsk,checks],['举个例子？','只是举例：\n'+checks],['已经验证了吗？','生产环境已验证。']
      ].flatMap(([ask,answer])=>[{...testRows[0],content:ask},{...testRows[1],content:answer}])];
      fs.writeFileSync(draftFile,extended.map((row,step_index)=>JSON.stringify({...row,step_index})).join('\n')+'\n');
      await resumeCase('单个问题中的多项核查',async()=>{
        const follow=await followButton();
        await resumeAction('resume-outline');
        const outline=await outlineRows();
        await resumeAction('resume-follow');
        const draft=await verifyDraft('delta',[
          '第 3 轮（当时待验证）「'+singleAsk+' 当时答复：生产环境尚未验证。 审计日志还需单独核对。」',
        ],await draftFolder(),2);
        check('单问的两条待核查原句都进入草稿，跨行示例不计入，后文自述不改写历史',
          follow==='1 轮待跟进' && outline.map(t=>t.label).join()==='当时待验证,,' && draft.valid,{outline,draft});
      });
      await resumeCase('待跟进按轮筛选和原文回查',async()=>{
        await resumeAction('toggle-since');
        await activate('[data-cfilter=follow]');
        const selected=await snapshot();
        const inspect=()=>js(`(()=>{
          const q=s=>document.querySelector(s);
          return {text:q('[data-cfilter=follow][aria-pressed=true]')?.innerText,
            focus:document.activeElement.dataset.cfilter,
            quotes:[...document.querySelectorAll('.follow-quote span')].map(n=>n.textContent),
            empty:q('.empty [data-action=leave-follow]')?.innerText,
            overflow:document.documentElement.scrollWidth>innerWidth};
        })()`);
        const one=await inspect();
        await activate('#turn-3 .follow-quote + .follow-quote');
        await wait("document.querySelector('#drawer').open && document.querySelector('#drawer-body mark')");
        const source=await js("document.querySelector('#drawer-title').innerText.startsWith('第 3/5 轮') && document.querySelector('#drawer-body mark').textContent==='审计日志还需单独核对。'");
        await activate('#drawer-close');
        check('窄栏中两条历史限定只计一轮，第二条能单独回查同轮原文',
          selected.turns.join()==='3' && one.text==='待跟进 1' && one.focus==='follow' &&
          one.quotes.join('')===checks && !one.overflow && source && await followButton()==='1 轮待跟进',
          {turns:selected.turns,one,source});
        await activate('#turn-3 [data-bookmark]');
        const zero=await inspect(), empty=await snapshot();
        await resumeAction('leave-follow');
        const restored=await snapshot();
        check('已读位置越过最后一条待跟进时显示零项，退出筛选仍只列新增轮次',
          zero.text==='待跟进 0' && !empty.turns.length && zero.empty==='显示全部新增' &&
          restored.turns.join()==='4,5' && (await savedRead())?.turn===3,{zero,restored:restored.turns});
      },{width:280,height:310});
      await resumeCase('按核对原句选择追问',async()=>{
        const choices='#draft-items [data-question]';
        const disabled=()=>js("document.querySelector('#export-copy').disabled && document.querySelector('#export-download').disabled");
        await resumeAction('resume-export');
        const brief=await readExport();
        await activate('#export-draft');
        const original=await readExport();
        await activate('#export-choose');
        const layout=await js(`(()=>{
          const row=document.querySelector('#draft-items input').getBoundingClientRect();
          const toggle=document.querySelector('#export-choose').getBoundingClientRect();
          return {top:toggle.top,bottom:row.bottom,height:innerHeight,
            count:document.querySelectorAll('#draft-items input:checked').length,
            overflow:['tool-panel','export-choices','draft-items'].some(id=>{
              const node=document.getElementById(id); return node.scrollWidth>node.clientWidth;
            })};
        })()`);
        check('超窄短窗展开选问题，切换按钮与首个选项同时可见，一问两项默认全选',
          layout.top>=0 && layout.bottom<=layout.height && !layout.overflow && layout.count===2 &&
          original.md.includes('生产环境尚未验证。 审计日志还需单独核对。'),layout);
        await activate('#draft-all');
        const empty=await readExport();
        await activate('#export-choose');
        check('清空选项后不保留旧源码，预览给出恢复入口并禁止导出',
          !empty.md && await disabled() && await js("document.querySelector('#export-rendered').innerText.includes('选问题') && document.querySelector('#export-toggle-source').disabled"),
          {hint:empty.hint,length:empty.md.length});
        await activate('#export-choose');
        await js("document.querySelectorAll('"+choices+"')[1].focus()");
        for(const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',
          {type,key:' ',code:'Space',windowsVirtualKeyCode:32,nativeVirtualKeyCode:32,...(type==='keyDown'?{text:' '}:{})});
        await frames();
        const keyboard=await js("document.activeElement.dataset.question==='1' && document.activeElement.checked && document.querySelector('#export-choose').textContent.includes('1/2')");
        await activate('#export-toggle-source');
        const selected=await readExport();
        const expected=original.md.slice(0,original.md.indexOf('- 第 3 轮'))+
          '- 第 3 轮（当时待核对）「'+singleAsk+' 当时答复：审计日志还需单独核对。」\n';
        const file=path.join(await draftFolder(),'threadwarp-delta-follow-up.md');
        await activate('#export-download');
        await until(()=>fs.existsSync(file),'未下载筛选后的草稿');
        check('空格选择一条核对原句并保留焦点，重算标签，源码与下载逐字节一致',
          keyboard && !selected.rendered && selected.md===expected && fs.readFileSync(file).equals(Buffer.from(expected)) &&
            await followButton()==='1 轮待跟进' && (await savedRead()).turn===2,
          {keyboard,length:selected.md.length,bytes:fs.statSync(file).size});
        await activate('#export-draft');
        const restored=await readExport();
        await activate('#export-draft');
        const retained=await readExport();
        await activate('#tray-close');
        await resumeAction('resume-follow');
        const reopened=await readExport();
        check('同一面板来回查看简报仍保留选择，关闭后重开恢复全部事项',
          brief.md===restored.md && retained.md===expected && reopened.md===original.md && reopened.rendered &&
          !await js('window.copyProbes') && copyRequests===11 && resumeCalls.length===draftOffset && !external,
          {brief:brief.md.length,selected:retained.md.length,reopened:reopened.md.length});
      },{width:280,height:310});
      await resumeCase('编辑后的草稿需要再次核对',async()=>{
        const before=fs.readFileSync(draftFile);
        try {
          await resumeAction('resume-follow');
          await activate('#export-choose');
          await activate('#draft-items [data-question="0"]');
          const old=await readExport();
          fs.writeFileSync(draftFile,before.toString().replace('审计日志还需单独核对。','对账文件还需单独核对。'));
          await js("window.dispatchEvent(new Event('focus'))");
          await wait("document.querySelector('#export-refresh')?.checkVisibility()");
          const blocked=await js("document.querySelector('#export-download').disabled && document.querySelector('#export-copy').disabled && !document.querySelector('#export-text').textContent && document.activeElement.id==='export-refresh'");
          await activate('#export-refresh');
          await wait("document.querySelector('#export-review').checkVisibility()");
          const fresh=await readExport();
          const reviewed=await js("document.activeElement.id==='export-review' && document.querySelector('#export-copy').disabled && document.querySelector('#export-download').disabled && !document.querySelector('#export-status').textContent");
          await activate('#export-choose');
          await activate('#draft-all');
          const empty=await js(`['export-review','export-copy','export-download'].every(id=>document.getElementById(id).disabled) &&
            !document.querySelector('#export-text').textContent && document.querySelector('#export-hint').textContent.includes('请至少选一项')`);
          await activate('#draft-all');
          const restored=await js(`!document.querySelector('#export-review').disabled &&
            document.querySelector('#export-copy').disabled && document.querySelector('#export-download').disabled`);
          check('核对前清空选择会禁用确认，重新全选后仍须核对才能复制或下载',
            empty && restored && (await readExport()).md===fresh.md,{empty,restored});
          await activate('#export-review');
          check('过期草稿可在面板内刷新，重新核对前不允许直接复制或下载',
            blocked && reviewed && old.md.includes('审计日志还需单独核对') && fresh.md.includes('对账文件还需单独核对') &&
              !fresh.md.includes('审计日志') && !await js("document.querySelector('#export-download').disabled || document.querySelector('#export-copy').disabled") &&
              !wrongConversation && copyRequests===11 && resumeCalls.length===draftOffset,
            {blocked,reviewed,hint:fresh.hint});
        } finally {fs.writeFileSync(draftFile,before);}
      });
      fs.writeFileSync(draftFile,walkthroughRows.map(row=>JSON.stringify(row)).join('\n')+'\n');
      await resumeCase('重新打开窄窗草稿',async()=>{
        await resumeAction('resume-follow');
        await activate('#export-choose');
        await activate('#draft-all');
        await activate('#draft-items [data-question="1"]');
        const scrolled=await js("document.querySelector('#draft-items').scrollTop");
        await activate('#tray-close');
        await resumeAction('resume-export');
        await activate('#export-draft');
        await activate('#export-choose');
        const reopened=await js(`(()=>{
          const list=document.querySelector('#draft-items');
          const visible=el=>{
            const r=el.getBoundingClientRect();
            return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
          };
          return {top:list.scrollTop,count:list.querySelectorAll('input:checked').length,
            first:visible(list.querySelector('input')),toggle:visible(document.querySelector('#export-choose'))};
        })()`);
        check('关掉滚至末项的草稿，从增量简报重新选择时列表回顶且首项可点击',
          scrolled>0 && reopened.top===0 && reopened.count===2 && reopened.first && reopened.toggle,{scrolled,reopened});
      },{turn:4,turns:7,width:280,height:310});
      await resumeCase('书签变化但草稿相同',async()=>{
        const peer=await chrome.send('Target.createTarget',{url:'about:blank',newWindow:true});
        try {
          const {sessionId:other}=await chrome.send('Target.attachToTarget',{targetId:peer.targetId,flatten:true});
          chrome.on(other+':Runtime.exceptionThrown',e=>report.errors.push(e.exceptionDetails.text));
          chrome.on(other+':Network.requestWillBeSent',observeRequest);
          for(const domain of ['Page','Runtime','Network'])await chrome.send(domain+'.enable',{},other);
          await chrome.send('Page.navigate',{url:server.baseUrl+'/?conversationId='+id},other);
          await waitFor(chrome,other,"document.querySelector('#turn-4 [data-bookmark][aria-pressed=true]')");
          await send('Page.bringToFront');
          await resumeAction('resume-follow');
          const initial=await readExport();
          const file=path.join(await draftFolder(),'threadwarp-delta-follow-up.md');
          await activate('#export-download');
          await until(()=>fs.existsSync(file),'未下载当前范围的追问草稿');
          const previous=await js("document.querySelector('#export-status').textContent");
          await evalJs(chrome,other,"document.querySelector('#turn-5 [data-bookmark]').click()");
          await wait("document.querySelector('#export-review').checkVisibility()");
          await frames();
          const now=await js(`({focus:document.activeElement.id,status:document.querySelector('#export-status').textContent,
            blocked:document.querySelector('#export-copy').disabled && document.querySelector('#export-download').disabled})`);
          check('另一窗口从第 4 轮标到第 5 轮时，即使草稿相同也清空旧反馈并聚焦核对',
            (await savedRead()).turn===5 && previous==='已请求下载 threadwarp-delta-follow-up.md。请在浏览器下载列表确认。' && now.focus==='export-review' &&
            now.blocked && !now.status && initial.md===(await readExport()).md && fs.readFileSync(file).equals(Buffer.from(initial.md)) &&
            !external && !wrongConversation && !agyStats.requests && resumeCalls.length===draftOffset,{previous,now});
        } finally {await chrome.send('Target.closeTarget',{targetId:peer.targetId});}
      },{turn:4,turns:7});
      await resumeCase('公开样例中的答复和待验证事项',async()=>{
        const downloadPath=await draftFolder();
        const plan=await panelText(),follow=await followButton();
        await resumeAction('resume-outline');
        const outline=await outlineRows();
        const [,six,seven]=outline;
        check('公开样例第 6 轮 P99 数字和未验证限定同时可见，仍计入两轮可复盘，第 7 轮未答',
          outline.map(t=>t.turn).join()==='5,6,7' && plan.includes('仅2轮可复盘') && follow==='2 轮待跟进' &&
          six.label==='当时待验证' && six.excerpt.includes('P99 耗时从 1840 毫秒降到 190 毫秒') &&
          six.excerpt.includes('生产环境尚未验证') && seven.label==='未答完' && !seven.excerpt,{plan,follow,outline});
        await resumeAction('resume-follow');
        const pending=[
          '第 6 轮（当时待验证）「生产环境验证过没有？ 当时答复：生产环境尚未验证。」',
          '第 7 轮（答复不完整）「发布前再核对一次生产环境指标和审计日志，哪些事项还没收尾？」'
        ];
        const delta=await verifyDraft('delta',pending,downloadPath,4);
        check('公开样例第 4 轮后仅追问第 6 轮验证和第 7 轮收尾，不夹带第 1 轮审计原问',delta.valid,delta);
        await activate('[data-export-scope=handoff]');
        const brief=await readExport();
        await activate('#export-draft');
        const handoff=await verifyDraft('handoff',[
          '第 1 轮（当时待核对）「审计日志里的敏感请求头脱敏核查了吗？ 当时答复：审计日志还需单独核对。」',...pending
        ],downloadPath,4);
        report.modelCalls=agyStats.requests;
        check('完整交接还包括首轮审计原问及当时待核对依据，生成和下载均不推理、复制或发送',
          !brief.draft && brief.scope==='handoff' && brief.md.includes('- T1 · 当时待核对 · 审计日志里的敏感请求头脱敏核查了吗？') &&
          handoff.valid && fs.readdirSync(downloadPath).length===2 && process.env.RECAP_DISABLE_OS_CLIPBOARD==='1',
          {handoff,modelCalls:report.modelCalls,external,wrongConversation,clipboardProbes:await js('window.copyProbes'),
            copyRequests,submissions:resumeCalls.slice(draftOffset)});
      },{turn:4,turns:7});
      await resumeCase('只追问自选轮次的原句',async()=>{
        const range=async text=>{
          await js("document.querySelector('#export-range').select()");
          await send('Input.insertText',{text});
          await frames();
        };
        const blocked=()=>js("document.querySelector('#export-copy').disabled && document.querySelector('#export-download').disabled");
        await activate('#btn-export');
        await activate('[data-export-scope=custom]');
        await range('1, 5-6');
        await activate('#export-draft');
        const original=await readExport();
        const items=original.md.split('\n').filter(line=>line.startsWith('- '));
        check('自选三轮只列两条历史原句，不重复已答子问或带上第七轮',
          original.scope==='custom' && original.toggle==='返回自选复盘' && original.hint.includes('所选 3 轮 · 2 轮待跟进') &&
          original.rendered && original.privateHidden && items.length===2 &&
          items[0]==='- 第 1 轮（当时待核对）「审计日志里的敏感请求头脱敏核查了吗？ 当时答复：审计日志还需单独核对。」' &&
          items[1]==='- 第 6 轮（当时待验证）「生产环境验证过没有？ 当时答复：生产环境尚未验证。」',
          {items,hint:original.hint});
        const file=path.join(await draftFolder(),'threadwarp-custom-follow-up.md');
        await activate('#export-download');
        await until(()=>fs.existsSync(file),'未下载自选追问草稿');
        await range('6, 1, 6');
        const moved=await readExport();
        const held=await blocked() && await js("document.querySelector('#export-review').checkVisibility() && !document.querySelector('#export-status').textContent");
        await activate('#export-review');
        await activate('#export-choose');
        await activate('#draft-items [data-question="0"]');
        await activate('#export-choose');
        const trimmed=await readExport();
        await range('T1、T6');
        const equivalent=!await blocked() && trimmed.md===(await readExport()).md;
        await range('5-6');
        const recent=await readExport();
        check('自选范围改变即使草稿相同也需确认，等价轮号保留选择，收窄后只追问所选原句',
          held && equivalent && moved.md===original.md && fs.readFileSync(file).equals(Buffer.from(original.md)) &&
          !original.md.includes(id.slice(0,8)) && !trimmed.md.includes('审计日志') && trimmed.md.includes(items[1]) &&
          recent.md===trimmed.md && await blocked() && (await savedRead())?.turn===4 &&
          await js("document.querySelector('#export-range').getAttribute('aria-invalid')==='false'") &&
          !external && !wrongConversation && !agyStats.requests && resumeCalls.length===draftOffset &&
          !await js('window.copyProbes') && copyRequests===11,{held,equivalent,hint:recent.hint});
        await range('5');
        const none=await readExport();
        check('改为无待跟进问题的自选轮次即移除旧草稿并停止导出',
          !none.md && none.hint.includes('没有待跟进') && await blocked(),{hint:none.hint});
      },{turn:4,turns:7,width:350,height:580});
      await resumeCase('待跟进与已读范围、精确查找和续读',async()=>{
        const count=()=>js("document.querySelector('[data-cfilter=follow][aria-pressed=true]')?.innerText");
        await activate('[data-cfilter=follow]');
        const all=(await snapshot()).turns, total=await count();
        await resumeAction('toggle-since');
        const recent=(await snapshot()).turns, delta=await count();
        check('完整对话列第 1、6、7 轮，已读第 4 轮后只保留第 6 轮历史限定和第 7 轮未答',
          total==='待跟进 3' && all.join()==='1,6,7' && delta==='待跟进 2' && recent.join()==='6,7' &&
          await js("document.querySelector('#turn-6 .follow-quote span')?.textContent==='生产环境尚未验证。' && document.querySelector('#turn-7 .follow-evidence')?.textContent==='答复不完整'"),
          {total,all,delta,recent});
        await exact('P99');
        const hit=await snapshot();
        await resumeAction('clear-follow-query');
        const restored=await snapshot(), again=await count();
        await letter('r');
        await wait("document.activeElement.id==='turn-5'");
        const resume=await snapshot();
        check('清除 P99 查询后仍仅看新增待跟进，R 回到真正首轮未读',
          hit.turns.join()==='6' && !restored.input && restored.turns.join()==='6,7' &&
          again==='待跟进 2' && resume.turns.join()==='5,6,7' && (await savedRead())?.turn===4,
          {hit:hit.turns,restored:restored.turns,again,resume:resume.turns});
      },{turn:4,turns:7});
      await scenario('七轮样例的收藏、决定和模块范围',async()=>{
        const toggle=()=>resumeAction('toggle-since');
        const chat=()=>js(`(()=>{
          const q=s=>document.querySelector(s);
          const text=s=>q(s)?.innerText.replace(/\\s+/g,'') || '';
          return {turns:[...document.querySelectorAll('#content .turn')].map(t=>t.dataset.index).join(),
            pins:[...document.querySelectorAll('#content [data-pin][aria-pressed=true]')].map(b=>b.dataset.pin).join(),
            all:text('[data-cfilter=all]'),pinned:text('[data-cfilter=pinned]'),
            since:q('[data-action=toggle-since]')?.getAttribute('aria-pressed')==='true',
            empty:!!q('#content .empty')};
        })()`);
        const cards=()=>js(`Array.from(document.querySelectorAll('#content .card'),c=>({
          turn:Number(c.querySelector('.row-head [data-jump-turn]').dataset.jumpTurn),
          module:c.querySelector('.card-mod').innerText.split(' · ')[0],
          shown:c.checkVisibility()
        }))`);
        const newTurns=s=>s.since && s.turns==='5,6,7' && !s.empty;
        try {
          await activate('#turn-1 [data-pin]');
          await activate('#turn-4 [data-bookmark]');
          await activate('[data-cfilter=pinned]');
          const first=await chat();
          await toggle();
          const recent=await chat();
          check('仅收藏第 1 轮时从收藏切到第 4 轮后新增，恢复第 5 至 7 轮并隐藏空收藏筛选',
            first.turns==='1' && first.pins==='1' && newTurns(recent) && !recent.pinned && !recent.pins &&
            (await savedRead())?.turn===4,{first,recent});
          await activate('[data-view=decisions]');
          const counts=await js(`Object.fromEntries(Array.from(document.querySelectorAll('[data-dfilter]'),
            b=>[b.dataset.dfilter,b.innerText.replace(/\\s+/g,'')]))`);
          const active=await cards();
          await activate('[data-dfilter=all]');
          const all=await cards();
          const decisions=list=>list.every(c=>c.shown) && list.map(c=>c.turn).sort().join()==='5,6,7';
          check('新增决定的生效和全部各显示 3 项，逐项来源仅为第 5 至 7 轮',
            counts.active==='生效3' && counts.all==='全部3' && counts.pending==='待确认0' &&
            counts.deferred==='暂缓0' && counts.closed==='过期/否决0' && decisions(active) && decisions(all),
            {counts,active,all});
          await activate('[data-view=history]');
          const history=await cards();
          const [caption,...options]=await js("Array.from(document.querySelector('#mod-select').options,o=>o.textContent)");
          const names=[...new Set(history.map(c=>c.module))].sort();
          check('新增演变只列第 5 至 7 轮的 4 个模块，模块选项和实际 7 条记录一致',
            caption.replace(/\s+/g,'')==='全部模块(4)' && options.length===4 && options.sort().join()===names.join() &&
            names.join()===['通用需求','数据与业务功能','评测与验证','打包与安装交付'].sort().join() &&
            history.every(c=>c.shown) && history.map(c=>c.turn).sort().join()==='5,5,6,6,6,7,7',{caption,options,history});
          await activate('[data-view=chat]');
          await toggle();
          const restored=await chat();
          await activate('#turn-6 [data-pin]');
          await toggle();
          const mixed=await chat();
          await activate('[data-cfilter=pinned]');
          const pinned=await chat();
          await activate('#turn-6 [data-pin]');
          const removed=await chat();
          await toggle();
          await activate('[data-cfilter=pinned]');
          const retained=await chat();
          report.modelCalls=agyStats.requests;
          check('新增范围只计第 6 轮收藏，取消后恢复第 5 至 7 轮并保留原有第 1 轮收藏',
            restored.turns==='1,2,3,4,5,6,7' && restored.pins==='1' && !restored.since &&
            newTurns(mixed) && mixed.all==='全部3' && mixed.pinned==='收藏1' && mixed.pins==='6' &&
            pinned.since && pinned.turns==='6' && pinned.pins==='6' && newTurns(removed) && !removed.pinned &&
            !retained.since && retained.turns==='1' && retained.pins==='1' && (await savedRead())?.turn===4 &&
            !report.modelCalls && !external && !wrongConversation && copyRequests===11 &&
            resumeCalls.length===draftOffset && !await js('window.copyProbes'),{restored,mixed,pinned,removed,retained});
        } finally {
          await js(JSON.stringify([readKey(id),'recap:v1:'+id+':pins'])+'.forEach(k=>localStorage.removeItem(k))');
        }
      },415,805,7);
      await resumeCase('自选复盘只提交核对过的轮次',async()=>{
        const model=async()=>{
          await activate('#rail [data-panel=model]');
          await wait("!document.querySelector('#reload-models').disabled");
          await activate('#summary-custom');
        };
        const selection=()=>js(`(()=>{
          const q=s=>document.querySelector(s),input=q('#summary-range'),submit=q('#summary-submit');
          return {text:input.value,label:submit.innerText,disabled:submit.disabled,summary:q('#summary-selected').innerText,
            skips:[...document.querySelectorAll('#summary-preview .skip b')].map(x=>x.innerText).join(),
            blocked:q('#run-ai').disabled && q('#rail-ai').disabled && q('#quick-summary').disabled && q('#model-run').hidden,
            fits:q('#tool-panel').scrollWidth<=q('#tool-panel').clientWidth && document.documentElement.scrollWidth<=innerWidth};
        })()`);
        const start=resumeCalls.length;
        for(const n of [1,6,7]) await activate('#turn-'+n+' [data-pin]');
        await model();
        const empty=await selection();
        await send('Input.insertText',{text:'1, 6-3'});
        const invalid=await selection();
        await activate('#summary-pins');
        const pins=await selection();
        await activate('#summary-follow');
        const open=await selection();
        await activate('#summary-range');
        await js("document.querySelector('#summary-range').select()");
        await send('Input.insertText',{text:'T6，### 第 01 轮 ★、5-7'});
        const manual=await selection();
        check('模型面板自选可填入收藏或待跟进，空白和错误输入禁用，预览显示跳过未答，无自动提交',
          [empty,invalid,pins,open,manual].every(r=>r.fits && r.blocked) && empty.disabled && invalid.disabled &&
          pins.text==='1, 6-7' && pins.text===open.text && open.skips==='第 07 轮' && pins.label==='只复盘所选 2 轮' &&
          !manual.disabled && manual.label==='只复盘所选 3 轮' && start===resumeCalls.length,{empty,invalid,pins,open,manual});
        const selected=await captureAction('#summary-submit');
        await resumeAction('toggle-since');
        await model();
        const again=await selection();
        await activate('#summary-follow');
        const fresh=await selection(), recent=await captureAction('#summary-submit');
        check('第 1、5、6 轮按原序去重，重新打开不会沿用选择，仅新增时待跟进只提交第 6 轮',
          selected.turn.join()==='1,5,6' && selected.sinceTurn===undefined && !again.text && again.disabled &&
          fresh.skips==='第 01 轮,第 07 轮' && fresh.label==='只复盘所选 1 轮' && recent.turn.join()==='6' &&
          recent.sinceTurn===4 && await filtered() && (await savedRead())?.turn===4 &&
          resumeCalls.slice(start).join()==='summary,summary' && !external && !wrongConversation && !agyStats.requests,
          {selected,again,fresh,recent});
      },{turn:4,width:350,height:580,turns:7});
      await resumeCase('自选预览跟随侧栏高度',async()=>{
        const start=resumeCalls.length;
        await activate('#rail [data-panel=model]');
        await wait("!document.querySelector('#reload-models').disabled");
        await activate('#summary-custom');
        await send('Input.insertText',{text:'1, 5-7'});
        const view=()=>js(`(()=>{
          const q=id=>document.getElementById(id), list=q('summary-preview');
          const box=q('tool-panel').getBoundingClientRect();
          const input=q('summary-range'), button=q('summary-submit');
          return {focus:document.activeElement===input,field:input.getBoundingClientRect().top>=box.top,
            action:button.getBoundingClientRect().bottom<=box.bottom && button.innerText==='只复盘所选 3 轮',
            rows:list.children.length,skipped:list.lastElementChild.classList.contains('skip'),
            overflow:list.scrollHeight-list.clientHeight};
        })()`);
        await frames();
        const short=await view();
        await size(420,940);
        await frames();
        const tall=await view();
        check('自选范围在窄栏可见输入和确认，高栏直接看全四个轮号及跳过原因',
          [short,tall].every(v=>v.focus && v.field && v.action && v.skipped && v.rows===4) &&
          short.overflow>0 && !tall.overflow && resumeCalls.length===start && !agyStats.requests,{short,tall});
      },{turn:4,width:300,height:530,turns:7});
      const many=Array.from({length:84},(_,step_index)=>({...walkthroughRows[step_index%12],step_index}));
      fs.writeFileSync(draftFile,many.map(row=>JSON.stringify(row)).join('\n')+'\n');
      await scenario('自选复盘逐页核对',async()=>{
        const offset=resumeCalls.length;
        await activate('#rail [data-panel=model]');
        await wait("!document.querySelector('#reload-models').disabled");
        await activate('#summary-custom');
        await send('Input.insertText',{text:'1-35, 15-42'});
        const read=()=>js("Array.from(document.querySelectorAll('#summary-preview b'),b=>parseInt(b.innerText.split(' ')[1]))");
        const first=await read();
        await activate('#summary-next');
        const middle=await read();
        await activate('#summary-next');
        const last=await read();
        const stayed=await js("document.activeElement.id==='summary-page' && document.querySelector('#summary-next').disabled");
        const expected=Array.from({length:42},(_,i)=>i+1);
        const job=await captureAction('#summary-submit');
        check('42 轮自选分三页逐一核对，最后一页提交仍覆盖去重后的全部选择',
          first.length===16 && middle.length===16 && last.length===10 && stayed &&
          first.concat(middle,last).join()===expected.join() && job.turn.join()===expected.join() &&
          resumeCalls.slice(offset).join()==='summary' && !agyStats.requests && !external && !wrongConversation,
          {first,middle,last,stayed,turns:job.turn});
      },330,552,42);
    } finally {fs.writeFileSync(draftFile,beforeDraft);}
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
  const expected=153;
  report.passed=!report.errors.length && report.checks.length===expected &&
    new Set(report.checks.map(c=>c.name)).size===expected && report.checks.every(c=>c.ok);
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
  if (!report.passed) {
    console.error('回归测试失败，共 '+report.checks.length+' 项，预期 '+expected+' 项，失败 '+report.checks.filter(c=>!c.ok).length+' 项',report.errors);
    process.exitCode=1;
  }
});
