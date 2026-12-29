import {buildVerifiedAnchor} from './anchor.mjs';

export const isSource = b => b?.isSource !== false && !['user_attachment_only','user_empty'].includes(b?.origin);
export const answerBlocks = turn => turn.aiBlocks.filter(b=>b.replyKind!=='progress');
export const visibleUser = turn => turn.userBlocks.filter(isSource);
const ignored = /[\s*_#\x60~\u200b-\u200f]/u;
const normalize = t => String(t || '').replace(/[\s*_#\x60~\u200b-\u200f]/gu,'');
const unsafe = /(?:\[已隐藏[^\]]*\]|\[本机路径\]|\[联系方式\])/;
const cleanWord = t => t.replace(/^(?:[\s：:、,，。!！?？；;（）()【】“”‘’#\x60<>*]|[.-](?!\.?\p{Nd}))+|[\s：:、,.，。!！?？；;（）()【】“”‘’#\x60<>\-*]+$/gu,'');

// Comparison only. Preserve UTF-16 offsets and the literal original anchors.
export const numericForm=value=>String(value??'').replace(/[０-９＋－．％]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0))
  .replace(/[−–—]/g,'-');
function splitsNumber(term,before,after){
  const word=numericForm(term);
  return (/^\d/.test(word)&&/(?:[\d.+-]|\d,)$/.test(numericForm(before))) ||
    (/^\.\d/.test(word)&&/[\d+-]$/.test(numericForm(before))) ||
    (/\d$/.test(word)&&/^(?:\d|\.\d|,\d{3}|%|毫秒|微秒|纳秒|秒|分钟|分(?![钟析段类别])|小时|倍|元|美元|万元|人|样本|例|个百分点|百分点|(?:ms|s|mmHg|px|pt|kg|mg|cm|km|[kmgtp]i?b)\b)/i.test(numericForm(after)));
}

// A nested close does not end the outer private section. A malformed or
// unfinished opening tag hides the rest of that message, including long tails.
function withoutMetadata(text) {
  if (!text.includes('<')) return text;
  const marker='[已隐藏元数据]', stack=[], visible=[];
  // Avoid clobbering TypeScript generics (Array<Analysis>) or bare comparisons (a < system && x).
  const tags=/<(\/?)(system(?:_message)?|user_request|developer|additional_metadata|context_summary|thinking|tool_result|tool_call|tool_response|internal_thought|analysis)(?=[\s/>]|$)/giu;
  let from=0, m;
  while ((m=tags.exec(text))) {
    const name=m[2].toLowerCase();
    if (!stack.length && !m[1] && m.index>0 && /[A-Za-z0-9_$]/.test(text[m.index-1])) continue;
    if (!stack.length) visible.push(text.slice(from,m.index),marker);
    let pos=tags.lastIndex, quote='';
    for (;pos<text.length;pos++) {
      const c=text[pos];
      if (quote) { if (c===quote) quote=''; }
      else if (c==='"' || c==="'") quote=c;
      else if (c==='>' || c==='<') break;
    }
    if (text[pos]!=='>' || stack.length>128) return visible.join('');
    tags.lastIndex=pos+1;
    if (m[1]) {
      if (stack.at(-1)===name) stack.pop();
      else if(stack.length) return visible.join('');
    } else if (text[pos-1]!=='/') stack.push(name);
    if (!stack.length) from=tags.lastIndex;
  }
  if (!stack.length) visible.push(text.slice(from));
  return visible.join('');
}

export function redact(value) {
  return withoutMetadata(String(value || ''))
    .replace(/-----BEGIN [^-\n]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [^-\n]*PRIVATE KEY(?: BLOCK)?-----|$)/gi,'[已隐藏密钥]')
    .replace(/(?:[`*'"]?(?:\b(?:[\w-]{1,80}[-_])?(?:authorization|set-cookie|cookie|api[-_ ]?key|(?:access|auth|refresh|session|id|bearer|csrf)[-_ ]?token|(?:client|app|api)[-_ ]?secret|secret[-_ ]?(?:access[-_ ]?)?key|[\w-]{1,40}_(?:key|pass|pwd)|password|passwd|secret|session[_-]?id)\b|密钥|令牌|密码|验证码)[`*'"]?\s*(?:[:=：]|\bis\b|是|为)\s*[^\r\n]+|\b[`*'"]?token[`*'"]?\s*(?:[:=：]\s*[^\r\n]+|(?:\bis\b|是|为)[ \t]*(?!\s*[\d.,]+(?:\s*(?:个|次|条|[kKMB万]))?(?:\s*[，。；,;！!？?]|$))\S[^\r\n]*))/gi,'[已隐藏凭据]')
    .replace(/\b(?:(?:[Bb]earer|[Bb]asic)\s+\S+|(?:sk[-_](?:live|test)_|rk[-_](?:live|test)_|sk-|gh[pousr]_|github_pat_|glpat-|hf_|npm_|AIza|xox[bpsa]-|AKIA|ASIA)[A-Za-z0-9_-]{10,}|eyJ[\w-]{6,}\.[\w-]+\.[\w-]+)\b/g,'[已隐藏密钥]')
    .replace(/(?:https?|file|plugin|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?|s?ftp|ssh):\/\/[^\s)）\]\u3000-\u9fff]+/gi,'[已隐藏链接]')
    .replace(/(?:\/(?:Users|home)\/|[A-Za-z]:\\Users\\)(?:[^\s，。；,;)\]）]| (?=[\w.-]))+/gi,'[本机路径]')
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}\b|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dXx](?!\d)/g,'[联系方式]')
    .replace(/\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b/gi,'[已隐藏标识]')
    .replace(/\b[A-Za-z0-9_+/=-]{64,}\b/g,'[已隐藏长串]');
}

const normalizedBlocks = new WeakMap();
function indexBlock(block) {
  let cache = normalizedBlocks.get(block);
  if (cache) return cache;
  const offsets = [], chars = [];
  for (let i=0;i<block.text.length;i++) {
    const ch = block.text[i];
    if (ignored.test(ch)) continue;
    chars.push(ch); offsets.push(i);
  }
  cache = {text:chars.join(''),offsets};
  normalizedBlocks.set(block,cache);
  return cache;
}

// The model proposes excerpts, never offsets or file names. Ambiguous
// evidence isn't guessed. Whitespace / Markdown differences map to raw bytes.
export function locateEvidence(turn, blocks, quote) {
  if (typeof quote !== 'string' || unsafe.test(quote) || quote.length > 540) return null;
  const text = quote.trim(), q = normalize(text);
  if (!q || (q.length<2 && blocks.every(b=>b.text.trim()!==text))) return null;
  let result;
  for (const b of blocks.filter(isSource)) {
    const idx = indexBlock(b);
    const at = idx.text.indexOf(q);
    if (at<0) continue;
    if (result || idx.text.indexOf(q,at+1)>=0) return null;
    const offset = idx.offsets[at], end = idx.offsets[at+q.length-1]+1;
    const before=idx.text.slice(Math.max(0,at-10),at);
    const after=idx.text.slice(at+q.length,at+q.length+5);
    if(splitsNumber(q,before,after))return null;
    // Do not validate a positive predicate by dropping its adjacent negation.
    if(/(?:未|没有|没能|不|无法|不能|并非)(?:曾|实际|正式|进行|完成)?$/.test(before)&&
       /^[\p{L}]/u.test(q))return null;
    if (end-offset > 1000) return null;
    result = buildVerifiedAnchor(turn.turnIndex,b.speaker,b,b.text.slice(offset,end),offset);
  }
  return result || null;
}

const segmenter = new Intl.Segmenter('zh-CN',{granularity:'word'});
const stop = new Set(('给出 关于 我们 如果 需要 已经 正在 结果 是否 目前 用户 可以 现在 修改 内容 执行 这个 那个 以下 修改 建议 具体 本次 之前 之后 另外 当前 有些 有效 进行 工作 什么 先前 出来 主要 一下 一些 这样 这里 他们 问题 本轮 使用 采用 以及 完成 如何 系统 最后 根据 需要 具体 通过 还有 合理 认为 原来 说明 这个时候 方面 怎么 关键 我想 你们 必须 保持 处理 对应 应该 直接 比如 可能 自己 仍然 总结 对话 方案 要求 其中 相关 时间 事项 用户 实际 不是 的话 其余 接下来 或者 真的 基本 上次 为了 是否 然后 继续 好的 确定 this that have from file https with false true').split(' '));
export function words(text) {
  const out = [];
  for (const {segment,isWordLike} of segmenter.segment(String(text).slice(0,5000))) {
    const token = segment.toLowerCase();
    if (isWordLike && token.length>=2 && token.length<=36 && !stop.has(token)) out.push(token);
  }
  return out;
}

const resultMarker = /(?:从.{0,15}(?:降|增|减|提|升|变|改)(?:至|到|为)|(?:降低|提升|降至|升至|提速|增加|减少|改为|移除|取消|支持|无法|不支持|不再|没有提供|暂缓|仍需|已确认|未解决|不需要|不建议|尚未|已完成|已修复|已恢复|未通过|未执行|并未|已改|仍未|失败|原因|因为)|(?:\d+(?:\.\d+)?\s*(?:%|毫秒|秒|ms|倍|项|个|次)))/i;
const fluff = /^(?:好的|收到|感谢|非常|完全赞同|实测脚本|验收脚本|可逆备份|备份位置|回归测试|自动化回归|语言口径一致|结构与文件完整性|这[一两二三四五六七八九十]+[个项条].{0,16}(?:合理|很准)|如果(?:你|需要)|接下来|下面|[^。？！：:]{1,22}[：:]$)/;
const topicFamilies = [
  /跳转|定位|滚动到|直达|滚跳/,/复制|剪贴板|粘贴|引用/,/版本|本机|本地环境/,/之前|以往|沿用|先前|历史/,
  /否决|否定|排除|放弃|驳回|推翻|撤回/,/速度|变快|提速|延迟|耗时|加速|性能/,/改动|更新|调整/,/报错|错误|故障|失败/,
  /额度|花费|费用|成本|付费/,/权限|授权|同意/,/总结|摘要|复盘/,/左侧|右侧|左右|两列|双栏|并排/,
  /模型|大模型|LLM/i,/关联|相关性|相关关系/,/因果|导致|引起|造成/,/预测|预后/,/上线|生产环境|线上环境/,/搜索|搜寻|查找|匹配|检索/,/界面|布局|样式|排版|设计/,/安装|打包|部署|上线|发布/,/原文|原话|来源/
];
// Prefer the substantive clause near the top of the final response. Keep
// conditions, negatives, evidence-bearing numbers and their units together.
const outcome = /已(?:全部|经|经全部)?(?:完成|确认|通过|实现|验证|修复|解决|交付|调整|改为|更新|部署|合入|找到|恢复|取消|撤回|关闭|落盘|上线|删除|暂停|打包|改成)|完成(?:全部|了)|修复并通过|全部.{0,9}跑通|已.{0,10}验证通过|未能|无法|没有(?:提供|找到|完全)|未在.{0,18}找到|不支持|尚未|暂缓|暂不(?:启动|研发|进入)|先不|暂停新增|没有换过|(?:减少|缩短|增加|提升|降|升)(?:至|到|了)\s*\d/;
const setup = /^(?:请(?:你)?(?:审阅|确认|拍板)|如果你|如(?:果)?需|后续如|若你|一旦|例如|假如|或者|那就|还是因为|也许|下一步|待你确认|只需告诉|是否同意|需要你确认|最后请|如果做在|是否需要|你想|只有在)/;
const heading = /^(?:[一二三四五六七八九十]+、)?(?:一览|结果|对比|清单|汇总|验证|总览|总结|现状|第一部分|方案|复盘|示例|重要|核心|最终|主要|本次|增量|当前|关键|交付|修正|实测|已确认|结论|目标|兼容性|评估|检查|工具|详细|问题|代码|阶段\s*\d+).{0,18}(?:汇总|限制|变更|现状|结果|小结|结论|能力|清单|总览|主旨|门禁|验收|方案|一致性|要求|核心|修正|差异|证据|文件|逻辑|深坑|对照|位置|路径|策略|说明|建议|优化|统计|规则|铁律|请求数|前置条件|摘要)$/;
function cleanAnswer(value) {
  let s=value.trim().replace(/^(?:核心结论|初步结论|先说结论|结论先行|概括|结论|要点|结果|答复|回答|修改结果)\s*[:：]\s*/,'')
    .replace(/^(?:(?:我)?已(?:通读|阅读|看完|查看)[^，。]{1,45}，)(?=完成|已)/,'')
    .replace(/(?:极具价值的|极为重要的|非常有价值的|极其重要的|彻底杜绝|硬核|丝滑|超强)/g,'')
    .replace(/(?:（详见[^）]{0,36}）|[（(](?:测试脚本|参考文件|见下文|相关文档|旧副本已备份)[^）)]{1,85}[）)])/g,'')
    .replace(/^[，、：；\s]+|[，、：；\s]+$/g,'');
  s=s.replace(/^(?:以下按你的要求|按你的要求|按要求|本次按照要求|经查证|经过核实)[，\s]*/,'')
    .replace(/(?:已)?完成\s*[^ ，。]{1,35}\.md\s*要求的(?:全部)?/,'已完成')
    .replace(/(?:已)?完成\s*[^ ，。]{1,35}\.md\s*的(?=.{1,16}(?:离线|修正|验证))/,'已完成')
    .replace(/验绿/g,'，验证通过')
    .replace(/(?:[（(][^）)]*)$/u,match=>match.length<s.length*.6?'':match)
    .replace(/\s*([，。？！：；])\s*/g,'$1').trim();
  if(/^(?:暂缓|未|已)/.test(s)) return s;
  const predicate=s.match(/^.{27,160}?\s+(已(?:经|全部)?(?:完成|通过|更新|修复|覆盖|解决|交付|部署|支持|实现|上线|同步).{6,100})$/);
  if(predicate && !/^(?:仅|若|如果|除非|在|不|尚未)|(?:仍然|尚未|暂未|没有|未能|不能)/.test(s)) s=predicate[1];
  return s;
}

const caveat=/(?:尚未|暂未|不能|未能|没有|不代表|不等于|不支持|无法|仅限|仅建议|尚无|不宜|未在|待确认|限制|不得|只适用于)/;
const operational=/^(?:回归测试|测试脚本|验收脚本|日志|测试日志|执行日志|备份位置|命令|校验和|产物入口|路径|验证命令|改动文件|文件清单|附件列表|执行记录|文件名|参考文件|验收记录|运行日志|[>$]\s*(?:node|python|npm)\b|(?:node|python\d*|npm|npx)\s+)|(?:\b(?:sha256|exit.code)\b)|\b[\w.-]+\.(?:jsx?|tsx?|mjs|py|sh|html|json|log)\b/i;
const measurement=/(?:\d(?:[\d.,]*).{0,12}(?:降到|降至|升至|升到|调至|变为|改为|提高|减少|提升|缩短|增至|减至|→|->).{0,6}\d|(?:降低|提升|增加|减少|缩短|降至|提高|节省).{0,4}\d+\s*(?:%|％|元|小时|秒|分钟|毫秒|倍|ms))/;
const materialResult=/(?:已(?:经)?(?:修复|实现|恢复)|已改为|已改成|已删除|已取消|已关闭|已移除|不支持|未实施|没有实施|未上线|未部署|已部署|存在关联|存在相关|显著相关|负相关|正相关|无法判断|不能推断|未发现|相关性|因果关系)/;
function isNoise(c,raw){
  const s=c.clean;
  if (/^(?:(?:首先)?感谢|首先说明|这一段仅|以下是|报告已完成[。！]?|已完成(?:修复|验证|修改)?[。！]?$)/.test(s)) return true;
  if(c.isHeading && !measurement.test(s) && !materialResult.test(s) && !outcome.test(s))return true;
  if(setup.test(s) || fluff.test(s) || heading.test(s))return true;
  if(/(?:测试|验证脚本|哪些文件|文件名|日志|校验和|回归|命令)/.test(raw))return false;
  if(measurement.test(s) || materialResult.test(s))return false;
  return operational.test(s)||/^(?:[\d\s/]+|(?:所有|全部|共|通过|已完成|验收|测试|检查|验证|共计|自动化|离线|运行|构建|单元测试|回归|断言|均|项|个|用例|脚本|成功|[：:。；，、/ \d])+)$/.test(s);
}

// Short, literal passages can be paired locally only when their subject
// distinguishes one request from the others. Never use response order as proof.
export function alignQuestions(questions,answers,raw) {
  const targets=questions.map(q=>{
    const text=q.clean.toLowerCase();
    const keys=[...new Set([...words(text),...phraseSpans(text,2).map(x=>x.phrase)])]
      .filter(k=>!commonLabel(k) && !/^(?:什么|多少|有没有|怎么样|怎么|到底|是不是|确定|目前|的话|哪个|一下|需要|这个|要求|能否|验证|什么样|可以|已经|起来|完成了|时候|哪些|方案|一直|如何|快了|多少了|那个|是否|到底|什么情况|到底是|问题|只有|复查|全部|以前|只是|做了|第一|第二|一直|改动|结果|数字|速度)$/.test(k));
    return {keys,families:topicFamilies.filter(r=>r.test(text)),matches:[]};
  });
  const unique=targets.map(t=>({
    keys:t.keys.filter(k=>targets.every(o=>o===t || !o.keys.includes(k))),
    families:t.families.filter(k=>targets.every(o=>o===t || !o.families.includes(k)))
  }));
  for (const a of answers) {
    if (isNoise(a,raw) || a.isHeading || a.clean.length>480) continue;
    const s=a.clean.toLowerCase();
    const scores=unique.map(({keys,families},index)=>{
      const matching=keys.filter(w=>s.includes(w) && (!/^\d/.test(w) || s.split(/[^\d.]+/).includes(w)));
      const direct=matching.filter(k=>!matching.some(w=>w!==k&&w.includes(k)))
        .reduce((sum,k)=>sum+Math.min(k.length,6),0);
      const related=families.filter(f=>f.test(s)).length;
      return {index,score:direct+related*2};
    }).sort((x,y)=>y.score-x.score);
    const [best,next]=scores;
    if (best.score<2 || next && next.score>=2 && best.score-next.score<2) continue;
    const priority=best.score + Number(measurement.test(s))*6 + Number(materialResult.test(s))*3 + Number(caveat.test(s))*2;
    targets[best.index].matches.push({a,priority});
  }
  const groups=targets.map(({matches})=>matches.sort((a,b)=>b.priority-a.priority||a.a.order-b.a.order).slice(0,2)
    .map(m=>m.a).sort((a,b)=>a.order-b.order));
  // Splitting the response replaces the general summary in the local view.
  // Fall back to that summary if a restriction or result would disappear.
  const selected=new Set(groups.flat());
  if (answers.some(a=>!selected.has(a) && !isNoise(a,raw) &&
      (measurement.test(a.clean)||caveat.test(a.clean))))return [];
  return groups;
}

export function alignClauses(ai, user, raw) {
  const topics = topicFamilies.filter(r=>r.test(raw));
  const qwords = new Set(words(raw));
  const ask = user.slice(0,32).map(c=>new Set(words(c.clean)));
  const content=ai.filter(c=>!isNoise(c,raw));
  const ranked = (content.length?content:ai).map((c,i)=>{
    const clean = cleanAnswer(c.clean) || c.clean.trim();
    let score = c.score * .42;
    const terms = [...new Set(words(clean))];
    const shared = terms.filter(t=>qwords.has(t));
    const families = topics.filter(t=>t.test(clean));
    const covered = ask.map((topic,j)=>shared.some(w=>topic.has(w)) ? j : -1).filter(j=>j>=0);
    score += Math.min(9,shared.reduce((n,w)=>n+(w.length>2?2.4:1.9),0));
    score += Math.min(7,families.length*3.7);
    if (resultMarker.test(clean) || /跑通|暴露出|提升|完成了|通过.{0,8}验收/.test(clean)) score+=4.5;
    if (/\||^#{1,5}\s|(?:CREATE |ALTER |SELECT |DROP )\w+\s/i.test(clean)) score-=7;
    if (!raw && i<4 && !c.isHeading && !fluff.test(clean)) score+=11;
    if (/^(?:但|然而|仍有|不过|风险)/.test(clean) && i<5) score+=1.5;
    if (outcome.test(clean)) score+=4;
    if (i < 6 && outcome.test(clean) && !setup.test(clean) && !fluff.test(clean) && !clean.includes('|')) score+=Math.max(4,13-i*2);
    if (i<7 && /(?:已|跑通|发现|完成).{0,46}\d+\s*\/\s*\d+/.test(clean)) score+=5;
    if (i<8 && /(?:没有|无法|不支持|无需|暂不|不能|未通过).{0,45}(?:版本|支持|提供|相同|同款|项目|判断|证实|启动|设计|研发|开发|方案|证据)/.test(clean)) score+=5;
    if (clean.startsWith('但') && /暴露出|发现|仍有/.test(clean) && i<5)score+=5;
    if (c.offset>c.block.text.length*.79 && c.block.text.length>500 && !outcome.test(clean)) score-=5;
    if (heading.test(clean) && !outcome.test(clean)) score-=18;
    if (setup.test(clean) || /(?:下一阶段|后续如需|请你审阅|待你确认|请审阅|如你需要|请告诉我|你是否批准|意见反馈|在你确认后)/.test(clean)) score-=13;
    if (/^(?:但|如果|若|后续|或者|你可以|当|只要|接下来|是否|能否)/.test(clean) && !outcome.test(clean) && !/暴露出|发现/.test(clean)) score-=4;
    if ((clean.match(/[（(]/g)||[]).length!==(clean.match(/[)）]/g)||[]).length) score-=7;
    if (/^\s*(?:测试|验证|证据|回归|实测|Chrome\s*\d|Node\s*\d|附件|第\s*\d+\s*行)/i.test(clean) &&
      !/测试|数据|验证结果|实测情况|回归/.test(raw)) score-=9;
    if (/^(?:已|新增|修复|改成|改为|取消|保留)|已修复|已彻底修复|已实现/.test(clean) && shared.length) score+=3;
    if (/^(?:是的?|不是|不(?:是|需要|应该|可以)|已(?:完成|确认|经)|可以|没有|不能|确实|无法|暂时|本轮|结论)/.test(clean)) score+=2;
    if (i<4 && !c.isHeading) score+=Math.max(1,4-i);
    if (i===ai.length-1 && resultMarker.test(clean)) score+=1.5;
    if (fluff.test(clean) || /[：:]$/.test(clean)) score-=10;
    if ((c.isHeading && !outcome.test(clean)) || clean.length < 6 || /^\s*(?:\||#{1,6}|[-*]?\s*\[)/.test(clean)) score-=7;
    if (/^(?:文件|验证|测试|检查|参考|备份|路径|附件|文档|作者|阶段|完整性|验收|改动文件|构建)\s*[:：]/.test(clean) && shared.length === 0) score-=6;
    if (/自动化回归|校验和|sha256|(?:[a-z_]+\.(?:mjs|js|md|html|css)\b.*){2}/i.test(clean) && !/回归|校验|哪些文件|测试/.test(raw)) score-=6;
    if(measurement.test(clean))score+=22;
    if(materialResult.test(clean))score+=10;
    if(/已(?:经)?(?:修复|恢复|改为|实现|删除|取消|更新|增加|完成|支持)/.test(clean)&&!caveat.test(clean))score+=11;
    if(/(?:存在关联|呈.{0,5}相关|显著相关)/.test(clean))score+=12;
    if(caveat.test(clean))score+=8;
    if(operational.test(clean)&&!operational.test(raw)&&!measurement.test(clean))score-=8;
    let focus = clean;
    // A final clause often contains the answer after a long setup. Keep it
    // intact when the complete sentence would displace the next question.
    if (clean.length > 68 && !caveat.test(clean) && !measurement.test(clean) && !/^(?:若|如果|一旦|除非|只有)/.test(clean) && !(outcome.test(clean)&&clean.length<=112&&i<4)) {
      const phrases = clean.split(/(?<![0-9])[，；](?![0-9])/u).map(v=>v.trim()).filter(v=>v.length>=8 && v.length<=72 && !/^[和或与及）]/.test(v));
      const rate = p => Number(outcome.test(p))*8 + topics.filter(r=>r.test(p)).length*4 + Number(resultMarker.test(p))*4 +
        shared.filter(w=>p.toLowerCase().includes(w)).length*2 + Number(/跑通|修复|没有|未提供|不支持|尚未|暴露出/.test(p))*4;
      const best = phrases.sort((a,b)=>rate(b)-rate(a))[0];
      if (best && rate(best)>=5 && !/[(（][^（)）]*$/.test(best) && !/^[^(（]*[)）]/.test(best)) focus = best;
    }
    if (/^(?:但|并|另外|同时|然而|因此|目前|我)?(?:逐项)?(?:深挖|复查|再次检查|检查).{0,30}(?:暴露出|发现)\s*\d+/.test(focus))
      focus=focus.replace(/^.{0,43}?(?:暴露出|发现)\s*(?=\d+)/,'发现 ');
    const sub=focus.match(/(?:[，；]|^)([^；，。、]{0,38}(?:没有|无法|尚未|不能|不支持|未在|暂不|不再|已完成)[^，。；]{5,64})[，。；]?$/);
    if(sub && !measurement.test(focus) && !caveat.test(focus.slice(0,-sub[1].length)) && focus.length>86 && sub[1].length>=12 && !/^如果|只有|除非|^(?:若|仅当)|一旦/.test(focus) && sub[1].length<focus.length && !/[（(]/.test(sub[1]))focus=sub[1];
    if(/(?:^在.{1,26}(?:以前|之前|之后|前|后)$|确认授权$|如需|如有需要|^先不急着|^我是|^还是因为|请审阅|请你审阅|只需回复|^我们可以继续|我想先听听|^请给我|请明确)/.test(focus)) score-=12;
    if (focus.length>136 && measurement.test(focus)) {
      const parts=focus.split('，');
      const at=parts.findIndex(p=>measurement.test(p));
      if (at>=0 && !parts.slice(0,at).some(p=>/若(?!干)|如果|预计|建议|假设|目标|尚未|仅限/.test(p))) {
        const end=caveat.test(parts[at+1]||'')?at+2:at+1;
        const result=parts.slice(at,end).join('，');
        if(result.length<=136 && c.block.text.includes(result))focus=result;
      }
    }
    const exact=focus.length>=8 && !c.verbatim.includes(focus) ? c.block.text.indexOf(focus,c.offset) : -1;
    const local=exact>=c.offset && exact<c.offset+c.clean.length && focus.length<=500 ? {offset:exact,verbatim:focus} : {};
    return {...c,...local,clean:focus,score,families,covered};
  });
  // Cover a second question before repeating the first.
  const bestByText=new Map();
  for(const candidate of ranked) {
    const before=bestByText.get(candidate.clean);
    if(!before || before.score<candidate.score) bestByText.set(candidate.clean,candidate);
  }
  const rest=[...bestByText.values()], picked=[], used=new Set(), seen=new Set();
  while(rest.length && picked.length<8){
    let best=-Infinity, at=-1;
    for (let i=0;i<rest.length;i++) {
      const c=rest[i];
      const novelty = c.families.filter(f=>!used.has(f)).length*2 + c.covered.filter(k=>!seen.has(k)).length;
      const penalty = c.families.length && c.families.every(f=>used.has(f)) ? 4 : 0;
      const score=c.score+Math.min(novelty,4)-penalty;
      if (score>best) {best=score;at=i;}
    }
    const c=rest.splice(at,1)[0];
    if (picked.some(p=>p.clean.includes(c.clean)||c.clean.includes(p.clean))) continue;
    if (picked.length && best<1.5) break;
    if (picked.length && c.isHeading && best<9) continue;
    c.families.forEach(f=>used.add(f));
    c.covered.forEach(k=>seen.add(k));
    picked.push({...c,order:picked.length,score:100-picked.length});
  }
  if (picked.length && !picked[0].clean.startsWith('但是')) {
    picked[0].clean=picked[0].clean.replace(/^(?:但|然而|同时|不过|因此|此外|并且|另外|而且|首先)[，,\s]*(?=[\u4e00-\u9fffA-Za-z]{2})/,'');
  }
  return picked;
}

// Rank links against their surrounding text. A word that happens to occur in
// another paragraph is not a source for the displayed sentence.
const generic = new Set([
  '任何 只查 侧边 一个 两个 三个 进行 进入 转为 部分 专门 标签 通用 执行 应用 开始 结束 做到',
  '提炼 提炼出 解决 一下 不到 完全 原因 正式 特定 其中 主要 以后 启动 以上 上述 研发 后续 快速',
  '我想 主动 确认 直接 若干 同时 目前 实测 下来 验收 确实 需要 提供 没有 核心 结论 想要 创建',
  '按照 正常 这个 用户 改变 修改 具体 只要 之前 同意 概念 全部 本机 问题 已经 首先 是否 关系',
  '以及 结果 允许 授权 不能 不得 支持 建议 独立 原来 当前 真实 只有 决定 完成 不用 一直 实际',
  '本次 方式 先前 方案 采用 相关 重要 本身 总览 修复 最终 增加 因为 描述 给出 仍然 可能 接下来',
  '能够 的话 位置 一般 自己 希望 反复 我们 表示 层面 存在 选择 有关 操作 内容 结合 是不是 可以',
  '用于 总结 确定 情况 合理 your and you our the this 不会 基本 预测 预期 文件名 文件 日志',
  '脚本 验证 通过 检查 过程 解释 复查 本轮 觉得 认为 以前 现在 这样 应该 之后 到底 讨论 了解',
  '使用 影响 过去 进一步 如果 同样 大概 对应 对于 会不会 可否 关于 测试 附件 成功 失败 尚未验证 尚未实施',
  '未验证 不支持 未通过 已完成 目前只是 何时 感谢 本地 实际值 事情 为什么 因此 基础 还是 以下 总体 为此 目录',
  '什么时候 何时 几点 多长时间 多少个 还有 什么时间 谁会 据此 究竟 提出 改了 优化了 之前的 多少 这些 那些 那个 一样 判断 沿用 启动后 仅仅 实施 之前 一些 有没有 没问题',
  '有些 最近 全面 个人 感觉 太慢 容易 还有 也能 看到 原因是 只说明 那几个 能否 哪个 哪些 一点 怎么办',
  '另外 告诉 这里 这种 大家 应当 实验结果 说明 没有实施 只是 作为 一定 实现 接受 前后 其他 这些 分别',
  '重点 标题 前面 后面 上面 下面 左侧 右侧 右边 左边 顶部 底部 中间 这边 那边 比较 被拒绝 只能 肯定 确保 绝对 依据 毕竟 所有 本质 就是 反而 根本 起来 当然 现在 详见 示例 为何 具体位置 意见 个用 连个',
  '这个时候 目前为止 应该会 能行 可行 一起 完整 见到 找到 看到 当时 任何 详细 清楚 大家 先做 不等 可能会 如果说 只需要 是因为 普通 发生 具体 实际上 这样子 侧面 单独 什么时候',
  'ai 位置 说的 能够 仍然 拥有 一遍 所谓 感觉能行 想法 既然 办法 也有 完毕 它们 详细说明 列明 各项 重跑任何 纠正 拒绝 额外 至于 说明一下 从来 例如 已知 另外 当中 超过 可见 典型 实际情况 回归检查 既然 目前问题',
  '阶段 本轮 对比 内容 主要内容 功能 验收脚本 测试脚本 正在等待 个人想法 具体方案 主要问题 你们 我们 他们 怎么样 全部落盘 等待 确定 权衡 如下 提出 口头 解决方案 具体步骤',
  '的是 只补 轻快 跳到 选定时 事实 可落地 重点讨论 引用时',
].join(' ').split(' '));
const commonLabel = value => stop.has(value.toLowerCase())||generic.has(value.toLowerCase());
const topic = /(?:对象|服务|表单|证件|退款|申请|费用|提示|标准|效能|依赖|区间|效应量|准确率|命中率|错误率|知识库|摘要|段落|关联|相关性|因果关系|症状|体征|评分|风险|人群|效应|差异|水平|质量|价格|费用|时长|票价|文件名|复盘|检索|搜索|跳转|定位|原文|原句|关键词|附件|剪贴板|复制|撤回|目录|权限|模型|上下文|验证|用例|缓存|对照|失败|误判|错误|备份|回退|回滚|索引|耗时|流程图|连接池|速度|数据|方案|费用|界面|插件|版本|来源|结论|风险|逻辑|问题|回复|信息|时间|报告|算法|判断|对话|需求|清单|变更|限制|窗口|侧栏|工具栏|进度|功能|证据|按钮|输入框|入口|高亮|单测|环境|响应时间|延迟|占用|中位数|指标|上限|下限|数据库|导航|列表|反馈|样本量|请求体|超时|字号|评测|部署|测试|配置|方式|路径|可读性|修复|修正|验收|文件|记录|调整|原因|格式|导出|范围|轮次|标签|阶段|偏差)$/;
const noiseStart=/^(?:目前|主张|这个|以上|本地仅|先|我|你|他|本次|正常|会(?!话|议|员|计)|及|为|请(?!求)|正在|已经|无法|没有|可以|允许|不能|客户需要|从|接着|这个|那些|需要|希望|现在|已经|暂不|下一步|后续|所有|如何|是否|怎么|直接|进行|具体|提供|根据|按照|第[一二三四五六七八九十]|完全|支持|不要|这些|这里|关于|以后|之前|采用|因为|这次|以上|修改了|还是|通过|如果|并未|要是|预计|只是)/;
const technical=/\b[a-zA-Z][a-zA-Z\d_-]*(?:[./-][a-zA-Z\d_+-]+)+\b|\b[A-Z]{2,}(?:\d+)?\b|\b[A-Za-z][A-Za-z\d_-]{2,}\b|(?:\d{1,3}(?:,\d{3})+|\d+)(?:[./]\d+)*\s*(?:%|％|毫秒|微秒|纳秒|分钟|分(?![钟析段类别])|秒|倍|ms|小时|[KMGTP]i?B|轮|岁|页|类偏差|人|样本|例|万元|元|个百分点|mmHg|px|pt|kg|mg|cm|km)(?!\w)|\b\d+(?:\.\d+){2,}\b|\d+\s*\/\s*\d+/gu;
// ICU can split domain compounds like a measurement name into several
// one-character tokens. Recover bounded noun phrases between grammatical
// boundaries, retaining original offsets, case, and spacing around acronyms.
const boundaries=/(?:到底|究竟|快了|慢了|少了|多了|变快|变慢|什么时候|几点|何时|能否|多少|几个|多长时间|先别动|别动|先改|改动了|超过|按照|据此(?:判断|认定)?|判断|点击后|能看到|看到|等待|写成|保持|移到|移入|放到|放在|切换到|无需|已将|改成了|还没|仍需|最终|即可|沿用|改了|加载完|[，。、；：！？;:,.!?()[\]{}「」【】“”"'\/|<>\n]|(?:仅限|只在|进行了|仍需|是不是|有没有|能不能|可不可以|我想要|我希望|我想|我需要|请问|请你|请(?!求)|帮我|了解|涉及|推出|推断|证明|用于|本研究|核对过|一直|预计|降了|涨了|固定到|固定在|验证了|正在|已经|还是|如何|怎么|怎样|为什么|是否|有无|可以|需要|不能|不再|无法|没有|暂未|并未|尚未|未能|不会|基本|支持|使用|采用|仅仅|只是|改成|调整为|改为|达到|加入|添加|加了|换完|修复了?|新增了?|修改了?|实现了?|完成了?|恢复了?|启用了?|提升了?|提高了?|减少了?|增加了?|降低了?|降到|降至|升至|升到|变为|给出|考虑|确定|目前|建议|介于|之间|但是|不过|因为|但|和|与|及|或|并|且|的|了|让|使|对其|将|把|从|由|为|在|吗|呢|是|到|比|已|未))/gu;
const badPhrase=/^(?:那[几一二两三四五六七八九十]+个?|几个|哪[几些]|这[几一二两三四五六七八九十]+个?|据此|究竟|最后|涉及|无需|什么|哪个|哪些|这里|有(?!效|限|线|序)|还|只|都|能|要|做|这|该|它|再|后|当|不|需|就|没|去|更|用(?!户|量|途|例)|上次|验证|预测到|首先|中间|然后|包括|注意|根据|比较|可能|计划|完成)|(?:后|前|过|中|做|要|只|都|就|也|等|上|下|吗|一下|多少|情况|之前|以后|了吗|到底|有无|什么|没有|是否|目前|通过|不会|进行|基本|只是|文件名|而且|能够|那些|也能|仍然|仅供|后能看|按照|需要|写成|移到|打算|使用了)$/;
// Reject scaffolding across all candidate sources, including fallbacks from
// word segmentation and optional model hints. A label may be omitted.
const filler=/(?:(?<!自)我[们的]?|你[们的]?|(?:这|那|哪)一[个轮次]|时(?:降|升|弹出|自动|切换|失效|无法)|既\S{0,4}不|就好|前肯定|左右具体|各项|分别|以下|可直接|这个|那个|这些|那些|毕竟|肯定要|本质上|实际上|只能|就是|也能|就能|才能|还要|应该|不用|究竟|是否|可不可|首先|根据|绝对|再说|能不能|找不到|并没有|并且|也要|怎么样|都能|到底)/u;
const fragment=/^(?:一个|本轮|这次|两[种组条个]|思考|哪一|以丢失|只[有做]|如[果需]|感觉|默认跟随|给|被(?!动)|也|并且|其实|假设|假如|虽然|希望|请先|目前|肯定|分析一下|所有|最后|已经|其中|只能|需要|首先|之后|滚到|放进|详见|然后|同意|等\s|能行|第\s*\d+\s*轮$|端(?:耗时|验证|验收|测试)|主要内容$)|(?:之前肯定|能行|可行|任何|(?:两|一|几)[个组项条]|(?<!耗|超|延|计|定|实|小|临|平|同|用|课|工|时)时|就好|分别|列明|切换到|打开|上就是|有必要|因为|然而|但|可是|虽然|还是|还有|或者|因此|可以|为例|的话|不能|绝|能够|仅仅|问题呢|需要|应该|不得|就会|已经|只能|这样|提出|写成|意思是|为主|到底|希望|大家|以上|之前|以后|会失败|里面|之前的|其中|按照|是不是|几个|记为|想要|不想|仅供|看$|就是)$/u;
const weakLabel=label=>/^(?:左侧|右侧|左边|右边)(?:跳|滚动|点|移|切换)?到(?:左侧|右侧|左边|右边)$/.test(label)||commonLabel(label)||noiseStart.test(label)||filler.test(label)||fragment.test(label);
const breakPhrases=/(?:也能|依赖(?=其他|外部|第三方)|不管|打开(?=多|单|导出|设置|详情|窗口|文件)|弹出|移动到|不再依赖|始终|用户(?=打开)|能否|被拒绝|升级后|明显|(?:导出|保存)在|仅限于|分别|(?:执行|输出)结果是|各自|(?:点击|选中|关闭|定位|滚动|展开)时|也需要|时(?=不要|自动|弹出|工具栏|降低|重新|失效|始终|无法|需要)|(?<!显)显示(?=复盘|导航|侧栏|模型)|原则上|拒绝后|符合|检查(?=研究|权限)|保留(?=关键|上周|原句)|移除|仅仅|再做|调用前|又能|按一下|并且|如果说|这(?:个|种)|那(?:个|种)|为什么|绝对|给出|提出|要先|能保留|始终|放进|只要|确保|我们|实际是|还是|就算|能做|能否|移至|主要是|举例|别把|强制|先把|调用了|滚到|查看(?:了)?|单独保存|时也|时会|建议先|大概|下面是|例如|会导致|有没有|不建议|并没有|现在|到底|特别是|每次|(?:创建|做|开发)(?:一|两)个|修改了?|具体的|说明了?|的话|如何|总结(?=当前)|能不能|需要|希望|重新设置|取决于|区分|尽量|额外调用|阻塞|点击|推荐|保留(?=原始|可逆|现有)|怎么|我想要|只是|都能|就能|要不要|应该|更新了?|选[择用](?=流程|模块)|较早|不用|禁止|默认不|尚未|建议|(?:^|，)想要)/gu;
function phraseSpans(text,min=3,segments) {
  // Grammatical particles are often part of a noun (并发、请求、比例).
  // Split a single Han character only if it is also a standalone word.
  const independent=new Set();
  for (const part of segments||segmenter.segment(text)) {
    if(part.segment.length===1)independent.add(part.index);
  }
  const out=[];
  let start=0;
  const take=end=>{
    const phrase=text.slice(start,end).trim().replace(/^(?:加(?=联合索引|缓存|索引)|当前(?=上下文|会话)|跑通|加上|再次|完成了|优化了|避免|跳到|详细看|切换到|核对|暂缓|区分|纠正|代替|执行一次|只看)/,'')
      .replace(/(?:以后|之后|以前|之前|后|前|仍|呈|也|尚|已)$/,'').trim();
    if (/[这那][几一二两三四五六七八九十]+(?:个|项|条)|(?:后能|能看|究竟|写成|有几个|多少个)/.test(phrase))return;
    if (phrase.length<min || phrase.length>11 || !/\p{Script=Han}/u.test(phrase) ||
        !/^[\p{L}\p{Nd} -]+$/u.test(phrase) || /^\d/.test(phrase) ||
        weakLabel(phrase) || badPhrase.test(phrase)) return;
    const at=text.indexOf(phrase,start);
    if (/^\.(?:mjs|js|css|py|md|json|html|log|ts|csv|txt)\b/i.test(text.slice(at+phrase.length)))return;
    out.push({phrase,at});
  };
  const cuts=[...text.matchAll(boundaries),...text.matchAll(breakPhrases),...text.matchAll(/第\s*[\d０-９]+\s*[轮页]|存为|保存为/gu)]
      .sort((a,b)=>a.index-b.index||b[0].length-a[0].length);
  for (const m of cuts) {
    if(m.index<start)continue;
    if(m[0]==='到' && text[m.index-1]==='端' && text[m.index+1]==='端')continue;
    if(m[0]==='时' && /[耗超延计定实小临平同用课工]/u.test(text[m.index-1]||''))continue;
    if(m[0].length===1 && /\p{Script=Han}/u.test(m[0]) && !independent.has(m.index))continue;
    take(m.index);start=m.index+m[0].length;
  }
  take(text.length);
  return out;
}
// Prefer a complete before/after measurement to an isolated numeric token.
// The numeric form preserves string length, so full-width and signed values
// keep their original offsets in the actual summary and its source.
// Bounded whitespace and non-overlapping segment quantifiers prevent ReDoS on pathological logs.
const quantity=String.raw`[+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:[ \t]{0,3}(?:%|％|万元|美元|元|倍|微秒|纳秒|毫秒|分钟|分|小时|秒|ms|s|项|个(?:百分点)?|次|天|轮|页|岁|人|样本|例|mmHg|px|pt|kg|mg|cm|km|[kmgtp]i?b))?`;
const changeRange=new RegExp(quantity+String.raw`[ \t]{0,4}(?:(?:升|降|增|减|回升|上升|下降|下调|调低|调高|上调|降低|缩短|减少|延长|提升|增加|提高|扩大|收窄|回落|调|增长|减小|压缩|优化|调整|改善|变更|更改|改)(?:至|到|为)|→|->|到|至)[ \t]{0,4}`+quantity,'giu');
// Protect whole identifiers and paths before ranking individual words. Use
// literal offsets so a blocked path never suppresses the same term elsewhere.
const localFile=/(?:[\p{L}\d_+-]{1,64}(?:\.[\p{L}\d_+-]{1,32}){0,4}[\\\/]){0,10}[\p{L}\d_+-]{1,64}(?:\.[\p{L}\d_+-]{1,32}){0,4}\.(?:tsv|csv|docx?|xlsx?|pptx?|pdf|patch|diff|mjs|cjs|tsx?|jsx?|py|jsonl?|yaml|yml|md|css|html|lock|log|txt|env|zip|svg|png|jpe?g|webp|sh|command)\b/giu;
const skipSpan=/(?:https?|file|plugin):\/\/[^\s，。；、）)]{1,512}|(?:\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b|\b(?=[a-f\d]{0,63}\d)(?=[a-f\d]{0,63}[a-f])[a-f\d]{8,64}\b)|(?:^|(?<![\w.]))(?:[A-Za-z]:\\|[.~]?[\/\\]|[\w-]{1,64}[\/\\])[\w.+@~-]{1,128}(?:[\/\\][\w.+@~-]{1,128}){0,12}|\b[\w-]{1,64}(?:\.[\w-]{1,32}){0,4}\.(?:mjs|cjs|jsx?|tsx?|css|html|py|md|jsonl?|log|txt|sh|zsh|swift|java|yml|yaml|go|cpp|patch|diff|command|lock|env|zip|png|jpe?g|svg)\b|\[(?:已隐藏[^\]]{0,64}|本机路径|联系方式)\]/giu;
const versionToken=/(?<![\w.])v?\d+(?:\.\d+){2,}(?:-[a-z\d-]+(?:\.[a-z\d-]+)*)?(?:\+[a-z\d-]+(?:\.[a-z\d-]+)*)?(?![\w]|\.\d)/giu;
const sequenceToken=/(?:\d+(?:\.\d+)?\s*(?:→|->)\s*){2,}(?:\d+(?:\.\d+)?|…|\.{3})/gu;
function protectedTerms(text,numeric=numericForm(text)) {
  const spans=[];
  const collect=(m,version=false)=>spans.push({start:m.index,end:m.index+m[0].length,version});
  // Only skip a scan when a required character is absent. Paths use the
  // literal source, whereas versions and arrows may use full-width forms.
  if(/[第<]/.test(numeric))for(const m of numeric.matchAll(/第\s*\d+\s*[轮页]|<\/?[a-z][a-z\d:-]*(?:\s[^<>]{0,180})?\s*\/?>/giu))collect(m);
  if(/[.\/\\[]|[a-f\d]{8}/iu.test(text))for(const m of text.matchAll(skipSpan))collect(m);
  if(text.includes('.'))for(const m of text.matchAll(localFile))collect(m);
  if(numeric.includes('→')||numeric.includes('->'))for(const m of numeric.matchAll(sequenceToken))collect(m);
  if(numeric.includes('.'))for(const m of numeric.matchAll(versionToken))collect(m,true);
  return spans;
}
const splitsTerm=(spans,at,end)=>spans.some(s=>s.start<end&&at<s.end&&(!s.version||at!==s.start||end!==s.end));
function contextStrength(text,offset,label,q) {
  // Compare neighbouring characters on both sides of this precise occurrence.
  const term=normalize(label);
  if(!term) return 0;
  const head=normalize(text.slice(0,offset)).slice(-12);
  const tail=normalize(text.slice(offset+label.length)).slice(0,12);
  if(splitsNumber(term,head,tail))return 0;
  let best=0;
  for(let pos=q.indexOf(term);pos!==-1;pos=q.indexOf(term,pos+1)){
    if(splitsNumber(term,q.slice(Math.max(0,pos-3),pos),q.slice(pos+term.length,pos+term.length+5)))continue;
    let l=0,r=0;
    while(l<head.length && pos>l && head[head.length-l-1]===q[pos-l-1])l++;
    while(r<tail.length && tail[r]===q[pos+term.length+r])r++;
    best=Math.max(best,term.length+l+r);
  }
  return best;
}
export function sourceLabels(text,anchors,preferred=[]) {
  if(!text||!anchors?.length) return [];
  const segments=[...segmenter.segment(text)].filter(v=>v.isWordLike), candidates=[];
  const phrases=phraseSpans(text,3,segments);
  const numeric=numericForm(text), summary=normalize(text);
  const spans=protectedTerms(text,numeric);
  const metrics=[...numeric.matchAll(changeRange)].filter(m=>!splitsTerm(spans,m.index,m.index+m[0].trimEnd().length));
  for(const [index,anchor] of anchors.entries()) {
    if(!anchor?.exactQuote)continue;
    const quote=anchor.exactQuote, q=quote===text?summary:normalize(quote);
    const original=quote===text?spans:protectedTerms(quote);
    const add=(label,at,rank,modelKey=false)=>{
      if(!label||label.length<2||label.length>26||at<0||text.slice(at,at+label.length)!==label) return;
      if(!modelKey && !quote.includes(label))return;
      if(splitsTerm(spans,at,at+label.length)||weakLabel(label)||/^(?:据此|究竟|那[几一二两三四五六七八九十]+个)/.test(label)||/^(?:核心结论|最终结论|主要结论|验证结果|只有进度|当前对话|这一问|相关内容|那个问题|具体位置)$/.test(label))return;
      if(original.length&&quote!==text) {
        let pos=quote.indexOf(label);
        if(pos<0&&original.some(s=>normalize(quote.slice(s.start,s.end)).includes(normalize(label))))return;
        if(pos>=0) {
          while(pos>=0&&splitsTerm(original,pos,pos+label.length))pos=quote.indexOf(label,pos+1);
          if(pos<0)return;
        }
      }
      if(/^(?:px|pt|mmHg|kg|mg|cm|km|ms|[kmgpt]i?b)$/i.test(label) && /\d\s*$/.test(text.slice(0,at)))return;
      const overlap=contextStrength(text,at,label,q);
      if(!modelKey && overlap<Math.min(6,summary.length,q.length) &&
          !(label.length>=3 && overlap>=label.length && rank>=20 && text.indexOf(label)===text.lastIndexOf(label)) &&
          !(label.length>=3 && overlap>=label.length && /[a-zA-Z0-9]/.test(label) && text.indexOf(label)===text.lastIndexOf(label)))return;
      if(!overlap)return;
      candidates.push({anchor,index,label,start:at,score:rank+Math.min(17,overlap)*.36-index*.18});
    };
    // A supplied key is a hint, never authority to link to an unrelated quote.
    // Remap swapped keys only when a single source contains that phrase.
    for(const value of preferred) {
      const hint=cleanWord(String(value||''));
      if(!hint || !normalize(hint))continue;
      const owners=anchors.filter(a=>normalize(a.exactQuote).includes(normalize(hint)));
      if(owners.length!==1 || owners[0]!==anchor)continue;
      for(let at=text.indexOf(hint);at>=0;at=text.indexOf(hint,at+hint.length))add(hint,at,60,true);
    }
    for (const {phrase,at} of phrases) {
      const grade=topic.test(phrase) || /[A-Z]{2}/.test(phrase) ? 24 : 19;
      add(phrase,at,grade-Math.abs(phrase.length-5)*0.5);
    }
    for(const s of spans)if(s.version)add(text.slice(s.start,s.end),s.start,25);
    for (const m of metrics) {
      const label=text.slice(m.index,m.index+m[0].trimEnd().length);
      add(label,m.index,29);
    }
    for(const m of numeric.matchAll(technical)){
      let start=m.index;
      if(/^\d/.test(m[0])){
        if(/[.．]/.test(text[start-1]||''))start--;
        if(/[+＋−－–—-]/.test(text[start-1]||''))start--;
      }
      const w=text.slice(start,m.index+m[0].length);
      add(w,start,/[.\/%％\u4e00-\u9fff]/.test(w)?19:/(?:\d|[A-Z])/.test(w)?14:9);
    }
    for(let i=0;i<segments.length;i++){
      const {segment:w,index:pos}=segments[i];
      if(w.length<2||!quote.includes(w)||/^(?:AI|之[前后]|一[些种个]|只[有能]|以上|全部|原本|未曾|本地|当时|是在|要是)$/i.test(w)||commonLabel(w)||/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(w))continue;
      const single=topic.test(w);
      add(w,pos,6+Math.min(5,w.length)+(single?6:0));
      const next=segments[i+1];
      if(!next || next.index!==pos+w.length || next.segment.length<2)continue;
      const pair=w+next.segment;
      if(pair.length>10 || !quote.includes(pair) || /的|其中|逐字|那个|应该|当前|主要|提供|这样|正常|已经|时候/.test(pair))continue;
      if(topic.test(pair) && !badPhrase.test(pair) && !/^(?:方案|顾虑|实际|验收|问题|以后|全部|结果|做到|仅仅|重要|需要|解决|使用|这类|独立|正确|具体|这次|其中|直接)/.test(pair)) add(pair,pos,18);
      else if(!commonLabel(next.segment)&&/^[A-Z0-9_-]+$/.test(next.segment))add(pair,pos,16);
    }
  }
  const links=[],used=new Set();
  const limit=text.length<=46&&!metrics.length?2:text.length<=155?3:5;
  for(const c of candidates.sort((a,b)=>b.score-a.score||a.index-b.index||a.start-b.start)) {
    if(used.has(c.index))continue;
    if(links.some(item=>item.anchor===c.anchor) && c.score<23)continue;
    if(links.some(item=>item.label===c.label ||
      (!( /\d/.test(item.label) && /\d/.test(c.label) ) && (item.label.includes(c.label)||c.label.includes(item.label))) ||
      item.start<c.start+c.label.length+1&&item.start+item.label.length+1>c.start))continue;
    const {start,label,anchor}=c;
    links.push({start,label,anchor});
    if(c.score>=60 || links.filter(item=>item.anchor===anchor).length>=(metrics.length?3:2))used.add(c.index);
    if(links.length>=limit)break;
  }
  return links.sort((a,b)=>a.start-b.start);
}
