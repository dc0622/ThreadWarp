/**
 * Owned by this sidecar for the life of the local Antigravity window. Both
 * entry points use native UI actions. Never writes to the message editor.
 */
export function attachRecap(adapter, request) {
  const tab = 'sidecar__conversation-recap-sidecar/recap_pane__/';
  const brand = 'ThreadWarp';
  // A native tab may keep its previous title until the next desktop restart.
  // Preserve the installed plugin ID and accept only these exact names.
  const names = [brand,'对话复盘'];
  const isBrand = label => names.includes(label);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.agyExtRoot = 'conversation-recap-sidecar';
  btn.dataset.testid = 'recap-open';
  btn.setAttribute('aria-label', brand);
  btn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M2.5 6.6 6.8 17.7 11.5 7.2 15.8 17.7 21 4.8M16.8 5.5 21 4.8 21.7 9"/></svg><span></span>';
  btn.querySelector('span').textContent=brand;
  const composer=btn.cloneNode(true);
  composer.dataset.testid='recap-composer';
  const notice = document.createElement('div');
  notice.dataset.agyExtRoot = 'conversation-recap-sidecar';
  notice.setAttribute('role', 'status');
  notice.style.cssText = 'position:fixed;top:52px;left:50%;transform:translateX(-50%);z-index:99999;border-radius:14px;background:var(--foreground,#202128);color:var(--background,#fff);padding:10px 18px;font:13px/1.5 -apple-system,sans-serif;pointer-events:none;box-shadow:0 3px 18px #0002';
  const css = document.createElement('style');
  css.textContent = '[data-testid=recap-open]{display:flex;width:100%;align-items:center;justify-content:flex-start;gap:6px;padding:4px 8px;min-height:30px;height:32px;font-size:14px;color:var(--secondary-foreground,inherit);background:transparent;border:0;border-radius:8px;cursor:pointer;text-align:left;white-space:nowrap;transition:background .15s ease;flex-shrink:0;-webkit-app-region:no-drag}[data-testid=recap-open] svg{flex:none;color:var(--primary,currentColor)}[data-testid=recap-open]:hover,[data-testid=recap-open][aria-pressed=true]{background:var(--sidebar-muted,rgba(115,132,160,.16))}[data-testid=recap-open][data-mini=true]{position:fixed;z-index:35;right:14px;top:42px;width:auto;box-shadow:0 1px 5px #0001;background:var(--card,Canvas);font-size:12px;border:1px solid var(--border,#8884)}[data-recap-focus=true]{outline:2px solid #4289fc99;outline-offset:3px;border-radius:7px}::highlight(recap-source){background-color:#ffd761;color:#121316}';
  css.textContent += `
    [data-testid="recap-composer"] {
      align-self:center;display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;
      gap:4px;color:var(--primary,#0969da);background:color-mix(in srgb,currentColor 8%,transparent);
      border:1px solid color-mix(in srgb,currentColor 12%,transparent);border-radius:999px;
      font:600 12.5px/1.15 -apple-system,BlinkMacSystemFont,sans-serif;white-space:nowrap;
      box-sizing:border-box;height:28px;min-width:28px;margin-inline:2px;padding:0 10px 0 7px;
      transition:background .16s ease;cursor:pointer;-webkit-app-region:no-drag;user-select:none
    }
    [data-testid="recap-composer"] svg{width:18px;height:18px;flex:none}
    [data-testid="recap-composer"]:hover,[data-testid="recap-composer"][aria-pressed=true]{
      background:color-mix(in srgb,currentColor 17%,transparent);border-color:color-mix(in srgb,currentColor 28%,transparent)
    }
    [data-testid="recap-composer"]:focus-visible,[data-testid="recap-open"]:focus-visible{outline:2px solid currentColor;outline-offset:1px}
    [data-testid="recap-composer"][data-dock=true]{display:flex;margin:5px 10px 0 auto;width:max-content}
    [data-testid="recap-composer"][data-tight=true]{width:28px;padding:0}
    [data-testid="recap-composer"][data-tight=true][data-dock=false]{margin-inline:0}
    [data-testid="recap-open"][data-tight=true]{width:32px;justify-content:center;padding-inline:0}
    [data-testid="recap-composer"][data-tight=true] span,[data-testid="recap-open"][data-tight=true] span{display:none}
    @media (prefers-reduced-motion:reduce){[data-testid="recap-composer"],[data-testid="recap-open"]{transition:none}}
  `;
  document.head.append(css);
  let disposed = false, frame = 0, timer = 0, clearFocus = 0, generation = 0, listening = '';
  const delay = ms => new Promise(r => setTimeout(r, ms));
  const conversation = () => {
    const route=location.pathname.match(/^\/c\/([^/?#]+)(?:\/|$)/);
    try {
      const ids=route?.[1].split('+').map(part=>decodeURIComponent(part));
      return ids?.every(v=>/^[a-zA-Z0-9][a-zA-Z0-9_.@/~\-]{7,499}$/.test(v)&&!v.includes('..'))?ids[0]:'';
    } catch { return ''; }
  };
  const routed = () => new URLSearchParams(location.search).get('tab') === tab;
  const visible = n => n?.isConnected && n.getClientRects().length && n.getBoundingClientRect().width > 0;
  const shown = n => visible(n) && !n.closest('[hidden],[inert],[aria-hidden=true]') &&
    (!n.checkVisibility || n.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}));
  const secondary='[data-testid="side-question-tab-conversation"],[data-testid="subagent-tab-conversation"],[data-testid="inline-edit"],[hidden],[inert],[aria-hidden=true]';
  const externalUI=secondary+',[data-agy-ext-root],[data-testid="agent-response"],[data-testid="user-input-step"],[data-markdown-root],.surface-composer-card,[role="dialog"],[contenteditable=true]';
  const nativeControl = n => {
    if(!shown(n) || n.matches(':disabled,[aria-disabled=true]') || n.closest(externalUI))return false;
    const r=n.getBoundingClientRect();
    return r.height>0 && r.top<innerHeight && r.bottom>0 && r.left<innerWidth && r.right>0;
  };
  const unique = list => list.length===1 ? list[0] : null;
  const labels = n => ['aria-label','title'].map(k=>n.getAttribute(k)).concat(n.textContent).filter(Boolean).map(x=>x.trim());
  const closeName = label => isBrand(label.match(/^(?:关闭\s*|Close\s+)[“"‘「']?([^”"’」'\s]+)[”"’」']?(?:\s+tab)?$/i)?.[1]);
  // Only remove real keyboard shortcuts. A name such as "ThreadWarp (Beta)"
  // belongs to a different plugin and must never pass as an exact match.
  const openVerb=/^(?:(?:打开|切换|显示)\s*|(?:Toggle|Open|Show)\s+)/i;
  const shortcutName = label => isBrand(label.trim()
    .replace(openVerb,'')
    .replace(/\s*\((?:[⌘⇧⌥⌃]+|(?:(?:Cmd|Ctrl|Alt|Shift|Meta)\+)+)[A-Z0-9]\)$/i,''));
  const shortcutSelector=names.flatMap(name=>['aria-label','title','data-tooltip'].map(attr=>
    ':is(button,[role=button])['+attr+'*="'+name+'"]')).concat(
    'button[aria-pressed]','[role=button][aria-pressed]','[role=switch][aria-checked]').join(',');
  // Reject contradictory brand-bearing labels, even if one is exact.
  function namedControl(n,match=isBrand){
    const titles=labels(n).concat(n.getAttribute('data-tooltip')?.trim()||'')
      .filter(t=>names.some(name=>t.includes(name)));
    return titles.length>0 && titles.every(match);
  }
  const aux='[data-testid="aux-pane-split"]';
  const link='a[href],[role=link]';
  const chat='[data-testid="conversation-view"]';
  // An inactive close affordance can still identify the tab in a native view.
  // Keep observation separate from the much narrower permission to click.
  const tabClosers = (observe=false) => Array.from(document.querySelectorAll('button[aria-label],[role=button][aria-label]'))
    .filter(n => closeName(n.getAttribute('aria-label').trim()) && !n.closest(link) &&
      (!n.closest(chat)||n.closest(aux)) && (observe ?
      visible(n) && !n.closest(externalUI+',[role=menu],[role=listbox]') :
      nativeControl(n) && !n.closest('[role=menu],[role=listbox]')));
  const panelFrame = () => Array.from(document.querySelectorAll('iframe[src^="plugin://conversation-recap-sidecar--recap_pane"]'))
    .find(frame=>shown(frame)&&!frame.closest(externalUI)&&frame.getBoundingClientRect().height>10&&/^plugin:\/\/conversation-recap-sidecar--recap_pane(?:[/?#]|$)/.test(frame.src));
  function namedTab(n){
    if(labels(n).some(isBrand))return true;
    // The title and the close glyph often share a single tab button.
    return Array.from(n.children).some(child=>!child.matches('button,[role=button]') &&
      shown(child) && isBrand(child.textContent.trim()));
  }
  function tabState(close){
    const linked=close?.closest('[role=tab]');
    const header=linked || unique(Array.from(document.querySelectorAll(aux+' [role=tablist] [role=tab]'))
      .filter(n=>shown(n) && !n.closest(externalUI) && namedTab(n)));
    if(!header)return;
    const selected=header.getAttribute('aria-selected'),state=header.getAttribute('data-state');
    if(selected==='false' || state==='inactive' || !shown(header))return false;
    const controls=header.getAttribute('aria-controls');
    const body=controls && document.getElementById(controls);
    // A native child view may not have any DOM element for the body.
    if(!body)return;
    if(!shown(body) || body.getBoundingClientRect().height<1 || body.closest(externalUI))return false;
    const split=header.closest(aux);
    if(!split || body.closest(aux)!==split || !body.matches('[role=tabpanel]'))return false;
    const owner=body.getAttribute('aria-labelledby');
    if(owner && (!header.id || !owner.split(/\s+/).includes(header.id)))return false;
    if(selected==='true' || state==='active')return true;
  }
  const pressedState=n=>n?.getAttribute('aria-pressed') ?? n?.getAttribute('aria-checked') ?? n?.getAttribute('aria-expanded');
  function isOpen() {
    // A macOS sidecar can live in a native child view with no DOM iframe.
    // Antigravity keeps ?tab= while the auxiliary sidebar is collapsed.
    const close=unique(tabClosers(true)),selected=tabState(close),pressed=pressedState(unique(nativeShortcuts()));
    if(selected===false || pressed==='false')return false;
    if(selected===true || panelFrame())return true;
    if(pressed==='true' && (routed() || close))return true;
    return routed() && !!close;
  }
  function nativeShortcuts(){
    return Array.from(document.querySelectorAll(shortcutSelector)).filter(n=>{
      // A tab can be an ordinary button, with the same title as the real
      // toolbar switch. Neither tab titles nor links in replies are switches.
      if(n.closest(link+',[role=menu],[role=listbox],[role=tablist],[role=tab]') ||
        !nativeControl(n) || !namedControl(n,shortcutName))return false;
      if(Array.from(n.querySelectorAll('[aria-label]')).some(el=>closeName(el.getAttribute('aria-label').trim())))return false;
      // The split may surround the entire conversation, including its top
      // switches. A labelled toggle is a stronger signal than a lingering
      // tab title, close icon or URL when the secondary view collapses.
      const state=n.getAttribute('aria-pressed') ?? n.getAttribute('aria-checked');
      if(/^(true|false)$/.test(state)){
        if(!n.closest(aux))return true;
        const label=n.getAttribute('aria-label') || n.getAttribute('title') || n.getAttribute('data-tooltip');
        return !!label && shortcutName(label) && !n.closest('[role=tabpanel],[data-testid="overview-panel"]');
      }
      if(n.closest(aux))return false;
      // Older clients expose a named toolbar button or an explicit Open
      // command. A bare title outside a toolbar is insufficient evidence.
      if(n.closest('[role=toolbar]'))return true;
      return !n.closest(chat) && labels(n).concat(n.getAttribute('data-tooltip')?.trim()||'')
        .some(t=>openVerb.test(t) && shortcutName(t));
    });
  }
  const fields='[data-testid="model-selector-trigger"]';
  function* parents(el){
    const key=Object.keys(el).find(name=>name.startsWith('__reactFiber$'));
    for(let n=key&&el[key],depth=0;n&&depth<96;n=n.return,depth++){
      const props=n.memoizedProps;
      if(props)yield props;
    }
  }
  function owner(el) {
    const node=el.closest('[data-cascade-id],[data-conversation-id]');
    const declared=node?.dataset.cascadeId||node?.dataset.conversationId;
    if(declared)return declared;
    for(const props of parents(el)){
      const context=props.value?.cascadeContext;
      const id=props.cascadeId||props.value?.cascadeId||context?.state?.conversationId||props.conversationId;
      if(typeof id==='string'&&id)return id;
    }
  }
  function selector() {
    const id=conversation();
    if(!id)return;
    const candidates=Array.from(document.querySelectorAll(fields)).filter(n=>shown(n)&&!n.closest(secondary)&&
      !n.closest('[data-testid="user-input-step"],[data-testid="agent-response"]')&&n.closest('.surface-composer-card,[data-testid="conversation-view"]'));
    const matches=candidates.filter(n=>owner(n)===id);
    if(matches.length===1)return matches[0];
    if(candidates.length===1&&!owner(candidates[0])&&!location.pathname.split('/')[2].includes('+'))return candidates[0];
  }
  function readLiveModel() {
    const el=selector();
    if(!el)return '';
    // The accessibility label can carry the effort when the button shows
    // just the model name. It may also lag a visible model change.
    const accessible=(el.getAttribute('aria-label')||'').match(/(?:当前(?:模型)?|current(?:ly(?: selected)?| model)?)\s*[:：]\s*([^\n]+)$/iu)?.[1];
    const effort={'非常に高い':'XHigh','高い':'High','中程度':'Medium','低い':'Low'};
    const normalize=s=>String(s||'').replace(/\s+/gu,' ').trim()
      .replace(/[（(]\s*(非常に高い|高い|中程度|低い)\s*[)）]$/u,(_,tier)=>'('+effort[tier]+')');
    const key=s=>String(s||'').toLowerCase().replace(/极高/g,'xhigh').replace(/高/g,'high')
      .replace(/中等?/g,'medium').replace(/低/g,'low').replace(/[\s(（)）_•-]/g,'');
    const text=normalize(el.innerText || el.textContent), aria=normalize(accessible);
    const baseName=s=>s.replace(/\s*[（(](?:xhigh|high|medium|low|极高|高|中等?|低)[)）]$/i,'');
    const display=!text || key(text)===key(baseName(aria)) ? aria : text;
    for(const props of parents(el)){
      const context=props.value?.cascadeContext?.state;
      if(context?.conversationId && context.conversationId!==conversation())continue;
      const selected=context?.selectedModel;
      const label=selected?.label;
      if(typeof label!=='string'||!label||label.length>120)continue;
      if(!display||key(label)===key(display))return label;
      // An icon-only selector or a translated effort can still have a full
      // name in this chat's context. Never replace a different visible tier.
      const base=baseName(label);
      if(base!==label && key(display)===key(base))return label;
    }
    // Keep unknown text intact for exact catalog matching.
    return display.length<=120?display:'';
  }
  let watching, placement;
  const sizeObserver=typeof ResizeObserver==='function'?new ResizeObserver(()=>schedule()):null;
  function positionComposer(id) {
    const model=id?selector():null;
    const card=model?.closest('.surface-composer-card');
    if(watching!==card){
      sizeObserver?.disconnect();
      if(card)sizeObserver?.observe(card);
      watching=card;placement=null;
    }
    if(!card){if(composer.isConnected)composer.remove();return;}
    let rowItem=model;
    while(rowItem.parentElement && rowItem.parentElement!==card){
      const style=getComputedStyle(rowItem.parentElement);
      if(style.display.includes('flex')&&style.flexDirection.startsWith('row'))break;
      rowItem=rowItem.parentElement;
    }
    const row=rowItem.parentElement;
    if(!row||row.closest('[contenteditable="true"],button,[role=button]')){composer.remove();return;}
    let dock=row===card;
    const width=Math.round(card.getBoundingClientRect().width);
    const version=[width,window.innerWidth,model.textContent,row.childElementCount-(composer.parentElement===row?1:0)].join('|');
    if(placement?.card===card && placement.row===row && placement.before===rowItem && placement.version===version &&
       composer.isConnected && (placement.dock ? composer.parentElement===card : composer.nextElementSibling===rowItem))return;
    if(!dock){
      const fresh=composer.parentElement!==row;
      if(fresh || composer.nextElementSibling!==rowItem)rowItem.before(composer);
      const compact=width<420;
      const setAttr=(attr,value)=>{if(composer.dataset[attr]!==String(value))composer.dataset[attr]=String(value);};
      setAttr('dock',false);
      setAttr('tight',compact);
      const clipped=()=>{
        const b=composer.getBoundingClientRect();
        if(b.width<25||b.height<20||b.left<0||b.right>innerWidth)return true;
        for(let p=row;p&&p!==card;p=p.parentElement){
          const r=p.getBoundingClientRect();
          // The new button can fit while pushing Send outside the row.
          if((p.clientWidth>0&&p.scrollWidth>p.clientWidth+3)||
             b.left<r.left-3||b.right>r.right+3)return true;
        }
        const host=card.getBoundingClientRect();
        return b.left<host.left||b.right>host.right;
      };
      if(!compact&&clipped())setAttr('tight',true);
      if(clipped())dock=true;
    }
    if(dock){
      composer.dataset.dock='true';
      composer.dataset.tight=String(width<420);
      if(composer.parentElement!==card)card.prepend(composer);
    }
    placement={card,row,before:rowItem,version,dock};
  }
  const findTrigger = () => unique(Array.from(document.querySelectorAll('[data-testid="overview-panel"] button,[data-testid="overview-panel-host"] button[aria-haspopup],[data-testid="aux-pane-split"] [aria-haspopup=menu]'))
    .filter(n => nativeControl(n) && labels(n).some(t => /^(?:插件|Plugins|UI Plugins)$/i.test(t))));
  const menuSelector='[role="menu"],[role="listbox"]';
  const duplicateChoice=Symbol('duplicate menu item');
  function menuChoice(trigger,before){
    const controls=(trigger.getAttribute('aria-controls')||'').split(/\s+/).filter(Boolean);
    const menus=Array.from(document.querySelectorAll(menuSelector)).filter(menu=>{
      if(!shown(menu))return false;
      if(controls.length)return controls.includes(menu.id);
      const by=menu.getAttribute('aria-labelledby');
      if(by)return !!trigger.id && by.split(/\s+/).includes(trigger.id);
      return trigger.getAttribute('aria-expanded')==='true'&&!before.has(menu);
    });
    const menu=unique(menus);
    if(!menu)return null;
    const choices=Array.from(menu.querySelectorAll('[role="menuitem"],[role="option"]'))
      .filter(n=>n.closest(menuSelector)===menu && nativeControl(n) && namedControl(n));
    return choices.length>1?duplicateChoice:unique(choices);
  }
  async function until(fn,id,limit=560) {
    const end = Date.now()+limit;
    do {
      if (disposed || id !== conversation()) return null;
      const value = fn();
      if (value) return value;
      await delay(26);
    } while (Date.now() < end);
  }
  let launching = false, available=false, checking=null, lastPath='';
  // The desktop host survives a sidecar toggle. Check its registration before
  // mounting or opening and after returning from the plugin settings.
  function checkEnabled(){
    if (checking) return checking;
    checking=(async()=>{
      try{
        const answer=await request('recap.status',{},2400);
        if(disposed)return false;
        const next=answer?.enabled===true;
        if(next!==available){available=next;schedule();}
        return next;
      }catch{return false;}
      finally{checking=null;}
    })();
    return checking;
  }
  function onResume(){if(!disposed && !document.hidden)void checkEnabled();}
  function flash(text) {
    notice.textContent = text;
    if (!notice.isConnected) document.body.append(notice);
    clearTimeout(timer);
    timer = setTimeout(() => notice.remove(), 3200);
  }
  async function open() {
    const id = conversation();
    if (!id) return flash('请先选中一段对话，再打开 ThreadWarp。');
    if (launching) return;
    launching = true;
    try {
      if (!await checkEnabled() || disposed || id!==conversation()) return;
      const closers=tabClosers(),shortcuts=nativeShortcuts();
      if(closers.length>1 || shortcuts.length>1)return flash('发现多个 ThreadWarp 入口，请在右侧栏手动选择。');
      const close=unique(closers),native=unique(shortcuts);
      if(isOpen()){
        const toggle=pressedState(native)==='true'?native:close||native;
        if(toggle){
          toggle.click();
          if(await until(()=>!isOpen(),id,1100))return;
        }
        if(!disposed && id===conversation() && isOpen())flash(toggle
          ?'右侧栏尚未收起，请点顶部的 ThreadWarp 开关。'
          :'未找到顶部开关，请在右侧栏手动关闭 ThreadWarp 标签。');
        return;
      }
      if(native){
        native.click();
        // A delayed native open must never be toggled back off by a second
        // click, even when its sidebar is still loading.
        if(!await until(isOpen,id,1800) && !disposed && id===conversation())flash('尚未确认 ThreadWarp 已展开，请检查右侧栏。');
        return;
      }
      if (close) {
        const slot = close.parentElement;
        const existing = unique(Array.from(slot?.querySelectorAll('button,[role=tab],[role=button]') || [])
          .filter(n=>n!==close && nativeControl(n) && namedControl(n)));
        if(existing){
          existing.click();
          if(!await until(isOpen,id,1800) && !disposed && id===conversation())flash('尚未确认 ThreadWarp 已展开，请检查右侧栏。');
          return;
        }
      }
      // Use the native menu command. A tab query alone can leave Overview open.
      let trigger = findTrigger();
      if (!trigger) {
        if (!document.querySelector('[data-testid="overview-panel"]')) {
          unique(Array.from(document.querySelectorAll('[data-testid="toggle-overview-panel"]')).filter(nativeControl))?.click();
        }
        trigger = await until(findTrigger,id,540);
      }
      if (trigger) {
        const before=new Set(Array.from(document.querySelectorAll(menuSelector)).filter(shown));
        const choices = () => menuChoice(trigger,before);
        if (!choices() && trigger.getAttribute('aria-expanded')!=='true') {
          trigger.focus({preventScroll:true});
          trigger.click();
          if (!await until(choices,id,120) && !disposed && id===conversation() && nativeControl(trigger) && trigger.getAttribute('aria-expanded') !== 'true') {
            trigger.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,pointerType:'mouse',isPrimary:true}));
          }
        }
        const command = await until(choices,id,500);
        if(command===duplicateChoice)return flash('发现多个 ThreadWarp 菜单项，请手动选择。');
        if (command) {
          command.click();
          if(!await until(isOpen,id,1800) && !disposed && id===conversation())flash('尚未确认 ThreadWarp 已展开，请检查右侧栏。');
          return;
        }
      }
      if (disposed || id !== conversation()) return;
      // Some host layouts expose only the auxiliary sidebar toggle.
      if (routed() && !isOpen()) unique(Array.from(document.querySelectorAll('[data-testid="toggle-aux-sidebar"][aria-expanded=false],[data-testid="toggle-aux-sidebar"][aria-pressed=false]')).filter(nativeControl))?.click();
      if (!await until(isOpen,id,640) && !disposed && id === conversation()) flash('请在「概览 → 插件」或会话工具栏打开 ThreadWarp。');
    } catch { flash('暂时无法打开 ThreadWarp，请在当前会话重试。'); }
    finally { launching = false; schedule(); }
  }
  btn.addEventListener('click',open);
  composer.addEventListener('mousedown',event=>event.preventDefault());
  composer.addEventListener('click',event=>{
    event.preventDefault();event.stopPropagation();void open();
  });
  const stepSelector = '[data-testid="user-input-step"],[data-testid="agent-response"]';
  const viewSelector = '[data-testid="conversation-view"]';
  const excluded = secondary+',[data-agy-ext-root]';
  const steps = () => Array.from(document.querySelectorAll(stepSelector)).filter(n =>
    !n.closest(excluded) && (n.getClientRects().length || getComputedStyle(n).display==='contents'));
  const isUser = e => e?.getAttribute('data-testid') === 'user-input-step';
  const getStep = (element,id) => {
    try {return adapter.intentUserStepIndex(element,id);} catch {return null;}
  };
  const promptKey=text=>text.replace(/\s+/g,'').toLowerCase();
  function locate(list,id,job) {
    let i=-1;
    const prompt=job.promptUnique && job.prompt && promptKey(job.prompt);
    const candidates=[];
    for(let k=0;k<list.length;k++) {
      if(!isUser(list[k])) continue;
      const step=getStep(list[k],id);
      if(step===job.step) {i=k;break;}
      if(step===undefined && prompt) {
        const bubble=list[k].querySelector('[data-testid="user-message-bubble"]')||list[k];
        if(promptKey(bubble.innerText).startsWith(prompt)) candidates.push(k);
      }
    }
    if(i<0 && candidates.length===1) i=candidates[0];
    if(i<0 || adapter.conflicts(list[i],id)) return null;
    const user=list[i], view=user.closest(viewSelector), answers=[];
    for(let k=i+1;k<list.length;k++) {
      const node=list[k];
      if(node.closest(viewSelector)!==view || isUser(node)) break;
      if(adapter.conflicts(node,id))continue;
      answers.push(node);
    }
    return {user,answers};
  }
  function loadTurn(list,id,step) {
    // A very long reply may be the only mounted part of the current page.
    // It can supply a navigator, but can never establish the target turn.
    const source=list.find(n=>isUser(n)&&getStep(n,id)!==null) ||
      list.find(n=>!isUser(n)&&getStep(n,id)!==null);
    if(!source) return;
    if(adapter.navigateTurn({stepIndexStart:step,conversationId:id,source})) return;
    // A paged view may only index its mounted turns. Reach its leading edge,
    // then re-resolve the target step after the native history load.
    const first=getStep(source,id);
    if(first===undefined || first>step) source.scrollIntoView({block:'start',behavior:'instant'});
  }
  // Antigravity renders Markdown markers, numbered lists and link destinations
  // as layout. Normalize both sides without confusing a version with a list.
  const normalizeChar = ch => /[\s*_#~\x60>|\\\u200b-\u200f\ufeff\ufe0f]/u.test(ch) ? '' : ch.toLowerCase();
  function normalized(value, markdown=false) {
    let src=String(value || '');
    if (markdown) src=src.replace(/^\s{0,8}(?:[-+*•]|\d{1,5}[.)])\s+(?:\[[ xX]\]\s+)?/gm,'')
      .replace(/!?\[([^\]]+)\]\((?:[^()\n]|\([^()\n]*\))*\)/g,'$1')
      .replace(/&(?:amp|lt|gt|quot|#39);/g,x=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"}[x]));
    return Array.from(src,normalizeChar).join('');
  }
  function indexText(node) {
    const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
    const chars=[],spans=[];
    for(let n;(n=walker.nextNode());) {
      const parent=n.parentElement;
      if(!n.nodeValue||!parent||parent.closest(excluded+',style,script,[aria-hidden=true],textarea,svg')) continue;
      if(parent.closest('button') && !parent.closest('[data-markdown-root],[data-testid="user-message-bubble"]')) continue;
      if(!parent.getClientRects().length || parent.checkVisibility?.({opacityProperty:true,visibilityProperty:true})===false) continue;
      const text=n.nodeValue;
      for(let i=0;i<text.length && spans.length<200000;i++) {
        const ch=normalizeChar(text[i]);
        if(ch) {
          chars.push(ch);
          for(let k=0;k<ch.length;k++) spans.push([n,i]);
        }
      }
      if(spans.length>=200000) break;
    }
    return {node,line:chars.join(''),spans};
  }
  function quoteRange(nodes,job) {
    const term=normalized(job.quote,true), raw=normalized(job.quote);
    if(!term) return null;
    const indexed=nodes.map(indexText);
    const before=normalized(job.before,true).slice(-20), after=normalized(job.after,true).slice(0,20);
    const select=(needle,level)=>{
      const hits=[];
      for(const {line,spans,node} of indexed) {
        for(let i=line.indexOf(needle);i>=0;i=line.indexOf(needle,i+1)) {
          if(hits.length>60) return null;
          const next=i+needle.length, start=spans[i], finish=spans[next-1];
          if(!start || !finish) continue;
          const range=document.createRange();
          range.setStart(start[0],start[1]);
          range.setEnd(finish[0],finish[1]+1);
          if(!range.getBoundingClientRect().height) continue;
          let score=0;
          for(let k=1;k<=before.length&&line[i-k]===before[before.length-k];k++)score++;
          for(let k=0;k<after.length&&line[next+k]===after[k];k++)score++;
          hits.push({node,range,score,level});
        }
      }
      if(hits.length<=1) return hits[0];
      const top=hits.sort((a,b)=>b.score-a.score);
      return level==='quote' && top[0].score>=4 && top[0].score>top[1].score+1?top[0]:null;
    };
    const exact=select(raw,'quote');
    if(exact!==undefined) return exact;
    if(raw!==term) {const rendered=select(term,'quote');if(rendered!==undefined)return rendered;}
    // A long message can contain formulae, inline controls or collapsed code.
    // Accept a fragment only if an uninterrupted stretch occurs exactly once.
    // Repeated snippets or conflicting locations deliberately fall back.
    if(term.length<20) return null;
    let best=null;
    const offsets=new Set([0,Math.floor((term.length-18)/2),Math.max(0,term.length-18)]);
    for(const {line,spans,node} of indexed) {
      for(const start of offsets) {
        const seed=term.slice(start,start+18);
        const i=line.indexOf(seed);
        if(i<0||line.indexOf(seed,i+1)>=0) continue;
        let left=0,right=18;
        while(left<start && i>left && term[start-left-1]===line[i-left-1]) left++;
        while(start+right<term.length && term[start+right]===line[i+right]) right++;
        const length=left+right;
        if(length<Math.min(36,Math.max(18,term.length*.45))) continue;
        const piece=term.slice(start-left,start+right);
        if(indexed.some(doc=>doc.node!==node && doc.line.includes(piece))) continue;
        if(best && best.node!==node) return null;
        if(!best || length>best.length) {
          const range=document.createRange();
          range.setStart(...spans[i-left]);
          const last=spans[i+right-1];
          range.setEnd(last[0],last[1]+1);
          best={node,range,length,level:'fragment'};
        }
      }
    }
    return best;
  }
  function removeHighlight() {
    clearTimeout(clearFocus);
    globalThis.CSS?.highlights?.delete('recap-source');
    document.querySelectorAll('[data-recap-focus]').forEach(e => e.removeAttribute('data-recap-focus'));
  }
  function inViewport(element,rect) {
    if(!element.isConnected || element.checkVisibility?.({opacityProperty:true,visibilityProperty:true})===false) return false;
    const left=Math.max(1,rect.left), right=Math.min(innerWidth-1,rect.right);
    const top=Math.max(1,rect.top), bottom=Math.min(innerHeight-1,rect.bottom);
    if(right<=left || bottom<=top) return false;
    for(const row of [.5,.22,.78]) for(const col of [.5,.2,.8]) {
      const x=left+(right-left)*col, y=top+(bottom-top)*row;
      if(element.contains(document.elementFromPoint(x,y))) return true;
    }
    return false;
  }
  function reveal(element,range) {
    element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    if(!range) return;
    // The target may be a single line in a very tall paragraph, or inside a
    // horizontally scrolling code block nested in the vertical chat list.
    for(let p=element;p;p=p.parentElement) {
      const style=getComputedStyle(p);
      const vertical=p.scrollHeight>p.clientHeight+2 && /auto|scroll/.test(style.overflowY);
      const horizontal=p.scrollWidth>p.clientWidth+2 && /auto|scroll/.test(style.overflowX);
      if(!vertical && !horizontal) continue;
      const v=p.getBoundingClientRect();
      const r=Array.from(range.getClientRects()).find(r=>r.width&&r.height)||range.getBoundingClientRect();
      const dx=horizontal && (r.left<v.left||r.right>v.right) ? r.left-v.left-12 : 0;
      const dy=vertical ? r.top-v.top-p.clientHeight*.35 : 0;
      p.scrollBy({left:dx,top:dy,behavior:'instant'});
    }
  }
  const canReceive=id=>!disposed && available && !document.hidden && id===conversation() && isOpen();
  async function navigate(id,job,ticket) {
    const active=()=>ticket===generation && canReceive(id);
    if(!active()) return 'changed';
    removeHighlight();
    const started=Date.now(), totalLimit=started+8200, deadline=started+6400;
    let lastLoad = 0, readyAt=0, opened=false, attempt=0;
    // A turn anchor is available before the Markdown of its answer is mounted.
    // Wait for that second render. Don't confuse the initial skeleton with a
    // genuine absence of the quote, or jump into a neighbouring turn.
    while (Date.now()<totalLimit && attempt<6) {
      if(!active()) return 'changed';
      const list=steps(), current=locate(list,id,job);
      if(!current) {
        readyAt=0;
        if(Date.now()>=deadline) return 'missing';
        if(Date.now()-lastLoad>900) {
          lastLoad=Date.now();
          try {loadTurn(list,id,job.step);} catch {}
        }
        await delay(90);
        continue;
      }
      if(!readyAt) readyAt=Date.now();
      const nodes=job.speaker==='user'?[current.user]:current.answers;
      const hit=quoteRange(nodes,job);
      if(job.speaker==='user'&&!opened) {
        const field=current.user.querySelector('[data-testid="user-message-bubble"]');
        const toggle=Array.from(current.user.querySelectorAll('[aria-label],[title],[data-agy-original-aria-label]'))
          .find(el=>visible(el)&&labels(el).some(t=>/^(?:展开消息|Expand message)$/i.test(t)));
        if(toggle && (!field || field.scrollHeight>field.clientHeight+2 || toggle.scrollHeight>toggle.clientHeight+2 ||
          !hit || !Array.from(hit.range.getClientRects()).some(r=>r.top>=toggle.getBoundingClientRect().top && r.bottom<=toggle.getBoundingClientRect().bottom))) {
          opened=true;toggle.click();await delay(130);continue;
        }
      }
      const grace=lastLoad?1800:920;
      if((!hit||hit.level==='fragment') && Date.now()<Math.min(totalLimit-720,readyAt+grace)) {
        if(!nodes.length || Date.now()-readyAt<110) current.user.scrollIntoView({block:'center',behavior:'instant'});
        await delay(105);
        continue;
      }
      attempt++;
      const node = hit?.node || current.user;
      const element = hit?.range.startContainer.parentElement || node.querySelector('[data-testid="user-message-bubble"]') || node;
      const original=hit?.range.toString();
      const sameTurn=()=>{
        if(!node.isConnected) return false;
        const turn=locate(steps(),id,job);
        return turn && (node===current.user?turn.user===node:turn.answers.includes(node));
      };
      const readable=()=>node.contains(hit.range.startContainer) && !hit.range.collapsed &&
        hit.range.toString()===original && Array.from(hit.range.getClientRects()).some(rect=>inViewport(node,rect));
      reveal(element,hit?.range);
      await delay(100 + attempt * 42);
      if(!active()) return 'changed';
      if(!sameTurn()) continue;
      if(hit && globalThis.Highlight && globalThis.CSS?.highlights && readable()) {
        const mark=new Highlight(hit.range);
        CSS.highlights.set('recap-source',mark);
        // Native jumpTo can finish a smooth scroll or remount Markdown after
        // the first paint. Only acknowledge a highlight that survived it.
        await delay(140);
        if(!active()) {
          if(CSS.highlights.get('recap-source')===mark) CSS.highlights.delete('recap-source');
          return 'changed';
        }
        if(CSS.highlights.get('recap-source')!==mark) continue;
        if(!sameTurn() || !readable()) {removeHighlight();continue;}
        clearFocus = setTimeout(removeHighlight, 7200);
        return hit.level;
      }
      if(hit && attempt<3) continue;
      const box=node.querySelector('[data-testid="user-message-bubble"]')||node;
      if(!inViewport(box,box.getBoundingClientRect())) continue;
      box.dataset.recapFocus='true';
      clearFocus=setTimeout(removeHighlight,7200);
      return node===current.user&&job.speaker==='assistant'?'turn':'message';
    }
    return 'missing';
  }
  const polling=new Set();
  async function listen(id) {
    // Reuse an outstanding long poll when this same pane is quickly reopened.
    if(polling.has(id)) return;
    polling.add(id);
    try {
      while(canReceive(id)) await poll(id);
    } finally { polling.delete(id); }
  }
  async function poll(id) {
    try {
      const response = await request('recap.next',{conversationId:id},10000);
      const job = response?.job;
      if (!job) {
        if (!response?.ok) {onResume();await delay(1500);}
        return;
      }
      if(!canReceive(id)) return await request('recap.release',{nonce:job.nonce},3000);
      let level = 'changed', model = '';
      try {
        if (job.op === 'model') {
          const current = readLiveModel();
          model = String(current || '').slice(0,120);
          level = 'model';
        } else level = await navigate(id,job,generation);
      } catch { level = 'missing'; }
      await request('recap.ack',{nonce:job.nonce,level,model},3000);
    } catch { await delay(1100); }
  }
  function sync() {
    frame = 0;
    if (disposed) return;
    if(lastPath!==location.pathname){lastPath=location.pathname;onResume();}
    if(!available){
      if(listening){listening='';generation++;removeHighlight();}
      if(btn.isConnected)btn.remove();
      if(composer.isConnected)composer.remove();
      return;
    }
    const active = isOpen(), id = conversation();
    positionComposer(id);
    if(composer.isConnected || !id) {
      if(btn.isConnected)btn.remove();
    } else {
      const source=document.querySelector('a[href="/customizations"]');
      const mini=!source||source.getBoundingClientRect().width<56||source.getBoundingClientRect().right<30;
      if(mini){
        if(btn.parentNode!==document.body)document.body.append(btn);
      } else {
        // The native link is often inside a horizontal row. Never insert a
        // full-width second control in that row or overlap the plugin menu.
        let anchor=source;
        while(anchor.parentElement && anchor.parentElement!==document.body){
          const style=getComputedStyle(anchor.parentElement);
          if(!style.display.includes('flex')||!style.flexDirection.startsWith('row'))break;
          anchor=anchor.parentElement;
        }
        if(btn.previousElementSibling!==anchor)anchor.after(btn);
      }
      if(btn.dataset.mini!==String(mini))btn.dataset.mini=String(mini);
      const tight=mini?innerWidth<420:source.getBoundingClientRect().width<140;
      if(btn.dataset.tight!==String(tight))btn.dataset.tight=String(tight);
    }
    const tip = !id ? '请先选中一段对话再打开 ThreadWarp' : active ? '收起 ThreadWarp' : '展开 ThreadWarp';
    for (const item of [btn,composer]){
      if(item.title!==tip)item.title=tip;
      if(item.getAttribute('aria-pressed')!==String(active))item.setAttribute('aria-pressed',String(active));
    }
    const key = active && id && document.visibilityState !== 'hidden' ? id : '';
    if (key !== listening) {
      listening = key;
      void request('recap.status',{conversationId:key},2400).catch(()=>{});
      generation++;
      removeHighlight();
      if (key) void listen(key,generation);
    }
  }
  function schedule() { if (!frame && !disposed) frame = requestAnimationFrame(sync); }
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, {childList:true,subtree:true,attributes:true,
    attributeFilter:['src','hidden','aria-pressed','aria-selected','aria-hidden','inert','data-state','aria-controls','aria-checked','aria-expanded','aria-labelledby']});
  const events = ['visibilitychange','resize','popstate','focus'];
  for (const type of events) window.addEventListener(type,schedule);
  document.addEventListener('visibilitychange',schedule);
  window.addEventListener('focus',onResume);
  document.addEventListener('visibilitychange',onResume);
  const checkTimer=setInterval(onResume,15000);
  // History navigation and CSS transitions need not add DOM nodes. Check
  // only the current route and pane state while the window is visible.
  const paneTimer=setInterval(()=>{
    if(disposed || document.hidden || !available)return;
    if(lastPath!==location.pathname || listening!==(isOpen()?conversation():''))schedule();
  },1000);
  schedule();
  function detach() {
    disposed = true;
    generation++;
    observer.disconnect();sizeObserver?.disconnect();
    for (const type of events) window.removeEventListener(type,schedule);
    document.removeEventListener('visibilitychange',schedule);
    window.removeEventListener('focus',onResume);
    document.removeEventListener('visibilitychange',onResume);
    clearInterval(checkTimer);clearInterval(paneTimer);
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    removeHighlight();
    css.remove(); btn.remove(); composer.remove(); notice.remove();
  }
  detach.pane=()=>!disposed && isOpen()?conversation():'';
  return detach;
}
