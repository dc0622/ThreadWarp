#!/usr/bin/env node
// Exercise the manager from a disposable copy of the kit, never the actual
// installation. Supply a verified official binary for the registration suite.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {inspectKit,inspectPlugin} from './manage-windows.mjs';

const args=process.argv.slice(2),opts=new Map();
while(args.length) {
  const [key,path]=args.splice(0,2);
  assert(['--kit','--previous','--agy'].includes(key) && path && !opts.has(key),'Invalid manager test arguments');
  opts.set(key,resolve(path));
}
assert(opts.has('--kit'),'Pass --kit <extracted-directory> [--previous <old-plugin-directory>] [--agy <CLI>]');
const source=opts.get('--kit'),previous=opts.get('--previous');
const exe=opts.has('--agy')?fs.realpathSync(opts.get('--agy')):null;
const relative='scripts/windows/manage-windows.mjs';
const current=join(dirname(fileURLToPath(import.meta.url)),'manage-windows.mjs');
assert(fs.readFileSync(join(source,relative)).equals(fs.readFileSync(current)),'Manager must match the reviewed script');
assert(fs.readFileSync(join(source,'scripts/windows/paths.mjs')).equals(
  fs.readFileSync(join(dirname(current),'paths.mjs'))),'Kit paths helper must match source');
const pkg=inspectKit(source);
const old=previous?inspectPlugin(previous):null;
if(old)assert.equal(pkg.known[old.version],old.digest);
const root=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'tw-'));
const kit=join(root,'包 A'),home=join(root,'u');
const checks=[];
function pass(label) { checks.push(label); }
function copyKit(dest) {
  fs.mkdirSync(join(dest,'scripts','windows'),{recursive:true});
  for(const file of ['manifest.sha256.json','windows-upgrades.json','scripts/windows/paths.mjs',relative])
    fs.copyFileSync(join(source,file),join(dest,file),fs.constants.COPYFILE_EXCL);
  fs.cpSync(join(source,'plugin'),join(dest,'plugin'),{recursive:true,errorOnExist:true,force:false});
}
function modified(path,fn) {
  const bytes=fs.readFileSync(path);
  try {
    fs.appendFileSync(path,'\n');
    fn();
    assert(fs.readFileSync(path).equals(Buffer.concat([bytes,Buffer.from('\n')])));
  } finally {fs.writeFileSync(path,bytes);}
}
function checkKit() {
  copyKit(kit);
  assert.equal(inspectKit(kit).digest,pkg.digest);
  pass('manifest and exact plugin file set');
  modified(join(kit,'plugin/README.md'),()=>assert.throws(()=>inspectKit(kit),/清单/));
  pass('changed package refused');
  const extra=join(kit,'plugin/unlisted.txt');
  fs.writeFileSync(extra,'not in manifest');
  assert.throws(()=>inspectKit(kit),/清单/);
  fs.unlinkSync(extra);
  pass('extra plugin file refused');
  const upgrades=join(kit,'windows-upgrades.json'),original=fs.readFileSync(upgrades);
  fs.writeFileSync(upgrades,JSON.stringify({[pkg.version]:pkg.digest}));
  assert.throws(()=>inspectKit(kit),/升级记录/);
  fs.writeFileSync(upgrades,original);
  pass('invalid upgrade version refused');
  const link=join(kit,'plugin/linked');
  const target=join(root,'elsewhere');
  fs.mkdirSync(target);
  fs.symlinkSync(target,link,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>inspectKit(kit),/文件|链接/);
  fs.unlinkSync(link);
  pass('linked folder refused');
  assert.equal(inspectKit(kit).digest,pkg.digest);
}
async function checkRegistration() {
  const {manageWindows,cliFor}=await import(pathToFileURL(join(kit,relative)).href);
  assert.notEqual(resolve(homedir()),home);
  for(const part of ['Roaming','Local'])fs.mkdirSync(join(home,'AppData',part),{recursive:true});
  const cli=cliFor(home,exe);
  const run=(action,folder=kit)=>manageWindows(action,{root:folder,home,exe});
  const backup=join(kit,'.local-backups');
  assert.deepEqual(cli.list(),[]);
  assert.equal(run('status').version,null);
  assert(!fs.existsSync(backup));
  pass('empty profile, read-only status');
  if(process.platform==='win32') {
    const local=join(home,'AppData','Local'),bin=join(local,'agy','bin');
    fs.mkdirSync(bin,{recursive:true});
    fs.copyFileSync(exe,join(bin,'agy.exe'),fs.constants.COPYFILE_EXCL);
    const env={HOME:home,USERPROFILE:home,HOMEDRIVE:home.slice(0,2),HOMEPATH:home.slice(2),
      APPDATA:join(home,'AppData','Roaming'),LOCALAPPDATA:local,RECAP_DISABLE_OS_CLIPBOARD:'1',
      TEMP:home,TMP:home,TMPDIR:home,SystemRoot:process.env.SystemRoot,WINDIR:process.env.SystemRoot,
      PATH:join(process.env.SystemRoot,'System32')};
    const value=JSON.parse(execFileSync(process.execPath,[join(kit,relative),'status','--json'],
      {env,cwd:home,encoding:'utf8',windowsHide:true,timeout:60000}));
    assert.equal(value.ok,true);
    assert.equal(value.kitVersion,pkg.version);
    assert.equal(value.version,null);
    pass('official Windows CLI discovery and JSON entry');
  }
  const lock=join(home,'.threadwarp-install.lock');
  fs.mkdirSync(lock);
  const owner=join(lock,process.pid+'-bef0');
  fs.writeFileSync(owner,'locked');
  assert.throws(()=>run('install'),/安装锁/);
  assert(fs.existsSync(owner));
  fs.unlinkSync(owner);
  fs.rmdirSync(lock);
  pass('concurrent installer stopped');
  const first=run('install');
  assert(first.enabled && first.changed && first.matchesRelease && first.matchesInstallation &&
    first.canRestore && !first.pending && first.backupVersion===null && first.version===pkg.version);
  const listed=cli.list();
  assert.equal(listed.length,1);
  const live=listed[0].path;
  assert.equal(inspectPlugin(live).digest,pkg.digest);
  cli.validate(live);
  pass('real install, strict validation, installation receipt');
  const second=run('install');
  assert.deepEqual(second,{...first,changed:false});
  const other=join(root,'包 B');
  copyKit(other);
  const inactive=run('install',other);
  assert(!inactive.changed && !inactive.canRestore && !inactive.matchesInstallation);
  assert.throws(()=>run('restore',other),/没有恢复记录/);
  assert(run('status').matchesInstallation);
  pass('no-op reinstall, no adoption by another kit');
  modified(join(live,'README.md'),()=>{
    assert(!run('status').known);
    assert.throws(()=>run('install',other),/停止覆盖/);
    assert.throws(()=>run('restore'),/不能由此目录/);
  });
  pass('modified plugin preserved');
  const restored=run('restore');
  assert(restored.changed && !restored.pending && !restored.version && !restored.canRestore);
  assert.deepEqual(cli.list(),[]);
  pass('restore to absence');
  run('install');
  cli.uninstall();
  cli.install(pkg.plugin);
  assert(!run('status').matchesInstallation);
  assert.throws(()=>run('restore'),/不能由此目录/);
  assert.equal(inspectPlugin(live).digest,pkg.digest);
  cli.uninstall();
  pass('same bytes from another installation cannot be removed');
  if(previous) {
    cli.install(previous);
    const disabledEnv={HOME:home,USERPROFILE:home,TMP:home,TEMP:home,TMPDIR:home,RECAP_DISABLE_OS_CLIPBOARD:'1'};
    if(process.platform==='win32')Object.assign(disabledEnv,{
      APPDATA:join(home,'AppData','Roaming'),LOCALAPPDATA:join(home,'AppData','Local'),
      HOMEDRIVE:home.slice(0,2),HOMEPATH:home.slice(2),SystemRoot:process.env.SystemRoot,
      WINDIR:process.env.SystemRoot,PATH:join(process.env.SystemRoot,'System32')});
    // Test setup only. The shipping manager never toggles a user's setting.
    const configure=action=>execFileSync(exe,['plugin',action,'conversation-recap-sidecar'],
      {env:disabledEnv,cwd:home,stdio:'pipe',timeout:45000,windowsHide:true});
    configure('disable');
    assert(!run('status',other).enabled);
    assert.throws(()=>run('install',other),/已停用/);
    assert.equal(inspectPlugin(live).digest,old.digest);
    assert.equal(cli.list()[0].enabled,false);
    configure('enable');
    pass('disabled prior installation left untouched');
    const before=run('status',other);
    assert(before.enabled && before.known && before.version===old.version && !before.matchesRelease);
    const next=run('install',other);
    assert(next.matchesInstallation && next.enabled && next.backupVersion===old.version && next.canRestore);
    const saved=join(other,'.local-backups','v'+old.version);
    assert.equal(inspectPlugin(saved).digest,old.digest);
    assert.equal(inspectPlugin(live).digest,pkg.digest);
    pass('verified prior release backup and upgrade');
    modified(join(saved,'README.md'),()=>{
      assert(!run('status',other).canRestore);
      assert.throws(()=>run('restore',other),/备份内容/);
      assert.equal(inspectPlugin(live).digest,pkg.digest);
    });
    pass('corrupt backup refused before uninstall');
    const restored=run('restore',other);
    assert(restored.changed && restored.enabled && !restored.pending && restored.version===old.version);
    assert.equal(inspectPlugin(live).digest,old.digest);
    cli.validate(live);
    pass('byte-identical prior release and enabled state restored');
    run('install',other);
    const journal=join(other,'.local-backups','installation.json');
    const tx=JSON.parse(fs.readFileSync(journal));
    tx.phase='restoring';
    fs.writeFileSync(journal,JSON.stringify(tx));
    cli.uninstall();
    assert(run('status',other).pending);
    const recovered=run('restore',other);
    assert(recovered.enabled && !recovered.pending && recovered.version===old.version);
    assert.equal(inspectPlugin(live).digest,old.digest);
    pass('interrupted restore resumes from the verified backup');
    cli.uninstall();
  }
  assert.deepEqual(cli.list(),[]);
  pass('disposable profile registration empty');
}
try {
  checkKit();
  if(exe)await checkRegistration();
  console.log(JSON.stringify({platform:process.platform,version:pkg.version,files:pkg.count,verifiedChecks:checks.length,
    realCLI:Boolean(exe),prior:exe&&old?old.version:null,passed:checks,modelCalls:0}));
} finally {
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:250});
}
