// QA only: measure the time to the first protocol reply in empty Windows
// profiles. This step never reads a log or opens a ThreadWarp page.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {signedEdgeEnvironment,hostedEdge} from './check-edge.mjs';
import {CDPClient} from '../test-browser.cjs';

if(process.argv[2]==='--isolated') {
  const variant=process.argv[3];
  const root=process.cwd();
  const began=Date.now();
  const {proc,transport,identify,diagnostics}=await hostedEdge()(join(root,'temp','profile'),variant);
  const finish=once(proc,'exit');
  const browser=new CDPClient(transport);
  const pending=async()=>{
    const {product}=await browser.send('Browser.getVersion');
    await identify(browser,product);
    return true;
  };
  let clock;
  const response=await Promise.race([pending(),finish.then(()=>false),
    new Promise(resolve=>{clock=setTimeout(()=>resolve(false),13500);})]);
  clearTimeout(clock);
  const record={variant,response,milliseconds:Date.now()-began,...diagnostics()};
  if(response)browser.send('Browser.close').catch(()=>{});
  else if(proc.exitCode===null)proc.kill();
  const reap=setTimeout(()=>proc.kill(),5000);
  await finish;
  clearTimeout(reap);
  transport.close();
  console.log(JSON.stringify(record));
} else {
  const safe=signedEdgeEnvironment(process.env.THREADWARP_KIT);
  const sys=process.env.SystemRoot;
  // All cases get separate empty profiles and a closed proxy. Only the
  // startup arguments and availability of ordinary system variables vary.
  const variants=['original','windowless','headless','standard','shell','folders','desktop'];
  const data=[];
  for(const variant of variants) {
    const work=fs.mkdtempSync(join(safe.RUNNER_TEMP,'tw-probe-'));
    const home=join(work,'home'),temp=join(work,'temp');
    const env={...safe,HOME:home,USERPROFILE:home,TEMP:temp,TMP:temp,TMPDIR:temp,
      RECAP_DISABLE_OS_CLIPBOARD:'1',TZ:'UTC',LANG:'en_US.UTF-8',
      SystemRoot:sys,WINDIR:sys,ComSpec:join(sys,'System32','cmd.exe'),PATH:join(sys,'System32'),
      APPDATA:join(home,'Roaming'),LOCALAPPDATA:join(home,'Local'),HOMEDRIVE:home.slice(0,2),HOMEPATH:home.slice(2)};
    if(variant==='folders') {
      env.LOCALAPPDATA=join(home,'AppData','Local');env.APPDATA=join(home,'AppData','Roaming');
      delete env.TZ;delete env.LANG;
    }
    for(const dir of [home,temp,env.APPDATA,env.LOCALAPPDATA])fs.mkdirSync(dir,{recursive:true});
    try {
      const raw=execFileSync(process.execPath,[fileURLToPath(import.meta.url),'--isolated',variant],
        {env,cwd:work,stdio:'pipe',encoding:'utf8',windowsHide:true,timeout:35000});
      const record=JSON.parse(raw.trim().split(/\r?\n/).at(-1));
      assert.equal(record.variant,variant);
      assert.equal(typeof record.response,'boolean');
      console.log(JSON.stringify(record));
      data.push(record);
    } finally {fs.rmSync(work,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
  }
  assert.deepEqual(data.map(x=>x.variant),variants);
  console.log(JSON.stringify({signedVersion:safe.TW_EDGE_VERSION,profiles:data.length,
    connected:data.filter(x=>x.response).map(x=>x.variant)}));
}
