/**
 * Desktop-only, coextensive with the registered Antigravity sidecar.
 * Only the local Antigravity application can be a host. No network listener,
 * general-purpose page command API or page-directed URLs. Only a fixed update
 * request for a version already offered by the native service can leave here.
 */
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {get} from 'node:http';
import {randomUUID} from 'node:crypto';
import {createRecapReceiver} from './receiver.mjs';
import {navigationAddress} from './navigation.mjs';
import {attachRecap,attachUpdates} from './desktop.mjs';
import {createTurnAdapter} from './turns.mjs';
import {isValidConversationId} from '../sidecars/recap_pane/lib/paths.mjs';
import {isNewer,validVersion} from '../sidecars/recap_pane/lib/github-release.mjs';

const execFileAsync = promisify(execFile);

// Each running sidecar can relinquish only its own connections. Read both
// manifests because uninstall/install and rollback can briefly leave a
// missing, partial, unrelated or mixed tree at this path.
const paneManifest='../sidecars/recap_pane/package.json';
function versionOf(path,name){
  try {
    const file=new URL(path,import.meta.url);
    const stat=lstatSync(file);
    if(!stat.isFile() || stat.size>65536)return '';
    const data=JSON.parse(readFileSync(file,'utf8'));
    return data.name===name && typeof data.version==='string' && /^\d+\.\d+\.\d+$/.test(data.version) ? data.version : '';
  }catch{return '';}
}
const paneVersion=()=>versionOf(paneManifest,'conversation-recap-sidecar-pane');
const runtimeVersion=paneVersion();
export function installedVersion(){
  const version=versionOf('../plugin.json','conversation-recap-sidecar');
  return version && version===paneVersion()?version:'';
}

const profile=()=>{
  const custom=process.env.ANTIGRAVITY_USER_DATA_DIR;
  if(typeof custom==='string' && custom.trim())return resolve(custom.trim());
  return join(homedir(),'Library','Application Support','Antigravity');
};
function portFile(){
  const explicit=process.env.ANTIGRAVITY_CDP_PORT_FILE;
  if(typeof explicit==='string' && explicit.trim())return resolve(explicit.trim());
  return join(profile(),'DevToolsActivePort');
}
export function isTrustedAntigravityExecutable(executable){
  // Resilient across Antigravity desktop updates (stable/beta/canary/Electron binary names)
  // while strictly confining verification to owned macOS Applications bundles.
  // join(dir, '') strips the separator. Include it in the prefix explicitly.
  const roots=['/Applications/',join(homedir(),'Applications')+'/'];
  try{
    const realApps=join(realpathSync(homedir()),'Applications')+'/';
    if(!roots.includes(realApps))roots.push(realApps);
  }catch{}
  return roots.some(base=>executable.startsWith(base) &&
    /^Antigravity(?: (?:Beta|Canary|Next|Insiders))?\.app\/Contents\/MacOS\/(?:Antigravity|Electron)$/.test(executable.slice(base.length)));
}
function readVerifiedPortNumber(){
  if(process.platform!=='darwin'||typeof WebSocket!=='function'||process.env.SSH_CONNECTION||process.env.SSH_CLIENT)return '';
  const file=portFile(),dir=dirname(file);
  for(const p of [dir,file]){
    const s=lstatSync(p);
    if(s.uid!==process.getuid()||(s.mode&0o022)||(p===dir?!s.isDirectory():!s.isFile()||s.nlink!==1||s.size>512))return '';
  }
  const first=readFileSync(file,'utf8').split(/\r?\n/,1)[0];
  if(!/^\d{4,5}$/.test(first)||Number(first)<1024||Number(first)>65535)return '';
  return first;
}
function parseListenerPid(rows,first){
  const ids=rows.filter(s=>/^p\d+$/.test(s));
  const addresses=rows.filter(s=>s.startsWith('n'));
  if(ids.length!==1||!addresses.includes('n127.0.0.1:'+first)||addresses.some(s=>!['n127.0.0.1:'+first,'n[::1]:'+first].includes(s)))return '';
  return ids[0].slice(1);
}
const command=(bin,args)=>execFileSync(bin,args,{encoding:'utf8',timeout:1800,maxBuffer:64000,stdio:'pipe'}).trim();
const commandAsync=async(bin,args)=>(await execFileAsync(bin,args,{encoding:'utf8',timeout:1800,maxBuffer:64000})).stdout.trim();
// A stale port file must not cause an unrelated process to be treated as the app.
function macPort() {
  try {
    const first=readVerifiedPortNumber();
    if(!first)return 0;
    const rows=command('/usr/sbin/lsof',['-nP','-a','-u',String(process.getuid()),'-iTCP:'+first,'-sTCP:LISTEN','-Fpn']).split('\n');
    const pid=parseListenerPid(rows,first);
    if(!pid)return 0;
    const executable=command('/bin/ps',['-p',pid,'-o','comm=']);
    if(!isTrustedAntigravityExecutable(executable))return 0;
    return Number(first);
  }catch{return 0;}
}
async function macPortAsync() {
  try {
    const first=readVerifiedPortNumber();
    if(!first)return 0;
    const rows=(await commandAsync('/usr/sbin/lsof',['-nP','-a','-u',String(process.getuid()),'-iTCP:'+first,'-sTCP:LISTEN','-Fpn'])).split('\n');
    const pid=parseListenerPid(rows,first);
    if(!pid)return 0;
    const executable=await commandAsync('/bin/ps',['-p',pid,'-o','comm=']);
    if(!isTrustedAntigravityExecutable(executable))return 0;
    return Number(first);
  }catch{return 0;}
}
export function desktopStatus(){return {ready:Boolean(macPort())};}

const sameMachine=new Set(['127.0.0.1','localhost','[::1]']);
export function eligibleWindow(target) {
  if(target?.type!=='page'||!/^([a-f0-9]{32})$/i.test(target.id))return false;
  try{
    const u=new URL(target.url);
    if(!sameMachine.has(u.hostname)||!['https:','http:'].includes(u.protocol)||!u.port||
       u.username||u.password||/\b(?:SSH|WSL)\s*:/i.test(target.title||''))return false;
    if(u.pathname==='/')return /\bAntigravity\b/.test(target.title||'');
    const route=u.pathname.match(/^\/c\/([^/?#]+)(?:\/|$)/);
    return !!route && route[1].split('+').every(id=>isValidConversationId(decodeURIComponent(id)));
  }catch{return false;}
}
function windows(port) {
  return new Promise((resolve,reject)=>{
    const req=get({hostname:'127.0.0.1',port,path:'/json/list',agent:false,timeout:2500},res=>{
      if(res.statusCode!==200){res.resume();reject(Error('list'));return;}
      let out='';
      res.setEncoding('utf8');
      res.on('data',part=>{out+=part;if(out.length>1024*1024)req.destroy(Error('size'));});
      res.on('error',reject);
      res.on('end',()=>{
        try {
          const items=JSON.parse(out);
          resolve(items.filter(eligibleWindow).map(t=>{
            const url=new URL(t.url);
            const conversation=url.pathname.startsWith('/c/');
            const cid=conversation?decodeURIComponent(url.pathname.split('/')[2].split('+')[0]):'';
            return {id:t.id,origin:url.origin,conversation,cid};
          }));
        } catch(e) { reject(e); }
      });
    });
    req.on('timeout',()=>req.destroy(Error('timeout')));
    req.on('error',reject);
  });
}

// The launcher needs only readiness. Keep URLs, target IDs and chats private.
export async function desktopWindows(){
  const port=await macPortAsync();
  if(port){
    try{return {available:true,conversation:(await windows(port)).some(t=>t.conversation)};}
    catch{}
  }
  return {available:false,conversation:false};
}

// Lives only in the top-level Antigravity conversation window. The return
// object is private to this connection. No binding is installed on window,
// no listener accepts code, and messages from web content are not used.
function startInWindow(origin,makeAdapter,mount,version,mountUpdates) {
  const hasKnownUI = Boolean(
    document.querySelector('[data-testid="conversation-view"],.surface-composer-card [data-testid="model-selector-trigger"],[data-testid="model-selector-trigger"]') ||
    (/^\/c\/[^/?#]+/.test(location.pathname) && document.querySelector('[contenteditable="true"],textarea,[data-testid="user-input-step"]'))
  );
  if(window!==window.top || location.origin!==origin || !document.body || !hasKnownUI ||
     document.querySelector('[data-testid="recap-lifetime"]'))return null;
  const life=document.createElement('meta');
  life.dataset.testid='recap-lifetime';
  life.dataset.recapVersion=version;
  document.head.append(life);
  let closed=false,serial=0,wake,detach,last=Date.now();
  const pending=new Map(),waiting=[];
  const deliver=()=>{if(wake){const notify=wake;wake=null;notify();}};
  function request(method,data,budget=3000){
    const control=method!=='recap.next';
    const limit=control?24:10;
    if(closed || pending.size>=limit || waiting.length>=limit)return Promise.resolve({ok:false});
    return new Promise(resolve=>{
      const key=++serial;
      const timer=setTimeout(()=>reply(key,{ok:false}),budget);
      pending.set(key,result=>{clearTimeout(timer);resolve(result);});
      waiting.push({key,method,...data});
      deliver();
    });
  }
  function reply(key,result){
    const waiting=pending.get(key);
    if(!waiting)return false;
    pending.delete(key);
    waiting(result);
    return true;
  }
  function dispose(){
    if(closed)return;
    closed=true;
    clearInterval(guard);
    window.removeEventListener('pagehide',dispose);
    try{detach?.();}finally{
      life.remove();deliver();
      for(const key of pending.keys())reply(key,{ok:false});
      waiting.length=0;
    }
  }
  // If the sidecar is disabled, crashes, or is upgraded, leave no dead button.
  const guard=setInterval(()=>{if(Date.now()-last>15000 || !life.isConnected)dispose();},2500);
  window.addEventListener('pagehide',dispose,{once:true});
  try {detach=mount(makeAdapter(),request,mountUpdates);} catch {dispose();return null;}
  return {
    dispose,reply,
    pane(){return !closed && location.origin===origin ? detach.pane() : null;},
    async pull(){
      last=Date.now();
      if(!closed&&!waiting.length){
        await new Promise(resolve=>{
          const timer=setTimeout(deliver,2500);
          wake=()=>{clearTimeout(timer);resolve();};
        });
      }
      if(closed||location.origin!==origin)return null;
      return waiting.splice(0).filter(item=>pending.has(item.key));
    },
  };
}

// The SDK carries a conversation ID, not an initiating window ID. Background
// model reads use the same API as clicks, so even a unique focus isn't proof.
// Snapshot the live page list to include new windows between discovery ticks.
// Probe only our existing connections. Never attach a new target to arbitrate.
async function uniquePane(port,entries,cid){
  const targets=(await windows(port)).filter(t=>t.cid===cid);
  if(!targets.length)return false;
  const states=await Promise.all(targets.map(t=>{
    const entry=entries.get(t.id);
    if(!entry || entry.origin!==t.origin)return null;
    return entry.pane();
  }));
  if(!states.every(s=>s==='' || s===cid) || states.filter(s=>s===cid).length!==1)return false;
  return targets[states.indexOf(cid)].id;
}
// Journal messages can come from an older updater. Only recognized categories
// travel to the chat window, never the message, worker output or a local path.
const updateProblems=new Map([
  ['未能连接到 GitHub，请检查网络后重试。','network'],
  ['暂时无法获取 GitHub 上的正式版，请稍后重试。','network'],
  ['GitHub 暂时限制了请求次数，请稍后再试。','limited'],
  ['更新信息已变化，请重新检查更新。','refresh'],
  ['没有找到可核验的正式版安装包，请稍后再检查。','refresh'],
  ['更新包校验失败，请重新检查更新。','integrity'],
  ['安装包与 GitHub 公布的校验值不符，已停止安装。','integrity'],
  ['这个版本的安装包已被替换，已停止安装。请等待下一正式版。','replaced'],
  ['无法读取更新设置，请检查本机 ThreadWarp 文件夹的权限和可用空间。','storage'],
  ['无法使用更新目录。请检查磁盘空间和文件夹权限。','storage'],
  ['请确认已用官方 agy 安装并启用了当前版本的 ThreadWarp，再重新检查更新。','disabled'],
  ['当前插件有本地改动或无法识别，已停止覆盖。','modified'],
  ['安装未完成，已保留原版本。请稍后重试。','restored'],
  ['无法启动更新程序。请从 GitHub 发布页下载 Mac 安装包，解压后双击「安装 ThreadWarp.command」。','startup'],
  ['另一个窗口正在更新 ThreadWarp，请稍后重试。','busy'],
]);

// A short-lived offer belongs only to this window. Nothing from the chat,
// a page-supplied path, URL or service internals crosses this boundary.
function updateChannel(updates) {
  let offer='',busy=false;
  return async function update({action,version}) {
    const read=action==='poll'||action==='status';
    const choice=['shown','install','later','skip'].includes(action);
    if(busy || !(read || choice) || (choice && (!offer || version!==offer)) ||
       (read && version!==undefined))return {ok:false};
    if(choice && installedVersion()!==runtimeVersion){
      offer='';
      return {ok:false,state:'unsupported',latest:installedVersion(),current:runtimeVersion,prompt:false,muted:true,enabled:false,canRetry:false};
    }
    busy=true;
    try {
      const result=await updates.handle(read?{action}:{action,version});
      if(!result || result.current!==runtimeVersion)return {ok:false};
      const {state,latest}=result;
      if(!['idle','checking','current','available','installing','installed','error','unsupported'].includes(state))return {ok:false};
      const prompt=action==='poll' && result.ok===true && state==='available' &&
        result.enabled===true && !result.muted && result.prompt===true && isNewer(latest,runtimeVersion);
      if(prompt)offer=latest;
      if((['later','skip'].includes(action) && result.ok) || result.muted ||
        (state==='available' && latest!==offer) || state==='installed' || state==='current')offer='';
      const problem=state==='error' && updateProblems.get(result.error);
      return {ok:result.ok===true,state,latest:validVersion(latest)?latest:'',current:runtimeVersion,prompt,
        ...(problem?{problem}:{}),
        muted:result.muted===true,enabled:result.enabled===true,canRetry:result.canRetry===true && !!offer && latest===offer};
    } catch {return {ok:false};}
    finally {busy=false;}
  };
}
function openWindow(port,target,root,receive,active,onChange,entries,updates=null) {
  const socket=new WebSocket('ws://127.0.0.1:'+port+'/devtools/page/'+target.id);
  const sender=randomUUID();
  const update=typeof updates?.handle==='function' ? updateChannel(updates) : null;
  const controller=new AbortController();
  let count=0,objectId,stopping=false,listening='',pollController=null;
  const pending=new Map();
  // This function is private. Only fixed methods and function bodies below
  // can be sent. In particular, quoted text is always passed as a data value.
  function send(method,params,timeout=5500,force=false){
    return new Promise((resolve,reject)=>{
      if(socket.readyState!==1||(!force && pending.size>=24)){reject(Error('closed'));return;}
      const id=++count;
      const timer=setTimeout(()=>{pending.delete(id);reject(Error('timeout'));},timeout);
      pending.set(id,(error,value)=>{clearTimeout(timer);error?reject(error):resolve(value);});
      try{socket.send(JSON.stringify({id,method,params}));}catch(e){pending.get(id)(e);pending.delete(id);}
    });
  }
  const call=async(fn,...args)=>{
    const reply=await send('Runtime.callFunctionOn',{objectId,functionDeclaration:fn.toString(),
      arguments:args.map(value=>({value})),returnByValue:true,awaitPromise:true,silent:true});
    if(reply.exceptionDetails)throw Error('window changed');
    return reply.result?.value;
  };
  const callTimed=async(timeout,force,fn,...args)=>{
    const reply=await send('Runtime.callFunctionOn',{objectId,functionDeclaration:fn.toString(),
      arguments:args.map(value=>({value})),returnByValue:true,awaitPromise:true,silent:true},timeout,force);
    if(reply.exceptionDetails)throw Error('window changed');
    return reply.result?.value;
  };
  function close(){
    if(stopping)return;
    stopping=true;
    controller.abort();
    pollController?.abort();
    if(objectId&&socket.readyState===1){
      callTimed(800,true,function(){this.dispose();}).catch(()=>{}).finally(()=>socket.close());
    }else socket.close();
  }
  async function respond(item) {
    if(!item||!Number.isSafeInteger(item.key)||stopping||!active())return;
    const {key,method,conversationId,nonce,level,model}=item;
    let value={ok:false};
    if(method==='recap.status'){
      if(conversationId==='' || isValidConversationId(conversationId)){
        if(listening && listening!==conversationId)pollController?.abort();
        listening=conversationId;
      }
      value={ok:true,enabled:true};
    }
    else if(method==='recap.update' && update)value=await update(item);
    else if((method==='recap.next' && isValidConversationId(conversationId)) ||
       (['recap.ack','recap.release'].includes(method) && typeof nonce==='string'&&nonce.length===36)) {
      let reqSignal=controller.signal;
      if(method==='recap.next'){
        pollController?.abort();
        pollController=new AbortController();
        reqSignal=AbortSignal.any([controller.signal,pollController.signal]);
      }
      try { value=await receive(root,sender,{method,conversationId,nonce,level,model},reqSignal); }
      catch { value={ok:false}; }
    }
    // The old receiver can wake after a detach, while a replacement is
    // already accepting this chat. It must release, never veto its successor.
    if(value?.job && !stopping && active()){
      let timer,owner=false;
      try{
        owner=await Promise.race([uniquePane(port,entries,conversationId),
          new Promise(resolve=>{timer=setTimeout(()=>resolve(false),650);})]);
      }catch{}finally{clearTimeout(timer);}
      if(!stopping && active() && owner!==target.id){
        // A closed tab may still own an earlier long poll. Hand its socket to
        // the one verified pane, or explicitly refuse an ambiguous request.
        await receive(root,sender,{method:owner?'recap.release':'recap.ack',nonce:value.job.nonce,level:'ambiguous'});
        value={ok:true};
      }
    }
    let accepted=false;
    try{
      if(!stopping&&active())accepted=await call(function(key,data){return this.reply(key,data);},key,value);
    }finally{
      if(!accepted && value?.job)await receive(root,sender,{method:'recap.release',nonce:value.job.nonce}).catch(()=>{});
    }
  }
  const initial=setTimeout(close,5500);
  socket.addEventListener('message',event=>{
    let message;
    try{message=JSON.parse(event.data);}catch{return;}
    const done=pending.get(message.id);
    if(!done)return;
    pending.delete(message.id);
    done(message.error?Error('window unavailable'):null,message.result);
  });
  socket.addEventListener('error',close);
  socket.addEventListener('close',()=>{
    clearTimeout(initial);
    stopping=true;
    for(const done of pending.values())done(Error('closed'));
    pending.clear();onChange(false);
  });
  socket.addEventListener('open',async()=>{
    try{
      const expression='('+startInWindow+')('+JSON.stringify(target.origin)+','+createTurnAdapter+','+attachRecap+','+JSON.stringify(runtimeVersion)+','+(update?attachUpdates:'null')+')';
      const result=await send('Runtime.evaluate',{expression,silent:true});
      objectId=result.result?.objectId;
      if(result.exceptionDetails||!objectId||result.result?.type!=='object')return;
      if(stopping){
        if(socket.readyState===1)await callTimed(800,true,function(){this.dispose();}).catch(()=>{});
        return;
      }
      clearTimeout(initial);
      onChange(true);
      while(active()&&!stopping){
        // Allow generous timeout over the 2.5s renderer pull interval to survive background timer throttling.
        const items=await callTimed(11000,false,function(){return this.pull();});
        if(!Array.isArray(items)||items.length>24)break;
        for(const item of items)void respond(item).catch(close);
      }
    }catch{}finally{close();}
  });
  return {close,origin:target.origin,listening:id=>!stopping && !!id && listening===id,
    pane:()=>stopping || !objectId ? null : callTimed(600,false,function(){return this.pane();})};
}

// Keep the authenticated port check in connectDesktop. Track active panes
// here so a renderer running in another conversation cannot suppress discovery.
function trackWindows(root,updates=null) {
  const receive=createRecapReceiver(navigationAddress);
  const open=new Map(),ready=new Set();
  function forget(id){
    const existing=open.get(id);
    open.delete(id);ready.delete(id);existing?.close();
  }
  function clear(){for(const id of open.keys())forget(id);}
  function attach(current,targets){
    for(const id of open.keys())if(!targets.some(t=>t.id===id&&t.origin===open.get(id).origin))forget(id);
    for(const t of targets){
      if(open.has(t.id))continue;
      const active=()=>open.get(t.id)===entry;
      const entry=openWindow(current,t,root,receive,active,success=>{
        if(!active())return;
        if(success)ready.add(t.id);else{open.delete(t.id);ready.delete(t.id);}
      },open,updates);
      open.set(t.id,entry);
    }
  }
  const connected=id=>id===undefined?ready.size>0:[...ready].some(key=>open.get(key)?.listening(id));
  return {clear,attach,connected};
}

export function connectDesktop(root,updates=null,opts={}) {
  const tracker=trackWindows(root,updates);
  const readEnabled=opts?.readEnabled;
  let timer,preferenceTimer,stopped=false,enabled=readEnabled?readEnabled():opts?.enabled!==false;
  let current=0,stamp='',lastCheck=0,polling,generation=0;
  let candidate='',firstSeen=0,retired=false;
  async function probePort({fresh=false}={}) {
    if(stopped || process.platform!=='darwin')return false;
    if(!fresh && enabled && current)return true;
    try{
      const s=lstatSync(portFile());
      if(!s.isFile())return false;
      return Boolean(await macPortAsync());
    }catch{return false;}
  }
  async function refresh(epoch) {
    if(stopped)return;
    const version=installedVersion();
    if(version && runtimeVersion && version!==runtimeVersion){
      // A candidate can already have both manifests in place while agy is
      // still checking it. Keep the previous connection alive through a
      // possible rollback. A manual upgrade or restore has no installation
      // receipt and is reported separately as an unsupported stale window.
      if(updates){
        let result;
        try{result=await updates.handle({action:'status'});}catch{}
        if(stopped || epoch!==generation)return;
        if(!['installed','unsupported'].includes(result?.state) || result.current!==runtimeVersion ||
           result.latest!==version || installedVersion()!==version){
          candidate='';
          return;
        }
      }
      if(candidate!==version){candidate=version;firstSeen=Date.now();}
      // Allow a transaction to settle. A concurrent refresh should never
      // close a healthy connection just because the installer is in flight.
      if(Date.now()-firstSeen>=1000){
        retired=true;
        dispose();
      }
      return;
    }
    candidate='';
    if(!enabled)return;
    try{
      let latest='';
      try{const s=lstatSync(portFile());latest=s.ino+'-'+s.mtimeMs;}catch{}
      if(!latest || latest!==stamp || Date.now()-lastCheck>30000 || !current){
        const next=latest?await macPortAsync():0;
        if(stopped || !enabled || epoch!==generation)return;
        if(next!==current||stamp!==latest)tracker.clear();
        current=next;stamp=latest;lastCheck=Date.now();
      }
      if(!current || !enabled)return;
      const targets=await windows(current);
      if(stopped || !enabled || epoch!==generation)return;
      tracker.attach(current,targets.slice(0,16));
    }catch{if(epoch===generation){current=0;tracker.clear();}}
  }
  function renew(){
    if(stopped)return;
    if(polling)return polling;
    clearTimeout(timer);
    const epoch=generation;
    polling=refresh(epoch).finally(()=>{
      if(epoch!==generation)return;
      polling=null;
      // Disabled sidecars still need to notice a plugin replacement, but
      // refresh() never probes the port or opens a window in that state.
      if(!stopped){timer=setTimeout(renew,current?(tracker.connected()?4700:1150):7500);timer.unref?.();}
    });
    return polling;
  }
  function setEnabled(next){
    const flag=Boolean(next);
    if(stopped || retired || flag===enabled)return;
    enabled=flag;
    // An old async discovery must not attach stale windows after OFF → ON.
    generation++;
    polling=null;
    if(!enabled){
      current=0;stamp='';lastCheck=0;clearTimeout(timer);
      tracker.clear();
    }
    if(process.platform==='darwin')void renew();
  }
  function dispose(){
    stopped=true;generation++;current=0;clearTimeout(timer);clearInterval(preferenceTimer);
    tracker.clear();
  }
  if(process.platform==='darwin'){
    // Keep hidden windows in sync independently of renderer timer throttling.
    if(readEnabled){
      preferenceTimer=setInterval(()=>setEnabled(readEnabled()),1000);
      preferenceTimer.unref?.();
    }
    void renew();
  }
  return {
    status:id=>retired?{available:false,connected:false,retiredVersion:runtimeVersion}:
      !enabled?{available:false,connected:false,disabled:true}:
      {available:!!current,connected:tracker.connected(id)},
    reason:id=>{
      if(retired)return 'retired';
      if(process.platform!=='darwin')return 'unsupported_platform';
      if(!enabled)return 'disabled_by_user';
      if(!current)return 'no_devtools_port';
      if(tracker.connected(id))return 'ok';
      return tracker.connected()?'pane_not_open':'attaching';
    },
    isEnabled:()=>enabled,
    setEnabled,
    probePort,
    renew,dispose
  };
}
