#!/usr/bin/env node
/**
 * Antigravity Sidecar Entrypoint — ThreadWarp (conversation-recap-sidecar/recap_pane).
 *
 * Security & Read-Only Invariants:
 *  - Local reads never start model inference. Explicit AI actions use the signed-in CLI.
 *  - Strictly read-only on <appData>/brain/<boundConversationId>/.
 *  - NEVER falls back to another conversation or "most recently modified" session.
 *  - NEVER calls sendMessage or startConversation.
 *  - Supports official Antigravity `SidecarApp` (`sidecar_sdk`) AND standalone loopback test mode.
 */
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { getBrainRootRealpath, isValidConversationId, MAX_TRANSCRIPT_BYTES, resolveAppDataDir,
  resolveTranscriptFiles, sidecarDataRoot } from './lib/paths.mjs';
import { loadConversationTranscript, buildLightweightIndex, checkTranscriptUnchangedFast } from './lib/transcript.mjs';
import { resolveAnchorLocally } from './lib/anchor.mjs';
import { searchOriginals } from './lib/search.mjs';
import { RecapCache, computeDeltaSinceTurn } from './lib/analyzer.mjs';
import { handleLocalSearch, RecapIntelligence, usageEstimate, summaryScope } from './lib/intelligence.mjs';
import { agyStats, findAgyBinary, modelKey } from './lib/agy.mjs';
import { isSource } from './lib/evidence.mjs';
import { connectDesktop, installedVersion } from '../../bridge/host.mjs';
import { copyLightQuoteWithVerify } from './lib/clipboard.mjs';
import { createUpdates } from './lib/updates.mjs';
import { installUpdate, readInstallOutcome } from './lib/install-update.mjs';
import { createEnhancedController, readEnhancedPreference } from './lib/enhanced.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_DIR = join(__dirname, 'web');
const VERSION = JSON.parse(readFileSync(join(__dirname, 'package.json'), 'utf8')).version;
const windows = process.platform === 'win32';

const STATIC_ROUTES = new Map([
  ['/icon.svg', { file: join(__dirname, '../../assets/logo.svg'), contentType: 'image/svg+xml' }],
  ['/', { file: join(WEB_DIR, 'index.html'), contentType: 'text/html; charset=utf-8' }],
  ['/index.html', { file: join(WEB_DIR, 'index.html'), contentType: 'text/html; charset=utf-8' }],
  ['/styles.css', { file: join(WEB_DIR, 'styles.css'), contentType: 'text/css; charset=utf-8' }],
  ['/recap.js', { file: join(WEB_DIR, 'app.js'), bundle: true, contentType: 'application/javascript; charset=utf-8' }],
]);

// The native plugin:// view needs a classic script. Embed only these local, static
// sources, keeping the clipboard helper identical to the one covered by Node tests.
function readStaticAsset(asset, {
  nativeUpdates=false, offlineReader=windows, readerSnapshot=false, readerCanRefresh=false, readerAlerts=false, readerProgress=false, windowsExample=false, browserReport=false,
} = {}) {
  if (!asset.bundle) return readFileSync(asset.file);
  return [
    "(() => { 'use strict';",
    // Use the loaded service's version even when an older window survives an update.
    'const runtimeVersion='+JSON.stringify(VERSION)+';',
    'const nativeUpdates='+JSON.stringify(nativeUpdates)+';',
    'const nativeEnhanced='+JSON.stringify(nativeUpdates)+';',
    'const offlineReader='+JSON.stringify(offlineReader)+';',
    'const readerSnapshot='+JSON.stringify(readerSnapshot)+';',
    'const readerCanRefresh='+JSON.stringify(readerCanRefresh)+';',
    'const windowsExample='+JSON.stringify(windowsExample)+';',
    copyLightQuoteWithVerify.toString(),
    modelKey.toString(),
    computeDeltaSinceTurn.toString(),
    readFileSync(join(WEB_DIR,'review-status.js'),'utf8'),
    readFileSync(join(WEB_DIR,'follow-up.js'),'utf8'),
    browserReport ? readFileSync(join(WEB_DIR,'report.js'),'utf8') : '',
    readFileSync(join(WEB_DIR,'export.js'),'utf8'),
    offlineReader ? '' : readFileSync(join(WEB_DIR,'ai-selection.js'),'utf8'),
    readFileSync(join(WEB_DIR,'features.js'),'utf8'),
    readFileSync(join(WEB_DIR,'conversation.js'),'utf8'),
    readFileSync(join(WEB_DIR,'marks.js'),'utf8'),
    readFileSync(join(WEB_DIR,'reader-time.js'),'utf8'),
    readerAlerts ? readFileSync(join(WEB_DIR,'reader-alerts.js'),'utf8') : '',
    readerProgress ? readFileSync(join(WEB_DIR,'progress.js'),'utf8') : '',
    readerProgress ? readFileSync(join(WEB_DIR,'progress-panel.js'),'utf8') : '',
    readFileSync(join(WEB_DIR,'session.js'),'utf8'),
    readFileSync(join(WEB_DIR,'reading.js'),'utf8'),
    readFileSync(join(WEB_DIR,'resume.js'),'utf8'),
    readFileSync(join(WEB_DIR,'updates.js'),'utf8'),
    readFileSync(join(WEB_DIR,'enhanced.js'),'utf8'),
    readFileSync(asset.file, 'utf8'),
    "})();",
  ].join('\n');
}

const CSP_HEADER =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'";
const STANDALONE_CSP_HEADER = CSP_HEADER + "; frame-ancestors 'none'";

const STANDALONE_PRELOAD_STUB = `
(function(){
  const params = new URLSearchParams(window.location.search || '');
  const injected = window.__ANTIGRAVITY_SIDECAR_CONFIG__ || null;
  let convId = (injected && typeof injected.conversationId === 'string' ? injected.conversationId : null) || params.get('conversationId') || '';
  window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    if (event.data?.type === 'theme-change' && event.data.payload?.cssVariables) {
      for (const [k, v] of Object.entries(event.data.payload.cssVariables)) {
        if (/^--[a-z0-9-]{1,64}$/i.test(k) && typeof v === 'string' && v.length <= 200 && !/[;{}]/.test(v)) {
          document.documentElement.style.setProperty(k, v);
        }
      }
    } else if (event.data?.type === 'recap-set-conversation' && typeof event.data.conversationId === 'string') {
      convId = event.data.conversationId;
    }
  });
  window.sidecar = {
    browserDownloads: true,
    get conversationId() { return convId; },
    fetch: (url, opts) => fetch(url, opts),
    ui: { setTabTitle() {} },
  };
})();
`;

export function writeSystemClipboard(
  text,
  { platform = process.platform, execFileSyncFn = execFileSync, disabled = process.env.RECAP_DISABLE_OS_CLIPBOARD === '1' } = {},
) {
  if (disabled) {
    return { ok: false, method: 'os_clipboard_disabled', verifiedByReadback: false, error: 'disabled_by_env' };
  }
  const payload = String(text ?? '');
  if (!payload || payload.length > 4000) {
    return { ok: false, method: 'os_clipboard_invalid', verifiedByReadback: false, error: 'invalid_payload_length' };
  }
  try {
    if (platform === 'darwin') {
      // Explicit UTF-8 locale avoids MacRoman mojibake when launched from Finder/Electron without LANG,
      // and isolated env prevents leaking host CSRF / UI tokens to external clipboard helpers.
      const macEnv = { LANG: 'en_US.UTF-8', LC_CTYPE: 'UTF-8', PATH: '/usr/bin:/bin', HOME: homedir() };
      execFileSyncFn('/usr/bin/pbcopy', [], { input: payload, encoding: 'utf8', timeout: 3000, env: macEnv });
      let verifiedByReadback = false;
      try {
        const readBack = execFileSyncFn('/usr/bin/pbpaste', [], { encoding: 'utf8', timeout: 3000, env: macEnv });
        if (readBack !== payload) return {
          ok: false, method: 'macos_pbcopy', verifiedByReadback: false, error: 'clipboard_readback_mismatch',
        };
        verifiedByReadback = true;
      } catch {}
      return {
        ok: true,
        method: verifiedByReadback ? 'macos_pbcopy_verified' : 'macos_pbcopy',
        verifiedByReadback,
        bytesWritten: Buffer.byteLength(payload, 'utf8'),
      };
    }
    if (platform === 'win32') {
      // Windows uses the browser's Unicode clipboard or explicit selection.
      return {ok:false,method:'manual_fallback',verifiedByReadback:false,error:'browser_copy_only'};
    }
    const linuxEnv = { PATH: '/usr/bin:/bin:/usr/local/bin', LANG: 'en_US.UTF-8', HOME: homedir() };
    for (const k of ['DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'XAUTHORITY']) {
      if (process.env[k]) linuxEnv[k] = process.env[k];
    }
    const linuxCandidates = [
      ['wl-copy', []],
      ['xclip', ['-selection', 'clipboard', '-in']],
      ['xsel', ['--clipboard', '--input']],
    ];
    for (const [bin, args] of linuxCandidates) {
      try {
        execFileSyncFn(bin, args, { input: payload, encoding: 'utf8', timeout: 3000, env: linuxEnv, stdio: ['pipe', 'ignore', 'ignore'] });
        return { ok: true, method: `linux_${bin}`, verifiedByReadback: false, bytesWritten: Buffer.byteLength(payload, 'utf8') };
      } catch {}
    }
    return { ok: false, method: 'os_clipboard_unavailable', verifiedByReadback: false, error: 'no_clipboard_binary' };
  } catch (err) {
    return { ok: false, method: 'os_clipboard_failed', verifiedByReadback: false, error: String(err?.message || err) };
  }
}

export function createRecapService({
  appDataDir = resolveAppDataDir(),
  defaultConversationId = '',
  lockDefaultConversation = false,
  clipboardWriter = writeSystemClipboard,
  allowModel = false, native = false, desktop = null,
  offlineReader = false, snapshot = null, reloadSnapshot = null, checkSnapshot = null,
} = {}) {
  offlineReader = windows || offlineReader === true;
  const pinnedId = lockDefaultConversation && isValidConversationId(defaultConversationId) ? defaultConversationId.trim() : '';
  if (snapshot !== null && (!offlineReader || native || allowModel || !pinnedId ||
      snapshot.conversationId !== pinnedId || snapshot.ok !== true || !Array.isArray(snapshot.turns))) {
    throw new Error('A snapshot requires one locked offline conversation.');
  }
  if (reloadSnapshot !== null && (!snapshot || typeof reloadSnapshot !== 'function')) {
    throw new Error('A refresh requires a locked offline snapshot.');
  }
  if (checkSnapshot !== null && (!reloadSnapshot || typeof checkSnapshot !== 'function')) {
    throw new Error('File checks require a refreshable offline snapshot.');
  }
  if (offlineReader) allowModel = false;
  const recapCache = new RecapCache(16);
  const assistant = offlineReader ? null : new RecapIntelligence(appDataDir,{allowModel,native});
  // Only a caller creating this service can supply the parsed snapshot.
  const readTranscript = id => snapshot ?? loadConversationTranscript(appDataDir, id);

  function resolveTargetConvId(queryConvId) {
    const raw = typeof queryConvId === 'string' ? queryConvId.trim() : '';
    // When host launched sidecar with a fixed ANTIGRAVITY_CONVERSATION_ID, refuse query-param override!
    if (pinnedId) {
      if (raw && raw !== pinnedId) {
        return {
          ok: false,
          state: 'cross_session_blocked',
          error: '宿主已固定绑定当前会话，已拒绝跨会话查询参数覆盖。',
          conversationId: pinnedId,
        };
      }
      return { ok: true, conversationId: pinnedId };
    }
    const bound = raw || (typeof defaultConversationId === 'string' ? defaultConversationId.trim() : '');
    if (!bound) {
      return { ok: false, state: 'no_identity', error: '当前侧栏未绑定有效会话 ID，已拒绝猜测或读取其他会话。', conversationId: null };
    }
    if (!isValidConversationId(bound)) {
      return { ok: false, state: 'invalid_identity', error: '会话 ID 格式非法，已拦截读取请求。', conversationId: null };
    }
    return { ok: true, conversationId: bound };
  }

  function transcriptFailure({state,reason,conversationId}) {
    const error = reason === 'invalid_utf8' ?
      '无法按 UTF-8 读取当前日志。请等写入完成后刷新，持续失败请核对原文件的编码。' :
      reason === 'conversation_not_found' ? '未在本机找到当前会话目录（可能尚未写入磁盘）。' : '无法读取当前会话日志。';
    return {ok:false,state,reason,conversationId,error};
  }

  function handleIndex(params = {}) {
    const idRes = resolveTargetConvId(params.conversationId);
    if (!idRes.ok) return idRes;
    // Fast stat-only check: avoids re-reading large multi-MB transcripts when unchanged!
    if (params.etag && !snapshot) {
      const fastHit = checkTranscriptUnchangedFast(appDataDir, idRes.conversationId, params.etag);
      if (fastHit) return fastHit;
    }
    const parsed = readTranscript(idRes.conversationId);
    if (!parsed.ok) return transcriptFailure(parsed);
    if (params.etag && params.etag === parsed.fingerprint) {
      return {
        ok: true,
        unchanged: true,
        state: parsed.state,
        conversationId: idRes.conversationId,
        fingerprint: parsed.fingerprint,
        turnCount: parsed.turns.length,
        hasRunningTurn: parsed.hasRunningTurn,
      };
    }
    return buildLightweightIndex(parsed);
  }

  function handleRecap(params = {}) {
    const idRes = resolveTargetConvId(params.conversationId);
    if (!idRes.ok) return idRes;
    const parsed = readTranscript(idRes.conversationId);
    if (!parsed.ok) return transcriptFailure(parsed);
    if (parsed.turns.length === 0) {
      return {
        ok: true,
        state: 'empty_conversation',
        conversationId: idRes.conversationId,
        recap: null,
        warnings: parsed.warnings,
        fingerprint: parsed.fingerprint,
      };
    }

    return analyzeRecap(parsed, params);
  }

  function analyzeRecap(parsed, params) {
    const forceRebuild = params.force === '1' || params.force === 'true';
    const recap = { ...recapCache.analyze(parsed, { forceRebuild }), usage:usageEstimate(parsed), summaryScope:summaryScope(parsed) };
    const sinceTurn = params.sinceTurn !== undefined && params.sinceTurn !== '' ? Number(params.sinceTurn) : null;
    const deltaSinceBookmark = sinceTurn ? computeDeltaSinceTurn(recap, sinceTurn) : null;

    return {
      ok: true,
      state: 'ready',
      conversationId: parsed.conversationId,
      recap,
      deltaSinceBookmark,
    };
  }

  function handleRefresh(params = {}) {
    const failure = (state, error) => ({ ok: false, state, conversationId: pinnedId, error });
    if (params.conversationId !== pinnedId) return failure('cross_session_blocked', '请选择当前阅读页。');
    const { fingerprint, sinceTurn } = params;
    const validFingerprint = value => typeof value === 'string' && /^[a-f0-9]{16}$/.test(value);
    if (Object.keys(params).some(k => !['conversationId','fingerprint','sinceTurn'].includes(k)) ||
        !validFingerprint(fingerprint) ||
        (sinceTurn !== undefined && (!['string','number'].includes(typeof sinceTurn) ||
          !/^[1-9]\d*$/.test(sinceTurn) || !Number.isSafeInteger(Number(sinceTurn))))) {
      return failure('invalid_refresh', '请从当前阅读页刷新文件。');
    }
    try {
      // Another tab may have refreshed already. Catch up without reading the
      // file again, even if the earlier response never reached the browser.
      if (fingerprint !== snapshot.fingerprint) return { ...analyzeRecap(snapshot, params), resynced: true };
      const next = reloadSnapshot();
      if (next?.ok === false && ['snapshot_unavailable','snapshot_incomplete','snapshot_replaced'].includes(next.state))
        return failure(next.state, next.error);
      if (next?.ok === true && next.conversationId === pinnedId && Array.isArray(next.turns) && next.turns.length &&
          next.stats?.malformedLines === 0 && validFingerprint(next.fingerprint)) {
        const result = analyzeRecap(next, params);
        snapshot = next;
        return result;
      }
    } catch { /* Keep every route on the previous snapshot. Never return a path or raw error. */ }
    return failure('snapshot_unavailable', '刷新失败，请稍后再试。');
  }

  function handleFileState({conversationId,fingerprint,...extra}={}) {
    if (conversationId!==pinnedId || Object.keys(extra).length ||
        typeof fingerprint!=='string' || !/^[a-f0-9]{16}$/.test(fingerprint))
      return {ok:false,state:'invalid_view'};
    if (fingerprint!==snapshot.fingerprint) return {ok:true,state:'other_page'};
    const status=checkSnapshot(snapshot);
    return {ok:true,state:['same','changed','replaced'].includes(status)?status:'unavailable'};
  }

  function handleOriginal(params = {}) {
    const idRes = resolveTargetConvId(params.conversationId);
    if (!idRes.ok) return idRes;
    const parsed = readTranscript(idRes.conversationId);
    if (!parsed.ok) return transcriptFailure(parsed);
    if (parsed.turns.length === 0) {
      return { ok: false, state: parsed.state || 'empty_conversation', conversationId: idRes.conversationId, error: '当前会话无可读原文。' };
    }

    if (typeof params.search === 'string') {
      return searchOriginals(parsed, idRes.conversationId, params);
    }

    const turnIndex = Number(params.turn);
    const speaker = params.speaker === 'assistant' ? 'assistant' : 'user';
    const blockId = String(params.blockId || '');
    const quote = String(params.quote || '');
    const expectedBlockHash = params.blockHash ? String(params.blockHash) : undefined;
    const contextHint = params.contextHint ? String(params.contextHint) : undefined;
    const rawOffset = params.offset !== undefined && params.offset !== '' ? Number(params.offset) : null;

    const turn = parsed.turns.find((t) => t.turnIndex === turnIndex);
    if (!turn) {
      return { ok: false, state: 'turn_not_found', conversationId: idRes.conversationId, error: `未找到第 ${turnIndex} 轮原文。` };
    }

    const sideBlocks = speaker === 'user' ? turn.userBlocks : turn.aiBlocks;
    const siblingSpeaker = speaker === 'user' ? 'assistant' : 'user';
    const siblingBlocks = siblingSpeaker === 'user' ? turn.userBlocks : turn.aiBlocks;
    let resolution = null;
    if (blockId && quote) {
      resolution = resolveAnchorLocally(parsed.turns, {
        turnIndex,
        speaker,
        blockId,
        exactQuote: quote,
        charOffset: Number.isInteger(rawOffset) ? rawOffset : null,
        expectedBlockHash,
        contextHint,
      });
    }

    return {
      ok: true,
      conversationId: idRes.conversationId,
      turnIndex: turn.turnIndex,
      totalTurns: parsed.turns.length,
      turnId: turn.turnId,
      speaker,
      targetBlockId: blockId || sideBlocks[0]?.blockId || null,
      quote,
      resolution,
      blocks: sideBlocks.map((b) => ({
        blockId: b.blockId,
        speaker: b.speaker,
        origin: b.origin,
        replyKind: b.replyKind,
        isSource: isSource(b),
        sourceLine: b.sourceLine,
        blockHash: b.blockHash,
        text: b.text,
      })),
      siblingSpeaker,
      siblingBlocks: siblingBlocks.map((b) => ({
        blockId: b.blockId,
        speaker: b.speaker,
        origin: b.origin,
        replyKind: b.replyKind,
        isSource: isSource(b),
        sourceLine: b.sourceLine,
        blockHash: b.blockHash,
        text: b.text,
      })),
    };
  }

  /**
   * Verified local clipboard copy for a verbatim excerpt from the bound conversation.
   * Refuses arbitrary payloads that do not match the bound turn's actual text.
   */
  function handleCopy(params = {}) {
    const idRes = resolveTargetConvId(params.conversationId);
    if (!idRes.ok) return { ...idRes, state: 'stale' };
    const text = typeof params.text === 'string' ? params.text : '';
    const turnIndex = Number(params.turn);
    const mode = params.mode === 'raw' ? 'raw' : 'ref';
    if (!text.trim() || text.length > 4000) {
      return { ok: false, error: '复制内容为空或超出长度限制。' };
    }
    const parsed = readTranscript(idRes.conversationId);
    if (!parsed.ok || parsed.turns.length === 0) {
      return { ok: false, state: 'stale', error: '当前会话无有效原文，拒绝写入剪贴板。' };
    }
    const turn = parsed.turns.find((t) => t.turnIndex === turnIndex);
    if (!turn) {
      return { ok: false, state: 'stale', error: '目标轮次不存在，拒绝写入剪贴板。' };
    }
    const expectedPrefix = `[Ref #${idRes.conversationId.slice(0, 8)}#T${turn.turnIndex}] `;
    let rawExcerpt = text;
    if (mode === 'ref') {
      if (!text.startsWith(expectedPrefix)) {
        return { ok: false, error: '引用前缀与当前绑定会话/轮次不匹配。' };
      }
      rawExcerpt = text.slice(expectedPrefix.length);
    }
    const turnBlocks = [...(turn.userBlocks || []), ...(turn.aiBlocks || [])];
    // The drawer validates before any browser write and again at native fallback.
    // Match the excerpt without its Ref prefix at the exact selected occurrence.
    const a = params.anchor;
    if (a || params.verifyOnly === true) {
      const offset = a?.resolvedCharOffset ?? a?.charOffset;
      const block = turnBlocks.find(b => b.blockId === a?.blockId && b.speaker === a?.speaker && isSource(b));
      if (!block || a.turnIndex !== turnIndex || a.exactQuote !== rawExcerpt ||
          !a.expectedBlockHash || a.expectedBlockHash !== block.blockHash ||
          !Number.isInteger(offset) || offset < 0 || !block.text.startsWith(rawExcerpt, offset)) {
        return { ok: false, state: 'stale', error: '原文已更新，请重新确认。' };
      }
    }
    const verifiedInTurn = rawExcerpt.length > 0 && turnBlocks.some((b) => isSource(b) && String(b.text || '').includes(rawExcerpt));
    if (!verifiedInTurn) {
      return { ok: false, error: '待复制内容未在目标轮次原文中逐字命中，已拒绝写入剪贴板。' };
    }
    const writeRes = params.verifyOnly === true ? { ok: true, verified: true } :
      offlineReader ? {ok:false,method:'manual_fallback',verifiedByReadback:false,error:'browser_copy_only'} : clipboardWriter(text);
    return {
      ...writeRes,
      conversationId: idRes.conversationId,
      turnIndex: turn.turnIndex,
      mode,
    };
  }

  async function handleAssist(params={}) {
    if (offlineReader && params.action!=='local') return {ok:false,state:'offline',error:'仅本机阅读模式不支持模型或主对话操作。'};
    const idRes = resolveTargetConvId(params.conversationId);
    if (!idRes.ok) return idRes;
    try {
      let parsed;
      try {parsed=readTranscript(idRes.conversationId);}
      catch(error){
        if(params.action==='cancel' || params.action==='status')
          return assistant.handle({ok:false,conversationId:idRes.conversationId},params);
        throw error;
      }
      if(offlineReader)return handleLocalSearch(parsed,params);
      const follow=['summary','search','cached'].includes(params.action) && (!params.model || params.model==='follow');
      const showConnection=native && (follow || ['current','models','jump'].includes(params.action));
      const connection=()=>desktop.status(idRes.conversationId);
      if (showConnection && desktop && !connection().connected) await desktop.renew();
      if (showConnection && desktop && !connection().available && parsed.ok && parsed.fingerprint===params.fingerprint) {
        const id={conversationId:idRes.conversationId,fingerprint:parsed.fingerprint,desktop:connection()};
        if(params.action==='current')return {...id,ok:true,live:'',latest:parsed.latestModel,enabled:allowModel};
        if(params.action==='cached')return {...id,ok:true,model:null,entries:[]};
        if(params.action==='jump'||follow)return {...id,ok:false,state:'disconnected',
          error:id.desktop.retiredVersion?'插件已更新，此窗口仍在运行 ThreadWarp '+id.desktop.retiredVersion+'。请保存草稿，完全退出并重新打开 Antigravity。':
            id.desktop.disabled?(params.action==='jump'?'增强模式已关闭。点侧栏顶部「增强模式」可立即重新开启。':'增强模式已关闭。请手选模型，或点侧栏顶部「增强模式」开启。'):
            params.action==='jump'?'主聊天未连接。请在侧栏顶部点「增强模式」开启，或用「启动增强模式」打开 Antigravity。':'无法跟随主聊天。请手选模型，或在侧栏顶部开启「增强模式」。'};
      }
      const result=await assistant.handle({...parsed,conversationId:idRes.conversationId},params);
      if(showConnection && desktop) result.desktop=connection();
      return result;
    } catch {
      return {ok:false,conversationId:idRes.conversationId,error:'无法处理本次请求，请刷新当前复盘。'};
    }
  }
  function handleHealth() {
    return {
      ok: true,
      plugin: 'conversation-recap-sidecar',
      version: VERSION,
      readOnly: true,
      inferenceEnabled: allowModel,
      networkCallsMade: agyStats.requests,
    };
  }

  function detectAntigravityAppVersion() {
    if (process.platform !== 'darwin') return '';
    for (const dir of ['/Applications', join(homedir(), 'Applications')]) {
      const plist = join(dir, 'Antigravity.app', 'Contents', 'Info.plist');
      if (!existsSync(plist)) continue;
      try {
        const xml = readFileSync(plist, 'utf8');
        const m = xml.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]{1,32})<\/string>/);
        if (m?.[1]) return m[1].trim();
      } catch {}
    }
    return '';
  }

  function hasCli() {
    if (!windows) return Boolean(findAgyBinary());
    const local = process.env.LOCALAPPDATA;
    const paths = [process.env.ANTIGRAVITY_CLI_BIN, local && join(local, 'agy', 'bin', 'agy.exe')];
    return paths.some(file => {
      if (!file || !/^[a-z]:[\\/]/i.test(file)) return false;
      try { return statSync(file).isFile(); } catch { return false; }
    });
  }

  // Only inspect metadata for the bound ID. Never copy paths, IDs, or log text into this response.
  function logStatus(id) {
    if (!id) return 'unbound';
    if (snapshot) return snapshot.logSource === 'transcript_compact_fallback' ? 'compact' : 'full';
    const files = resolveTranscriptFiles(appDataDir, id);
    if (!files.ok) return files.reason === 'conversation_not_found' ? 'missing' : 'unavailable';
    if (!files.transcript?.stat.size) return 'pending';
    if (files.transcript.stat.size > MAX_TRANSCRIPT_BYTES) return 'too_large';
    return files.hasFullLog ? 'full' : 'compact';
  }

  // Zero-PII read-only compatibility self-check so Antigravity client upgrades
  // immediately report which contract (Node, CLI, storage, bridge) is healthy.
  function handleCompat(params = {}) {
    const [major, minor] = process.versions.node.split('.').map(Number);
    const nodeOk = major > 22 || (major === 22 && minor >= 4);
    const diskVer = installedVersion();
    const binding = resolveTargetConvId(params?.conversationId);
    const convId = binding.ok ? binding.conversationId : '';
    const bridge = native && desktop && !offlineReader
      ? { ...desktop.status(convId || undefined), reason: desktop.reason?.(convId || undefined) || 'ok' }
      : { available: false, connected: false, reason: native ? 'unsupported_platform' : 'standalone' };
    return {
      ok: true,
      version: VERSION,
      installedVersion: diskVer || VERSION,
      versionAligned: !diskVer || diskVer === VERSION,
      node: process.versions.node,
      nodeOk,
      platform: process.platform,
      native, windows, offlineReader, snapshot: Boolean(snapshot),
      antigravityVersion: native ? detectAntigravityAppVersion() : '',
      cliAvailable: hasCli(),
      storageReady: Boolean(snapshot || getBrainRootRealpath(appDataDir)),
      logStatus: logStatus(convId),
      bridge,
    };
  }

  return { handleIndex, handleRecap, handleRefresh: reloadSnapshot ? handleRefresh : null,
    handleFileState: checkSnapshot ? handleFileState : null, handleOriginal, handleCopy, handleHealth, handleCompat, handleAssist, recapCache };
}

async function tryLoadSidecarSdk() {
  try {
    return await import('sidecar_sdk');
  } catch {
    const appData = resolveAppDataDir(process.env);
    const hostRoot = sidecarDataRoot();
    const fallbackPaths = [
      join(appData, 'lib', 'node_modules', 'sidecar_sdk', 'index.mjs'),
      ...(hostRoot ? [join(hostRoot, 'lib', 'node_modules', 'sidecar_sdk', 'index.mjs')] : []),
      join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'index.mjs'),
      join(homedir(), '.gemini', 'config', 'node_modules', 'sidecar_sdk', 'index.mjs'),
      ...(process.platform === 'darwin' ? [
        '/Applications/Antigravity.app/Contents/Resources/app/node_modules/sidecar_sdk/index.mjs',
        join(homedir(), 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'app', 'node_modules', 'sidecar_sdk', 'index.mjs'),
      ] : []),
    ];
    for (const p of [...new Set(fallbackPaths)]) {
      if (existsSync(p)) {
        try {
          return await import(pathToFileURL(p).href);
        } catch {}
      }
    }
    return null;
  }
}

function canonicalDir(p) {
  if (!p) return '';
  try { return realpathSync(p); } catch { return resolvePath(p); }
}

// Large standalone responses can exceed tens of MiB. Serialize the plain
// envelope and recap in their usual key order, encoding whole groups of rows
// rather than materializing the complete UTF-16 string and UTF-8 body at once.
function* recapChunks(payload) {
  const rows = 32;
  function* record(object) {
    yield '{';
    let comma = '';
    for (const [key, value] of Object.entries(object)) {
      const prefix = comma + JSON.stringify(key) + ':';
      if (object === payload && key === 'recap') {
        yield prefix;
        yield* record(value);
      } else if (Array.isArray(value) && value.length > rows) {
        yield prefix + '[';
        for (let i = 0; i < value.length; i += rows) {
          const group = JSON.stringify(value.slice(i, i + rows));
          yield (i ? ',' : '') + group.slice(1, -1);
        }
        yield ']';
      } else {
        const encoded = JSON.stringify(value);
        if (encoded === undefined) continue;
        yield prefix + encoded;
      }
      comma = ',';
    }
    yield '}';
  }
  yield* record(payload);
}

export async function startStandaloneServer({
  port = 0,
  appDataDir,
  defaultConversationId = '',
  lockDefaultConversation = false,
  allowFixtureModel = false,
  offlineReader = false, windowsExample = false, readerExpiresAt = 0,
  snapshot = null, reloadSnapshot = null, checkSnapshot = null, progressWitness = null,
} = {}) {
  offlineReader = windows || offlineReader === true;
  if (snapshot !== null && allowFixtureModel) throw new Error('A snapshot cannot enable inference.');
  const realDefaultAppData = canonicalDir(resolveAppDataDir({}));
  const realRequestedAppData = canonicalDir(appDataDir);
  if (!appDataDir || (!defaultConversationId && realDefaultAppData === realRequestedAppData)) {
    throw new Error('Standalone mode requires an isolated fixture directory or an explicit conversation.');
  }
  if (defaultConversationId && !isValidConversationId(defaultConversationId)) throw new Error('Invalid conversation.');
  if (defaultConversationId) lockDefaultConversation = true;
  const service = createRecapService({ appDataDir, defaultConversationId, lockDefaultConversation, offlineReader, snapshot, reloadSnapshot, checkSnapshot,
    allowModel: !offlineReader && allowFixtureModel === true && Boolean(defaultConversationId) && realRequestedAppData !== realDefaultAppData });
  const readerSnapshot = Boolean(snapshot);
  const readerCanRefresh = Boolean(service.handleRefresh);
  const readerAlerts = Boolean(service.handleFileState) && Number.isSafeInteger(readerExpiresAt) && readerExpiresAt>0;
  const readerProgress=offlineReader && readerSnapshot && readerCanRefresh &&
    Boolean(defaultConversationId) && typeof progressWitness==='function';
  const preload=STANDALONE_PRELOAD_STUB + (offlineReader && Number.isSafeInteger(readerExpiresAt) && readerExpiresAt>0 ?
    'window.sidecar.readerExpiresAt='+readerExpiresAt+';' : '');
  const view = {offlineReader,readerSnapshot,readerCanRefresh,readerProgress,readerAlerts,browserReport:offlineReader,
    windowsExample:windowsExample===true && offlineReader && !readerSnapshot};
  const server = createServer(async (req, res) => {
    try {
      let url;
      try { url = new URL(req.url || '/', 'http://127.0.0.1'); }
      catch { res.writeHead(400).end(); return; }
      const pathName = url.pathname;

      const dataRoute = ['/api/index', '/api/recap', '/api/original', '/api/copy', '/api/assist', '/api/compat'].includes(pathName) ||
        (readerCanRefresh && pathName === '/api/refresh') ||
        (readerAlerts && pathName === '/api/file-state') ||
        (readerProgress && pathName === '/api/progress');
      if (dataRoute && (req.headers.host !== '127.0.0.1:' + server.address().port ||
        req.headers.origin !== 'http://' + req.headers.host ||
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))) {
        res.writeHead(403).end();
        return;
      }
      if (req.method !== (dataRoute ? 'POST' : 'GET')) {
        res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed (read-only sidecar)' }));
        return;
      }

      if (pathName === '/preload.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(preload);
        return;
      }

      if (STATIC_ROUTES.has(pathName)) {
        const asset = STATIC_ROUTES.get(pathName);
        const headers = { 'Content-Type': asset.contentType, 'Cache-Control': 'no-store' };
        if (pathName === '/' || pathName === '/index.html') {
          headers['Content-Security-Policy'] = STANDALONE_CSP_HEADER;
          headers['X-Frame-Options'] = 'DENY';
        }
        res.writeHead(200, headers);
        res.end(readStaticAsset(asset,view));
        return;
      }

      let params = {};
      if (dataRoute) {
        try {
          const chunks = [];
          let size = 0;
          for await (const part of req) {
            size += part.length;
            if (size > 128 * 1024) { res.writeHead(413).end(); return; }
            chunks.push(part);
          }
          params = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('Expected object');
        } catch {
          res.writeHead(400).end();
          return;
        }
      }
      let payload = null;
      if (pathName === '/api/health') payload = service.handleHealth();
      else if (pathName === '/api/compat') payload = service.handleCompat(params);
      else if (pathName === '/api/index') payload = service.handleIndex(params);
      else if (pathName === '/api/recap') payload = service.handleRecap(params);
      else if (readerCanRefresh && pathName === '/api/refresh') payload = service.handleRefresh(params);
      else if (readerAlerts && pathName === '/api/file-state') {
        if (Date.now()>=readerExpiresAt) {res.writeHead(410).end();return;}
        payload=service.handleFileState(params);
      }
      else if (readerProgress && pathName === '/api/progress') {
        // No file contents or marks travel here. The transient ID must be
        // for this server even when a local port has been reused.
        if (Object.keys(params).length!==2 || params.conversationId!==defaultConversationId ||
            typeof params.salt!=='string' || !/^[0-9a-f]{32}$/.test(params.salt)) {
          res.writeHead(400).end();
          return;
        }
        payload={ok:true,witness:progressWitness(params.salt)};
      }
      else if (pathName === '/api/original') payload = service.handleOriginal(params);
      else if (pathName === '/api/copy') payload = service.handleCopy(params);
      else if (pathName === '/api/assist') payload = await service.handleAssist(params);

      if (payload !== null) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        if (payload.recap?.turnSummaries?.length > 256) {
          await pipeline(recapChunks(payload), res);
        } else res.end(JSON.stringify(payload));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Not Found' }));
    } catch {
      if (res.destroyed || res.writableEnded) return;
      // A partially written recap cannot be followed by another JSON document.
      if (res.headersSent) { res.destroy(); return; }
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error: 'Internal Error' }));
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    server,
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    service,
    close: () => new Promise((resolve) => {
      // This standalone reader is being stopped by its owner or its timer.
      // Stop accepting connections first, then release any browser sockets
      // still waiting on this view so cleanup never depends on closing a tab.
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

async function boot() {
  const isHostSidecarEnv = Boolean(
    process.env.ANTIGRAVITY_LS_ADDRESS &&
      process.env.ANTIGRAVITY_CSRF_TOKEN &&
      process.env.ANTIGRAVITY_SIDECAR_WEB_PORT,
  );

  if (isHostSidecarEnv) {
    const sdk = await tryLoadSidecarSdk();
    if (!sdk?.SidecarApp) {
      throw new Error('Running under Antigravity Sidecar env but official sidecar_sdk could not be loaded.');
    }
    const app = new sdk.SidecarApp();
    const hostBoundConvId = app.config.conversationId || '';
    const appDataDir=resolveAppDataDir(process.env);
    // Update actions belong exclusively to the authenticated native SDK.
    // Standalone previews, remote shells and unauthenticated hosts have no
    // update endpoint, background requests or access to the installation.
    const nativeUpdates=process.platform==='darwin' && !process.env.SSH_CONNECTION &&
      !process.env.SSH_CLIENT && Boolean(process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN);
    const updates=nativeUpdates?createUpdates({current:VERSION,install:installUpdate,installedVersion,readOutcome:readInstallOutcome}):null;
    const readEnabled=process.platform==='darwin' ? ()=>readEnhancedPreference().enabled : undefined;
    const desktop=windows?null:connectDesktop(appDataDir,updates,{readEnabled});
    const enhanced=nativeUpdates?createEnhancedController({desktop,conversationId:hostBoundConvId}):null;
    const service = createRecapService({
      appDataDir, desktop,
      defaultConversationId: hostBoundConvId,
      lockDefaultConversation: Boolean(hostBoundConvId),
      native: true, allowModel: process.platform!=='win32',
    });

    for (const [route, asset] of STATIC_ROUTES.entries()) {
      app.page(route, () => {
        const headers = { 'Cache-Control': 'no-store' };
        if (route === '/' || route === '/index.html') headers['Content-Security-Policy'] = CSP_HEADER;
        return new sdk.Response(readStaticAsset(asset,{nativeUpdates}), { contentType: asset.contentType, headers });
      });
    }

    app.api('/api/health', () => ({...service.handleHealth(),nativeUpdates}), 'GET');
    if(updates){
      app.api('/api/update', async data => {
        let body;
        try {
          body = JSON.stringify(await updates.handle(data));
        } catch {
          body = JSON.stringify({ ok: false, error: '无法处理更新请求，请稍后重试。' });
        }
        return new sdk.Response(body, {
          contentType: 'application/json; charset=utf-8', headers: { 'Cache-Control': 'no-store' },
        });
      }, 'POST');
    }
    if(enhanced){
      app.api('/api/enhanced', async data => {
        let body;
        try {
          body = JSON.stringify(await enhanced.handle(data));
        } catch {
          body = JSON.stringify({ ok: false, error: '无法处理增强模式请求，请稍后重试。' });
        }
        return new sdk.Response(body, {
          contentType: 'application/json; charset=utf-8', headers: { 'Cache-Control': 'no-store' },
        });
      }, 'POST');
    }
    // Use the SDK's authenticated read/copy requests. Conversation text stays out of URLs.
    for (const [route, read] of [
      ['index', service.handleIndex],
      ['recap', service.handleRecap],
      ['original', service.handleOriginal],
      ['copy', service.handleCopy],
      ['assist', service.handleAssist],
      ['compat', service.handleCompat],
    ]) {
      app.api('/api/' + route, async data => {
        const safeData = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
        let body;
        try {
          body = JSON.stringify(await read(safeData));
        } catch {
          body = JSON.stringify({ ok: false, error: '无法处理本次请求，请刷新当前复盘。' });
        }
        return new sdk.Response(body, {
          contentType: 'application/json; charset=utf-8',
          headers: { 'Cache-Control': 'no-store' },
        });
      }, 'POST');
    }
    const shutdown = () => {
      try { updates?.dispose(); } catch {}
      try { desktop?.dispose(); } catch {}
      process.exit(0);
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    await app.run();
    updates?.start();
    return;
  }

  // Outside official Antigravity host: NEVER auto-start a dev server unless explicitly requested!
  const explicitStandalone = process.argv.includes('--standalone') || process.env.RECAP_STANDALONE === '1';
  if (!explicitStandalone) {
    console.error(
      '[recap-sidecar] Refused to start outside Antigravity Sidecar host. Pass --standalone (or RECAP_STANDALONE=1) for explicit local offline testing.',
    );
    process.exit(2);
  }

  const portArg = process.argv.find((a) => a.startsWith('--port='));
  const port = portArg ? Number(portArg.slice('--port='.length)) : Number(process.env.RECAP_STANDALONE_PORT || 0);
  const started = await startStandaloneServer({
    port,
    appDataDir: resolveAppDataDir(process.env),
    defaultConversationId: process.env.ANTIGRAVITY_CONVERSATION_ID || '',
    lockDefaultConversation: Boolean(process.env.ANTIGRAVITY_CONVERSATION_ID),
  });
  console.log(`[recap-sidecar:standalone] listening on ${started.baseUrl} (read-only, 0 outbound)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  boot().catch((err) => {
    console.error('[recap-sidecar] fatal:', err?.message || err);
    process.exit(1);
  });
}
