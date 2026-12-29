#!/usr/bin/env node
// macOS install, rollback and removal. agy owns all plugin registration.
import fs from 'node:fs';
import {join,resolve,sep} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {desktopStatus} from '../plugin/bridge/host.mjs';
import {linkDesktop} from './desktop-link.mjs';
import {root,pluginName,displayName,ptName,tree,owned,readJson,cliFor,requireValid,release,sha} from './release.mjs';

// First independent candidate, before per-installation receipts were introduced.
export const candidate030='10ca5dc70cffce7a37b8caebba2d5cd89482a3fe8f0443ffad2ccf745ef089b5';
export const release031='0ebe9c8fde98c1338b5eccbf0505c6cf245e2797f178ca2608569cc8601337b3';
export const release032='0ffd2a7443e5ea64c5366c30ac69b2ac360ea4130649255df964ce57279038b7';
export const release033='838122b99be70b915ddd4815e0663add3bf979d214b81ee846f07dd7f74083a0';
export const release_0_3_4='a54de1ec6f015e317baf40df51827c7af1f62ee902e7b36a95243252f8fd4921';
export const release_0_3_5='372ce3d6c8e0be85a9d7f890bfb18703b085b8792981df65ae3dc3bb6f909899';
export const release_0_3_6='bf6e5ffcc2215d243f751d173825cf26500d95013413fce74ed1d193231c7090';
export const release_0_3_7='0f6b63b031ba719411e5a2d2b5a469369d443838059ccfaa06112718a5010455';
export const release_0_3_8='1f8da082750de3ec36e6c5d4c4b43334d31c7d1aed36538d1e546699a01fa81d';
export const release_0_3_9='5047c6c5de80d4265216fd48600781c41effdfb0b3ddccda3ea4b66038e1bcda';
export const release_0_3_10='df84045e5b9ac4719ae3e60692b564d6721ba2424e8b90a344084fff092af65d';
export const release_0_4_0='29d4c4d65520321252b0751554f99286ce01ba0a97bb27ce1aa4d30f4e58a417';
export const release_0_5_0='2688bc541026bc51004c54ec546c432400763855e7317392947e193b5569bdd9';
export const release_0_6_0='22e1aa110b23c35febdd055da2d0c5f3f2286d04f67b3d100409fa8aa9feae42';
export const release_0_6_1='f5a5a283db08773b8e1df8a0936d3d3a887f48852aa82e874d410fd7ea8e2813';
export const release_0_6_2='dde556a1c5585c10b93ab60b580d71daa94bdd3699b8c180d2346824ca5278e6';
export const release_0_7_0='2fbab7748ec3518c1658170908dec04ac936e7d51d22d754c9c8080652525b65';
export const release_0_7_1='a6788e3019552fbf31258e6c7bbb58a66842b4165141e7ad8b762c1e0a154019';
export const release_0_8_0='a7bd6748759e4174f286a958df84dcaa97dc019a56b06365faa90255a2aa0c26';
export const release_0_9_0='3fc96164ddf42aa70d317b954c0914624e26695750dbf8dd76fd1b20a9525125';
export const release_0_10_0='4b1989e8c91b931f5e94bc64f5b46a72c2100440719a9f699696d4034e338216';
export const release_0_11_0='ff2f49015098a2d0fad889a63d358a30decef1bc484f36a073c969e3e1383acf';
export const previousRelease='83c829127f00367dde5c9b40be94bbdf8fe00766fe764c2a33ec45313ae9dd82';
export const intermediate='91874de68d7fff88c6de6f5672e6807421e94d38e82a6649a1e51940c794177a';
export const development024='84cc99fe1a1cdf0d75c0774c98d4527ac86df627ccea7f94da7f52ee07f2f975';
export const development023='93b9949355aacdbc9763d87bccde8b45fadc52217f51afd97a4dc4f94655bc81';
const development022='42628ed27850e34dd66947b122734e2d61b3ca439a6cdb5dc3bc4f9bfe04f768';
const development021='ba718e380167574ce1454eddfd4350d03f6d5f4c8884d680dcbd850ca8be0012';
function folder(path){
  if(!fs.existsSync(path))fs.mkdirSync(path,{mode:0o700});
  owned(path,true);
}
// A second installer may have installed identical bytes. File identities survive
// enable/disable but change on reinstall or when a backup directory is copied.
function identity(path){
  const {dev,ino,birthtimeNs}=fs.lstatSync(path,{bigint:true});
  return [dev,ino,birthtimeNs].join(':');
}
function save(path,data) {
  const interim=path+'.'+randomUUID();
  try {
    fs.writeFileSync(interim,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});
    fs.renameSync(interim,path);
  }finally{fs.rmSync(interim,{force:true});}
}
function stableTxHash(tx) {
  const {rollbackInstance: _ignored, ...stable} = tx;
  return sha(JSON.stringify(stable));
}
function exclusive(path,fn) {
  let lockId=null;
  const stage=path+'.'+randomUUID();
  for(let attempt=0;attempt<4;attempt++){
    try{
      fs.writeFileSync(stage,JSON.stringify({pid:process.pid,at:Date.now()}),{flag:'wx',mode:0o600,flush:true});
      try{fs.linkSync(stage,path);}
      finally{fs.rmSync(stage,{force:true});}
      const st=fs.lstatSync(path);
      lockId=`${st.dev}:${st.ino}`;
      break;
    }catch(e){
      if(e.code!=='EEXIST')throw e;
      let old;
      try{old=readJson(path);}
      catch{
        if(attempt<3)continue;
        throw Error('无效的安装锁。');
      }
      requireValid(Number.isSafeInteger(old.pid)&&old.pid>0,'无效的安装锁。');
      let alive=true;
      try{process.kill(old.pid,0);}catch(k){if(k.code==='ESRCH')alive=false;else throw k;}
      if(alive)throw Error('另一个安装操作正在进行。');
      // Atomically claim the stale lock via rename before deleting so concurrent callers cannot delete a live lock.
      const stale=path+'.stale-'+randomUUID();
      try{fs.renameSync(path,stale);fs.unlinkSync(stale);}catch{}
    }
  }
  requireValid(lockId!==null,'无法获取安装锁，请稍后重试。');
  try{return fn();}
  finally{
    try{
      const cur=fs.lstatSync(path,{throwIfNoEntry:false});
      if(cur && cur.isFile() && `${cur.dev}:${cur.ino}`===lockId)fs.unlinkSync(path);
    }catch{}
  }
}
export function manage(action='status',target='',expected=null) {
  requireValid(['status','install','restore','remove','recover'].includes(action),'可用操作为 status、install、restore、remove、recover。');
  const home=target?fs.realpathSync(resolve(target)):homedir();
  // Only a separate directory underneath this checkout can override HOME.
  if(target){
    requireValid(home.startsWith(fs.realpathSync(join(root,'.work'))+sep) && home!==fs.realpathSync(homedir()),'测试目录必须在工作区 .work 内。');
    owned(home,true);
  }
  const base=target?home:root;
  const backupRoot=join(base,'.local-backups'), versions=join(backupRoot,'versions');
  const plugins=join(home,'.gemini/config/plugins'),installed=join(plugins,pluginName);
  // Keep the first independent migration separate from pre-0.3 restore history.
  const baseline=join(backupRoot,'pre-independent.json'),pending=join(backupRoot,'pending.json');
  const receipt=join(backupRoot,'installation.json');
  const cli=cliFor(home), pkg=release(cli);
  const legacy=new Set([development021,development022,development023,development024]);
  const independent=new Set([candidate030,release031,release032,release033,release_0_3_4,release_0_3_5,release_0_3_6,release_0_3_7,release_0_3_8,release_0_3_9,release_0_3_10,release_0_4_0,release_0_5_0,release_0_6_0,release_0_6_1,release_0_6_2,release_0_7_0,release_0_7_1,release_0_8_0,release_0_9_0,release_0_10_0,release_0_11_0]);
  const known=new Set([pkg.digest,...independent,previousRelease,intermediate,...legacy]);
  const snapshot=digest=>join(versions,digest);
  const installedIdentity=()=>identity(installed)+'/'+identity(join(installed,'plugin.json'));
  const baselineHash=()=>sha(JSON.stringify(readJson(baseline)));
  function getState() {
    const list=cli.list();
    const found=list.filter(i=>i.name===pluginName);
    const entry=found[0],dir=fs.existsSync(installed);
    requireValid(found.length<=1 && (!entry||resolve(entry.path)===installed),'检测到另一个来源的同名插件，已停止。');
    requireValid(!!entry===dir,'官方插件清单与安装目录不一致，已保留现状。');
    const current=dir?tree(installed):null;
    requireValid(!current||current.version===entry.version,'版本信息不一致。');
    return {digest:current?.digest||null,version:current?.version||null,enabled:!!entry?.enabled,
      instance:current?installedIdentity():null};
  }
  function receiptFor(state){
    return {folder:identity(backupRoot),release:state.digest,instance:state.instance,baseline:baselineHash()};
  }
  function matchesReceipt(state){
    if(!state.digest || !fs.existsSync(receipt) || !fs.existsSync(baseline))return false;
    const record=readJson(receipt);
    return Object.entries(receiptFor(state)).every(([key,value])=>record[key]===value);
  }
  function oldAdapter(options={}) {
    const old=cli.list().filter(i=>i.name===ptName);
    if(old.length!==1 || resolve(old[0].path)!==join(plugins,ptName) ||
      (options.expectedVersion && old[0].version!==options.expectedVersion))return null;
    return linkDesktop({plugins,backupRoot,expectedVersion:old[0].version,...options});
  }
  function preserve(state){
    if(!state.digest)return;
    const saved=snapshot(state.digest);
    if(!fs.existsSync(saved)){
      const staging=join(versions,'.save-'+randomUUID());
      try{
        fs.cpSync(installed,staging,{recursive:true,force:false,errorOnExist:true});
        requireValid(tree(staging).digest===state.digest,'备份期间原目录发生变化。');
        fs.renameSync(staging,saved);
      } finally {fs.rmSync(staging,{recursive:true,force:true});}
    }
    requireValid(tree(saved).digest===state.digest,'备份校验失败。');
    cli.validate(saved);
  }
  function source(goal) {
    requireValid(typeof goal.enabled==='boolean' && (goal.digest===null?!goal.enabled:known.has(goal.digest)) &&
      (!goal.adapter || (legacy.has(goal.digest) && typeof goal.adapter.version==='string' &&
        /^[0-9a-f]{64}$/.test(goal.adapter.original) && /^[0-9a-f]{64}$/.test(goal.adapter.sha256))),
      '无法确认回退版本。');
    if(!goal.digest)return null;
    const dir=goal.digest===pkg.digest?pkg.directory:snapshot(goal.digest);
    requireValid(tree(dir).digest===goal.digest,'安装来源在操作前发生变化。');
    cli.validate(dir);
    return dir;
  }
  // Only the recorded, verified 0.2.4 -> first 0.3.0 migration can carry an
  // existing baseline forward without a receipt. A clean install has no such history.
  function originalMigration(state,prior){
    if(state.digest!==candidate030 || prior.digest!==development024 || fs.existsSync(receipt))return false;
    const first=join(backupRoot,'pre-recap.json'),capture=join(backupRoot,'v024','before.json');
    if(!fs.existsSync(first) || !fs.existsSync(capture))return false;
    owned(join(backupRoot,'v024'),true);
    const initial=readJson(first),upgrade=readJson(capture);
    if(initial.digest!==previousRelease || !initial.enabled || initial.linked!==false ||
      upgrade.digest!==prior.digest || upgrade.enabled!==prior.enabled || upgrade.pending!==false ||
      upgrade.desktop?.linked!==!!prior.adapter || upgrade.baselineDigest!==initial.digest)return false;
    source(initial);
    source(prior);
    return true;
  }
  function apply(goal,allowed,removeAdapter,transaction,expectedInstance,rollingBack=false) {
    const dir=source(goal),live=getState();
    requireValid(!live.digest || allowed.includes(live.digest),'安装期间目录被改写，已停止覆盖。');
    requireValid(live.instance===expectedInstance,'安装期间插件已被替换。');
    // Remove only a pinned, previously identified hook. Never enable/disable,
    // downgrade, or reinstall another plugin, even during rollback.
    if(removeAdapter && !goal.adapter) {
      oldAdapter({action:'restore',expectedVersion:removeAdapter.version,expectedSha256:removeAdapter.sha256});
    }
    const change=live.digest!==goal.digest;
    if(change && live.digest){
      requireValid(tree(installed).digest===live.digest && installedIdentity()===live.instance,'插件正在被更新。');
      cli.run('uninstall',pluginName);
    }
    if(change && dir){
      requireValid(!fs.existsSync(installed),'插件目录仍在使用。');
      cli.run('install',dir);
      // A failed rollback may need to retry after restoring the files but
      // before restoring the previous enable state or legacy integration.
      transaction[rollingBack?'rollbackInstance':'installedInstance']=installedIdentity();
      save(pending,transaction);
      if(rollingBack && transaction.hadReceipt && goal.digest){
        save(receipt,receiptFor({digest:goal.digest,instance:transaction.rollbackInstance}));
      }
    }
    const instance=change && dir ? transaction[rollingBack?'rollbackInstance':'installedInstance'] : live.instance;
    if(goal.digest){
      const installedState=getState();
      requireValid(installedState.digest===goal.digest && installedState.instance===instance,'安装后的插件内容或目录不一致。');
      if(installedState.enabled!==goal.enabled)cli.run(goal.enabled?'enable':'disable',pluginName);
    }
    if(goal.adapter){
      const {version,original,sha256}=goal.adapter;
      const result=oldAdapter({action:'install',expectedVersion:version,expectedSha256:original,restoreSha256:sha256});
      requireValid(!result || result.sha256===sha256,'旧版接入恢复失败。');
    }
    const checked=getState();
    requireValid(checked.digest===goal.digest && checked.enabled===goal.enabled &&
      (!goal.digest || checked.instance===instance),'安装复核失败。');
    return checked;
  }
  const describe=s=>({version:s.version,enabled:s.enabled,known:!s.digest||known.has(s.digest),digest:s.digest,
    matchesRelease:s.digest===pkg.digest,desktop:{ready:!target && s.enabled && s.digest===pkg.digest && desktopStatus().ready===true},
    hasBaseline:fs.existsSync(baseline),baselineDigest:fs.existsSync(baseline)?readJson(baseline).digest:null,
    pending:fs.existsSync(pending),matchesInstallation:matchesReceipt(s)});
  if(action==='status')return describe(getState());
  folder(backupRoot);folder(versions);
  for(const p of [join(home,'.gemini'),join(home,'.gemini/config'),plugins])if(fs.existsSync(p))owned(p,true);
  return exclusive(join(backupRoot,'install.lock'),()=>{
    let recovered=false;
    function rollback(){
      const tx=readJson(pending);
      requireValid(tx.release===pkg.digest && (tx.to===null || known.has(tx.to)) &&
        (!tx.toAdapter || legacy.has(tx.to)),'请用创建安装记录的版本恢复。');
      const live=getState();
      // Matching bytes do not prove this is the installation that was
      // interrupted. Never adopt another installer's replacement on recovery.
      const folderId=identity(backupRoot);
      const original=live.digest===tx.before.digest &&
        (live.instance===tx.beforeInstance || live.instance===tx.rollbackInstance);
      const replacement=live.digest===tx.to && live.instance===tx.installedInstance;
      // The receipt rename may have succeeded just before an interrupted upgrade,
      // or a second rollback may resume after files were restored (rollbackInstance set).
      const upgradeReceipt=fs.existsSync(receipt)?readJson(receipt):null;
      const matchesUpgradedReceipt=tx.hadReceipt && tx.to===pkg.digest && independent.has(tx.before.digest) &&
        upgradeReceipt && upgradeReceipt.upgradeHash===stableTxHash(tx) &&
        matchesReceipt({digest:tx.to,instance:tx.installedInstance});
      const updatedReceipt=(replacement || (original && live.instance===tx.rollbackInstance)) && matchesUpgradedReceipt;
      // First installs commit the receipt before retiring the journal. Only
      // discard a new receipt whose instance and baseline match this transaction.
      function verifyCreatedReceipt(){
        requireValid(!tx.hadReceipt && tx.folder===folderId && tx.to===pkg.digest &&
          typeof tx.installedInstance==='string' && !!tx.installedInstance && fs.existsSync(baseline) &&
          JSON.stringify(readJson(baseline))===JSON.stringify(tx.before) &&
          matchesReceipt({digest:tx.to,instance:tx.installedInstance}),
          '中断记录与新安装收据不一致，已停止覆盖。');
      }
      if(tx.creatingBaseline && fs.existsSync(receipt))verifyCreatedReceipt();
      requireValid((tx.folder===folderId || (!tx.folder && !live.digest && !tx.hadReceipt)) &&
        (!live.digest || original || replacement) &&
        (!tx.hadReceipt || (tx.baselineHash===baselineHash() &&
          (matchesReceipt({digest:tx.before.digest,instance:tx.beforeInstance}) || updatedReceipt))),
        '中断记录与当前安装不一致，已停止覆盖。');
      tx.folder=folderId;
      const restored=apply(tx.before,[tx.to,tx.before.digest],tx.toAdapter,tx,live.instance,true);
      if(tx.hadReceipt && restored.digest)save(receipt,receiptFor(restored));
      if(tx.creatingBaseline && fs.existsSync(baseline)){
        requireValid(JSON.stringify(readJson(baseline))===JSON.stringify(tx.before),'恢复记录已变化，请保留现有文件。');
        if(fs.existsSync(receipt)){
          verifyCreatedReceipt();
          fs.unlinkSync(receipt);
        }
        fs.unlinkSync(baseline);
      }
      fs.unlinkSync(pending);
      recovered=true;
      return tx.to===pkg.digest && tx.before.digest!==pkg.digest;
    }
    const recoveredInstall=fs.existsSync(pending) && rollback();
    const state=getState();
    if(expected)requireValid(action==='install' && state.enabled && state.version===expected.version &&
      state.digest===expected.digest,'当前安装已变化，请重新检查更新。');
    if(action==='recover')return {...describe(state),recovered};
    // Restore already did its job when an interrupted installation was
    // rolled back. Do not read a discarded first-install baseline or apply
    // an older directory's restore target a second time.
    if(action==='restore' && recoveredInstall)return {...describe(state),changed:false,recovered};
    requireValid(!state.digest||known.has(state.digest),'已有插件含未知改动，已停止覆盖。');
    let goal;
    if(action==='install'){
      goal={digest:pkg.digest,enabled:!state.digest || state.enabled};
    }else if(action==='restore'){
      requireValid(fs.existsSync(baseline),'此目录没有恢复记录。请使用最近一次实际更改安装时的文件夹，保留其中的隐藏备份。');
      goal=readJson(baseline);
    }else goal={digest:null,enabled:false};
    source(goal);
    if(state.digest===goal.digest && state.enabled===goal.enabled)
      return {...describe(state),changed:false,recovered};
    const hadReceipt=matchesReceipt(state);
    if(action==='restore' || action==='remove'){
      requireValid(hadReceipt && state.digest===pkg.digest,
        '恢复记录与当前安装不一致，已停止覆盖。请从最近实际更改安装的目录恢复。');
    }
    const before={digest:state.digest,enabled:state.enabled};
    if(legacy.has(state.digest)){
      const adapter=oldAdapter();
      if(adapter)before.adapter=adapter;
    }
    if(action==='install' && fs.existsSync(receipt))
      requireValid(fs.existsSync(baseline),'安装记录缺少原恢复目标，已停止覆盖。');
    if(action==='install' && fs.existsSync(baseline)){
      const prior=readJson(baseline);
      source(prior);
      const sameStart=prior.digest===before.digest && prior.enabled===before.enabled &&
        JSON.stringify(prior.adapter)===JSON.stringify(before.adapter);
      requireValid(sameStart || (independent.has(state.digest) && hadReceipt) || originalMigration(state,prior),
        '此目录保留着另一份安装的恢复记录。请将安装包解压到新目录再安装。');
    }
    preserve(state);
    const creatingBaseline=action==='install' && !fs.existsSync(baseline);
    const transaction={release:pkg.digest,before,to:goal.digest,toAdapter:goal.adapter,creatingBaseline,
      folder:identity(backupRoot),beforeInstance:state.instance,hadReceipt,
      baselineHash:hadReceipt?baselineHash():undefined};
    save(pending,transaction);
    let after;
    try{
      if(creatingBaseline)save(baseline,before);
      after=apply(goal,[before.digest],before.adapter,transaction,state.instance);
      if(action==='install'){
        const record=receiptFor(after);
        if(hadReceipt)record.upgradeHash=stableTxHash(transaction);
        save(receipt,record);
      }
      fs.unlinkSync(pending);
    }catch(e){
      try{rollback();}
      catch(r){throw Error('未能安全恢复。已保留原始备份和恢复记录。'+r.message,{cause:e});}
      throw Error('已恢复操作前的版本和启用状态。'+e.message,{cause:e});
    }
    return {...describe(after),changed:true,recovered};
  });
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [action='status',...args]=process.argv.slice(2);
    const target=args.find(v=>v.startsWith('--target='));
    requireValid(args.every(v=>v==='--human'||v===target) && (!target||target.length>9),'不支持的参数。');
    const info=manage(action,target?.slice(9));
    if(args.includes('--human')){
      if(action==='restore')console.log(info.changed?'已恢复此目录记录的安装前状态。':
        info.recovered?'已恢复中断前的版本和启用状态，无需再次还原。':'版本和启用状态已与记录相同，未执行还原。');
      if(action==='recover')console.log(info.recovered?'已恢复中断前的版本和启用状态。':'没有需要恢复的中断记录。');
      if(action==='install' && !info.changed)console.log('已安装相同内容，未重新安装或接管其他目录的恢复记录。');
      const installer='“安装 '+displayName+'.command”';
      if(info.version)console.log(displayName+' '+info.version+(info.enabled?' 已启用。':' 已停用。'));
      else if(action==='status' && !info.hasBaseline && !info.pending)
        console.log('尚未安装 '+displayName+'。双击'+installer+'开始安装。');
      else console.log(info.pending?'尚未检测到已安装的 '+displayName+'。':displayName+' 已移除。');
      if(info.enabled && info.matchesRelease && !info.pending) {
        console.log('点会话顶部的 '+displayName+'。找不到时可从「概览 → 插件」打开。');
        if(info.desktop.ready)console.log('已检测到本机增强模式端口。连接后也可以点输入框旁的 W。');
        else console.log('若要使用输入框入口、跳转和跟随模型，请先另存未发送的草稿，等回复结束并保存工作，再用 ⌘Q 完全退出 Antigravity。然后双击“启动增强模式.command”。');
      }
      if(!info.enabled && info.matchesRelease && !info.pending)
        console.log('如需使用，请在「概览 → 插件」启用 '+displayName+'。');
      if(action==='status' && info.known && info.version && !info.matchesRelease && !info.pending && !info.hasBaseline){
        const offered=readJson(join(root,'plugin/plugin.json')).version;
        console.log('此安装包为 '+offered+'。如需升级，双击'+installer+'。原来的启用或停用状态会保留。');
      }
      if(info.pending)console.log('上次操作中断。请在原安装文件夹双击“恢复安装前.command”还原，或双击'+installer+'重新安装。');
      else if(!info.known)console.log('当前插件含未知改动，无法安全覆盖或还原。');
      else if(info.matchesInstallation && info.matchesRelease)console.log('此目录的安装记录与当前插件匹配，请保留完整文件夹及隐藏备份。');
      else if(info.version && !info.hasBaseline)console.log('此目录没有恢复记录。如需还原，请使用上次实际更改安装的文件夹。');
      else if(info.matchesRelease && !info.matchesInstallation)console.log('此目录的恢复记录不属于当前安装，请使用上次实际更改安装的目录。');
      else if(info.version && action==='status')console.log('当前插件与此安装包不同，请从最近实际更改安装的目录检查恢复记录。');
    }else console.log(JSON.stringify(info,null,2));
  }catch(e){console.error(e.message);process.exitCode=1;}
}
