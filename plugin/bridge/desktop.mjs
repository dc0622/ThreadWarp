/**
 * Owned by this sidecar for the life of the local Antigravity window. Both
 * entry points use native UI actions. Never writes to the message editor.
 */
export function attachRecap(adapter, request, mountUpdates=null) {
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
  const closeName = label => isBrand(label.match(/^(?:关闭\s*|關閉\s*|Close\s+|閉じる\s*|닫기\s*)[“"‘「']?([^”"’」'\s]+)[”"’」']?(?:\s+(?:tab|タブ|탭|标签|標籤))?$/i)?.[1]);
  // Only remove real keyboard shortcuts. A name such as "ThreadWarp (Beta)"
  // belongs to a different plugin and must never pass as an exact match.
  const openVerb=/^(?:(?:打开|打開|切换|切換|显示|顯示|開く|切替|열기|전환)\s*|(?:Toggle|Open|Show)\s+)/i;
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
    if(!el)return;
    let host;
    for(const name of Object.keys(el)){
      const prop=Object.getOwnPropertyDescriptor(el,name)?.value;
      if(prop?.stateNode===el && 'memoizedProps' in prop){host=prop;break;}
    }
    for(let n=host,depth=0;n&&depth<96;n=n.return,depth++){
      const props=n.memoizedProps;
      if(props)yield props;
    }
  }
  function visibleLabelText(el){
    const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
    const out=[];
    for(let n;(n=walker.nextNode());){
      const p=n.parentElement;
      if(!n.nodeValue || !p || p.closest('[aria-hidden="true"],svg,style,script,[data-badge]'))continue;
      if(p.checkVisibility?.({opacityProperty:true,visibilityProperty:true})===false)continue;
      out.push(n.nodeValue);
    }
    return out.join(' ').replace(/\s+/gu,' ').trim() || String(el.innerText || el.textContent || '').replace(/\s+/gu,' ').trim();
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
      !n.closest('[data-testid="user-input-step"],[data-testid="agent-response"]')&&n.closest('.surface-composer-card,[data-testid="conversation-view"],[data-testid*="composer"],form'));
    const matches=candidates.filter(n=>owner(n)===id);
    if(matches.length===1)return matches[0];
    if(candidates.length===1&&!owner(candidates[0])&&!location.pathname.split('/')[2].includes('+'))return candidates[0];
  }
  function readLiveModel() {
    const el=selector();
    if(!el)return '';
    // The accessibility label can carry the effort when the button shows
    // just the model name. It may also lag a visible model change.
    const accessible=(el.getAttribute('aria-label')||'').match(/(?:(?:当前|當前|选择|選擇)?(?:模型)|current(?:ly(?: selected)?| model)?|model|モデル|모델)\s*[:：]\s*([^\n]+)$/iu)?.[1];
    const effort={'非常に高い':'XHigh','高い':'High','中程度':'Medium','低い':'Low','極高':'XHigh','极高':'XHigh','中等':'Medium','매우 높음':'XHigh','높음':'High','보통':'Medium','낮음':'Low','Extra High':'XHigh'};
    const normalize=s=>String(s||'').replace(/\s+/gu,' ').trim()
      .replace(/[（(]\s*(非常に高い|高い|中程度|低い|極高|极高|中等|매우 높음|높음|보통|낮음|Extra High)\s*[)）]$/iu,(_,tier)=>'('+(effort[tier]||effort[Object.keys(effort).find(k=>k.toLowerCase()===tier.toLowerCase())]||tier)+')');
    const key=s=>String(s||'').toLowerCase()
      .replace(/[（(]\s*(极高|極高|xhigh|extra\s*high)\s*[)）]$/u,'xhigh')
      .replace(/[（(]\s*(高|high)\s*[)）]$/u,'high')
      .replace(/[（(]\s*(中等?|medium)\s*[)）]$/u,'medium')
      .replace(/[（(]\s*(低|low)\s*[)）]$/u,'low')
      .replace(/[\s(（)）_•-]/g,'');
    const text=normalize(visibleLabelText(el)), aria=normalize(accessible);
    const baseName=s=>s.replace(/\s*[（(](?:xhigh|extra\s*high|high|medium|low|极高|極高|高|中等?|低)[)）]$/i,'');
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
    const card=model?.closest('.surface-composer-card') || model?.closest('[data-testid*="composer"],form');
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
    .filter(n => nativeControl(n) && labels(n).some(t => /^(?:插件|外掛|Plugins|UI Plugins|プラグイン|플러그인)$/i.test(t))));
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
        // Only disable mounted UI on an explicit server response; transient local
        // timeout or pool contention must not tear down the active entry points.
        if(!answer || answer.ok!==true)return available;
        const next=answer.enabled===true;
        if(next!==available){available=next;scheduleNow();}
        return next;
      }catch{return available;}
      finally{checking=null;}
    })();
    return checking;
  }
  function onResume(){if(!disposed && !document.hidden)void checkEnabled();}
  function flash(text) {
    if(disposed)return;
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
        if (!shown(document.querySelector('[data-testid="overview-panel"]'))) {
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
    // A paged view may only index its mounted turns. Reach its leading or
    // trailing edge, then re-resolve the target step after native history load.
    const first=getStep(source,id);
    if(first===undefined || first>step) {
      source.scrollIntoView({block:'start',behavior:'instant'});
      return;
    }
    const tail=[...list].reverse().find(n=>isUser(n)&&getStep(n,id)!==null);
    const last=tail?getStep(tail,id):undefined;
    if(last!==undefined && last<step) list.at(-1)?.scrollIntoView({block:'end',behavior:'instant'});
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
  function indexText(node,id) {
    const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
    const chars=[],spans=[];
    for(let n;(n=walker.nextNode());) {
      const parent=n.parentElement;
      if(!n.nodeValue||!parent||parent.closest(excluded+',style,script,[aria-hidden=true],textarea,svg')) continue;
      // Exclude embedded buttons inside Markdown (e.g. code Copy buttons) and foreign subagent cards.
      const btnAncestor=parent.closest('button,[role=button]');
      if(btnAncestor && !btnAncestor.matches('[data-testid="user-message-bubble"]')) continue;
      const scoped=id && parent.closest('[data-cascade-id],[data-conversation-id]');
      const foreignId=scoped?.dataset.cascadeId||scoped?.dataset.conversationId;
      if(foreignId && foreignId!==id) continue;
      if(!parent.getClientRects().length || parent.checkVisibility?.({opacityProperty:true,visibilityProperty:true})===false) continue;
      const text=n.nodeValue;
      for(let i=0;i<text.length && spans.length<200000;) {
        const cp=text.codePointAt(i);
        const step=cp>0xffff?2:1;
        const rawCh=text.slice(i,i+step);
        const ch=normalizeChar(rawCh);
        if(ch) {
          chars.push(ch);
          for(let k=0;k<ch.length;k++) spans.push([n,i,i+step]);
        }
        i+=step;
      }
      if(spans.length>=200000) break;
    }
    return {node,line:chars.join(''),spans};
  }
  function quoteRange(nodes,job,id) {
    const term=normalized(job.quote,true), raw=normalized(job.quote);
    if(!term) return null;
    const indexed=nodes.map(n=>indexText(n,id));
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
          range.setEnd(finish[0],finish[2]);
          if(!range.getBoundingClientRect().height) continue;
          let score=0;
          for(let k=1;k<=before.length&&line[i-k]===before[before.length-k];k++)score++;
          for(let k=0;k<after.length&&line[next+k]===after[k];k++)score++;
          hits.push({node,range,score,level,points:spans.slice(i,next),text:needle});
        }
      }
      if(hits.length<=1) return hits[0];
      const top=[...hits].sort((a,b)=>b.score-a.score);
      if(level==='quote' && top[0].score>=4 && top[0].score>top[1].score+1)return top[0];
      if(level==='quote' && Number.isInteger(job.occurrence) && job.occurrence>=0 && job.occurrence<hits.length &&
         top[0].score===top[1].score) return hits[job.occurrence];
      return null;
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
          const first=spans[i-left], last=spans[i+right-1];
          range.setStart(first[0],first[1]);
          range.setEnd(last[0],last[2]);
          best={node,range,length,level:'fragment',points:spans.slice(i-left,i+right),text:piece};
        }
      }
    }
    return best;
  }
  // Retain the full quote for highlighting, but scroll to the clicked word.
  // A keyword outside the verified match must never authorize a highlight.
  function focusTarget(hit,keyword) {
    if(!hit||keyword===null)return null;
    let points=hit.points;
    if(keyword) {
      const at=hit.text.indexOf(keyword);
      if(at<0)return null;
      points=points.slice(at,at+keyword.length);
    }
    const [last, , end]=points.at(-1), range=document.createRange();
    range.setStart(points[0][0],points[0][1]);range.setEnd(last,end);
    // Element boxes inside a Range can include hidden text and empty space.
    // Check whole code points so Emoji surrogate pairs are never split.
    const parts=[];
    for(const [node,offset,finish] of points) {
      let part=parts.at(-1);
      if(keyword || part?.startContainer!==node || offset!==part.endOffset) {
        part=document.createRange();
        part.setStart(node,offset);parts.push(part);
      }
      part.setEnd(node,finish);
    }
    return {range,parts,isKeyword:Boolean(keyword)};
  }
  function visibleText(part,mark,retry,allowPartialViewport=false) {
    const owner=part.startContainer.parentElement;
    if(!shown(owner)||part.collapsed)return false;
    const allBoxes=Array.from(part.getClientRects()).filter(r=>r.width&&r.height);
    if(!allBoxes.length)return false;
    // For tall multi-line full quotes, verify the visible opening lines rather
    // than discarding a valid highlight just because its tail extends below viewport.
    const boxes=allowPartialViewport && allBoxes.length>2 ? allBoxes.slice(0,2) : allBoxes;
    const ownerPointerNone=getComputedStyle(owner).pointerEvents==='none';
    return boxes.every(r=>{
      const y=r.top+r.height/2;
      if(y<0 || y>innerHeight)return false;
      // Stay inside the glyph run, away from punctuation edges that can
      // overlap a transient native scrollbar on an otherwise readable line.
      const xs=r.width<=24?[r.left+r.width/2]:[r.left+12,r.left+r.width/2,r.right-12];
      return xs.every(x=>{
        if(x<0 || x>innerWidth)return false;
        const top=document.elementFromPoint(x,y);
        const ownerHit=top===owner || (ownerPointerNone && top?.contains(owner));
        if(!ownerHit) {
          // An overlay scrollbar may intercept a point near a scrollport
          // edge. This is a reason to wait, never proof of visibility.
          if(top?.contains(owner)) {
            const box=top.getBoundingClientRect(),style=getComputedStyle(top);
            if((top.scrollHeight>top.clientHeight && /auto|scroll/.test(style.overflowY) && Math.min(x-box.left,box.right-x)<=24) ||
               (top.scrollWidth>top.clientWidth && /auto|scroll/.test(style.overflowX) && box.bottom-y<=24))retry();
          }
          return false;
        }
        // Over a single-line scroller the owner can receive the event
        // while its overlay scrollbar still intercepts highlight hit tests.
        if(mark && CSS.highlights.highlightsFromPoint &&
           !CSS.highlights.highlightsFromPoint(x,y).some(h=>h.highlight===mark)) {
          retry();
          return false;
        }
        return true;
      });
    });
  }
  const questionContent='div[data-testid="user-message-content"][tabindex="0"]';
  function expandControl({node,id,job,hit,focus,list}) {
    if(!node)return;
    const user=isUser(node),bubble='[data-testid="user-message-bubble"]';
    const field=unique(Array.from(node.querySelectorAll(user?bubble:'[data-markdown-root]')));
    if(!field||field.closest(stepSelector)!==node||!shown(field))return;
    const parent=field.parentElement,blocked=excluded+',a,[role=link],pre,code,form,label,[contenteditable=true],[role=dialog],[data-testid*="tool"]';
    const clipped=el=>el.scrollHeight>el.clientHeight+2;
    const candidates=clipped(field)?Array.from(parent.children).filter(el=>
      el!==field && el.matches('button') && !el.closest(bubble+',[data-markdown-root]')):[];
    // Never search the message body for a label or a clickable descendant.
    if(user) {
      if(!node.closest(viewSelector)||field.closest(viewSelector)!==node.closest(viewSelector)||
         adapter.conflicts(field,id)||field.closest(blocked+',[data-markdown-root]')||
         (hit&&(!field.contains(hit.range.startContainer)||!field.contains(hit.range.endContainer))))return;
      const outer=parent!==node && parent.children.length===1 && parent.textContent===field.textContent;
      const folded=el=>clipped(el)&&/hidden|clip/.test(getComputedStyle(el).overflowY);
      // Antigravity 2.43.1 clips the direct content div inside an unclipped
      // bubble. Once expanded it remains focusable but scrolls (overflow:auto).
      const content=unique(Array.from(field.querySelectorAll('[data-testid="user-message-content"]')));
      if(content?.parentElement===field && content.matches(questionContent) &&
         field.matches('div.agy-user-bubble') && parent.matches('.agy-user-bubble-frame') &&
         Array.from(field.childNodes).every(n=>n===content || n.nodeType===Node.COMMENT_NODE ||
           (n.nodeType===Node.TEXT_NODE?!n.textContent.trim():n.matches?.('[aria-hidden=true]'))) &&
         !content.matches('[role]:not([role=group]),[data-markdown-root]') &&
         !content.closest('[contenteditable]:not([contenteditable=false]),[role=textbox],.surface-composer-card') &&
         !content.querySelector('button,[role=button],[role=menuitem],input,textarea,select,form,[contenteditable],pre,code,[data-testid*="tool"]') &&
         (!hit||(content.contains(hit.range.startContainer)&&content.contains(hit.range.endContainer))) &&
         folded(content))candidates.push(content);
      const rendered=!focus && job.promptUnique?promptKey(field.textContent):'';
      const preview=rendered.replace(/(?:…|\.{3})$/u,'');
      const prompt=promptKey(job.prompt||'');
      const truncated=preview.length>=8 && prompt.length>=8 &&
        ((preview.length<prompt.length && prompt.startsWith(preview)) ||
         (rendered!==preview && preview.startsWith(prompt)));
      if(folded(field)||(outer&&folded(parent))||truncated) {
        for(const el of outer?[field,parent]:[field]) {
          if(el.matches('div,span,button') && (!el.hasAttribute('role')||el.matches('[role=button],[role=group]')) &&
             (el.getAttribute('aria-label')?.trim()||el.getAttribute('data-agy-original-aria-label')?.trim()||el.title?.trim()) &&
             !el.querySelector('button,[role=button],input,textarea,select,form,[contenteditable=true],[data-testid*="tool"]'))candidates.push(el);
        }
      }
      if(candidates.length && list.some(n=>n!==node&&isUser(n)&&getStep(n,id)===job.step))return;
    }
    return unique(candidates.filter(el=>{
      if(!shown(el)||el.closest(blocked)||el.querySelector('a,[role=link]')||
        el.parentElement.closest('button,[role=button],[role=menuitem]')||
        el.matches(':disabled,[disabled],[aria-disabled=true],[aria-expanded=true]')||
        el.closest(stepSelector)!==node||adapter.conflicts(el,id)||el.form)return false;
      const forId=el.getAttribute('aria-controls');
      if(forId&&forId!==field.id)return false;
      const names=['aria-label','title','data-agy-original-aria-label'].map(k=>el.getAttribute(k)?.trim()).filter(Boolean);
      return names.length>0&&names.every(s=>/^(?:展开消息|展開訊息|Expand message|メッセージを展開|메시지 펼치기)$/i.test(s));
    }));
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
  function reveal(element,range,node) {
    // scrollIntoView on inline text would also scroll an overflow:hidden
    // ancestor and silently replace the first line of a collapsed message.
    let root=element;
    for(let p=element;p&&p!==node;p=p.parentElement) {
      if(p.scrollHeight>p.clientHeight+2 && /hidden|clip/.test(getComputedStyle(p).overflowY)) {
        root=p;
        // A clipped tail has layout coordinates even when it is invisible.
        // Keep the message in view if no trusted action can uncover it.
        if(range) {
          const box=p.getBoundingClientRect(),target=range.getBoundingClientRect();
          if(target.top<box.top || target.bottom>box.bottom)range=null;
        }
      }
    }
    root.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
    if(!range) return;
    // The target may be a single line in a very tall paragraph, or inside a
    // horizontally scrolling code block nested in the vertical chat list.
    for(let p=element;p;p=p.parentElement) {
      const style=getComputedStyle(p);
      const vertical=p.scrollHeight>p.clientHeight+2 && /auto|scroll/.test(style.overflowY);
      const horizontal=p.scrollWidth>p.clientWidth+2 && /auto|scroll/.test(style.overflowX);
      if(!vertical && !horizontal) continue;
      const isRootScroller=p===document.scrollingElement || p===document.documentElement;
      const v=isRootScroller?{left:0,right:innerWidth,top:0,bottom:innerHeight}:p.getBoundingClientRect();
      const bounds=range.getBoundingClientRect();
      const r=bounds.width<=p.clientWidth&&bounds.height<=p.clientHeight?bounds:
        Array.from(range.getClientRects()).find(r=>r.width&&r.height)||bounds;
      const dx=horizontal && (r.left<v.left||r.right>v.right) ? r.left-v.left-12 : 0;
      const dy=vertical ? r.top-v.top-(isRootScroller?innerHeight:p.clientHeight)*.35 : 0;
      p.scrollBy({left:dx,top:dy,behavior:'instant'});
    }
  }
  const canReceive=id=>!disposed && available && !document.hidden && id===conversation() && isOpen();
  async function navigate(id,job,ticket) {
    const active=()=>ticket===generation && canReceive(id);
    if(!active()) return 'changed';
    removeHighlight();
    const started=Date.now(), totalLimit=started+8200, deadline=started+6400;
    // An invalid keyword authorizes neither expansion nor highlighting. A
    // valid word may be missing from a truncated preview until it expands.
    const key=job.keyword;
    const keyword=key===undefined?'':typeof key==='string'&&key.length<=80&&job.quote.includes(key)
      ? (normalized(key,true)||normalized(key)||null) : null;
    let lastLoad = 0, readyAt=0, opened=0, attempt=0;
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
      const hit=quoteRange(nodes,job,id);
      const focus=focusTarget(hit,keyword);
      if(opened<2 && keyword!==null) {
        const toggle=expandControl({node:hit?.node||unique(nodes),id,job,hit,focus,list});
        if(toggle){
          opened++;
          // This host ignores clicks during text selection. Send its own
          // keyboard action directly, without focusing or clearing anything.
          if(toggle.matches(questionContent)&&document.getSelection()?.isCollapsed===false){
            toggle.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true}));
          }else toggle.click();
          await delay(130);continue;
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
      const element = focus?.range.startContainer.parentElement || node.querySelector('[data-testid="user-message-bubble"]') || node;
      const original=hit?.range.toString();
      const sameTurn=()=>{
        if(!node.isConnected) return false;
        const turn=locate(steps(),id,job);
        return turn && (node===current.user?turn.user===node:turn.answers.includes(node));
      };
      reveal(element,focus?.range,node);
      await delay(100 + attempt * 42);
      // Re-scrolling would restart the scrollbar animation. Wait in place
      // only for a transient hit-test miss, before and after marking.
      let mark=null, pending=false, settleBy=Math.min(totalLimit,Date.now()+900);
      const retry=()=>{pending=true;};
      while(active() && sameTurn() && (!mark || CSS.highlights.get('recap-source')===mark)) {
        pending=false;
        if(!focus || !node.contains(hit.range.startContainer) || hit.range.collapsed ||
           hit.range.toString()!==original)break;
        const checkParts=focus.isKeyword?focus.parts:focus.parts.slice(0,2);
        if(!checkParts.every(part=>visibleText(part,mark,retry,!focus.isKeyword))) {
          if(!pending || Date.now()>=settleBy)break;
          await delay(75);
          continue;
        }
        if(mark) {
          clearFocus = setTimeout(removeHighlight, 7200);
          return hit.level;
        }
        if(!globalThis.Highlight || !globalThis.CSS?.highlights)break;
        mark=new Highlight(hit.range);
        CSS.highlights.set('recap-source',mark);
        // The host may remount Markdown after the first paint.
        await delay(140);
        settleBy=Math.min(totalLimit,Date.now()+900);
      }
      if(!active()) {
        if(mark && CSS.highlights.get('recap-source')===mark) CSS.highlights.delete('recap-source');
        return 'changed';
      }
      if(mark && CSS.highlights.get('recap-source')!==mark)continue;
      if(mark)removeHighlight();
      if(!sameTurn())continue;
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
      if (job.op === 'model') {
        // Never block model reads behind a long jump navigation, and retry briefly across React commits.
        void (async () => {
          let current = '';
          try {
            for (let i = 0; i < 4 && !current && canReceive(id); i++) {
              current = readLiveModel();
              if (!current && i < 3) await delay(65);
            }
          } catch {}
          await request('recap.ack',{nonce:job.nonce,level:'model',model:String(current || '').slice(0,120)},3000).catch(()=>{});
        })();
        return;
      }
      // Preempt any earlier in-flight jump so back-to-back clicks feel immediate.
      const ticket = ++generation;
      void (async () => {
        let level = 'changed';
        try { level = await navigate(id,job,ticket); } catch { level = 'missing'; }
        await request('recap.ack',{nonce:job.nonce,level,model:''},3000).catch(()=>{});
      })();
    } catch { await delay(1100); }
  }
  const canOffer=(active,id)=>!disposed && available && !active && !!id && !document.hidden &&
    document.hasFocus() && !Array.from(document.querySelectorAll(':modal,[role=dialog][aria-modal=true]')).some(shown);
  const updates=mountUpdates?.(request,()=>canOffer(isOpen(),conversation()));
  function sync() {
    frame = 0;
    if (disposed) return;
    if(lastPath!==location.pathname){lastPath=location.pathname;onResume();}
    if(!available){
      updates?.sync(false);
      if(listening){listening='';generation++;removeHighlight();}
      if(btn.isConnected)btn.remove();
      if(composer.isConnected)composer.remove();
      return;
    }
    const active = isOpen(), id = conversation();
    updates?.sync(canOffer(active,id));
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
  function scheduleNow() {
    if (!frame && !disposed) frame = requestAnimationFrame(sync);
  }
  function schedule() {
    if (!frame && !disposed) frame = requestAnimationFrame(sync);
  }
  const ignoreStreamTarget = '[data-testid="agent-response"],[data-testid="user-input-step"],[data-agy-ext-root]';
  const observer = new MutationObserver(records => {
    for (const r of records) {
      const t = r.target?.nodeType === 1 ? r.target : r.target?.parentElement;
      if (!t || !t.closest(ignoreStreamTarget)) { schedule(); return; }
    }
  });
  observer.observe(document.body, {childList:true,subtree:true,attributes:true,
    attributeFilter:['src','hidden','aria-pressed','aria-selected','aria-hidden','inert','data-state','aria-controls','aria-checked','aria-expanded','aria-labelledby','open','aria-modal']});
  const events = ['resize','popstate','focus'];
  for (const type of events) window.addEventListener(type,scheduleNow);
  document.addEventListener('visibilitychange',scheduleNow);
  window.addEventListener('focus',onResume);
  document.addEventListener('visibilitychange',onResume);
  // Clear transient highlight immediately when user manually scrolls or clicks inside the chat.
  const clearOnManual = e => {
    if (clearFocus && e.target?.closest?.('[data-testid="conversation-view"]')) removeHighlight();
  };
  window.addEventListener('wheel', clearOnManual, {passive:true});
  window.addEventListener('pointerdown', clearOnManual, {passive:true});
  const checkTimer=setInterval(onResume,15000);
  // History navigation and CSS transitions need not add DOM nodes. Check
  // only the current route and pane state while the window is visible.
  const paneTimer=setInterval(()=>{
    if(disposed || document.hidden || !available)return;
    if(lastPath!==location.pathname || listening!==(isOpen()?conversation():''))scheduleNow();
  },1000);
  scheduleNow();
  if(!available)void checkEnabled();
  function detach() {
    disposed = true;
    generation++;
    observer.disconnect();sizeObserver?.disconnect();
    updates?.dispose();
    for (const type of events) window.removeEventListener(type,scheduleNow);
    document.removeEventListener('visibilitychange',scheduleNow);
    window.removeEventListener('focus',onResume);
    document.removeEventListener('visibilitychange',onResume);
    window.removeEventListener('wheel', clearOnManual);
    window.removeEventListener('pointerdown', clearOnManual);
    clearInterval(checkTimer);clearInterval(paneTimer);
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    removeHighlight();
    css.remove(); btn.remove(); composer.remove(); notice.remove();
  }
  detach.pane=()=>!disposed && isOpen()?conversation():'';
  return detach;
}

// Only injected when the native updater is present. The closed shadow tree
// keeps the controls out of the app's menu matching and click delegation.
// Neither labels, data attributes nor DOM messages can supply an action.
export function attachUpdates(request,eligible) {
  const host=document.createElement('div');
  host.dataset.agyExtRoot='conversation-recap-sidecar';
  host.dataset.testid='recap-update';
  const root=host.attachShadow({mode:'closed'});
  root.innerHTML=`
    <style>
      :host{all:initial;display:block;position:fixed;top:82px;right:16px;z-index:99990;
        width:min(322px,calc(100vw - 32px));color-scheme:light dark;-webkit-app-region:no-drag}
      section{box-sizing:border-box;max-height:calc(100vh - 98px);overflow:auto;
        background:var(--card,var(--background,light-dark(#fff,#202024)));
        color:var(--foreground,light-dark(#1d1d1f,#f5f5f7));overflow-wrap:anywhere;
        font:13px/1.45 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;
        padding:16px;border:1px solid color-mix(in srgb,currentColor 13%,transparent);
        border-radius:18px;box-shadow:0 12px 42px #111a3624,0 2px 9px #18204512}
      header,footer{display:flex;align-items:center;gap:9px}
      svg{background:linear-gradient(145deg,#13b9e8,#146af2 43%,#6332e7);
        border-radius:9px;padding:3px;flex:none}
      strong{font-size:15px;letter-spacing:-.025em;line-height:1.25}
      p{margin:9px 0 0;opacity:.82;font-variant-numeric:tabular-nums}
      footer{justify-content:flex-end;flex-wrap:wrap;gap:5px;margin-top:14px}
      footer:empty{display:none}
      button{font:inherit;font-weight:500;cursor:pointer;color:inherit;white-space:nowrap;
        padding:6px 11px;border-radius:999px;border:none;background:color-mix(in srgb,currentColor 7%,transparent)}
      .skip{margin-right:auto;background:transparent;padding-inline:5px;font-size:12px}
      .primary{background:#0666c8;color:white;font-weight:600;padding-inline:14px}
      button:hover{box-shadow:inset 0 0 0 100px #80808023}
      button:focus-visible{outline:2px solid #4289fc;outline-offset:2px}
      progress{accent-color:#1781ed;width:100%;height:5px;margin-top:12px}
      @media(max-height:300px){:host{top:8px}section{max-height:calc(100vh - 16px)}}
    </style>
    <section role="region" aria-label="ThreadWarp 更新">
      <div role="status" aria-live="polite" aria-atomic="true">
        <header><svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.15" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M2.5 6.6 6.8 17.7 11.5 7.2 15.8 17.7 21 4.8M16.8 5.5 21 4.8 21.7 9"/></svg><strong></strong></header>
        <p></p>
      </div>
      <progress hidden aria-label="正在更新"></progress><footer></footer>
    </section>`;
  const title=root.querySelector('strong'),description=root.querySelector('p');
  const progress=root.querySelector('progress'),actions=root.querySelector('footer');
  const manual='从 GitHub 的 dc0622/ThreadWarp 发布页下载 Mac 安装包，解压到新文件夹，双击「安装 ThreadWarp.command」。';
  const check='点侧栏底部的版本号，重新检查更新。';
  const hints={
    network:'无法访问 GitHub。请检查网络连接后重试。',
    limited:'GitHub 暂时限制了请求次数。请等待限流解除后再检查更新。',
    refresh:'未能确认可用的正式版。请'+check,
    integrity:'安装包校验失败，已停止安装。请'+check,
    replaced:'同版本安装包已被替换。请等待下一正式版，勿安装此包。',
    storage:'无法使用更新目录。请检查磁盘空间和文件夹权限后重试。',
    disabled:'请确认已用官方 agy 安装 ThreadWarp，并在「概览 → 插件」启用它，再检查更新。',
    modified:'当前插件有本地改动或无法识别。已停止覆盖，请先备份改动并核对安装来源。',
    restored:'已保留原版本。若重试仍失败，请'+manual,
    startup:'无法启动更新程序。请'+manual,
    busy:'另一个窗口正在更新 ThreadWarp。请等它完成，再核对安装版本。',
    reminder:'未能保存提醒设置。请'+check,
    unknown:'先用「检查安装状态.command」核对版本。若缺少此工具或仍是旧版，请'+manual,
  };
  let active=false,disposed=false,busy='',queued=null,view=null,timer,step=0;
  let needsReceipt=false,reservedAt=0,paint=0;
  function trusted(event) {
    return event.isTrusted && !disposed && active && host.parentNode===document.body && eligible();
  }
  function button(label,action,style='') {
    const control=document.createElement('button');
    control.type='button';
    control.textContent=label;
    control.className=style;
    if(action==='later')control.title='24 小时后再提醒';
    control.addEventListener('click',event=>{
      event.stopPropagation();
      // Keyboard Enter/Space on buttons fires PointerEvent('click') with button === -1 in Chromium.
      if(trusted(event) && event.button<=0 && control.parentNode===actions)choose(action);
    });
    actions.append(control);
  }
  function render() {
    if(!active || !view || !eligible()){host.remove();return;}
    const {state,latest,current,canRetry,problem}=view;
    const key=[state,latest,current,canRetry,problem].join('|');
    if(key!==title.dataset.view) {
      title.dataset.view=key;
      progress.hidden=state!=='installing';
      actions.replaceChildren();
      if(state==='available') {
        title.textContent='ThreadWarp 有新版本';
        description.textContent='当前 '+current+'  →  正式版 '+latest;
        button('跳过此版','skip','skip');
        button('稍后','later');
        button('立即更新','install','primary');
      } else if(state==='installing') {
        title.textContent='正在更新 ThreadWarp';
        description.textContent='请先保存草稿。安装 '+latest+' 后，完全退出并重新打开 Antigravity 即可生效。';
      } else if(state==='installed') {
        title.textContent='ThreadWarp '+latest+' 已安装';
        description.textContent='请保存草稿，完全退出并重新打开 Antigravity。';
        button('知道了','close','primary');
      } else {
        title.textContent='ThreadWarp '+(latest?latest+' ':'')+'更新未完成';
        description.textContent=hints[problem];
        button('关闭','close');
        if(canRetry)button('重试','install','primary');
      }
    }
    if(!host.isConnected)document.body.append(host);
  }
  root.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !event.isComposing && trusted(event) && view?.state!=='installing') {
      event.stopPropagation();event.preventDefault();
      choose(view?.state==='available'?'later':'close');
    }
  });
  function refresh() {
    if(busy)return;
    // A suspended window must not reuse an unseen card after another window
    // could have acquired the service's 90-second reservation.
    if(needsReceipt && view?.state==='available' && Date.now()-reservedAt>=90000) {
      view=null;
      host.remove();
    }
    void run(view?'status':'poll');
  }
  function schedule() {
    clearTimeout(timer);
    if(!active || disposed || busy)return;
    // Recheck the local cache at 2 s and 8 s after activation, then every
    // 15 s. Only the native service decides when to contact GitHub.
    const interval=view?.state==='installing'?850:([2000,6000][step++]??15000);
    timer=setTimeout(refresh,interval);
  }
  // A poll reserves a prompt briefly. Acknowledge it only after the card
  // actually reaches a foreground frame with unobstructed controls.
  function confirmVisible() {
    if(paint || !needsReceipt || !host.isConnected || view?.state!=='available')return;
    paint=requestAnimationFrame(()=>{
      paint=0;
      if(!active || busy || view?.state!=='available' || !eligible() ||
         !host.isConnected || host.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})===false)return;
      if(Array.from(actions.children).every(el=>{
        const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
        return r.width>0 && r.height>0 && document.elementFromPoint(x,y)===host && root.elementFromPoint(x,y)===el;
      }))void run('shown');
    });
  }
  function choose(action) {
    if(!view)return;
    // A foreground click can coincide with a status read. Keep one real
    // click, and only for the exact offer that was visible at that moment.
    if(busy==='status' || busy==='shown'){queued??={action,view};return;}
    if(busy)return;
    if(action==='close'){view=null;render();schedule();return;}
    void run(action);
  }
  function failed(reply) {
    // Older bridges omit the category. Never display unrecognized response text.
    const problem=Object.hasOwn(hints,reply?.problem)?reply.problem:'unknown';
    const canRetry=reply?.canRetry===true && reply.latest===view.latest && !reply.muted && reply.enabled!==false;
    // An unchanged status read must not discard a queued click on the same offer.
    if(view.state!=='error' || view.problem!==problem || view.canRetry!==canRetry)
      view={...view,state:'error',problem,canRetry};
  }
  async function run(action) {
    if(disposed || busy || !active)return;
    if(!eligible()){sync(false);return;}
    clearTimeout(timer);
    busy=action;
    const choice=action!=='poll' && action!=='status';
    if(action==='install') {view={...view,state:'installing'};render();}
    const data=choice?{action,version:view.latest}:{action};
    if(action==='poll')reservedAt=Date.now();
    let reply;
    try {reply=await request('recap.update',data,12000);} catch {}
    busy='';
    if(disposed)return;
    if(action==='shown' && reply?.ok){needsReceipt=false;step=0;}
    if(action==='poll') {
      if(reply?.prompt===true){view=reply;needsReceipt=true;}
    } else if(action==='skip'||action==='later') {
      view=reply?.ok || reply?.state==='unsupported' ? null : {...view,state:'error',canRetry:false,problem:'reminder'};
    } else if(reply?.state==='installed' || reply?.state==='installing') {
      view={...(view||{}),state:reply.state,latest:reply.latest||view?.latest||''};
    } else if(view?.state==='installing' && reply?.state==='error') {
      failed(reply);
    } else if(reply?.state==='unsupported' || reply?.muted || reply?.enabled===false ||
              ['current','idle'].includes(reply?.state) ||
              (reply?.state==='available' && view && reply.latest!==view.latest)) {
      view=null;
    } else if(reply?.state==='error' || !reply?.ok) {
      // A background network failure must not replace an untouched offer
      // with an unsolicited error. Installation failures remain actionable.
      if(view && (view.state!=='available' || reply?.canRetry))failed(reply);
    }
    const pending=queued;
    queued=null;
    if(pending && pending.view===view && active && eligible()){choose(pending.action);return;}
    render();schedule();
    if(action!=='shown')confirmVisible();
  }
  function sync(visible) {
    if(disposed || active===visible)return;
    active=visible;step=0;
    if(active)refresh();
    else {queued=null;clearTimeout(timer);cancelAnimationFrame(paint);paint=0;host.remove();}
  }
  // Background windows may stop rendering animation frames immediately.
  function suspend(){if(document.hidden || !document.hasFocus())sync(false);}
  window.addEventListener('blur',suspend);
  document.addEventListener('visibilitychange',suspend);
  return {
    sync,
    dispose() {
      sync(false);disposed=true;
      window.removeEventListener('blur',suspend);
      document.removeEventListener('visibilitychange',suspend);
    },
  };
}
