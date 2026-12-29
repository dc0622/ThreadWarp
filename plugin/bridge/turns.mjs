/**
 * Self-contained renderer adapter. Only reads the mounted conversation and
 * requests navigation through its own turn list. No plugin globals or imports.
 */
export function createTurnAdapter() {
  const view = '[data-testid="conversation-view"]';
  const question = '[data-testid="user-input-step"]';
  const secondary = '[data-testid="subagent-tab-conversation"],[data-testid="side-question-tab-conversation"],[data-testid="inline-edit"],[aria-hidden=true],[hidden],[inert]';
  const valid = value => Number.isSafeInteger(value) && value >= 0;
  // React owns each DOM node through a host fiber. Find it by identity, not
  // a build-specific property name. Only inspect ancestors of this message.
  function* ancestors(element) {
    if (!element) return;
    let host;
    for (const key of Object.keys(element)) {
      const prop = Object.getOwnPropertyDescriptor(element,key)?.value;
      if (prop?.stateNode === element && 'memoizedProps' in prop) { host = prop; break; }
    }
    for (let depth = 0; host && depth < 100; depth++, host = host.return) {
      if (host.memoizedProps) yield {props:host.memoizedProps,node:host.stateNode};
    }
  }
  function identity(element) {
    const explicit = element.closest('[data-cascade-id],[data-conversation-id]');
    let owner = explicit?.dataset.cascadeId || explicit?.dataset.conversationId;
    const attr = element.getAttribute('data-step-index');
    let index = /^\d+$/.test(attr) ? Number(attr) : undefined;
    let passedView = false;
    for (const {props,node} of ancestors(element)) {
      if (node?.matches?.(view)) passedView = true;
      owner ||= props.cascadeId || props.conversationId || props.value?.cascadeId || props.value?.cascadeContext?.state?.conversationId;
      if (!passedView) {
        const meta = props.metadata || props.step?.metadata;
        if (!valid(index) && meta) index = meta.sourceTrajectoryStepInfo?.stepIndex ?? meta.stepIndex;
        if (!valid(index) && Array.isArray(props.container?.steps)) {
          const input = props.container.steps.find(s => s.step?.case === 'userInput');
          index = input?.metadata?.sourceTrajectoryStepInfo?.stepIndex ?? input?.metadata?.stepIndex;
        }
      }
      if (owner && (valid(index) || passedView)) break;
    }
    return {owner,index};
  }
  function belongs(element,id,owner) {
    if (!element?.isConnected || element.closest(secondary)) return false;
    if (owner) return owner === id;
    // Without an owner, only a single unambiguous main pane is usable.
    const views = Array.from(document.querySelectorAll(view)).filter(v=>!v.closest(secondary)&&
      (v.getClientRects().length || getComputedStyle(v).display==='contents'));
    return views.length === 1 && views[0].contains(element);
  }
  // A response can inherit the verified user's pane without owning its own
  // step index. Explicit conflicting metadata anywhere in that response wins,
  // excluding embedded subagent/tool cards which carry their own child IDs.
  function conflicts(element,id) {
    const other=value=>typeof value==='string' && value!=='' && value!==id;
    const declared=n=>other(n?.dataset.cascadeId)||other(n?.dataset.conversationId);
    const scope='[data-cascade-id],[data-conversation-id]';
    const nestedForeign='[data-testid="subagent-tab-conversation"],[data-testid="side-question-tab-conversation"],[data-testid*="subagent"],[data-testid*="tool"]';
    if(declared(element.closest(scope)))return true;
    for(const n of element.querySelectorAll(scope)){
      if(n.closest(nestedForeign))continue;
      if(declared(n))return true;
    }
    for(const {props} of ancestors(element)){
      if([props.cascadeId,props.conversationId,props.value?.cascadeId,props.value?.cascadeContext?.state?.conversationId].some(other))return true;
    }
    return false;
  }
  function intentUserStepIndex(element,id) {
    const {owner,index} = identity(element);
    // null means foreign. undefined allows local text verification.
    if (!belongs(element,id,owner)) return null;
    return valid(index) ? index : undefined;
  }
  function navigateTurn({stepIndexStart,conversationId,source}) {
    if (!valid(stepIndexStart)) return false;
    let id = conversationId;
    if (!id) {
      try { id = decodeURIComponent(location.pathname.split('/')[2]?.split('+')[0] || ''); } catch { return false; }
    }
    if (!id) return false;
    source ||= Array.from(document.querySelectorAll(question)).find(n=>intentUserStepIndex(n,id)!==null);
    if (!source || !belongs(source,id,identity(source).owner)) return false;
    for (const {props} of ancestors(source)) {
      const nav = props.value;
      if (!Array.isArray(nav?.turns) || typeof nav.jumpTo !== 'function') continue;
      if (nav.conversationId && nav.conversationId !== id) continue;
      const i = nav.turns.findIndex(t => t?.startStepIndex === stepIndexStart);
      if (i >= 0) {
        const task = nav.jumpTo(i);
        if (typeof task?.catch === 'function') task.catch(()=>{});
        return true;
      }
    }
    const pane = source.closest(view);
    const outline = pane?.querySelector('[data-testid="conversation-navigator"]') ||
      pane?.parentElement?.querySelector('[data-testid="conversation-navigator"]');
    const entry = outline?.querySelector('button[data-step-index="'+stepIndexStart+'"],button[data-step="'+stepIndexStart+'"]');
    if (!entry || entry.disabled || entry.closest(secondary)) return false;
    entry.click();
    return true;
  }
  return {intentUserStepIndex,navigateTurn,conflicts};
}
