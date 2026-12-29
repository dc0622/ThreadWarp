#!/usr/bin/env node
// GitHub-hosted Windows only. The workflow downloads the two pinned inputs
// before this script starts. Never use a system copy of agy or a real account.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {dirname, join, parse, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// https://antigravity.google/cli/install.ps1 selects the windows_amd64
// manifest on x64. Keep this pin in sync with the Windows preparation step.
const cliVersion = '1.6.5';
const cliSha512 = '4d119ea447aa8a49693c73126df61e3b33bd99b55c0535f745818f50e9e956ea3e2d9e2f730e9194c25a78892401715ba82d3c52bf13b13f9a0a341fc67e7eb3';
// Published Windows preview, retained as the first upgrade/restore baseline.
const previousSha256 = '42a912eca953f89aa89cae3147efc62a6a38194587669fb78494ad82f37b0ea7';
const plugin = 'conversation-recap-sidecar';
const script = fileURLToPath(import.meta.url);

async function verifyFile(path, algorithm, expected) {
  assert(fs.lstatSync(path).isFile(), 'Expected an ordinary file');
  const hash = createHash(algorithm);
  for await (const bytes of fs.createReadStream(path)) hash.update(bytes);
  assert.equal(hash.digest('hex'), expected, 'Unexpected '+algorithm+' for the pinned CI artifact');
}

export async function checkInputs(cli, previous) {
  await verifyFile(cli, 'sha512', cliSha512);
  if (previous) await verifyFile(previous, 'sha256', previousSha256);
}

async function run() {
  const args = process.argv.slice(2);
  assert(args.length===2 || args.length===3,
    'Usage: node scripts/windows/check-native.mjs <extracted-kit> <agy.exe> [v0.8.0-standard.zip]');
  assert(process.platform==='win32' && process.arch==='x64' &&
    process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_OS==='Windows',
    'Run only in the disposable Windows x64 GitHub Actions job.');
  const [kit,cli,previous] = args.map(path=>resolve(path));
  await checkInputs(cli,previous);
  const runner = fs.realpathSync(process.env.RUNNER_TEMP);
  const work = fs.mkdtempSync(join(runner,'tw-'));
  try {
    const home = join(work,'u'), temp = join(work,'t');
    const local = join(home,'AppData','Local'), roaming = join(home,'AppData','Roaming');
    const system = process.env.SystemRoot, bin = join(system,'System32');
    for (const dir of [local,roaming,temp]) fs.mkdirSync(dir,{recursive:true});
    const drive = parse(home).root.slice(0,-1);
    const env = {HOME:home, USERPROFILE:home, HOMEDRIVE:drive, HOMEPATH:home.slice(drive.length),
      APPDATA:roaming, LOCALAPPDATA:local, TEMP:temp, TMP:temp, TMPDIR:temp,
      SystemRoot:system, WINDIR:system, ComSpec:join(bin,'cmd.exe'), PATH:bin,
      RECAP_DISABLE_OS_CLIPBOARD:'1', LANG:'en_US.UTF-8', TZ:'UTC'};
    const opts = {cwd:home, env, windowsHide:true, timeout:60000, encoding:'utf8', stdio:'pipe'};
    const nodeHome = execFileSync(process.execPath,['-p','require("node:os").homedir()'],opts).trim();
    assert.equal(resolve(nodeHome),home);
    const agy = (...params)=>execFileSync(cli,params,opts).trim();
    const list = ()=>JSON.parse(agy('plugin','list','--json'));
    assert.equal(agy('--version'),cliVersion);
    assert.deepEqual(list(),[],'Disposable profile is not empty');
    function validate(dir) {
      const result = JSON.parse(agy('plugin','validate',dir,'--strict','--json'));
      assert.equal(result.name,plugin);
      assert.equal(result.components.sidecars,1);
      assert.equal(result.components.skills,1);
      assert.deepEqual(result.findings,[]);
    }
    validate(join(kit,'plugin'));
    const params = [join(dirname(script),'check-manager.mjs'),'--kit',kit,'--agy',cli];
    if (previous) {
      const prior = join(work,'prior');
      fs.mkdirSync(prior);
      execFileSync(join(bin,'tar.exe'),['-xf',previous,'-C',prior],opts);
      const meta = JSON.parse(fs.readFileSync(join(prior,'plugin.json'),'utf8'));
      assert.equal(meta.name,plugin);
      assert.equal(meta.version,'0.8.0');
      validate(prior);
      params.push('--previous',prior);
    }
    console.log(JSON.stringify({platform:process.platform, arch:process.arch, agy:cliVersion,
      sha512Verified:true, strictValidation:true, previous:previous?'0.8.0':null, emptyProfile:true}));
    // The manager suite owns each registration and restore, in a second
    // temporary profile. No additional installation is needed in this one.
    const testEnv = {...env, PATH:dirname(process.execPath)+';'+bin, RUNNER_TEMP:temp,
      GITHUB_ACTIONS:'true', RUNNER_OS:'Windows'};
    execFileSync(process.execPath,params,{...opts,env:testEnv,timeout:360000,stdio:'inherit'});
    assert.deepEqual(list(),[],'An operation escaped the manager test profile');
    await checkInputs(cli,previous);
    console.log(JSON.stringify({platform:process.platform, nativeManager:'passed', outerProfileEmpty:true}));
  } finally {
    fs.rmSync(work,{recursive:true,force:true,maxRetries:8,retryDelay:250});
  }
}

if (process.argv[1] && relative(script,process.argv[1])==='') await run();
