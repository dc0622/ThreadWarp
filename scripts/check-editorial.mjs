#!/usr/bin/env node
// Isolated language regressions. These examples test wording and alignment only.
import assert from 'node:assert/strict';
import {testRows} from './recap-cases.mjs';
import {parseTranscriptText} from '../plugin/sidecars/recap_pane/lib/transcript.mjs';
import {RecapCache} from '../plugin/sidecars/recap_pane/lib/analyzer.mjs';
import {sourceLabels} from '../plugin/sidecars/recap_pane/lib/evidence.mjs';
import {resolveAnchorLocally} from '../plugin/sidecars/recap_pane/lib/anchor.mjs';
import {includeUncovered,recoverExcerpts} from '../plugin/sidecars/recap_pane/lib/claims.mjs';
import {summaryBatches,summaryDisplay,summaryResults,verifyPair} from '../plugin/sidecars/recap_pane/lib/intelligence.mjs';
import {agyStats} from '../plugin/sidecars/recap_pane/lib/agy.mjs';

const rows=[
  ['索引优化后，查询耗时降了多少？上线验证了吗？',
    '## 结论\n回归测试 98/98 全部通过。\n日志：node scripts/check-speed.mjs\n生产环境尚未验证。加了联合索引后，查询耗时从 240 毫秒降至 60 毫秒。'],
  ['主对话跳转修复了吗？导出 PDF 是否上线了？','导出 PDF 只是建议，还没有实施。主对话跳转已经修复。'],
  ['睡眠质量与焦虑症状是否相关？能否证明因果关系？',
    '### 分析报告\n日志：已完成 52/52 项校验。\n睡眠质量与焦虑症状呈负相关，但不能证明因果关系。'],
  ['请问票价降了多少？退款期限怎么变？','退款期限从 3 天延长至 7 天。票价从 50 元降至 40 元，仅限早班车。'],
  ['1. 修复主对话跳转。\n2. 优化侧栏搜索。\n3. 保留旧版导出。','侧栏搜索已优化。旧版导出保持不变。已修复主对话跳转。'],
  ['主对话跳转修复了吗？验证过吗？','主对话跳转已修复，尚未验证。'],
  ['耗时如何变化？','验收脚本 check.mjs 通过 88/88 项测试。\n'+
    '这一段仅提供背景，讨论可能的方向和待确认细节。'.repeat(140)+'\n查询耗时从 180 毫秒降到 45 毫秒。生产环境尚未验证。'],
  ['这次改了什么？','已完成修复。\n## 清单\n- 测试脚本：check-quality.mjs\n- 验收记录：75/75 通过\n- 导出 PDF 仍只是建议。\n- 主对话跳转已恢复。'],
  ['对照组验证了吗？实验组验证了吗？','只在对照组进行了验证。实验组尚未验证。'],
  ['活动费用变了吗？','报名费用预计从 160 元降至 120 元，仍需审批。'],
  ['你说的是关联研究还是预测研究？','本研究探讨关联，不构建预测模型。'],
  ['发生了什么变化？','作为上下文，'+'之前的讨论提及若干实现方案，'.repeat(45)+'查询耗时从 120 毫秒降至 35 毫秒，尚未实测线上环境。'],
  ['改了哪几项？','首先感谢你的意见。\n验证：100/100 项通过。\n主对话跳转已修复，导出 PDF 暂未实施。'],
  ['索引改了吗？缓存呢？','索引已更新。缓存已恢复。但尚未验证。'],
].flatMap(([q,a],i)=>[{...testRows[0],step_index:i*2,content:'<USER_REQUEST>\n'+q+'\n</USER_REQUEST>'},
  {...testRows[1],step_index:i*2+1,content:a}]);
const parse=rs=>parseTranscriptText(rs.map(x=>JSON.stringify(x)).join('\n'),{conversationId:'public-examples'});
const p=parse(rows), turns=new RecapCache().analyze(p).turnSummaries;
const original=parse(testRows),sample=new RecapCache().analyze(original).turnSummaries;
const checks=[];
const check=(message,truth)=>{assert(truth,message);checks.push(message);};
const [index,feature,study,bus,list,guard,long,noise,cohorts,forecast,purpose,tail,thanks,unbound]=turns;
const links=entry=>entry.links.medium.map(l=>l.label);
check('多问引用区分本地版本、切换时间和未核对的末项',
  sample[0].localPairs.length===3 && /4\.6\.1/.test(sample[0].localPairs[0].answer) &&
  /旧算法/.test(sample[0].localPairs[1].answer) && sample[0].localPairs[2].status==='unchecked' &&
  sample[0].localPairs[2].ai.anchors.length===0);
check('全是进度不生成逐问结论',sample[4].localPairs.length===0&&sample[4].replyState==='progress');
check('回复倒序仍按提问顺序配对',index.localPairs.length===2&&/240.*60/.test(index.localPairs[0].answer)&&
  /^生产环境尚未验证/.test(index.localPairs[1].answer));
check('简略版保留幅度和上线限制',/240.*60.*尚未验证/.test(index.aiSide.brief));
check('数字范围和两个完整关键词均可点击',['联合索引','查询耗时','240 毫秒降至 60 毫秒'].every(x=>links(index.aiSide).includes(x)));
check('主对话与导出两项区分实际改动和建议',feature.localPairs.length===2&&
  /主对话跳转已经修复/.test(feature.localPairs[0].answer)&&/只是建议.*没有实施/.test(feature.localPairs[1].answer));
check('保留带英文的完整短语',['主对话跳转','导出 PDF'].every(x=>links(feature.aiSide).includes(x)));
check('相关性与因果限制不混淆',study.localPairs.length===2&&/呈负相关/.test(study.localPairs[0].answer)&&
  /不能证明因果关系/.test(study.localPairs[1].answer)&&/负相关.*不能证明因果关系/.test(study.aiSide.brief));
check('不同单位、限制和时间保持原归属',bus.localPairs.length===2&&/50 元.*40 元.*仅限早班车/.test(bus.localPairs[0].answer)&&
  /3 天.*7 天/.test(bus.localPairs[1].answer));
check('分项要求分别匹配对应答复',list.localPairs.length===3&&
  ['主对话跳转','侧栏搜索','旧版导出'].every((name,i)=>list.localPairs[i].ask.includes(name)&&list.localPairs[i].answer.includes(name)));
check('无法独立拆分时保留原句限制',!guard.localPairs.length&&/已修复.*尚未验证/.test(guard.aiSide.medium));
check('长文末段的实测变化优先于脚本统计',/180.*45.*尚未验证/.test(long.aiSide.brief)&&!/check|脚本|88/.test(long.aiSide.medium));
check('忽略文件清单和泛化的已完成',/主对话跳转已恢复/.test(noise.aiSide.brief)&&!/清单|脚本|mjs|75/.test(noise.aiSide.medium));
check('不同组的验证状态归属准确',cohorts.localPairs.length===2&&/对照组/.test(cohorts.localPairs[0].answer)&&
  /实验组尚未验证/.test(cohorts.localPairs[1].answer));
check('预计的变化保留审批条件',/预计.*160.*120.*仍需审批/.test(forecast.aiSide.brief));
check('研究意图不改写为预测结论',/探讨关联.*不构建预测模型/.test(purpose.aiSide.medium)&&links(purpose.aiSide).includes('探讨关联'));
check('超长单句保留末段结论和真实锚点',/120.*35.*尚未实测/.test(tail.aiSide.medium)&&
  tail.aiSide.anchors.some(a=>a.charOffset>500&&/120.*35/.test(a.exactQuote)));
check('不让寒暄和测试汇总挤掉改动',/跳转已修复.*暂未实施/.test(thanks.aiSide.medium)&&!/感谢|100/.test(thanks.aiSide.medium));
check('未指明归属的限制不随拆问丢失',!unbound.localPairs.length && /尚未验证/.test(unbound.aiSide.medium));
const distractions='我想探讨关联，基本不会涉及验证文件名或预测。';
const hints=sourceLabels(distractions,[{exactQuote:distractions}],['我想','基本','不会','预测','验证','文件名']);
check('模型推荐的泛词不能取代内容短语',hints.length===1&&hints[0].label==='探讨关联');
check('文件名不拆成多个低价值词',sourceLabels('测试脚本 check-speed.mjs 已通过。',[{exactQuote:'测试脚本 check-speed.mjs 已通过。'}]).length===0);

// Reusing a scan must preserve UTF-16 positions and the exact source object.
const spacedSource={exactQuote:'数据库 连接池'}, key='数据库连接池';
const keyed=(refs,hints)=>sourceLabels('🧪'+key,refs,hints).find(l=>l.label===key);
const hit=keyed([spacedSource],[key]);
check('唯一来源可按提示忽略空格，同时保留原始坐标',hit?.start===2 && hit.anchor===spacedSource);
check('普通候选和多来源提示不得跨空格拼接',!keyed([spacedSource],[]) &&
  !keyed([spacedSource,{exactQuote:'数据库_连接池'}],[key]));
const equalSide=sample[1].aiSide, {medium,detailed}=equalSide.links;
check('相同摘要档位分别持有链接，沿用同一原文引用',equalSide.medium===equalSide.detailed &&
  medium!==detailed && medium.length>0 && medium.length===detailed.length && medium.every((link,i)=>
    link!==detailed[i] && link.anchor===detailed[i].anchor && equalSide.anchors.includes(link.anchor) &&
    link.start===detailed[i].start && link.label===detailed[i].label));

// Check complete objects, language boundaries and quantities in multiple domains.
for (const [sentence,expected] of [
  ['并发请求上限从 3 个提高到 12 个。',['并发请求上限','3 个提高到 12 个']],
  ['图片上传超时是因为请求体超过 10 MB。',['图片上传超时','请求体']],
  ['先别动数据库，先改右侧导航。',['数据库','右侧导航']],
  ['会话列表支持拖动排序。',['会话列表']],
  ['用户体验反馈如何？',['用户体验反馈']],
  ['有效样本量从 860 人增至 1,024 人。',['有效样本量','860 人增至 1,024 人']],
  ['收缩压由 126 mmHg 降至 119 mmHg。',['收缩压','126 mmHg 降至 119 mmHg']],
  ['正文字号从 14 px 调整为 16 px。',['正文字号','14 px 调整为 16 px']],
  ['满意度从 3.6 分升至 4.2 分。',['3.6 分升至 4.2 分']],
  ['快递什么时候到？',['快递']],
  ['周末博物馆几点关门？',['周末博物馆']],
  ['换完索引到底快了多少？',['索引']],
  ['把首页的复盘入口移到聊天输入框，避免遮挡原有按钮。',['复盘入口','聊天输入框']],
  ['加联合索引后，查询中位耗时从 240 毫秒降到 60 毫秒。',['联合索引','查询中位耗时','240 毫秒降到 60 毫秒']],
  ['端到端延迟从 230 毫秒降到 130 毫秒。',['端到端延迟','230 毫秒降到 130 毫秒']],
  ['能不能让聊天输入框一直显示复盘按钮，点一下展开完整摘要？',['聊天输入框','复盘按钮']],
  ['错误示例绝对不能放进评测报告。',['错误示例','评测报告']],
  ['并且这个复制轻引用并没有实际的复制功能。',['复制轻引用','复制功能']],
  ['旧版本 v1.2.3-rc.7，发布版 1.2.3 稳定。',['v1.2.3-rc.7','1.2.3']],
  ['收入从 ２０ 万元提高到 ３０ 万元，利润率从 −４％ 回升至 １０％。',['２０ 万元提高到 ３０ 万元','−４％ 回升至 １０％']],
  ['导出 CSV 被拒绝，批量上传尚未实施。',['导出 CSV','批量上传']],
  ['第三方插件升级后，关键词跳转不再依赖外部插件。',['关键词跳转','外部插件']],
  ['测试步骤 1→2→3→…→25，选择流程图。',['流程图']],
  ['会话号 ab004538，详见 docs/reviews/check-ui.mjs 和 scope-fixes.patch，滚动高亮已修复。',['滚动高亮']],
  ['预算从 1,204.50 元降至 980.00 元，退款期限从 30 天缩短至 7 天。',['1,204.50 元降至 980.00 元','30 天缩短至 7 天']],
  ['在第 12 轮和第 10 页讨论了关键词跳转。',['关键词跳转']],
  ['数据导出存为 研究结果.csv 和 docs/raw/原始数据.csv。',['数据导出']],
]) {
  const ref={exactQuote:sentence};
  const links=sourceLabels(sentence,[ref]);
  check('保留完整关键词 '+expected.join('、'),expected.every(key=>links.some(l=>l.label===key && l.anchor===ref && sentence.startsWith(key,l.start))));
}
for(const [sentence,hints,blocked] of [
  ['ab12cd34',['ab12cd34'],/ab12cd34/],
  ['ABC\\DATA',['ABC','DATA'],/ABC|DATA/],
  ['[本机路径]',['本机路径'],/路径/],
  ['１－>２－>３',['１－>２','２－>３'],/－>/],
  ['第 12 轮和第 10 页讨论了关键词跳转。',['12 轮','10 页','10 页讨论'],/[0-9]|^第/],
  ['文件名是 研究结果.csv 和 docs/raw/原始数据.csv。',['研究结果','原始数据','docs','csv'],/研究结果|原始数据|docs|csv/],
  ['步骤 1→2→3→…→25，选择流程图。',['1→2','2→3'],/→/],
  ['版本 v1.2.3-rc.7 修复了侧栏。',['v1.2.3','1.2.3','rc.7'],/^(?:v?1\.2\.3|rc\.7)$/],
  ['<button>展开报告</button>，给 AI 看。',['AI','button','我没说过的话'],/^(?:button|AI|我没说过的话)$/i],
  ['引用时请保留原句。指的是哪一次？',['引用时','的是'],/^(?:引用时|的是)$/],
]) {
  const results=sourceLabels(sentence,[{exactQuote:sentence}],hints);
  check('模型偏好也不能把非正文或空话变成链接 '+hints.join('、'),results.every(l=>!blocked.test(l.label)));
}
for(const sentence of ['这次究竟改了哪些内容？','我提出的那三个问题呢？']) {
  check('不把语气词与笼统提问当成关键词 '+sentence,sourceLabels(sentence,[{exactQuote:sentence}]).length===0);
}

// Exercise the server's real validation and publication path using only
// literal passages from the isolated transcripts above. No model is invoked.
const featureTurn=p.turns[1];
const firstRequest=featureTurn.userBlocks[0].text.split('？')[0]+'？';
const secondRequest=featureTurn.userBlocks[0].text.slice(firstRequest.length);
const advice=featureTurn.aiBlocks[0].text.split('。')[0]+'。';
const fixed=featureTurn.aiBlocks[0].text.slice(advice.length);
const one={ask:firstRequest,uQuote:firstRequest,status:'changed',answer:fixed,evidence:[{quote:fixed}]};
const batch=summaryBatches([featureTurn])[0];
const publish=pairs=>{
  const results=summaryResults(p.turns,[batch]),group={turn:2,pairs};
  assert.equal(results.preview(batch,group),undefined);
  return results.commit(batch,{turns:[group]})[0];
};
const recovered=publish([one]);
check('已核实改动原样保留，未列出的第二问仅补本地原句',recovered.partial&&!recovered.needsReview&&
  recovered.localCount===1&&recovered.pairs[0].status==='changed'&&recovered.pairs[0].answer===fixed&&
  recovered.pairs[1].status==='excerpt'&&recovered.pairs[1].source==='local'&&
  recovered.pairs[1].label==='本地摘录'&&recovered.pairs[1].answer===advice);
const falseChange={ask:secondRequest,uQuote:secondRequest,status:'changed',answer:'导出 PDF 已经完成。',evidence:[{quote:advice}]};
assert.equal(verifyPair(featureTurn,falseChange),null);
const rejected=publish([one,falseChange]);
check('被拒绝的已实施声明不会进入补充摘录',rejected.partial&&rejected.pairs[1].answer===advice&&
  rejected.pairs[1].status==='excerpt'&&rejected.pairs[1].ai.links.some(l=>l.label==='导出 PDF'));
check('模型的问题串到另一项用户证据时不采纳',verifyPair(featureTurn,{...one,ask:secondRequest})?.status==='unchecked');
const disputed=publish([one,{ask:secondRequest,uQuote:secondRequest,status:'missing',answer:'',evidence:[]}]);
check('同轮存在明确原句时不能标为漏答',disputed.pairs[1].status==='excerpt'&&disputed.pairs[1].answer===advice);
const missingQuote='以前否决过的方案复查了吗？';
const missing=verifyPair(original.turns[0],{ask:missingQuote,uQuote:missingQuote,status:'missing',answer:'',evidence:[]});
check('没有同题证据时保留已核验的未回答状态',missing?.status==='missing'&&
  recoverExcerpts(original.turns[0],[missing])[0]===missing);
const recover=t=>recoverExcerpts(t,includeUncovered(t,[]));
const conditions=recover(original.turns[1]);
check('调整幅度和生产限制均可在对应提问下复原',conditions.length===2&&conditions.every(e=>e.status==='excerpt')&&
  /240.*60/.test(conditions[0].answer)&&/尚未验证/.test(conditions[1].answer));
const unrelated=[
  ['付费套餐是否已实施？','免费套餐已完成。'],
  ['酒店退款了吗？','酒店退房已经完成。'],
  ['主对话跳转修复了吗？','日志：主对话跳转已修复。'],
  ['支持导出 CSV 吗？','导出 PDF 已完成。'],
  ['小程序缓存是否开启？','桌面端缓存已开启。'],
  ['支付方式是否已经改成银行卡？','支付方式已经改成现金。'],
  ['缓存是否启用？','缓存已启用。缓存已启用。'],
  ['缓存是否启用？','缓存已启用。缓存未启用。'],
  ['缓存是否启用？','```text\n缓存已启用。\n```'],
  ['缓存是否启用？','缓存已启用，密码：绝不作为摘录。'],
  ['缓存是否启用？','正在等待结果返回。'],
  ['导出功能完成了吗？','用户要求导出功能已完成。'],
  ['主对话跳转能修复吗？','请修复主对话跳转。'],
  ['是否支持导出 CSV？','导出 CSVX 已实现。']
].flatMap(([q,a],i)=>[{...testRows[0],step_index:2*i,content:'<USER_REQUEST>\n'+q+'\n</USER_REQUEST>'},
  {...testRows[1],step_index:2*i+1,content:a}]);
const adversarial=parse(unrelated);
for(const t of adversarial.turns) {
  const guarded=recover(t);
  assert(guarded.length&&guarded.every(e=>e.status==='unchecked'&&!e.ai.anchors.length),'unrelated case '+t.turnIndex);
}
check('无同题证据的轮次交还本地段落，复核筛选保留轮号',summaryDisplay(adversarial.turns.map(t=>({
  turn:t.turnIndex,pairs:recover(t)
}))).entries.length===0);
const fallback=summaryDisplay([recovered,{turn:3,pairs:recover(adversarial.turns[0])},{turn:4,pairs:[]}]);
assert.deepEqual(fallback.entries,[recovered]);
assert.deepEqual(fallback.reviewTurns,[3,4]);
check('只标记全轮无法展示的结果，部分答复不冒充模型全量通过',fallback.entries[0].partial&&!fallback.entries[0].needsReview);
const passages=[...conditions,...recovered.pairs,...rejected.pairs,...disputed.pairs].filter(e=>e.status==='excerpt');
for (const pair of passages) {
  const input=pair.user.anchors[0],output=pair.ai.anchors[0];
  const data=conditions.includes(pair)?original:p;
  assert.equal(input.turnIndex,output.turnIndex);
  assert.equal(input.speaker,'user');
  assert.equal(output.speaker,'assistant');
  assert.equal(input.exactQuote,pair.ask);
  assert.equal(output.exactQuote,pair.answer);
  for(const ref of [input,output])assert.equal(resolveAnchorLocally(data.turns,ref).resolvedCharOffset,ref.charOffset);
}
check('补充内容仅来自本轮最终答复，用户和答复的逐字位置都可核验',passages.length===5&&agyStats.requests===0);

let refs=0,labels=0;
for(const [data,view] of [[p,turns],[original,sample]]) for(const t of view) {
  const audit=(text,anchors,items,speaker)=>{
    for (const a of anchors){
      assert.equal(a.speaker,speaker);
      assert.equal(a.turnIndex,t.turnIndex);
      const hit=resolveAnchorLocally(data.turns,a);
      assert(hit.autoJumpAllowed);
      assert.equal(hit.resolvedCharOffset,a.charOffset);
      refs++;
    }
    let at=0;
    for(const item of items){
      assert(item.start>=at);
      at=item.start+item.label.length;
      assert.equal(text.slice(item.start,at),item.label);
      assert(item.anchor.exactQuote.includes(item.label));
      assert(anchors.includes(item.anchor));
      labels++;
    }
  };
  for(const field of ['userSide','aiSide']) {
    const side=t[field];
    for (const tier of ['brief','medium','detailed'])audit(side[tier],side.anchors,side.links[tier],field==='userSide'?'user':'assistant');
  }
  for(const pair of t.localPairs){
    audit(pair.ask,pair.user.anchors,pair.user.links,'user');
    audit(pair.answer,pair.ai.anchors,pair.ai.links,'assistant');
  }
}
console.log(JSON.stringify({checks:checks.length,turns:turns.length+sample.length,refs,labels,
  excluded:adversarial.turns.length,localExcerpts:passages.length,modelCalls:agyStats.requests}));
