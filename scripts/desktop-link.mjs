// One-time migration for 0.2.x installations only. No UI or RPC code is
// generated here. A reverse migration can only replay an exact, verified
// previous installation that was saved by this installer.
import * as fs from 'node:fs';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {sha as hash,owned,ptName,requireValid} from './release.mjs';

const compatible = {
  '2.20.23':{
    view:'2712eb153fa2d939ba99eb3d5abf2b597a82d6925088c853828fbc3046a50af9',
    client:'5b3bf2de6879b6e7d59696036b522f93b57b70986aee92e16720f55f64c26cf7'
  },
  '2.20.25':{
    view:'c66b46098b205002509d759b862e6283ca3c71c9b8f648b34d1d99ce59c639bc',
    client:'dfbb1b8e73368be67999f9029e4c203f82935cb9960b9edff6d26c031424e8ce'
  }
};
const hostHashes={
  crlf:'2b5e649476fd908d6320fecfbfbc33b38b7daf566cc50abd1fbf3c91b667fe93',
  lf:'1d2f955cab09fc203faaf55402c3af5c206fc27148c4718c98b6cf9005d38639',
};
// Exact 0.2.1 and 0.2.2–0.2.4 adapters, including both upstream line endings.
// A receipt alone cannot authorize replacing an otherwise unknown host.
const earlierAdapters=new Set([
  '0a9cd67bab6eb45b0d2327099b6d7c047ec1bdb37dbd47385d7181a80be5d889',
  '5fc057752fdb3c7ddc94f6d3895ec9bb3028121096f0a470aa7656e2f6eb5fef',
  '817abd7641fda2b02b1caffcfcdce32a71863ce3f38ac11914a6ca48a84a4baa',
  'e6d74ea2e659822ab8965d66123e461e61b75baea3edb0aa613cf446f0ce1c47',
]);
const normalized=s=>s.replace(/\r\n/g,'\n');

// Undo the four edits made by the 0.2.x installer and check the entire result
// against the exact upstream file. Never derive a patch from an unknown host.
function recoverStock(live,expected) {
  const tail=live.indexOf('\n// BEGIN local conversation-recap-sidecar navigation (reversible)');
  const begin=live.indexOf('  // conversation-recap-sidecar · local toolbar and turn navigation');
  const end=live.indexOf('  const bundleHash = createHash(',begin);
  const branch=live.indexOf("        if (request.method === 'recap.next' || request.method === 'recap.ack') {");
  const resume=live.indexOf('        } else if (webdavRequest) {',branch);
  requireValid(begin>0&&end>begin&&branch>end&&resume>branch&&tail>resume,'无法识别旧版接入文件。');
  const original=(live.slice(0,begin)+live.slice(end,branch)+'        if (webdavRequest) {'+
    live.slice(resume+'        } else if (webdavRequest) {'.length,tail))
    .replace('  let scripts = [sshPaste,','  const scripts = [sshPaste,');
  requireValid(hash(original)===expected,'旧版接入文件的原件校验未通过。');
  return original;
}
function read(path) {
  owned(path);
  return fs.readFileSync(path, 'utf8');
}
function folder(path,create=false) {
  if (create && !fs.existsSync(path)) fs.mkdirSync(path,{recursive:true,mode:0o700});
  const st=fs.lstatSync(path);
  if (!st.isDirectory() || st.uid!==process.getuid()) throw Error('安装目录或备份目录类型异常。');
  return st.dev+':'+st.ino;
}
function preserve(path,data) {
  // Publish only complete files. A competing installer cannot overwrite them.
  if (!fs.existsSync(path)) {
    const tmp=path+'.'+randomUUID();
    try {
      fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600,flush:true});
      try { fs.linkSync(tmp,path); }
      catch(e) { if(e.code!=='EEXIST')throw e; }
    } finally { fs.rmSync(tmp,{force:true}); }
  }
  if (read(path)!==data) throw Error('备份校验失败。');
}
function atomic(path,data,check) {
  const tmp = path + '.recap-' + randomUUID() + '.mjs';
  try {
    fs.writeFileSync(tmp,data,{flag:'wx',mode:fs.lstatSync(path).mode & 0o777,flush:true});
    execFileSync(process.execPath,['--check',tmp],{stdio:'pipe',timeout:15000,env:{PATH:process.env.PATH}});
    check();
    if (read(tmp)!==data) throw Error('暂存文件被改写。');
    fs.renameSync(tmp,path);
  } finally { fs.rmSync(tmp,{force:true}); }
}

// Call only for a known legacy sidecar or an explicit restore of its snapshot.
// No matching installation means nothing to migrate, including after updates.
export function linkDesktop({action='status',plugins,backupRoot,expectedVersion,expectedSha256,restoreSha256}={}) {
  requireValid(['status','restore','install'].includes(action),'无效的旧版迁移操作。');
  const restoring=action==='install';
  if(action!=='status')requireValid(typeof expectedVersion==='string' && typeof expectedSha256==='string' &&
    (restoring?earlierAdapters.has(restoreSha256):earlierAdapters.has(expectedSha256)),'缺少已核验的旧版接入记录。');
  const pt=join(plugins,ptName),dir=join(pt,'lib'),meta=join(pt,'plugin.json');
  if (!fs.existsSync(pt))return null;
  folder(plugins);folder(pt);
  if(!fs.existsSync(meta))return null;
  const manifestText=read(meta);
  let parsedMeta;
  try{parsedMeta=JSON.parse(manifestText);}catch{return null;}
  const {name,version}=parsedMeta||{};
  if(name!==ptName || typeof version!=='string' || !Object.hasOwn(compatible,version) ||
    (expectedVersion!==undefined && version!==expectedVersion))return null;
  const file=join(dir,'native-host.mjs');
  if(!fs.existsSync(dir))return null;
  const dirs=[plugins,pt,dir], identity=dirs.map(p=>folder(p));
  if(!fs.existsSync(file))return null;
  const live=read(file);
  if(!restoring && !live.includes('conversation-recap-sidecar'))return null;
  const digest=hash(live), original=live.slice(0,10000).includes('\r\n')?hostHashes.crlf:hostHashes.lf;
  const linked=earlierAdapters.has(digest);
  requireValid(linked || (restoring && digest===original),'已有适配文件被独立修改，已保留现状。');
  const match=compatible[version],view=join(dir,'native-ui.js'),rpc=join(dir,'native-client.js');
  const ui=read(view),client=read(rpc);
  requireValid(hash(normalized(ui))===match.view && hash(normalized(client))===match.client,
    '旧版宿主界面文件与受支持版本不一致，已保留现状。');
  const record={version,sha256:digest,original};
  if (action==='status'||(restoring && digest===restoreSha256))return record;
  requireValid(digest===expectedSha256 && (!restoring || digest===original),'宿主文件已变化，停止迁移。');
  const updateLock=resolve(plugins,'../../antigravity/plugin_data/agy-powertools/update.lock');
  const unchanged=()=>{
    requireValid(!fs.lstatSync(updateLock,{throwIfNoEntry:false}),'旧版宿主正在更新，停止迁移。');
    requireValid(!dirs.some((path,i)=>folder(path)!==identity[i]) && read(meta)===manifestText &&
      read(view)===ui && read(rpc)===client && read(file)===live,'迁移期间宿主已变化，停止写入。');
  };
  unchanged();
  const backup=join(backupRoot,'powertools-'+version+'-'+original.slice(0,12));
  const stock=join(backup,'native-host.mjs'),old=restoring?restoreSha256:digest;
  const receipt=join(backup,old+'.installed'),snapshot=join(backup,old+'.adapter');
  folder(backupRoot,!restoring);folder(backup,!restoring);
  let output;
  if (restoring) {
    output=read(snapshot);
    requireValid(hash(output)===old && read(stock)===live && read(receipt).trim()===original &&
      recoverStock(output,original)===live,'旧版接入快照校验失败。');
  } else {
    output=recoverStock(live,original);
    preserve(stock,output);
    preserve(snapshot,live);
    preserve(receipt,original+'\n');
  }
  atomic(file,output,unchanged);
  requireValid(read(file)===output,'写入后校验失败，保留恢复记录。');
  return {version,sha256:hash(output),original};
}
