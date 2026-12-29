#!/usr/bin/env node
// Windows kit. Only the official CLI changes the plugin registry. Only an
// installation made by this copy of the kit can be undone from this folder.
import {localPathMatches} from './paths.mjs';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {homedir} from 'node:os';
import {dirname,join,relative,resolve,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';

const name='conversation-recap-sidecar';
const self=fileURLToPath(import.meta.url);
const versionPattern=/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;
const digestPattern=/^[0-9a-f]{64}$/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const stat=path=>fs.lstatSync(path,{throwIfNoEntry:false});
const samePath=(a,b)=>relative(a,b)==='';
function requireValid(condition,message) {
  if(!condition)throw new Error(message);
}
function directory(path,create=false) {
  if(create && !stat(path))fs.mkdirSync(path,{mode:0o700});
  requireValid(stat(path)?.isDirectory() && localPathMatches(path),
    '目录缺失或指向了其他位置，已停止。请使用本机普通目录。');
}
function file(path) {
  const st=stat(path);
  requireValid(st?.isFile() && st.nlink===1 && st.size>0 && st.size<=8*1024*1024,
    '文件缺失、链接或大小异常，已停止。请重新解压到新目录。');
  return fs.readFileSync(path);
}
function read(path) {
  const data=file(path);
  try {return JSON.parse(data);} catch {throw Error('安装清单或备份记录无法读取，已保留原状。');}
}
function identity(path) {
  const {dev,ino,birthtimeNs}=fs.lstatSync(path,{bigint:true});
  return [dev,ino,birthtimeNs].join(':');
}
function fingerprint(files) {
  return sha(JSON.stringify(Object.fromEntries(Object.keys(files).sort().map(k=>[k,files[k]]))));
}
export function inspectPlugin(path) {
  const files=Object.create(null);
  function walk(dir,prefix) {
    directory(dir);
    const names=fs.readdirSync(dir);
    requireValid(names.length>0,'插件目录不完整。');
    for(const part of names) {
      requireValid(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(part),'插件包含未登记文件，请核对原目录。');
      const item=join(dir,part),key=prefix+part;
      if(stat(item)?.isDirectory())walk(item,key+'/');
      else files[key]=sha(file(item));
    }
  }
  walk(path,'');
  const meta=read(join(path,'plugin.json'));
  requireValid(meta?.name===name && versionPattern.test(meta.version),'插件名称或版本不符。');
  return {version:meta.version,digest:fingerprint(files),count:Object.keys(files).length};
}
function earlier(version,current) {
  const goal=current.split('.').map(Number);
  for(const [i,n] of version.split('.').map(Number).entries())if(n!==goal[i])return n<goal[i];
  return false;
}
export function inspectKit(root) {
  directory(root);
  const manifest=read(join(root,'manifest.sha256.json'));
  const plugin=join(root,'plugin'),pkg=inspectPlugin(plugin);
  requireValid(manifest?.plugin===name && manifest.version===pkg.version && manifest.fileCount===pkg.count &&
    manifest.files && fingerprint(manifest.files)===pkg.digest,'插件与清单不匹配，请重新下载并核对 SHA-256。');
  const known=read(join(root,'windows-upgrades.json'));
  requireValid(known && typeof known==='object' && !Array.isArray(known) &&
    Object.entries(known).every(([v,h])=>versionPattern.test(v) && earlier(v,pkg.version) &&
      typeof h==='string' && digestPattern.test(h)),'Windows 升级记录不正确。');
  return {...pkg,plugin,known};
}
function officialCli() {
  requireValid(process.platform==='win32','本工具只供 Windows 本机使用。');
  const local=process.env.LOCALAPPDATA;
  const missing='未找到官方 agy.exe。请先通过 Antigravity 官方安装程序安装 Windows CLI。';
  requireValid(local && isAbsolute(local),missing);
  const exe=join(local,'agy','bin','agy.exe');
  requireValid(stat(exe)?.isFile() && localPathMatches(exe),missing);
  return exe;
}

// A new temporary profile must replace every Windows home variable in tests.
// Do not inherit account settings, CLI overrides, shell options or a workspace.
export function cliFor(home,exe) {
  directory(home);
  requireValid(isAbsolute(exe) && stat(exe)?.isFile(),'请使用官方 agy 可执行文件。');
  const env={HOME:home,USERPROFILE:home,RECAP_DISABLE_OS_CLIPBOARD:'1',LANG:'en_US.UTF-8'};
  if(process.platform==='win32') {
    const system=process.env.SystemRoot;
    const local=samePath(home,homedir());
    const drive=home.slice(0,2);
    Object.assign(env,{SystemRoot:system,WINDIR:system,PATH:join(system,'System32'),HOMEDRIVE:drive,
      HOMEPATH:home.slice(2),APPDATA:local?process.env.APPDATA:join(home,'AppData','Roaming'),
      LOCALAPPDATA:local?process.env.LOCALAPPDATA:join(home,'AppData','Local'),
      TEMP:local?process.env.TEMP:home,TMP:local?process.env.TMP:home,TMPDIR:local?process.env.TEMP:home});
  } else Object.assign(env,{PATH:'/usr/bin:/bin',TMPDIR:home});
  function run(...args) {
    try {return execFileSync(exe,['plugin',...args],{cwd:home,env,encoding:'utf8',stdio:'pipe',
      timeout:45000,maxBuffer:2097152,windowsHide:true});}
    catch {throw Error('官方 agy plugin '+args[0]+' 失败，请先检查 CLI、插件权限和文件占用。');}
  }
  function query(...args) {
    const body=run(...args,'--json');
    try {return JSON.parse(body);} catch {throw Error('官方 CLI 返回了无法识别的结果。');}
  }
  function validate(path) {
    const report=query('validate',path,'--strict');
    requireValid(report?.name===name && report.components?.skills===1 && report.components?.sidecars===1 &&
      Array.isArray(report.findings) && !report.findings.length,'官方插件严格验证未通过。');
  }
  function list() {
    const items=query('list');
    requireValid(Array.isArray(items) && items.every(item=>typeof item?.name==='string'),'官方插件列表格式异常。');
    return items;
  }
  return {validate,list,install:path=>run('install',path),uninstall:()=>run('uninstall',name)};
}

// A unique marker inside an exclusive directory keeps concurrent kits apart.
// Reclaim only a specific, dead owner's marker. Never remove another lock.
function exclusive(home,fn) {
  const lock=join(home,'.threadwarp-install.lock');
  const busy='已有安装任务或未确认的安装锁，已停止。';
  if(stat(lock)) {
    directory(lock);
    const entries=fs.readdirSync(lock);
    const m=entries.length===1 && /^([1-9]\d{0,9})-[0-9a-f-]+$/.exec(entries[0]);
    requireValid(m,busy);
    let stale=false;
    try {process.kill(Number(m[1]),0);} catch(e) {stale=e.code==='ESRCH';}
    requireValid(stale,busy);
    fs.unlinkSync(join(lock,entries[0]));
    fs.rmdirSync(lock);
  }
  const marker=join(lock,process.pid+'-'+randomUUID());
  fs.mkdirSync(lock,{mode:0o700});
  fs.writeFileSync(marker,'locked',{flag:'wx',mode:0o600});
  try {return fn();} finally {fs.unlinkSync(marker);fs.rmdirSync(lock);}
}
function same(a,b) {
  return a?.digest===b?.digest && a?.version===b?.version && a?.instance===b?.instance &&
    a?.enabled===b?.enabled;
}

export function manageWindows(action='status',{root=resolve(dirname(self),'../..'),home=homedir(),exe=officialCli()}={}) {
  requireValid(['status','install','restore'].includes(action),'只支持 status、install、restore。');
  const kit=inspectKit(root),cli=cliFor(home,exe);
  const base=join(root,'.local-backups'),receipt=join(base,'installation.json');
  const live=join(home,'.gemini','config','plugins',name);
  const backup=version=>join(base,'v'+version);
  const validPrior=s=>s===null || (typeof s?.version==='string' && Object.hasOwn(kit.known,s.version) &&
    kit.known[s.version]===s.digest && s.enabled===true && typeof s.instance==='string');
  cli.validate(kit.plugin);
  function state() {
    for(const location of [join(home,'.gemini'),dirname(dirname(live)),dirname(live)]) {
      if(stat(location))directory(location);
    }
    const found=cli.list().filter(item=>item.name.toLowerCase()===name);
    requireValid(found.length<=1 && Boolean(found.length)===Boolean(stat(live)),
      '同名插件重复或注册记录与目录不一致，已保留原状。');
    if(!found.length)return null;
    const [entry]=found;
    requireValid(entry.name===name && typeof entry.path==='string' && isAbsolute(entry.path) &&
      samePath(entry.path,live) && typeof entry.enabled==='boolean','同名插件的安装位置或启用状态不符，已停止。');
    const {version,digest}=inspectPlugin(live);
    requireValid(entry.version===version,'插件版本与注册记录不一致。');
    return {version,digest,enabled:entry.enabled,instance:identity(live)+'/'+identity(join(live,'plugin.json'))};
  }
  function record() {
    if(!stat(base))return null;
    directory(base);
    if(!stat(receipt))return null;
    const tx=read(receipt);
    requireValid(tx?.kit===kit.digest && tx.folder===identity(base) && tx.home===identity(home) &&
      validPrior(tx.before) && ['installing','installed','restoring'].includes(tx.phase) &&
      (tx.after===null || (tx.after?.digest===kit.digest && tx.after.version===kit.version &&
        typeof tx.after.instance==='string' && typeof tx.after.enabled==='boolean')),
      '本目录的恢复记录无效或来自其他安装，已停止。');
    return tx;
  }
  function save(tx) {
    const pending=join(base,'.save-'+randomUUID());
    try {
      fs.writeFileSync(pending,JSON.stringify(tx),{mode:0o600,flag:'wx',flush:true});
      fs.renameSync(pending,receipt);
    } finally {fs.rmSync(pending,{force:true});}
  }
  function describe(current,changed=false) {
    const tx=record(),matches=Boolean(current && tx?.after && same(current,tx.after));
    const exact=current?.digest===kit.digest;
    const pending=Boolean(tx && tx.phase!=='installed');
    const saved=tx?.before;
    let intact=!saved;
    if(saved) {
      try {intact=inspectPlugin(backup(saved.version)).digest===saved.digest;}
      catch {intact=false;}
    }
    return {ok:true,action,version:current?.version||null,kitVersion:kit.version,enabled:Boolean(current?.enabled),
      known:!current || exact || kit.known[current.version]===current.digest,matchesRelease:exact,
      matchesInstallation:matches,canRestore:intact && (matches || (pending && !current)),
      backupVersion:saved?.version||null,pending,changed};
  }
  function validate(path,expected) {
    requireValid(inspectPlugin(path).digest===expected.digest,'插件或备份内容已变化，已停止。');
    cli.validate(path);
  }
  function remove(expected) {
    requireValid(expected && same(state(),expected),'安装对象发生变化，已停止。');
    cli.uninstall();
    requireValid(!state(),'原插件仍在使用，已停止。');
  }
  function install(path,expected) {
    validate(path,expected);
    requireValid(!state(),'安装目录已被占用，已停止。');
    cli.install(path);
    const current=state();
    requireValid(current?.digest===expected.digest,'安装后内容与清单不符，请保留备份。');
    return current;
  }
  function restore(tx) {
    const current=state();
    if(tx.before)validate(backup(tx.before.version),tx.before);
    // The previous install can already be back after a crash between the
    // CLI returning and clearing the receipt. Never uninstall it again.
    if(tx.phase!=='installed' && (same(current,tx.before) ||
      (tx.phase==='restoring' && current && tx.before && current.digest===tx.before.digest &&
        current.enabled===tx.before.enabled))) {
      fs.unlinkSync(receipt);
      return false;
    }
    const alreadyRemoved=tx.phase!=='installed' && !current;
    requireValid(alreadyRemoved || (current && tx.after && same(current,tx.after)),
      '插件、目录身份或启用状态已变化，不能由此目录还原。请核对当前安装与原备份。');
    tx.phase='restoring';
    save(tx);
    if(current)remove(tx.after);
    if(tx.before) {
      const previous=install(backup(tx.before.version),tx.before);
      requireValid(previous.enabled===tx.before.enabled,'原版内容已恢复，请在插件管理页核对启用状态。');
      validate(live,tx.before);
    }
    fs.unlinkSync(receipt);
    return true;
  }
  if(action==='status')return describe(state());
  return exclusive(home,()=>{
    const prior=record(),before=state();
    if(action==='restore') {
      requireValid(prior,'本目录没有恢复记录，请使用上次实际安装的完整文件夹。');
      const changed=restore(prior);
      return describe(state(),changed);
    }
    requireValid(!prior || prior.phase==='installed','上次操作未完成，请先从原目录恢复。');
    if(before?.digest===kit.digest)return describe(before);
    requireValid(!prior,'本目录已有另一份恢复记录，请重新解压到新文件夹。');
    requireValid(!before || before.enabled,'原插件已停用，已保留停用状态并停止替换。');
    requireValid(validPrior(before),'原插件版本未知、含本地修改或更新，已停止覆盖。');
    directory(base,true);
    if(before) {
      validate(live,before);
      const target=backup(before.version);
      if(!stat(target)) {
        const stage=join(base,'.backup-'+randomUUID());
        try {
          fs.cpSync(live,stage,{recursive:true,force:false,errorOnExist:true});
          validate(stage,before);
          fs.renameSync(stage,target);
        } finally {fs.rmSync(stage,{recursive:true,force:true,maxRetries:3});}
      }
      validate(target,before);
    }
    validate(kit.plugin,kit);
    const tx={kit:kit.digest,folder:identity(base),home:identity(home),before,after:null,phase:'installing'};
    save(tx);
    try {
      if(before)remove(before);
      tx.after=install(kit.plugin,kit);
      save(tx);
      validate(live,kit);
      requireValid(!before || tx.after.enabled===before.enabled,'升级后启用状态不匹配。');
      tx.phase='installed';
      save(tx);
    } catch(e) {
      tx.phase='installing';
      try {restore(tx);}
      catch {throw Error('安装未完成，无法自动还原。请保留本目录和隐藏备份，检查安装状态后再恢复。');}
      throw Error('已还原安装前状态。'+e.message);
    }
    return describe(state(),true);
  });
}

export function printStatus(info) {
  if(info.action==='restore')console.log('已恢复安装前状态。');
  if(info.version)console.log('ThreadWarp '+info.version+(info.enabled?' 已启用。':' 已停用，请在插件管理页核对权限。'));
  else console.log('未安装 ThreadWarp。');
  console.log('此安装包版本 '+info.kitVersion+'。');
  if(!info.known)console.log('当前内容不在本包登记范围内，已保留原状。');
  if(info.pending)console.log('上次操作未完成，请保留此目录并核对恢复记录。');
  if(info.canRestore)console.log('请保留此目录和 .local-backups。恢复目标为'+(info.backupVersion?'版本 '+info.backupVersion:'未安装状态')+'。');
  else if(info.matchesRelease)console.log('此目录未持有当前安装的有效恢复记录。');
  if(info.action==='install' && info.changed)console.log('保存工作，等回复结束后重新打开 Antigravity，在 Plugins 中核对 ThreadWarp。');
}

if(process.argv[1] && samePath(resolve(process.argv[1]),self)) {
  const args=process.argv.slice(2),json=args.includes('--json');
  try {
    const positional=args.filter(arg=>arg!=='--json');
    requireValid(positional.length<=1 && args.length<=positional.length+Number(json),'参数无效。');
    const info=manageWindows(positional[0]);
    if(json)console.log(JSON.stringify(info));
    else printStatus(info);
  } catch(e) {
    const error=e.code?'读取文件或申请安装锁失败，请核对目录权限和其他安装任务。':e.message;
    if(json)console.log(JSON.stringify({ok:false,error}));
    else console.error(error);
    process.exitCode=1;
  }
}
