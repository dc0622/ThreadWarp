#!/usr/bin/env node
// Public walkthrough. This script never looks for a real conversation. The
// sample, private temporary root and random port belong to one invocation.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {startStandaloneServer} from '../plugin/sidecars/recap_pane/main.mjs';

const example = [
  ['JWT 刷新并发竞态修完了吗？Refresh Token 轮换有没有留 10 秒宽限期防弱网误踢？审计日志里的敏感请求头脱敏核查了吗？',
   'Refresh Token 轮换已加上 10 秒宽限期，移动端弱网重发旧令牌不会误踢登出，集成测试全部通过；并发刷新请求共享同一次刷新结果。审计日志还需单独核对。'],
  ['同意彻底否决 Redis SETNX 分布式锁方案，改用进程内 SingleFlight 合并同一会话的刷新请求。',
   '已按评审否决 Redis SETNX 分布式锁方案，避开跨节点续期抖动。同一会话的并发刷新改用 SingleFlight，多个请求复用同一次刷新结果。'],
  ['确认接入 out_trade_no 唯一幂等表。支付回调重放会重复入账吗？',
   '已给 out_trade_no 加上唯一约束。回调重放测试已通过，同一订单只入账一次。'],
  ['PDF 对账单先暂缓。这一轮只交付 CSV，金额列保留两位小数。',
   '已按要求暂缓 PDF 对账单。CSV 导出已保留两位小数，空金额继续留空。'],
  ['导出与查询共用连接池时，订单列表为什么会出现 504？先核对慢查询，暂时不要改生产配置。',
   '慢查询集中在 orders 表的租户筛选和时间排序。连接池上限是 30，缓存失效时排队超时。没有改动生产配置。'],
  ['确认给 orders 表补建联合索引并把连接池超时设为 3 秒；换完联合索引后到底快了多少？生产环境验证过没有？',
   '查了慢查询日志与 EXPLAIN ANALYZE 执行计划，定位到两个根因：一是 orders 表按 tenant_id 与 created_at 过滤排序缺少联合索引，800 万行触发全表扫；二是缓存失效瞬间并发回源打满 Postgres 连接池（上限 30）引发 504。\n\n已在迁移脚本补建 (tenant_id, created_at DESC) 联合索引，并给连接池加上 3 秒排队超时。加了联合索引后，订单列表查询的 P99 耗时从 1840 毫秒降到 190 毫秒。生产环境尚未验证。'],
  ['发布前再核对一次生产环境指标和审计日志，哪些事项还没收尾？'],
];
export const walkthroughRows = example.flatMap(([question,answer],i)=>[
  {step_index:2*i,status:'DONE',source:'USER_EXPLICIT',type:'USER_INPUT',content:'<USER_REQUEST>\n'+question+'\n</USER_REQUEST>'},
  ...(answer?[{step_index:2*i+1,status:'DONE',source:'MODEL',type:'PLANNER_RESPONSE',content:answer}]:[]),
]);

// Both launchers bind the page to one deadline. Loading a second tab or
// refreshing the document must never buy another half hour.
export async function startReaderServer(options, timed, close) {
  const limit=30*60*1000;
  const readerExpiresAt=timed ? Date.now()+limit : 0;
  const server=await startStandaloneServer({...options,offlineReader:true,readerExpiresAt});
  if (timed) {
    const remaining=Math.max(0,Math.min(limit,readerExpiresAt-Date.now()));
    const timer=setTimeout(()=>void close().catch(()=>{process.exitCode=1;}),remaining);
    server.server.once('close',()=>clearTimeout(timer));
  }
  return server;
}

export async function startPreview({windowsKit=false,timed=false}={}) {
  const root=mkdtempSync(join(realpathSync(tmpdir()),'threadwarp-preview-'));
  const id=randomUUID();
  const dir=join(root,'brain',id,'.system_generated','logs');
  let server,closed=false;
  async function close() {
    if (closed) return;
    closed=true;
    try { await server?.close(); }
    finally { rmSync(root,{recursive:true,force:true,maxRetries:3}); }
  }
  try {
    mkdirSync(dir,{recursive:true,mode:0o700});
    writeFileSync(join(dir,'transcript_full.jsonl'),walkthroughRows.map(r=>JSON.stringify(r)).join('\n')+'\n',{mode:0o600,flag:'wx'});
    server=await startReaderServer({appDataDir:root,defaultConversationId:id,windowsExample:windowsKit},timed,close);
    return {url:server.baseUrl+'/?conversationId='+id,close};
  } catch (error) {
    await close();
    throw error;
  }
}

async function checkPreview(url) {
  const {origin,searchParams}=new URL(url);
  const conversationId=searchParams.get('conversationId');
  const post=async (route,body={})=>{
    const res=await fetch(origin+'/api/'+route,{method:'POST',signal:AbortSignal.timeout(10000),
      headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({conversationId,...body})});
    assert.equal(res.status,200);
    return res.json();
  };
  const {recap}=await post('recap');
  assert.equal(recap.turnSummaries.length,7);
  const {hits}=await post('original',{fingerprint:recap.fingerprint,search:'1840 毫秒降到 190 毫秒'});
  assert.equal(hits.length,1);
  const [hit]=hits;
  assert.equal(hit.turnIndex,6);
  const original=await post('original',{turn:6,speaker:hit.speaker,blockId:hit.blockId,
    blockHash:hit.expectedBlockHash,quote:hit.exactQuote,offset:hit.charOffset});
  assert(original.resolution.autoJumpAllowed);
  assert(original.blocks.some(b=>b.text.includes('生产环境尚未验证')));
  const health=await (await fetch(origin+'/api/health')).json();
  assert(health.readOnly && !health.inferenceEnabled && health.networkCallsMade===0);
  console.log(JSON.stringify({version:health.version,turns:7,verifiedTurn:6,modelCalls:health.networkCallsMade}));
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  assert(!args.length || (args.length===1 && args[0]==='--check'),'用法：node scripts/preview.mjs [--check]');
  process.env.RECAP_DISABLE_OS_CLIPBOARD='1';
  const preview=await startPreview({timed:!args.length});
  if (args.length) {
    try { await checkPreview(preview.url); } finally { await preview.close(); }
  } else {
    const stop=()=>void preview.close().catch(()=>{process.exitCode=1;});
    process.once('SIGINT',stop);
    process.once('SIGTERM',stop);
    console.log('ThreadWarp · 七轮公开样例。用本机浏览器打开以下地址，按 Ctrl+C 结束，30 分钟后自动关闭。');
    console.log(preview.url);
  }
}
