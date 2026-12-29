/**
 * Lossless Read-Only Antigravity Transcript Parser & Prefix-Chain Fingerprinter (v1.1).
 *
 * Hard Guarantees:
 *  - Strictly reads ONE bound conversation resolved via `resolveTranscriptFiles`.
 *  - Prefers `transcript_full.jsonl`; falls back to `transcript.jsonl` with explicit
 *    `completeness: 'partial_compact_log_only'` (`isHistoryComplete: false`).
 *  - ONLY captures `ask_question_answer` user blocks when a `GENERIC` row is strictly
 *    paired 1:1 with a preceding `tool_call` named `ask_question` (never misclassifying
 *    `run_command` stdout that happens to print old `A1:` text!).
 *  - Extracts `o.media` BEFORE checking empty user text so image-only turns explicitly
 *    describe their attachments (never labelled "空消息").
 *  - Keeps `@[Quote]` host metadata in `turn.quotedReferences` separately from explicit
 *    user requirements so quoted old proposals are never re-extracted as new active demands.
 *  - Marks trailing turns without a final AI reply (e.g. just-sent USER_INPUT or running
 *    tool loop) as `awaitingReply` / `inProgress` and `isHistoryComplete = false`.
 *  - Includes tool `targetPaths`, `toolName`, `summary`, `outcomeStatus`, `exitCode`,
 *    `attachments`, `quotedReferences`, and `subagentMerges` in `turnFingerprint` / `prefixHash`.
 */
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { MAX_TRANSCRIPT_BYTES, readSafeFileUtf8, resolveTranscriptFiles } from './paths.mjs';
import { hashBlockText, sourceSlice } from './anchor.mjs';

const sha16 = (s) => createHash('sha256').update(String(s ?? ''), 'utf8').digest('hex').slice(0, 16);

export function classifyToolStrict(toolName, args = {}) {
  if (toolName === 'write_file') return 'write_file';
  if (toolName === 'edit_file' || toolName === 'replace_file_content' || toolName === 'multi_replace_file_content') {
    return 'edit_file';
  }
  if (toolName === 'invoke_subagent' || toolName === 'send_message' || toolName === 'run_workflow') return 'subagent';
  if (toolName === 'mcp_lcu_js' || toolName === 'mcp_lcu_js_reset') return 'ui_action';
  if (toolName === 'run_command') {
    const rawCmd = String(args?.CommandLine || '');
    const stripped = rawCmd
      .replace(/<<['"]?(\w+)['"]?[\s\S]*?\n\1\b/g, '')
      .replace(/2>\s*\/dev\/null/g, '')
      .replace(/&\s*>\s*\/dev\/null/g, '')
      .replace(/>\/dev\/null/g, '')
      .replace(/=>/g, ' ');
    if (
      /\b(rm\s+-rf|mkdir\s|mv\s|cp\s|touch\s|patch\s|npm\s+install|pnpm\s+install|git\s+commit|git\s+apply|curl\s.*DeleteConversation|curl\s.*CreateConversation)\b/.test(
        stripped,
      )
    ) {
      return 'write_cmd';
    }
    if (/(?:^|\s)1?>\s*[^&\s]/.test(stripped) && !/node\s+-e\s+['"]/.test(rawCmd)) {
      return 'write_cmd';
    }
    if (
      /\b(node\s+--check|node\s+.*(?:test|verify|replay|validate)|agy\s+plugin\s+validate|npm\s+test|vitest|jest|pytest|cargo\s+test|go\s+test)\b/.test(
        rawCmd,
      )
    ) {
      return 'verify_cmd';
    }
    return 'read_only';
  }
  return 'read_only';
}

// Keep a bounded set of matchers so long batches of the same tool scan each
// unlabelled result once per format, even when many results are missing.
const resultPatterns = new Map([
  ['run_command', /Command exited with code \d+|Background command|still running|Encountered error|output was truncated|Command output:/i],
  ['write_file', /Created file|Wrote|Appended|Encountered error/i],
  ['edit_file', /Applied \d+ edit|Made 1 replacement|Encountered error/i],
  ['read_file', /Showing lines|Partial read|Image|Resource offloaded|Encountered error|output was truncated/i],
  ['search_web', /The search for|returned the following|Encountered error/i],
  ['ask_question', /\bA1:\s|Encountered error/i],
]);
const anyResult = /[\s\S]/;
const progressResult = /\bOK\b|Updated|Encountered error/i;
const agentResult = /conversationId|Subagent|Message|tasks|Encountered error|OK/i;
for (const name of ['update_steps', 'update_focus']) resultPatterns.set(name, progressResult);
for (const name of ['invoke_subagent', 'send_message', 'manage_subagents', 'manage_task']) resultPatterns.set(name, agentResult);

function startsUserTurn(row) {
  return row.type === 'USER_INPUT' && (row.source === 'USER_EXPLICIT' || (!row.source && typeof row.content === 'string'));
}

// A result may have its own event ID as well as a reference to the call.
const invalidId = Symbol('invalid tool reference');
function toolReference(row, result = false) {
  const ids = [row?.tool_call_id, row?.call_id];
  if (!result || ids.every(id => id == null || id === '')) ids.push(row?.id);
  const values = new Set(ids.filter(id => id != null && id !== ''));
  if (!values.size) return null;
  const [id] = values;
  const valid = (typeof id === 'string' && id.trim() === id) || Number.isSafeInteger(id);
  return values.size === 1 && valid ? id : invalidId;
}

// Keep a single owner only. Repeated keys are ambiguous, even if the counts agree.
function recordUnique(map, key, value) {
  map.set(key, map.has(key) ? null : value);
}

function pairToolResults(calls, results) {
  const callIds = calls.map(call => toolReference(call));
  const owners = new Map(), identified = new Map(), anonymous = new Map();
  let ordered = calls.length === results.length;
  callIds.forEach((id, i) => { if (id !== null) recordUnique(owners, id, i); });
  results.forEach((entry, i) => {
    const id = toolReference(entry.row, true);
    if (id === null) anonymous.set(i, entry);
    else {
      // One out-of-order ID invalidates positional evidence for the whole batch.
      if (id === invalidId || owners.get(id) !== i) ordered = false;
      recordUnique(identified, id, entry);
    }
  });

  const pairs = new Map(), pending = new Map();
  const fits = (pattern, entry) => {
    const content = String(entry.row.content || '');
    // A command can print a transcript that itself contains A1: lines.
    if (pattern === resultPatterns.get('ask_question') &&
        /^\s*(?:Command output:|Command exited with code |Background command\b|Showing lines )/im.test(content)) return false;
    return pattern.test(content);
  };
  for (const [i, id] of callIds.entries()) {
    if (id === invalidId || (id !== null && owners.get(id) !== i)) continue;
    const pattern = resultPatterns.get(calls[i]?.name) || anyResult;
    // Identified results are reserved for their owner, never available to fallback.
    if (identified.has(id)) {
      const paired = identified.get(id);
      if (paired && (fits(pattern, paired) ||
          (calls[i]?.name === 'run_command' && Number.isSafeInteger(paired.row.exit_code)))) {
        pairs.set(i, { paired, pairingMode: 'paired_id_verified' });
      }
    } else if (ordered && anonymous.has(i) && fits(pattern, results[i])) {
      pairs.set(i, { paired: results[i], pairingMode: 'paired_positional_verified' });
      anonymous.delete(i);
    } else {
      recordUnique(pending, pattern, i);
    }
  }

  // For incomplete legacy batches, a compatible match must be unique both ways.
  const candidates = new Map(), claimants = new Map();
  for (const [pattern, i] of pending) {
    for (const entry of anonymous.values()) {
      if (!fits(pattern, entry)) continue;
      if (i !== null) recordUnique(candidates, i, entry);
      recordUnique(claimants, entry, i);
    }
  }
  for (const [i, paired] of candidates) {
    if (paired && claimants.get(paired) === i && calls[i]?.name !== 'ask_question') {
      pairs.set(i, { paired, pairingMode: 'paired_compatible_verified' });
    }
  }
  return pairs;
}

function classifyResultOutcome(toolName, row) {
  const c = String(row?.content || '');
  if (row?.status === 'ERROR' || row?.error) {
    return { succeeded: false, outcomeStatus: 'failed', exitCode: Number.isInteger(row?.exit_code) ? row.exit_code : null };
  }
  if (Number.isInteger(row?.exit_code)) {
    return { succeeded: row.exit_code === 0, outcomeStatus: row.exit_code === 0 ? 'succeeded' : 'failed', exitCode: row.exit_code };
  }
  if (/(?:^|\n)Encountered error in tool execution:|(?:^|\n)Error executing tool/i.test(c)) {
    return { succeeded: false, outcomeStatus: 'failed', exitCode: null };
  }
  const exitMatch = c.match(/Command exited with code (\d+)/);
  if (exitMatch) {
    const code = Number(exitMatch[1]);
    return { succeeded: code === 0, outcomeStatus: code === 0 ? 'succeeded' : 'failed', exitCode: code };
  }
  if (toolName === 'run_command') {
    return { succeeded: null, outcomeStatus: 'unknown', exitCode: null };
  }
  if (toolName === 'read_file' && /(?:Showing lines|Partial read|Image|Resource offloaded)/i.test(c)) {
    return { succeeded: true, outcomeStatus: 'succeeded', exitCode: null };
  }
  if (/Created file|Applied \d+ edit|Made 1 replacement|The search for|\bA1:\s|\bOK\b|"ok":\s*true/i.test(c)) {
    return { succeeded: true, outcomeStatus: 'succeeded', exitCode: null };
  }
  return { succeeded: null, outcomeStatus: 'unknown', exitCode: null };
}

function extractTargetNames(toolName, args = {}) {
  const names = [];
  if (typeof args?.Path === 'string' && args.Path.trim()) {
    names.push(basename(args.Path.trim()));
  }
  if (typeof args?.TargetFile === 'string' && args.TargetFile.trim()) {
    names.push(basename(args.TargetFile.trim()));
  }
  if (toolName === 'run_command' && typeof args?.CommandLine === 'string') {
    for (const m of args.CommandLine.matchAll(/([a-zA-Z0-9_.-]+\.(?:mjs|cjs|js|ts|tsx|json|html|css|py|md|sh|patch|sql))\b/g)) {
      if (names.length < 6) names.push(m[1]);
    }
  }
  return [...new Set(names)];
}

function extractUserContent(rawContent, rowMedia = [], tid = 'T01') {
  const raw = String(rawContent || '');
  const attachments = [];
  const quotedReferences = [];

  for (const m of raw.matchAll(/\[Attachment:\s*([^\s(\]]+)(?:\s*\(([^)]+)\))?\]/gi)) {
    const mime = m[1] || 'application/octet-stream';
    const filePath = m[2] || '';
    attachments.push({
      attachmentId: sha16(`${tid}|inline|${mime}|${filePath}`),
      mediaType: mime,
      name: filePath ? basename(filePath) : 'attachment',
      visionAnalyzed: false,
    });
  }

  if (Array.isArray(rowMedia)) {
    for (let mi = 0; mi < rowMedia.length; mi++) {
      const m = rowMedia[mi];
      const mime = m?.mime_type || m?.mimeType || 'image/*';
      const name = m?.uri ? basename(String(m.uri)) : `image-${mi + 1}`;
      if (!attachments.some((a) => a.name === name && a.mediaType === mime)) {
        attachments.push({
          attachmentId: sha16(`${tid}|media|${mi}|${mime}|${name}`),
          mediaType: mime,
          name,
          visionAnalyzed: false,
        });
      }
    }
  }

  const reqMatch = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  const metaMatch = raw.match(/<ADDITIONAL_METADATA>([\s\S]*?)<\/ADDITIONAL_METADATA>/);
  let text = (reqMatch ? reqMatch[1] : raw).trim();

  // Strip embedded <CONTEXT_SUMMARY> if present on a resumed prompt
  let hasEmbeddedContextSummary = false;
  if (text.includes('<CONTEXT_SUMMARY>')) {
    hasEmbeddedContextSummary = true;
    text = text.replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/g, '').trim();
  }

  // Metadata belongs to the reference, never to the speaker. Keep it out of
  // source anchors, decisions, model inputs and exact user-message searches.
  const metaBody = metaMatch?.[1] || '';
  const sources = [...metaBody.matchAll(/<QUOTE\b[^>]*>([\s\S]*?)<\/QUOTE>/gi),
    ...metaBody.matchAll(/@\[Quote\]\s*(?:is a \[Text Block\])?\s*[:：]\s*([\s\S]*?)(?=\n\s*@\[|\n\s*The user has uploaded|$)/gi)];
  for (const [,quote] of sources) {
    const excerpt = sourceSlice(quote.replace(/^is a \[Text Block\]\s*[:：]\s*/i,'').trim(), 0, 500);
    if (excerpt && !quotedReferences.some(q=>q.excerpt===excerpt)) quotedReferences.push({label:'引用',excerpt});
  }
  text = text.replace(/@\[Quote\][ \t]*/gi,'').replace(/\[Attachment:\s*[^\]]*\]/gi, '').trim();
  if (!reqMatch) text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g,'').trim();
  const hasDirectText = Boolean(text);

  // Image/attachment-only turn MUST describe the attachment cleanly instead of "空消息"!
  let isAttachmentOnly = false;
  if (!text && attachments.length > 0) {
    isAttachmentOnly = true;
    const isAllImg = attachments.every((a) => String(a.mediaType).startsWith('image/'));
    const kindWord = isAllImg ? '图片附件' : '附件';
    text = `发送了 ${attachments.length} 个${kindWord}（${attachments.map((a) => `${a.name} · ${a.mediaType}`).join('、')}，未调用视觉模型）`;
  } else if (!text) {
    text = '（无文本输入）';
  }

  return { text, attachments, quotedReferences, isAttachmentOnly, hasEmbeddedContextSummary, hasDirectText };
}

export function parseTranscriptText(
  rawText,
  { conversationId, logSource = 'transcript_full', fileSize = null, mtimeMs = null, partialLine = false } = {},
) {
  const rawLines = String(rawText || '').split('\n');
  const parsedRows = [];
  let malformedLines = partialLine ? 1 : 0;
  let invalidStepCount = 0;
  let truncatedRowCount = 0;
  let checkpointCount = 0;
  let errorEventCount = 0;
  let lastStepIndex = 0;
  let lastValidStatus = 'DONE';
  let hasEmbeddedContextSummary = false;

  for (let idx = 0; idx < rawLines.length; idx++) {
    const line = rawLines[idx].trim();
    if (!line) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      malformedLines++;
      continue;
    }
    if (!o || typeof o !== 'object') {
      malformedLines++;
      continue;
    }
    if (o.status === 'INVALID') {
      invalidStepCount++;
      continue;
    }
    if (o.truncated_fields && Object.keys(o.truncated_fields).length > 0) truncatedRowCount++;
    if (o.type === 'CHECKPOINT') checkpointCount++;
    if (o.type === 'ERROR_MESSAGE') errorEventCount++;
    if (typeof o.step_index === 'number') lastStepIndex = Math.max(lastStepIndex, o.step_index);
    if (typeof o.status === 'string') lastValidStatus = o.status;
    parsedRows.push({ lineNum: idx + 1, row: o });
  }

  const turns = [];
  let cur = null;
  let turnSeq = 0;

  for (let i = 0; i < parsedRows.length; i++) {
    const { lineNum, row: o } = parsedRows[i];

    if (startsUserTurn(o)) {
      if (cur) turns.push(cur);
      turnSeq++;
      const tid = `T${String(turnSeq).padStart(2, '0')}`;
      const extracted = extractUserContent(o.content, o.media, tid);
      if (extracted.hasEmbeddedContextSummary) hasEmbeddedContextSummary = true;

      const allAtts = extracted.attachments.map((a) => ({
        ...a,
        turnIndex: turnSeq,
        relatedUserNote: extracted.isAttachmentOnly ? '' : sourceSlice(extracted.text, 0, 80),
      }));

      cur = {
        turnIndex: turnSeq,
        turnId: tid,
        revision: 1,
        createdAt: o.created_at || null,
        stepIndices: typeof o.step_index === 'number' ? [o.step_index] : [],
        userBlocks: [
          {
            blockId: `${tid}-U0`,
            speaker: 'user',
            origin: extracted.isAttachmentOnly ? 'user_attachment_only' : extracted.hasDirectText ? 'user_explicit' : 'user_empty',
            isSource: extracted.hasDirectText,
            sourceLine: lineNum,
            stepIndex: o.step_index ?? null,
            text: extracted.text,
          },
        ],
        quotedReferences: extracted.quotedReferences,
        rawAiCandidates: [],
        aiBlocks: [],
        attachments: allAtts,
        subagentMerges: [],
        executionEvidence: [],
        toolNoiseCount: 0,
        errorNotes: [],
        hasCompactionAfter: false,
        awaitingReply: false,
        inProgress: false,
      };
      continue;
    }

    if (!cur) continue;
    if (typeof o.step_index === 'number') cur.stepIndices.push(o.step_index);

    if (o.type === 'CHECKPOINT') {
      cur.hasCompactionAfter = true;
      continue;
    }

    if (o.type === 'ERROR_MESSAGE') {
      const msg = sourceSlice(String(o.content || o.error || '宿主返回错误事件').trim(), 0, 220);
      cur.errorNotes.push({ sourceLine: lineNum, message: msg });
      continue;
    }

    // A tool result can include screenshots. Only USER_INPUT media belongs to the user.
    if (o.type === 'SYSTEM_MESSAGE' && typeof o.content === 'string' && /subagent|Subagent/i.test(o.content)) {
      const snippet = sourceSlice(o.content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), 0, 220);
      if (snippet && cur.subagentMerges.length > 0) {
        cur.subagentMerges[cur.subagentMerges.length - 1].finalOutcome = snippet;
      }
    }

    if (o.type === 'PLANNER_RESPONSE') {
      if (typeof o.model === 'string' && /^[a-zA-Z0-9_.:/-]{1,120}$/.test(o.model)) cur.model = o.model;
      const contentStr = typeof o.content === 'string' ? o.content.trim() : '';
      const hasTools = Array.isArray(o.tool_calls) && o.tool_calls.length > 0;
      if (cur.rawAiCandidates.length) cur.rawAiCandidates.at(-1).followedByResponse = true;
      if (contentStr.length > 0) {
        cur.rawAiCandidates.push({
          sourceLine: lineNum,
          stepIndex: o.step_index ?? null,
          text: contentStr,
          hasTools,
          complete: !o.status || o.status === 'DONE',
          followedByResponse: false,
        });
      }

      if (hasTools) {
        const genericResults = [];
        for (let j = i + 1; j < parsedRows.length; j++) {
          const nxt = parsedRows[j].row;
          if (nxt.type === 'PLANNER_RESPONSE' || startsUserTurn(nxt)) break;
          if (nxt.type === 'GENERIC') {
            genericResults.push({ lineNum: parsedRows[j].lineNum, row: nxt });
          }
        }

        const pairs = pairToolResults(o.tool_calls, genericResults);
        for (let k = 0; k < o.tool_calls.length; k++) {
          const tc = o.tool_calls[k];
          const name = tc?.name || 'unknown';
          if (name === 'update_steps' || name === 'update_focus') {
            cur.toolNoiseCount++;
            continue;
          }

          cur.toolNoiseCount++;
          const args = tc?.args || {};
          const cat = classifyToolStrict(name, args);
          const targetPaths = extractTargetNames(name, args);
          const { paired, pairingMode } = pairs.get(k) || {};
          const outcome = paired && classifyResultOutcome(name, paired.row);

          // ONLY record ask_question user answers when STRICTLY paired with an ask_question tool_call!
          if (name === 'ask_question' && outcome?.succeeded === true) {
            const ansLines = String(paired.row.content || '')
              .split('\n')
              .filter((l) => /^A\d+:\s/.test(l.trim()))
              .join('\n')
              .trim();
            if (ansLines) {
              cur.userBlocks.push({
                blockId: `${cur.turnId}-U${cur.userBlocks.length}`,
                speaker: 'user',
                origin: 'ask_question_answer',
                sourceLine: paired.lineNum,
                stepIndex: paired.row.step_index ?? null,
                text: ansLines,
              });
            }
          }

          let succeeded = null;
          let outcomeStatus = 'unknown';
          let exitCode = null;
          let truncatedUpstream = false;
          let pairingStatus = 'unpaired_or_ambiguous';
          let resultLine = null;

          if (paired) {
            pairingStatus = pairingMode;
            resultLine = paired.lineNum;
            truncatedUpstream = /truncated due to being too long/i.test(String(paired.row.content || ''));
            succeeded = outcome.succeeded;
            outcomeStatus = outcome.outcomeStatus;
            exitCode = outcome.exitCode;
          }

          if (name === 'invoke_subagent') {
            cur.subagentMerges.push({
              subagentId: `sub-${cur.turnId}-${cur.subagentMerges.length + 1}`,
              role: String(args.Role || args.TypeName || 'Subagent'),
              turnIndex: cur.turnIndex,
              finalOutcome: sourceSlice(String(args.Prompt || ''), 0, 140),
              collapsedStepCount: 1,
            });
          }

          const evId = `E-${cur.turnId}-${String(cur.executionEvidence.length + 1).padStart(2, '0')}`;
          const summary =
            String(args.toolSummary || '').trim() ||
            String(args.Role || '').trim() ||
            (targetPaths.length ? `${name}: ${targetPaths.join(', ')}` : name);

          cur.executionEvidence.push({
            evidenceId: evId,
            turnIndex: cur.turnIndex,
            toolName: name,
            category: cat,
            targetPaths,
            succeeded,
            outcomeStatus,
            pairingStatus,
            exitCode,
            truncatedUpstream,
            sourceLine: lineNum,
            resultLine,
            summary: sourceSlice(summary, 0, 140),
          });
        }
      }
    }
  }
  if (cur) turns.push(cur);

  // Finalize AI blocks & compute chained prefix hashes covering ALL mutable fields (including targetPaths & evidence!)
  let prevPrefixHash = 'GENESIS';
  for (let idx = 0; idx < turns.length; idx++) {
    const t = turns[idx];
    // A planner row without a tool call can just be an interim "waiting"
    // update. Keep every visible message available for lookup, mark only the
    // last completed, substantive reply as the answer to this request.
    const last = t.rawAiCandidates.at(-1);
    const waiting = last && last.text.length < 280 && isProgressOnly(last.text);
    const final = last && !last.hasTools && last.complete && !last.followedByResponse && !waiting ? last : null;
    t.hasAnswer = Boolean(final);
    t.replyState = final ? 'answered' : t.errorNotes.length ? 'interrupted'
      : t.rawAiCandidates.length || t.executionEvidence.length ? 'progress' : 'unanswered';
    t.aiBlocks = t.rawAiCandidates.map((c, bIdx) => ({
      blockId: `${t.turnId}-A${bIdx}`,
      speaker: 'assistant',
      origin: 'assistant_response',
      replyKind: c === final ? 'answer' : 'progress',
      sourceLine: c.sourceLine,
      stepIndex: c.stepIndex,
      text: c.text,
      blockHash: hashBlockText(c.text),
    }));
    t.userBlocks = t.userBlocks.map((b) => ({ ...b, blockHash: hashBlockText(b.text) }));

    // A turn with NO final AI reply (either 0 AI blocks or only mid-turn tool progress) is NEVER finished!
    if (!t.hasAnswer) {
      if (t.replyState === 'unanswered') {
        t.awaitingReply = true;
      }
      if (idx === turns.length - 1 && !t.errorNotes.length) {
        t.inProgress = true;
      }
    }

    const userSig = t.userBlocks.map((b) => `${b.blockId}:${b.origin}:${b.blockHash}`).join(',');
    const quoteSig = t.quotedReferences.map((q) => sha16(q.excerpt)).join(',');
    const aiSig = t.aiBlocks.map((b) => `${b.blockId}:${b.replyKind}:${b.blockHash}`).join(',');
    const evSig = t.executionEvidence
      .map(
        (e) =>
          `${e.evidenceId}:${e.toolName}:${e.category}:${(e.targetPaths || []).join('|')}:${e.outcomeStatus}:${e.exitCode ?? ''}:${e.pairingStatus}:${e.truncatedUpstream ? 1 : 0}:${sha16(e.summary)}`,
      )
      .join(',');
    const attSig = t.attachments.map((a) => `${a.attachmentId}:${a.mediaType}:${a.name}`).join(',');
    const subSig = t.subagentMerges.map((s) => `${s.subagentId}:${s.role}:${sha16(s.finalOutcome)}`).join(',');
    const errSig = t.errorNotes.map((e) => e.message).join('|');
    const stateSig = `${t.awaitingReply ? 1 : 0}:${t.inProgress ? 1 : 0}`;
    const stepSig = `${t.stepIndices[0] ?? 0}-${t.stepIndices[t.stepIndices.length - 1] ?? 0}:${t.stepIndices.length}`;

    // Keep the existing bookmark chain stable when only source coordinates
    // change. Cached summaries and model citations must refresh in that case.
    const content = `${t.turnId}|${t.model || ''}|${t.replyState}|${userSig}|${quoteSig}|${aiSig}|${evSig}|${attSig}|${subSig}|${errSig}|${stateSig}`;
    // Only relabel a changed bookmark as a new answer when the entire
    // original request still matches. Keep the established chain unchanged.
    t.promptHash = sha16(JSON.stringify([t.turnId,t.createdAt,t.userBlocks[0]?.stepIndex,userSig,quoteSig,attSig]));
    t.contentHash = sha16(content);
    const indexed = sha16(`${content}|${stepSig}`);
    t.prefixHash = sha16(`${prevPrefixHash}|${indexed}`);
    t.turnFingerprint = sha16(JSON.stringify([indexed, t.createdAt, t.toolNoiseCount,
      ...t.userBlocks.map(b=>[b.sourceLine,b.stepIndex]), ...t.aiBlocks.map(b=>[b.sourceLine,b.stepIndex])]));
    prevPrefixHash = t.prefixHash;
    delete t.rawAiCandidates;
  }

  const warnings = [];
  let completeness = 'full_history_complete';
  if (turns.length === 0) {
    completeness = 'empty';
  } else if (logSource === 'transcript_compact_fallback') {
    completeness = 'partial_compact_log_only';
    warnings.push('仅找到精简日志 transcript.jsonl（缺少 transcript_full.jsonl），部分长回复可能被上游截断，决定清单标记为非终稿。');
  } else if (malformedLines > 0) {
    completeness = 'partial_unflushed_tail';
  } else if (truncatedRowCount > 0) {
    completeness = 'partial_upstream_truncated';
    warnings.push(`检测到 ${truncatedRowCount} 条上游截断字段（truncated_fields），历史覆盖可能不完整，决定清单标记为非终稿。`);
  }

  if (malformedLines) {
    warnings.push(`已跳过 ${malformedLines} 行未写完或损坏的记录，决定清单仅供参考。写入完成后可刷新。`);
  }

  const lastTurn = turns.length > 0 ? turns[turns.length - 1] : null;
  const hasRunningTurn = Boolean(lastTurn && (lastTurn.inProgress || lastTurn.awaitingReply));
  if (lastTurn?.awaitingReply) {
    warnings.push(`第 ${lastTurn.turnIndex} 轮还没有回复。`);
  } else if (hasRunningTurn) {
    warnings.push(`第 ${lastTurn.turnIndex} 轮尚无最终答复。`);
  }
  if (checkpointCount > 0 || hasEmbeddedContextSummary) {
    warnings.push(`会话包含 ${Math.max(checkpointCount, 1)} 次上下文压缩检查点，本插件直接读取磁盘全量日志保留压缩前历史。`);
  }

  const overallFingerprint = sha16(JSON.stringify([conversationId || '',logSource,completeness,hasRunningTurn,
    prevPrefixHash,turns.map(t=>t.turnFingerprint),malformedLines,truncatedRowCount,checkpointCount,hasEmbeddedContextSummary]));

  return {
    conversationId: conversationId || null,
    logSource,
    latestModel: turns.findLast(t=>t.model)?.model || '',
    completeness,
    isHistoryComplete: completeness === 'full_history_complete' && !hasRunningTurn,
    hasRunningTurn,
    warnings,
    stats: {
      turnCount: turns.length,
      parsedRowCount: parsedRows.length,
      malformedLines,
      invalidStepCount,
      truncatedRowCount,
      checkpointCount,
      errorEventCount,
      lastStepIndex,
      fileSize,
      mtimeMs,
    },
    fingerprint: overallFingerprint,
    turns,
  };
}

// A short final answer may mention a pending follow-up. Keep a stand-alone
// finding, but do not promote promises to check, wait or report later.
function isProgressOnly(text) {
  const plain=text.replace(/[*_\x60#]/g,'').trim();
  if(!/正在等待|等待.{0,140}(?:结果|返回|完成|回来|回复|通过后)|(?:^|\n)(?:我?正在|我先|接下来我|下一步我|目前在|继续等待|稍等)|^(?:waiting for|let me |i(?:'m| am) (?:checking|waiting))/i.test(plain))return false;
  if(/^(?:是的|不是|不需要|可以|无法|不能|已完成)|(?:结论|最终结果)\s*[：:]/.test(plain))return false;
  return !plain.split(/[。！；;\n]/u).some(sentence=>{
    const clause=sentence.trim();
    if(/^我先(?:说|给出?)结论[，,]\s*(?!稍等|等待|正在)\S.{3,}/.test(clause))return true;
    if(/^(?:我?正在|我先|接下来我|下一步我|继续等待|等待|稍等|目前在(?:等|查|核|验证|测试|检查|跑|处理))|(?:正在等待|是否|能否|如果|一旦|待确认|[?？])/.test(clause))return false;
    return /(?:已(?:经)?(?:支持|修复|上线|部署|发布|验证|通过|启用)|(?:验证|测试|校验|检查)(?:已)?(?:通过|失败)|尚未(?:上线|验证|部署)|不支持|无需(?:开发|修改|调整))/.test(clause);
  });
}

const parseCache = new Map();
const MAX_PARSE_CACHE = 16;

function lookupTranscript(appDataDir, conversationId, { path, stat }) {
  const cacheSlot = `${appDataDir}|${conversationId}`;
  const cacheKey = `${path}|${stat.dev}|${stat.ino}|${stat.size}|${stat.mtimeMs}|${stat.ctimeMs}`;
  const hit = parseCache.get(cacheSlot);
  return { cacheSlot, cacheKey, data: hit?.cacheKey === cacheKey ? hit.data : null };
}

/**
 * The polling fast path and full load must agree on both the slot and file identity.
 */
export function checkTranscriptUnchangedFast(appDataDir, conversationId, clientEtag) {
  if (!clientEtag) return null;
  const resolved = resolveTranscriptFiles(appDataDir, conversationId);
  if (!resolved.ok || !resolved.transcript) return null;
  const { data } = lookupTranscript(appDataDir, conversationId, resolved.transcript);
  if (data?.fingerprint === clientEtag) {
    return {
      ok: true,
      unchanged: true,
      statOnlyHit: true,
      state: data.turns.length ? 'ready' : 'empty_conversation',
      conversationId,
      fingerprint: data.fingerprint,
      turnCount: data.turns.length,
      hasRunningTurn: data.hasRunningTurn,
    };
  }
  return null;
}

export function loadConversationTranscript(appDataDir, conversationId) {
  const resolved = resolveTranscriptFiles(appDataDir, conversationId);
  if (!resolved.ok) {
    return {
      ok: false,
      state: resolved.reason === 'invalid_conversation_id' ? 'no_identity' : 'not_found',
      reason: resolved.reason,
      conversationId: conversationId || null,
    };
  }
  if (!resolved.transcript) {
    return {
      ok: true,
      state: 'empty_conversation',
      reason: 'no_transcript_yet',
      conversationId,
      logSource: 'none',
      completeness: 'empty',
      isHistoryComplete: false,
      hasRunningTurn: false,
      warnings: ['当前会话尚无落盘对话记录，发送首条消息后点击刷新即可生成复盘。'],
      stats: { turnCount: 0, parsedRowCount: 0, malformedLines: 0, invalidStepCount: 0, truncatedRowCount: 0, checkpointCount: 0, errorEventCount: 0, lastStepIndex: 0, fileSize: 0, mtimeMs: 0 },
      fingerprint: sha16(`${conversationId}|empty`),
      turns: [],
    };
  }

  const { path: filePath, stat } = resolved.transcript;
  const { cacheSlot, cacheKey, data } = lookupTranscript(appDataDir, conversationId, resolved.transcript);
  if (data) {
    return { ok: true, state: data.turns.length ? 'ready' : 'empty_conversation', ...data };
  }

  const read = readSafeFileUtf8(filePath, stat, MAX_TRANSCRIPT_BYTES, { allowPartialLine: true });
  if (!read.ok) {
    return {
      ok: false,
      state: read.reason === 'transcript_too_large' ? 'too_large' : read.reason === 'invalid_utf8' ? 'invalid_encoding' : 'not_found',
      reason: read.reason,
      conversationId,
    };
  }
  const parsed = parseTranscriptText(read.text, {
    conversationId,
    partialLine: read.partialLine,
    logSource: resolved.logSource,
    fileSize: read.stat.size,
    mtimeMs: read.stat.mtimeMs,
  });

  parseCache.delete(cacheSlot);
  parseCache.set(cacheSlot, { cacheKey, data: parsed });
  if (parseCache.size > MAX_PARSE_CACHE) {
    parseCache.delete(parseCache.keys().next().value);
  }

  return {
    ok: true,
    state: parsed.turns.length > 0 ? 'ready' : 'empty_conversation',
    ...parsed,
  };
}

export function buildLightweightIndex(parsed) {
  if (!parsed.ok) return parsed;
  const turns = parsed.turns || [];
  return {
    ok: true,
    state: parsed.state,
    conversationId: parsed.conversationId,
    logSource: parsed.logSource,
    latestModel: parsed.latestModel || '',
    completeness: parsed.completeness,
    isHistoryComplete: parsed.isHistoryComplete,
    hasRunningTurn: parsed.hasRunningTurn,
    warnings: parsed.warnings,
    stats: parsed.stats,
    fingerprint: parsed.fingerprint,
    turnIndex: turns.map((t) => ({
      turnIndex: t.turnIndex,
      turnId: t.turnId,
      createdAt: t.createdAt,
      userChars: t.userBlocks.reduce((s, b) => s + b.text.length, 0),
      aiChars: t.aiBlocks.reduce((s, b) => s + b.text.length, 0),
      evidenceCount: t.executionEvidence.length,
      attachmentCount: t.attachments.length,
      toolNoiseCount: t.toolNoiseCount,
      awaitingReply: t.awaitingReply,
      inProgress: t.inProgress,
      prefixHash: t.prefixHash,
      userPreview: sourceSlice((t.userBlocks[0]?.text || '').replace(/\s+/g, ' ').trim(), 0, 48),
    })),
  };
}
