// Only a timed loopback reader publishes a deadline. The page may outlive
// that server, and its current draft can still be downloaded as a Blob.
const readerExpiresAt=smart.offline && Number.isSafeInteger(window.sidecar?.readerExpiresAt) && window.sidecar.readerExpiresAt>0 ?
  window.sidecar.readerExpiresAt : 0;
let readerEnded=false;
function readerExpired() {
  return readerEnded || (readerExpiresAt>0 && Date.now()>=readerExpiresAt);
}
function readerRestart() {
  return smart.snapshot ? '请重开 Read.cmd。' :
    typeof windowsExample==='boolean' && windowsExample ? '请重开 Preview.cmd。' : '请重新启动预览。';
}
function requireReader() {
  if (readerExpired()) throw Error('本机服务已结束。'+readerRestart());
}
// Run before hiding or disabling a control. Esc may still need to return
// from the keyboard guide even when focus is currently inside the tray.
function retireReaderFocus(...controls) {
  if (smart.panelOwner && controls.includes(smart.panelOwner)) smart.panelOwner=$('btn-export');
  if (controls.includes(document.activeElement)) $('btn-export').focus({preventScroll:true});
}
function installReaderLifetime() {
  const end=readerExpiresAt;
  if (!end) return;
  if (typeof bindReaderAlerts==='function') smart.readerAlerts=bindReaderAlerts();
  const bar=document.createElement('div');
  bar.id='reader-lifetime';
  bar.hidden=true;
  bar.innerHTML='<span role="status"></span>'+
    (smart.progressPanel?'<button type="button" id="reader-marks" aria-controls="progress-fold" hidden>阅读进度</button>':'')+
    '<button type="button" data-panel="export" aria-controls="tool-panel">导出</button>'+
    '<button type="button" aria-label="收起服务时间提醒">'+icon('ic-close')+'</button>';
  bar.lastElementChild.onclick=()=>{bar.hidden=true;};
  document.querySelector('.app .foot').after(bar);
  function notice(id,target) {
    const note=document.createElement('p');
    note.id=id;
    note.hidden=true;
    note.className='reader-time';
    note.setAttribute('role','status');
    target.after(note);
    return note;
  }
  const tray=notice('export-lifetime',$('tool-panel').querySelector('header'));
  const drawer=notice('drawer-lifetime',$('drawer-status'));
  const warning=5*60*1000;
  const latest=performance.now()+Math.min(30*60*1000,end-Date.now());
  let timer, warned=false;
  function sync() {
    clearTimeout(timer);
    if (readerEnded) return;
    const remaining=Math.min(end-Date.now(),latest-performance.now());
    if (remaining>warning) {
      timer=setTimeout(sync,remaining-warning);
      return;
    }
    if (remaining>0) {
      timer=setTimeout(sync,remaining);
      if (warned) return;
      warned=true;
    } else {
      readerEnded=true;
      smart.progressPanel?.expire();
      refreshPending(false);
      fileFeedback('');
      if ($('drawer').open) {
        const moving=state.drawerTarget;
        const focused=document.activeElement;
        invalidateDrawer();
        if (moving) $('drawer-status').textContent='保留上一次载入的原文。';
        $('drawer-candidates').hidden=true;
        $('drawer-jump-card').disabled=false;
        for (const id of ['drawer-prev','drawer-next','btn-copy','btn-copy-raw']) $(id).disabled=true;
        if ($('manual-copy').hidden) $('copy-notice').textContent='已停止核对原文。';
        if (focused.disabled || $('drawer-candidates').contains(focused)) $('drawer-close').focus({preventScroll:true});
      }
      if (smart.panel==='search') syncLiteralOptions();
      if (!state.recap) {
        bar.querySelector('[data-panel]').hidden=true;
        render();
      }
    }
    const time=new Date(end).toTimeString().slice(0,8);
    const message=readerEnded?'服务已结束。':'服务将于 '+time+' 结束。';
    bar.hidden=tray.hidden=drawer.hidden=false;
    bar.querySelector('span').textContent=readerEnded?
      (state.recap?'已结束，可导出。':message)+readerRestart():
      message+(smart.progressPanel?'':'请先导出。');
    if (!readerEnded) smart.progressPanel?.sync();
    tray.textContent=readerEnded?'服务已结束。':'服务 '+time+' 结束。';
    const tip=document.createElement('span');
    tip.textContent=readerEnded?'关闭前请下载。':'请先下载。';
    tray.append(tip);
    drawer.textContent=message+(readerEnded?readerRestart():'关闭原文后可导出。');
  }
  // A suspended tab may skip either boundary. Never restart from page load.
  document.addEventListener('visibilitychange',sync);
  window.addEventListener('pageshow',sync);
  window.addEventListener('focus',sync);
  window.addEventListener('pagehide',()=>clearTimeout(timer));
  sync();
}
