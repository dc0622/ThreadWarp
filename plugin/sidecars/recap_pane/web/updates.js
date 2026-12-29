// Only the native sidecar has an update service. No conversation fields,
// links or filenames are needed for any of these requests.
function installUpdateControls() {
  const card=$('update-card'), title=$('page-title'), entry=$('update-open');
  const brand=document.createElement('button');
  brand.type='button';
  brand.id='update-brand';
  brand.textContent=title.textContent;
  brand.setAttribute('aria-controls',card.id);
  brand.setAttribute('aria-expanded','false');
  title.replaceChildren(brand);
  entry.prepend($('runtime-version'));
  const shortcut=$('update-shortcut'), entries=[entry,brand,shortcut];
  entry.hidden=shortcut.hidden=false;
  const community=communityPanel();
  const close=$('update-close'), auto=$('update-auto'), install=$('update-install'), check=$('update-check');
  const actions=$('update-actions'), later=$('update-later'), skip=$('update-skip');
  const labels={
    idle:'ThreadWarp 更新', checking:'正在检查更新', current:'已是最新版本',
    available:'ThreadWarp 有新版本', installing:'正在更新 ThreadWarp',
    installed:'新版已安装', error:'更新遇到问题', unsupported:'当前无法更新',
  };
  let info={state:'idle',current:runtimeVersion}, owner=null, offer=null, frame=0, active=null, timer, awaitingInstall=false;
  const write=(node,text)=>{if(node.textContent!==text)node.textContent=text;};
  const working=()=>info.state==='checking' || info.state==='installing';
  const canPrompt=()=>!document.hidden && !smart.panel && !smart.source && !smart.job &&
    !smart.fastLoading && !smart.jumpBusy && !$('drawer').open && $('toast').hidden &&
    (!$('enhanced-card') || $('enhanced-card').hidden) &&
    !document.activeElement?.matches('input,textarea,select,[contenteditable=true]');
  function paint(){
    const focused=document.activeElement;
    const stage=active?.action==='install'?'installing':active?.action==='check'?'checking':info.state;
    const busy=stage==='installing' || stage==='checking';
    const ready=stage==='available', retry=stage==='error' && info.canRetry===true && !!info.latest;
    const offered=ready || retry;
    const restart=stage==='installed' || (stage==='unsupported' && !!info.latest);
    const badge=(ready && info.enabled && !info.muted) || restart || retry;
    const label=restart?'重启后生效':stage==='installing'?'更新中':badge?'有新版本':'版本与更新';
    brand.toggleAttribute('data-badge',badge);
    shortcut.toggleAttribute('data-badge',badge);
    shortcut.title='关于与更新 · '+label;
    brand.title='ThreadWarp '+runtimeVersion+' · '+label;
    brand.setAttribute('aria-description',brand.title);
    write($('update-label'),label);
    card.dataset.state=stage;
    card.setAttribute('aria-busy',String(busy));
    const ahead=stage==='current' && info.latest && info.latest!==runtimeVersion;
    write($('update-heading'),restart && stage==='unsupported'?'重启后生效':ahead?'当前版本高于正式版':labels[stage]);
    write($('update-current'),'v'+runtimeVersion);
    const next=$('update-new');
    next.hidden=!info.latest || info.latest===runtimeVersion || !(offered || stage==='installed' || stage==='installing');
    write(next,next.hidden?'':'v'+info.latest);
    const when=new Date(info.checkedAt);
    const message={
      idle:'检查是否有可用的新版本。', checking:'正在向 GitHub 查询正式版。',
      current:info.checkedAt>0 && !isNaN(when)
        ?'上次检查 '+when.toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'已完成检查。',
      available:'安装后，请完全退出并重新打开 Antigravity。',
      installing:'正在下载、校验并安装。请保持 Antigravity 运行。',
      installed:'请先另存未发送的草稿，等回复结束并保存工作，再用 ⌘Q 完全退出并重新打开 Antigravity。',
      unsupported:info.error || '请在 Mac 版 Antigravity 中检查更新。',
      error:info.error || '暂时无法检查更新，请稍后重试。',
    };
    write($('update-info'),message[stage]);
    actions.hidden=!offered && stage!=='installing';
    later.hidden=skip.hidden=!ready;
    write(install,retry?'重试更新':stage==='installing'?'正在更新…':'立即更新');
    $('community').hidden=$('update-settings').hidden=stage==='installed' || stage==='unsupported';
    community.sync(info,!active && !busy);
    write(check,stage==='checking'?'正在检查…':stage==='error'?'重新检查':'检查更新');
    if(active?.action!=='configure')auto.checked=info.enabled===true;
    const locked=busy || !!active && !active.read;
    for(const button of [install,check,later,skip])button.setAttribute('aria-disabled',String(locked));
    auto.setAttribute('aria-disabled',String(stage==='installing' || !!active && !active.read || typeof info.enabled!=='boolean'));
    if(!card.hidden && card.contains(focused) && !focused.getClientRects().length)
      close.focus({preventScroll:true});
  }
  function clearOffer(){
    offer=null;
    if(frame)cancelAnimationFrame(frame);
    frame=0;
  }
  function show(button){
    if(button){
      clearOffer();
      closePanel();
      closeKeyword();
      window.__twCloseEnhanced?.();
    }
    owner=button;
    card.toggleAttribute('data-prompt',!button);
    card.hidden=false;
    card.scrollTop=0;
    for(const item of entries)item.setAttribute('aria-expanded','true');
    // A background prompt never grabs focus from the reader.
    if(button)close.focus({preventScroll:true});
  }
  function dismiss(restore=false,action='',silent=false){
    if(card.hidden)return;
    // A manual visit may have shown a new release before the next poll.
    // Closing it should not immediately produce a second, automatic prompt.
    const defer=action || (info.state==='available' && !info.muted && (!offer || restore)?'later':'');
    const target=owner;
    card.hidden=true;
    community.reset();
    clearOffer();
    owner=null;
    for(const item of entries)item.setAttribute('aria-expanded','false');
    if(restore)target?.focus({preventScroll:true});
    if(defer && !silent)void request(defer,{version:info.latest});
  }
  window.__twCloseUpdates = () => dismiss(false, '', true);
  function expireOffer(){
    if(!offer)return;
    // Count from the start of the poll. A suspended or slow window cannot
    // revive an old 90-second reservation now owned by another window.
    const age=Date.now()-offer.start;
    if(age>=0 && age<90000)return;
    clearOffer();
    if(!owner && !card.hidden)dismiss(false,'',true);
  }
  function presentOffer(){
    expireOffer();
    if(!offer || owner || !canPrompt())return;
    if(card.hidden)show(null);
    if(frame)return;
    const ticket=offer;
    // Allow a paint before checking that the prompt actually reached the
    // visible pane. A hidden window or covered button is not an impression.
    frame=requestAnimationFrame(()=>{
      frame=requestAnimationFrame(()=>{
        frame=0;
        expireOffer();
        if(offer!==ticket || owner || !canPrompt() || card.hidden || !card.isConnected ||
           card.dataset.state!=='available' || info.latest!==ticket.version ||
           !card.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return;
        const r=install.getBoundingClientRect();
        if(!r.width || !r.height || !install.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))return;
        clearOffer();
        // This receipt cannot lock the controls or redraw over a later click.
        void postTo('update',{action:'shown',version:ticket.version},AbortSignal.timeout(5000)).catch(()=>{});
      });
    });
  }
  async function request(action,params={}){
    const read=action==='status' || action==='poll';
    if(active && (read || !active.read))return;
    active?.controller.abort();
    clearTimeout(timer);
    const task=active={action,read,start:Date.now(),controller:new AbortController()};
    if(!read)paint();
    let timeout;
    try{
      const result=await Promise.race([
        postTo('update',{action,...params},task.controller.signal),
        new Promise((_,reject)=>{timeout=setTimeout(()=>{task.controller.abort();reject(Error());},action==='install'?90000:20000);}),
      ]);
      if(active!==task)return;
      if(!result || !Object.hasOwn(labels,result.state) || result.current!==runtimeVersion ||
        (result.latest && (typeof result.latest!=='string' || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(result.latest))) ||
        (result.state==='available' && (!result.latest || result.ok!==true)))throw Error();
      // Other windows share these preferences. Retire a muted or superseded
      // offer without writing a new snooze over the other window's choice.
      if(action==='status' && !card.hidden && !owner && info.state==='available' && result.state!=='unsupported'){
        if(result.muted || !result.enabled || result.state==='current' || result.state==='idle' ||
           (result.state==='available' && result.latest!==info.latest))dismiss(false,'',true);
        else if(result.state==='checking' || result.state==='error' && !result.canRetry)return;
      }
      info=result;
      if(action==='poll' && result.prompt===true && card.hidden)offer={version:result.latest,start:task.start};
      if(info.state!=='available' || info.latest!==offer?.version || info.muted || !info.enabled)clearOffer();
    }catch{
      if(active!==task)return;
      info={...info,ok:false,state:'error',canRetry:false,error:'未能连接更新服务。请稍后重新检查。'};
      clearOffer();
    }finally{
      clearTimeout(timeout);
      if(active===task){
        active=null;
        paint();
        presentOffer();
        // A user may have put the progress card away while reading.
        if(awaitingInstall && !working() && (!card.hidden || canPrompt())){
          awaitingInstall=false;
          if(card.hidden)show(null);
        }
        if((action==='later' || action==='skip') && !info.ok)toast('未能保存提醒设置，请稍后重试。');
        if(working() && !document.hidden)timer=setTimeout(refresh,1000);
      }
    }
  }
  function refresh(){
    expireOffer();
    if(document.hidden)return;
    void request(card.hidden && !working() && canPrompt()?'poll':'status');
  }
  for(const button of entries)button.onclick=()=>{
    if(!card.hidden && owner){dismiss();return;}
    show(button);
    void request('status');
  };
  check.onclick=()=>{if(check.getAttribute('aria-disabled')!=='true')void request('check');};
  auto.onclick=e=>{
    if(auto.getAttribute('aria-disabled')==='true'){e.preventDefault();return;}
    void request('configure',{enabled:auto.checked});
  };
  install.onclick=e=>{
    if(!e.isTrusted || card.hidden || actions.hidden || install.getAttribute('aria-disabled')==='true' || !info.latest ||
       !(info.state==='available' || (info.state==='error' && info.canRetry===true)))return;
    awaitingInstall=true;
    void request('install',{version:info.latest});
  };
  close.onclick=()=>dismiss(true);
  for(const [button,action] of [[later,'later'],[skip,'skip']]){
    button.onclick=()=>{if(button.getAttribute('aria-disabled')!=='true')dismiss(true,action);};
  }
  document.addEventListener('click',e=>{
    if(!card.hidden && !card.contains(e.target) && !entries.some(button=>button.contains(e.target))){
      dismiss(false,'',Boolean($('enhanced-shortcut')?.contains(e.target)));
    }
  },true);
  document.addEventListener('keydown',e=>{
    if(card.hidden || $('drawer').open)return;
    if(e.key==='Escape' && !e.isComposing){
      e.preventDefault();
      e.stopPropagation();
      dismiss(card.contains(e.target));
    }else if(card.contains(e.target) && !e.ctrlKey && !e.metaKey && e.key!=='Tab')e.stopPropagation();
    else if((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='f')dismiss();
    else if(e.key==='Tab' && card.contains(e.target)){
      const buttons=[...card.querySelectorAll('button,input,select,a[href]')].filter(el=>el.getClientRects().length);
      if(e.target===(e.shiftKey?buttons[0]:buttons.at(-1))){
        if(owner)e.preventDefault();
        dismiss(true);
      }
    }
  },true);
  paint();
  refresh();
  setTimeout(refresh,2000);
  setTimeout(refresh,8000);
  setInterval(refresh,15000);
  document.addEventListener('visibilitychange',refresh);
  card.addEventListener('scroll',presentOffer,{passive:true});
  window.addEventListener('resize',presentOffer);
}


// Selection never changes the installer channel. Only public identifiers
// validated below are used to build links. Never render GitHub HTML.
function communityPanel(){
  const selector=$('activity-feed'), refresh=$('activity-refresh'), list=$('activity-list');
  const time=$('activity-time'), link=$('activity-link'), repo='https://github.com/dc0622/ThreadWarp/';
  const format=(ms,clock=false)=>Number.isFinite(ms) && ms>0 && !isNaN(new Date(ms))
    ?new Date(ms).toLocaleString('zh-CN',clock?{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}:
      {year:'numeric',month:'2-digit',day:'2-digit'}):'';
  const content=$('activity-content'), footer=$('activity-footer'), result=$('activity-result');
  const synced=$('activity-synced'), error=$('activity-error');
  // Two short read-only lists, scoped to this page. Never reuse another
  // source's records or surface them in the stable installer.
  const snapshots=new Map();
  let latest={}, previous='', active=null, lastRefresh=0;
  function row(kind,{id,title,date}){
    const item=document.createElement('div'), meta=document.createElement('small'), badge=document.createElement('span');
    const heading=document.createElement('strong'), stamp=document.createElement('time');
    const label=kind==='commit'?id.slice(0,7):({stable:'稳定版',release:'正式版',preview:'预发布'})[kind]+' '+id;
    item.className='activity-row';
    item.dataset.kind=kind;
    item.dataset.id=id;
    badge.className='activity-badge';
    badge.textContent=label;
    if(kind==='commit')badge.title=id;
    const published=new Date(date);
    stamp.textContent=format(date,kind!=='stable' && published.getFullYear()===new Date().getFullYear());
    if(stamp.textContent){
      stamp.dateTime=published.toISOString();
      stamp.title=published.toLocaleString('zh-CN');
    }
    meta.append(badge,stamp);
    const action=document.createElement(kind==='stable'?'button':'a');
    if(kind==='stable'){
      // Keep the stable release and its plain-text notes tied to the single
      // verified tag link in the footer.
      action.type='button';
      action.setAttribute('role','link');
      action.onclick=()=>link.click();
    }else{
      action.href=repo+(kind==='commit'?'commit/':'releases/tag/')+id;
      action.target='_blank';
      action.rel='noopener noreferrer';
      action.referrerPolicy='no-referrer';
    }
    // Omit only a matching house prefix already shown by the badge.
    const prefix='ThreadWarp '+id.replace(/^v(?=\d)/,'')+' · ';
    const subject=kind!=='commit' && title.startsWith(prefix)?title.slice(prefix.length).trim() || title:title;
    action.className='activity-title';
    action.textContent=subject;
    if(subject!==title)action.title=title;
    action.setAttribute('aria-label',subject+'，'+label+'，在新窗口打开 GitHub 记录');
    action.append(link.querySelector('svg').cloneNode(true));
    heading.append(action);
    item.append(meta,heading);
    return item;
  }
  function recordsFor(feed,items){
    const commits=feed==='commits';
    return items.slice(0,5).filter(item=>
      typeof item?.id==='string' && typeof item.title==='string' && item.title.trim() && format(item.date) &&
      (commits?/^[a-f0-9]{40}$/.test(item.id):
        typeof item.preview==='boolean' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(item.id)));
  }
  function feedStatus(snapshot,state,detail,count){
    let label='已同步 '+(snapshot?.records.length || 0)+' 条', prefix='';
    if(count){label='新增 '+count+' 条';prefix='同步于 ';}
    else if(state==='loading'){label=snapshot?'正在刷新…':'正在读取 GitHub…';prefix='上次同步 ';}
    else if(state==='failed'){label=snapshot?'刷新失败':'读取失败';prefix='上次同步 ';}
    time.dataset.state=count?'new':state;
    if(result.textContent!==label)result.textContent=label;
    if(error.textContent!==detail)error.textContent=detail;
    const stamp=format(snapshot?.checkedAt,true);
    synced.textContent=stamp && prefix+stamp;
    if(stamp)synced.dateTime=new Date(snapshot.checkedAt).toISOString();
    else synced.removeAttribute('datetime');
    time.hidden=false;
  }
  function renderFeed(feed,snapshot,state,detail='',added=[]){
    const records=snapshot?.records || [], key=JSON.stringify([feed,records]);
    const card=$('update-card'), top=card.getBoundingClientRect().top;
    const focused=document.activeElement?.closest('#activity-content a');
    // When the controls have scrolled away, anchor the first readable
    // link still present in this feed. Scrolling never moves keyboard focus.
    const anchor=focused || (selector.getBoundingClientRect().bottom<top?
      [...content.children].find(el=>el.getBoundingClientRect().bottom>top+20 &&
        records.some(r=>r.id===el.dataset.id))?.querySelector('a'):null);
    const before=anchor?.getBoundingClientRect().top;
    feedStatus(snapshot,state,detail,added.length);
    // Keep the actual link node for unchanged records, including failures
    // and manual checks. Only the status line needs to change.
    if(previous!==key){
      const rows=records.map(record=>row(feed==='commits'?'commit':record.preview?'preview':'release',record));
      content.replaceChildren(...rows);
      previous=key;
    }
    if(!records.length && snapshot && !content.textContent)content.textContent='暂无公开记录。';
    for(const el of content.children){
      const fresh=added.includes(el.dataset.id);
      if(fresh===el.hasAttribute('data-new'))continue;
      el.toggleAttribute('data-new',fresh);
      if(fresh)el.querySelector('a').setAttribute('aria-description','本次新增');
      else el.querySelector('a').removeAttribute('aria-description');
    }
    if(anchor){
      const id=anchor.closest('.activity-row').dataset.id;
      const next=[...content.children].find(el=>el.dataset.id===id)?.querySelector('a');
      if(next){
        if(focused && next!==focused)next.focus({preventScroll:true});
        card.scrollTop+=next.getBoundingClientRect().top-before;
      }else if(focused)selector.focus();
    }
  }
  function stable(){
    const {publication:pub,latest:version,checkedAt}=latest;
    const key=JSON.stringify([version,pub]);
    const syncTime=checkedAt?'上次同步 '+format(checkedAt,true):'';
    if(!time.hidden){
      time.hidden=true;
      result.textContent=synced.textContent=error.textContent='';
      synced.removeAttribute('datetime');
    }
    if(footer.textContent!==syncTime)footer.textContent=syncTime;
    if(previous===key)return;
    previous=key;
    content.setAttribute('aria-live','polite');
    content.replaceChildren();
    link.href=repo+'releases';
    if(!version || !pub || !/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(version)){
      content.textContent='点「检查更新」获取 GitHub 正式版说明。';
      return;
    }
    link.href=repo+'releases/tag/v'+version;
    content.append(row('stable',{title:pub.title || 'ThreadWarp v'+version,id:'v'+version,date:pub.date}));
    if(Array.isArray(pub.highlights) && pub.highlights.length){
      const ul=document.createElement('ul');
      for(const line of pub.highlights.slice(0,3)){
        const item=document.createElement('li');
        item.textContent=line;
        ul.append(item);
      }
      content.append(ul);
    }
  }
  async function load(mode){
    active?.abort();
    active=null;
    const automatic=mode==='auto', feed=selector.value;
    refresh.hidden=feed==='stable';
    refresh.removeAttribute('aria-disabled');
    if(refresh.hidden){
      list.removeAttribute('aria-busy');
      return stable();
    }
    const task=active=new AbortController(), cached=snapshots.get(feed);
    list.setAttribute('aria-busy','true');
    link.href=repo+(feed==='commits'?'commits/main/':'releases');
    if(!automatic){
      refresh.setAttribute('aria-disabled','true');
      content.setAttribute('aria-live','off');
      footer.textContent='仅供浏览';
      renderFeed(feed,cached,'loading');
    }
    const timeout=setTimeout(()=>task.abort(),18000);
    try{
      const data=await postTo('update',{action:'activity',feed,mode},task.signal);
      if(active!==task || (automatic && data?.paused))return;
      if(!data?.ok || !Array.isArray(data.items)){
        // Round up so a time displayed to the minute never invites an early retry.
        const retry=Number.isFinite(data?.retryAt)?format(Math.ceil(data.retryAt/60000)*60000,true):'';
        renderFeed(feed,cached,'failed',retry?'GitHub 请求受限，'+retry+' 后再试。':
          data?.error || '无法读取社区动态，请稍后重试。');
        return;
      }
      const records=recordsFor(feed,data.items);
      const added=cached?records.filter(r=>!cached.records.some(old=>old.id===r.id)).map(r=>r.id):[];
      const snapshot={records,checkedAt:data.checkedAt};
      snapshots.set(feed,snapshot);
      renderFeed(feed,snapshot,'ready','',added);
    }catch{
      if(active===task)renderFeed(feed,cached,'failed','未能读取社区动态，请稍后重试。');
    }finally{
      clearTimeout(timeout);
      if(active===task){
        active=null;
        list.removeAttribute('aria-busy');
        lastRefresh=Date.now();
        refresh.removeAttribute('aria-disabled');
      }
    }
  }
  selector.onchange=()=>void load();
  refresh.onclick=()=>{if(refresh.getAttribute('aria-disabled')!=='true')void load('refresh');};
  return {
    sync(info,canRefresh){
      latest=info;
      if(selector.value==='stable')stable();
      else if(canRefresh && info.enabled && !active && !document.hidden && !$('community').hidden && !$('update-card').hidden){
        const age=Date.now()-lastRefresh;
        if(age>=120000 || age < -60000)void load('auto');
      }
    },
    reset(){
      selector.value='stable';
      void load();
    }
  };
}
