import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {testRows,requests} from './recap-cases.mjs';
import {parseTranscriptText} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {RecapCache} from '../plugin/sidecars/recap_pane/lib/analyzer.mjs';
import {resolveAnchorLocally} from '../plugin/sidecars/recap_pane/lib/anchor.mjs';
import {summaryResults,summaryBatches} from '../plugin/sidecars/recap_pane/lib/intelligence.mjs';

// Execute the production renderer and its browser-independent dependencies.
// The application boot code (DOM, storage, requests) is never run.
const read=name=>readFileSync(new URL('../plugin/sidecars/recap_pane/web/'+name,import.meta.url),'utf8');
const app=read('app.js'), features=read('features.js');
function section(source,from,to) {
  const start=source.indexOf(from), end=source.indexOf(to,start+1);
  assert(start>=0 && end>start,from);
  return source.slice(start,end);
}
const render=vm.runInNewContext([
  section(app,'const esc =','const CHANGE_LABEL'),
  section(app,'const state =','const contains ='),read('marks.js'),
  section(app,'const contains =','function renderBanners'),
  section(features,'const smart =','const stale ='),
  read('review-status.js'),read('follow-up.js'),read('conversation.js'),read('resume.js'),
  `(recap,pairs,tier,pendingOnly,query)=>{
    Object.assign(state,{recap,links:[],tier,query});Object.assign(smart,{pairs,pendingOnly});
    return {html:renderChatView(),refs:state.links,outline:resumeOutline({turns:recap.turnSummaries.slice(1),updates:new Map()})};
  }`
].join('\n'));
function parse(qa) {
  const rows=qa.flatMap(([ask,answer],i)=>[
    {...testRows[0],step_index:i*2,content:'<USER_REQUEST>\n'+ask+'\n</USER_REQUEST>'},
    {...testRows[1],step_index:i*2+1,content:answer}
  ]);
  const transcript=parseTranscriptText(rows.map(row=>JSON.stringify(row)).join('\n'),{conversationId:'public-headline'});
  return {transcript,recap:new RecapCache().analyze(transcript)};
}
const plain=s=>s.replace(/<[^>]+>/g,'');
const intro=['称呼怎么写？','称呼写全名即可。'];

const counts={scenarios:0,cards:0,keywords:0,validatedPairs:0};
function card(qa,{statuses=[],labels=[],expect,exclude,body}={}) {
  counts.scenarios++;
  const {transcript,recap}=parse(qa);
  assert.equal(recap.turnSummaries.length,qa.length);
  const pairs=new Map();
  if(statuses.length) {
    // Literal answers pass through the actual evidence validator and publisher.
    const turn=qa.length,t=transcript.turns.at(-1);
    const asks=qa.at(-1)[0].match(/[^？]+？/g),answers=qa.at(-1)[1].match(/[^。]+。/g);
    assert.equal(asks.length,statuses.length);
    assert.equal(answers.length,statuses.length);
    const requested=statuses.map((status,i)=>({status,ask:labels[i]||asks[i],uQuote:asks[i],
      answer:answers[i],evidence:[{quote:answers[i]}]}));
    const batch=summaryBatches([t])[0];
    const entry=summaryResults(transcript.turns,[batch]).commit(batch,{turns:[{turn,pairs:requested}]})[0];
    assert.deepEqual(entry.pairs.map(p=>p.status),statuses);
    assert.equal(entry.partial,false);
    pairs.set(turn,entry);
    counts.validatedPairs+=statuses.length;
  }
  for (const tier of ['brief','medium','detailed']) {
    const {html,refs}=render(recap,pairs,tier,false,'');
    const section=html.match(/<section class="headline">.*?<\/section>/s)?.[0];
    assert(section,JSON.stringify(qa));
    const text=plain(section);
    if(expect)assert.match(text,expect);
    if(exclude)assert.doesNotMatch(text,exclude);
    if(body) assert.match(plain(html.slice(html.indexOf('</section>')+10)),body);
    const turn=Number(section.match(/data-jump-turn="(\d+)"/)[1]);
    for(const [,key] of section.matchAll(/data-keyword="(\d+)"/g)){
      const {anchor,label}=refs[Number(key)];
      assert(text.includes(label),label);
      assert.equal(anchor.turnIndex,turn);
      const hit=resolveAnchorLocally(transcript.turns,anchor);
      assert(hit.autoJumpAllowed && hit.resolvedCharOffset===anchor.charOffset,label);
      counts.keywords++;
    }
    counts.cards++;
  }
}
// One literal question pair, then the other. The validator supplies local
// excerpts for any missing answers. Both views must name the same source.
{
  const {transcript,recap}=parse([intro,requests[1]]);
  const batch=summaryBatches([transcript.turns[1]])[0];
  const asks=requests[1][0].match(/[^？]+？/g),answers=requests[1][1].match(/[^。]+。/g);
  for(const [n,label] of ['本地摘录','含本地摘录','AI 复盘'].entries()) {
    const pairs=asks.slice(0,n).map((ask,i)=>({ask,uQuote:ask,status:'answered',
      answer:answers[i],evidence:[{quote:answers[i]}]}));
    const entry=summaryResults(transcript.turns,[batch]).commit(batch,{turns:[{turn:2,pairs}]})[0];
    assert.equal(entry.localCount||0,2-n);
    const {html,outline}=render(recap,new Map([[2,entry]]),'medium',false,'');
    assert.equal(plain(html.match(/<span class="source-tag">.*?<\/span>/s)[0]),label);
    assert(outline.includes('<small><b>'+label+'</b>') && outline.includes('生产环境尚未验证'));
  }
}
const unrelated=['查询耗时如何变化？导出功能验证了吗？','查询耗时从 240 毫秒降到 60 毫秒。导出功能尚未验证。'];
const specific=['查询耗时如何变化？支付功能上线了吗？','查询耗时从 240 毫秒降到 60 毫秒。支付功能尚未上线。'];
// A model can expand an elliptical follow-up with a subject. The literal
// question, not a generated subject, determines what the reader must see.
card([intro,requests[1]],{statuses:['answered','answered'],labels:['换完索引后查询提速多少','索引改动是否已上线验证'],
  expect:/效果变化.*240.*60.*生产环境尚未验证/});
card([intro,['查询耗时如何变化？支付系统上线验证了吗？','查询耗时从 240 毫秒降到 60 毫秒。生产环境尚未验证。']],
  {statuses:['answered','answered'],labels:['查询耗时如何变化','上线验证了吗？'],exclude:/生产环境/,body:/生产环境尚未验证/});
for(const statuses of [[],['answered','answered']]){
  card([intro,requests[1]],{statuses,expect:/效果变化第 02 轮.*240.*60.*生产环境尚未验证/});
  card([intro,unrelated],{statuses,expect:/效果变化.*240.*60/,exclude:/导出|尚未验证/,body:/导出功能尚未验证/});
  card([intro,specific],{statuses,expect:/效果变化.*240.*60/,exclude:/支付|未上线/,body:/支付功能尚未上线/});
}
card(requests,{expect:/效果变化第 02 轮.*240.*60.*尚未验证.*最近答复 · 第 04 轮.*1 轮答复不完整/});
const ambiguous=['查询耗时如何？上传耗时如何？上线验证了吗？','查询耗时从 400 毫秒降至 100 毫秒。上传耗时从 5 秒降至 3 秒。生产环境尚未验证。'];
for(const statuses of [[],['answered','answered','answered']])card([intro,ambiguous],
  {statuses,expect:/效果变化.*查询.*400.*100/,exclude:/上传|生产环境/,body:/上传耗时.*生产环境尚未验证/});
for(const sep of ['。','，','；'])card([intro,['优化进展？','查询耗时从 100 毫秒降至 30 毫秒'+sep+'导出功能尚未上线。']],
  {expect:/效果变化.*100.*30/,exclude:/导出|未上线/,body:/导出功能尚未上线/});
card([intro,['耗时变化？','生产环境尚未验证。查询用时从 320 毫秒降低到 85 毫秒。']],{expect:/(?=.*效果变化)(?=.*320.*85)(?=.*生产环境尚未验证)/});
card([intro,['何时可以买？','票价从 100 元降至 70 元。仅限早班车。']],{expect:/效果变化.*100.*70.*仅限早班车/});
card([intro,['费用变化？','费用从 130 元增加到 250 元。']],{expect:/效果变化.*130.*250/});
card([intro,['耗时变化？','耗时从 80ms 降至 20ms，日志显示 90/90 测试通过。']],{expect:/效果变化.*80ms.*20ms/,exclude:/90\/90/});
card([intro,['修复情况？','文件上传已修复。']],{expect:/最近改动.*文件上传已修复/});
card([intro,['更改如何？','既有接口已修复，测试 30/30 全部通过。']],{expect:/最近改动.*既有接口已修复/,exclude:/30\/30/});
card([intro,['修改详情？','已修改连接池上限从 5 个提高到 10 个，测试全部通过。']],{expect:/最近改动.*5 个.*10 个/,exclude:/测试全部通过/});
card([intro,['提速如何？','预计待上海区域所有门店完整部署本次全新检索服务后，查询耗时从 5 秒下降到 2 秒。']],{expect:/预计.*5 秒.*2 秒/,exclude:/效果变化/});
card([intro,['票价如何？','票价从 100 元降到 70 元，仅限购买当天首班车的已实名注册乘客，尚未在生产环境验证。']],{expect:/效果变化.*100 元.*70 元.*仅限.*尚未在生产环境验证/});
card([intro,['改了哪里？','已修改 src/db/pool.ts 将连接池上限由 5 调至 20，并跑通连接池单测（6/6 通过）。索引迁移 SQL 保持未执行，等待 DBA 评审。']],
  {expect:/最近改动.*连接池.*5.*20/,exclude:/6\/6|评审/});
const change=['修改完成了吗？','搜索入口已移除。'];
for(const answer of [
  '预计查询耗时从 40 秒降至 10 秒。','建议用索引，查询耗时从 240 毫秒降至 60 毫秒，尚未实施。',
  '预计下一季度全面推广新索引后，查询的中位处理耗时将从 20 秒降至 5 秒。',
  '若部署缓存，渲染耗时从 80 毫秒降至 30 毫秒。','拟通过上线新索引，查询耗时从 15 秒降至 4 秒。',
  '未能将等待时间从 10 秒降至 2 秒。','没有把耗时从 10 秒降至 2 秒。','版本号从 v1 升至 2.3.1，后续拟提升 20%。',
  '测试通过数从 60 项提升到 80 项。','已完成 60 项测试，测试通过数从 55 提升到 60。',
  '测试通过率从 65% 上升至 98%。','版本从 4.6.1 升至 4.6.2。','第 15 轮改到第 20 轮。'
]){
  card([intro,['进展如何？',answer]],{exclude:/效果变化|最近改动/});
  card([change,['进展如何？',answer]],{expect:/最近改动第 01 轮.*搜索入口已移除.*第 02 轮/});
}
card([intro,['改动情况？','建议把等待时间从 5 秒缩短至 2 秒。']],{statuses:['proposed'],expect:/最近建议.*建议/,exclude:/效果变化|最近改动/});
card([requests[1],change],{expect:/效果变化第 01 轮.*240.*60.*尚未验证.*第 02 轮/});
const {recap}=parse(requests);
for(const [only,q] of [[true,''],[false,'查询']])assert.doesNotMatch(render(recap,new Map(),'medium',only,q).html,/class="headline"/);
assert.doesNotMatch(render(parse([intro]).recap,new Map(),'medium',false,'').html,/class="headline"/);
assert(counts.keywords>0);
console.log(JSON.stringify(counts));
