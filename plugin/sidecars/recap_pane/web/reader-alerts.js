// Optional, tab-local metadata checks. Nothing runs on the server between
// requests. A notice is a cue to refresh, never permission to replace text.
function bindReaderAlerts() {
  const toggle=$('file-alerts'),note=$('file-alert-note'),help=$('snapshot-help');
  const refresh=$('refresh-file'),top=$('btn-top'),caption=top.querySelector('span');
  const title=document.title,home=caption.textContent,tip=top.title;
  const active='本页可见时每 10 秒查文件信息。';
  let owner='',waiting=false,request=null,timer,away=false;
  toggle.parentElement.hidden=false;
  toggle.title=toggle.parentElement.title;
  function display(text='',badge='') {
    waiting=!!badge;
    toggle.checked=!!owner;
    note.textContent=text;
    if (text) toggle.setAttribute('aria-describedby',note.id);
    else toggle.removeAttribute('aria-describedby');
    help.hidden=!!text;
    note.toggleAttribute('data-alert',waiting);
    top.toggleAttribute('data-alert',waiting);
    caption.textContent=badge || home;
    top.title=badge?text+' 回到顶部':tip;
    top.setAttribute('aria-label',badge?badge+'，回到顶部':tip);
    document.title=badge?badge+' · '+title:title;
  }
  function pause() {
    clearTimeout(timer);
    request?.abort();
    request=null;
  }
  function stop(text='',badge='') {
    pause();
    owner='';
    display(text,badge);
  }
  function verifyPage() {
    if (owner && (owner!==state.boundConvId || owner!==readBoundConversationId() || !state.recap))
      stop('阅读页已切换，提醒已停。');
  }
  function ready() {
    verifyPage();
    return owner && !waiting && !away && !document.hidden && !readerExpired() &&
      refresh.getAttribute('aria-busy')!=='true';
  }
  async function check() {
    if (!ready() || request) return;
    const ctrl=request=new AbortController();
    let result;
    try {
      result=await postTo('file-state',{conversationId:owner,fingerprint:state.recap.fingerprint},ctrl.signal);
    } catch { /* Keep the current page usable if the console closed. */ }
    if (request!==ctrl) return;
    request=null;
    if (!ready()) return;
    if (!result?.ok) return stop('提醒已停，请重开 Read.cmd。','已停');
    if (result.state==='same') {
      timer=setTimeout(check,10000);
    } else if (result.state==='changed') {
      display('文件有变动，点「刷新文件」查看。','有变动');
    } else if (result.state==='other_page') {
      display('另一页已刷新，点「刷新文件」同步。','待同步');
    } else {
      const reason=result.state==='replaced'?'原件已更换':'无法核对原件';
      stop(reason+'，提醒已停。请重开 Read.cmd。','已停');
    }
  }
  function sync(pending) {
    if (readerExpired()) {
      if (smart.panelOwner===toggle) smart.panelOwner=$('btn-export');
      if (document.activeElement===toggle) $('btn-export').focus({preventScroll:true});
      toggle.disabled=true;
      return stop();
    }
    toggle.disabled=refresh.disabled;
    pause();
    if (pending) display(owner?active:'');
    else if (ready()) timer=setTimeout(check,10000);
  }
  toggle.onchange=()=>{
    if (!toggle.checked || readerExpired()) return stop();
    owner=state.boundConvId;
    display(active);
    void check();
  };
  // The rail only takes you to Refresh. Holding Enter during the focus
  // change must never count as permission to reread the selected file.
  refresh.addEventListener('keydown',event=>{
    if (event.repeat && event.key==='Enter') event.preventDefault();
  });
  top.addEventListener('click',()=>{
    if (waiting) (owner?refresh:toggle).focus({preventScroll:true});
  });
  function resume() {pause();void check();}
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('message',verifyPage);
  window.addEventListener('pagehide',()=>{away=true;pause();});
  window.addEventListener('pageshow',()=>{away=false;resume();});
  return {stop,sync};
}
