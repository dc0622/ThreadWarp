#!/usr/bin/env node
// macOS only. Build the Mac kit first, then optionally pass a trusted previous
// Mac ZIP to exercise a full upgrade, interruption and rollback with real agy.
// Never execute installer scripts from an old archive. Exercise its registered,
// digest-pinned sidecar updater if present. All work runs in a disposable HOME.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {basename,dirname,join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import * as history from './manage.mjs';
import {cliFor,pluginName,root,sha,tree} from './release.mjs';
import {inspectUpdateKit,installUpdate,isInstallMessage,readInstallOutcome} from '../plugin/sidecars/recap_pane/lib/install-update.mjs';

assert.equal(process.platform,'darwin','需要 macOS 和官方 agy');
const self=fileURLToPath(import.meta.url);
const read=path=>fs.readFileSync(path);
const version=JSON.parse(read(join(root,'plugin/plugin.json'))).version;
const kitName=v=>'conversation-recap-mac-v'+v+'.zip';
const bytes=read(join(root,'dist',kitName(version)));
const inspected=inspectUpdateKit(bytes,version);
for(const [name,data] of inspected){
  const folder=name==='manifest.sha256.json'||name.endsWith('.zip')?'dist':'';
  assert(read(join(root,folder,name)).equals(data),'请用当前源码重新构建 Mac 包');
}
const sha256=sha(bytes);
const updates=home=>join(home,'Library/Application Support/ThreadWarp/Updates');
const kits=home=>fs.readdirSync(updates(home)).filter(name=>name.startsWith('ThreadWarp '));
const updater='sidecars/recap_pane/lib/install-update.mjs';
const trusted=v=>history['release_'+v.replaceAll('.','_')];
const args=process.argv.slice(2);
const callerPrefix='threadwarp-更新 测试-';

// The parent runs under standalone Node. Both child entry points are only
// for the isolated installation it created, never the ordinary user's HOME.
if(args[0]==='--disconnect' || args[0]==='--helper'){
  const home=homedir();
  assert.equal(home,process.cwd());
  assert.equal(fs.realpathSync(tmpdir()),home);
  assert(basename(home).startsWith(callerPrefix) && fs.existsSync(join(home,'original/plugin.json')));
  const count=kits(home).length,registered=join(home,'.gemini/config/plugins',pluginName);
  const original=tree(registered);
  assert.equal(original.version,args[1]);
  assert.equal(original.digest,trusted(args[1]));
  if(args[0]==='--helper'){
    // Run the candidate updater, not the unpatched copy in the old package.
    assert(process.versions.electron && process.env.ELECTRON_RUN_AS_NODE==='1');
    assert.deepEqual(await installUpdate({version,bytes,sha256,current:args[1],transactionId:args[2]}),{version});
    console.log(JSON.stringify({electron:process.versions.electron,node:process.versions.node}));
    process.exit(0);
  }
  // Reproduce the host closing the old sidecar after it sends the bytes.
  // Exercise self-replacement once the previous version supports it. For
  // earlier releases only the new updater exists, so run it from source.
  const start=Object.hasOwn(original.files,updater)?
    (await import(pathToFileURL(join(registered,updater)).href)).installUpdate:installUpdate;
  const call=start({version,bytes,sha256,current:args[1],transactionId:args[2]});
  const limit=Date.now()+30000;
  while(kits(home).length===count && Date.now()<limit)await delay(10);
  if(kits(home).length>count)process.kill(process.pid,'SIGKILL');
  await call;
  throw Error('未能复现旧插件退出');
}
assert(args.length<=1,'用法：node scripts/check-update-install.mjs [上一版 Mac ZIP]');
const previous=args[0] && resolve(args[0]);
const current=previous?/^conversation-recap-mac-v(\d+\.\d+\.\d+)\.zip$/.exec(basename(previous))?.[1]:'0.0.0';
assert(current,'请保留上一版 Mac ZIP 的原始文件名');
const old=previous?inspectUpdateKit(read(previous),current):inspected;
const exe=[join(homedir(),'.local/bin/agy'),'/opt/homebrew/bin/agy','/usr/local/bin/agy']
  .find(binary=>fs.existsSync(binary) && fs.statSync(binary).isFile());
assert(exe,'未找到官方 agy');
const home=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),callerPrefix));
const local=join(home,'.local/bin'),source=join(home,'original');
const live=join(home,'.gemini/config/plugins',pluginName);
const options={cwd:home,stdio:'pipe',encoding:'utf8',timeout:120000,
  env:{HOME:home,PATH:local+':/usr/bin:/bin',LANG:'en_US.UTF-8',TMPDIR:home+'/',RECAP_DISABLE_OS_CLIPBOARD:'1'}};
const checks=[];
const check=(label,condition=true)=>{assert(condition,label);checks.push(label);};
const payload={version,current,bytes,sha256};
async function refuse(label,changes,re){
  await assert.rejects(installUpdate({...payload,...changes}),error=>
    isInstallMessage(error.message) && re.test(error.message) &&
    !error.message.includes(home) && !error.message.includes(root));
  check(label);
}
async function broken(label,edit){
  const copy=Buffer.from(bytes);
  const central=copy.readUInt32LE(copy.length-6);
  const damage=edit(copy,central) || copy;
  assert(!damage.equals(bytes));
  // Recompute the outer digest to exercise independent structural checks.
  await refuse(label,{bytes:damage,sha256:sha(damage)},/更新包校验失败/);
}
try{
  process.env.HOME=home;
  process.env.TMPDIR=home+'/';
  assert.equal(homedir(),home);
  fs.mkdirSync(local,{recursive:true});
  fs.symlinkSync(fs.realpathSync(exe),join(local,'agy'));
  fs.symlinkSync(process.execPath,join(local,'node'));
  const cli=cliFor(home),directory=updates(home),lock=join(directory,'.install.lock');
  assert.deepEqual(cli.list(),[]);
  for(const [name,data] of old){
    if(!name.startsWith('plugin/'))continue;
    const path=join(source,name.slice('plugin/'.length));
    fs.mkdirSync(dirname(path),{recursive:true});
    fs.writeFileSync(path,data,{flag:'wx'});
  }
  const original=tree(source);
  if(previous){
    assert.equal(original.version,current);
    assert.equal(original.digest,trusted(current),'旧包指纹与已审核的升级记录不符');
  }
  const release=tree(join(root,'plugin'));
  assert.equal(release.version,version);
  const requestId=randomUUID();
  check('read outcome is side-effect free',!readInstallOutcome(requestId) && !fs.existsSync(directory));
  for(const transactionId of [null,0,{},requestId+'\n','../'+requestId,requestId.replace(/-4/,'-g'),
    requestId.slice(0,14)+'1'+requestId.slice(15),requestId.slice(0,19)+'0'+requestId.slice(20)]){
    assert.equal(readInstallOutcome(transactionId),null);
    await assert.rejects(installUpdate({...payload,transactionId}),/更新包校验失败/);
  }
  check('invalid transaction IDs refused');
  await refuse('same version',{current:version},/更新的正式版/);
  await refuse('downgrade',{current:'9007199254740991.0.0'},/更新的正式版/);
  await refuse('prerelease',{version:version+'-rc.1'},/更新的正式版/);
  await refuse('invalid version',{version:'0'+version},/更新的正式版/);
  await refuse('digest',{sha256:(sha256[0]==='0'?'1':'0')+sha256.slice(1)},/更新包校验失败/);
  const oversized=Buffer.alloc(8*1024*1024+1);
  await refuse('size cap',{bytes:oversized,sha256:sha(oversized)},/更新包校验失败/);
  assert(!fs.existsSync(directory));
  const another=version.split('.').map((n,i)=>i===2?Number(n)+1:n).join('.');
  await refuse('wrong package version',{version:another},/更新包校验失败/);
  await broken('truncated',b=>b.subarray(0,-1));
  await broken('member data',b=>{b[30+b.readUInt16LE(26)+1]^=0x40;});
  await broken('link',(b,c)=>{b.writeUInt16LE(0o120755,c+40);});
  await broken('oversized entry',(b,c)=>{
    b.writeUInt32LE(9*1024*1024,22);
    b.writeUInt32LE(9*1024*1024,c+24);
  });
  await broken('mismatched records',b=>{b[30]^=1;});
  await broken('path traversal',(b,c)=>{
    const prefix=Buffer.byteLength('ThreadWarp '+version+'/');
    for(const start of [30,c+46])b.write('../',start+prefix);
  });
  await refuse('unregistered',{},/官方 agy/);
  assert(!kits(home).length && !fs.existsSync(live));
  check('legacy calls create no outcome',fs.readdirSync(directory).length===1 && fs.existsSync(lock));
  const alias=join(home,'outside');
  fs.mkdirSync(alias);
  fs.unlinkSync(lock);
  fs.rmdirSync(directory);
  fs.symlinkSync(alias,directory);
  await refuse('linked directory',{},/更新目录/);
  assert.deepEqual(fs.readdirSync(alias),[]);
  fs.unlinkSync(directory);
  fs.mkdirSync(directory);
  fs.symlinkSync(join(alias,'lock'),lock);
  await refuse('linked lock',{},/更新目录/);
  assert.deepEqual(fs.readdirSync(alias),[]);
  fs.unlinkSync(lock);
  fs.writeFileSync(lock,'',{flag:'wx',mode:0o600});
  const holder=spawn('/usr/bin/lockf',['-k','-s','-t','0',lock,'/bin/cat'],options);
  const closed=once(holder,'close');
  try{
    holder.stdin.write('ready\n');
    assert.equal(String((await once(holder.stdout,'data'))[0]),'ready\n');
    await refuse('another window',{},/另一个窗口/);
  }finally{holder.stdin.end();assert.equal((await closed)[0],0);}
  await refuse('worker refusal with receipt',{transactionId:requestId},/官方 agy/);
  const failure=readInstallOutcome(requestId);
  assert.equal(failure.ok,false);
  assert.equal(failure.version,version);
  assert.equal(failure.current,current);
  assert(isInstallMessage(failure.error));
  const record=join(directory,'.outcome-'+requestId+'.json'),saved=read(record);
  const stat=fs.lstatSync(record);
  assert.equal(stat.mode&0o777,0o600);
  assert.equal(stat.nlink,1);
  assert.equal(stat.uid,process.getuid());
  assert.deepEqual(JSON.parse(saved),{transactionId:requestId,...failure});
  await refuse('no receipt replacement',{transactionId:requestId},/更新包校验失败/);
  assert(read(record).equals(saved));
  const linked=join(alias,'copy');
  fs.linkSync(record,linked);
  assert.equal(readInstallOutcome(requestId),null);
  fs.unlinkSync(linked);
  fs.renameSync(record,linked);
  fs.symlinkSync(linked,record);
  assert.equal(readInstallOutcome(requestId),null);
  fs.unlinkSync(record);
  fs.renameSync(linked,record);
  fs.chmodSync(record,0o644);
  assert.equal(readInstallOutcome(requestId),null);
  fs.chmodSync(record,0o600);
  for(const invalid of [Buffer.alloc(1025),'{',
    JSON.stringify({...failure,transactionId:randomUUID()}),
    JSON.stringify({...failure,transactionId:requestId,error:'unexpected output'}),
    JSON.stringify({...failure,transactionId:requestId,extra:1})]){
    fs.writeFileSync(record,invalid);
    assert.equal(readInstallOutcome(requestId),null);
  }
  fs.writeFileSync(record,saved);
  assert.deepEqual(readInstallOutcome(requestId),failure);
  check('private fixed receipt rejects links, wrong modes, IDs, fields and errors');
  cli.validate(source);
  cli.run('install',source);
  const verify=({version,digest},enabled=true)=>{
    const entries=cli.list();
    assert.equal(entries.length,1);
    const [entry]=entries;
    assert.equal(entry.name,pluginName);
    assert.equal(entry.path,live);
    assert.equal(entry.source,'antigravity');
    assert.equal(entry.version,version);
    assert.equal(entry.enabled,enabled);
    assert.equal(tree(live).digest,digest);
    cli.validate(live);
  };
  verify(original);
  const ino=fs.statSync(live).ino;
  await refuse('stale sidecar',{current:previous?'0.0.0':current},/官方 agy/);
  verify(original);
  assert.equal(fs.statSync(live).ino,ino);
  if(previous){
    cli.run('disable',pluginName);
    await refuse('disabled',{},/官方 agy/);
    verify(original,false);
    cli.run('enable',pluginName);
    const file=join(live,'README.md'),clean=read(file);
    fs.appendFileSync(file,'\n本地修改\n');
    const edited=tree(live);
    await refuse('local changes',{},/本地改动/);
    verify(edited);
    fs.writeFileSync(file,clean);
    verify(original);
    assert.equal(fs.statSync(live).ino,ino);
    assert.deepEqual(kits(home),[]);
    const normal=await installUpdate(payload);
    assert.deepEqual(normal,{version});
    verify(release);
    check('installed and validated');
    const [first]=kits(home);
    assert(first && kits(home).length===1);
    // A second requester can hold a stale approval even after registration
    // changed. The installer must recheck the old identity inside its lock.
    const {manage}=await import(pathToFileURL(join(directory,first,'scripts/manage.mjs')).href);
    const identity=fs.statSync(live).ino;
    assert.throws(()=>manage('install','',{version:original.version,digest:original.digest}),/当前安装已变化/);
    verify(release);
    check('stale approval inside installer lock',fs.statSync(live).ino===identity);
    const restore=folder=>{
      const dir=join(directory,folder);
      const backups=join(dir,'.local-backups');
      assert(!fs.existsSync(join(backups,'pending.json')));
      assert.equal(tree(join(backups,'versions',original.digest)).digest,original.digest);
      const info=JSON.parse(execFileSync(process.execPath,[join(dir,'scripts/manage.mjs'),'status'],options));
      assert(info.matchesInstallation && info.matchesRelease && info.enabled && !info.pending);
      assert.equal(info.baselineDigest,original.digest);
      const output=execFileSync(join(dir,'恢复安装前.command'),[],options);
      assert.match(output,/已恢复/);
      verify(original);
      assert(!fs.existsSync(join(backups,'pending.json')));
    };
    restore(first);
    check('Finder rollback');
    const transactionId=randomUUID();
    const result=spawn(process.execPath,[self,'--disconnect',current,transactionId],{...options,stdio:['ignore','ignore','inherit']});
    const [,signal]=await once(result,'exit');
    assert.equal(signal,'SIGKILL');
    // The lockf worker is detached from the now-dead sidecar. Wait for the
    // real transaction to settle without sleeping for an estimated duration.
    execFileSync('/usr/bin/lockf',['-k','-s','-t','90',lock,'/usr/bin/true'],options);
    verify(release);
    check('survived caller exit');
    assert.deepEqual(readInstallOutcome(transactionId),{ok:true,version,current});
    assert.deepEqual(readInstallOutcome(requestId),failure);
    check('worker committed an independent success receipt after caller exit');
    if(Object.hasOwn(original.files,updater))check('worker launched from replaced plugin');
    const second=kits(home).filter(name=>name!==first);
    assert.equal(second.length,1);
    restore(second[0]);
    check('rollback after caller exit');
    assert.equal(kits(home).length,2);
    const helper=process.env.ANTIGRAVITY_HELPER_BIN ??
      '/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper';
    if(process.env.ANTIGRAVITY_HELPER_BIN!==undefined || fs.existsSync(helper)){
      assert(helper.startsWith('/') && basename(helper)==='Antigravity Helper','请提供 Antigravity Helper 的绝对路径');
      execFileSync('/usr/bin/codesign',['--verify','--strict',helper],options);
      const id=randomUUID(),prior=kits(home);
      const runtime=JSON.parse(execFileSync(helper,[self,'--helper',current,id],{
        ...options,env:{...options.env,ELECTRON_RUN_AS_NODE:'1'},
      }));
      assert(runtime.electron && runtime.node);
      assert.deepEqual(readInstallOutcome(id),{ok:true,version,current});
      verify(release);
      check('candidate updater via Antigravity Helper (Electron '+runtime.electron+', Node '+runtime.node+') with receipt');
      const fresh=kits(home).filter(name=>!prior.includes(name));
      assert.equal(fresh.length,1);
      restore(fresh[0]);
      check('rollback after Antigravity Helper upgrade');
    }
  }
  verify(original);
  cli.run('uninstall',pluginName);
  assert.deepEqual(cli.list(),[]);
  check('disposable HOME clean');
  console.log(JSON.stringify({version,sha256,previous:previous?current:null,
    testedUpgrade:Boolean(previous),checks:checks.length,passed:checks}));
}finally{
  fs.rmSync(home,{recursive:true,force:true});
}
