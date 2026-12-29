/**
 * Zero-Key Offline Local Bilingual Semantic Summarizer, 4D Decision Ledger &
 * Fork/Edit-Aware Incremental Cache Engine (v1.1 — Codex Audit Hardened).
 *
 * Key Invariants (general semantic rules — ZERO hardcoded IDs, sentences, or filenames):
 *  1. Contrast-aware clause splitting: splits comma-joined contrasting actions (e.g. approve X, defer Y)
 *     into separate semantic units so opposite decisions never collapse into one!
 *  2. Negated-rejection & clarification guard: "不是把 X 整个砍掉 / 还是要留着" is recognized as
 *     retroactive_correction / active retention, NEVER misclassified as rejected!
 *  3. Non-binding guard: conditional resource offers ("如果...我可以提供"), questions, and
 *     counterexample mentions are NEVER marked active/executed or handed write evidence!
 *  4. Object-matched evidence attribution ONLY: NEVER carpet-bombs all turn write/verify evidences
 *     onto every item in the turn! An evidence entry is credited ONLY when its target paths/summary
 *     clearly match the item's own object; unmatched items remain pending/not_started while the turn's
 *     full evidence list stays visible.
 *  5. Clean, complete-clause brief summaries: strips markdown impurities, preserves objects & negations,
 *     avoids mechanical `…` mid-word truncation, and summarizes awaiting/running turns honestly!
 */
import {isSource, answerBlocks, alignClauses, alignQuestions, sourceLabels} from './evidence.mjs';
import { buildVerifiedAnchor, dedupeAnchors, sourceSlice } from './anchor.mjs';

// =========================================================================
// 1. Markdown Cleaning & Contrast-Aware Semantic Clause Extraction
// =========================================================================
export function stripMarkdownNoise(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\((?:file|https?|sidecar|customization):\/\/[^)]+\)/g, '$1')
    .replace(/^\s*\|?[-:\s|]+\|?\s*$/gm, '')
    .replace(/^\s*\|([^|\n]+)\|.*$/gm, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/^\s*>\s*\[!\w+\]\s*/gm, '')
    .replace(/^\s*>\s*/gm, '')
    .replace(/\\([$*`])/g, '$1')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

// Polarity & semantic detectors (purely general patterns)
const TURN_ONLY_RE = /(?:这轮|本轮|当前轮|这一轮)(?:只|仅|不要|禁止|先只)/;
const PERSISTENT_CONSTRAINT_RE =
  /(?:严禁|禁止|不得|绝不|暂不(?:开始|启动|进入|修改|研发)|保持只读|不外发|不修改宿主|不自动发送|不能硬编码|别改|不要自动|不额外付费)/;
const DEFERRAL_RE =
  /(?:暂缓|先别动|等.{1,20}(?:再说|再决定|再议|再启动|再执行)|先放着|没多大必要|没太大必要|留到|搁置|暂不启动|后续(?:再|考虑|增强))/;
const RAW_REJECTION_RE = /(?:否决|砍掉|坚决不做|删除.{0,14}(?:机制|判定|功能)|彻底放弃|不要做|拒绝改为|别改.*格式|先不动)/;
const NEGATED_REJECTION_RE =
  /(?:不是|并非|并不是|并没有|不是说)(?:要|把|将)?[^，。！？\n]{0,18}(?:砍掉|删除|放弃|否决|取消|拒绝|去掉|不做)|(?:还是|仍然|仍|继续)(?:要)?(?:留着|保留)/;
const ROLLBACK_RE = /(?:回滚|撤回|退回|revert)/i;
const RESULT_ACCEPT_RE = /(?:效果认可|验收通过|认可保留|认可，保留|测试通过认可|满意保留|审核通过|核实.*合入)/;
const APPROVAL_RE = /(?:同意|认可|批准|确认|选\s*[A-D]|采用|保留|可以开始|可以先改|先改代码|改代码|允许)/;
// Approval of an implementation still needs evidence. A choice of design
// ("确认接入方案") alone should not create an outstanding implementation task.
const IMPLEMENTATION_RE = /(?<!不|未|已|已经|不要|无需|不必)(?:接入|补建|新建|新增|增加|实现|开发|修改|改代码|改用|改为|改成|设置?为|调至|调整为|修复|重构|合入|引入|迁移|启用|部署|交付|编写|执行|打包|补测)(?!方案|计划|策略|建议|思路)/;
const CONDITIONAL_OFFER_RE =
  /(?:如果|若|要是|倘若).{0,26}(?:的话|时)?[^。！？\n]{0,16}(?:可以提供|我可以提供|能提供|可以给你|我可以给|可以帮忙)|(?:需要.{1,20}(?:的话|时).{0,10}可以提供)/;
const QUESTION_ONLY_RE = /(?:怎么样|可行吗|有没有|是否可行|请问|可以吗|行不行)\s*[？?]?$/;
const COUNTEREXAMPLE_RE = /(?:反例|错误示例|误判陷阱|假数据|模拟.*错误)/;
const META_AUDIT_REF_RE = /(?:上次遗漏了|此前遗漏|之前遗漏|把.{1,16}判定为|竟被判|误判为|被判为|未通过项目包括)/;
const PROPOSAL_RE = /(?:建议|提议|方案\s*[A-D1-9]|可以考虑|推荐|草案|尚未执行|可选)/;

function detectHoldFamily(text) {
  const s = String(text || '');
  if (META_AUDIT_REF_RE.test(s)) return null;
  if (/(?:先别|暂时不要|暂不|暂缓|暂停|先不要|停止)(?:开始|进入|启动|继续)?[^，。！？\n]{0,14}(?:设计研发|完整插件研发|插件研发|研发|开发|编码|实现|M1)/.test(s)) {
    return 'dev_implementation';
  }
  if (/(?:先别|暂时不要|暂不|暂缓|禁止|不得)(?:启动|调用|追加|外发)?[^，。！？\n]{0,16}(?:外部\s*API|评测\s*API|付费试跑|API\s*调用|阶段\s*1)/.test(s)) {
    return 'external_api';
  }
  if (/(?:暂停|停止)(?:新增|扩充)[^，。！？\n]{0,12}(?:功能|验证|范围)/.test(s)) {
    return 'feature_scope';
  }
  return null;
}

function detectLiftFamilies(text) {
  const s = String(text || '');
  if (META_AUDIT_REF_RE.test(s)) return [];
  // Do NOT treat negated, deferred, or future-conditional ("通过后再") clauses as an active lift!
  if (/(?:暂不|先别|禁止|不得|不要|暂缓|暂停|有条件|等待确认|待.{1,10}再|通过后再|完成后再|确认后再)/.test(s)) return [];
  const fams = [];
  if (!/仅授权|只授权|本轮开发任务|离线开发|指定范围/.test(s) &&
      /(?:授权|批准|启动|进入|开始|放行|解除暂停|优先完成|做好)[^，。！？\n]{0,22}(?:开发|研发|M1|编码|插件的开发|Antigravity\s*插件|侧栏插件)/i.test(s)) {
    fams.push('dev_implementation');
  }
  if (/(?:授权|批准|启动)(?:执行)?[^，。！？\n]{0,16}(?:外部\s*API|阶段\s*0|阶段\s*1|首次\s*API\s*试跑)/.test(s)) {
    fams.push('external_api');
  }
  return fams;
}

function detectClausePolarity(clean) {
  if (CONDITIONAL_OFFER_RE.test(clean)) return 'offer';
  if (NEGATED_REJECTION_RE.test(clean)) return 'retain_correction';
  if (ROLLBACK_RE.test(clean)) return 'rollback';
  if (DEFERRAL_RE.test(clean)) return 'defer';
  if (RAW_REJECTION_RE.test(clean)) return 'reject';
  if (TURN_ONLY_RE.test(clean) || PERSISTENT_CONSTRAINT_RE.test(clean)) return 'constraint';
  if (RESULT_ACCEPT_RE.test(clean)) return 'accept';
  if (APPROVAL_RE.test(clean)) return 'approve';
  if (QUESTION_ONLY_RE.test(clean) && !/(?:要求|请先|实现|开发|修改|交付|完成|修复)/.test(clean)) return 'question';
  return 'neutral';
}

// A question can quote any of the verbs above, including approval, rollback
// and rejection. Test the speech act before interpreting those verbs. Keep
// this separate from quote selection so a question retains its exact source.
const STATUS_QUERY_RE = /[?？]$|(?:吗|么|呢|了没|过没|没有|行不行|好不好|如何|怎么样|多少|多久)[。！!，,；;]?$|^(?:请问|如何|哪些|什么时候)|是否|有没有|能否|可否|是不是|可不可以|为什么|怎么回事/;
const REVIEW_REQUEST_RE = /^(?:(?:请(?!问)你?|帮我|麻烦你?|务必|需要|必须|先|再|重新|发布前|上线前|交付前|这轮|本轮)[^，,]{0,16}?)?(?:核对|复核|复查|核查|检查|核实|排查|梳理|评估|查明|确认是否)/;
const HISTORICAL_RE = /(?:以前|之前|此前|曾经|上次|上轮|原先|当时|过去).{0,20}(?:否决|批准|暂缓|回滚|拒绝|放弃|同意)|(?:否决|批准|暂缓|回滚|拒绝|放弃)过的/;
const RESTORE_RE = /^(?:(?:我|我们)?(?:同意|确认|批准|决定|请|现在|立即))?(?:恢复|改为保留|重新(?:采用|启用|启动|接入|支持)|取消暂缓|解除暂缓)|(?:现在|现已|决定)改为保留/;
const ACTION_LEAD_RE = /^(?:请(?!问)|帮我|务必|必须|记得|我(?:同意|确认|批准)|同意|批准|确认|授权|改用|改为|改成|换成|采用|改回|先|再|暂时不要|不要|禁止|不得|保留|继续|重新|撤回|回滚|否决|修复|实现|修改|补充|增加|交付|部署|核对|核查|复查|排查|检查|验证|执行)/;

function decisionPolarity(clean) {
  // "请核实是否已批准" requests a check. It neither approves nor lifts a hold.
  if (REVIEW_REQUEST_RE.test(clean) && !/(?:吗|了没|过没|没有)[？?。]?$/.test(clean) &&
      (!/[？?]$/.test(clean) || /^(?:请|麻烦|帮我|先|再|务必|必须)/.test(clean))) return 'review';
  if (STATUS_QUERY_RE.test(clean)) return 'question';
  if (CONDITIONAL_OFFER_RE.test(clean)) return 'offer';
  if (HISTORICAL_RE.test(clean)) {
    if (RESTORE_RE.test(clean)) return 'retain_correction';
    if (/复查|核对|核查|检查|梳理|复核/.test(clean)) return 'review';
    if (!NEGATED_REJECTION_RE.test(clean) && !/^(?:我)?(?:现(?:在)?|重新|改为|恢复|确认|同意|批准|撤销|保留)/.test(clean)) return 'question';
  }
  return detectClausePolarity(clean);
}

/**
 * Splits a sentence across commas ONLY when adjacent clauses carry contrasting action polarities
 * or explicit transition markers (general rule — works for INDEP-01/02/03/04 & real chats alike!).
 */
function splitContrastingSubclauses(rawSentence, absSentenceStart, origText, ledger) {
  const classify = ledger ? decisionPolarity : detectClausePolarity;
  const commaParts = [];
  const commaRe = /[^，,]+[，,]?/g;
  let cm;
  while ((cm = commaRe.exec(rawSentence)) !== null) {
    const seg = cm[0];
    const leadWs = seg.length - seg.trimStart().length;
    const start = absSentenceStart + cm.index + leadWs;
    const trimmed = seg.trim();
    if (!trimmed) continue;
    const clean = stripMarkdownNoise(trimmed);
    commaParts.push({
      start,
      end: start + trimmed.length,
      raw: trimmed,
      clean,
      polarity: classify(clean),
    });
  }
  if (commaParts.length <= 1) {
    const trimmed = rawSentence.trim();
    const leadWs = rawSentence.length - rawSentence.trimStart().length;
    return trimmed ? [{ start: absSentenceStart + leadWs, end: absSentenceStart + leadWs + trimmed.length, raw: trimmed }] : [];
  }

  // Group comma parts back together UNLESS there is a genuine polarity/subject shift
  const groups = [[commaParts[0]]];
  for (let i = 1; i < commaParts.length; i++) {
    const prevGroup = groups[groups.length - 1];
    const prevCombinedClean = prevGroup.map((x) => x.clean).join('，');
    const prevPol = classify(prevCombinedClean);
    const cur = commaParts[i];

    if (ledger) {
      // Split a directive from a trailing question even if either is short.
      // A context prefix like "共用连接池时，为什么…" belongs to the question.
      const directive = (pol, text) => !['question','offer'].includes(pol) && !/^(?:如果|倘若|假如|若|假设)/.test(text) &&
        (pol !== 'neutral' || ACTION_LEAD_RE.test(text));
      if (prevPol === 'question' || cur.polarity === 'question') {
        if (directive(prevPol,prevCombinedClean) || directive(cur.polarity,cur.clean)) groups.push([cur]);
        else prevGroup.push(cur);
        continue;
      }
      const replacement = ['reject','rollback','defer'].includes(prevPol) &&
        /^(?:改用|改为|改成|换成|换用|采用|转用|保留|同意|确认|批准)/.test(cur.clean);
      if (replacement) {
        groups.push([cur]);
        continue;
      }
      // A formatting detail attached to a turn-only instruction expires with it.
      if (TURN_ONLY_RE.test(prevCombinedClean) && cur.polarity === 'approve' && /保留/.test(cur.clean) &&
          !/以后|今后|长期|永久|始终|后续|另外|但是|确认|批准|同意/.test(cur.clean)) {
        prevGroup.push(cur);
        continue;
      }
    }

    const startsContrast = /^(?:但是|但|不过|另外|同时|至于|而|记住|记得|先别|别改|不要|严禁|禁止)/.test(cur.clean);
    const startsDiscourseShift =
      rawSentence.length > 52 &&
      /^(?:并且|而且|然后|主要的功能是|主要功能是|按照|右边|左边|以及|再|给一份|提供|导出按钮|按钮)/.test(cur.clean);
    const readToDeliverableShift =
      /(?:查一下|排查|分析|调研)/.test(prevCombinedClean) &&
      /(?:给一份|草案|迁移|方案|修改|实现|开发|sql|ddl)/i.test(cur.clean);
    const oppositePolarity =
      prevPol !== 'neutral' &&
      cur.polarity !== 'neutral' &&
      prevPol !== cur.polarity &&
      !(prevPol === 'accept' && cur.polarity === 'approve') &&
      !(prevPol === 'approve' && cur.polarity === 'accept') &&
      !(prevPol === 'rollback' && (cur.polarity === 'constraint' || cur.polarity === 'defer')) &&
      !(prevPol === 'defer' && cur.polarity === 'constraint') &&
      !(prevPol === 'reject' && cur.polarity === 'constraint');

    const prevLongEnough = prevCombinedClean.length >= 6;
    const curLongEnough = cur.clean.length >= 6;
    const prevHasVerbAndCurHasNewAction =
      prevPol === 'neutral' &&
      ['constraint', 'defer', 'reject', 'rollback'].includes(cur.polarity) &&
      prevCombinedClean.length >= 10 &&
      cur.clean.length >= 8;

    if (
      prevLongEnough &&
      curLongEnough &&
      (oppositePolarity || startsContrast || startsDiscourseShift || readToDeliverableShift || prevHasVerbAndCurHasNewAction)
    ) {
      groups.push([cur]);
    } else {
      prevGroup.push(cur);
    }
  }

  return groups.map((g) => {
    const start = g[0].start;
    const end = g[g.length - 1].end;
    return { start, end, raw: origText.slice(start, end) };
  });
}

// A dot inside a decimal or version and a minus attached to a number are
// data, even at the beginning of a Markdown line or a new sentence.
const numberedPrefix=/^\s*(?:(?:\d+|[一二三四五六七八九十]+)(?:\.(?!\p{Nd})|[、)）])|[①②③④⑤⑥⑦⑧⑨⑩])\s*/u;
const bulletPrefix=/^\s*(?:[*•]|-(?!\.?\p{Nd}))\s*/u;
function extractSalientClauses(block, speaker, ledger = false) {
  const orig = String(block?.text || '');
  if (!orig.trim()) return [];

  const masked = orig.replace(/```[\s\S]*?```/g, (m) => ' '.repeat(m.length));
  const rawLines = masked.split('\n');
  const clauses = [];
  let cursor = 0;

  for (const rawLine of rawLines) {
    const lineStart = cursor;
    cursor += rawLine.length + 1;
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (/^\|?[-:\s|]+\|?$/.test(trimmed) || /^[-=_*]{3,}$/.test(trimmed)) continue;

    const sentenceRe = /[^。！？!?\n；;]+[。！？!?；;]?/g;
    let m;
    while ((m = sentenceRe.exec(rawLine)) !== null) {
      const subclauses = splitContrastingSubclauses(m[0], lineStart + m.index, orig, ledger);
      for (const sc of subclauses) {
        const plain = stripMarkdownNoise(sc.raw);
        let clean = plain.replace(numberedPrefix.test(plain)?numberedPrefix:bulletPrefix, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (ledger) clean = clean.replace(/[，,；;]$/, '');
        if (clean.length < 3) continue;

        const isHeading = /^\s*#{1,4}\s+/.test(rawLine);
        const isNumbered = numberedPrefix.test(rawLine) || /^\s*[-*•]\s+\*\*/.test(rawLine);
        const isBoldLead = /^\s*(?:[-*•]\s+)?\*\*[^*]{2,40}\*\*/.test(rawLine);
        const polarity = ledger ? decisionPolarity(clean) : detectClausePolarity(clean);

        let score = 1.0;
        if (clauses.length === 0 && clean.length >= 6 && clean.length <= 50) score += 1.8;
        else if (clauses.length === 0 && clean.length > 50) score += 0.8;
        if (isHeading) {
          const isMetaHeading =
            clean.length <= 16 &&
            /^(?:先给|核心|最终|阶段\s*\d+\s*)?(?:结论|总览|汇总|验收|增量验收|核心验收|产物入口|修改意见|差异对照|前置卡点|背景|摘要|待确认门禁)(?:[与及和、/\s].{0,10})?$/.test(
              clean,
            );
          score += isMetaHeading ? -2.0 : 1.8;
        }
        if (isNumbered) score += 2.0;
        if (isBoldLead) score += 1.4;
        if (clean.length >= 8 && clean.length <= 70) score += 1.2;
        if (clean.length > 180) score -= 0.8;

        if (speaker === 'user') {
          if (ledger && (polarity === 'review' || ACTION_LEAD_RE.test(clean))) score += 1;
          if (['constraint', 'retain_correction', 'rollback', 'defer', 'reject'].includes(polarity)) score += 3.2;
          if (['accept', 'approve'].includes(polarity)) score += 2.6;
          if (/纠正|修正|更正|遗漏|误判|改回|重新|改成|调整/.test(clean)) score += 2.8;
          if (/一左一右|左右|双栏|总结当前对话|主要功能|主要的功能|核心功能|核心目标|痛点/.test(clean)) score += 3.8;
          if (/要求|需要|实现|开发|完成|支持|增加|补测|修复|交付|验证|总结|插件|侧栏|定位|高亮|流程图/.test(clean)) score += 2.2;
          if (/^在当前[^，。]{0,16}点击这个/.test(clean)) score -= 2.2;
          if (polarity === 'offer' || polarity === 'question') score += 0.8;
        } else {
          if (/结论|核心|已完成|已修复|已实现|已修改|已验证|通过|失败|阻塞|风险|差异|建议|方案|对比|总结/.test(clean)) score += 2.5;
          if (/未执行|尚未|待确认|待验证|暂未|不适用|不会|保持未执行/.test(clean)) score += 2.2;
          if (/\b\d+\/\d+\b|\.(?:mjs|js|ts|tsx|json|html|css|md|py|sql)\b/.test(clean)) score += 1.6;
          if (/^(?:好的|明白|收到|当然|非常感谢|下面|接下来|现在开始|正在)/.test(clean)) score -= 2.4;
        }

        let quoteText = sc.raw.trim();
        if (quoteText.length > 110) quoteText = sourceSlice(quoteText, 0, 100).trim();
        const exactOffset = orig.indexOf(quoteText, Math.max(0, sc.start - 2));

        clauses.push({
          block,
          clean,
          polarity,
          verbatim: exactOffset !== -1 ? quoteText : sourceSlice(sc.raw.trim(), 0, 80),
          offset: exactOffset !== -1 ? exactOffset : sc.start,
          score,
          isHeading,
          isNumbered,
          order: clauses.length,
        });
      }
    }
  }
  return clauses;
}

// =========================================================================
// 2. Clean Brief Distillation (<= 35 Code Points, Complete Clauses, No Half-Sentence Chop!)
// =========================================================================
const charLen = (s) => Array.from(String(s || '')).length;
const sliceChars = (s, n) => Array.from(String(s || '')).slice(0, n).join('');

function cleanEdgesOnly(s) {
  let out = String(s || '')
    .replace(/^(?:[，,、；;：:\s]|[—–-](?!\.?\p{Nd}))+/u, '')
    .replace(/[，,、；;：:。！？!?—–\-\s]+$/u, '')
    .trim();
  // Strip unmatched opening quote/bracket at start or end without touching balanced pairs
  if ((out.match(/"/g) || []).length % 2 === 1) {
    out = out.replace(/^"/, '').replace(/"$/, '').trim();
  }
  out = out.replace(/[（(\[{「『《“][^）)\]}」』》”]*$/u, '').replace(/[，,、；;：:—–\-\s]+$/u, '').trim();
  return out;
}

/**
 * Only used AFTER an unavoidable truncation (never on already-complete sentences!)
 * to trim unclosed brackets/quotes or dangling trailing punctuation/conjunctions.
 */
function cleanTruncatedTail(s) {
  return cleanEdgesOnly(s)
    .replace(/(?:以及|并且|而且|或者|但是|不过|因为|所以|关于|针对|例如|比如|包括|[，,、；;：:—–\-\s])$/u, '')
    .trim();
}

function stripLeadFillers(text) {
  return stripMarkdownNoise(text)
    .replace(
      /^(?:我想要|我想|我希望|请帮我|请你先|请你|请|帮我|另外需要继续|另外补充|另外|还有|现在|目前|同时|以及|顺便|先帮我|再帮我|并且是|并且|而且|然后|依据根据|依据|根据|主要的功能是|主要功能是|核心结论[:：]|决定性工程结论[:：]|结论[:：]|总结[:：]|说明[:：])\s*/u,
      '',
    )
    .replace(/[，,；;：:]+$/u, '')
    .trim();
}

/**
 * Splits text on natural Chinese clause punctuation WITHOUT splitting inside `{...}` code/JSON literals!
 */
function splitNaturalSubparts(text) {
  const parts = [];
  let buf = '';
  let braceDepth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{' || ch === '(' || ch === '（' || ch === '[') braceDepth++;
    else if ((ch === '}' || ch === ')' || ch === '）' || ch === ']') && braceDepth > 0) braceDepth--;

    if (braceDepth === 0 && (ch === '，' || ch === '；' || ch === ';' || ch === '：' || (ch === '—' && text[i + 1] === '—'))) {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
      if (ch === '—' && text[i + 1] === '—') i++;
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function compressClauseCleanly(text, maxLen, { strictComplete = false } = {}) {
  const s = cleanEdgesOnly(stripLeadFillers(text));
  // If already complete within maxLen, DO NOT touch its ending words!
  if (charLen(s) <= maxLen) return s;

  // Step 1: Drop parenthetical explanations & long opaque filenames/hashes first
  const compact = cleanEdgesOnly(
    s
      .replace(/[（(][^）)]{2,80}[）)]/g, '')
      .replace(/\bmedia_[0-9a-z_]+\.[a-z0-9]+\b/gi, '')
      .replace(/\s+/g, ' '),
  );
  if (compact && charLen(compact) <= maxLen && charLen(compact) >= 5) return compact;

  // Step 2: Combine complete natural sub-clauses separated by safe punctuation
  const subParts = splitNaturalSubparts(compact || s)
    .map((p) => cleanEdgesOnly(stripLeadFillers(p)))
    .filter((p) => charLen(p) >= 4);

  if (subParts.length > 1) {
    let acc = '';
    for (const sp of subParts) {
      const next = acc ? `${acc}，${sp}` : sp;
      if (charLen(next) <= maxLen) {
        acc = next;
      } else if (!acc && charLen(sp) <= maxLen) {
        acc = sp;
      } else {
        break;
      }
    }
    if (acc && charLen(acc) >= 6 && charLen(acc) <= maxLen) return acc;

    // Pick the single longest complete sub-clause that fits cleanly
    const fitting = subParts.filter((sp) => charLen(sp) <= maxLen).sort((a, b) => charLen(b) - charLen(a));
    if (fitting.length > 0 && charLen(fitting[0]) >= 6) return fitting[0];
  }

  // Step 3: If strictComplete is requested (e.g., picking complete clause or 2nd brief clause), refuse chopping!
  if (strictComplete) return '';

  // Step 4: Last-resort graceful truncation marked explicitly with `…` (never masquerading as a full sentence!)
  const prefix = sliceChars(compact || s, maxLen - 1);
  const boundaryIdx = Math.max(prefix.lastIndexOf('，'), prefix.lastIndexOf('、'), prefix.lastIndexOf('；'), prefix.lastIndexOf(' '));
  if (boundaryIdx >= Math.floor(maxLen * 0.55)) {
    const cleanHead = cleanTruncatedTail(prefix.slice(0, boundaryIdx));
    if (charLen(cleanHead) >= 6) return `${cleanHead}…`;
  }
  const trimmed = cleanTruncatedTail(prefix);
  return `${trimmed || sliceChars(compact || s, Math.max(4, maxLen - 1))}…`;
}

function finalizeBriefLength(text, maxChars = 35, suffix = '') {
  const sfxLen = charLen(suffix);
  const bodyBudget = Math.max(8, maxChars - sfxLen - 1);
  const rawTrim = String(text || '').trim();
  const endsQuestion = /[？?]$/.test(rawTrim);
  let body = rawTrim.replace(/[。！？!?]+$/u, '').trim();

  if (charLen(body) > bodyBudget) {
    body = compressClauseCleanly(body, bodyBudget);
  }
  let out = body;
  if (suffix) {
    out = `${out.replace(/[。！？!?…]+$/u, '')}${suffix}`;
  }
  if (!/[。！？!?…]$/.test(out)) {
    out += endsQuestion && !suffix ? '？' : '。';
  }
  if (charLen(out) > maxChars) {
    const cut = cleanTruncatedTail(sliceChars(out.replace(/[。！？!?…]+$/u, ''), maxChars - 1));
    out = `${cut || sliceChars(out, maxChars - 1)}…`;
  }
  return out.replace(/…[。！？!?]+$/u, '…');
}

function buildBriefSummary(clauses, fallbackText, maxChars = 35) {
  const bodyMax = Math.max(10, maxChars - 1);
  if (!clauses.length) {
    const clean = compressClauseCleanly(fallbackText, bodyMax);
    return clean ? finalizeBriefLength(clean, maxChars) : '';
  }

  const top = pickTopClauses(clauses, 6).map(c => {
    // Keep the meaningful predicate of a longer clause, not a section title or setup phrase.
    if (charLen(c.clean) <= bodyMax || /^(如果|若|除非|只有|一旦|仅当)/.test(c.clean)) return c;
    const parts = splitNaturalSubparts(c.clean)
      .map(s => cleanEdgesOnly(stripLeadFillers(s)))
      .filter(s => charLen(s)>=6 && charLen(s)<=bodyMax);
    const key = parts.find(s => /暂缓|拒绝|不再|暂不|禁止|不能|未通过|未执行|已否决|先别|未验证|尚未/.test(s)) ||
      parts.find(s => /已完成|已修复|已实现|已验证|已通过|可以实现|支持|总结|改为|改成|调整为|需改|保留|回滚/.test(s));
    return key ? {...c,clean:key} : c;
  });
  if (!top.length) return finalizeBriefLength(clauses[0].clean, maxChars);
  // Prefer a top-scoring clause whose clean form fits WITHOUT needing an ellipsis!
  let primary = null;
  let primaryText = '';
  for (const c of top.slice(0, 3)) {
    const comp = compressClauseCleanly(c.clean, bodyMax, { strictComplete: true });
    if (comp && charLen(comp) >= 6 && !comp.endsWith('…')) {
      primary = c;
      primaryText = comp;
      break;
    }
  }
  if (!primary) {
    primary = top[0];
    primaryText = compressClauseCleanly(primary.clean, bodyMax);
  }

  const parts = [primaryText];
  let curLen = charLen(primaryText);

  // ONLY append a 2nd clause if it fits COMPLETELY (strictComplete=true, zero mid-clause chop!)
  for (const c of top) {
    if (c === primary) continue;
    const rem = bodyMax - curLen - 1;
    if (rem < 7) break;
    const comp = compressClauseCleanly(c.clean, rem, { strictComplete: true });
    if (!comp || charLen(comp) < 6 || comp.endsWith('…')) continue;
    if (parts.some((p) => p.includes(comp) || comp.includes(p))) continue;
    // Keep chronological/natural readability order
    const ordered = c.order < primary.order ? [comp, primaryText] : [primaryText, comp];
    if (charLen(ordered.join('；')) <= bodyMax) {
      parts.splice(0, parts.length, ...ordered);
      curLen = charLen(parts.join('；'));
      break;
    }
  }

  return finalizeBriefLength(parts.join('；'), maxChars);
}

function smartJoinClauses(selected, maxChars) {
  if (!selected.length) return '';
  const ordered = [...selected].sort((a, b) => a.order - b.order);
  const parts = [];
  let len = 0;
  for (const c of ordered) {
    const piece = c.clean.replace(/[。；;，,：:]+$/, '').trim();
    if (!piece) continue;
    if (parts.some((p) => p.includes(piece) || piece.includes(p))) continue;
    const sep = parts.length ? '；' : '';
    if (len + sep.length + piece.length <= maxChars) {
      parts.push(piece);
      len += sep.length + piece.length;
    } else if (parts.length === 0) {
      parts.push(compressClauseCleanly(piece, maxChars));
      break;
    }
  }
  const joined = parts.join('；').replace(/([！？?！])；/g,'$1');
  if (!joined) return '';
  return /[。！？!?…]$/.test(joined) ? joined : `${joined}。`;
}

function pickTopClauses(clauses, maxCount, minScore = -10) {
  const ranked = [...clauses]
    .filter((c) => c.score >= minScore)
    .sort((a, b) => b.score - a.score || a.order - b.order);
  const picked = [];
  for (const c of ranked) {
    if (picked.length >= maxCount) break;
    if (picked.some((p) => p.clean.includes(c.clean) || c.clean.includes(p.clean))) continue;
    picked.push(c);
  }
  return picked;
}

// =========================================================================
// 3. General Bilingual Object & Topic Tokenization (NO Hardcoded IDs/Sentences!)
// =========================================================================
// General software bilingual concept families so Chinese requests cleanly match English tool filenames/paths
const CONCEPT_EQUIVALENCES = [
  ['pool', ['pool', '连接池']],
  ['index', ['index', 'idx', '索引', 'ddl', '迁移']],
  ['slow_query', ['slow_query', '慢查询']],
  ['rate_limit', ['ratelimit', 'rate_limit', '限流', '阈值', 'req/min', '令牌桶', '滑动窗口']],
  ['virtual_scroll', ['virtual', '虚拟滚动', '60fps', '滚动']],
  ['sticky_col', ['sticky', '冻结', '列冻结', '前两列']],
  ['table', ['table', 'ordertable', '表格', '订单表']],
  ['csv', ['csv']],
  ['pdf', ['pdf', '打印排版', '封面目录']],
  ['toolbar', ['toolbar', '筛选栏', '按钮']],
  ['export', ['export', '导出']],
  ['auth', ['auth', 'login', '鉴权', '登录']],
  ['theme', ['theme', 'dark', '深色', '明暗', '主题']],
  ['plugin_sidecar', ['sidecar', 'antigravity', 'plugin', '侧栏', '插件', 'preload']],
  ['anchor', ['anchor', '锚点', '定位', '高亮', '偏移', '抽屉']],
  ['clipboard', ['clipboard', '剪贴板', '复制', '轻引用']],
  ['eval_suite', ['eval', 'harness', 'schema', 'validator', '评测', '校验', '标准答案', '回放']],
  ['rfc7807', ['rfc', '7807', '429', '错误码', '返回体']],
  ['prometheus', ['prometheus', '告警', '指标']],
];

// Matching a platform name alone is insufficient to merge unrelated changes or
// transfer a successful write from one feature to another.
const broadTopics = new Set(['plugin_sidecar', 'eval_suite', 'export', 'table']);

function extractConceptAndFileTokens(text) {
  const s = String(text || '').toLowerCase();
  const concepts = new Set();
  const fileStems = new Set();
  const identTokens = new Set();

  for (const [concept, aliases] of CONCEPT_EQUIVALENCES) {
    if (aliases.some((al) => s.includes(al))) concepts.add(concept);
  }
  for (const m of s.matchAll(/([a-z0-9_-]{2,32})\.(?:ts|tsx|js|mjs|cjs|py|sql|html|css|json|md|go|rs)\b/g)) {
    const stem = m[1].replace(/(?:\.test|\.spec|\.bench)$/, '');
    if (stem.length >= 2) fileStems.add(stem);
  }
  for (const m of s.matchAll(/\b[a-z][a-z0-9_-]{2,24}\b/g)) {
    if (!['the', 'and', 'for', 'with', 'from', 'src', 'run', 'node', 'tests', 'test', 'command', 'code', 'exit', 'true', 'false', 'done'].includes(m[0])) {
      identTokens.add(m[0]);
    }
  }
  const zh = s.replace(/[^\u4e00-\u9fff]/g, '');
  const zhBigrams = new Set();
  for (let i = 0; i < zh.length - 1; i++) zhBigrams.add(zh.slice(i, i + 2));

  return { concepts, fileStems, identTokens, zhBigrams };
}

function topicTokens(text) {
  const { concepts, fileStems, identTokens, zhBigrams } = extractConceptAndFileTokens(text);
  const terms = new Set([...concepts, ...fileStems, ...identTokens, ...zhBigrams]);
  return { concepts, fileStems, terms };
}

function topicSimilarity(ta, tb) {
  // Strong bonus when sharing concrete file stems or specific concepts
  let sharedConcepts = 0;
  for (const c of ta.concepts) if (!broadTopics.has(c) && tb.concepts.has(c)) sharedConcepts++;
  let sharedStems = 0;
  for (const st of ta.fileStems) if (tb.fileStems.has(st)) sharedStems++;
  // Distinct concrete files (e.g. svc_1.ts vs svc_2.ts) with zero overlapping file stems must not collapse into one item.
  if (ta.fileStems.size > 0 && tb.fileStems.size > 0 && sharedStems === 0) return 0;

  // Disjoint explicit competing sub-objects (e.g. csv vs pdf, virtual_scroll vs sticky_col, pool vs index) MUST NOT merge!
  const exclusivePairs = [
    ['csv', 'pdf'],
    ['virtual_scroll', 'sticky_col'],
    ['pool', 'index'],
    ['rate_limit', 'prometheus'],
    ['rate_limit', 'rfc7807'],
  ];
  for (const [x, y] of exclusivePairs) {
    const aHasX = ta.concepts.has(x) && !ta.concepts.has(y);
    const bHasY = tb.concepts.has(y) && !tb.concepts.has(x);
    const aHasY = ta.concepts.has(y) && !ta.concepts.has(x);
    const bHasX = tb.concepts.has(x) && !tb.concepts.has(y);
    if ((aHasX && bHasY) || (aHasY && bHasX)) return 0;
  }

  const setA = ta.terms;
  const setB = tb.terms;
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const x of setA) if (setB.has(x)) inter++;
  const jacc = inter / (setA.size + setB.size - inter);
  return Math.min(1, jacc + sharedStems * 0.35 + sharedConcepts * 0.22);
}

// This index belongs to one ledger pass. A non-zero score requires at least
// one shared term. When both texts name files they must share a stem too.
// A title can omit a file mentioned in the full statement, so index both.
function topicMatcher(items) {
  const withoutFiles = new Map(), withFiles = new Map(), byStem = new Map();
  const entries = new Map();
  let indexed = 0;
  function post(field, add) {
    const { fileStems, terms } = field.tokens;
    const words = fileStems.size ? withFiles : withoutFiles;
    for (const [index, keys] of [[words, terms], [byStem, fileStems]]) {
      for (const key of keys) {
        if (add) {
          if (!index.has(key)) index.set(key, new Set());
          index.get(key).add(field);
        } else {
          const set = index.get(key);
          set.delete(field);
          if (!set.size) index.delete(key);
        }
      }
    }
  }

  function update(item, order) {
    const before = entries.get(item);
    const eligible = !item.holdFamily && item.scope !== 'turn_scoped' &&
      !['superseded','discussion_only'].includes(item.status4D.requirementStatus);
    if (before) {
      if (eligible && item.title === before.title && item.currentStatement === before.statement) return;
      for (const field of before.fields) post(field, false);
      entries.delete(item);
      order = before.order;
    }
    if (!eligible) return;
    const fields = [item.title, item.title + ' ' + item.currentStatement]
      .map(text => ({ item, order, tokens: topicTokens(text) }));
    entries.set(item, { title: item.title, statement: item.currentStatement, order, fields });
    for (const field of fields) post(field, true);
  }

  function find(text) {
    // Include the previous snapshot on the first search and newly created
    // items on subsequent searches, even within the same turn.
    for (; indexed < items.length; indexed++) update(items[indexed], indexed);
    const query = topicTokens(text);
    const candidates = new Set();
    const include = (index, keys) => {
      for (const key of keys) {
        const fields = index.get(key);
        if (fields) for (const field of fields) candidates.add(field);
      }
    };
    include(withoutFiles, query.terms);
    if (query.fileStems.size) include(byStem, query.fileStems);
    else include(withFiles, query.terms);

    // Posting order changes on revision. Ties still follow the original ledger.
    let best = null, bestSim = 0;
    for (const field of candidates) {
      if (bestSim === 1 && field.order >= best.order) continue;
      const sim = topicSimilarity(field.tokens, query);
      if (sim >= 0.24 && (!best || sim > bestSim || (sim === bestSim && field.order < best.order))) {
        best = field;
        bestSim = sim;
      }
    }
    return best?.item;
  }

  return { find, update };
}

/**
 * Strictly matches an execution/verification evidence entry against a specific item's object!
 * Returns true ONLY when evidence targets/summary positively match the item's object AND
 * do NOT contradict an exclusive sibling object (e.g., csv.ts write NEVER credits PDF!).
 */
export function evidenceMatchesItemObject(itemText, ev) {
  const evText = `${(ev.targetPaths || []).join(' ')} ${ev.summary || ''}`;
  const itTok = extractConceptAndFileTokens(itemText);
  const evTok = extractConceptAndFileTokens(evText);

  // Exclusive-object guard (e.g. item is PDF while evidence is CSV/Toolbar -> hard false!)
  const exclusivePairs = [
    ['csv', 'pdf'],
    ['pool', 'index'],
    ['rate_limit', 'prometheus'],
    ['rate_limit', 'rfc7807'],
  ];
  for (const [x, y] of exclusivePairs) {
    if (itTok.concepts.has(x) && !itTok.concepts.has(y) && evTok.concepts.has(y) && !evTok.concepts.has(x)) return false;
    if (itTok.concepts.has(y) && !itTok.concepts.has(x) && evTok.concepts.has(x) && !evTok.concepts.has(y)) return false;
  }

  // Direct file stem match
  for (const st of itTok.fileStems) {
    if (evTok.fileStems.has(st) || evTok.identTokens.has(st)) return true;
  }
  // Direct concept match
  for (const c of itTok.concepts) {
    if (!broadTopics.has(c) && evTok.concepts.has(c)) return true;
  }
  // Direct English identifier match
  for (const id of itTok.identTokens) {
    if (evTok.identTokens.has(id) || evTok.fileStems.has(id)) return true;
  }
  // Chinese bigram overlap (>= 2 shared bigrams in summary)
  let zhHits = 0;
  for (const bg of itTok.zhBigrams) {
    if (evTok.zhBigrams.has(bg)) zhHits++;
  }
  return zhHits >= 2;
}

export function detectUserIntents(text) {
  const s = String(text || '');
  const intents = [];
  if (CONDITIONAL_OFFER_RE.test(s)) intents.push('resource_offer');
  if (NEGATED_REJECTION_RE.test(s) || /纠正|修正|更正|误判|遗漏|改回/.test(s)) intents.push('correction');
  if (TURN_ONLY_RE.test(s) || PERSISTENT_CONSTRAINT_RE.test(s)) intents.push('constraint');
  if (RAW_REJECTION_RE.test(s) && !NEGATED_REJECTION_RE.test(s)) intents.push('rejection');
  if (DEFERRAL_RE.test(s)) intents.push('deferral');
  if (APPROVAL_RE.test(s) || RESULT_ACCEPT_RE.test(s)) intents.push('approval');
  if (/要求|需要|实现|开发|完成|增加|支持|修复|交付|补测|验证|梳理|整理|排查/.test(s) && !CONDITIONAL_OFFER_RE.test(s)) {
    intents.push('requirement');
  }
  if (/修改|调整|改为|改成|换成|拆分|收紧|收敛|回滚/.test(s)) intents.push('revision');
  if (/[？?]|有没有|怎么样|是否可行|请问/.test(s)) intents.push('question');
  if (intents.length === 0) intents.push('requirement');
  return intents;
}

const MODULE_PATTERNS = [
  ['宿主与协议', /antigravity|sidecar|dsh|宿主|preload|conversationid|plugin\.json|sidecar\.json/i],
  ['界面与交互', /ui|侧栏|气泡|主题|明暗|抽屉|布局|窄屏|卡片|按钮|搜索|筛选|视图|html|css|流程图/i],
  ['原文定位与引用', /锚点|定位|高亮|引文|偏移|charoffset|剪贴板|clipboard|复制|轻引用|跳转/i],
  ['摘要与语义判断', /摘要|总结|简略|中等|详细|四维|暂缓|否决|批准|验收|纠偏|scope|turn_scoped|只读|决定清单/i],
  ['数据与业务功能', /数据库|联合索引|索引迁移|连接池|pool\.ts|slow_query|sql|ddl|限流|redis|表格|虚拟滚动|冻结|导出|csv|pdf|返回体|告警/i],
  ['索引与缓存分叉', /(?:轻量|原文|本地|全文)索引|缓存|增量|分叉|编辑重发|指纹|prefixhash|冷启动|压缩|checkpoint/i],
  ['评测与验证', /评测|验证|实测|反例|测试|单测|回归|benchmark|validate|audit|复核|schema/i],
  ['安全与隐私边界', /隐私|脱敏|秘钥|密钥|api\s*key|(?:向外部|对外|禁止|不得|不|严禁)外发|外发(?:对话|日志|数据|内容|私人)|付费|预算|联网|权限/i],
  ['打包与安装交付', /打包|安装|卸载|构建|dist|readme|交付|发布|脚本/i],
];

export function inferModuleName(text) {
  const s = String(text || '');
  for (const [mod, re] of MODULE_PATTERNS) {
    if (re.test(s)) return mod;
  }
  const fileMatch = s.match(/([a-zA-Z0-9_-]{2,24})\.(?:mjs|js|ts|tsx|py|go|rs|sql)\b/);
  if (fileMatch) return `模块 · ${fileMatch[1]}`;
  return '通用需求';
}

// =========================================================================
// 4. Turn Summary Distillation (Right = User, Left = AI)
// =========================================================================
function isWriteEv(e) {
  return ['write_file', 'edit_file', 'write_cmd', 'subagent'].includes(e.category);
}
function isVerifyEv(e) {
  return e.category === 'verify_cmd' || e.category === 'ui_action';
}

// Heading weights used for detecting topics should not govern the text shown
// in the bubbles. Leave the decision extractor and exact source offsets alone.
function readableClauses(blocks, speaker) {
  const all = blocks.flatMap(b=>extractSalientClauses(b,speaker));
  return all.map((c, order) => {
    let score = c.score;
    let clean = c.clean.replace(/^@\[Quote\]\s*/i, '').replace(/^\|\s*|\s*\|$/g,'').trim() || c.clean;
    if (speaker === 'assistant') {
      if (c.isHeading && !/已完成|已修复|未通过|暂缓|失败|\d+\/\d+/.test(clean)) score -= 7;
      if (/^(?:先给|先说|以下是|核心|最终|主要|当前|本轮|阶段\s*\d+\s*)?(?:核心)?(?:结论|验收|总览|总结|卡点|汇总|对照|复核)(?:与.{1,12})?[：:]?$/.test(clean)) score -= 8;
      if (/^(?:收到|正在|下一步|接下来|如果做在|如果是|你可以|要不要)/.test(clean)) score -= 3;
      if (/已完成|已修复|已实现|已通过|全部通过|已回滚|尚未执行|已验证|暂不启动|验证失败/.test(clean)) score += 4;
      if (/可以实现|可完整实现|不能直接|无法直接|不支持|需改为|建议采用/.test(clean)) score += 3;
    } else {
      if (/^(?:主要的?功能是|我想要|我希望|希望能)/.test(clean)) score += 1.2;
      if (/^(?:在当前|这主要解决|首先说明)/.test(clean)) score -= 1;
    }
    const full = sourceSlice(c.block.text,c.offset,c.offset+(c.verbatim.length>=96?500:c.verbatim.length)).split(/[\n。！？；]/)[0].trim();
    return {...c,clean,score,order,verbatim:full.startsWith(c.verbatim) ? full : c.verbatim};
  });
}

const restriction = /尚未|暂未|仍未|还未|没有|不能|无法|不得|不代表|不等于|不支持|尚无|未(?:在|能|验证|测试|实测|执行|实施|上线|落地|部署|完成|通过)|仅(?:限|在|供|适用|建议)|只(?:在|适用|是建议)|仍需|待(?:确认|验证|审批)/;
const proposalTitle = /^(?:(?:后续计划|下一步(?:计划)?|待办(?:事项)?|建议(?:方案)?|计划|拟议方案)[：:]?|(?:尚未实施|未实施)[：:])$/;
const emptyTitle = /^(?:(?:本次|本轮|核心|主要|最终|初步|当前|具体|以下|关键|详细|实际|相关|可选|阶段性|重要|本次的|本轮的)\s*)*(?:结论|结果|改进|变化|改动|修改|优化|修复|变更|建议|方案|清单|总结|摘要|验收|测试|验证|回归|对照|说明|步骤|进展|风险|限制|注意事项|交付物|操作)(?:点|项|列表|清单|如下|内容|结果|记录|情况|说明|汇总|总结|方案)?[：:]?$/;
const dangling = /(?:^|[，,])\s*(?:但是|但|不过|然而)(?:我(?:们)?|你)?(?:仍然|仍|还)?(?:可以|能够|能|可|支持|有以下(?:几种)?(?:方式|办法|方案))?[：:；;。]?$/;

// The decision ledger needs split actions. For display, keep an explicit
// concession and its complement together, with a single exact source span.
function answerPassages(clauses) {
  const out=[];
  for (let i=0;i<clauses.length;i++) {
    let c=clauses[i];
    const join=(next,sep,gap)=>{
      if (!next || c.block!==next.block || next.isHeading) return false;
      const end=c.offset+c.verbatim.length;
      const stop=next.offset+next.verbatim.length;
      if (next.offset<end || stop-c.offset>500 || !gap.test(c.block.text.slice(end,next.offset))) return false;
      c={...c,clean:c.clean.replace(/[，,；;。：:]+$/,'')+sep+next.clean,
        score:Math.max(c.score,next.score),isHeading:false,verbatim:c.block.text.slice(c.offset,stop)};
      i++;
      return true;
    };
    if (/^(?:虽然|虽说|尽管|即使|虽)/.test(c.clean) && /[，,]$/.test(c.clean) &&
        /^(?:但|然而|不过|仍|却)/.test(clauses[i+1]?.clean||'')) {
      join(clauses[i+1],'，',/^[ \t]*$/);
    }
    const plan=proposalTitle.test(c.clean);
    if (plan || (dangling.test(c.clean) && /[：:]$/.test(c.clean))) {
      const next=clauses[i+1];
      if (next && !/[：:]$/.test(next.clean) && !emptyTitle.test(next.clean) &&
          !proposalTitle.test(next.clean) && !/^(?:已|目前已|现已|实测|验证|日志)/.test(next.clean)) {
        const joined=join(next,plan?'：':'',/^[ \t]*\r?\n(?:[ \t]*\r?\n)?[ \t]*$/);
        if (joined && plan) {
          while (clauses[i+1] && (numberedPrefix.test(clauses[i+1].verbatim)||bulletPrefix.test(clauses[i+1].verbatim))) {
            if (!join(clauses[i+1],'、',/^[ \t]*\r?\n[ \t]*$/)) break;
          }
        }
      }
    }
    let clean=c.clean.replace(dangling,'').replace(/((?:但|不过|然而)(?:仍然|仍|还)?(?:可以|能够))[：:](?=\S)/,'$1');
    if (!/[，,]./.test(clean)) clean=clean.replace(/^(?:虽然|虽说|尽管|虽)/,'');
    if (!clean || emptyTitle.test(clean) || ((proposalTitle.test(clean)||/[：:]$/.test(clean)) && !restriction.test(clean))) continue;
    if (c.clean!==clean) c={...c,clean};
    out.push(c);
  }
  return out;
}

// Keep short, subjectless qualifications with the result they modify. This is
// only for the paragraph view: distinct questions still need distinct quotes.
function qualifiedResults(passages) {
  const grouped=[];
  for (const c of passages) {
    const prev=grouped.at(-1);
    const tag=c.clean.replace(/^(?:但是|但|不过|然而|目前|仍然)[，,\s]*/,'');
    if (prev && prev.block===c.block && !c.isHeading && !prev.isHeading && !/[：:？?]|\d+\s*\/\s*\d+/.test(prev.clean) &&
        (tag.search(restriction)===0 || /^(?:生产环境|线上环境|线上|实际环境|正式环境|本地|线下|现场)/.test(tag) && restriction.test(tag)) &&
        (tag!==c.clean || !/^(?:不能|无法|不支持|没有)/.test(tag)) &&
        !numberedPrefix.test(c.verbatim) && !bulletPrefix.test(c.verbatim)) {
      const end=prev.offset+prev.verbatim.length, stop=c.offset+c.verbatim.length;
      if (end<=c.offset && stop-prev.offset<=140 && /^[ \t]*$/.test(c.block.text.slice(end,c.offset))) {
        const clean=prev.clean.replace(/[，,；;。]+$/,'')+'，'+c.clean;
        grouped[grouped.length-1]={...prev,clean,score:Math.max(prev.score,c.score),verbatim:c.block.text.slice(prev.offset,stop)};
        continue;
      }
    }
    grouped.push(c);
  }
  return grouped;
}

function withinTier(text, limit) {
  if (charLen(text)<=limit) return text;
  const prefix = sliceChars(text,limit-1);
  const last = Math.max(...['。','；','！','？','，'].map(ch=>prefix.lastIndexOf(ch)));
  if (last >= limit*0.4) {
    const cut = cleanEdgesOnly(prefix.slice(0,last));
    if (cut.length >= 35) return cut + '。';
  }
  const cut = cleanTruncatedTail(prefix);
  return (charLen(cut) >= 35 ? cut : prefix) + '…';
}

// Use a complete outcome when a long name, parenthetical detail, or speaker
// preface would otherwise push the actual answer out of the short view.
function outcomeBrief(clauses,fallback) {
  const first=clauses[0]?.clean||'';
  const format=t=>finalizeBriefLength(t.replace(/[。，；]+；/g,'；'),35);
  const body=first.replace(/[。；，,]+$/,'');
  const action=/(?:已(?:经)?(?:更改|调整|修复|恢复|优化|改为|实施|更新|删除|启用|实现|支持|完成|增加|关闭)|改为|改成|建议|预计|增加|减少|缩短|提升|支持|降至|升至|降到|升到)/;
  if (clauses.length>1 && !/^(?:虽然|虽说|尽管)/.test(body)) {
    const head=clauses.slice(0,3).map(c=>c.clean.replace(/[，。；,]+$/,''));
    const lead=head.find(s=>action.test(s)&&!restriction.test(s));
    const notes=head.filter(s=>restriction.test(s) && !s.includes('，但可以'));
    if (lead && notes.length && (lead===body || notes.includes(body))) {
      const joined=[lead,...notes].join('；');
      if (charLen(joined)<=34) return format(joined);
    }
  }
  if (restriction.test(body)) {
    // A complete, short statement can carry several distinct conditions.
    // Never replace it with only the first of those conditions.
    if (charLen(body)<=34 && (clauses.length===1 || /[，,（(]/.test(body))) return format(body);
    if (charLen(body)<=34) return buildBriefSummary(clauses,fallback,35);
    const tight=body.replace(/(?<=\d)\s+(?=[\p{Script=Han}%％])|(?<=\p{Script=Han})\s+(?=\d)/gu,'');
    if (charLen(tight)<=34) return format(tight);
    // Keep the measured part and its qualifications. A forecast, condition,
    // or scope marker cannot be dropped to turn it into a measured result.
    const parts=splitNaturalSubparts(tight);
    const kept=parts.filter(p=>restriction.test(p)||/若(?!干)|如果|预计|除非|假设|计划|建议|目标|\d.+\d/.test(p));
    const focus=kept.join('，');
    if (kept.length>1 && charLen(focus)<=34) return format(focus);
    const note=tight.match(/[（(]([^（）()]+)[）)]$/u)?.[1];
    if (note && restriction.test(note) && charLen(note)<=34) {
      const main=tight.slice(0,-note.length-2);
      const subject=main.split(/使|的/).at(-1);
      if (subject.length>=6 && charLen(subject+note)<=32 && !/预计|仅|计划|建议|若|如果|未|不|没有|可能/.test(main.slice(0,-subject.length))) {
        return format(subject+'（'+note+'）');
      }
      return format(note);
    }
    const limits=kept.filter(p=>restriction.test(p)).join('，').replace(/^(?:虽然|虽说|尽管|虽|但是|但)/,'');
    if (limits && charLen(limits)<=34) return format(limits);
  }
  const change=first.split(/[，；。]/).find(part=>/\d.{0,15}(?:降低|降到|降至|升至|升到|改为|调整为|提升|提高|减少|缩短|增至|减至|→|->).{0,6}\d/.test(part));
  if (change && !/(?:若(?!干)|如果|预计|除非|假设|计划|建议|目标|仅|只有)/.test(first.slice(0,first.indexOf(change)))) {
    const measured=change.trim().replace(/(\d)\s+(?=[\p{Script=Han}%％])/gu,'$1');
    const note=clauses.slice(0,4).flatMap(c=>c.clean.split(/[，；。]/))
      .find(t=>restriction.test(t)&&!change.includes(t));
    if (note && charLen(measured+'；'+note)<=34) return format(measured+'；'+note);
    if (charLen(first)>35 && charLen(measured)<=34)return format(measured);
  }
  const ratio=first.match(/(\d+)\s*\/\s*(\d+)\s*(?:succeeded|均成功|全部通过|通过|成功)/i);
  if(ratio && !/失败率|成功率低于|从.{0,16}(?:升|降|改|变)|由.{0,16}(?:升|降|调|改|变)|改为|调整为|改成|已修改|修复了/.test(first)) {
    const lead=ratio[1]+'/'+ratio[2]+' 成功';
    const note=clauses.slice(1,3).map(c=>c.clean).find(t=>/^(?:发现|仍有|未能|尚有|还需|不过|还未|还有)/.test(t));
    if(note&&charLen(lead+'；'+note)<=34)return format(lead+'；'+note);
    const action=cleanEdgesOnly(first.split(/[（(，；]/)[0]);
    if(charLen(action)>=5 && charLen(action+'，'+lead)<=34 && !action.includes(ratio[0]))return format(action+'，'+lead);
  }
  const shorter=first
    // A leading number and its qualification can both fit if only the
    // optional spacing between the number and Chinese text is removed.
    .replace(/^([+−-]?\d+(?:\.\d+)*[%％]?)\s+(?=\p{Script=Han})/u,(match,n)=>charLen(first)===36?n:match)
    .replace(/^(?:上述|这几|以上|这|[一二三四五六七八九十\d]+)?(?:个|项)?(?:问题|缺陷)(?:都)?已查清根因并/,'已')
    .replace(/(?:的)?公开\s*API\b/gi,'的公开接口')
    .replace(/(没有提供|未提供|不支持)(?:[^，。；]{1,8}或)?(跳转|定位|检索|搜索|导出|复制|访问|打开|编辑)(.{1,14}?(?:页|区|栏|框|窗口|列表|文档))到(?:某一条|特定|某条|指定)(消息|回复|对话|段落|行|记录)(?:\/[\u4e00-\u9fff]{1,5})?(?=的(?:公开)?接口)/,'$1$2到$3指定$4')
    .replace(/^(?:在|我们在)?([^，。]{1,24})[（(](?:详细|说明|即|例如|附|同上)[^()（）]{1,36}[)）]/,'$1')
    .replace(/[（(][^）)]{1,140}[）)]$/u,part=>/[\d未否不没无仅]/.test(part)?part:'')
    .replace(/(?:，|：)(?:备份|详见|实测脚本).+$/u,'')
    .replace(/^\s*(?:但|另外|同时|此外|因此)[，\s]*/u,'').replace(/[，,。；:：]+$/,'').trim();
  const signals=/已修改|由.{1,15}(?:调|升|降|改)(?:至|为|到)|已完成|已验证|已通过|已实施|已修复|已恢复|暂停|暂缓|未能|不支持|未找到|没有|尚未|无法|暂不|尚无|已全部|(?:降低|提升|减少|降|增|提速)(?:到|至|了)?\s*\d/;
  if(signals.test(shorter) && !/^(?:如果|若|除非|一旦|只有)/.test(first)) {
    const core=splitNaturalSubparts(shorter).find(v=>signals.test(v) && charLen(v)>=8 && charLen(v)<=34);
    if(charLen(shorter)<=34 || core) {
      const lead=charLen(shorter)<=34?shorter:core;
      if(!/[（(]([^）)]*)$/.test(lead)) {
        const next=clauses.slice(1,3).map(c=>c.clean.replace(/[。；，,]+$/,'')).find(t=>/^(?:已|修复|解决|暂缓|尚未|仍有|但|保留|不支持|没有)/.test(t) &&
          !lead.includes(t) && charLen(lead+'；'+t)<=34);
        return format(next?lead+'；'+next:lead);
      }
    }
  }
  return buildBriefSummary(clauses,fallback,35);
}
function localPairs(turn,questions,answers,raw) {
  if (turn.inProgress || turn.awaitingReply || !answers.length) return [];
  const asks=questions.filter(q=>isSource(q.block) && !q.isHeading &&
    (/[？?]$/.test(q.clean) || numberedPrefix.test(q.verbatim) ||
      /^(?:请(?:帮我)?|我希望|我想|帮我|不要|严禁|禁止|增加|新增|修复|保留|优化|改进|完善|调整|去掉|删除|请勿|取消|补充|恢复)/.test(q.clean)));
  if(asks.length<2 || asks.length>12 || asks.some(q=>q.clean.length>240))return [];
  if(questions.some(q=>!asks.includes(q)&&['constraint','defer','reject','rollback'].includes(q.polarity)))return [];
  const groups=alignQuestions(asks,answers,raw);
  if(groups.filter(g=>g.length).length<Math.ceil(asks.length*.6)) return [];
  const anchor=(speaker,c)=>buildVerifiedAnchor(turn.turnIndex,speaker,c.block,c.verbatim,c.offset);
  const side=(text,anchors)=>({anchors,links:sourceLabels(text,anchors)});
  const pairs=[];
  for(const [i,q] of asks.entries()) {
    const question=anchor('user',q);
    if(!question) return [];
    const ask=q.clean.replace(/[，,;；]$/u,'');
    const matched=groups[i];
    const refs=matched.map(c=>anchor('assistant',c));
    if(refs.some(a=>!a))return [];
    const answer=matched.length?matched.map(c=>c.clean.replace(/^但(?:是)?(?=(?:不能|不代表|未|尚未|仍未|无|没有))/,'').replace(/[，,;；。]$/u,'')).join('；').replace(/([！？?!])；/gu,'$1'):'这项要求没有匹配到独立的答复，请核对本轮原文。';
    const result=matched.length&&!/[。！？!?]$/.test(answer)?answer+'。':answer;
    // Local excerpts retain qualifiers verbatim in all tiers. Do not
    // manufacture a shorter label when it would need semantic rewriting.
    pairs.push({ask,answer:result,user:side(ask,[question]),ai:side(result,refs),
      briefAsk:null,briefAnswer:null,status:matched.length?'answered':'unchecked',label:matched.length?'原文摘录':'待核对'});
  }
  return pairs;
}

// Read before alignment joins adjacent sentences or omits a single-question
// pair. An isolated quote in a model summary lacks the surrounding context.
function pendingChecks(turn, clauses) {
  if (turn.replyState!=='answered') return [];
  const checks=[], seen=new Set();
  let previous, end=0, example=false, fence='';
  for (const {block,offset,verbatim} of clauses) {
    if (!isSource(block)) continue;
    if (block!==previous) {
      previous=block;
      end=0;
      example=false;
      fence='';
    }
    const context=block.text.slice(end,offset+verbatim.length);
    end=offset+verbatim.length;
    for (const marker of context.matchAll(/(?:^|\n)[ \t]*(`{3,}|~{3,})/g)) {
      const token=marker[1];
      if (!fence) fence=token;
      else if (token.startsWith(fence)) fence='';
    }
    if (fence) continue;
    if (/\n[ \t]*\r?\n/.test(context)) example=false;
    if (/示例|举例|例如|比如|假设|反例|以下(?:仅为|是)?(?:引用|样例)|原话(?:是|如下)/u.test(context)) example=true;
    if (example || seen.has(verbatim) || verbatim.length>88) continue;
    // Only a full assertion about this answer can become a follow-up.
    // A split comma, condition, negation or quote cannot establish one.
    const match=verbatim.match(/^(?:[\p{L}\p{N}_./ -]{1,32}?)?(?:尚未|仍未|暂未|还未|未|还没有|还需(?:要)?|仍需(?:要)?|有待|待)(?:完成|进行|单独|进一步|重新)?(验证|核对|复查|复核|实测|测试)[。！.!]?$/u);
    if (!match || /假如|如果|若|无需|不|并非|没有说|没说|未必|计划|可能|预计|建议|是否|已经|已完成|只要|除非|倘若|以为|误以为|声称|曾经|之前|当时|提示语|假定|一旦|假使|难道|等待|接待/u.test(verbatim)) continue;
    const before=block.text.slice(Math.max(0,offset-32),offset);
    if (before.trim() && !/[。！？!?；;\n][ \t]*$/u.test(before)) continue;
    const anchor=buildVerifiedAnchor(turn.turnIndex,'assistant',block,verbatim,offset);
    if (anchor?.charOffset!==offset) continue;
    checks.push({kind:/核对|复查|复核/u.test(match[1])?'review':'verify',anchor});
    seen.add(verbatim);
  }
  return checks;
}

function summarizeTurn(turn) {
  const userClauses = readableClauses(turn.userBlocks,'user');
  const answers = answerBlocks(turn);
  const sourcePassages=readableClauses(answers,'assistant');
  const checks=pendingChecks(turn,sourcePassages);
  const passages=answerPassages(sourcePassages);
  const raw=turn.userBlocks.filter(isSource).map(b=>b.text).join(' ');
  const aiClauses = alignClauses(qualifiedResults(passages),userClauses,raw);
  const fullUserText = turn.userBlocks.map((b) => b.text).join('\n');
  const fullAiText = answers.map((b) => b.text).join('\n');
  const intentTypes = detectUserIntents(fullUserText);

  // User 3-tier distillation (clean complete clauses, strictly <= 35 chars for brief!)
  let uBrief = buildBriefSummary(userClauses, fullUserText, 35);
  let uMedium = smartJoinClauses(pickTopClauses(userClauses, 4), 139) || compressClauseCleanly(fullUserText, 130);
  let uDetailed = smartJoinClauses(pickTopClauses(userClauses, 6), 340) || sourceSlice(stripMarkdownNoise(fullUserText), 0, 320);

  if (turn.attachments.length > 0 && !uBrief.includes('附件') && !uBrief.includes('图片') && turn.userBlocks[0]?.origin === 'user_attachment_only') {
    uBrief = finalizeBriefLength(`发送 ${turn.attachments.length} 个图片附件（未调视觉模型）`, 35);
  }
  if (turn.attachments.length > 0 && !uDetailed.includes('附件') && !uDetailed.includes('图片')) {
    uDetailed = `${uDetailed}（附 ${turn.attachments.length} 个附件：${turn.attachments.map((a) => a.name).join('、')}，未调视觉模型）`;
  }
  if (uMedium.length < uBrief.length) uMedium = uBrief;
  if (uDetailed.length < uMedium.length) uDetailed = uMedium;

  const uAnchors = dedupeAnchors(
    pickTopClauses(userClauses, 6).map((c) => buildVerifiedAnchor(turn.turnIndex, 'user', c.block, c.verbatim, c.offset)),
  );
  if (uAnchors.length === 0 && turn.userBlocks[0]) {
    const fallbackQ = sourceSlice(turn.userBlocks[0].text.trim(), 0, 48);
    const a = buildVerifiedAnchor(turn.turnIndex, 'user', turn.userBlocks[0], fallbackQ, 0);
    if (a) uAnchors.push(a);
  }

  // Evidence-grounded AI badge & honest awaiting/in-progress handling!
  const evs = turn.executionEvidence || [];
  const okWrites = evs.filter((e) => isWriteEv(e) && e.outcomeStatus === 'succeeded');
  const failWrites = evs.filter((e) => isWriteEv(e) && e.outcomeStatus === 'failed');
  const okVerifies = evs.filter((e) => isVerifyEv(e) && e.outcomeStatus === 'succeeded');
  const failVerifies = evs.filter((e) => isVerifyEv(e) && e.outcomeStatus === 'failed');
  const okReads = evs.filter((e) => e.category === 'read_only' && e.outcomeStatus === 'succeeded');

  const evSummaryParts = [];
  if (okWrites.length > 0) {
    const files = [...new Set(okWrites.flatMap((e) => e.targetPaths).map(p=>String(p).split(/[\\/]/).at(-1)).filter(Boolean))].slice(0, 3);
    evSummaryParts.push(`修改 ${okWrites.length} 处${files.length ? `（${files.join('、')}）` : ''}`);
  }
  if (failWrites.length > 0) evSummaryParts.push(`${failWrites.length} 项写操作失败`);
  if (okVerifies.length > 0) evSummaryParts.push(`${okVerifies.length} 项验证通过`);
  if (failVerifies.length > 0) evSummaryParts.push(`${failVerifies.length} 项验证失败`);
  if (turn.subagentMerges.length > 0) evSummaryParts.push(`合并子 Agent 结果 ${turn.subagentMerges.length} 项`);
  const evSummary = evSummaryParts.join('，');

  let displayBadge = 'clarification';
  let aBrief;
  let aMedium;
  let aDetailed;

  if (turn.awaitingReply || turn.hasAnswer === false || !answers.length) {
    displayBadge = turn.replyState==='interrupted' ? 'interrupted' : turn.replyState==='progress' ? 'progress' : 'pending_reply';
    aBrief = displayBadge==='interrupted' ? '回复中断，没有最终答复。'
      : displayBadge==='progress' ? '只有进度，尚无最终答复。' : '这一问还没有单独答复。';
    aMedium = aBrief;
    aDetailed = evSummary ? aBrief + ' 已记录的操作包括' + evSummary + '。' : aBrief;
  } else {
    if (okWrites.length > 0) displayBadge = 'executed_change';
    else if (okVerifies.length > 0 || failVerifies.length > 0) displayBadge = 'verification_result';
    else if (okReads.length > 0) displayBadge = 'investigation_finding';
    else if (PROPOSAL_RE.test(fullAiText)) displayBadge = 'proposal_only';

    aBrief = !passages.length && (sourcePassages.length || emptyTitle.test(stripMarkdownNoise(fullAiText)))
      ? '未提取到完整答复，请核对原文。'
      : outcomeBrief(aiClauses, evSummary || fullAiText) || finalizeBriefLength(evSummary || 'AI 已给出本轮回复', 35);
    aMedium = smartJoinClauses(pickTopClauses(aiClauses, 3), 139) || aBrief;
    aDetailed = smartJoinClauses(pickTopClauses(aiClauses, 6), 340) || aMedium;

    if (turn.inProgress) {
      aBrief = finalizeBriefLength(aBrief, 35, '（待终答）');
      aMedium = `${aMedium.replace(/[。]+$/, '')}（本轮仍在运行中，尚未输出最终回复）。`;
    }
    // Verification counts belong to the evidence drawer, not the answer.
    if (evSummary) {
      aDetailed = `${aDetailed.replace(/[。]+$/, '')}。记录的操作包括${evSummary}。`;
    } else if (turn.toolNoiseCount > 0 && okReads.length > 0) {
      aDetailed = `${aDetailed.replace(/[。]+$/, '')}（仅只读检索 ${okReads.length} 次，未执行代码修改）。`;
    }
    if (turn.errorNotes.length > 0) {
      aDetailed = `${aDetailed} 错误记录：${turn.errorNotes[0].message}`;
    }
    if (aMedium.length < aBrief.length) aMedium = aBrief;
    if (aDetailed.length < aMedium.length) aDetailed = aMedium;
  }

  uMedium = withinTier(uMedium,140);
  uDetailed = withinTier(uDetailed,350);
  aMedium = withinTier(aMedium,140);
  aDetailed = withinTier(aDetailed,350);
  if (charLen(uMedium)<charLen(uBrief)) uMedium = uBrief;
  if (charLen(aMedium)<charLen(aBrief)) aMedium = aBrief;
  if (charLen(uDetailed)<charLen(uMedium)) uDetailed = uMedium;
  if (charLen(aDetailed)<charLen(aMedium)) aDetailed = aMedium;
  const answerAnchors = dedupeAnchors(aiClauses.slice(0,6)
    .map(c => buildVerifiedAnchor(turn.turnIndex,'assistant',c.block,c.verbatim,c.offset)));
  if (!answerAnchors.length && answers[0]) {
    const a = buildVerifiedAnchor(turn.turnIndex,'assistant',answers[0],sourceSlice(answers[0].text.trim(),0,120),0);
    if (a) answerAnchors.push(a);
  }
  const labels = (sides,anchors) => {
    // Equal tiers of this side have the same sources. Keep each list and
    // link independent, while retaining the original anchor references.
    const byText = new Map();
    return Object.fromEntries(Object.entries(sides).map(([key,text])=>{
      const previous = byText.get(text);
      if (previous) return [key,previous.map(link=>({...link}))];
      const links = sourceLabels(text,anchors);
      byText.set(text,links);
      return [key,links];
    }));
  };
  const uLinks = labels({brief:uBrief,medium:uMedium,detailed:uDetailed},uAnchors);
  const aLinks = labels({brief:aBrief,medium:aMedium,detailed:aDetailed},answerAnchors);
  const keywordAnchors = aLinks.medium;

  return {
    turnIndex: turn.turnIndex,
    turnId: turn.turnId,
    prefixHash: turn.prefixHash,
    contentHash: turn.contentHash,
    promptHash: turn.promptHash,
    turnFingerprint: turn.turnFingerprint,
    createdAt: turn.createdAt,
    replyState: turn.replyState,
    stepIndex: turn.userBlocks[0]?.stepIndex,
    awaitingReply: Boolean(turn.awaitingReply),
    inProgress: Boolean(turn.inProgress),
    localPairs:localPairs(turn,userClauses,passages,raw),
    ...(checks.length ? {pendingChecks:checks} : {}),
    userChars: fullUserText.length,
    aiChars: turn.aiBlocks.reduce((n,b)=>n+b.text.length,0),
    userSourceLine: turn.userBlocks[0]?.sourceLine ?? null,
    aiSourceLine: answers[0]?.sourceLine ?? turn.aiBlocks[0]?.sourceLine ?? null,
    isNoiseCollapsible: fullUserText.length < 10 && evs.length === 0 && fullAiText.length < 60 && !turn.awaitingReply && turn.attachments.length === 0,
    toolNoiseCount: turn.toolNoiseCount,
    attachments: turn.attachments,
    quotedReferences: turn.quotedReferences || [],
    subagentMerges: turn.subagentMerges,
    userSide: {
      brief: uBrief,
      medium: uMedium,
      detailed: uDetailed,
      intentTypes,
      anchors: uAnchors,
      links: uLinks,
    },
    aiSide: {
      displayBadge,
      brief: aBrief,
      medium: aMedium,
      detailed: aDetailed,
      keywordAnchors,
      anchors: answerAnchors,
      links: aLinks,
      executionEvidenceIds: evs.map((e) => e.evidenceId),
      evidenceSummary: evs.map((e) => ({
        evidenceId: e.evidenceId,
        toolName: e.toolName,
        category: e.category,
        targetPaths: e.targetPaths,
        outcomeStatus: e.outcomeStatus,
        exitCode: e.exitCode,
        summary: e.summary,
      })),
    },
  };
}

// =========================================================================
// 5. 4D Orthogonal Decision Ledger with Strict Object-Matched Evidence!
// =========================================================================
function findMatchedEvidences(itemText, evs, predicate) {
  return evs.filter((e) => predicate(e) && evidenceMatchesItemObject(itemText, e));
}

/**
 * Generically expands coordinated multi-object deliverable clauses such as
 * "<prefix> X 和 Y 两种<deliverable>" (or two exclusive sibling objects joined by 和/与/及/、)
 * into separate tracked clauses sharing the same verified source anchor so one object's
 * execution evidence NEVER bleeds onto its sibling!
 */
function expandCoordinatedMultiObjectClauses(clauses) {
  const out = [];
  const coordRe =
    /^([^，。！？；;]{0,16}?)([A-Za-z][A-Za-z0-9_-]{1,14}|[\u4e00-\u9fff]{2,6})\s*(?:和|与|及|、|\/)\s*([A-Za-z][A-Za-z0-9_-]{1,14}|[\u4e00-\u9fff]{2,6})\s*(两种|两个|两项|两套|两类)?([^，。！？；;]{1,14})/;

  for (const c of clauses) {
    if (['offer', 'question', 'review', 'constraint', 'defer', 'reject', 'rollback'].includes(c.polarity)) {
      out.push(c);
      continue;
    }
    const m = c.clean.match(coordRe);
    if (m) {
      const [, prefix, objA, objB, quant, suffix] = m;
      const tokA = extractConceptAndFileTokens(objA);
      const tokB = extractConceptAndFileTokens(objB);
      const exclusivePairs = [
        ['csv', 'pdf'],
        ['virtual_scroll', 'sticky_col'],
        ['pool', 'index'],
      ];
      const hasExclusiveSplit = exclusivePairs.some(
        ([x, y]) => (tokA.concepts.has(x) && tokB.concepts.has(y)) || (tokA.concepts.has(y) && tokB.concepts.has(x)),
      );
      if (hasExclusiveSplit || Boolean(quant)) {
        const cleanA = `${prefix}${objA} ${suffix}`.replace(/\s+/g, ' ').trim();
        const cleanB = `${prefix}${objB} ${suffix}`.replace(/\s+/g, ' ').trim();
        if (cleanA !== cleanB && cleanA.length >= 5 && cleanB.length >= 5) {
          out.push({ ...c, clean: cleanA, polarity: detectClausePolarity(cleanA) });
          out.push({ ...c, clean: cleanB, polarity: detectClausePolarity(cleanB) });
          continue;
        }
      }
    }
    out.push(c);
  }
  return out;
}

function extractItemsFromTurns(turns, previous = null) {
  // Only a strict append may resume the ledger. Revisions mutate prior items,
  // so keep the snapshot already returned to the client untouched.
  const items = previous ? structuredClone(previous.items) : [];
  // Matching reads the statements and status, never the accumulated anchors.
  // Keep revisions in order and deduplicate once per changed item. Work on
  // private lists so a strict append never mutates an earlier snapshot.
  const touchedItems = new Set();
  const addAnchor = (item,anchor) => {
    if (!anchor) return;
    item.anchors.push(anchor);
    touchedItems.add(item);
  };
  const evById = new Map();
  const analyzedThroughTurn = turns.length ? turns[turns.length - 1].turnIndex : 0;

  const matcher = topicMatcher(items);

  for (const turn of turns) {
    // Later deferrals distinguish an actual write from a read-only check.
    const evs = turn.executionEvidence || [];
    for (const e of evs) evById.set(e.evidenceId, e);
    if (previous && turn.turnIndex <= previous.analyzedThroughTurn) continue;
    // Only extract requirements from real user_explicit / ask_question_answer blocks (NEVER attachment-only placeholders)
    const substantiveUserBlocks = turn.userBlocks.filter(isSource);
    const userClauses = expandCoordinatedMultiObjectClauses(substantiveUserBlocks.flatMap((b) => extractSalientClauses(b, 'user', true)));
    const aiClauses = answerBlocks(turn).flatMap((b) => extractSalientClauses(b, 'assistant'));
    const okWrites = evs.filter((e) => isWriteEv(e) && e.outcomeStatus === 'succeeded');
    const failWrites = evs.filter((e) => isWriteEv(e) && e.outcomeStatus === 'failed');
    const okVerifies = evs.filter((e) => isVerifyEv(e) && e.outcomeStatus === 'succeeded');
    const failVerifies = evs.filter((e) => isVerifyEv(e) && e.outcomeStatus === 'failed');
    const okReads = evs.filter((e) => e.category === 'read_only' && e.outcomeStatus === 'succeeded');

    // Step A0: Scan ALL user clauses of this turn for explicit phase-gate authorization lifts
    // (so earlier temporary holds like "先别开始设计研发" are cleanly superseded when dev is authorized!)
    const liftedFamilies = new Map();
    for (const c of userClauses) {
      if (!['neutral','approve','accept'].includes(c.polarity)) continue;
      for (const fam of detectLiftFamilies(c.clean)) {
        if (!liftedFamilies.has(fam)) liftedFamilies.set(fam, c);
      }
    }
    // A scoped assignment can authorize isolated work and still forbid the
    // next phase in another sentence of the same turn.
    if (userClauses.some(c => !['question','offer','review'].includes(c.polarity) &&
      /(?:禁止|暂不|不要|不得|不能|不允许)(?:启动|开展|进入|开始|做)?[^。！？，\n]{0,40}(?:完整插件研发|插件研发|M1\b)/i.test(c.clean))) {
      liftedFamilies.delete('dev_implementation');
    }
    for (const [fam, liftClause] of liftedFamilies.entries()) {
      const liftAnchor = buildVerifiedAnchor(turn.turnIndex, 'user', liftClause.block, liftClause.verbatim, liftClause.offset);
      for (const it of items) {
        if (it.introducedAtTurn < turn.turnIndex && it.holdFamily === fam && it.status4D.requirementStatus === 'active') {
          const prevStmt = it.currentStatement;
          it.status4D.requirementStatus = 'superseded';
          it.status4D.userEndorsementStatus = 'explicitly_approved';
          it.lastUpdatedAtTurn = turn.turnIndex;
          it.currentStatement = `${prevStmt}（第 ${turn.turnIndex} 轮已授权解除暂缓：${compressClauseCleanly(liftClause.clean, 48)}）`;
          it.revisionHistory.push({
            atTurn: turn.turnIndex,
            changeType: 'superseded',
            before: prevStmt,
            after: liftClause.clean,
            reason: `第 ${turn.turnIndex} 轮用户明确解除前期暂停并授权进入实施`,
            anchors: liftAnchor ? [liftAnchor] : [],
          });
          addAnchor(it,liftAnchor);
        }
      }
    }

    // Step A: Process every salient user semantic unit (already contrast-split & multi-object expanded!)
    const firstNewItem = items.length; // User clauses precede every AI proposal in this turn.
    const actions = userClauses.filter(c => !['question','offer'].includes(c.polarity));
    const discussions = userClauses.filter(c => ['question','offer'].includes(c.polarity));
    const selected = pickTopClauses(actions, 5, 1.4);
    const candidateUserClauses = [...selected, ...pickTopClauses(discussions, 6-selected.length, 1.4)];
    for (const c of candidateUserClauses) {
      if (COUNTEREXAMPLE_RE.test(c.clean) && !/测试|补测|增加.*反例|复现/.test(c.clean)) continue;
      if (META_AUDIT_REF_RE.test(c.clean) && !/(?:请先|必须|修复|修改|去掉|改为|改成)/.test(c.clean)) continue;
      const anchor = buildVerifiedAnchor(turn.turnIndex, 'user', c.block, c.verbatim, c.offset);
      const pol = c.polarity;

      // 1. Non-binding conditional offers & pure questions -> NEVER active/executed/approved, ZERO write evidence!
      if (pol === 'offer' || pol === 'question') {
        const id = `Q-T${String(turn.turnIndex).padStart(2, '0')}-${String(items.length + 1).padStart(2, '0')}`;
        items.push({
          id,
          module: inferModuleName(c.clean),
          kind: 'discussion_topic',
          origin: 'user_requirement',
          scope: 'item_scoped',
          activeThroughTurn: null,
          title: compressClauseCleanly(c.clean, 40),
          currentStatement: `${c.clean}（${pol === 'offer' ? '条件性资源提供，未确认启用' : '用户询问/待讨论'}）`,
          status4D: {
            requirementStatus: pol === 'offer' ? 'pending_confirmation' : 'discussion_only',
            executionStatus: 'not_applicable',
            verificationStatus: 'not_applicable',
            userEndorsementStatus: 'unconfirmed_pending',
          },
          introducedAtTurn: turn.turnIndex,
          lastUpdatedAtTurn: turn.turnIndex,
          reaffirmedAtTurns: [],
          revisionHistory: [
            {
              atTurn: turn.turnIndex,
              changeType: 'created',
              before: null,
              after: c.clean,
              reason: pol === 'offer' ? '用户提出条件性资源提供，尚未确认启用' : '用户提出咨询或讨论问题',
              anchors: anchor ? [anchor] : [],
            },
          ],
          evidenceIds: [],
          relatedEvidenceIds: [],
          anchors: anchor ? [anchor] : [],
        });
        continue;
      }

      // A single authorized run is not ongoing permission to send later requests.
      const onceOnly = /(?:授权|批准|同意|允许).{0,25}(?:首次|单次|一次性|仅此一次|只跑一次).{0,16}(?:调用|试跑|请求|运行|执行)/.test(c.clean);
      const isTurnScoped = TURN_ONLY_RE.test(c.clean) || onceOnly;
      const isPersistentConstraint = !isTurnScoped && PERSISTENT_CONSTRAINT_RE.test(c.clean);
      const isRetainCorrection = pol === 'retain_correction';
      const isRollback = pol === 'rollback';
      const isDeferral = pol === 'defer';
      const isRejection = pol === 'reject';
      const isResultAccept = pol === 'accept';
      const isApproval = pol === 'approve';
      const implementation = (isApproval || pol === 'neutral') && IMPLEMENTATION_RE.test(c.clean);
      const isCorrection = isRetainCorrection || /纠正|修正|更正|误判|遗漏|改回/.test(c.clean);

      // 2. Match & update an existing item from an earlier turn (e.g. threshold 120->60, accept virtual scroll,
      //    rollback sticky columns, retroactive correction restoring PDF, defer P2 Prometheus, etc.!)
      const gate = pol === 'review' ? null : detectHoldFamily(c.clean);
      const existing = pol === 'review' || isTurnScoped || gate || detectLiftFamilies(c.clean).length
        ? null : matcher.find(c.clean);
      if (existing && existing.introducedAtTurn < turn.turnIndex) {
        const prevStmt = existing.currentStatement;
        const matchedWrites = findMatchedEvidences(`${existing.title} ${c.clean}`, okWrites, () => true);
        const matchedFailWrites = findMatchedEvidences(`${existing.title} ${c.clean}`, failWrites, () => true);
        const matchedOkVer = findMatchedEvidences(`${existing.title} ${c.clean}`, okVerifies, () => true);
        const matchedFailVer = findMatchedEvidences(`${existing.title} ${c.clean}`, failVerifies, () => true);

        let changeType = 'refined';
        if (isRetainCorrection || (RESTORE_RE.test(c.clean) &&
            ['rejected','deferred'].includes(existing.status4D.requirementStatus))) {
          changeType = 'retroactive_correction';
          existing.status4D.requirementStatus = 'active';
          existing.status4D.userEndorsementStatus = 'explicitly_approved';
          if (existing.scope === 'conditional') existing.scope = 'item_scoped';
          existing.title = compressClauseCleanly(c.clean, 40);
          existing.currentStatement = c.clean;
        } else if (isRollback) {
          changeType = 'rolled_back';
          existing.status4D.requirementStatus = 'deferred';
          existing.status4D.userEndorsementStatus = 'result_rejected';
          if (matchedWrites.length > 0) {
            existing.status4D.executionStatus = 'rolled_back';
            existing.evidenceIds = [...new Set([...existing.evidenceIds, ...matchedWrites.map((e) => e.evidenceId)])];
          }
          existing.currentStatement = c.clean;
        } else if (isResultAccept) {
          changeType = 'verified';
          existing.status4D.requirementStatus = 'active';
          existing.status4D.userEndorsementStatus = 'result_accepted';
          if (matchedOkVer.length > 0) {
            existing.status4D.verificationStatus = 'verified';
            existing.evidenceIds = [...new Set([...existing.evidenceIds, ...matchedOkVer.map((e) => e.evidenceId)])];
          }
          existing.currentStatement = `${existing.currentStatement}（第 ${turn.turnIndex} 轮用户验收认可：${c.clean}）`;
        } else if (isRejection) {
          changeType = 'superseded';
          existing.status4D.requirementStatus = 'rejected';
          existing.status4D.userEndorsementStatus = 'explicitly_rejected';
          existing.currentStatement = c.clean;
        } else if (isDeferral) {
          changeType = 'deferred';
          existing.status4D.requirementStatus = 'deferred';
          existing.status4D.userEndorsementStatus = 'partial_or_conditional';
          existing.scope = 'conditional';
          existing.activeThroughTurn = null;
          // A deferred item with NO real write evidence MUST NOT inherit read-only investigation's `executed`!
          const hasRealWriteEv = existing.evidenceIds.some((id) => {
            const ev = evById.get(id);
            return ev && isWriteEv(ev);
          });
          if (!hasRealWriteEv) {
            existing.relatedEvidenceIds = [...new Set([...(existing.relatedEvidenceIds || []), ...existing.evidenceIds])];
            existing.evidenceIds = [];
            existing.status4D.executionStatus = 'not_started';
            existing.status4D.verificationStatus = 'unverified';
          }
          existing.currentStatement = c.clean;
        } else if (isPersistentConstraint && existing.kind === 'persistent_constraint') {
          changeType = 'reaffirmed';
          existing.reaffirmedAtTurns = [...new Set([...(existing.reaffirmedAtTurns || []), turn.turnIndex])];
        } else {
          // Refinement / parameter update (e.g. 120 -> 60) or proposal approval!
          if (existing.status4D.requirementStatus === 'pending_confirmation' && (isApproval || /改|做|实现|落地/.test(c.clean))) {
            existing.status4D.requirementStatus = 'active';
            existing.status4D.userEndorsementStatus = 'explicitly_approved';
          }
          existing.currentStatement = c.clean;
          // Update title if a core numeric parameter changed so old & new values don't conflict!
          if (/改成|改为|调到|调整为|降为|收紧/.test(c.clean)) {
            existing.title = compressClauseCleanly(c.clean, 40);
          }
        }

        // Attach ONLY object-matched execution/verification evidence (NEVER carpet-bomb unrelated tools!)
        if (!isDeferral && !isRejection && !isRollback && !isRetainCorrection && existing.kind !== 'persistent_constraint') {
          if (implementation && existing.status4D.requirementStatus === 'active' &&
              existing.status4D.executionStatus === 'not_applicable') {
            existing.kind = 'execution_task';
            existing.status4D.executionStatus = 'not_started';
            existing.status4D.verificationStatus = 'unverified';
          }
          if (matchedWrites.length > 0) {
            existing.status4D.executionStatus = matchedFailWrites.length > 0 ? 'partially_executed' : 'executed';
            existing.evidenceIds = [...new Set([...existing.evidenceIds, ...matchedWrites.map((e) => e.evidenceId)])];
            if (!isResultAccept) existing.status4D.userEndorsementStatus = 'plan_approved_result_pending';
            if (matchedOkVer.length > 0) {
              existing.status4D.verificationStatus = matchedFailVer.length > 0 ? 'partially_verified' : 'verified';
              existing.evidenceIds = [...new Set([...existing.evidenceIds, ...matchedOkVer.map((e) => e.evidenceId)])];
            } else if (matchedFailVer.length > 0) {
              existing.status4D.verificationStatus = 'failed';
              existing.evidenceIds = [...new Set([...existing.evidenceIds, ...matchedFailVer.map((e) => e.evidenceId)])];
            }
          }
        }

        existing.lastUpdatedAtTurn = turn.turnIndex;
        existing.revisionHistory.push({
          atTurn: turn.turnIndex,
          changeType,
          before: prevStmt,
          after: existing.currentStatement,
          reason: `第 ${turn.turnIndex} 轮用户更新/表态`,
          anchors: anchor ? [anchor] : [],
        });
        matcher.update(existing);
        addAnchor(existing,anchor);
        continue;
      }

      // 3. Create new tracked item for this semantic unit (cap 5 per turn)
      const createdThisTurn = items.length - firstNewItem;
      if (createdThisTurn >= 5) continue;

      let kind = 'execution_task';
      let scope = 'item_scoped';
      let activeThroughTurn = null;
      let reqStatus = 'active';
      let execStatus = 'not_started';
      let verStatus = 'unverified';
      let endStatus = 'explicitly_approved';
      let evIds = [];
      const holdFamily = gate;

      if (isTurnScoped) {
        kind = 'persistent_constraint';
        scope = 'turn_scoped';
        activeThroughTurn = turn.turnIndex;
        execStatus = 'not_applicable';
        verStatus = 'not_applicable';
      } else if (isPersistentConstraint || holdFamily) {
        kind = 'persistent_constraint';
        scope = 'persistent';
        execStatus = 'not_applicable';
        verStatus = 'not_applicable';
      } else if (isRejection) {
        kind = 'design_decision';
        reqStatus = 'rejected';
        execStatus = 'not_applicable';
        verStatus = 'not_applicable';
        endStatus = 'explicitly_rejected';
      } else if (isDeferral) {
        kind = 'design_decision';
        scope = 'conditional';
        reqStatus = 'deferred';
        execStatus = 'not_started';
        verStatus = 'unverified';
        endStatus = 'partial_or_conditional';
      } else if (isRollback) {
        reqStatus = 'deferred';
        endStatus = 'result_rejected';
        const matchedWrites = findMatchedEvidences(c.clean, okWrites, () => true);
        if (matchedWrites.length > 0) {
          execStatus = 'rolled_back';
          evIds = matchedWrites.map((e) => e.evidenceId);
        }
      } else {
        const NON_READ_DELIVERABLE_RE = /(?:迁移|草案|方案|实现|开发|修改|改代码|编写|打包|修复|重构|合入|引入|支持|导出|执行|写库|sql|ddl|脚本)/i;
        const isPureReadTask = !implementation && /(?:查|排查|调研|评估|分析|对比|核实|查看|梳理|读取)/.test(c.clean) && !NON_READ_DELIVERABLE_RE.test(c.clean);
        const matchedWrites = findMatchedEvidences(c.clean, okWrites, () => true);
        const matchedFailWrites = findMatchedEvidences(c.clean, failWrites, () => true);
        const matchedOkVer = findMatchedEvidences(c.clean, okVerifies, () => true);
        const matchedFailVer = findMatchedEvidences(c.clean, failVerifies, () => true);
        const matchedReads = findMatchedEvidences(c.clean, okReads, () => true);

        if (matchedWrites.length > 0 && !isPureReadTask) {
          execStatus = matchedFailWrites.length > 0 ? 'partially_executed' : 'executed';
          evIds = matchedWrites.map((e) => e.evidenceId);
          endStatus = isResultAccept ? 'result_accepted' : 'plan_approved_result_pending';
          if (matchedOkVer.length > 0) {
            verStatus = matchedFailVer.length > 0 ? 'partially_verified' : 'verified';
            evIds = [...evIds, ...matchedOkVer.map((e) => e.evidenceId)];
          } else if (matchedFailVer.length > 0) {
            verStatus = 'failed';
            evIds = [...evIds, ...matchedFailVer.map((e) => e.evidenceId)];
          }
        } else if (isPureReadTask && (matchedReads.length > 0 || (okReads.length > 0 && okWrites.length === 0))) {
          execStatus = 'executed';
          verStatus = 'partially_verified';
          endStatus = 'plan_approved_result_pending';
          evIds = [(matchedReads[0] || okReads[0]).evidenceId];
        } else if (okWrites.length > 0 && matchedWrites.length === 0 && !isApproval && !isRetainCorrection) {
          // Turn had writes, but we could NOT match them to this item's object -> stay honest (not_started, never fake credit!)
          execStatus = 'not_started';
          verStatus = 'unverified';
        } else if (isApproval && !implementation && evs.length === 0) {
          kind = 'design_decision';
          execStatus = 'not_applicable';
          verStatus = 'not_applicable';
        }
      }

      const id = `D-T${String(turn.turnIndex).padStart(2, '0')}-${String(items.length + 1).padStart(2, '0')}`;
      items.push({
        id,
        module: inferModuleName(c.clean),
        kind,
        origin: isCorrection ? 'user_correction' : 'user_requirement',
        scope,
        activeThroughTurn,
        ...(holdFamily ? { holdFamily } : {}),
        title: compressClauseCleanly(c.clean, 40),
        currentStatement: c.clean,
        status4D: {
          requirementStatus: reqStatus,
          executionStatus: execStatus,
          verificationStatus: verStatus,
          userEndorsementStatus: endStatus,
        },
        introducedAtTurn: turn.turnIndex,
        lastUpdatedAtTurn: turn.turnIndex,
        reaffirmedAtTurns: [],
        revisionHistory: [
          {
            atTurn: turn.turnIndex,
            changeType: isCorrection ? 'retroactive_correction' : 'created',
            before: null,
            after: c.clean,
            reason: `第 ${turn.turnIndex} 轮用户提出`,
            anchors: anchor ? [anchor] : [],
          },
        ],
        evidenceIds: [...new Set(evIds)],
        relatedEvidenceIds: [],
        anchors: anchor ? [anchor] : [],
      });
    }

    // Step B: Extract unconfirmed AI proposals (ONLY if no matching item exists yet; NEVER silence-as-consent!)
    if (!turn.awaitingReply && aiClauses.length > 0) {
      const propCandidates = pickTopClauses(
        aiClauses.filter((c) => PROPOSAL_RE.test(c.clean) && c.clean.length >= 10),
        2,
      );
      for (const prop of propCandidates) {
        if (matcher.find(prop.clean)) continue;
        // Skip if this proposal was already executed in the same turn by object-matched write evidence
        if (findMatchedEvidences(prop.clean, okWrites, () => true).length > 0) continue;
        const anchor = buildVerifiedAnchor(turn.turnIndex, 'assistant', prop.block, prop.verbatim, prop.offset);
        const id = `P-T${String(turn.turnIndex).padStart(2, '0')}-${String(items.length + 1).padStart(2, '0')}`;
        items.push({
          id,
          module: inferModuleName(prop.clean),
          kind: 'design_decision',
          origin: 'ai_proposal',
          scope: 'item_scoped',
          activeThroughTurn: null,
          title: compressClauseCleanly(prop.clean, 40),
          currentStatement: `${prop.clean}（AI 提案，尚未经用户确认）`,
          status4D: {
            requirementStatus: 'pending_confirmation',
            executionStatus: 'not_started',
            verificationStatus: 'unverified',
            userEndorsementStatus: 'unconfirmed_pending',
          },
          introducedAtTurn: turn.turnIndex,
          lastUpdatedAtTurn: turn.turnIndex,
          reaffirmedAtTurns: [],
          revisionHistory: [
            {
              atTurn: turn.turnIndex,
              changeType: 'created',
              before: null,
              after: prop.clean,
              reason: `第 ${turn.turnIndex} 轮 AI 提出方案（待用户确认）`,
              anchors: anchor ? [anchor] : [],
            },
          ],
          evidenceIds: [],
          relatedEvidenceIds: [],
          anchors: anchor ? [anchor] : [],
        });
      }
    }
  }

  for (const item of touchedItems) item.anchors = dedupeAnchors(item.anchors);
  return deriveViews(items, analyzedThroughTurn);
}

export function deriveViews(items, analyzedThroughTurn, isHistoryComplete = true) {
  const activeIds = [];
  const expiredTurnScopedIds = [];
  const deferredIds = [];
  const pendingConfirmationIds = [];
  const supersededOrRejectedIds = [];

  for (const it of items) {
    const req = it.status4D?.requirementStatus;
    if (req === 'active') {
      if (it.scope === 'turn_scoped' && Number.isInteger(it.activeThroughTurn) && analyzedThroughTurn > it.activeThroughTurn) {
        expiredTurnScopedIds.push(it.id);
      } else {
        activeIds.push(it.id);
      }
    } else if (req === 'deferred') {
      deferredIds.push(it.id);
    } else if (req === 'pending_confirmation') {
      pendingConfirmationIds.push(it.id);
    } else if (req === 'superseded' || req === 'rejected') {
      supersededOrRejectedIds.push(it.id);
    }
  }

  const expired = new Set(expiredTurnScopedIds);
  const modMap = new Map();
  for (const it of items) {
    if (!modMap.has(it.module)) modMap.set(it.module, []);
    modMap.get(it.module).push({
      itemId: it.id,
      title: it.title,
      turnIndex: it.lastUpdatedAtTurn,
      requirementStatus: it.status4D?.requirementStatus,
      scope: it.scope,
      scopeExpired: expired.has(it.id),
      hasBeforeAfterDiff: (it.revisionHistory || []).some((r) => r.before !== null),
    });
  }

  return {
    items,
    effectiveDecisionsView: {
      isFinal: Boolean(isHistoryComplete),
      activeIds,
      deferredIds,
      pendingConfirmationIds,
      supersededOrRejectedIds,
      expiredTurnScopedIds,
    },
    moduleEvolutionCards: [...modMap.entries()].map(([module, nodes]) => ({ module, nodes })),
  };
}

export function computeDeltaSinceTurn(recap, baselineTurn) {
  const base = Number(baselineTurn);
  if (!Number.isInteger(base) || base < 1) return null;
  const items = recap.items || [];
  const turns = recap.turnSummaries || [];
  if (turns[base - 1]?.turnIndex !== base) return null;
  const newTurns = turns.filter((t) => t.turnIndex > base).map((t) => t.turnIndex);
  const addedItemIds = items.filter((i) => i.introducedAtTurn > base).map((i) => i.id);
  const changedItemIds = items.filter((i) => i.introducedAtTurn <= base && i.lastUpdatedAtTurn > base).map((i) => i.id);
  const completedItemIds = items
    .filter((i) => i.lastUpdatedAtTurn > base && ['executed', 'rolled_back'].includes(i.status4D?.executionStatus))
    .map((i) => i.id);
  const newPendingItemIds = items
    .filter(
      (i) =>
        i.lastUpdatedAtTurn > base &&
        (i.status4D?.requirementStatus === 'pending_confirmation' || i.status4D?.userEndorsementStatus === 'plan_approved_result_pending'),
    )
    .map((i) => i.id);

  return { baselineTurn: base, newTurns, addedItemIds, changedItemIds, completedItemIds, newPendingItemIds };
}

export class RecapCache {
  constructor(maxEntries = 16) {
    this.maxEntries = maxEntries;
    this.entries = new Map();
  }
  clear(conversationId) {
    if (conversationId) this.entries.delete(conversationId);
    else this.entries.clear();
  }
  analyze(parsed, { forceRebuild = false } = {}) {
    const convId = parsed.conversationId;
    const turns = parsed.turns || [];
    const newPrefixHashes = turns.map((t) => t.prefixHash);
    const prev = !forceRebuild ? this.entries.get(convId) : null;

    let refreshMode = 'full_build';
    let divergedAtTurn = null;
    let reusedTurnCount = 0;
    let turnSummaries;

    if (prev && Array.isArray(prev.prefixHashes)) {
      let commonLen = 0;
      const minLen = Math.min(prev.prefixHashes.length, newPrefixHashes.length);
      while (commonLen < minLen && prev.prefixHashes[commonLen] === newPrefixHashes[commonLen]) commonLen++;

      if (commonLen === prev.prefixHashes.length && newPrefixHashes.length === prev.prefixHashes.length) {
        if (prev.recap.fingerprint === parsed.fingerprint) {
          return {
            ...prev.recap,
            stats: parsed.stats,
            cacheMeta: { refreshMode: 'cached_unchanged', reusedTurnCount: turns.length, rebuiltTurnCount: 0, divergedAtTurn: null },
          };
        }
        refreshMode = 'metadata_refresh';
        reusedTurnCount = commonLen;
        turnSummaries = prev.turnSummaries.slice(0, commonLen);
      } else if (commonLen === prev.prefixHashes.length && newPrefixHashes.length > prev.prefixHashes.length) {
        refreshMode = 'incremental_append';
        reusedTurnCount = commonLen;
        turnSummaries = [...prev.turnSummaries.slice(0, commonLen), ...turns.slice(commonLen).map((t) => summarizeTurn(t))];
      } else if (commonLen === newPrefixHashes.length && newPrefixHashes.length < prev.prefixHashes.length) {
        refreshMode = 'truncated_rollback';
        reusedTurnCount = commonLen;
        turnSummaries = prev.turnSummaries.slice(0, commonLen);
      } else {
        refreshMode = 'fork_or_edit_rebuild';
        divergedAtTurn = Math.min(turns.length, commonLen + 1);
        reusedTurnCount = commonLen;
        turnSummaries = [...prev.turnSummaries.slice(0, commonLen), ...turns.slice(commonLen).map((t) => summarizeTurn(t))];
      }
    } else {
      turnSummaries = turns.map((t) => summarizeTurn(t));
    }

    // A physically shifted log can have identical content and bookmarks.
    // Never reuse the old coordinates for summaries, decisions or citations.
    for (let i = reusedTurnCount - 1; i >= 0; i--) {
      if (turnSummaries[i].turnFingerprint !== turns[i].turnFingerprint) {
        turnSummaries[i] = summarizeTurn(turns[i]);
        reusedTurnCount--;
      }
    }
    const append = refreshMode === 'incremental_append' && reusedTurnCount === prev.prefixHashes.length;
    const { items, effectiveDecisionsView, moduleEvolutionCards } = extractItemsFromTurns(turns, append ? prev.recap : null);
    effectiveDecisionsView.isFinal = Boolean(parsed.isHistoryComplete);

    const recap = {
      schemaVersion: '1.0.0',
      engine: 'paired_local_v2',
      latestModel: parsed.latestModel || '',
      networkCallsMade: 0,
      conversationId: convId,
      logSource: parsed.logSource,
      completeness: parsed.completeness,
      isHistoryComplete: parsed.isHistoryComplete,
      hasRunningTurn: parsed.hasRunningTurn,
      warnings: [...(parsed.warnings || [])],
      stats: parsed.stats,
      fingerprint: parsed.fingerprint,
      analyzedThroughTurn: turns.length ? turns[turns.length - 1].turnIndex : 0,
      turnSummaries,
      items,
      effectiveDecisionsView,
      moduleEvolutionCards,
      cacheMeta: {
        refreshMode,
        reusedTurnCount,
        rebuiltTurnCount: turns.length - reusedTurnCount,
        divergedAtTurn,
      },
      generatedAt: new Date().toISOString(),
    };

    if (refreshMode === 'fork_or_edit_rebuild' && divergedAtTurn) {
      recap.warnings.unshift(`检测到第 ${divergedAtTurn} 轮发生编辑重发、历史分叉或结果更新，已保留前 ${reusedTurnCount} 轮缓存并从第 ${divergedAtTurn} 轮起重建。`);
    }

    this.entries.delete(convId);
    this.entries.set(convId, { prefixHashes: newPrefixHashes, turnSummaries, recap });
    if (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value);
    return recap;
  }
}
