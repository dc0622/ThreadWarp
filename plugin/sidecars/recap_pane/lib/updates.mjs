// One journal per Mac user. It contains only public release metadata, check
// times and update choices. Conversation data never enters this service.
import fs from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {latestRelease,communityActivity,downloadRelease,validVersion,isNewer,validRelease,ReleaseError} from './github-release.mjs';
import {isInstallMessage} from './install-update.mjs';

const minute=60_000, interval=2*minute, snooze=24*60*minute;
const unavailable='无法读取更新设置，请检查本机 ThreadWarp 文件夹的权限和可用空间。';
const invalid='更新信息已变化，请重新检查更新。';
const connection='未能连接到 GitHub，请检查网络后重试。';
const interrupted='未能确认安装结果，请检查已安装版本后再试。';
const newer=(item,current)=>validRelease(item) && isNewer(item.version,current);
const same=(a,b)=>a?.version===b?.version && a?.sha256===b?.sha256 && a?.size===b?.size;
// Allow 60s clock-skew tolerance so NTP adjustments never abort an active install or snooze.
const recent=(until,now,bound)=>Number.isSafeInteger(until) && until>now && until-now<=bound+minute;
const failure=(current,error,enabled=false)=>({ok:false,current,latest:'',enabled,state:'error',prompt:false,error});

function updateDirectory(home){
  let dir=home;
  if(fs.realpathSync(home)!==home)throw Error();
  for(const part of ['Library','Application Support','ThreadWarp']){
    dir=join(dir,part);
    let s=fs.lstatSync(dir,{throwIfNoEntry:false});
    if(!s){
      try{fs.mkdirSync(dir,{mode:0o700});}
      catch(e){if(e.code!=='EEXIST')throw e;}
      s=fs.lstatSync(dir);
    }
    if(!s.isDirectory() || s.uid!==process.getuid() || (s.mode&0o022))throw Error();
  }
  return dir;
}
function readState(file){
  let fd;
  try{
    const flags=fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW||0) | (fs.constants.O_NONBLOCK||0);
    fd=fs.openSync(file,flags);
    const s=fs.fstatSync(fd);
    if(!s.isFile() || s.uid!==process.getuid() || s.nlink!==1 || s.size>8192 || (s.mode&0o077))throw Error();
    const state=JSON.parse(fs.readFileSync(fd,'utf8'));
    if(!state || typeof state.enabled!=='boolean' || Array.isArray(state))throw Error();
    return state;
  }catch(e){
    if(e?.code==='ENOENT')return {enabled:true};
    throw e;
  }finally{if(fd!==undefined)try{fs.closeSync(fd);}catch{}}
}
// The lock covers short, synchronous read/modify/rename operations only.
// Network/installer waits use expiring reservations. Never hold a filesystem
// lock across a fetch, a dialog, or a subprocess.
async function transaction(home,edit){
  const dir=updateDirectory(home),file=join(dir,'update-state.json'),lock=join(dir,'.update-state.lock');
  let lockIno=null;
  for(let i=0;;i++){
    try{
      fs.mkdirSync(lock,{mode:0o700});
      const ownedLock=fs.lstatSync(lock);
      lockIno=`${ownedLock.dev}:${ownedLock.ino}`;
      break;
    }catch(e){
      if(e.code!=='EEXIST' || i>=35)throw e;
      const s=fs.lstatSync(lock,{throwIfNoEntry:false});
      if(!s)continue;
      if(!s.isDirectory() || s.uid!==process.getuid())throw Error();
      if(Date.now()-s.mtimeMs>30_000){
        // Atomically move stale lock aside before removing so concurrent callers cannot steal a live lock.
        const stale=join(dir,'.stale-lock-'+randomUUID());
        try{fs.renameSync(lock,stale);fs.rmdirSync(stale);}catch{}
      }
      await delay(10+i*2);
    }
  }
  try{
    const state=readState(file),before=JSON.stringify(state);
    const result=edit(state);
    const next=JSON.stringify(state);
    if(next!==before){
      const staged=join(dir,'.state-'+randomUUID());
      try{
        fs.writeFileSync(staged,next+'\n',{mode:0o600,flag:'wx',flush:true});
        fs.renameSync(staged,file);
      }finally{fs.rmSync(staged,{force:true});}
    }
    return result;
  }finally{
    try{
      const cur=fs.lstatSync(lock,{throwIfNoEntry:false});
      if(cur && cur.isDirectory() && `${cur.dev}:${cur.ino}`===lockIno)fs.rmdirSync(lock);
    }catch{}
  }
}

function validRequest(data){
  if(!data || typeof data!=='object' || Object.getPrototypeOf(data)!==Object.prototype ||
    !Object.hasOwn(data,'action'))return false;
  const count=Object.keys(data).length;
  if(['status','poll','check'].includes(data.action))return count===1;
  if(data.action==='activity')return Object.hasOwn(data,'feed') && ['commits','releases'].includes(data.feed) &&
    (count===2 || count===3 && Object.hasOwn(data,'mode') && ['auto','refresh'].includes(data.mode));
  if(data.action==='configure')return count===2 && Object.hasOwn(data,'enabled') && typeof data.enabled==='boolean';
  return ['install','skip','later','shown'].includes(data.action) && count===2 &&
    Object.hasOwn(data,'version') && validVersion(data.version);
}
function processGone(pid){
  if(!Number.isSafeInteger(pid) || pid<=0)return false;
  try{process.kill(pid,0);return false;}catch(e){return e.code==='ESRCH';}
}
function finishInstall(s,now,issue,wait=0){
  const {version,from}=s.install;
  delete s.install;
  if(issue){
    s.issue=issue;
    s.next=now+(wait||interval);
    if(wait)s.blocked=s.next;
  }else{
    s.completed={version,from};
    delete s.issue;
  }
}
function normalize(s,now,readOutcome,current,installedVersion){
  if(!validRelease(s.release))delete s.release;
  // Only a window running the installed version can retire an earlier
  // installation error. Old sidecars may keep polling until the next restart.
  if(s.issue?.install && (!newer(s.release,current) || (s.issue.from && s.issue.from!==current)) &&
    (!installedVersion || installedVersion()===current)){
    delete s.issue;
  }
  if(s.check && (!recent(s.check.until,now,minute) || processGone(s.check.owner)))delete s.check;
  // During replacement a new instance can start before agy has committed
  // or rolled back the install. Only a matching worker result may settle it.
  const job=s.install;
  if(!job)return;
  const receipt=!job.owner && readOutcome?.(job.id);
  if(receipt && receipt.current===job.from && receipt.version===job.version){
    finishInstall(s,now,receipt.ok===true?null:{
      message:isInstallMessage(receipt.error)?receipt.error:interrupted,install:true,from:job.from,
    });
  }else if(!recent(job.until,now,10*minute) || processGone(job.owner)){
    finishInstall(s,now,{message:job.owner?'上次下载中断，请重新下载。':interrupted,install:true,from:job.from});
  }
}
function view(s,current,now,prompt=false){
  const latest=s.release?.version||'';
  const available=newer(s.release,current);
  const muted=!s.enabled || s.skipped===latest || (s.later===latest && recent(s.until,now,snooze));
  const installed=s.completed?.from===current;
  const state=installed?'installed':s.install?'installing':s.check?'checking':s.issue?'error':
    available?'available':s.release?'current':'idle';
  const result={ok:state!=='error',current,latest:installed?s.completed.version:latest,enabled:s.enabled,
    state,prompt,muted,checkedAt:s.checkedAt||0};
  if(s.release?.publication && result.latest===s.release.version)result.publication=s.release.publication;
  if(state==='error'){
    result.error=s.issue.message;
    result.canRetry=!!s.issue.install && available;
  }
  return result;
}

export function createUpdates({current,install,installedVersion,readOutcome,home=homedir(),now=Date.now,lookup=latestRelease,download=downloadRelease,activity=communityActivity}){
  if(!validVersion(current) || typeof install!=='function')throw Error('无效的更新配置。');
  let timer,stopped=false;
  const edit=fn=>transaction(home,s=>{
    const time=now();
    normalize(s,time,readOutcome,current,installedVersion);
    // Restoring a pre-update backup can start this version again without the
    // newer version ever having run. A stale journal is not proof of success.
    if(s.completed?.from===current && installedVersion?.()===current)delete s.completed;
    return fn(s,time);
  });
  function report(s,time){
    const status=view(s,current,time);
    if(s.install)return status;
    const disk=installedVersion?.();
    if(!disk || disk===current || (status.state==='installed' && disk===status.latest))return status;
    // A manual install or restore can also change the version. Never call it
    // a successful one-click update without a matching completion record.
    const action=isNewer(current,disk)?'已恢复到':'安装版本已变为';
    return {ok:false,current,latest:disk,state:'unsupported',enabled:false,prompt:false,muted:true,
      error:action+' ThreadWarp '+disk+'。请保存草稿和工作，完全退出并重新打开 Antigravity。'};
  }

  async function check(manual){
    const id=randomUUID();
    const start=await edit((s,time)=>{
      const status=report(s,time);
      if(stopped || s.install || s.check || status.state==='installed' || status.state==='unsupported' ||
        (!manual && (!s.enabled || recent(s.next,time,60*minute))) ||
        recent(s.blocked,time,60*minute))return status;
      s.check={id,owner:process.pid,until:time+30_000,manual};
      return null;
    });
    if(start)return start;
    let release,error;
    try{
      release=await lookup();
      if(!validRelease(release))throw new ReleaseError(invalid);
    }catch(e){error=e;}
    return edit((s,time)=>{
      if(s.check?.id!==id)return report(s,time);
      delete s.check;
      if(!error && s.release?.version===release.version && !same(s.release,release))
        error=new ReleaseError('这个版本的安装包已被替换，已停止安装。请等待下一正式版。');
      if(error){
        const backoff=error instanceof ReleaseError && error.retryAfter;
        s.failures=Math.min(5,(s.failures||0)+1);
        s.next=time+(backoff||interval*2**(s.failures-1));
        if(backoff)s.blocked=s.next;
        if(manual || !s.issue?.install)s.issue={message:error instanceof ReleaseError?error.message:connection};
      }else{
        if(!same(s.release,release) || manual || !s.issue?.install)delete s.issue;
        s.release={version:release.version,size:release.size,sha256:release.sha256};
        if(release.publication)s.release.publication=release.publication;
        s.checkedAt=time;
        s.next=time+interval;
        delete s.failures;
        delete s.blocked;
      }
      return report(s,time);
    });
  }

  async function apply(id,selected){
    let error,wait=0;
    try{
      // Re-read the official record even for a recently offered version.
      // A replacement asset or different version requires fresh approval.
      const live=await lookup();
      if(!validRelease(live) || !same(live,selected))throw new ReleaseError(invalid);
      const bytes=await download(live);
      const owns=await edit((s,time)=>{
        if(s.install?.id!==id || !same(s.release,live))return false;
        delete s.install.owner;
        s.install.until=time+10*minute;
        return true;
      });
      if(!owns)return;
      try{
        const result=await install({bytes,sha256:live.sha256,version:live.version,current,transactionId:id});
        if(result?.version!==live.version)throw Error(interrupted);
      }catch(e){
        // The installer reports only fixed messages. Do not persist arbitrary
        // OS errors, local paths, URLs or output from the command-line tool.
        error={message:isInstallMessage(e?.message)?e.message:interrupted,install:true,from:current};
      }
    }catch(e){
      if(e instanceof ReleaseError)wait=e.retryAfter;
      error={message:e instanceof ReleaseError?e.message:connection,install:e instanceof ReleaseError?e.retryable:true,from:current};
    }
    for(let attempt=0;attempt<3;attempt++){
      try{
        await edit((s,time)=>{
          if(s.install?.id!==id)return;
          finishInstall(s,time,error,wait);
        });
        break;
      }catch{if(attempt<2)await delay(80*(attempt+1));}
    }
  }
  // Only an explicitly selected view uses this in-memory cache. A failed
  // activity fetch cannot mark an installation failed or suppress a release.
  const feeds=new Map();
  function readActivity(feed,mode){
    // The pane may still show the previous preference for one polling cycle.
    // Consult the shared file without normalizing or writing install state.
    if(mode==='auto'){
      const s=readState(join(updateDirectory(home),'update-state.json'));
      if(!s.enabled || s.install || s.completed?.from===current || (installedVersion && installedVersion()!==current))
        return {ok:false,paused:true};
    }
    const prior=feeds.get(feed);
    if(prior && (prior.pending || ((mode!=='refresh' || prior.limited) && recent(prior.until,now(),prior.ttl))))
      return prior.promise;
    const entry={pending:true};
    entry.promise=Promise.resolve().then(()=>activity(feed)).then(items=>{
      const checkedAt=now();
      entry.ttl=15_000;
      entry.until=checkedAt+entry.ttl;
      return {ok:true,items,checkedAt};
    }).catch(error=>{
      const known=error instanceof ReleaseError;
      entry.limited=known && error.retryAfter>0;
      entry.ttl=entry.limited?error.retryAfter:5000;
      entry.until=now()+entry.ttl;
      const result={ok:false,error:known?error.message:connection};
      if(entry.limited)result.retryAt=entry.until;
      return result;
    }).finally(()=>{entry.pending=false;});
    feeds.set(feed,entry);
    return entry.promise;
  }
  async function handle(data){
    if(!validRequest(data))return failure(current,'不支持的更新操作。');
    const {action,version}=data;
    try{
      if(action==='activity')return stopped?{ok:false,error:unavailable}:readActivity(data.feed,data.mode);
      if(action==='check')return await check(true);
      if(action==='configure'){
        const state=await edit((s,time)=>{
          const before=report(s,time);
          if(['installed','installing','unsupported'].includes(before.state))return before;
          s.enabled=data.enabled;
          if(!s.enabled && !s.check?.manual)delete s.check;
          if(s.enabled)delete s.next;
          return report(s,time);
        });
        if(data.enabled)void check(false).catch(()=>{});
        return state;
      }
      let job;
      const result=await edit((s,time)=>{
        const status=report(s,time);
        if(action==='status' || ['installed','installing','unsupported'].includes(status.state))return status;
        if(action==='poll'){
          if(status.state==='available' && !status.muted && s.notified!==status.latest &&
             !(s.offer===status.latest && recent(s.offerUntil,time,90_000))){
            s.offer=status.latest;
            s.offerUntil=time+90_000;
            return view(s,current,time,true);
          }
          return status;
        }
        if(!newer(s.release,current) || version!==s.release.version)return failure(current,invalid,s.enabled);
        if(action==='shown'){
          if(!status.muted && s.offer===version && recent(s.offerUntil,time,90_000))s.notified=version;
          return status;
        }
        if(action==='skip' || action==='later'){
          delete s.offer;
          if(action==='skip')s.skipped=version;
          else{
            if(s.skipped===version)delete s.skipped;
            s.later=version;
            s.until=time+snooze;
            delete s.notified;
          }
          return report(s,time);
        }
        if(recent(s.blocked,time,60*minute) || (s.issue && !s.issue.install))return status;
        // An automatic refresh must not eat the user's one click. The
        // installation will independently verify the latest release again.
        delete s.check;
        delete s.issue;
        job={id:randomUUID(),release:s.release};
        s.install={id:job.id,version,from:current,owner:process.pid,until:time+2*minute};
        return report(s,time);
      });
      if(job)void apply(job.id,job.release).catch(()=>{});
      return result;
    }catch{return failure(current,unavailable);}
  }
  async function tick(){
    if(stopped)return;
    try{
      const status=await check(false);
      if(status.state==='installed' || status.state==='unsupported')return;
    }catch{} // Background failures never interrupt a conversation.
    if(!stopped){
      timer=setTimeout(tick,15_000);
      timer.unref?.();
    }
  }
  return {handle,start(){
    if(!timer && !stopped){timer=setTimeout(tick,0);timer.unref?.();}
  },dispose(){stopped=true;clearTimeout(timer);}};
}
