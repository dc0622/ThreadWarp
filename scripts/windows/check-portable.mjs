#!/usr/bin/env node
// Verify the unpacked portable reader against this checkout before executing
// anything from it. Only Windows executes the pinned, bundled node.exe.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {dirname,isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveTestShell} from '../test-shell.cjs';
import {hostedEdgeEnvironment,signedEdgeEnvironment} from './check-edge.mjs';
import {prepareReaderProof,testReader} from './check-launchers.mjs';

const script=fileURLToPath(import.meta.url),root=resolve(dirname(script),'../..');
const source=rel=>fs.readFileSync(join(root,rel));
const runtime=JSON.parse(source('scripts/windows/node-runtime.json'));
const {version}=JSON.parse(source('plugin/plugin.json'));
const win=process.platform==='win32',actions=['Preview','Read'];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const executable=kit=>join(kit,'runtime','node.exe');

function verify(kit) {
  assert(fs.lstatSync(kit).isDirectory());
  const files={},pane='sidecars/recap_pane/';
  for(const name of JSON.parse(source('scripts/plugin-files.json'))) {
    if(name===pane+'sidecar.json')continue;
    if(name.startsWith('assets/') || name.startsWith('bridge/') || name.startsWith(pane))
      files['plugin/'+name]=digest(source('plugin/'+name));
  }
  for(const rel of ['LICENSE.md','scripts/preview.mjs','scripts/windows/portable.mjs',
    'scripts/windows/paths.mjs','scripts/windows/reader.mjs'])files[rel]=digest(source(rel));
  const crlf=ext=>source('scripts/windows/portable.'+ext).toString().replace(/\r?\n/g,'\r\n');
  files['README.txt']=digest(crlf('txt'));
  for(const title of actions)files[title+'.cmd']=digest(crlf('cmd').replace('TW_ACTION',title.toLowerCase()));
  assert.deepEqual(Object.keys(runtime.files).sort(),['LICENSE','node.exe']);
  for(const [name,spec] of Object.entries(runtime.files))files['runtime/'+name]=spec.sha256;

  const list=prefix=>fs.readdirSync(join(kit,prefix),{withFileTypes:true}).flatMap(entry=>{
    const rel=prefix+entry.name;
    if(entry.isFile())return [rel];
    assert(entry.isDirectory(),'Unexpected link in portable reader');
    const nested=list(rel+'/');
    assert(nested.length,'Unexpected empty directory');
    return nested;
  });
  assert.deepEqual(list('').sort(),[...Object.keys(files),'reader.json'].sort());
  const manifest=JSON.parse(fs.readFileSync(join(kit,'reader.json')));
  assert.deepEqual(manifest,{version,node:runtime.version,files});
  for(const [rel,hash] of Object.entries(files)) {
    const path=join(kit,rel),stat=fs.lstatSync(path);
    assert(stat.isFile() && stat.nlink===1 && stat.size>0);
    if(rel.startsWith('runtime/'))assert.equal(stat.size,runtime.files[rel.slice(8)].bytes);
    else assert(stat.size<=8*1024*1024);
    assert.equal(digest(fs.readFileSync(path)),hash,rel);
  }
  return Object.keys(files).length;
}

async function smoke(kit,edge) {
  assert.equal(homedir(),join(process.cwd(),'home'));
  assert.equal(tmpdir(),join(process.cwd(),'temp'));
  assert.equal(process.env.RECAP_DISABLE_OS_CLIPBOARD,'1');
  assert.equal(kit,join(process.cwd(),'便携 阅读'));
  const files=verify(kit);
  assert.equal(process.versions.node,runtime.version);
  if(win) {
    assert.equal(process.arch,'x64');
    assert.equal(process.env.PATH,join(process.env.SystemRoot,'System32'));
    assert(!fs.existsSync(join(process.env.PATH,'node.exe')));
    assert.equal(fs.realpathSync.native(process.execPath),fs.realpathSync.native(executable(kit)));
  }
  const opts={cwd:kit,encoding:'utf8',timeout:30000,windowsHide:true,stdio:['ignore','pipe','pipe']};
  const check=title=>win?execFileSync(process.env.ComSpec,['/d','/c',title+'.cmd','--check'],opts):
    execFileSync(process.execPath,['scripts/windows/portable.mjs',title.toLowerCase(),'--check'],opts);
  for(const title of actions) {
    assert.deepEqual(JSON.parse(check(title).trim().split(/\r?\n/).at(-1)),
      {ok:true,action:title.toLowerCase(),version,node:runtime.version,files});
  }
  // Only touch this private test copy. Partial extractions should always
  // explain how to recover instead of printing a Node.js stack trace.
  const partial=['scripts/windows/paths.mjs','reader.json',...(win?['scripts/windows/portable.mjs']:[])];
  for(const rel of partial) {
    const path=join(kit,rel),saved=fs.readFileSync(path);
    try {
      if(rel==='reader.json')fs.writeFileSync(path,JSON.stringify({...JSON.parse(saved),version:'0.0.0'}));
      else fs.unlinkSync(path);
      for(const title of actions)assert.throws(()=>check(title),error=>error.status===1 &&
        (rel.endsWith('/portable.mjs')?/extract/i.test(error.stdout):error.stderr.includes('完整解压')) &&
        !error.stderr.includes('node:internal'));
    } finally {fs.writeFileSync(path,saved);}
  }
  if(win) {
    // A partial extraction must not search PATH or start a browser.
    const missing=join(process.cwd(),'缺少 运行时');
    fs.mkdirSync(missing);
    for(const title of actions) {
      fs.copyFileSync(join(kit,title+'.cmd'),join(missing,title+'.cmd'));
      assert.throws(()=>execFileSync(process.env.ComSpec,['/d','/c',title+'.cmd','--check'],{...opts,cwd:missing}),
        error=>error.status===1 && /runtime|extract|node/i.test(error.stdout));
    }
  }
  const sample=execFileSync(process.execPath,['scripts/preview.mjs','--check'],opts);
  assert.deepEqual(JSON.parse(sample),{version,turns:7,verifiedTurn:6,modelCalls:0});
  assert.deepEqual(fs.readdirSync(tmpdir()),[]);
  console.log(JSON.stringify({platform:process.platform,node:runtime.version,bundled:win,files:files+1,
    partialChecks:partial.length*actions.length,cmdChecks:win?actions.length:0,missingRuntimeChecks:win?actions.length:0,launchers:actions,sampleTurns:7,verifiedTurn:6,licenseVerified:true}));
  await testReader(kit,edge);
  assert(!fs.existsSync(join(homedir(),'.gemini')));
  assert.equal(verify(kit),files);
}

function run(kit,edge) {
  const browserEnv=edge?signedEdgeEnvironment(kit):{CHROME_BIN:resolveTestShell()};
  verify(kit);
  const work=fs.mkdtempSync(join(edge?browserEnv.RUNNER_TEMP:fs.realpathSync(tmpdir()),'tw-portable-'));
  try {
    const home=join(work,'home'),temp=join(work,'temp'),copy=join(work,'便携 阅读');
    for(const dir of [home,temp])fs.mkdirSync(dir,{mode:0o700});
    fs.cpSync(kit,copy,{recursive:true,errorOnExist:true,force:false});
    verify(copy);
    const env={HOME:home,USERPROFILE:home,TEMP:temp,TMP:temp,TMPDIR:temp,PATH:'',
      RECAP_DISABLE_OS_CLIPBOARD:'1',...browserEnv,TZ:'UTC',LANG:'en_US.UTF-8'};
    if(win) {
      const system=process.env.SystemRoot,bin=join(system,'System32');
      Object.assign(env,{SystemRoot:system,WINDIR:system,ComSpec:join(bin,'cmd.exe'),PATH:bin,
        APPDATA:join(home,'Roaming'),LOCALAPPDATA:join(home,'Local'),HOMEDRIVE:home.slice(0,2),HOMEPATH:home.slice(2)});
      for(const dir of [env.APPDATA,env.LOCALAPPDATA])fs.mkdirSync(dir);
    }
    prepareReaderProof(env);
    execFileSync(win?executable(copy):process.execPath,[script,copy,edge?'--isolated-edge':'--isolated'],
      {env,cwd:work,stdio:'inherit',windowsHide:true,timeout:edge?240000:180000});
  } finally {fs.rmSync(work,{recursive:true,force:true,maxRetries:8,retryDelay:200});}
}

const [kit,mode,...extra]=process.argv.slice(2);
assert(kit && isAbsolute(kit) && !extra.length,
  'Usage: node scripts/windows/check-portable.mjs <absolute-extracted-reader> [--require-windows|--hosted-edge]');
if(mode==='--isolated-edge')hostedEdgeEnvironment();
if(mode==='--isolated' || mode==='--isolated-edge')await smoke(kit,mode==='--isolated-edge');
else {
  assert(!mode || (['--require-windows','--hosted-edge'].includes(mode) && win),'Native Windows required');
  run(kit,mode==='--hosted-edge');
}
