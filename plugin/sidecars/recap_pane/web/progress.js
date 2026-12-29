// Offline snapshot only. Nothing here reads a log, a path or an account.
// Caller owns the file picker, the preview and the explicit confirmation.
const progressFilename='threadwarp-progress.json';
const progressLimit=2*1024*1024;
const progressMarks=24000; // Bounds both digest work and the largest file below 2 MiB.
const progressFormat='ThreadWarp/marks/1';
const progressDigest=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const progressHex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
function requireProgress(ok,reason='invalid-file') {
  if (!ok) throw new Error(reason);
}
async function progressHash(...parts) {
  const bytes=new TextEncoder().encode(JSON.stringify(parts));
  return progressHex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));
}
// Limit simultaneous digest operations on long conversations.
async function progressMap(items,task) {
  const values=[];
  for (let i=0;i<items.length;i+=64) values.push(...await Promise.all(items.slice(i,i+64).map(task)));
  return values;
}
function progressProof(witness,salt) {
  return (kind,hash)=>{
    requireProgress(typeof hash==='string' && /^[a-f0-9]{16}$/.test(hash),'missing-evidence');
    return progressHash(progressFormat,witness,salt,kind,hash);
  };
}
async function encodeProgress({proofFor,turns,read,pins}) {
  requireProgress(read || pins.length,'empty-marks');
  requireProgress(read+pins.length<=progressMarks,'too-many-marks');
  const salt=progressHex(crypto.getRandomValues(new Uint8Array(16)));
  const witness=await proofFor(salt);
  const prove=progressProof(witness,salt);
  const last=turns[read-1];
  const data={format:progressFormat,salt,total:turns.length,
    tail:await prove('prefix',turns.at(-1).prefixHash),
    read:await progressMap(turns.slice(0,read),t=>prove('prefix',t.prefixHash)),
    waiting:last && last.replyState!=='answered' ? await prove('waiting',last.promptHash) : null,
    pins:await progressMap(pins,async n=>[n,await prove('pin',turns[n-1].contentHash)])};
  // Detect accidental corruption and reject a copied log. This is not a signature.
  const check=await progressHash(witness,data);
  return new Blob([JSON.stringify({...data,check})+'\n'],{type:'application/json'});
}
async function decodeProgress(file,proofFor) {
  requireProgress(file?.size>0 && file.size<=progressLimit,'file-size');
  const text=await file.text();
  let input;
  try {input=JSON.parse(text);} catch {throw new Error('invalid-file');}
  requireProgress(input?.format===progressFormat,'unsupported-format');
  const {format,salt,total,tail,read,waiting,pins,check}=input;
  requireProgress(typeof salt==='string' && /^[a-f0-9]{32}$/.test(salt) &&
    Number.isSafeInteger(total) && total>0 && progressDigest(tail) && progressDigest(check) &&
    Array.isArray(read) && Array.isArray(pins) && read.length<=total &&
    read.length+pins.length>0 && read.length+pins.length<=progressMarks && read.every(progressDigest) &&
    (waiting===null || (read.length && progressDigest(waiting))) &&
    pins.every((p,i)=>Array.isArray(p) && p.length===2 && Number.isSafeInteger(p[0]) &&
      p[0]>(i?pins[i-1][0]:0) && p[0]<=total && progressDigest(p[1])));
  const data={format,salt,total,tail,read,waiting,pins};
  const encoded=JSON.stringify({...data,check});
  requireProgress(text===encoded+'\n' || text===encoded || text===encoded+'\r\n');
  const witness=await proofFor(salt);
  requireProgress(await progressHash(witness,data)===check,'different-file-or-damaged');
  return {data,witness};
}
async function planProgress(page,file) {
  const {proofFor,turns,read,pins}=page;
  const {data,witness}=await decodeProgress(file,proofFor);
  const prove=progressProof(witness,data.salt);
  const total=turns.length, saved=data.read.length;
  const through=async n=>n===0 || await prove('prefix',turns[n-1].prefixHash)===data.read[n-1];
  // Only the initial contiguous prefix counts. An equal later reply cannot
  // advance the read marker across an edit. Bisect only on a mismatch.
  let restored=Math.min(total,saved);
  if (!await through(restored)) {
    let stop=restored;
    restored=0;
    while (stop-restored>1) {
      const mid=Math.floor((stop+restored)/2);
      if (await through(mid)) restored=mid;
      else stop=mid;
    }
  }
  const changed=total<data.total || await prove('prefix',turns[data.total-1].prefixHash)!==data.tail;
  const reply=Boolean(data.waiting && restored===saved-1 && turns[saved-1]?.replyState==='answered' &&
    await prove('waiting',turns[saved-1].promptHash)===data.waiting);
  const matches=await progressMap(data.pins,async ([n,proof])=>
    n<=total && await prove('pin',turns[n-1].contentHash)===proof ? n : 0);
  const kept=matches.filter(Boolean);
  const merged=[...new Set([...pins,...kept])].sort((a,b)=>a-b);
  const after=Math.max(read,restored);
  return {total,previousTotal:data.total,changed,reply,saved,restored,current:read,after,
    recovered:kept.length,skipped:matches.length-kept.length,added:merged.length-pins.length,
    existing:pins.length,merged,canApply:after>read || merged.length>pins.length};
}

// Preserve previously hidden stars if a shortened snapshot grows back. A new
// verified star at the same turn takes precedence over a superseded version.
function progressPins(turns,merged) {
  const hashes=new Map();
  for (const {turn,hash} of readPins()) {
    if (Number.isSafeInteger(turn) && turn>0 && typeof hash==='string' && /^[a-f0-9]{16}$/.test(hash)) hashes.set(turn,hash);
  }
  for (const n of merged) hashes.set(n,turns[n-1].contentHash);
  return [...hashes].map(([turn,hash])=>({turn,hash})).sort((a,b)=>a.turn-b.turn);
}

// Adapter for web/marks.js. The caller closes other trays first, cancels any
// preview on close or refresh, and redraws from storage after a successful apply.
function progressActions(requestProof,isRefreshing) {
  let change=0, pending=null;
  function cancel() {++change;pending=null;}
  function current() {
    const id=state.boundConvId, recap=state.recap;
    requireProgress(smart.snapshot && typeof requestProof==='function' && typeof crypto!=='undefined' && crypto.subtle,'unsupported-reader');
    requireProgress(id && readBoundConversationId()===id && state.phase==='ready' && !isRefreshing() &&
      recap?.conversationId===id && recap.turnSummaries?.length,'not-ready');
    requireProgress(recap.stats?.malformedLines===0,'incomplete-log');
    const turns=recap.turnSummaries;
    const read=getBookmark(), pins=[...state.pins].sort((a,b)=>a-b);
    requireProgress(Number.isSafeInteger(read) && read>=0 && read<=turns.length &&
      pins.every(n=>Number.isSafeInteger(n) && n>0 && n<=turns.length),'invalid-marks');
    const oldRead=sessionStorage.getItem(storageKey(id)), oldPins=sessionStorage.getItem(pinStorageKey(id));
    const revision=JSON.stringify([id,state.requestGen,recap.fingerprint,oldRead,oldPins,read,pins]);
    return {id,turns,read,pins,revision,oldRead,change};
  }
  function check(before) {
    const next=current();
    requireProgress(before.change===next.change && before.turns===next.turns &&
      before.revision===next.revision,'stale-preview');
  }
  function begin() {
    const before=current();
    before.proofFor=async salt=>{
      check(before);
      const witness=await requestProof(salt,before.id);
      check(before);
      requireProgress(progressDigest(witness),'no-proof');
      return witness;
    };
    return before;
  }
  async function save() {
    const before=begin(), blob=await encodeProgress(before);
    check(before);
    return {name:progressFilename,blob};
  }
  async function preview(file) {
    cancel();
    const before=begin(), plan=await planProgress(before,file);
    check(before);
    Object.freeze(plan.merged);
    Object.freeze(plan);
    if (plan.canApply) pending={before,plan};
    return plan;
  }
  function confirm(shown) {
    requireProgress(pending && shown===pending.plan,'no-confirmation');
    const {before,plan}=pending;
    pending=null;
    check(before);
    ++change;
    const {id,turns,oldRead}=before;
    const mark=plan.after>before.read && bookmarkRecord(turns,plan.after);
    const items=plan.added && progressPins(turns,plan.merged);
    if (mark) sessionStorage.setItem(storageKey(id),JSON.stringify(mark));
    try {
      if (items) savePins(items);
    } catch (error) {
      // Storage.setItem is atomic for one key. Undo the first key if the
      // second one fails, leaving both original values exactly as they were.
      if (mark) {
        if (oldRead===null) sessionStorage.removeItem(storageKey(id));
        else sessionStorage.setItem(storageKey(id),oldRead);
      }
      throw error;
    }
    return true;
  }
  return {save,preview,confirm,cancel};
}
