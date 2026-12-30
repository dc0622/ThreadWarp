#!/usr/bin/env node
// Manual Windows CI only. A signed, preinstalled Edge on a disposable runner
// exercises both unpacked readers. Never probe the default browser or PATH.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import {createServer} from 'node:net';
import {homedir,tmpdir} from 'node:os';
import {dirname,isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {freshProfile} from '../test-shell.cjs';

const script=fileURLToPath(import.meta.url);
const installed=[String.raw`C:\Program Files (x86)`,String.raw`C:\Program Files`]
  .map(root=>root+String.raw`\Microsoft\Edge\Application\msedge.exe`);
const hosted={GITHUB_ACTIONS:'true',GITHUB_EVENT_NAME:'workflow_dispatch',RUNNER_OS:'Windows',
  RUNNER_ARCH:'X64',RUNNER_ENVIRONMENT:'github-hosted'};

// Both the outer driver and the isolated child must opt in. The child receives
// no runner credentials, browser path, shared profile or caller-supplied flags.
export function hostedEdgeEnvironment(kit) {
  assert(process.platform==='win32' && process.arch==='x64' &&
    process.env.SystemRoot?.toLowerCase()==='c:\\windows' &&
    Object.entries(hosted).every(([name,value])=>process.env[name]===value),
    'Edge requires a manual run on a GitHub-hosted Windows x64 runner');
  const temp=process.env.RUNNER_TEMP;
  assert(temp && isAbsolute(temp),'Missing runner temporary directory');
  const base=fs.realpathSync.native(temp);
  if(kit) {
    assert(isAbsolute(kit) && dirname(dirname(kit))===temp &&
      fs.realpathSync.native(kit).toLowerCase()===join(base,kit.slice(temp.length)).toLowerCase(),
      'Use only the freshly extracted runner artifacts');
  }
  return {...hosted,RUNNER_TEMP:base};
}

function systemEdgePath() {
  const bin=installed.find(path=>fs.existsSync(path));
  assert(bin && fs.realpathSync.native(bin).toLowerCase()===bin.toLowerCase() &&
    fs.lstatSync(bin).isFile(),'Missing system installation of Microsoft Edge');
  return bin;
}

// Verify the publisher in the hosted runner's PowerShell environment. The
// reader receives a version and digest, never a browser path or runner profile.
export function signedEdgeEnvironment(kit) {
  const env=hostedEdgeEnvironment(kit);
  const bin=systemEdgePath();
  const inspect=String.raw`
    $ErrorActionPreference = 'Stop'
    $sig = Get-AuthenticodeSignature -LiteralPath $env:TW_BINARY
    $info = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:TW_BINARY)
    if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.GetNameInfo('SimpleName', $false) -cne 'Microsoft Corporation' -or
        $info.ProductName -cne 'Microsoft Edge') { throw 'Invalid Microsoft Edge signature or product' }
    $version = $info.FileMajorPart,$info.FileMinorPart,$info.FileBuildPart,$info.FilePrivatePart -join '.'
    @{version=$version; sha256=(Get-FileHash -Algorithm SHA256 -LiteralPath $env:TW_BINARY).Hash} | ConvertTo-Json -Compress
  `;
  const powershell=String.raw`C:\Program Files\PowerShell\7\pwsh.exe`;
  const {version,sha256}=JSON.parse(execFileSync(powershell,['-NoProfile','-NonInteractive','-Command',inspect],
    {env:{...process.env,TW_BINARY:bin},encoding:'utf8',windowsHide:true,timeout:90000,stdio:'pipe'}));
  assert.match(version,/^\d+(\.\d+){3}$/);
  assert.match(sha256,/^[0-9A-F]{64}$/);
  // Keep the same minimum Windows environment used by the native Save As test.
  for(const key of ['SystemDrive','ProgramFiles','ProgramFiles(x86)','ProgramData',
      'CommonProgramFiles','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS']) {
    if(process.env[key])env[key]=process.env[key];
  }
  return {...env,TW_EDGE_VERSION:version,TW_EDGE_SHA256:sha256.toLowerCase()};
}

// Chromium's standard pipe transport is private to the child we just started.
// Each UTF-8 JSON message ends in NUL. Buffer partial frames, including split
// multibyte characters, without opening a second listening socket.
function edgePipe(proc) {
  const input=proc.stdio[3],output=proc.stdio[4];
  const events=new EventTarget();
  let pending='';
  output.setEncoding('utf8');
  output.on('data',chunk=>{
    const frames=(pending+chunk).split('\0');
    pending=frames.pop();
    for(const data of frames)events.dispatchEvent(new MessageEvent('message',{data}));
  });
  let closed=false;
  function end() {
    if(closed)return;
    closed=true;
    input.destroy();
    output.destroy();
    events.dispatchEvent(new Event('close'));
  }
  input.once('error',end);
  output.once('error',end);
  output.once('end',end);
  proc.once('exit',end);
  events.send=data=>{
    if(closed)throw Error('Edge pipe closed');
    input.write(data+'\0');
  };
  events.close=end;
  return events;
}

export function hostedEdge() {
  assert.equal(homedir(),join(process.cwd(),'home'));
  assert.equal(tmpdir(),join(process.cwd(),'temp'));
  assert.equal(process.env.RECAP_DISABLE_OS_CLIPBOARD,'1');
  const {RUNNER_TEMP}=hostedEdgeEnvironment();
  assert.equal(dirname(process.cwd()),RUNNER_TEMP);
  const bin=systemEdgePath();
  const {TW_EDGE_VERSION:version,TW_EDGE_SHA256:sha256}=process.env;
  assert.match(version,/^\d+(\.\d+){3}$/);
  assert.match(sha256,/^[0-9a-f]{64}$/);
  for(const folder of ['Desktop','Documents','Downloads','Pictures','Music','Videos','Links','Favorites']) {
    fs.mkdirSync(join(homedir(),folder),{recursive:true});
  }
  return async (dir,variant='standard')=>{
    assert.equal(dirname(dir),tmpdir());
    const profile=freshProfile(dir),profileArg='--user-data-dir='+profile;
    assert.equal(createHash('sha256').update(fs.readFileSync(bin)).digest('hex'),sha256);
    // The proxy refuses connections without reading or forwarding anything.
    // CDP separately observes and blocks non-local page requests in each tab.
    const sink=createServer(socket=>socket.destroy());
    sink.listen(0,'127.0.0.1');
    await once(sink,'listening');
    let proc;
    try {
      const extra= ['standard','shell','folders','desktop'].includes(variant) ?
        ['--no-service-autorun','--disable-edgeupdater','--disable-breakpad','--disable-field-trial-config',
          '--disable-component-extensions-with-background-pages','--disable-updater-scheduler','--disable-back-forward-cache',
          '--disable-features=OptimizationHints,NetworkTimeServiceQuerying,MediaRouter,PreconnectToSearch',
          '--optimization-guide-performance-class=8','--password-store=basic','--no-default-browser-check'] : [];
      const mode=variant==='desktop'?[]:[['original','windowless'].includes(variant)?'--headless=new':'--headless'];
      const startup=['original','shell','desktop'].includes(variant)?'about:blank':'--no-startup-window';
      const flags=[...mode,'--enable-automation','--enable-logging=stderr',profileArg,'--remote-debugging-pipe',...extra,
        '--no-first-run','--no-default-browser-check','--disable-extensions',
        '--disable-background-timer-throttling','--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-sync','--disable-component-update','--disable-default-apps','--disable-background-networking',
        '--disable-gpu','--disable-quic','--metrics-recording-only','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
        '--proxy-server=http://127.0.0.1:'+sink.address().port,'--proxy-bypass-list=127.0.0.1',startup];
      proc=spawn(bin,flags,{stdio:['ignore','pipe','pipe','pipe','pipe'],windowsHide:variant!=='desktop'});
      proc.stdout.resume();
      const sites=new Set(),words=new Set();
      let stderrBytes=0;
      proc.stderr.on('data',b=>{
        stderrBytes+=b.length;
        for(const match of b.toString().matchAll(/([a-z0-9_]{1,52}\.(?:cc|cpp))[(\x3a]([0-9]{1,6})/ig)) {
          if(sites.size<16)sites.add(match[1]+':'+match[2]);
        }
        for(const token of ['crash','DevTools','policy','denied','error','profile','startup','failed','singleton','sandbox','proxy','sign-in','first run','timeout','extension']) {
          if(b.toString().toLowerCase().includes(token.toLowerCase()))words.add(token);
        }
      });
      const diagnostics=()=>({stderrBytes,sites:[...sites],words:[...words],
        defaultFolder:fs.existsSync(join(profile,'Default')),prefs:fs.existsSync(join(profile,'Default','Preferences')),
        state:fs.existsSync(join(profile,'Local State')),phase:proc.exitCode});
      const guard=setTimeout(()=>proc.kill(),45000);
      proc.once('close',()=>{clearTimeout(guard);sink.close();});
      await once(proc,'spawn');
      async function identify(cdp,product) {
        const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
        assert.deepEqual(processInfo.filter(p=>p.type==='browser').map(p=>p.id),[proc.pid]);
        const {arguments:args}=await cdp.send('Browser.getBrowserCommandLine');
        assert(args.includes(profileArg) && mode.every(flag=>args.includes(flag)) && args.includes('--remote-debugging-pipe'));
        // Some headless releases report the Chromium engine in product.
        // Check the process and signed executable, never rely on UA alone.
        assert.match(product,/^(?:Headless)?(?:Edg(?:e)?|Chrome)\/\d+(\.\d+){3}$/);
        assert.equal(product.split('/')[1].split('.')[0],version.split('.')[0]);
        clearTimeout(guard);
        console.log(JSON.stringify({checkedProcess:true,version,sha256,product}));
      }
      return {proc,transport:edgePipe(proc),identify,diagnostics};
    } catch(error) {
      if(proc?.pid && proc.exitCode===null)proc.kill();
      if(!proc)sink.close();
      throw error;
    }
  };
}

function run(kit,portable) {
  assert(kit,'Missing extracted reader');
  hostedEdgeEnvironment(kit);
  const test=join(dirname(script),portable?'check-portable.mjs':'check-launchers.mjs');
  let stdout;
  try {
    stdout=execFileSync(process.execPath,[test,kit,'--hosted-edge'],
      {env:{...process.env,THREADWARP_PROOF_DIR:''},encoding:'utf8',stdio:'pipe',windowsHide:true,timeout:255000});
  } catch(error) {
    // Do not print temporary URLs, file paths or the inner test transcript.
    const output=String(error.stderr);
    const where=output.match(/(?:check-(?:launchers|portable|progress|edge)\.mjs|test-shell\.cjs):\d+:\d+/g);
    const kind=output.match(/\b(?:ERR_[A-Z_]+|ETIMEDOUT|EACCES|ENOENT|EBUSY|EPERM|ENOTEMPTY|ECONNRESET)\b/)?.[0];
    const checked=String(error.stdout).split(/\r?\n/).filter(line=>line.startsWith('{"checkedProcess":true')).length;
    throw Error('Edge '+(portable?'portable':'kit')+' after '+checked+' starts: '+(kind || 'check failed')+
      ' at '+(where?.slice(0,5).join(', ') || error.code || 'startup'));
  }
  const rows=stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const get=key=>{
    const matches=rows.filter(row=>key in row);
    assert.equal(matches.length,1,key);
    return matches[0];
  };
  const starts=rows.filter(row=>row.checkedProcess);
  assert.equal(starts.length,5);
  for(const item of starts)assert.deepEqual(item,starts[0]);
  const {version,sha256,product}=starts[0];
  const launch=get('cmdChecks'),preview=get('previewTurns'),long=get('longSnapshot'),report=get('offlineReportBytes');
  assert.equal(launch.platform,'win32');
  assert.equal(launch.cmdChecks,portable?2:5);
  if(portable)assert(launch.bundled);
  assert.equal(get('browser').browser,product);
  const {manualRequests,resumeTarget,helpReturnTarget,tierTarget}=get('refreshTabs');
  assert.deepEqual([resumeTarget,helpReturnTarget,tierTarget],[5,6,5]);
  assert.equal(preview.findReturn,6);
  assert.equal(long.sourceTurn,1999);
  assert(report.pdfBytes>10000 && report.printHeading);
  assert(rows.every(row=>(row.externalRequests??0)===0 && (row.modelCalls??0)===0));
  return {edgeReader:true,portable,edgeVersion:version,sha256,product,profiles:starts.length,cmdChecks:launch.cmdChecks,
    findReturn:preview.findReturn,sourceTurn:long.sourceTurn,downloaded:get('browser').downloaded,pdfBytes:report.pdfBytes,
    sessions:get('progressSessions').progressSessions,refreshes:manualRequests,resumeTarget,helpReturnTarget,tierTarget,
    externalRequests:get('browser').externalRequests,modelCalls:get('snapshotTurns').modelCalls};
}

if(process.argv[1] && fs.realpathSync.native(process.argv[1])===fs.realpathSync.native(script)) {
  assert.equal(process.argv.length,2);
  hostedEdgeEnvironment();
  const lite=run(process.env.THREADWARP_KIT,false);
  const portable=run(process.env.THREADWARP_READER,true);
  assert.equal(lite.sha256,portable.sha256);
  for(const result of [lite,portable])console.log(JSON.stringify(result));
}
