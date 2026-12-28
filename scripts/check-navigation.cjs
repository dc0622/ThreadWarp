#!/usr/bin/env node
// Exercises the real parser, Unix socket, receiver, renderer and browser layout
// with the non-private regression transcript. The host DOM/turns are a fixture.
// Chrome is headless on an isolated profile, controlled through pipes only.
'use strict';
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {resolveTestShell,freshProfile}=require('./test-shell.cjs');

function startChrome(app,profile) {
  const proc=spawn(app,['--headless','--use-mock-keychain','--password-store=basic','--disable-extensions','--no-first-run','--disable-background-networking','--disable-sync',
    '--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND','--user-data-dir='+freshProfile(profile),
    '--remote-debugging-pipe','about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
  const pending=new Map(), handlers=new Map();
  let raw='', seq=0;
  const chrome={
    on:(event,callback)=>handlers.set(event,callback),
    send:(method,params={},sessionId)=>new Promise((resolve,reject)=>{
      const id=++seq;
      pending.set(id,{resolve,reject});
      proc.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
    })
  };
  proc.stdio[4].setEncoding('utf8').on('data',chunk=>{
    const parts=(raw+chunk).split('\0');
    raw=parts.pop();
    for(const data of parts) {
      const msg=JSON.parse(data);
      const reply=pending.get(msg.id);
      if(reply) {
        pending.delete(msg.id);
        if(msg.error) reply.reject(Error(msg.error.message));
        else reply.resolve(msg.result);
      } else handlers.get(msg.sessionId+':'+msg.method)?.(msg.params);
    }
  });
  return {proc,chrome};
}
function fixture(cid,otherId,turns,adapter,mount) {
  const location=new URL('https://recap.invalid/c/'+cid+'+'+otherId+'/?tab=sidecar__conversation-recap-sidecar/recap_pane__/');
  const search=location.search;
  document.body.innerHTML='<button aria-label="关闭对话复盘">关闭</button>'+
    '<aside data-testid="subagent-tab-conversation"><div data-testid="user-input-step" data-step-index="0"></div><div data-testid="agent-response"></div></aside>'+
    '<main data-testid="conversation-view" style="width:380px;height:250px;overflow:auto"></main>';
  const panel=document.querySelector('main');
  const side=document.querySelector('aside');
  side.children[1].textContent=turns[0].a;
  side.style.cssText='height:16px;overflow:hidden';
  const other=side.cloneNode(true);
  other.dataset.testid='conversation-view';
  other.dataset.cascadeId=otherId;
  other.style.cssText='height:16px;overflow:hidden';
  other.children[0].textContent=turns[0].q;
  side.after(other);
  const close=document.body.firstElementChild;
  close.setAttribute('aria-label','Close "对话复盘" tab');
  close.onclick=()=>window.toggle(false);
  const shortcut=document.createElement('button');
  shortcut.setAttribute('aria-label','Open 对话复盘');
  shortcut.textContent='Open';
  shortcut.onclick=()=>window.toggle(true);
  const card=document.createElement('form');
  card.className='surface-composer-card';
  card.dataset.cascadeId=cid;
  card.style.cssText='width:min(620px,100%);padding:6px;box-sizing:border-box';
  card.innerHTML='<textarea aria-label="メッセージを入力">草稿保留</textarea>'+
    '<div style="display:flex;flex-direction:row;align-items:center;gap:4px">'+
    '<button type="button" aria-label="モデルを選択" data-testid="model-selector-trigger">Gemini Neon (XHigh)</button>'+
    '<button type="submit">Send</button></div>';
  const foreign=card.cloneNode(true);
  foreign.dataset.cascadeId=otherId;
  foreign.querySelector('button').textContent='Gemini Neon (Low)';
  other.append(foreign);
  document.body.append(card,shortcut);
  const preferences=document.createElement('a');
  preferences.href='/customizations';
  preferences.textContent='プラグイン管理';
  preferences.style.cssText='display:block;width:182px';
  window.showInput=show=>{
    if(!preferences.isConnected)document.body.append(preferences);
    if(show) shortcut.before(card);
    else card.remove();
  };
  const draft=card.querySelector('textarea');
  const model=card.querySelector('button');
  const composer=()=>card.querySelector('[data-testid="recap-composer"]');
  window.modelLabel=(display,label,accessible='モデルを選択',foreignContext=false)=>{
    model.setAttribute('aria-label',accessible);
    model.textContent=display;
    model.__reactFiber$test={stateNode:model,memoizedProps:{value:{cascadeContext:{
      state:{conversationId:foreignContext?otherId:cid,selectedModel:{label}}}}}};
  };
  window.limitSpace=on=>{
    model.parentElement.style.overflowX=on?'hidden':'visible';
    model.style.flex=on?'0 0 235px':'';
    window.modelLabel(on?'Gemini Neon (XHigh)':'Gemini Neon (High)',on?'Gemini Neon (XHigh)':'Gemini Neon (High)');
  };
  window.wideModel=on=>{
    model.style.flex=on?'0 0 300px':'';
    model.parentElement.style.overflowX='visible';
  };
  window.remounts=async()=>{
    let moves=0;
    const probe=new MutationObserver(records=>{
      for(const record of records)for(const item of record.addedNodes) {
        if(item.dataset?.testid==='recap-composer')moves++;
      }
    });
    probe.observe(card,{childList:true,subtree:true});
    for(let frame=0;frame<10;frame++){
      window.dispatchEvent(new Event('resize'));
      await new Promise(r=>requestAnimationFrame(r));
    }
    probe.disconnect();
    return moves;
  };
  window.composerInfo=()=>{
    const b=composer();
    if(!b) return null;
    const box=b.getBoundingClientRect(), m=model.getBoundingClientRect(),icon=b.querySelector('svg');
    const x=box.left+box.width/2,y=box.top+box.height/2;
    return {x,y,visible:b.contains(document.elementFromPoint(x,y)),
      fits:box.left>=0&&box.right<=innerWidth&&box.height>=20&&card.scrollWidth<=card.clientWidth+1,
      separate:box.bottom<=m.top||box.top>=m.bottom||box.right<=m.left||box.left>=m.right,
      count:document.querySelectorAll('[data-testid="recap-composer"]').length,
      pressed:b.getAttribute('aria-pressed'),draft:draft.value,focused:document.activeElement===draft,
      title:b.title,text:b.innerText.trim(),labelWidth:b.querySelector('span')?.getBoundingClientRect().width,
      accessible:b.getAttribute('aria-label'),width:box.width,content:b.textContent.trim(),
      iconWidth:icon.getBoundingClientRect().width,iconCount:b.querySelectorAll('svg').length,
      iconPath:icon.querySelector('path').getAttribute('d'),iconHidden:icon.getAttribute('aria-hidden'),
      compact:b.dataset.tight==='true',docked:b.parentElement===card};
  };
  draft.focus();
  const state=window.state={loaded:[],remounted:false};
  state.sent=0;
  card.onsubmit=event=>{event.preventDefault();state.sent++;};
  const nav={conversationId:cid,turns:turns.map(t=>({startStepIndex:t.step})),jumpTo(i){
    state.loaded.push(i);
    setTimeout(()=>render(i),45);
  }};
  function render(i) {
    const turn=turns[i];
    panel.innerHTML='<div style="height:1100px"></div><div data-testid="user-input-step"><div data-testid="user-message-bubble"></div></div>'+
      '<div data-testid="agent-response"><pre data-markdown-root style="overflow:auto"></pre></div><div style="height:900px"></div>';
    const input=panel.children[1], bubble=input.firstChild, output=panel.querySelector('pre');
    bubble.textContent=turn.q;
    if(i===2) {
      bubble.style.cssText='white-space:pre-wrap;max-height:42px;overflow:hidden';
      const expand=document.createElement('button');
      expand.setAttribute('aria-label','Expand message');expand.textContent='展开';
      expand.onclick=()=>{bubble.style.maxHeight='none';expand.remove();};
      input.append(expand);
    }
    const props={cascadeId:cid};
    if(i!==1) props.metadata={sourceTrajectoryStepInfo:{stepIndex:turn.step}};
    input.fixtureFiber={stateNode:input,memoizedProps:{},return:{memoizedProps:props,return:{memoizedProps:{value:nav}}}};
    if(i===turns.length-1) {
      const response=output.parentElement;
      response.fixtureFiber={stateNode:response,memoizedProps:{cascadeId:cid},return:{memoizedProps:{value:nav}}};
      input.remove();
    }
    setTimeout(()=>{output.textContent=turn.a;},90);
    if(i===0) {
      const tick=()=>{
        if(!output.isConnected) return;
        if(!CSS.highlights.has('recap-source')) return requestAnimationFrame(tick);
        output.replaceWith(output.cloneNode(true));state.remounted=true;
      };
      requestAnimationFrame(tick);
    }
  }
  render(turns.length-1);
  const events=new Map();let seq=0;
  window.reply=(key,data)=>{events.get(key)?.(data);events.delete(key);};
  const request=(method,params)=>new Promise(resolve=>{
    const key=++seq;events.set(key,resolve);ipc(JSON.stringify({key,method,...params}));
  });
  window.toggle=open=>{
    location.search=open?search:'';
    close.hidden=!open;
    window.dispatchEvent(new PopStateEvent('popstate'));
  };
  window.delayedNative=()=>{
    window.toggle(false);
    const controls=document.createElement('div');
    controls.innerHTML='<button data-testid="toggle-overview-panel">概览</button>'+
      '<button data-testid="toggle-aux-sidebar" aria-expanded="false">辅助栏</button>'+
      '<aside hidden>复盘正在加载</aside>';
    document.body.append(controls);
    const pane=controls.querySelector('aside');
    const actions=[];
    const record=e=>{
      if(e.target.closest('[data-testid=recap-composer]') && e.isTrusted)return;
      actions.push(e.target===shortcut?'native':e.target.dataset.testid || e.target.tagName);
    };
    document.addEventListener('click',record,true);
    // The child view has appeared, but the shell still exposes only ?tab.
    shortcut.onclick=()=>{location.search=search;pane.hidden=!pane.hidden;};
    controls.querySelector('[data-testid=toggle-aux-sidebar]').onclick=()=>{pane.hidden=!pane.hidden;};
    window.nativeState=()=>({actions,open:pane.checkVisibility(),routed:location.search===search});
    window.restoreNative=()=>{
      document.removeEventListener('click',record,true);
      controls.remove();shortcut.onclick=()=>window.toggle(true);
      window.toggle(false);draft.focus();
    };
  };
  window.splitToolbar=()=>{
    // Some builds wrap the conversation header and the auxiliary view in
    // the same split. Collapsing that view keeps its tab and ?tab route.
    window.toggle(false);
    const root=document.createElement('div');
    root.dataset.testid='aux-pane-split';
    root.innerHTML='<section data-testid="conversation-view"><header>'+
      '<button data-testid="toggle-overview-panel" aria-pressed="false">概览</button><div></div>'+
      '</header><section data-testid="agent-response"><button aria-label="ThreadWarp" aria-pressed="true">旧回复</button></section></section>'+
      '<aside><button title="ThreadWarp">ThreadWarp</button>'+
      '<button aria-label="关闭“ThreadWarp”" style="opacity:0">×</button></aside>';
    const actions=[];
    const header=root.querySelector('header');
    shortcut.before(root);
    header.querySelector('div').append(shortcut);
    shortcut.setAttribute('aria-label','ThreadWarp');
    shortcut.setAttribute('aria-pressed','false');
    location.search=search;
    root.onclick=e=>{if(e.target!==shortcut)actions.push('unexpected');};
    shortcut.onclick=()=>{
      const on=shortcut.getAttribute('aria-pressed')!=='true';
      shortcut.setAttribute('aria-pressed',String(on));
      actions.push(on?'expand':'collapse');
    };
    window.splitActions=()=>({actions,hint:document.querySelector('[role=status]')?.textContent||''});
    window.changeFromHeader=()=>shortcut.click();
    window.restoreSplit=()=>{
      root.before(shortcut);root.remove();
      shortcut.removeAttribute('aria-pressed');
      shortcut.setAttribute('aria-label','Open 对话复盘');
      shortcut.onclick=()=>window.toggle(true);
      window.toggle(false);draft.focus();
    };
    window.dispatchEvent(new PopStateEvent('popstate'));
  };
  window.hostTabs=()=>{
    window.toggle(false);
    const aux=document.createElement('aside');
    aux.dataset.testid='aux-pane-split';
    // Desktop tabs can be plain buttons with no role=tab or tablist.
    aux.innerHTML='<button title="ThreadWarp">ThreadWarp</button>'+
      '<button aria-label="关闭“ThreadWarp”">×</button><button>概览</button>';
    const nested=document.createElement('div');
    nested.setAttribute('role','button');
    nested.setAttribute('aria-pressed','true');
    nested.setAttribute('title','ThreadWarp');
    nested.innerHTML='<span>ThreadWarp</span><button aria-label="Close ThreadWarp" hidden></button>';
    const reply=document.createElement('div');
    reply.dataset.testid='conversation-view';
    reply.innerHTML='<button title="ThreadWarp">对话复盘</button>'+
      '<a href="#reply"><span role="button" title="ThreadWarp" aria-pressed="true">对话复盘</span></a>'+
      '<div data-testid="agent-response"><button title="ThreadWarp">对话复盘</button></div>';
    const actions=[];
    const trap=event=>{event.preventDefault();actions.push('unexpected');};
    for(const n of [aux,nested,reply])n.onclick=trap;
    shortcut.setAttribute('aria-label','ThreadWarp');
    shortcut.setAttribute('aria-pressed','false');
    shortcut.onclick=()=>{
      const active=shortcut.getAttribute('aria-pressed')!=='true';
      actions.push(active?'expand':'collapse');
      shortcut.setAttribute('aria-pressed',String(active));
      location.search=active?search:'';
      card.style.width=active?'314px':'min(620px,100%)';
      if(active)document.body.append(aux,nested,reply);
      else{aux.remove();nested.remove();reply.remove();}
      window.dispatchEvent(new PopStateEvent('popstate'));
    };
    window.hostActions=()=>({actions,hint:document.querySelector('[role=status]')?.textContent||''});
    const duplicate=shortcut.cloneNode(true);
    duplicate.onclick=trap;
    window.addRealSwitch=()=>shortcut.after(duplicate);
    window.restoreHostTabs=()=>{
      aux.remove();nested.remove();reply.remove();duplicate.remove();
      shortcut.removeAttribute('aria-pressed');
      shortcut.setAttribute('aria-label','Open 对话复盘');
      shortcut.onclick=()=>window.toggle(true);
      window.toggle(false);draft.focus();
    };
  };
  window.mixedBrands=(duplicate=false)=>{
    window.toggle(false);
    state.mistakes=0;
    const area=document.createElement('nav');
    area.innerHTML='<button aria-label="Open ThreadWarp Tools">Other</button>'+
      '<button title="ThreadWarp (Beta)">Other</button>'+
      '<button title="ThreadWarp" aria-label="Open ThreadWarp Tools">Other</button>'+
      '<button aria-label="Open 对话复盘工具">Other</button>'+
      '<button data-tooltip="ThreadWarp+">Other</button>'+
      '<div data-testid="agent-response"><button title="ThreadWarp">ThreadWarp</button></div>'+
      '<div data-testid="subagent-tab-conversation"><button title="ThreadWarp">ThreadWarp</button></div>'+
      '<div data-agy-ext-root="example"><button title="对话复盘">对话复盘</button></div>';
    const trap=()=>state.mistakes++;
    shortcut.setAttribute('aria-label','Open ThreadWarp (⌘⇧R)');
    // A 0.3.4 tab can survive a reload of the newer native toolbar.
    close.setAttribute('aria-label','Close "对话复盘" tab');
    if(duplicate){
      area.insertAdjacentHTML('beforeend','<button aria-label="Open 对话复盘">Open</button>');
      shortcut.setAttribute('aria-pressed','false');
      shortcut.onclick=trap;
    }
    area.querySelectorAll('button').forEach(button=>button.onclick=trap);
    document.body.append(area);
    window.swapBrands=()=>{
      shortcut.setAttribute('aria-label','打开对话复盘');
      close.setAttribute('aria-label','关闭「ThreadWarp」');
    };
    window.restoreBrands=()=>{
      area.remove();
      shortcut.removeAttribute('aria-pressed');
      shortcut.setAttribute('aria-label','Open 对话复盘');
      shortcut.onclick=()=>window.toggle(true);
      close.setAttribute('aria-label','Close "对话复盘" tab');
      window.toggle(true);draft.focus();
    };
  };
  window.hiddenToolbar=(name='对话复盘',duplicate=false)=>{
    window.toggle(false);
    shortcut.style.opacity='0';
    state.mistakes=0;
    const trap=()=>state.mistakes++;
    shortcut.onclick=trap;
    const area=document.createElement('section');
    area.dataset.testid='overview-panel';
    area.innerHTML='<button aria-haspopup="menu" aria-expanded="false" aria-controls="official">Plugins</button>'+
      '<div role="menu"><button role="menuitem">对话复盘</button></div>'+
      '<div role="menu" id="official" hidden><button role="menuitem">对话复盘工具</button>'+
      '<button role="menuitem">ThreadWarp Tools</button>'+
      '<button role="menuitem" aria-label="ThreadWarp">ThreadWarp (Beta)</button>'+
      '<button role="menuitem">'+name+'</button></div>';
    document.body.append(area);
    area.querySelectorAll('button').forEach(button=>button.onclick=trap);
    const trigger=area.firstElementChild,menu=area.lastElementChild;
    if(duplicate)menu.insertAdjacentHTML('afterbegin','<button role="menuitem">对话复盘</button>');
    const frame=document.createElement('iframe');
    frame.srcdoc='<p>对话复盘</p>';
    frame.src='plugin://conversation-recap-sidecar--recap_pane/';
    trigger.onclick=()=>{
      trigger.setAttribute('aria-expanded','true');
      menu.hidden=false;
    };
    menu.lastElementChild.onclick=()=>{
      trigger.onclick=trap;
      menu.hidden=true;
      trigger.setAttribute('aria-expanded','false');
      area.append(frame);
    };
    if(duplicate)menu.querySelectorAll('button').forEach(button=>button.onclick=trap);
    window.restoreToolbar=()=>{
      area.remove();
      shortcut.style.opacity='';
      shortcut.onclick=()=>window.toggle(true);
      window.toggle(true);
      draft.focus();
    };
  };
  window.switchAway=()=>{
    location.pathname='/c/different';
    window.dispatchEvent(new PopStateEvent('popstate'));
  };
  window.answerOwner=where=>{
    const answer=panel.querySelector('[data-testid="agent-response"]');
    const text=answer.querySelector('pre');
    delete answer.dataset.cascadeId;
    delete text.dataset.conversationId;
    delete answer.fixtureFiber;
    if(where==='context')answer.fixtureFiber={stateNode:answer,memoizedProps:{cascadeId:otherId}};
    if(where==='response')answer.dataset.cascadeId=otherId;
    if(where==='child')text.dataset.conversationId=otherId;
  };
  window.unknownLayout=()=>{
    const views=[panel,other];
    for(const v of views)v.dataset.testid='unrecognized-layout';
    const row=document.createElement('div');
    row.dataset.testid='user-input-step';row.dataset.stepIndex='0';
    panel.append(row);
    try {return adapter().intentUserStepIndex(row,cid);}
    finally {row.remove();for(const v of views)v.dataset.testid='conversation-view';}
  };
  window.foldMessage=(kind,word)=>{
    const user=kind==='user';
    const box=panel.querySelector(user?'[data-testid=user-message-bubble]':'pre');
    const original=user?turns[1].q:turns[1].a;
    const i=original.indexOf(word);
    for(const el of panel.querySelectorAll('[data-probe]'))el.remove();
    const a=document.createElement('strong'),b=document.createElement('em');
    a.textContent=word.slice(0,1);b.textContent=word.slice(1);
    box.replaceChildren(original.slice(0,i),a,b,original.slice(i+word.length));
    box.style.cssText='font:16px/24px sans-serif;white-space:pre-wrap;margin:0;overflow:hidden;max-height:24px;width:'+(user?34:148)+'px';
    window.expansions=window.strayClicks=0;
    function add(tag,parent=box.parentNode) {
      const el=document.createElement(tag);el.dataset.probe='true';el.textContent='展开';
      el.setAttribute('aria-label','Expand message');
      el.onclick=e=>{e.preventDefault();window.strayClicks++;};
      parent.append(el);return el;
    }
    if(kind==='decoys') {
      add('button',box);
      const link=add('a');link.href='#';link.setAttribute('role','button');
      add('span');
      add('button').dataset.testid='tool-action';
      add('button').setAttribute('aria-controls','other-message');
      add('button').disabled=true;
    } else if(kind!=='clipped') {
      const button=add('button');
      if(kind==='fragment')box.textContent=original.slice(0,i);
      if(user) {
        button.removeAttribute('aria-label');
        button.setAttribute('data-agy-original-aria-label','展开消息');
      }
      button.onclick=()=>{
        if(kind==='fragment')box.textContent=original;
        window.expansions++;box.style.maxHeight='none';button.remove();
      };
    }
    return box.scrollHeight>box.clientHeight;
  };
  window.foldQuestion=kind=>{
    const step=panel.querySelector('[data-testid=user-input-step]');
    const field=document.createElement('div'),original=turns[2].q;
    field.dataset.testid='user-message-bubble';
    field.textContent=kind==='preview'?original.slice(0,42)+'…':original;
    field.style.whiteSpace='pre-wrap';
    const target=kind==='outer'?document.createElement('div'):field;
    if(target!==field)target.append(field);
    step.replaceChildren(target);
    if(kind!=='preview')Object.assign(target.style,{maxHeight:'42px',overflow:'hidden'});
    window.expansions=window.strayClicks=0;
    const trap=e=>{e.preventDefault();window.strayClicks++;};
    target.setAttribute(kind==='outer'?'data-agy-original-aria-label':'aria-label','展开消息');
    target.onclick=trap;
    if(kind==='decoys') {
      target.removeAttribute('aria-label');
      for(const tag of ['span','a','button']) {
        const child=document.createElement(tag);
        child.setAttribute('aria-label','展开消息');child.textContent='展开消息';
        if(tag==='a')child.href='#';
        if(tag==='button')child.dataset.testid='tool-action';
        child.onclick=trap;
        field.append(child);
      }
    } else if(kind==='conflict') {
      const button=document.createElement('button');
      button.setAttribute('aria-label','Expand message');button.textContent='展开';button.onclick=trap;
      step.append(button);
    } else if(kind==='foreign') {
      field.fixtureFiber={stateNode:field,memoizedProps:{cascadeId:otherId}};
    } else {
      target.onclick=()=>{
        window.expansions++;
        target.style.maxHeight='none';
        field.textContent=original;
      };
    }
    return kind==='preview'?!field.textContent.includes('侧边栏'):target.scrollHeight>target.clientHeight;
  };
  // 2.43.1 clips the focusable content, not the wider bubble. After opening
  // it becomes a second scrollport. A non-empty selection suppresses clicks.
  window.foldContent=kind=>{
    render(2);
    const step=panel.querySelector('[data-testid=user-input-step]');
    step.innerHTML='<h3>您说</h3><div class="agy-user-bubble-frame">'+
      '<div class="agy-user-bubble overflow-hidden" data-testid="user-message-bubble" style="overflow:hidden">'+
      '<div data-testid="user-message-content" tabindex="0"><div></div></div>'+
      '<span aria-hidden="true">⌄</span></div></div>';
    const frame=step.lastElementChild,field=frame.firstChild,content=field.firstChild;
    const label=kind==='title'?'title':kind==='original'?'data-agy-original-aria-label':'aria-label';
    content.setAttribute(label,kind==='title'?'Expand message':'展开消息');
    content.style.cssText='white-space:pre-wrap;font:16px/24px sans-serif;cursor:pointer;max-height:9em;overflow:hidden;mask-image:linear-gradient(to bottom,black 85%,transparent 100%)';
    content.firstChild.textContent=turns[2].q;
    if(kind==='link'){
      const link=document.createElement('a');link.href='#';frame.replaceWith(link);link.append(frame);
    }
    if(kind==='nested'){
      const wrap=document.createElement('div');content.replaceWith(wrap);wrap.append(content);
    }
    if(kind==='unmarked')content.removeAttribute('data-testid');
    if(kind==='foreign')content.fixtureFiber={stateNode:content,memoizedProps:{cascadeId:otherId}};
    if(kind==='duplicate'){
      const copy=content.cloneNode(false);copy.setAttribute('aria-hidden','true');field.append(copy);
    }
    if(kind==='inactive')content.tabIndex=-1;
    if(kind==='disabled')content.setAttribute('aria-disabled','true');
    if(kind==='editor')frame.setAttribute('role','textbox');
    if(kind==='conflict')content.title='删除消息';
    if(kind==='button')content.setAttribute('role','button');
    if(kind==='tool')content.firstChild.dataset.testid='tool-action';
    if(kind==='code'||kind==='a')content.append(document.createElement(kind));
    const selection=document.getSelection();
    if(kind==='selection')selection.selectAllChildren(step.firstChild);
    let keys=0,clicks=0;
    const active=document.activeElement;
    window.expansions=window.strayClicks=0;
    step.onclick=step.onkeydown=e=>{
      e.preventDefault();
      if(e.target!==content||!['native','selection','title','original'].includes(kind))return void window.strayClicks++;
      if(e.type==='click'){
        clicks++;
        if(!selection.isCollapsed)return;
      }else if(e.key==='Enter')keys++;
      else return void window.strayClicks++;
      window.expansions++;
      // Some installations keep a translated control's original label.
      if(kind!=='original')content.removeAttribute(label);
      Object.assign(content.style,{maxHeight:'40vh',overflowY:'auto',maskImage:'none'});
    };
    panel.scrollTop=0;
    window.contentInfo=()=>({keys,clicks,selection:selection.toString(),active:document.activeElement===active,
      inside:content.scrollTop,outside:panel.scrollTop,root:field.scrollTop,open:getComputedStyle(content).overflowY==='auto',
      unchanged:!state.sent&&draft.value==='草稿保留'});
    window.resetScroll=()=>{content.scrollTop=0;panel.scrollTop=0;};
    return field.scrollHeight===field.clientHeight&&content.scrollHeight>content.clientHeight+1000;
  };
  window.checkWord=(word,user=false)=>{
    const box=panel.querySelector(user?'[data-testid=user-message-bubble]':'pre');
    const mark=CSS.highlights.get('recap-source'),range=mark?.values().next().value;
    const walker=document.createTreeWalker(box,NodeFilter.SHOW_TEXT);
    const start=box.textContent.indexOf(word),points=[];
    let pos=0;
    for(let n;(n=walker.nextNode());)for(let j=0;j<n.length;j++,pos++) {
      if(pos<start||pos>=start+word.length)continue;
      const letter=document.createRange();letter.setStart(n,j);letter.setEnd(n,j+1);
      const r=letter.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      points.push({seen:!!r.width&&!!r.height&&document.elementFromPoint(x,y)===n.parentElement,
        marked:!!mark&&range.comparePoint(n,j)===0&&range.comparePoint(n,j+1)===0&&
          (!CSS.highlights.highlightsFromPoint||CSS.highlights.highlightsFromPoint(x,y).some(h=>h.highlight===mark))});
    }
    return {visible:points.length===word.length&&points.every(p=>p.seen&&p.marked),
      anySeen:points.some(p=>p.seen),registered:!!mark,quote:range?.toString(),
      x:box.scrollLeft,y:panel.scrollTop,clipped:box.clientHeight<box.scrollHeight,
      clicks:window.expansions,stray:window.strayClicks};
  };
  window.read=()=>{
    const range=CSS.highlights.get('recap-source')?.values().next().value;
    return {text:range?.toString(),inside:!!range&&panel.contains(range.startContainer),
      visible:!!range&&Array.from(range.getClientRects()).some(r=>panel.contains(document.elementFromPoint(r.left+2,r.top+r.height/2))),
      y:panel.scrollTop,x:panel.querySelector('pre').scrollLeft,...state};
  };
  window.detach=mount(location)(adapter(),request);
  // Keep the same request sequence and IPC binding across the second layout.
  // Model reads still pass through the real socket on every transition.
  window.mountAux=(first,second,third)=>{
    location.pathname='/c/'+first+'/';
    location.search=search;
    document.body.innerHTML='<main data-testid="conversation-view"></main>'+
      '<form class="surface-composer-card"><textarea>保留草稿</textarea><div style="display:flex">'+
      '<button type="button" data-testid="model-selector-trigger">Gemini Neon (High)</button></div></form>'+
      '<aside data-testid="aux-pane-split"><div role="tablist">'+
      '<div id="recap-tab" role="tab" aria-controls="recap-body" aria-selected="true">'+
      '<span>对话复盘</span><button aria-label="关闭‘对话复盘’">×</button></div>'+
      '<div id="other-tab" role="tab" aria-selected="false">概览</div></div>'+
      '<section id="recap-body" role="tabpanel" aria-labelledby="recap-tab">'+
      '<iframe srcdoc="<p>对话复盘</p>"></iframe></section></aside>';
    const q=s=>document.querySelector(s);
    const item=q('#recap-tab'),body=q('#recap-body'),other=q('#other-tab');
    const btn=q('aside button'),frame=q('iframe');
    const toolbar=document.createElement('button');
    toolbar.setAttribute('aria-label','对话复盘');
    toolbar.textContent='对话复盘';
    let unwanted=0;
    btn.onclick=toolbar.onclick=()=>unwanted++;
    q('form').onsubmit=e=>{e.preventDefault();unwanted++;};
    const notify=()=>window.dispatchEvent(new PopStateEvent('popstate'));
    // A native child view has no iframe. The tab and its controlled panel
    // remain visible even when the hover-only close button has no layout.
    const aside=q('aside'),title=q('#recap-tab span'),main=q('main');
    const native=()=>{
      btn.hidden=true;
      aside.hidden=false;
      aside.dataset.testid='aux-pane-split';
      title.textContent='对话复盘';
      body.setAttribute('aria-labelledby',item.id);
      body.replaceChildren('原文 · 第 1 轮');
    };
    window.auxChange={
      switchChat(){
        location.pathname='/c/'+second+'/';location.search='';
        q('[data-testid=model-selector-trigger]').textContent='Gemini Neon (Low)';
        notify();
      },
      hiddenClose(){
        native();
        main.dataset.cascadeId=second;
        main.style.cssText='width:420px;height:190px;overflow:auto';
        main.innerHTML='<div style="height:900px"></div>'+
          '<div data-testid="user-input-step"><div data-testid="user-message-bubble"></div></div>'+
          '<div data-testid="agent-response"><p data-markdown-root></p></div><div style="height:700px"></div>';
        q('[data-testid=user-input-step]').dataset.stepIndex=turns[0].step;
        q('[data-testid=user-message-bubble]').textContent=turns[0].q;
        q('[data-markdown-root]').textContent=turns[0].a;
      },
      native,
      foreignPanel(){body.setAttribute('aria-labelledby',other.id);},
      collapsedParent(){aside.hidden=true;},
      similarTitle(){title.textContent='对话复盘工具';},
      newTitle(){title.textContent='ThreadWarp';},
      similarNewTitle(){title.textContent='ThreadWarp Tools';},
      outsideAux(){aside.dataset.testid='overview-panel';},
      restoreClose(){
        btn.hidden=false;body.replaceChildren(frame);
        main.replaceChildren();main.removeAttribute('style');delete main.dataset.cascadeId;
      },
      transparent(){location.search=search;btn.style.opacity='0';notify();},
      opaque(){btn.style.opacity='1';},
      overview(){
        item.setAttribute('aria-selected','false');
        other.setAttribute('aria-selected','true');
        body.hidden=true;
      },
      official(){
        // A native toolbar toggle and a hover-only Close affordance. No
        // active tab or iframe URL is available to decide on their behalf.
        item.removeAttribute('aria-selected');
        item.removeAttribute('aria-controls');
        other.remove();body.remove();
        btn.style.opacity='0';
        toolbar.setAttribute('aria-pressed','true');
        document.body.prepend(toolbar);
      },
      collapsed(){toolbar.setAttribute('aria-pressed','false');},
      expanded(){toolbar.setAttribute('aria-pressed','true');},
      // SPA pushState/replaceState doesn't dispatch popstate. No mutation,
      // focus event or resize can rescue the listener in this case.
      silentRoute(){location.pathname='/c/'+third+'/';},
      beforeFrame(){
        location.search='';toolbar.remove();item.parentElement.remove();
        body.removeAttribute('aria-labelledby');
        body.hidden=false;q('aside').append(body);
      },
      frameOnly(){frame.src='plugin://conversation-recap-sidecar--recap_pane/';},
    };
    window.detach=mount(location)(adapter(),request);
    window.auxState=()=>{
      const entry=q('[data-testid=recap-composer]');
      return {title:entry?.title,pressed:entry?.getAttribute('aria-pressed'),pane:window.detach.pane(),
        query:location.search===search,draft:q('textarea').value,unwanted};
    };
  };
}

// Keep the 35 second deadline per profile. Nested question scrollports run
// separately from the composer and the inactive tab's full socket timeouts.
async function run(profile) {
  const primary=profile==='composer';
  const app=resolveTestShell();
  const {navigationAddress,jumpAtSource:sendJump}=await import('../plugin/bridge/navigation.mjs');
  const {createRecapReceiver}=await import('../plugin/bridge/receiver.mjs');
  const {createTurnAdapter}=await import('../plugin/bridge/turns.mjs');
  const {attachRecap}=await import('../plugin/bridge/desktop.mjs');
  const {navigateToAnchor:sendAnchor,promptForJump}=await import('../plugin/sidecars/recap_pane/lib/intelligence.mjs');
  // A timeout can interrupt a live request. Close this profile's sockets
  // before removing its private directory, without affecting the other run.
  const stop=new AbortController();
  const jumpAtSource=(root,id,job)=>sendJump(root,id,job,stop.signal);
  const navigateToAnchor=(data,root,anchor)=>sendAnchor(data,root,anchor,stop.signal);
  const {parseTranscriptText}=await import('../plugin/sidecars/recap_pane/lib/transcript.mjs');
  const {buildVerifiedAnchor}=await import('../plugin/sidecars/recap_pane/lib/anchor.mjs');
  const {testRows}=await import('./recap-cases.mjs');
  const {selectModel,parseModels,agyStats}=await import('../plugin/sidecars/recap_pane/lib/agy.mjs');
  const cid=randomUUID(), rows=structuredClone(testRows);
  rows[1].content='列内容'.repeat(100)+rows[1].content;
  rows[4].content=rows[4].content.replace('侧边栏','列表明细\n'.repeat(80)+'侧边栏');
  const parsed=parseTranscriptText(rows.map(r=>JSON.stringify(r)).join('\n'),{conversationId:cid});
  const turns=parsed.turns.map(t=>({q:t.userBlocks[0].text,a:t.aiBlocks[0].text,step:t.userBlocks[0].stepIndex}));
  const repeated=parsed.turns[0];
  assert.deepEqual(promptForJump([...parsed.turns,{userBlocks:[{text:turns[0].q+'补充'}]}],repeated),{prompt:'',promptUnique:false});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'recap-navigation-'));
  const sockets=navigationAddress(dir,cid,'01234567').dir;
  const receive=createRecapReceiver(navigationAddress);
  const {chrome,proc}=startChrome(app,path.join(dir,'profile'));
  let ended=false,timer;
  async function exercise(){
    if(primary) {
      const next={method:'recap.next',conversationId:cid};
      // Exercise a newly armed watcher before each request. Rapidly creating
      // and unlinking sockets can coalesce macOS directory notifications.
      const seen=new Set();
      for(let i=0;i<96;i++){
        const listening=receive(dir,'burst',next);
        await delay(1);
        const answer=jumpAtSource(dir,cid,{op:'model'});
        const first=await Promise.race([listening,answer]);
        assert(first.job?.op==='model','Unix 套接字读取在第 '+(i+1)+' 次超时 '+JSON.stringify(first));
        const {nonce}=first.job;
        assert(!seen.has(nonce));
        seen.add(nonce);
        const model='test-'+i;
        assert((await receive(dir,'burst',{method:'recap.ack',nonce,level:'model',model})).ok);
        assert.deepEqual(await answer,{ok:true,model});
      }
      assert.deepEqual(fs.readdirSync(sockets),[]);
      console.log('✓ 96 次连续真实 Unix 请求，逐条核对唯一回执，残留 0');
      const old=receive(dir,'old',next);
      const result=jumpAtSource(dir,cid,{op:'jump',step:0,speaker:'assistant',quote:'版本'});
      const {job}=await old;
      const pending=receive(dir,'main',next);
      const drop={method:'recap.release',nonce:job.nonce};
      assert(!(await receive(dir,'other',drop)).ok);
      assert((await receive(dir,'old',drop)).ok);
      const retry=await pending;
      assert.equal(retry.job?.nonce,job.nonce);
      const ack={method:'recap.ack',nonce:job.nonce,level:'missing'};
      assert(!(await receive(dir,'old',ack)).ok);
      assert((await receive(dir,'main',ack)).ok);
      assert(!(await result).ok);
      console.log('✓ 旧窗口交接、异窗释放与过期回执拒绝');
    }
    const {targetId}=await chrome.send('Target.createTarget',{url:'about:blank'});
    const {sessionId:sid}=await chrome.send('Target.attachToTarget',{targetId,flatten:true});
    await chrome.send('Page.enable',{},sid);
    await chrome.send('Page.bringToFront',{},sid);
    await chrome.send('Emulation.setDeviceMetricsOverride',{width:850,height:760,deviceScaleFactor:1,mobile:false},sid);
    const js=async expression=>{
      const answer=await chrome.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},sid);
      if(answer.exceptionDetails) throw Error(answer.exceptionDetails.exception?.description||answer.exceptionDetails.text);
      return answer.result.value;
    };
    const wait=async expr=>{
      for(let i=0;i<120;i++){
        if(await js(expr))return;
        await delay(30);
      }
      const diagnostics=await js('({visible:document.visibilityState,ready:document.readyState,buttons:document.querySelectorAll("button").length,entry:window.composerInfo?.(),requests:typeof window.ipc})');
      throw Error('Browser condition not met: '+expr+' '+JSON.stringify({diagnostics,errors}));
    };
    const errors=[];
    let listening='';
    chrome.on(sid+':Runtime.exceptionThrown',e=>errors.push(e.exceptionDetails.text));
    chrome.on(sid+':Runtime.bindingCalled',async ({payload})=>{
      const {key,...req}=JSON.parse(payload);
      if(req.method==='recap.status'&&typeof req.conversationId==='string')listening=req.conversationId;
      const reply=req.method==='recap.status'?{ok:true,enabled:true}:await receive(dir,'renderer',req);
      if(!ended) await js('reply('+key+','+JSON.stringify(reply)+')');
    });
    await chrome.send('Runtime.enable',{},sid);
    await chrome.send('Runtime.addBinding',{name:'ipc'},sid);
    await js('('+fixture+')('+JSON.stringify(cid)+','+JSON.stringify(randomUUID())+','+JSON.stringify(turns)+','+createTurnAdapter+',location=>('+attachRecap+'))');
    await wait('composerInfo()?.pressed==="true"');
    if(profile==='content'){
      const word='侧边栏怎么改的',anchor=buildVerifiedAnchor(3,'user',parsed.turns[2].userBlocks[0],word);
      const inspect='checkWord('+JSON.stringify(word)+',true)';
      const accepted=['native','selection','title','original'];
      const rejected=['link','nested','unmarked','foreign','duplicate','inactive','disabled','editor','conflict','button','tool','code','a'];
      for(const kind of [...accepted,...rejected]){
        assert(await js('foldContent('+JSON.stringify(kind)+')'),kind);
        const open=accepted.includes(kind);
        for(let pass=0;pass<(open?2:1);pass++){
          if(pass)await js('resetScroll()');
          assert(!(await js(inspect)).anySeen,kind);
          const result=await navigateToAnchor(parsed,dir,{...anchor,keyword:word});
          const target=await js(inspect),info=await js('contentInfo()');
          const detail=kind+' '+JSON.stringify({result,target,info});
          assert.equal(result.level,open?'quote':'message',detail);
          assert(target.stray===0&&info.root===0&&info.active&&info.unchanged,detail);
          assert.equal(info.selection,kind==='selection'?'您说':'',detail);
          assert.equal(info.keys,Number(kind==='selection'),detail);
          assert.equal(info.clicks,Number(open&&kind!=='selection'),detail);
          if(open){
            assert(info.open&&info.inside>1000&&info.outside>800&&target.visible&&
              target.clicks===1&&target.quote===word,detail);
          }else{
            assert(!target.registered&&!target.anySeen&&!target.clicks&&!info.open&&!info.inside,detail);
          }
        }
      }
      await js('detach()');
      assert.deepEqual(errors,[]);
      assert.equal(agyStats.requests,0);
      console.log('✓ 原生提问内容区只展开一次，保留选区与草稿，两次均滚动内外两层并逐字高亮，拒绝链接和伪造控件');
      return;
    }
    const models=parseModels('model-xh\tGemini Neon (XHigh)\nmodel-h\tGemini Neon (High)\nmodel-l\tGemini Neon (Low)');
    const live=async ()=>{
      const answer=await jumpAtSource(dir,cid,{op:'model'});
      assert(answer.ok && answer.model,JSON.stringify(answer));
      return selectModel(models,'follow',answer.model).id;
    };
    assert.equal(await live(),'model-xh');
    if(primary) {
      await js('modelLabel("Gemini Neon（高）","Gemini Neon (High)")');
      assert.equal(await live(),'model-h');
      await js('modelLabel("","Gemini Neon (XHigh)")');
      assert.equal(await live(),'model-xh');
      await js('modelLabel("Gemini Neon（非常に高い）","Gemini Neon (XHigh)")');
      assert.equal(await live(),'model-xh');
      await js('modelLabel("Gemini Neon（低い）","Gemini Neon (XHigh)")');
      assert.equal(await live(),'model-l');
      await js('modelLabel("Gemini Neon（低い）","Gemini Neon (XHigh)","Current model: Gemini Neon (XHigh)")');
      assert.equal(await live(),'model-l');
      for (const text of ['Gemini Neon (Très faible)','Gemini Neon (High + tools)','Gemini 2.5 (Low)']) {
        const stale=text.includes('2.5')?'Gemini 25 (Low)':'Gemini Neon (XHigh)';
        await js('modelLabel('+JSON.stringify(text)+','+JSON.stringify(stale)+')');
        const answer=await jumpAtSource(dir,cid,{op:'model'});
        assert(answer.ok);assert.equal(answer.model,text);
        assert.throws(()=>selectModel(models,'follow',answer.model),/手动指定/);
      }
      console.log('✓ 日语低档覆盖过期 XHigh，未知档位和不同版本号拒绝套用旧档位');
      await js('modelLabel("Gemini Neon","Gemini Neon (High)")');
      assert.equal(await live(),'model-h');
      await js('modelLabel("Gemini Neon","Gemini Neon (High)","Current model: Gemini Neon (Low)")');
      assert.equal(await live(),'model-l');
      await js('modelLabel("Gemini Neon (XHigh)","Gemini Neon (High)")');
      assert.equal(await live(),'model-xh');
      await js('modelLabel("Gemini Neon (High)","Gemini Neon (XHigh)")');
      assert.equal(await live(),'model-h');
      assert.equal(agyStats.requests,0);
      console.log('✓ 分屏模型选择器、中英文档位和日语控件、纯图标回读、模型请求 0');
      async function layout(width) {
        await chrome.send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:false},sid);
        await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
        const box=await js('composerInfo()');
        assert(box && box.count===1 && box.visible && box.fits && box.separate,JSON.stringify(box));
        assert.equal(box.draft,'草稿保留');
        assert.equal(box.title,box.pressed==='true'?'收起 ThreadWarp':'展开 ThreadWarp');
        assert.equal(box.accessible,'ThreadWarp');
        assert.equal(box.content,'ThreadWarp');
        assert.equal(box.iconCount,1);assert.equal(box.iconHidden,'true');
        assert.equal(box.iconPath,'M2.5 6.6 6.8 17.7 11.5 7.2 15.8 17.7 21 4.8M16.8 5.5 21 4.8 21.7 9');
        assert(box.iconWidth>=16,'宽窄布局均须保留清晰图标');
        if(box.compact){
          assert.equal(box.text,'');assert.equal(box.labelWidth,0);
          assert(box.width>=27&&box.width<=34,'紧凑按钮只保留图标和完整悬停提示');
        }else{
          assert.equal(box.text,'ThreadWarp');
          assert(box.labelWidth>55&&box.width>=box.labelWidth+box.iconWidth,'宽布局文字必须完整可见');
        }
        return box;
      }
      const clickComposer=async width=>{
        const {x,y}=await layout(width);
        for(const type of ['mousePressed','mouseReleased']) {
          await chrome.send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1},sid);
        }
      };
      await clickComposer(850);
      await wait('composerInfo()?.pressed==="false"');
      assert((await js('composerInfo()')).focused);
      await js('splitToolbar()');
      await layout(850);
      assert.equal(await js('composerInfo().pressed'),'false','折叠后不能把仍在的关闭按钮当成开关');
      await clickComposer(850);
      await wait('composerInfo()?.pressed==="true"');
      assert.equal(await live(),'model-h');
      await js('changeFromHeader()');
      await wait('composerInfo()?.pressed==="false"');
      await js('changeFromHeader()');
      await wait('composerInfo()?.pressed==="true"');
      await clickComposer(850);
      await wait('composerInfo()?.pressed==="false"');
      assert.deepEqual(await js('splitActions()'),{actions:['expand','collapse','expand','collapse'],hint:''});
      assert.equal(await js('state.sent'),0);
      await js('restoreSplit()');
      console.log('✓ 辅助分栏包住主区和原生开关，收起保留路由和透明关闭按钮，原生入口与输入框双向同步，未误触同名消息');
      await js('hostTabs()');
      await clickComposer(850);
      await wait('composerInfo()?.pressed==="true" && composerInfo().compact');
      assert.equal(await live(),'model-h');
      await clickComposer(850);
      await wait('composerInfo()?.pressed==="false" || hostActions().hint.includes("多个")');
      assert.deepEqual(await js('hostActions()'),{actions:['expand','collapse'],hint:''});
      await wait('!composerInfo().compact');
      assert.equal(await js('state.sent'),0);
      console.log('✓ 侧栏展开后主栏变窄，普通标签、嵌套关闭按钮、同名历史回复均未误点，原生开关展开和收起各 1 次');
      await js('addRealSwitch()');
      await clickComposer(850);
      await wait('hostActions().hint.includes("多个 ThreadWarp 入口")');
      assert.deepEqual(await js('hostActions().actions'),['expand','collapse']);
      assert.equal(await js('composerInfo().pressed'),'false');
      await js('restoreHostTabs()');
      console.log('✓ 真实 aria-pressed 开关出现两个，未点击任何一个');
      await js('delayedNative()');
      await clickComposer(850);
      await wait('nativeState().open && nativeState().routed');
      await delay(3200);
      assert.deepEqual(await js('nativeState()'),{actions:['native'],open:true,routed:true},
        '原生按钮打开后不得再点击概览、辅助栏或其他控件');
      assert(await js('document.querySelector("[role=status]")?.textContent.includes("尚未确认")'));
      assert.equal(await js('state.sent'),0);
      await js('restoreNative()');
      console.log('✓ 原生面板已出现但尚未确认展开，等待 3.2 秒仍保持打开，原生点击 1 次、其他点击 0 次');
      assert((await layout(330)).compact,'330 像素切换紧凑按钮');
      await clickComposer(330);
      await wait('composerInfo()?.pressed==="true"');
      assert((await js('composerInfo()')).focused);
      assert(!(await layout(850)).compact);
      assert.equal(await js('state.sent'),0);
      console.log('✓ 850 与 330 像素真实点击、ThreadWarp 全名与紧凑单图标、开关提示、焦点和草稿保留、没有提交表单');
      await js('mixedBrands()');
      await wait('composerInfo()?.pressed==="false"');
      for(const mode of ['new','legacy']){
        if(mode==='legacy')await js('swapBrands()');
        await clickComposer(850);await wait('composerInfo()?.pressed==="true"');
        assert.equal(await live(),'model-h');
        await clickComposer(330);await wait('composerInfo()?.pressed==="false"');
        assert.equal(await js('state.mistakes'),0);
        assert.equal(await js('state.sent'),0);
      }
      await js('restoreBrands();mixedBrands(true)');
      await clickComposer(850);
      await wait('document.querySelector("[role=status]")?.textContent.includes("ThreadWarp") && document.querySelector("[role=status]")?.textContent.includes("多个")');
      assert.equal(await js('state.mistakes'),0);
      assert.equal(await js('composerInfo().pressed'),'false');
      await js('restoreBrands()');
      console.log('✓ 新旧原生品牌交叉开关与模型读取，相似标题和第三方内容不匹配，双入口并存拒绝误点');
      for(const name of ['对话复盘','ThreadWarp']){
        await js('hiddenToolbar('+JSON.stringify(name)+')');
        await wait('composerInfo()?.pressed==="false"');
        await clickComposer(850);
        await wait('composerInfo()?.pressed==="true" && document.querySelector("iframe")');
        await clickComposer(850);
        await wait('document.querySelector("[role=status]")?.textContent.includes("手动关闭")');
        assert.equal(await js('state.mistakes'),0);
        assert.equal(await js('state.sent'),0);
        await js('restoreToolbar()');
        await wait('composerInfo()?.pressed==="true"');
      }
      await js('hiddenToolbar("ThreadWarp",true)');
      await wait('composerInfo()?.pressed==="false"');
      await clickComposer(850);
      await wait('document.querySelector("[role=status]")?.textContent.includes("多个 ThreadWarp 菜单项")');
      assert.equal(await js('state.mistakes'),0);
      assert.equal(await js('state.sent'),0);
      await js('restoreToolbar()');
      await wait('composerInfo()?.pressed==="true"');
      console.log('✓ 隐藏工具栏时使用官方插件菜单，排除同名干扰和相似项，重复菜单或缺少关闭控件时明确提示');
      await js('wideModel(true)');
      const crowded=await layout(458);
      assert(crowded.compact&&!crowded.docked,'模型名称较长时先缩为图标，保留发送键');
      await js('wideModel(false)');
      assert(!(await layout(850)).compact);
      console.log('✓ 窗口尚宽但模型行空间不足时显示单图标，发送键可见，恢复后显示品牌全名');
      await js('limitSpace(true)');
      assert((await layout(330)).docked,'模型行放不下时按钮应移到输入卡片的独立位置');
      assert.equal(await js('remounts()'),0,'空间不足时不得连续重新挂载');
      await js('limitSpace(false)');
      assert(!(await layout(850)).docked);
      assert.equal(await js('remounts()'),0);
      console.log('✓ 空间不足时独立显示、恢复原位、两种布局各连续 10 帧重复挂载 0 次');
      await js('showInput(false)');
      await wait('document.querySelector("[data-testid=recap-open]")?.getAttribute("aria-pressed")==="true"');
      assert.deepEqual(await js('(()=>{const b=document.querySelector("[data-testid=recap-open]");return [b.innerText,b.getAttribute("aria-label"),b.title];})()'),
        ['ThreadWarp','ThreadWarp','收起 ThreadWarp']);
      assert.equal(await js('document.querySelectorAll("[data-testid=recap-composer]").length'),0);
      await js('showInput(true)');
      await wait('composerInfo()?.pressed==="true"');
      await layout(850);
      assert.equal(await js('document.querySelectorAll("[data-testid=recap-open]").length'),0,
        '输入框恢复后，侧边栏中不得继续挂载重复入口');
      console.log('✓ 输入框临时卸载时出现备用按钮、恢复后仅剩输入框入口');
    }
    const jump=(i,speaker,text)=>{
      const turn=parsed.turns[i];
      const block=speaker==='user'?turn.userBlocks[0]:turn.aiBlocks[0];
      const anchor=buildVerifiedAnchor(turn.turnIndex,speaker,block,text);
      assert(anchor);
      return navigateToAnchor(parsed,dir,anchor);
    };
    if(primary) {
      async function check(i,speaker,text) {
        const res=await jump(i,speaker,text);
        assert.equal(res.level,'quote',JSON.stringify(res));
        const s=await js('read()');
        assert.equal(s.text,text);assert(s.inside&&s.visible&&s.y>0,JSON.stringify(s));
        return s;
      }
      const first=await check(0,'assistant','核对过提交记录');
      assert(first.remounted && first.x>0);
      assert.deepEqual(first.loaded,[0]);
      console.log('✓ 仅挂载回复时跳转首轮、排除分屏同名消息和子代理、横纵滚动、渲染替换后再次高亮',first.x,first.y);
      for(const part of ['response','child','context']){
        await js('answerOwner('+JSON.stringify(part)+')');
        const foreign=await jump(0,'assistant','核对过提交记录');
        assert.equal(foreign.level,'turn','必须拒绝同一视图内其他会话的回复片段 '+part);
        assert(!await js('CSS.highlights.has("recap-source")'));
      }
      await js('answerOwner("")');
      await check(0,'assistant','核对过提交记录');
      const focus='核对过提交记录',full=parsed.turns[0].aiBlocks[0];
      const whole={...buildVerifiedAnchor(1,'assistant',full,full.text),keyword:focus};
      for(const vertical of [false,true]){
        if(vertical)await js('document.querySelector("main pre").style.cssText="white-space:pre-wrap;width:145px;font:15px/21px sans-serif"');
        else await js('document.querySelector("main pre").scrollLeft=0');
        const result=await navigateToAnchor(parsed,dir,whole);
        const target=await js('checkWord('+JSON.stringify(focus)+')');
        assert.equal(result.level,'quote',JSON.stringify(result));
        assert(target.visible&&target.quote===full.text&&(vertical?target.y>1400:target.x>1000),JSON.stringify(target));
      }
      console.log('✓ 横向代码与高于视口的整段原文，完整高亮且选中词的每个字均在视口内');
      await js('modelLabel("","Gemini Neon (High)","モデルを選択",true)');
      const foreignModel=await jumpAtSource(dir,cid,{op:'model'});
      assert(foreignModel.ok && foreignModel.model==='','禁止使用另一会话的图标按钮模型上下文');
      await js('modelLabel("Gemini Neon (High)","Gemini Neon (High)")');
      assert.equal(await js('unknownLayout()'),null,'没有主视图和归属信息时不得信任步号');
      console.log('✓ 同一视图内错误会话的回复容器和正文均不高亮，恢复正确归属后可定位原句');
      await js('toggle(false)');
      await wait('!CSS.highlights.has("recap-source")');
      await js('toggle(true)');
      await wait('composerInfo()?.pressed==="true"');
      await check(1,'assistant','生产环境尚未验证');
      console.log('✓ 快速关闭再打开、无步号时唯一提问匹配');
      const {RecapCache}=await import('../plugin/sidecars/recap_pane/lib/analyzer.mjs');
      const pair=new RecapCache().analyze(parsed).turnSummaries[1].localPairs[0];
      for(const kind of ['clipped','decoys','assistant','user']){
        const user=kind==='user';
        const {anchor,label}=user?pair.user.links.find(l=>l.label==='索引'):pair.ai.links.find(l=>l.label==='中位耗时');
        const inspect='checkWord('+JSON.stringify(label)+','+user+')';
        assert(await js('foldMessage('+JSON.stringify(kind)+','+JSON.stringify(label)+')'));
        assert(!(await js(inspect)).anySeen,'先验证关键词完全藏在折叠区');
        const result=await navigateToAnchor(parsed,dir,{...anchor,keyword:label});
        const target=await js(inspect);
        assert.equal(target.stray,0);
        if(kind==='clipped'||kind==='decoys') {
          assert.equal(result.level,'message',JSON.stringify(result));
          assert(!target.registered&&!target.anySeen&&target.clipped&&!target.clicks,JSON.stringify(target));
        } else {
          assert.equal(result.level,'quote',JSON.stringify(result));
          assert(target.visible&&target.quote===anchor.exactQuote&&!target.clipped&&target.clicks===1,JSON.stringify(target));
        }
      }
      assert(!(await navigateToAnchor(parsed,dir,{...pair.ai.links[0].anchor,keyword:'导出功能'})).ok);
      assert(!(await navigateToAnchor(parsed,dir,{...whole,keyword:full.text.slice(0,81)})).ok);
      console.log('✓ 折叠答复与提问只点同一条消息的原生展开按钮，拆分词逐字可见，不可展开只标消息，不点正文、工具或链接');
      const tail='60 毫秒',cut=pair.ai.links.find(l=>l.label==='中位耗时').anchor;
      assert(await js('foldMessage("fragment",'+JSON.stringify(tail)+')'));
      assert(!(await js('document.querySelector("main pre").textContent')).includes(tail));
      const revealed=await navigateToAnchor(parsed,dir,{...cut,keyword:tail});
      const suffix=await js('checkWord('+JSON.stringify(tail)+')');
      assert.equal(revealed.level,'quote',JSON.stringify(revealed));
      assert(suffix.visible&&suffix.quote===cut.exactQuote&&suffix.clicks===1&&!suffix.stray,JSON.stringify(suffix));
      console.log('✓ 截短的消息原本不含关键词，单次展开后重新核对整句和关键词');
      await check(2,'user','侧边栏怎么改的');
      console.log('✓ 自动展开、超长用户提问末尾可见');
      await js('document.body.insertAdjacentHTML("beforeend",\'<div style="position:fixed;inset:0;background:white;z-index:100"></div>\')');
      const covered=await jump(2,'user','侧边栏怎么改的');
      assert(!covered.ok && !await js('CSS.highlights.has("recap-source")'));
      console.log('✓ 遮挡时禁止成功回执');
      await js('document.body.lastElementChild.remove()');
      const word='侧边栏怎么改的',question=buildVerifiedAnchor(3,'user',parsed.turns[2].userBlocks[0],word);
      for(const kind of ['bubble','preview','outer','decoys','conflict','foreign']){
        assert(await js('foldQuestion('+JSON.stringify(kind)+')'),kind);
        for(let pass=0;pass<(kind==='bubble'?2:1);pass++){
          const result=await navigateToAnchor(parsed,dir,{...question,keyword:word});
          const target=await js('checkWord('+JSON.stringify(word)+',true)');
          assert.equal(target.stray,0,kind);
          if(['bubble','preview','outer'].includes(kind)){
            assert.equal(result.level,'quote',kind+' '+JSON.stringify(result));
            assert(target.visible&&target.quote===word&&target.clicks===1,kind+' '+JSON.stringify(target));
          }else{
            assert.equal(result.level,'message',kind+' '+JSON.stringify(result));
            assert(!target.registered&&!target.anySeen&&!target.clicks,kind+' '+JSON.stringify(target));
          }
        }
      }
      console.log('✓ 原生气泡、短预览和外层控件只展开一次，拒绝正文控件、冲突入口和异属气泡');
    }
    const switched=jump(0,'assistant','核对过提交记录');
    await wait('state.loaded.at(-1)===0');
    await js('switchAway()');
    const stale=await switched;
    assert(!stale.ok&&stale.message.includes('切换会话'));
    assert(!await js('CSS.highlights.has("recap-source")'));
    if(primary)console.log('✓ 重复提问禁止文本推断、切换会话取消在途跳转');
    await js('detach()');
    assert.equal(await js('document.querySelectorAll("[data-testid=recap-composer],[data-testid=recap-open]").length'),0);
    const routes=[randomUUID(),randomUUID(),randomUUID()];
    await js('mountAux(...'+JSON.stringify(routes)+')');
    async function aux(step,index,open,query){
      if(step)await js('auxChange.'+step+'()');
      const expected={title:open?'收起 ThreadWarp':'展开 ThreadWarp',pressed:String(open),
        pane:open?routes[index]:'',query,draft:'保留草稿',unwanted:0};
      for(let i=0;i<120 && listening!==expected.pane;i++)await delay(30);
      assert.equal(listening,expected.pane,(step||'initial')+' 的活动订阅归属');
      assert.deepEqual(await js('auxState()'),expected,step||'auxiliary control');
      const answer=await jumpAtSource(dir,routes[index],{op:'model'});
      if(open)assert.deepEqual(answer,{ok:true,model:index?'Gemini Neon (Low)':'Gemini Neon (High)'},step);
      else assert(!answer.ok && !answer.model,step+' 收起时不应接收任何请求');
    }
    await aux('',0,true,true);
    await aux('switchChat',1,true,false);
    await aux('hiddenClose',1,true,false);
    await aux('newTitle',1,true,false);
    const quote='核对过提交记录',turn=parsed.turns[0];
    const anchor=buildVerifiedAnchor(turn.turnIndex,'assistant',turn.aiBlocks[0],quote);
    const located=await navigateToAnchor({...parsed,conversationId:routes[1]},dir,anchor);
    assert.equal(located.level,'quote',JSON.stringify(located));
    assert(await js(`(()=>{
      const hit=CSS.highlights.get("recap-source")?.values().next().value;
      const main=document.querySelector("main");
      return hit?.toString()===${JSON.stringify(quote)} && main.contains(hit.startContainer) && main.scrollTop>0 &&
        [...hit.getClientRects()].some(r=>main.contains(document.elementFromPoint(r.left+1,r.top+r.height/2)));
    })()`),'隐藏关闭按钮时应定位主对话原句');
    if(primary) {
      // Place the actual quote at the scrollport edge regardless of font or
      // line wrapping. Clip the response, not the browser hit-test APIs.
      assert(await js(`(()=>{
        const main=document.querySelector('main'),answer=main.querySelector('[data-testid=agent-response]');
        const hit=CSS.highlights.get('recap-source').values().next().value;
        const line=document.createElement('span');
        line.style.cssText='display:block;text-align:right;white-space:nowrap';
        hit.surroundContents(line);
        main.style.scrollbarWidth='none';
        line.scrollIntoView({block:'center'});
        answer.style.clipPath='inset(0 22px 0 0)';
        const r=line.getBoundingClientRect();
        return document.elementFromPoint(r.right-12,r.top+r.height/2)===main;
      })()`),'测试起点必须确实挡住行尾');
      const retry=navigateToAnchor({...parsed,conversationId:routes[1]},dir,anchor);
      await wait('!CSS.highlights.has("recap-source")');
      await delay(700);
      await js('document.querySelector("main [data-testid=agent-response]").style.clipPath=""');
      assert.equal((await retry).level,'quote');
      assert(await js(`(()=>{
        const mark=CSS.highlights.get('recap-source'),hit=mark?.values().next().value;
        if(hit?.toString()!==${JSON.stringify(quote)})return false;
        const r=hit.getBoundingClientRect(),x=r.right-12,y=r.top+r.height/2;
        return document.elementFromPoint(x,y)===hit.startContainer.parentElement &&
          (!CSS.highlights.highlightsFromPoint||CSS.highlights.highlightsFromPoint(x,y).some(h=>h.highlight===mark));
      })()`),'行尾恢复后必须重新核验同一原句的真实高亮');
      console.log('✓ 贴边文字暂时被遮挡，移除遮挡后重新核验主聊天高亮');
    }
    if(!primary) {
      for(const invalid of ['foreignPanel','collapsedParent','similarTitle','similarNewTitle','outsideAux']){
        await aux(invalid,1,false,false);
        assert(!await js('CSS.highlights.has("recap-source")'),invalid+' 应清除原句高亮');
        await aux('native',1,true,false);
      }
      await aux('restoreClose',1,true,false);
      console.log('✓ 无 tab 路由、iframe 和可见关闭按钮时仍能读取 Low 并定位原句，异属正文、折叠父级、相似标题和非辅助区均拒绝');
      await aux('transparent',1,true,true);
      await aux('opaque',1,true,true);
      await aux('overview',1,false,true);
      console.log('✓ 原生辅助标签跨会话切换，缺少 tab、关闭按钮透明、非活动标签残留路由时的 Unix 收件');
      await aux('official',1,true,true);
      await aux('collapsed',1,false,true);
      await aux('expanded',1,true,true);
      console.log('✓ 官方开关仅改变 aria-pressed，折叠后保留完整 tab 路由仍停止收件，重开恢复');
      await aux('silentRoute',2,true,true);
      await aux('beforeFrame',2,false,false);
      await aux('frameOnly',2,true,false);
      console.log('✓ 无 DOM 变动的 SPA 会话切换及延迟写入 iframe.src 均恢复正确会话收件，未误点按钮');
    }
    await js('detach()');
    assert.equal(await js('document.querySelectorAll("[data-testid=recap-composer],[data-testid=recap-open]").length'),0);
    assert.equal(agyStats.requests,0);
    assert.deepEqual(errors,[]);
  }
  try {
    const timeout=new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Navigation check timed out: '+profile)),35000);
    });
    await Promise.race([exercise(),timeout]);
  } finally {
    ended=true;clearTimeout(timer);stop.abort();
    if(proc.exitCode===null && proc.signalCode===null) {const done=once(proc,'exit');proc.kill();await done;}
    if(!sockets.startsWith(dir)&&!fs.readdirSync(sockets).length) fs.rmdirSync(sockets);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  }
}
Promise.allSettled([run('composer'),run('tabs'),run('content')]).then(results=>{
  for(const result of results)if(result.status==='rejected'){
    console.error(result.reason);process.exitCode=1;
  }
});
