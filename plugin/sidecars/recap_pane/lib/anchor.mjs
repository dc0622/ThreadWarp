/**
 * Deterministic Local Original-Text Anchor Resolver (reused & self-contained from M0 spec).
 *
 * Guarantees:
 *  - Verifies exact verbatim UTF-16 substring match inside the target block.
 *  - Binds coordinates to `expectedBlockHash` so edits/forks invalidate stale offsets.
 *  - Preserves version-bound offsets and uses context hints for unpositioned quotes;
 *    returns `ambiguous_user_pick_required` (no blind jump) if unresolved, and
 *    `not_found_no_jump` on zero hit.
 */
import { createHash } from 'node:crypto';

export function hashBlockText(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex').slice(0, 16);
}

// Preserve UTF-16 source coordinates while keeping each bounded excerpt valid.
// Offsets between the two halves of a surrogate pair move inward.
export function sourceSlice(text, start, end) {
  start = Math.max(0, start);
  if (start > 0 && /[\uDC00-\uDFFF]/.test(text[start])) start++;
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
  return text.slice(start, end);
}

export function findVerbatimHits(text, quote) {
  const s = String(text ?? '');
  const q = String(quote ?? '');
  if (!q) return [];
  const hits = [];
  let pos = 0;
  while (true) {
    const idx = s.indexOf(q, pos);
    if (idx === -1) break;
    hits.push(idx);
    pos = idx + 1;
  }
  return hits;
}

export function resolveAnchorLocally(turns, rawAnchor) {
  const turn = turns?.find((t) => t.turnIndex === rawAnchor?.turnIndex);
  if (!turn) {
    return { status: 'not_found_no_jump', autoJumpAllowed: false, resolvedCharOffset: null, resolvedMatchIndex: null, hitCount: 0, candidates: [], blockHash: null };
  }
  const blocks = rawAnchor.speaker === 'user' ? turn.userBlocks : turn.aiBlocks;
  const blk = blocks?.find((b) => b.blockId === rawAnchor.blockId);
  if (!blk || blk.isSource === false) {
    return { status: 'not_found_no_jump', autoJumpAllowed: false, resolvedCharOffset: null, resolvedMatchIndex: null, hitCount: 0, candidates: [], blockHash: null };
  }

  const blockHash = hashBlockText(blk.text);
  if (rawAnchor.expectedBlockHash && rawAnchor.expectedBlockHash !== blockHash) {
    return { status: 'stale_source_edited', autoJumpAllowed: false, resolvedCharOffset: null, resolvedMatchIndex: null, hitCount: 0, candidates: [], blockHash };
  }

  const hits = findVerbatimHits(blk.text, rawAnchor.exactQuote);
  if (hits.length === 0) {
    return { status: 'not_found_no_jump', autoJumpAllowed: false, resolvedCharOffset: null, resolvedMatchIndex: null, hitCount: 0, candidates: [], blockHash };
  }
  // An explicit, hash-bound selection is stronger than a nearby context hint.
  // Never redirect it to another occurrence, even if the quote is unique.
  if (rawAnchor.expectedBlockHash && rawAnchor.charOffset != null) {
    const index = hits.indexOf(rawAnchor.charOffset);
    if (index === -1) {
      return { status: 'stale_source_edited', autoJumpAllowed: false, resolvedCharOffset: null, resolvedMatchIndex: null, hitCount: hits.length, candidates: hits, blockHash };
    }
    return {
      status: hits.length === 1 ? 'resolved_unique' : 'resolved_by_exact_offset',
      autoJumpAllowed: true, resolvedCharOffset: hits[index], resolvedMatchIndex: index,
      hitCount: hits.length, candidates: hits, blockHash,
    };
  }
  if (hits.length === 1) {
    return { status: 'resolved_unique', autoJumpAllowed: true, resolvedCharOffset: hits[0], resolvedMatchIndex: 0, hitCount: 1, candidates: hits, blockHash };
  }

  if (rawAnchor.contextHint && String(rawAnchor.contextHint).trim().length > 0) {
    const hint = String(rawAnchor.contextHint);
    for (const radius of [16, 32, 64, 96]) {
      const matching = [];
      for (let idx = 0; idx < hits.length; idx++) {
        const h = hits[idx];
        const win = blk.text.slice(Math.max(0, h - radius), Math.min(blk.text.length, h + rawAnchor.exactQuote.length + radius));
        if (win.includes(hint)) matching.push({ offset: h, matchIndex: idx });
      }
      if (matching.length === 1) {
        return {
          status: 'resolved_by_context_hint',
          autoJumpAllowed: true,
          resolvedCharOffset: matching[0].offset,
          resolvedMatchIndex: matching[0].matchIndex,
          hitCount: hits.length,
          candidates: hits,
          blockHash,
        };
      }
      if (matching.length > 1) break;
    }
  }

  if (Number.isInteger(rawAnchor.charOffset) && hits.includes(rawAnchor.charOffset)) {
    return {
      status: 'resolved_by_exact_offset',
      autoJumpAllowed: true,
      resolvedCharOffset: rawAnchor.charOffset,
      resolvedMatchIndex: hits.indexOf(rawAnchor.charOffset),
      hitCount: hits.length,
      candidates: hits,
      blockHash,
    };
  }

  return {
    status: 'ambiguous_user_pick_required',
    autoJumpAllowed: false,
    resolvedCharOffset: null,
    resolvedMatchIndex: null,
    hitCount: hits.length,
    candidates: hits,
    blockHash,
  };
}

/**
 * Creates a verified version-bound AnchorRef directly from a known block and substring offset.
 */
export function buildVerifiedAnchor(turnIndex, speaker, block, exactQuote, preferredOffset = null) {
  const quote = String(exactQuote ?? '').trim();
  if (!block || block.isSource === false || !quote) return null;
  const text = String(block.text ?? '');
  const first = text.indexOf(quote);
  if (first < 0) return null;
  const chosenOffset = Number.isInteger(preferredOffset) && preferredOffset >= first &&
    text.startsWith(quote, preferredOffset) ? preferredOffset : first;
  // Most refs point at the first occurrence. Never allocate an array of all
  // later occurrences just to learn whether a context hint is needed.
  let matchIndex = 0;
  for (let pos = first; pos < chosenOffset; pos = text.indexOf(quote, pos + 1)) {
    matchIndex++;
  }
  const blockHash = hashBlockText(text);
  let contextHint;
  if (matchIndex || text.indexOf(quote, first + 1) >= 0) {
    const before = sourceSlice(text, chosenOffset - 14, chosenOffset).trim();
    const after = sourceSlice(text, chosenOffset + quote.length, chosenOffset + quote.length + 14).trim();
    contextHint = before || after || undefined;
  }
  return {
    turnIndex,
    speaker,
    blockId: block.blockId,
    sourceLine: block.sourceLine ?? null,
    stepIndex: block.stepIndex ?? null,
    blockLength: text.length,
    exactQuote: quote,
    charOffset: chosenOffset,
    resolvedCharOffset: chosenOffset,
    matchIndex,
    resolvedMatchIndex: matchIndex,
    expectedBlockHash: blockHash,
    ...(contextHint ? { contextHint } : {}),
  };
}

export function dedupeAnchors(list) {
  const seen = new Set();
  const out = [];
  for (const a of list || []) {
    if (!a || !a.blockId || !a.exactQuote) continue;
    const off = Number.isInteger(a.resolvedCharOffset) ? a.resolvedCharOffset : a.charOffset ?? 'unresolved';
    const key = `${a.turnIndex}|${a.speaker}|${a.blockId}|${a.expectedBlockHash || ''}|${off}|${a.exactQuote}|${a.contextHint || ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(a);
    }
  }
  return out;
}
