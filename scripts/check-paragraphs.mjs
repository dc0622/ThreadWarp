#!/usr/bin/env node
// Exercise complete passages, limits, source offsets and the three summary lengths.
import assert from 'node:assert/strict';
import {testRows} from './recap-cases.mjs';
import {parseTranscriptText} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {RecapCache} from '../plugin/sidecars/recap_pane/lib/analyzer.mjs';
import {resolveAnchorLocally} from '../plugin/sidecars/recap_pane/lib/anchor.mjs';

const cases=[
  ['能在哪里看原文？','虽然不能滚主窗口，但可以：\n1. 在侧栏查看原文。\n2. 复制原句。',/不能滚主窗口，但可以在侧栏查看原文/],
  ['能办理退款吗？','尽管无法办理退款，但可以通过电话改签下一班。',/无法办理退款，但可以通过电话改签下一班/],
  ['可以走人工柜台吗？','虽然不能现场办理，但可以：补交证明后线上提交。',/不能现场办理，但可以补交证明后线上提交/],
  ['有哪些替代办法？','虽然不能退款，但可以：',/^不能退款。$/],
  ['能直接结算吗？','虽然不能直接结算，但可以：\n\n## 库存说明\n库存已更新。',/不能直接结算|库存已更新/,/可以库存|可以：|虽然不能/],
  ['能申请吗？','虽然不能完成本地投保，但可以：\n- 在窗口外填写在线申请表后完成缴费并办理异地凭证结算手续。',/不能完成本地投保/,/虽然不能完成本地投保。|但可以。/,/可以在窗口外填写/],
  ['有哪些结论？','## 主要结论\n**验收结果：**\n1. 后续计划：',/未提取到完整答复/,/验收结果|后续计划/],
  ['具体结果呢？','## 结论',/核对原文/],
  ['哪些项目完成了？','已修复缓存。\n- 修复登录问题',/已修复缓存/,/已修复登录|问题问题/],
  ['将来打算怎么做？','后续计划：\n1. 修复登录问题\n2. 修复注册问题',/后续计划.*修复登录.*修复注册/,/已修复/],
  ['是否实施了？','仅建议调整缓存策略，尚未实施。',/仅建议.*尚未实施/],
  ['已上线了吗？','尚未实施',/尚未实施/],
  ['改进了什么？','页面样式已更新。尚未验证。',/页面样式已更新.*尚未验证/],
  ['如何优化上传？','主要改进：\n- 异地上传文件改为并发传输。\n- 超时请求已自动重试。\n- 仅限本地，线上尚未验证。',/(?=.*改为并发传输)(?=.*仅限本地)(?=.*尚未验证)/,/主要改进/],
  ['改动如何？','本地测试中，后台服务的平均查询耗时从 240 毫秒降到 60 毫秒，但生产环境尚未验证。',/240.*60.*生产环境尚未验证/],
  ['访问速度如何？','缓存策略使启动耗时从 240 毫秒降至 60 毫秒（仅限本地，尚未验证）。',/240.*60.*仅限本地.*尚未验证/],
  ['是否提速了？','更新后的缓存策略使首次页面加载速度显著提升（仅限本次本地测试，生产环境尚未验证）。',/加载速度显著提升.*仅限本次本地测试.*尚未验证/],
  ['票价变化？','票价从 100 元降到 70 元，仅限购买当天首班车的已实名注册乘客，尚未在生产环境验证。',/仅限.*尚未在生产环境验证/,null,/100.*70.*仅限/],
  ['改进了什么？','## 验收结果\n回归测试 98/98 全部通过。\n主要改进：\n启动耗时从 240 毫秒降至 60 毫秒，生产环境尚未验证。',/240.*60.*尚未验证/,/98|主要改进|验收结果/],
  ['查询提速了吗？','日志：node scripts/check-speed.mjs\n生产环境尚未验证。加了索引，查询耗时从 240 毫秒降至 60 毫秒。',/240.*60.*尚未验证/,/日志|脚本|mjs/],
  ['费用确定了吗？','报名费用预计从 160 元降至 120 元，仍需审批。',/预计.*160.*120.*仍需审批/],
  ['能增加并发吗？','当前并发上限从 3 个提高到 8 个，仅限本地，未实施上线。',/3.*8.*仅限本地.*未实施上线/],
  ['提速了吗？','如果未来能在正式环境部署分区缓存并进一步缩短本地索引准备时间，预计查询耗时从 240 毫秒降至 60 毫秒，尚未验证。',/尚未验证/,/^(?!.*预计).*240.*60/,/如果.*预计.*240.*60.*尚未验证/],
  ['结果是否相关？能证明因果吗？','两项指标呈负相关，但不能证明因果关系。',/负相关.*不能证明因果关系/],
  ['是否优化？','已优化批量上传。\n仅限本地。\n未实施上线。',/(?=.*已优化)(?=.*仅限本地)(?=.*未实施上线)/],
  ['在哪里可以查？','🚌 交通指引：\n虽然不能在线购票，但可以：\n1. **在车站售票处购买**。',/不能在线购票，但可以在车站售票处购买/]
];
const counts={cases:cases.length,tiers:0,anchors:0,links:0};
const rows=cases.flatMap(([q,a],i)=>[
  {...testRows[0],step_index:2*i,content:'<USER_REQUEST>\n'+q+'\n</USER_REQUEST>'},
  {...testRows[1],step_index:2*i+1,content:a}
]);
const parsed=parseTranscriptText(rows.map(x=>JSON.stringify(x)).join('\n'),{conversationId:'paragraph-tests'});
const turns=new RecapCache().analyze(parsed).turnSummaries;
assert.equal(turns.length,cases.length);
for(const [i,t] of turns.entries()){
  const [q,a,expected,excluded,longer]=cases[i];
  const side=t.aiSide;
  let last=0;
  assert(side.anchors.length>0,q);
  for(const ref of side.anchors) {
    assert(a.includes(ref.exactQuote),q);
    const hit=resolveAnchorLocally(parsed.turns,ref);
    assert(hit.autoJumpAllowed,q);
    assert.equal(hit.resolvedCharOffset,ref.charOffset,q);
    counts.anchors++;
  }
  for(const [name,limit] of Object.entries({brief:35,medium:140,detailed:350})){
    const s=side[name], len=Array.from(s).length;
    const message=[q,name,s].join(' / ');
    assert(len>0 && len>=last && len<=limit,message);
    last=len;
    assert.match(s,expected,message);
    if(excluded)assert.doesNotMatch(s,excluded,message);
    if(longer && name!=='brief')assert.match(s,longer,message);
    assert.doesNotMatch(s,/(?:但|不过|但是)(?:可以|能够)?[；。]|[：:][；。]|问题问题/,message);
    assert.equal((s.match(/[（(]/gu)||[]).length,(s.match(/[）)]/gu)||[]).length,message);
    for (const link of side.links[name]){
      assert(s.startsWith(link.label,link.start),message);
      assert(resolveAnchorLocally(parsed.turns,link.anchor).autoJumpAllowed,message);
      counts.links++;
    }
    counts.tiers++;
  }
}
console.log(JSON.stringify(counts));
