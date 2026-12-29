// Return one verified anchor per turn/side. Later occurrences are resolved on
// demand against the same transcript, keeping broad queries small in the UI.
import { buildVerifiedAnchor, sourceSlice } from './anchor.mjs';
import { isSource } from './evidence.mjs';

const COUNT_LIMIT = 50;

function findOccurrence(turnIndex, speaker, blocks, pattern, requested) {
  let count = 0, selected;
  // Read one extra match for accurate "50+" and next/previous affordances.
  const limit = requested === 'last' ? Infinity : Math.max(COUNT_LIMIT, requested);
  scan: for (const block of blocks) {
    if (!isSource(block)) continue;
    pattern.lastIndex = 0;
    for (let match; (match = pattern.exec(block.text));) {
      count++;
      if (requested === 'last' || count === requested) {
        selected = { block, text: match[0], start: match.index, occurrence: count };
      }
      if (count > limit) break scan;
    }
  }
  if (!selected) return null;
  const { block, text, start, occurrence } = selected;
  const anchor = buildVerifiedAnchor(turnIndex, speaker, block, text, start);
  if (!anchor) return null;
  const end = start + text.length;
  return {
    ...anchor, occurrence, hasNext: count > occurrence,
    hitCount: Math.min(count, COUNT_LIMIT), hitCountCapped: count > COUNT_LIMIT,
    contextBefore: (start > 16 ? '…' : '') + sourceSlice(block.text, start - 16, start).replace(/\s+/g, ' '),
    contextAfter: sourceSlice(block.text, end, end + 22).replace(/\s+/g, ' ') + (block.text.length > end + 22 ? '…' : ''),
  };
}

export function searchOriginals(parsed, conversationId, params) {
  const term = params.search.trim();
  if (!term || term.length > 256 || !term.isWellFormed()) return {ok:false,error:'搜索内容需为 1 到 256 个字符。'};
  if (params.fingerprint !== parsed.fingerprint) return {ok:false,error:'会话有变化，请刷新后再查看原文。'};
  const speaker = params.speaker ?? 'all';
  const turn = params.turn === undefined ? null : Number(params.turn);
  const occurrence = params.occurrence === 'last' ? 'last' : Number(params.occurrence ?? 1);
  if (!['all','user','assistant'].includes(speaker) ||
      (turn !== null && (!Number.isSafeInteger(turn) || turn < 1)) ||
      (params.occurrence !== undefined && (turn === null || speaker === 'all')) ||
      (occurrence !== 'last' && (!Number.isSafeInteger(occurrence) || occurrence < 1))) {
    return {ok:false,error:'请选择有效的发言方、轮次和命中位置。'};
  }
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(escaped, params.matchCase === '1' ? 'gu' : 'giu');
  const hits = [];
  for (const t of parsed.turns) {
    if (turn !== null && t.turnIndex !== turn) continue;
    for (const [side, blocks] of [['user',t.userBlocks],['assistant',t.aiBlocks]]) {
      if (speaker !== 'all' && speaker !== side) continue;
      const hit = findOccurrence(t.turnIndex, side, blocks, pattern, occurrence);
      if (hit) hits.push(hit);
    }
    if (turn !== null) break;
  }
  return {ok:true,conversationId,hits};
}
