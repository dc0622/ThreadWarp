/**
 * Conservative consistency checks for a generated claim and its own evidence.
 * These are local guards, not a natural-language entailment proof.
 */
import {buildVerifiedAnchor} from './anchor.mjs';
import {visibleUser,answerBlocks,locateEvidence,sourceLabels,redact,words,numericForm} from './evidence.mjs';
const metric = /(?<!\d)([-−+]?\d+(?:\.\d+)*)(?:\s*(毫秒|微秒|纳秒|秒钟?|分钟|小时|天|周|个月|倍|项|个百分点|个|次|轮|条|元|美元|万元|万|亿|千瓦时|百分点|%|％|ms\b|s\b|[kmgtp]i?b\b))?/giu;
const aliases={'%':'%', '％':'%',ms:'毫秒',s:'秒',秒钟:'秒'};
const cleanNumbers=value=>numericForm(String(value??'').replace(/^[ \t]*[-+][ \t]+(?=\p{Nd})/gmu,'')) // Markdown list marker
  .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g,'')
  .replace(/(?<!\d)\.(?=\d)/g,'0.')
  .replace(/([+-])[ \t]+(?=\d)/g,'$1');
const tokens=value=>{
  const text=cleanNumbers(value), matches=Array.from(text.matchAll(metric));
  return matches.map((m,i)=>{
    let unit=(m[2]||'').toLowerCase();
    const next=matches[i+1];
    // A trailing unit is shared only in an actual range such as 10→20 ms.
    if(!unit && next?.[2] && /^\s*(?:→|->|至|到|降至|降到|升至|升到|改为|变为|调整为|提高到|提升到|降低到|增至|减少到|减至|提高至|提升至|调整到|变成|调至)\s*$/.test(
      text.slice(m.index+m[0].length,next.index)))unit=next[2].toLowerCase();
    return {number:m[1],unit:aliases[unit]||unit};
  });
};
const trend=text=>{
  const re=/(?:从|由)?\s*([-−+]?\d+(?:\.\d+)*)(?:\s*(?:毫秒|秒|ms|秒钟|分钟|倍|个|项|元|％|%))?\s*(?:→|->|降至|降到|升至|升到|提高到|提升到|降低到|增至|减少到|减至|提高至|提升至|调整为|调整到|变成|变为|调至|改为|到|至)\s*([-−+]?\d+(?:\.\d+)*)/gu;
  return Array.from(cleanNumbers(text).matchAll(re),m=>[m[1],m[2]]);
};
export function supportedNumbers(text,source){
  const proof=tokens(source);
  for(const item of tokens(text)) {
    const same=proof.filter(t=>t.number===item.number);
    if(!same.length) return false;
    if(item.unit && !same.some(t=>t.unit===item.unit))return false;
    if(!item.unit && same.every(t=>t.unit))return false;
  }
  const ref=trend(source);
  for (const [x,y] of trend(text)) {
    if(x!==y&&ref.some(([a,b])=>a===y&&b===x)&&!ref.some(([a,b])=>a===x&&b===y))return false;
  }
  return true;
}
const domains=[
  /验证|核验|确认|复核|通过|实测|测试/g,
  /实施|执行|开发|改动|实现|完成|修改|部署|修复|发布|上线|写入|应用/g,
  /支持|启用|允许/g,
  /同意|授权|批准|接受|采纳|决定/g
];
export function contradictsClaim(text,source,status) {
  const normalized=t=>String(t||'').replace(/[\s*_\x60#~]/g,'')
    .replace(/线上(?:环境)?/g,'生产环境')
    .replace(/(尚未|从未|未|已经|已)在([^。！？，；、,:：]{1,12}?)(?=验证|实测|测试|核验|部署|上线|发布|启用|通过)/g,'$2$1');
  const proof=normalized(source), answer=normalized(text);
  const denied=/(?:尚未|还未|并未|暂未|未曾|暂不|没有|没能|不能|不曾|未|没|不|无法)(?:实际|完成|正式|在生产环境|上线|获得|进行|成功|得到|通过|被|经过){0,3}$/;
  const affirmed=/(?:已|已经|完成了|确认已|成功|均已|已经完成|正式|确实|现已)(?:在生产环境|上线|通过|进行|完成|成功|获得|被|经过){0,3}$/;
  const speculative=/建议|提议|预计|计划|准备|尚待|暂缓|待确认|暂时不做|尚未实施|没有实施|还没有做|未执行|未实现|未修改|没有改动|未发布|并未完成|没有上线/;
  const done=/(?:已(?:经)?|成功|完成了|改成了|新增了|完成并)(?:全部|正式|实际)?(?:调整|完成|部署|修改|修复|应用|改|上线|新增|实现|发布|恢复|更换|执行|合入|写入|更新|安装|支持|验证|解决)/;
  if(speculative.test(proof) && !done.test(proof) && (status==='changed'||done.test(answer)))return true;
  for(const domain of domains) {
    const evaluate=t=>{
      const yes=new Set(),no=new Set();
      for(const m of t.matchAll(domain)) {
        const prefix=t.slice(Math.max(0,m.index-28),m.index).split(/[。！？；，、,:：]|但是|不过|但|而/).at(-1);
        const suffix=t.slice(m.index+m[0].length,m.index+m[0].length+28).split(/[。！？；，、,:：]|但是|不过|但|而/)[0];
        const subject=prefix.replace(denied,'').replace(affirmed,'').replace(/^(?:在|针对|对于)/,'');
        const object=suffix.replace(/^了/,'').replace(/(?:完毕|成功|完成|通过)$/, '');
        // Both “未启用归档” and “归档未启用” concern the same object.
        const scope=(!subject||/^(?:我|我们|当前|目前|本次)$/.test(subject))&&object?object:subject;
        if(denied.test(prefix)||/^(?:未通过|失败|不通过|尚未完成)/.test(suffix))no.add(scope);
        else if(affirmed.test(prefix)||/^(?:已通过|通过了|成功|通过|完成了|完毕)/.test(suffix)||
          (m[0]==='通过'&&/^了?(?:验证|测试|核验)/.test(suffix)))yes.add(scope);
      }
      return {yes,no};
    };
    const p=evaluate(proof),a=evaluate(answer);
    // Affirmation in one scope cannot cancel a negation in another.
    const clashes=(claims,opposite,matching)=>[...claims].some(subject=>{
      const same=s=>s && subject && (s===subject || (Math.min(s.length,subject.length)>=2 &&
        (subject.endsWith(s)||s.endsWith(subject))));
      return opposite.size && (!matching.size || ([...opposite].some(same)&&![...matching].some(same)));
    });
    if(clashes(a.yes,p.no,p.yes))return true;
    if(clashes(a.no,p.yes,p.no)&&!/无法据此|不能说明|未提及|未说明|没有说明|未给出/.test(answer))return true;
  }
  const decrease=/(?:耗时|延迟|费用|成本|时长|用时|开销|错误率|失败率).{0,22}(?:下降|减少|降至|降到|缩短|降低|减至)/;
  const increase=/(?:耗时|延迟|费用|成本|时长|用时|开销|错误率|失败率).{0,22}(?:上升|增加|提高|升至|升到|增长|增至)/;
  return decrease.test(proof)&&!increase.test(proof)&&increase.test(answer) ||
         increase.test(proof)&&!decrease.test(proof)&&decrease.test(answer);
}

// Explicit question marks and numbered demands provide local coverage
// boundaries. When no generated pair cites one, expose it for review instead
// of silently losing it or deciding that the original reply didn't answer.
const questionCache=new WeakMap();
function directQuestions(block){
  if(questionCache.has(block))return questionCache.get(block);
  const text=block.text.replace(/\x60{3}[\s\S]*?\x60{3}/g,v=>' '.repeat(v.length))
    .replace(/(?:https?|file):\/\/[^\s]+/gu,v=>' '.repeat(v.length));
  const list=[];
  const numbered=/^[\s]*(?:[\d一二三四五六七八九十]{1,3}[、.，)）]|[①②③④⑤⑥⑦⑧⑨⑩])\s*(?=\D)/u;
  for (const row of text.matchAll(/[^。！？!?；;\n]*[。！？!?；;\n]|[^。！？!?；;\n]+$/gu)) {
    const q=row[0].trim();
    if(q.length<3||q.length>480||(!/[？?]$/.test(q)&&!numbered.test(q)))continue;
    if(/^>|^\|/.test(q)||redact(q)!==q)continue;
    const offset=row.index+row[0].indexOf(q);
    if(!block.text.startsWith(q,offset)) continue;
    list.push({text:q,offset,end:offset+q.length});
    if(list.length>=48)break;
  }
  questionCache.set(block,list);
  return list;
}
const ordinary=/^(?:多少|有没有|没有|能否|还有|是否|是不是|到底|怎样|如何|真的|什么|哪个|哪些|以前|一直|过的|最后|最终|之前|之后|尚未|支持|可以|需要|功能|东西|结果|实际|情况|目前|问题|回答|具体|给我|请问|完成|只是|已经|还是|确认|改了|做了|什么样|什么情况)$/;
const amount=/(?:多少|多久|多[快慢高低大小远长短重贵宽深]|几[倍秒分时天次轮个项条岁米千百万元]|数值|幅度|前后对比|how (?:much|many|long|fast))/i;
function terms(text){
  const stripped=text.toLowerCase().replace(/^[\d一二三四五六七八九十]{1,3}[、.，)）]\s*(?=\D)/u,'')
    .replace(/(?:是不是|有没有|能不能|有无|是否|到底|请问|多少|了吗|过吗|过没|怎么|什么|请|吗|呢|了|的|[？?])/g,' ');
  // Segmenters can split a two-character subject into two single characters.
  const phrases=stripped.split(/[\s，。、！；:：,;]+/u);
  const heads=phrases.filter(s=>/^\p{Script=Han}{2}/u.test(s)).map(s=>s.slice(0,2));
  return [...new Set([...words(stripped),...phrases,...heads])]
    .filter(w=>w.length>=2 && w.length<=28 && !ordinary.test(w) && !/^\d+$/.test(w));
}
const relevance=(keys,text)=>keys.reduce((score,k)=>score+(text.includes(k)?k.length:0),0);
// A wide quotation spanning distinct questions can account for only one.
// The request wording disambiguates it; matching the same words in a reply
// is deliberately not a general requirement for accepting paraphrases.
function bestSpan(spans,ref,ask){
  const matches=spans.filter(s=>Math.min(s.end,ref.charOffset+ref.exactQuote.length)-Math.max(s.offset,ref.charOffset)>=2);
  if(matches.length<2)return matches[0];
  const keys=terms(ask);
  const score=s=>relevance(keys,s.text.toLowerCase())+Number(amount.test(ask)&&amount.test(s.text));
  return matches.sort((a,b)=>score(b)-score(a))[0];
}
export function narrowQuestion(inputs,ref,ask){
  const block=inputs.find(b=>b.blockId===ref.blockId);
  if(!block)return null;
  const span=bestSpan(directQuestions(block),ref,ask);
  if(!span || (ref.charOffset>=span.offset && ref.charOffset+ref.exactQuote.length<=span.end))return ref;
  return buildVerifiedAnchor(ref.turnIndex,'user',block,span.text,span.offset);
}
export function needsReview(question,source,answers,missing){
  const keys=terms(question);
  if(missing && !keys.length)return true;
  if(amount.test(question) && !/\p{Nd}/u.test(source) && answers.some(b=>
    b.text.split(/[。！？；;\n]/).some(s=>/\p{Nd}/u.test(s)&&relevance(keys,s.toLowerCase()))))return true;
  if(!missing && relevance(keys,source.toLowerCase()))return false;
  // Positive evidence elsewhere is a reason to withhold a negative verdict.
  // Absence of a literal match alone does not invalidate a semantic match.
  return answers.some(b=>relevance(keys,b.text.toLowerCase())>0);
}
export function lostMeasurements(question,answer,source){
  if(!amount.test(question))return false;
  const keys=terms(question), claims=tokens(answer);
  const sections=source.split(/[。！？；;\n]/).filter(s=>/\p{Nd}/u.test(s));
  const score=s=>relevance(keys,s.toLowerCase())+Number(trend(s).length>0);
  const ranked=sections.map(s=>({s,score:score(s)})).sort((a,b)=>b.score-a.score);
  if(!ranked.length)return false;
  const metrics=ranked.filter(r=>r.score===ranked[0].score).flatMap(r=>tokens(r.s));
  const measured=metrics.filter(t=>t.unit);
  const required=measured.length?measured:metrics;
  return required.some(item=>!claims.some(c=>c.number===item.number && (!item.unit||c.unit===item.unit)));
}
export function uncheckedPair(ask,ref,reason='evidence'){
  const anchors=ref?[ref]:[];
  const answer=reason==='uncovered'?'复盘未单列这一问，是否已答请核对原文。':
    reason==='conflict'?'答复有相关内容，暂不能判为漏答。':'引文不足以确认这项结论。';
  return {status:'unchecked',label:'待核对',ask,answer,
    user:{anchors,links:sourceLabels(ask,anchors)},ai:{anchors:[],links:[]}};
}
export function includeUncovered(turn,pairs) {
  const inputs=visibleUser(turn);
  const out=pairs.slice();
  const order=new Map(inputs.map((b,i)=>[b.blockId,i]));
  for(const b of inputs){
    const spans=directQuestions(b);
    if(!spans.length)continue;
    const covered=new Set(pairs.flatMap(p=>p.user.anchors.filter(a=>a.blockId===b.blockId)
      .map(a=>bestSpan(spans,a,p.ask))));
    for (const span of spans){
      if(covered.has(span))continue;
      const ref=buildVerifiedAnchor(turn.turnIndex,'user',b,span.text,span.offset);
      if(!ref)continue;
      const ask=span.text.length<=132?span.text:span.text.slice(0,130)+'…';
      out.push(uncheckedPair(ask,ref,'uncovered'));
    }
  }
  const index=p=>p.user.anchors[0];
  return out.sort((a,b)=>(order.get(index(a)?.blockId)??0)-(order.get(index(b)?.blockId)??0)||
    (index(a)?.charOffset??0)-(index(b)?.charOffset??0));
}

// Local recovery is a separate step after the model's claims have been
// checked. Never turn a rejected claim, its paraphrase or its classification
// into an accepted AI answer. Only original text can appear as an excerpt.
const genericTerm=new Set([
  '帮我 询问 建议 核对 脚本 日志 检查 验证 测试 实施 一下 修复 改动 调整 更新 改变 提高 提升 方案 处理 实现',
  '项目 内容 事情 作用 现在 当前 发生 记录 方式 使用 采用 我们 这个 这些 能不能 要求 通过 直接 能够 原因 效果',
  '相关 时间 了吗 我的 数据 任务 工作 执行 继续 本次 比如 进行 发现 提供 详细 输出 分析 优化 过去 以后 原来',
  '看到 这样 不需要 正常 全部 真正 根据 提到 选择 看看 基本 其他 操作 想要 开始 主要 修改 用户 以及 达到 重新',
  '代码 提交 文档 文件 我想 分别 新的 或者 你的 问题是 做到 影响 说明 了解 我想要 来源 有无 意思 给出 结论 的话',
  '这里 注意 确定 变成 对应 反馈 同意 帮忙 多少 速度 幅度 版本号 限制',
].join(' ').split(' '));
function subjects(text,labels) {
  const keys=[...new Set([...labels,...terms(text)])];
  return keys.filter(k=>!ordinary.test(k) && !genericTerm.has(k) && compact(k).length>=2 && !/^\d+$|^第[\d一二三四五六七八九十]|^[请我你它这那该的能有是不就要]/u.test(k));
}
const compact=text=>text.toLowerCase().replace(/[\s*_`#~]/gu,'');
function subjectScore(keys,text) {
  const target=compact(text);
  const matched=keys.filter(k=>target.includes(compact(k)));
  return matched.filter(k=>!matched.some(other=>other!==k && other.includes(k)))
    .reduce((sum,k)=>sum+Math.min(k.length,8),0);
}
function topicLabels(questions) {
  return questions.map(q=>sourceLabels(q,[{exactQuote:q}]).map(l=>l.label.toLowerCase()));
}
function distinctSubjects(questions,labels=topicLabels(questions)) {
  const normalized=questions.map(compact);
  return questions.map((q,i)=>subjects(q,labels[i]).filter(k=>!normalized.some((other,j)=>i!==j&&other.includes(compact(k)))));
}

// A quote may be literally true yet describe another request. Only reject
// when the claimed topic specifically belongs to a different explicit ask.
const spanTopics=new WeakMap();
export function crossedQuestion(inputs,ref,ask,answer,source) {
  if (!ref) return false;
  const block=inputs.find(b=>b.blockId===ref.blockId);
  if (!block) return false;
  const spans=directQuestions(block);
  if (spans.length<2) return false;
  const selected=bestSpan(spans,ref,ask);
  if (!selected) return false;
  if (!spanTopics.has(spans)) spanTopics.set(spans,distinctSubjects(spans.map(s=>s.text)));
  const keys=spanTopics.get(spans);
  const index=spans.indexOf(selected);
  if (!keys[index].length) return false;
  const misplaced=text=>text && subjectScore(keys[index],text)===0 &&
    keys.some((other,i)=>i!==index && subjectScore(other,text)>=4);
  return misplaced(ask) || (misplaced(answer) && misplaced(source));
}

function matchesObject(question,labels,quote) {
  const text=compact(quote);
  // Exact product names, acronyms and versions cannot be exchanged merely
  // because both answers share words such as “export” or “version”.
  const identifiers=question.match(/\b(?:[A-Z][A-Za-z0-9_-]{1,}|\d+(?:\.\d+)+)\b/g)||[];
  const originalIds=quote.toLowerCase().match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g)||[];
  if (identifiers.some(id=>!originalIds.includes(id.toLowerCase())))return false;
  if (question.length>40) return true;
  return labels.every(label=>{
    const key=compact(label).replace(/(?:功能|方案|改动|优化|改)$/,'');
    if (key.length<2 || text.includes(key))return true;
    if (/上线验证|生产环境验证/.test(key) && /生产环境|线上环境/.test(quote)&&/验证|测试/.test(quote))return true;
    const start=text.indexOf(key.slice(0,2)),end=text.indexOf(key.slice(-2),start+2);
    return key.length>=4 && start>=0 && end>=start+2 && end-start<=key.length+2 &&
      (key.length===4 || text.slice(start,end+2).includes(key.slice(2,-2)));
  });
}

const noiseLine=/^(?:[#>|]|\s*[-*]?\s*(?:执行记录|测试日志|运行日志|执行日志|测试脚本|日志|验证命令|验收记录|输出文件|已运行|备份位置|运行结果|接下来|下一步|我先|如果你|例如|例如说|举例|示例|假如|请问|你可以|\$|node\b|npm\b|python\d*\b))|[？?]|<[a-z/!]|\b[\w.-]+\.(?:mjs|js|py|json|md|sh|log)\b|\d+\s*\/\s*\d+\s*(?:项|个)?(?:全部|均)?通过/i;
const resultWords=/(?:已|未(?!来)|没有|不能|不支持|不建议|无法|不代表|仅限|建议|预计|仍需|目前|可以|改为|降至|升至|降到|升到|提高|提升|取消|移除|增加|减少|调整|恢复|修复|相关性|因果|关联|通过|失败|保留|进行了验证|只说明|不变|\d+\s*(?:元|天|秒|分钟|小时|毫秒|项|次|%|％|ms))/i;
function* candidates(blocks) {
  for(const block of blocks) {
    const text=block.text.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g,m=>' '.repeat(m.length));
    for (const match of text.matchAll(/[^。！？!?\n]+[。！？!?]?/gu)) {
      const quote=match[0].trim();
      if(quote.length<4||quote.length>260||noiseLine.test(quote)||!resultWords.test(quote)||redact(quote)!==quote)continue;
      if (/^(?:[-*]\s*)?(?:请|我想|希望你|你的要求|你希望|用户要求|用户希望|原问题|问题[：:]|需求[：:]|[“「『"])/.test(quote))continue;
      const offset=match.index+match[0].indexOf(quote);
      if(!block.text.startsWith(quote,offset))continue;
      yield {quote,block,offset};
    }
  }
}
export function recoverExcerpts(turn,pairs) {
  if (!pairs.some(p=>p.status==='unchecked') || pairs.length>48) return pairs;
  const answers=answerBlocks(turn);
  const refs=pairs.map(p=>p.user.anchors[0]);
  const questions=refs.map(r=>r?.exactQuote||'');
  const labels=topicLabels(questions);
  const keys=distinctSubjects(questions,labels);
  const used=pairs.flatMap(p=>p.ai.anchors);
  const choices=pairs.map(()=>[]);
  for (const {quote,block,offset} of candidates(answers)) {
    if(used.some(r=>r.blockId===block.blockId && r.charOffset<offset+quote.length && r.charOffset+r.exactQuote.length>offset))continue;
    const scores=keys.map((terms,i)=>{
      const sameScope=/上线|生产环境|线上环境/.test(questions[i])&&/上线|生产环境|线上环境/.test(quote) &&
        /验证|核实|测试/.test(questions[i]) && /验证|核实|测试/.test(quote);
      const score=subjectScore(terms,quote)+(sameScope?4:0);
      return {i,score};
    }).sort((a,b)=>b.score-a.score);
    const [{i,score},other]=scores;
    if(score===0 && /^(?:但是?|不过|仅限|尚未|暂未|仍需|不能)/.test(quote))return pairs;
    if(pairs[i].status!=='unchecked'||!refs[i]||score<(questions[i].length>32?4:2)||score-(other?.score||0)<2)continue;
    if(!matchesObject(questions[i],labels[i],quote))continue;
    if(amount.test(questions[i])&&!tokens(quote).some(n=>n.unit)&&!trend(quote).length)continue;
    if(visibleUser(turn).some(b=>b.text.includes(quote)))continue;
    choices[i].push({quote,score:score+Number(trend(quote).length>0)*3});
  }
  return pairs.map((p,i)=>{
    if (!choices[i].length) return p;
    const [best,next]=choices[i].sort((a,b)=>b.score-a.score);
    if (next && best.score-next.score<2) return p;
    const ref=locateEvidence(turn,answers,best.quote);
    if (!ref || ref.exactQuote!==best.quote) return p;
    const ask=questions[i];
    if (!ask || ask.length>240 || redact(ask)!==ask || /<[^>]+>/.test(ask))return p;
    return {status:'excerpt',source:'local',label:'本地摘录',ask,answer:ref.exactQuote,
      user:{anchors:[refs[i]],links:sourceLabels(ask,[refs[i]])},
      ai:{anchors:[ref],links:sourceLabels(ref.exactQuote,[ref])}};
  });
}
