#!/usr/bin/env node
// Offline contract tests. Use in-memory HTTP responses, the actual state
// journal and a temporary home. The separate Mac test invokes the real agy.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createUpdates} from '../plugin/sidecars/recap_pane/lib/updates.mjs';
import {latestRelease,communityActivity,downloadRelease,validVersion,isNewer,releaseInfo,ReleaseError} from '../plugin/sidecars/recap_pane/lib/github-release.mjs';
import {inspectUpdateKit} from '../plugin/sidecars/recap_pane/lib/install-update.mjs';
import {startStandaloneServer} from '../plugin/sidecars/recap_pane/main.mjs';

const bytes=fs.readFileSync(new URL('../plugin/plugin.json',import.meta.url));
const sha256=createHash('sha256').update(bytes).digest('hex');
const origin='https://github.com/dc0622/ThreadWarp/releases/';
const endpoint='https://api.github.com/repos/dc0622/ThreadWarp/releases/latest';
const make=version=>({version,sha256,size:bytes.length});
function metadata(version){
  const name='conversation-recap-mac-v'+version+'.zip';
  return {tag_name:'v'+version,html_url:origin+'tag/v'+version,draft:false,prerelease:false,
    published_at:'2026-01-01T00:00:00Z',assets:[{name,state:'uploaded',size:bytes.length,
      digest:'sha256:'+sha256,browser_download_url:origin+'download/v'+version+'/'+name}]};
}
const home=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'threadwarp-update-'));
const checks=[];
const pass=label=>checks.push(label);
try{
  assert(isNewer('0.3.10','0.3.9'));
  assert(isNewer('1.0.0','0.90.10'));
  for(const invalid of ['v1.0.0','1.01.0','0.1','2.0.0-beta','3.0.0+build','4.1.0\n','1.2.3/','1.2.34123412341234',4,{},null]){
    assert(!validVersion(invalid) && !isNewer(invalid,'0.0.0'));
  }
  assert(!isNewer('0.3.10','0.3.10') && !isNewer('0.3.10','0.4.0'));
  pass('版本逐段比较，拒绝同版、降级、预发布和异常格式');
  const original=metadata('0.4.0');
  assert.deepEqual(releaseInfo(original),make('0.4.0'));
  const [asset]=original.assets;
  for(const change of [{draft:true},{prerelease:true},{published_at:null},{tag_name:'v0.4.0-beta'},
    {tag_name:'v0.4.1'},{html_url:origin+'tag/v0.4.0?url=bad'},{assets:[]},{assets:[asset,asset]},
    ...[{size:0},{size:8*1024*1024+1},{size:'1'},{name:'other.zip'},{state:'open'},{digest:null},
      {digest:'sha256:'+'g'.repeat(64)},{browser_download_url:'https://example.invalid/update.zip'}]
      .map(edit=>({assets:[{...asset,...edit}]}))])
    assert.throws(()=>releaseInfo({...original,...change}),ReleaseError);
  pass('仅识别本仓库、正式标签、唯一同版 Mac 附件和完整校验值');
  const visited=[];
  const signed='https://release-assets.githubusercontent.com/download/example';
  const transport=async(url,options)=>{
    visited.push(url);
    assert.equal(options.redirect,'manual');
    assert.equal(options.credentials,'omit');
    assert.equal(options.method,'GET');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.deepEqual(Object.keys(options.headers).sort(),['Accept','User-Agent']);
    assert(!options.body);
    if(url===endpoint)return Response.json(original);
    if(url===asset.browser_download_url)return new Response(null,{status:302,headers:{location:signed}});
    assert.equal(url,signed);
    return new Response(bytes);
  };
  const info=await latestRelease(transport);
  assert((await downloadRelease(info,transport)).equals(bytes));
  assert.deepEqual(visited,[endpoint,asset.browser_download_url,signed]);
  pass('匿名请求只发往固定发布页和 GitHub 下载域，检查时不下载');
  for(const location of [null,'/relative','https://example.invalid/zip','http://release-assets.githubusercontent.com/zip',
    signed.replace('https://','https://user@'),signed.replace('.com/','.com:8888/'),signed.replace('.com/','.com.invalid/')]){
    let count=0;
    await assert.rejects(downloadRelease(info,async()=>{
      count++;return new Response(null,{status:302,headers:location?{location}:{}});
    }),ReleaseError);
    assert.equal(count,1);
  }
  let loops=0;
  await assert.rejects(downloadRelease(info,async()=>{
    loops++;return new Response(null,{status:307,headers:{location:signed}});
  }),ReleaseError);
  assert.equal(loops,4);
  pass('限制跳转次数，拒绝未知域、身份信息、额外端口或不安全协议');
  const edited=Buffer.from(bytes);
  edited[0]^=1;
  for(const body of [bytes.subarray(1),Buffer.concat([bytes,bytes]),edited])
    await assert.rejects(downloadRelease(info,async()=>new Response(body)),ReleaseError);
  await assert.rejects(downloadRelease(info,async()=>new Response(bytes,{headers:{'content-length':'9000000'}})),ReleaseError);
  await assert.rejects(latestRelease(async()=>new Response('x'.repeat(512*1024+1))),ReleaseError);
  await assert.rejects(latestRelease(async()=>new Response('invalid')),ReleaseError);
  for(const status of [301,404,403,429,500]){
    await assert.rejects(latestRelease(async()=>new Response(null,{status})),e=>e instanceof ReleaseError &&
      ([403,429].includes(status)?e.retryAfter>0:!e.retryAfter));
  }
  pass('截断、错包、超限、错误返回、限流和不可读内容均有明确结果');

  let t=Date.now(),available='0.4.0',lookups=0,downloads=0,installs=0,fail='',finish;
  const current='0.3.10';
  const deps={home,current,now:()=>t,lookup:async()=>{
    lookups++;
    if(fail==='offline')throw Error('private path');
    if(fail==='limit')throw new ReleaseError('限流',60000);
    return make(available);
  },download:async candidate=>{
    assert.deepEqual(candidate,make(available));
    downloads++;
    if(fail==='network')throw Error('private download URL');
    return bytes;
  },install:async input=>{
    const {transactionId,...selected}=input;
    assert.match(transactionId,/^[a-f0-9-]{36}$/);
    assert.deepEqual(selected,{current,bytes,version:available,sha256});
    installs++;
    if(fail==='install')throw Error('PATH=/private');
    await new Promise(resolve=>{finish=resolve;});
    return {version:available};
  }};
  const one=createUpdates(deps),two=createUpdates(deps);
  const run=(action,props={})=>one.handle({action,...props});
  const other=(action,props={})=>two.handle({action,...props});
  async function waitFor(test){
    for(let i=0;i<250;i++){
      const status=await run('status');
      if(test(status))return status;
      await delay(10);
    }
    throw Error('更新状态未按时改变');
  }
  for(const data of [null,[],{action:'poll',conversationId:'denied'},{action:'check',url:signed},
    {action:'configure',enabled:1},{action:'install'},{action:'install',version:available,sha256},
    {action:'skip',version:'latest'},{action:'remove'},Object.create({action:'check'})])
    assert.equal((await one.handle(data)).ok,false);
  assert(!(await run('install',{version:available})).ok);
  assert.equal((await run('status')).state,'idle');
  assert.equal(lookups+installs+downloads,0);
  pass('只接受固定操作和版本，拒绝会话、地址、命令及未展示的安装目标');
  assert((await run('configure',{enabled:false})).ok);
  assert.equal((await other('status')).enabled,false);
  two.start();
  await delay(50);
  assert.equal(lookups,0);
  assert.equal((await run('check')).state,'available');
  assert(!(await other('poll')).prompt);
  assert.equal(lookups,1);
  pass('关闭自动检查跨窗口、重启生效，手动检查仍可用');
  await run('configure',{enabled:true});
  await waitFor(s=>s.state==='available' && lookups===2);
  const prompts=await Promise.all([run('poll'),other('poll'),run('poll')]);
  assert.equal(prompts.filter(x=>x.prompt).length,1);
  assert.equal(downloads+installs,0);
  pass('同一更新跨窗口只弹一次，不会静默下载和安装');
  assert((await run('later',{version:available})).muted);
  t+=24*3600000-1;
  assert(!(await other('poll')).prompt);
  t+=1;
  await run('check');
  assert((await other('poll')).prompt);
  assert((await other('skip',{version:available})).muted);
  t+=7*24*3600000;
  assert(!(await run('poll')).prompt);
  assert.equal((await run('check')).latest,available);
  assert(!(await other('poll')).prompt);
  available='0.4.1';
  await run('check');
  assert((await other('poll')).prompt);
  pass('稍后延迟一天，跳过仅作用于当版，新版本继续提醒');
  // The activity selector reads public data; it is never an installer input.
  const feedHome=fs.mkdtempSync(join(home,'activity-'));
  const routes=[],tag='v0.6.0-beta.1',betaRecord={...original,tag_name:tag,html_url:origin+'tag/'+tag,prerelease:true};
  const fetchFeed=async(url,options)=>{
    routes.push(url);
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'manual');
    if(url.endsWith('/commits?sha=main&per_page=5'))return Response.json([null,{sha:'bad'},
      {sha:sha256.slice(0,40),commit:{message:'主线说明\n其他内容',committer:{date:original.published_at}}}]);
    assert.equal(url,endpoint.replace('/latest','?per_page=5'));
    return Response.json([betaRecord,{...betaRecord,draft:true},{...betaRecord,html_url:signed},original,null]);
  };
  await assert.rejects(communityActivity('unknown',fetchFeed),ReleaseError);
  for(const code of [404,500,200]){
    await assert.rejects(communityActivity('commits',async()=>new Response('invalid',{status:code})),
      e=>e instanceof ReleaseError && /社区动态/.test(e.message) && !/安装|版本|正式版/.test(e.message));
  }
  await assert.rejects(communityActivity('releases',async()=>new Response(null,{status:429,headers:{'retry-after':'120'}})),
    e=>e instanceof ReleaseError && e.retryAfter===120000 && /限制/.test(e.message));
  pass('动态加载失败不误报正式版或安装错误，限流仍保留 GitHub 等待时间');
  const releases=await communityActivity('releases',fetchFeed);
  assert.deepEqual(releases.map(x=>[x.id,x.preview]),[[tag,true],['v0.4.0',false]]);
  assert.equal(routes.length,1);
  const notes=await latestRelease(async()=>Response.json({...original,name:'**版本**'+String.fromCodePoint(0x202e),
    body:'- [变更说明]('+signed+')\n- '+'新'.repeat(150)+'\n- 三\n- 四'}));
  assert.equal(notes.publication.title,'版本');
  assert.deepEqual(notes.publication.highlights,['变更说明','新'.repeat(89)+'…','三']);
  const client=createUpdates({...deps,home:feedHome,lookup:async()=>notes,activity:feed=>communityActivity(feed,fetchFeed)});
  const update=data=>client.handle(data);
  const shared=createUpdates({...deps,home:feedHome});
  await shared.handle({action:'configure',enabled:false});
  const refreshFeed=mode=>update({action:'activity',feed:'commits',mode});
  assert.deepEqual(await refreshFeed('auto'),{ok:false,paused:true});
  assert.equal(routes.length,1,'另一窗口关闭自动检查后，不得自动请求尚未缓存的列表');
  const priorStatus=await update({action:'check'});
  assert.deepEqual(priorStatus.publication,notes.publication);
  for(const data of [{feed:'commits',url:signed},{feed:'commits',conversationId:'reject'},{feed:'latest'},{feed:null},
    {feed:'commits',mode:'force'},{feed:'commits',mode:true},{feed:'commits',mode:'refresh',url:signed}]){
    assert.equal((await update({action:'activity',...data})).ok,false);
  }
  const fetchCommits=()=>update({action:'activity',feed:'commits'});
  const [first,second]=await Promise.all([fetchCommits(),fetchCommits()]);
  assert.deepEqual(first,second);
  assert.equal(first.items[0].title,'主线说明');
  assert.equal(routes.length,2);
  assert.equal((await shared.handle({action:'status'})).enabled,false);
  assert.deepEqual(await refreshFeed('auto'),{ok:false,paused:true});
  assert.deepEqual(await fetchCommits(),first);
  assert.equal(routes.length,2);
  const [refreshed,alsoRefreshed]=await Promise.all([refreshFeed('refresh'),refreshFeed('refresh')]);
  assert.deepEqual(refreshed.items,first.items);
  assert.deepEqual(alsoRefreshed,refreshed);
  assert.equal(routes.length,3);
  shared.dispose();
  pass('自动刷新复查共享开关，手动刷新可绕过缓存，并发点击只发送一次');
  assert.equal((await update({action:'activity',feed:'releases'})).items[0].preview,true);
  assert.equal((await update({action:'install',version:tag})).ok,false);
  assert.deepEqual(await update({action:'status'}),priorStatus);
  assert.equal(downloads+installs,0);
  client.dispose();
  assert.equal((await fetchCommits()).ok,false);
  pass('社区动态仅访问固定地址，合并并发请求，预发布不影响正式版或触发安装');
  let tries=0;
  const limitedFeed=createUpdates({...deps,home:feedHome,activity:async()=>{
    if(++tries===1)throw new ReleaseError('限流',60000);
    if(tries===2 || tries===4)throw Error('private path');
    return [];
  }});
  const activity=()=>limitedFeed.handle({action:'activity',feed:'commits'});
  const limitedResult=await activity();
  assert.deepEqual(limitedResult,{ok:false,error:'限流',retryAt:t+60000});
  t+=59000;
  assert.deepEqual(await activity(),limitedResult);
  const retryFeed=()=>limitedFeed.handle({action:'activity',feed:'commits',mode:'refresh'});
  assert.deepEqual(await retryFeed(),limitedResult);
  assert.equal(tries,1);
  t+=1001;
  const networkError=await activity();
  assert(!networkError.ok && !networkError.error.includes('private') && !('retryAt' in networkError));
  assert.deepEqual(await activity(),networkError);
  t+=6000;
  assert.deepEqual((await activity()).items,[]);
  assert.equal(tries,3);
  t+=15001;
  assert.deepEqual(await activity(),networkError);
  assert.deepEqual((await retryFeed()).items,[]);
  assert.equal(tries,5);
  assert.equal((await limitedFeed.handle({action:'status'})).latest,priorStatus.latest);
  limitedFeed.dispose();
  pass('动态限流、断线恢复、空列表和错误脱敏与安装状态隔离');
  const before=lookups;
  fail='limit';
  const limited=await run('check');
  assert(!limited.ok && limited.error==='限流');
  await run('check');
  assert.equal(lookups,before+1);
  t+=61000;fail='offline';
  const offline=await run('check');
  assert(!offline.ok && !offline.error.includes('private'));
  fail='';
  assert.equal((await run('check')).state,'available');
  pass('尊重 GitHub 限流，断网可恢复，错误不包含底层路径');
  const stale=available;
  available='0.4.2';
  assert.equal((await run('install',{version:stale})).state,'installing');
  const review=await waitFor(s=>s.state==='error');
  assert(!review.canRetry && downloads===0 && installs===0);
  await run('check');
  assert(!(await other('install',{version:stale})).ok);
  pass('点击时重新核验，发布已换版必须重新选择');
  for(const kind of ['network','install']){
    fail=kind;
    await other('install',{version:available});
    const bad=await waitFor(s=>s.state==='error');
    assert(bad.canRetry && bad.latest===available && !bad.error.includes('private'));
    const outdated=createUpdates({...deps,current:'0.3.9',installedVersion:()=>current});
    assert.equal((await outdated.handle({action:'status'})).state,'unsupported');
    outdated.dispose();
    assert.deepEqual(await run('status'),bad,'旧窗口读取状态不得清除当前窗口的重试提示');
  }
  pass('旧窗口等待重启时，不得清除实际安装版本的下载和安装错误');
  pass('下载和安装错误均可重试，保留确切版本，隐藏底层错误');
  fail='';
  const progress=await Promise.all([run('install',{version:available}),other('install',{version:available})]);
  assert(progress.every(item=>item.state==='installing'));
  await waitFor(()=>!!finish);
  assert.equal(installs,2);
  assert.equal(downloads,3);
  assert.equal((await run('check')).state,'installing');
  assert(!(await other('poll')).prompt);
  finish();
  const done=await waitFor(s=>s.state==='installed');
  assert.equal(done.latest,available);
  assert.equal((await other('status')).state,'installed');
  assert.equal((await createUpdates({...deps,current:available}).handle({action:'status'})).state,'current');
  pass('并发安装合并，成功与当前进程版本分开，重启消除旧窗口状态');
  one.dispose();two.dispose();

  const blockedHome=fs.mkdtempSync(join(home,'readonly-'));
  const blocked=createUpdates({...deps,home:blockedHome});
  const count=lookups;
  if(process.platform!=='win32'){
    fs.symlinkSync(home,join(blockedHome,'Library'));
    assert.equal((await blocked.handle({action:'check'})).state,'error');
    assert.equal(lookups,count);
    pass('设置目录被链接时不写入也不触发请求');
  }
  const preview=await startStandaloneServer({appDataDir:home});
  try{
    const js=await (await fetch(preview.baseUrl+'/recap.js')).text();
    assert(js.includes('const nativeUpdates=false;'));
    const url=preview.baseUrl+'/api/update';
    assert.equal((await fetch(url)).status,404);
    assert.equal((await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',origin:preview.baseUrl},
      body:JSON.stringify({action:'install',version:available})})).status,405);
  }finally{await preview.close();}
  pass('独立预览仅访问本机，不暴露更新操作');
  // Cross-platform in-memory ZIP validator coverage (runs in Ubuntu CI too) & NTP skew tolerance.
  for(const bad of [Buffer.alloc(0),Buffer.from('not-a-zip'),Buffer.alloc(8*1024*1024+1)]){
    assert.throws(()=>inspectUpdateKit(bad,'0.5.0'),/更新包校验失败/);
  }
  assert.throws(()=>inspectUpdateKit(bytes,'0.5.0-rc.1'),/更新包校验失败/);
  await assert.rejects(downloadRelease(info,async()=>new Response(null,{status:502})),e=>e instanceof ReleaseError && e.retryable===true);
  const skewHome=fs.mkdtempSync(join(home,'skew-'));
  let stime=Date.now();
  const skewSvc=createUpdates({home:skewHome,current:'0.4.0',now:()=>stime,lookup:async()=>make('0.5.0'),download:async()=>{throw new ReleaseError('校验失败',0,true);},install:async()=>({version:'0.5.0'})});
  assert.equal((await skewSvc.handle({action:'check'})).state,'available');
  assert((await skewSvc.handle({action:'later',version:'0.5.0'})).muted);
  stime-=10_000; // 10s NTP backward clock jump must not break 24h snooze.
  assert(!(await skewSvc.handle({action:'poll'})).prompt);
  stime+=24*3600_000+15_000;
  await skewSvc.handle({action:'install',version:'0.5.0'});
  for(let i=0;i<100;i++){if((await skewSvc.handle({action:'status'})).state==='error')break;await delay(10);}
  const retryErr=await skewSvc.handle({action:'status'});
  assert(retryErr.state==='error' && retryErr.canRetry===true);
  // Manual upgrade to 0.5.0 clears stale install error from 0.4.0 automatically.
  const upgradedSvc=createUpdates({home:skewHome,current:'0.5.0',now:()=>stime,lookup:async()=>make('0.5.0'),download:async()=>bytes,install:async()=>({version:'0.5.0'})});
  assert.equal((await upgradedSvc.handle({action:'status'})).state,'current');
  skewSvc.dispose();upgradedSvc.dispose();
  pass('跨平台内存安装包校验、下载可重试错误、时钟回拨容错与手动升级清错通过');
  console.log(JSON.stringify({checks:checks.length,passed:checks,externalRequests:0,actualInstalls:0,modelCalls:0}));
}finally{
  fs.rmSync(home,{recursive:true,force:true});
}
