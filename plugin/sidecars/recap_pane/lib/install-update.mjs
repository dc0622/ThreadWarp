// Only the native sidecar calls this module, after explicit user approval of
// an official GitHub Release. No URLs, paths or commands come from the view.
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {crc32,inflateRawSync} from 'node:zlib';

const self=fileURLToPath(import.meta.url);
const plugin='conversation-recap-sidecar';
const MiB=1024*1024;
const commands=new Set(['安装 ThreadWarp.command','检查安装状态.command','恢复安装前.command','启动增强模式.command']);
const digest=data=>createHash('sha256').update(data).digest('hex');
const readJSON=bytes=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
const valid=v=>typeof v==='string' && /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(v) &&
  v.split('.').every(p=>Number.isSafeInteger(Number(p)));
const validId=value=>typeof value==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const messages={
  10:'更新包校验失败，请重新检查更新。',
  11:'仅支持在 Mac 上安装比当前版本更新的正式版。',
  12:'无法使用更新目录。请检查磁盘空间和文件夹权限。',
  13:'请确认已用官方 agy 安装并启用了当前版本的 ThreadWarp，再重新检查更新。',
  14:'当前插件有本地改动或无法识别，已停止覆盖。',
  15:'安装未完成，已保留原版本。请稍后重试。',
  16:'未能确认安装结果。请在最近的更新文件夹中双击「检查安装状态.command」。',
  17:'无法启动更新程序。请从 GitHub 发布页下载 Mac 安装包，解压后双击「安装 ThreadWarp.command」。',
  75:'另一个窗口正在更新 ThreadWarp，请稍后重试。'
};
export const isInstallMessage=value=>Object.values(messages).includes(value);
function check(ok){if(!ok)throw Error(messages[10]);}
function newer(version,current){
  if(!valid(version)||!valid(current))return false;
  const old=current.split('.').map(Number),next=version.split('.').map(Number);
  const first=next.findIndex((n,i)=>n!==old[i]);
  return first>=0 && next[first]>old[first];
}
function verify(bytes,sha256,version,current){
  if(process.platform!=='darwin'||!newer(version,current))throw Error(messages[11]);
  check(Buffer.isBuffer(bytes) && bytes.length>=22 && bytes.length<=8*MiB &&
    typeof sha256==='string' && /^[a-f0-9]{64}$/.test(sha256) && digest(bytes)===sha256);
}

// Accept only the two deterministic ZIP layouts from package-mac.py and
// build.mjs. No filesystem extraction API receives archive-controlled paths.
// Each entry must be a plain file with contiguous, agreeing local and central
// records. Reject extra fields, comments, data descriptors, links and ZIP64.
function unpack(zip,folder,innerArchive){
  const end=zip.length-22, u16=offset=>zip.readUInt16LE(offset),u32=offset=>zip.readUInt32LE(offset);
  check(end>=0 && u32(end)===0x06054b50 && !u32(end+4) && !u16(end+20));
  const count=u16(end+10),central=u32(end+16);
  check(count>0 && count<=256 && count===u16(end+8) && central+u32(end+12)===end);
  let cursor=central,local=0,total=0;
  const files=new Map(),seen=new Set();
  for(let i=0;i<count;i++){
    check(cursor+46<=end && u32(cursor)===0x02014b50 && u32(cursor+42)===local &&
      zip[cursor+5]===3 && !u16(cursor+30) && !u16(cursor+32) && !u16(cursor+34) && !u16(cursor+38));
    const flags=u16(cursor+8),method=u16(cursor+10),packed=u32(cursor+20),size=u32(cursor+24);
    const n=u16(cursor+28),mode=u16(cursor+40);
    check((flags===0||flags===2048) && (method===8||method===0) && n>0 && n<=512 && cursor+46+n<=end);
    const raw=zip.subarray(cursor+46,cursor+46+n);
    const full=new TextDecoder('utf-8',{fatal:true}).decode(raw);
    check(Buffer.from(full).equals(raw) && full.startsWith(folder));
    const name=full.slice(folder.length),key=name.toLowerCase();
    const parts=name.split('/');
    check(!seen.has(key) && parts.length<=16 && (folder && (commands.has(name)||name==='安装说明.md') ||
      parts.every(part=>/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(part))));
    seen.add(key);
    check(mode===(folder && commands.has(name)?0o100755:0o100644));
    const start=local+30+n,after=start+packed;
    check(after<=central && u32(local)===0x04034b50 && !u16(local+28) &&
      zip.subarray(local+4,local+28).equals(zip.subarray(cursor+6,cursor+30)) &&
      zip.subarray(local+30,start).equals(raw));
    total+=size;
    check(size>0 && size<=(name===innerArchive?8:2)*MiB && total<=16*MiB);
    let bytes=zip.subarray(start,after);
    if(method===8){
      const result=inflateRawSync(bytes,{maxOutputLength:size,info:true});
      check(result.engine.bytesWritten===packed);
      bytes=result.buffer;
    }
    check(bytes.length===size && crc32(bytes)===u32(cursor+16));
    files.set(name,bytes);
    local=after;cursor+=46+n;
  }
  check(cursor===end && local===central);
  return files;
}

// Pure inspection is also used to load a pinned previous build in the
// isolated installer test. It never starts a program or writes to disk.
export function inspectUpdateKit(bytes,version){
  check(valid(version) && Buffer.isBuffer(bytes) && bytes.length<=8*MiB);
  const archive=plugin+'-v'+version+'.zip';
  const files=unpack(bytes,'ThreadWarp '+version+'/',archive);
  const required=[...commands,'安装说明.md','scripts/desktop-link.mjs','scripts/manage.mjs',
    'scripts/release.mjs','manifest.sha256.json',archive];
  check(required.every(name=>files.has(name)));
  const m=readJSON(files.get('manifest.sha256.json')), standard=files.get(archive);
  check(m.plugin===plugin && m.version===version && m.displayName==='ThreadWarp' &&
    m.zipArchive==='dist/'+archive && m.zipBytes===standard.length && m.zipSha256===digest(standard) &&
    m.files && typeof m.files==='object' && !Array.isArray(m.files) &&
    m.fileCount===Object.keys(m.files).length && files.size===required.length+m.fileCount);
  const inner=unpack(standard,'','');
  check(inner.size===m.fileCount);
  for(const [name,content] of inner){
    check(Object.hasOwn(m.files,name) && m.files[name]===digest(content) &&
      files.get('plugin/'+name)?.equals(content));
  }
  const info=readJSON(inner.get('plugin.json')),pane=readJSON(inner.get('sidecars/recap_pane/package.json'));
  check(info.name===plugin && info.displayName==='ThreadWarp' && info.version===version &&
    pane.name===plugin+'-pane' && pane.version===version);
  return files;
}

function directory(path,create=false){
  if(create){
    try{fs.mkdirSync(path,{mode:0o700});}
    catch(error){if(error.code!=='EEXIST')throw error;}
  }
  const s=fs.lstatSync(path);
  check(s.isDirectory() && s.uid===process.getuid() && !(s.mode&0o022));
  return path;
}
function settings(create=true){
  let path=directory(homedir());
  check(fs.realpathSync(path)===path);
  for(const part of ['Library','Application Support','ThreadWarp','Updates'])path=directory(join(path,part),create);
  return path;
}
const outcomeFile=id=>join(settings(false),'.outcome-'+id+'.json');
const privateRecord=s=>s.isFile() && s.uid===process.getuid() && s.nlink===1 && !(s.mode&0o077) &&
  s.size>0 && s.size<=1024;

// A freshly copied manifest is not an installation receipt. The updater
// may still roll back, and the parent sidecar may no longer be running.
// Only the worker that finished the transaction writes the final outcome.
function publishOutcome(transactionId,version,current,code){
  const file=outcomeFile(transactionId),stage=file+'.'+randomUUID();
  const result={transactionId,version,current,ok:code===0};
  if(code)result.error=messages[code]||messages[16];
  try{
    fs.writeFileSync(stage,JSON.stringify(result)+'\n',{flag:'wx',mode:0o600,flush:true});
    fs.linkSync(stage,file); // Never replace an existing result or linked path.
  }finally{fs.rmSync(stage,{force:true});}
}
export function readInstallOutcome(transactionId){
  if(!validId(transactionId) || process.platform!=='darwin')return null;
  let fd;
  try{
    const path=outcomeFile(transactionId),s=fs.lstatSync(path);
    if(!privateRecord(s))return null;
    fd=fs.openSync(path,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    const opened=fs.fstatSync(fd);
    if(!privateRecord(opened) || opened.ino!==s.ino || opened.dev!==s.dev || opened.size!==s.size)return null;
    const data=Buffer.alloc(s.size);
    if(fs.readSync(fd,data,0,s.size,0)!==s.size)return null;
    const record=readJSON(data);
    const {ok,current,version,error}=record;
    if(record.transactionId!==transactionId || typeof ok!=='boolean' || !newer(version,current) ||
      Object.keys(record).length!==(ok?4:5) || (!ok && !isInstallMessage(error)))return null;
    return ok?{ok,version,current}:{ok,version,current,error};
  }catch{return null;}
  finally{if(fd!==undefined)fs.closeSync(fd);}
}
function lockFile(){
  const path=join(settings(),'.install.lock');
  try{fs.writeFileSync(path,'',{mode:0o600,flag:'wx'});}
  catch(error){if(error.code!=='EEXIST')throw error;}
  const s=fs.lstatSync(path);
  check(s.isFile() && s.uid===process.getuid() && s.nlink===1 && !(s.mode&0o077));
  return path;
}
function prepare(updates,files,version){
  const date=new Date().toISOString().slice(0,19).replaceAll(':','-');
  const kit=fs.mkdtempSync(join(updates,'ThreadWarp '+version+' '+date+'-'));
  try{
    for(const [name,data] of files){
      const path=join(kit,name);
      fs.mkdirSync(dirname(path),{recursive:true,mode:0o700});
      check(fs.realpathSync(dirname(path))===dirname(path));
      fs.writeFileSync(path,data,{flag:'wx',mode:commands.has(name)?0o700:0o600,flush:true});
    }
    return kit;
  }catch(error){
    fs.rmSync(kit,{force:true,recursive:true});
    throw error;
  }
}

// Execute from the old copy, but never rely on it after the first uninstall.
// Both scripts and recovery data live outside the plugin being replaced.
async function apply(version,current,sha256){
  let status=10,kit,attempted=false;
  try{
    let size=0;
    const chunks=[];
    for await(const chunk of process.stdin){
      size+=chunk.length;
      check(size<=8*MiB);
      chunks.push(chunk);
    }
    const bytes=Buffer.concat(chunks,size);
    verify(bytes,sha256,version,current);
    const files=inspectUpdateKit(bytes,version);
    status=13;
    let dir=homedir();
    for(const part of ['.gemini','config','plugins',plugin])dir=directory(join(dir,part));
    status=12;
    kit=prepare(settings(),files,version);
    status=13;
    const {cliFor}=await import(pathToFileURL(join(kit,'scripts/release.mjs')).href);
    const matches=cliFor().list().filter(item=>item.name===plugin);
    if(matches.length!==1 || matches[0].source!=='antigravity' || matches[0].path!==dir ||
      matches[0].version!==current || matches[0].enabled!==true)return 13;
    const {manage}=await import(pathToFileURL(join(kit,'scripts/manage.mjs')).href);
    const before=manage('status');
    if(before.version!==current || !before.enabled || before.pending)return 13;
    if(!before.known || !before.digest)return 14;
    attempted=true;
    status=16;
    let after;
    try{after=manage('install','',{version:current,digest:before.digest});}
    catch{
      const state=manage('status');
      if(state.digest===before.digest && state.enabled && !state.pending)return 15;
      return 16;
    }
    check(after.changed && after.matchesInstallation && after.matchesRelease &&
      after.version===version && after.enabled && !after.pending && after.baselineDigest===before.digest);
    return 0;
  }catch{return status;}
  finally{
    // Never remove anything after the installer may have recorded a backup.
    if(kit && !attempted)fs.rmSync(kit,{recursive:true,force:true});
  }
}

function safeTempDir(){
  const raw=process.env.TMPDIR;
  if(typeof raw!=='string' || !raw.trim())return '';
  try{
    const real=fs.realpathSync(raw),s=fs.lstatSync(real);
    if(s.isDirectory() && s.uid===process.getuid() && !(s.mode&0o022))return real;
  }catch{}
  return '';
}
function pruneOldOutcomes(dir){
  try{
    const cutoff=Date.now()-7*24*3600_000;
    for(const name of fs.readdirSync(dir)){
      if(!/^\.outcome-[a-f0-9-]{36}\.json$/.test(name))continue;
      const p=join(dir,name),s=fs.lstatSync(p,{throwIfNoEntry:false});
      if(s && privateRecord(s) && s.mtimeMs<cutoff)fs.unlinkSync(p);
    }
  }catch{}
}
export async function installUpdate({bytes,sha256,version,current,transactionId}){
  verify(bytes,sha256,version,current);
  check(transactionId===undefined || validId(transactionId));
  let lock;
  try{lock=lockFile();pruneOldOutcomes(dirname(lock));}catch{throw Error(messages[12]);}
  // lockf keeps one stable inode, releases automatically even on process
  // death, and exits 75 if another window already owns the transaction.
  // No stdout/stderr pipe can break when agy stops the old sidecar.
  const privateTmp=safeTempDir();
  // Antigravity can run the sidecar under its Electron Helper. Invoking
  // that same binary without Node mode exits 64 before this file loads.
  // Keep an explicit environment and use real files for the install checks.
  const env={HOME:homedir(),PATH:'/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin',LANG:'en_US.UTF-8'};
  if(privateTmp)env.TMPDIR=privateTmp;
  if(process.versions.electron)Object.assign(env,{ELECTRON_RUN_AS_NODE:'1',ELECTRON_NO_ASAR:'1'});
  const code=await new Promise(resolve=>{
    let child;
    try{
      const args=['-k','-s','-t','0',lock,process.execPath,self,'--apply',version,current,sha256];
      if(transactionId)args.push(transactionId);
      child=spawn('/usr/bin/lockf',args,{
        cwd:homedir(),detached:true,stdio:['pipe','ignore','ignore'],env
      });
    }catch{resolve(17);return;}
    child.once('error',()=>resolve(17));
    child.once('close',code=>resolve(code));
    child.stdin?.on('error',()=>{ /* The worker's exit code reports refusal. */ });
    child.stdin?.end(bytes);
  });
  if(code===64)throw Error(messages[17]);
  if(code!==0)throw Error(messages[code]||messages[16]);
  if(transactionId){
    const outcome=readInstallOutcome(transactionId);
    if(!outcome?.ok || outcome.version!==version || outcome.current!==current)throw Error(messages[16]);
  }
  return {version};
}

async function worker(){
  const [, ,mode,version,current,sha256,transactionId]=process.argv;
  if(mode!=='--apply' || ![6,7].includes(process.argv.length) ||
    (transactionId!==undefined && !validId(transactionId)) || !newer(version,current))return 10;
  if(transactionId && fs.lstatSync(outcomeFile(transactionId),{throwIfNoEntry:false}))return 10;
  const result=await apply(version,current,sha256).catch(()=>16);
  if(transactionId)publishOutcome(transactionId,version,current,result);
  return result;
}
if(process.argv[1] && resolve(process.argv[1])===self){
  process.exitCode=await worker().catch(()=>16);
}
