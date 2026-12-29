// Bound only on an explicitly selected, offline transcript. The progress
// file stays in this tab. Send only a salt and the temporary reader ID.
function bindProgress() {
  const fold=$('progress-fold'), picker=$('progress-input'), save=$('progress-save'), pick=$('progress-pick');
  const review=$('progress-review'), status=$('progress-status');
  const shortcut=$('progress-open');
  let request, busy=false, sequence=0, shown=null;
  const active=()=>fold.open && smart.panel==='export';
  const io=progressActions(async (salt,conversationId)=>{
    request=new AbortController();
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(5000)]);
    try {
      const result=await postTo('progress',{conversationId,salt},signal);
      return result.ok && result.witness;
    } catch {throw new Error('no-proof');}
  },()=>$('refresh-file').getAttribute('aria-busy')==='true');
  function sync() {
    const ended=readerExpired(), reminder=$('reader-marks');
    fold.hidden=state.phase!=='ready' || !state.recap || (ended && !fold.open);
    shortcut.hidden=fold.hidden || ended;
    shortcut.setAttribute('aria-expanded',String(active()));
    if (reminder) {
      reminder.hidden=shortcut.hidden || reminder.parentElement.hidden || !!state.recap.stats?.malformedLines ||
        !(state.pins.size || getBookmark());
      reminder.setAttribute('aria-expanded',String(active()));
    }
    if (smart.panel!=='export') return;
    const read=getBookmark(), count=state.pins.size;
    $('progress-brief').textContent=!fold.open?'保存与恢复':shown?'合并预览':
      !read && !count?'本页还没有标记':(read?'第 '+read+' 轮':'未标已读')+' · '+count+' 收藏';
    save.disabled=ended || (!read && !count);
    pick.disabled=ended;
    save.setAttribute('aria-disabled',String(save.disabled || busy));
    pick.setAttribute('aria-disabled',String(pick.disabled || busy));
    $('progress-actions').hidden=!!shown;
    review.hidden=!shown;
    if (ended && !shown) {
      $('progress-brief').textContent='服务已结束';
      $('progress-actions').hidden=true;
      message('无法再保存或核对进度。收起阅读进度后仍可下载简报。');
    }
  }
  function message(text='',error=false) {
    status.textContent=text;
    status.toggleAttribute('data-error',error);
  }
  function reset() {
    ++sequence;
    request?.abort();
    io.cancel();
    picker.value='';
    busy=false;shown=null;
    message();
    sync();
  }
  function fail(error,saving=false) {
    reset();
    message(({
      'file-size':'请选择不超过 2 MiB 的进度文件。',
      'unsupported-format':'请选择 ThreadWarp 保存的阅读进度文件。',
      'invalid-file':'无法读取进度文件，请重新选择。',
      'different-file-or-damaged':'文件与当前日志不匹配，或进度文件已损坏。请打开保存时的原日志。',
      'no-proof':saving?'阅读器已断开，未能保存进度。可先下载本页简报。':
        '无法连接本机阅读器。请用 Read.cmd 重新打开原日志。',
      'not-ready':'请等日志刷新完成后重试。',
      'incomplete-log':'日志有未读完的记录。请等写入完成，刷新文件后再试。',
      'unsupported-reader':'此浏览器不支持核对进度，请使用新版 Edge 或 Chrome。',
      'stale-preview':'本页内容或标记有变化，请重新选择进度文件。',
      'too-many-marks':'已读轮数和收藏合计超过 24,000，无法保存进度。',
    })[error.message] || '无法保存或恢复进度，请检查浏览器存储。',true);
  }
  function show(plan) {
    shown=plan;
    const notes=[];
    if (plan.reply) notes.push('第 '+plan.saved+' 轮有新答复。');
    if (plan.total<plan.previousTotal) notes.push('日志已缩短到 '+plan.total+' 轮。');
    else if (plan.changed && !plan.reply) notes.push(plan.restored<plan.saved?
      '第 '+(plan.restored+1)+' 轮起有变化。':'旧内容有变化。');
    if (plan.saved>plan.restored && !plan.reply) notes.push('原进度为第 '+plan.saved+' 轮。');
    else if (plan.current>plan.saved && plan.saved) notes.push('文件读至第 '+plan.saved+' 轮。');
    if (plan.skipped) notes.push('跳过 '+plan.skipped+' 个不匹配的收藏。');
    const note=$('progress-change');
    note.textContent=notes.join('');note.hidden=!notes.length;
    $('progress-read').textContent=!plan.after?(plan.saved?'从头核对':'未标已读'):
      (plan.after===plan.current?'保留':plan.current?'第 '+plan.current+' 轮 → ':'恢复至')+'第 '+plan.after+' 轮';
    $('progress-pins').textContent=plan.added?'新增 '+plan.added+' 个'+(plan.existing?'，共 '+plan.merged.length+' 个':''):
      plan.existing?'保留 '+plan.existing+' 个':'无';
    $('progress-confirm').hidden=!plan.canApply;
    $('progress-cancel').textContent=plan.canApply?'取消':'返回';
    message(plan.canApply?'':plan.recovered || plan.restored?'本页已包含可恢复的进度。':'没有可合并的标记。');
    sync();
    $('progress-report').focus({preventScroll:true});
    $('tool-panel').scrollTop=0;
    if (!plan.canApply) status.scrollIntoView({block:'nearest',behavior:'instant'});
  }
  async function run(file) {
    if (!active() || busy || readerExpired() || shown) return;
    const seq=++sequence;
    busy=true;sync();
    message(file?'正在核对进度…':'正在准备进度文件…');
    try {
      const result=await (file?io.preview(file):io.save());
      if (seq!==sequence || !active()) return;
      if (readerExpired()) return expire();
      busy=false;
      if (file) show(result);
      else {
        message(downloadExport(result.blob,result.name));
        sync();
        if (document.activeElement===save) status.scrollIntoView({block:'nearest',behavior:'instant'});
      }
    } catch (error) {
      if (seq===sequence && active()) readerExpired()?expire():fail(error,!file);
    }
  }
  fold.ontoggle=()=>{
    if (fold.open) {sync();$('tool-panel').scrollTop=0;}
    else {
      const fromToggle=document.activeElement===$('progress-toggle');
      reset();
      if (fromToggle && readerExpired() && smart.panel==='export') $('tray-close').focus({preventScroll:true});
    }
  };
  save.onclick=()=>void run();
  pick.onclick=()=>{if (!busy && !readerExpired()) {reset();picker.click();}};
  picker.onchange=()=>{
    const file=picker.files[0];
    picker.value='';
    if (file) void run(file);
  };
  const focusPick=()=> (readerExpired()?$('progress-toggle'):pick).focus();
  // Tabbing past a checked preview must not throw it away or focus a hidden
  // control underneath the tray. Close and Escape both return to the caller.
  $('tool-panel').addEventListener('keydown',e=>{
    if (!active() || e.key!=='Tab' || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    const first=$('tray-close');
    const last=[...fold.querySelectorAll('summary,button:enabled')].filter(el=>el.getClientRects().length).at(-1);
    if (!last || e.target!==(e.shiftKey?first:last)) return;
    e.preventDefault();
    (e.shiftKey?last:first).focus();
  });
  $('progress-cancel').onclick=()=>{reset();focusPick();};
  $('progress-confirm').onclick=()=>{
    if (!active() || !shown?.canApply) return;
    const advanced=shown.after>shown.current;
    try {io.confirm(shown);}
    catch (error) {fail(error);focusPick();return;}
    closePanel();
    // Keyboard import moves focus away from the previously selected turn.
    ++smart.readRevision;
    smart.readingTarget=0;
    refreshPins();
    const mark=getBookmark();
    // A pins-only merge must not dismiss an unread warning or consume Undo.
    if (advanced) {state.readUndo=null;state.resumeExpanded=false;state.bookmarkNotice='';}
    state.delta=mark?computeDeltaSinceTurn(state.recap,mark):null;
    if (!state.delta?.newTurns.length) state.sinceBookmark=false;
    render();
    const next=$('resume-panel').querySelector('[data-action=continue-reading]') ||
      $('sub-controls').querySelector('[data-cfilter=pinned]') || $('btn-export');
    toast(mark && state.delta?.newTurns.length?'进度已合并到本页，按 R 续读':
      mark?'进度已合并到本页':'收藏已合并到本页');
    next.focus();
  };
  function open(owner) {
    if (active()) return closePanel();
    if (readerExpired() || shortcut.hidden) return;
    setPanel('export',owner);
    fold.open=true;
    sync();
    $('progress-toggle').focus({preventScroll:true});
  }
  function expire() {
    const focused=document.activeElement;
    const shortcutFocus=el=>el===shortcut || el?.id==='reader-marks';
    if (shortcutFocus(smart.panelOwner)) smart.panelOwner=$('btn-export');
    if (busy) reset();
    sync();
    $('snapshot-help').textContent='本页仍可导出。重新读取请用 Read.cmd。';
    $('btn-export').title='导出 Markdown · ?';
    if (shortcutFocus(focused)) $('btn-export').focus({preventScroll:true});
    if (focused===pick || focused===save) $('progress-toggle').focus({preventScroll:true});
  }
  function onRefresh() {
    if (!busy && !shown) return;
    reset();
    message('文件正在刷新，请稍后重新核对进度。');
    if (active()) $('progress-toggle').focus({preventScroll:true});
  }
  return {open,sync,expire,onRefresh,close(){fold.open=false;reset();}};
}
