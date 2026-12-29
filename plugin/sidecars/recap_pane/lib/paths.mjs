/**
 * Strict read-only conversation path resolution & brain/ containment guard.
 *
 * Guarantees:
 *  - NEVER guesses or falls back to "most recently modified" or another session.
 *  - Validates flat UUID IDs and official qualified IDs (v1/<realm>/<actor>/<leaf>, v2/...).
 *  - Enforces realpath containment under <appData>/brain/<conversationId>/.
 *  - Strictly read-only on conversation directories; zero writes to host or session logs.
 */
import { closeSync, constants as fsConstants, existsSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve as resolvePath, sep } from 'node:path';

const UUID_OR_HEX_ID_RE = /^[0-9a-f-]{8,64}$/i;
const V1_REALM_RE = /^[A-Za-z0-9_-]{1,64}$/;
const V1_ACTOR_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}(?:@[A-Za-z0-9][A-Za-z0-9_.-]{0,63})?$/;
const V2_HINT_RE = /^[A-Za-z0-9_-]{1,255}$/;
const V1_LEAF_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
// Windows can silently alias trailing dots and device names, even with a
// filename extension. Reject those components before any filesystem lookup.
const winAlias = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)|\.$/i;

export function isQualifiedConversationId(id) {
  if (typeof id !== 'string' || id.includes('..') || id.includes('\\') || id.includes('\0')) return false;
  const parts = id.split('/');
  if (process.platform === 'win32' && parts.some(part => winAlias.test(part))) return false;
  if (parts[0] === 'v1' && parts.length === 4) {
    return V1_REALM_RE.test(parts[1]) && V1_ACTOR_RE.test(parts[2]) && V1_LEAF_RE.test(parts[3]);
  }
  if (parts[0] === 'v2' && parts.length === 5) {
    return V1_REALM_RE.test(parts[1]) && V1_ACTOR_RE.test(parts[2]) && V2_HINT_RE.test(parts[3]) && V1_LEAF_RE.test(parts[4]);
  }
  // Forward-compatible with future Antigravity v3+ qualified conversation IDs.
  if (/^v[3-9]$/.test(parts[0]) && parts.length >= 4 && parts.length <= 6) {
    return V1_REALM_RE.test(parts[1]) && parts.slice(2, -1).every((seg) => V1_ACTOR_RE.test(seg) || V2_HINT_RE.test(seg)) && V1_LEAF_RE.test(parts.at(-1));
  }
  return false;
}

export function isValidConversationId(id) {
  if (typeof id !== 'string') return false;
  const trimmed = id.trim();
  if (!trimmed || trimmed !== id) return false;
  if (trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('\0')) return false;
  return UUID_OR_HEX_ID_RE.test(trimmed) || isQualifiedConversationId(trimmed);
}

function localPath(p) {
  return typeof p === 'string' && p.trim() && !p.includes('\0') &&
    (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(p));
}

// The host's private data folder is <root>/sidecar_data/<id>/data. A
// plugin sidecar ID contains two segments. Never scan sibling directories.
export function sidecarDataRoot(env = process.env) {
  const data = env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  if (!localPath(data)) return null;
  const dir = resolvePath(data);
  if (basename(dir) !== 'data') return null;
  const parent = dirname(dirname(dir));
  for (const candidate of [parent, dirname(parent)]) {
    if (basename(candidate) === 'sidecar_data') return dirname(candidate);
  }
  return null;
}

export function resolveAppDataDir(env = process.env) {
  const isOfficialHost = Boolean(env.ANTIGRAVITY_LS_ADDRESS && env.ANTIGRAVITY_SIDECAR_WEB_PORT);
  const candidates = [
    !isOfficialHost && env.RECAP_APP_DATA_DIR,
    env.ANTIGRAVITY_SIDECAR_APP_DATA_DIR,
    env.ANTIGRAVITY_EXECUTABLE_DATA_DIR,
    env.ANTIGRAVITY_APP_DATA_DIR,
    sidecarDataRoot(env),
    join(homedir(), '.gemini', 'antigravity'),
  ].filter(localPath).map(p => resolvePath(p));
  return candidates.find(dir => getBrainRootRealpath(dir)) || candidates[0] || join(homedir(), '.gemini', 'antigravity');
}

export function getBrainRootRealpath(appDataDir) {
  const brainDir = resolvePath(appDataDir, 'brain');
  try {
    if (!statSync(brainDir).isDirectory()) return null;
    const real = realpathSync(brainDir);
    return real.endsWith(sep) ? real : real + sep;
  } catch {
    return null;
  }
}

/**
 * Resolves a conversation directory strictly inside <appDataDir>/brain/ with symlink escape check.
 */
export function resolveConversationDir(appDataDir, conversationId) {
  if (!isValidConversationId(conversationId)) {
    return { ok: false, reason: 'invalid_conversation_id', dir: null };
  }
  const brainPrefix = getBrainRootRealpath(appDataDir);
  if (!brainPrefix) {
    return { ok: false, reason: 'brain_dir_missing', dir: null };
  }
  const candidate = resolvePath(brainPrefix, ...conversationId.split('/'));
  if (!candidate.startsWith(brainPrefix)) {
    return { ok: false, reason: 'path_escape_blocked', dir: null };
  }
  if (!existsSync(candidate)) {
    return { ok: false, reason: 'conversation_not_found', dir: null };
  }
  let realDir;
  try {
    const st = lstatSync(candidate);
    if (st.isSymbolicLink()) return { ok: false, reason: 'symlink_escape_blocked', dir: null };
    if (!st.isDirectory()) return { ok: false, reason: 'conversation_not_directory', dir: null };
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
      return { ok: false, reason: 'conversation_unreadable', dir: null };
    }
    realDir = realpathSync(candidate);
  } catch {
    return { ok: false, reason: 'conversation_unreadable', dir: null };
  }
  // A link to a sibling is still inside brain/, but identifies the wrong
  // conversation. Check every segment against the canonical root and ID.
  if (realDir!==candidate || !realDir.startsWith(brainPrefix)) {
    return { ok: false, reason: 'symlink_escape_blocked', dir: null };
  }
  return { ok: true, reason: null, dir: realDir, brainPrefix };
}

/**
 * Resolves a specific read-only file strictly inside a single bound conversation directory.
 */
export function resolveSafeFileInConversation(convDir, relativeParts) {
  if (!convDir || !Array.isArray(relativeParts) || relativeParts.length === 0) return null;
  const prefix = convDir.endsWith(sep) ? convDir : convDir + sep;
  const candidate = resolvePath(convDir, ...relativeParts);
  if (!candidate.startsWith(prefix)) return null;
  if (!existsSync(candidate)) return null;
  try {
    const st = lstatSync(candidate);
    if (!st.isFile() || st.nlink !== 1) return null;
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return null;
    const real = realpathSync(candidate);
    if (real !== candidate || !real.startsWith(prefix)) return null;
    return { path: real, stat: st };
  } catch {
    return null;
  }
}

export const MAX_TRANSCRIPT_BYTES = 96 * 1024 * 1024;

/**
 * Atomically opens a validated conversation file without following symlinks or blocking on FIFOs,
 * verifying dev/ino/uid/nlink and an upper size bound before decoding UTF-8.
 */
export function readSafeFileUtf8(filePath, expectedStat, maxBytes = MAX_TRANSCRIPT_BYTES, { allowPartialLine = false } = {}) {
  let fd;
  try {
    const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0) | (fsConstants.O_NONBLOCK || 0);
    fd = openSync(filePath, flags);
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) return { ok: false, reason: 'conversation_unreadable', text: '' };
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
      return { ok: false, reason: 'conversation_unreadable', text: '' };
    }
    if (expectedStat && (st.dev !== expectedStat.dev || st.ino !== expectedStat.ino)) {
      return { ok: false, reason: 'file_changed_during_read', text: '' };
    }
    if (st.size > maxBytes) {
      return { ok: false, reason: 'transcript_too_large', text: '', stat: st };
    }
    const data = readFileSync(fd);
    if (data.length > maxBytes) return { ok: false, reason: 'transcript_too_large', text: '', stat: st };
    // A literal U+FFFD is valid and can have the same byte count as a damaged
    // character. A literal NUL, common in UTF-16, is never valid in JSONL.
    const invalid = { ok: false, reason: 'invalid_utf8', text: '' };
    if (data.includes(0)) return invalid;
    if (isUtf8(data)) return { ok: true, reason: null, text: data.toString('utf8'), stat: st };
    if (!allowPartialLine) return invalid;
    // Only the last code point of an actively appended, unterminated line
    // can be pending. Never pass replacement characters to the parser.
    const end = data.lastIndexOf(10) + 1;
    if (!end || end === data.length || !isUtf8(data.subarray(0, end))) return invalid;
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(end), { stream: true });
    } catch { return invalid; }
    return { ok: true, reason: null, text: data.toString('utf8', 0, end), stat: st, partialLine: true };
  } catch {
    return { ok: false, reason: 'conversation_unreadable', text: '' };
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
}

/**
 * Locates the preferred transcript file for ONE bound conversation only.
 * Prefers `transcript_full.jsonl`; falls back to `transcript.jsonl` with explicit flag.
 */
export function resolveTranscriptFiles(appDataDir, conversationId) {
  const convRes = resolveConversationDir(appDataDir, conversationId);
  if (!convRes.ok) {
    return {
      ok: false,
      reason: convRes.reason,
      convDir: null,
      transcript: null,
      logSource: 'none',
      hasFullLog: false,
      hasCompactLog: false,
    };
  }
  const fullFile = resolveSafeFileInConversation(convRes.dir, ['.system_generated', 'logs', 'transcript_full.jsonl']);
  const compactFile = resolveSafeFileInConversation(convRes.dir, ['.system_generated', 'logs', 'transcript.jsonl']);

  if (fullFile) {
    return {
      ok: true,
      reason: null,
      convDir: convRes.dir,
      transcript: fullFile,
      logSource: 'transcript_full',
      hasFullLog: true,
      hasCompactLog: Boolean(compactFile),
      compactSize: compactFile?.stat?.size ?? 0,
    };
  }
  if (compactFile) {
    return {
      ok: true,
      reason: null,
      convDir: convRes.dir,
      transcript: compactFile,
      logSource: 'transcript_compact_fallback',
      hasFullLog: false,
      hasCompactLog: true,
      compactSize: compactFile.stat.size,
    };
  }
  return {
    ok: true,
    reason: 'no_transcript_yet',
    convDir: convRes.dir,
    transcript: null,
    logSource: 'none',
    hasFullLog: false,
    hasCompactLog: false,
  };
}
