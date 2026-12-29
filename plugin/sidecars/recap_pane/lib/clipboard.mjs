/**
 * Antigravity Sidecar Clipboard Verification Contract (browser-safe module).
 *  - NEVER silently swallows clipboard exceptions or lies on inert/empty selections.
 *  - Fixes Chromium `<dialog>.showModal()` inert top-layer trap by mounting temporary
 *    `<textarea>` inside the open `<dialog>` and explicitly populating `clipboardData`
 *    via a one-shot `copy` listener, verifying active focus & selection before returning ok.
 *  - Supports an optional authenticated local Sidecar backend clipboard bridge (`deps.backendCopy`)
 *    for native OS clipboard write + readback verification when host iframes block Web Clipboard API.
 *  - Falls back to a visible, pre-selected `<textarea>` if all automated paths fail.
 *  - NEVER auto-sends messages into the host chat input.
 */
export async function copyLightQuoteWithVerify(text, deps = {}) {
  const nav = deps.navigator ?? (typeof navigator !== 'undefined' ? navigator : null);
  const doc = deps.document ?? (typeof document !== 'undefined' ? document : null);
  const backendCopy = typeof deps.backendCopy === 'function' ? deps.backendCopy : null;
  const isCurrent = typeof deps.isCurrent === 'function' ? deps.isCurrent : () => true;
  const cancelled = { ok: false, state: 'cancelled', verifiedByReadback: false, bytesWritten: 0 };
  const payload = String(text ?? '');
  const bytesWritten = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(payload).length : payload.length;

  if (!payload.trim()) {
    return {
      ok: false,
      method: 'manual_fallback',
      verifiedByReadback: false,
      bytesWritten: 0,
      error: 'empty_quote',
      fallbackTextSelected: false,
    };
  }

  let primaryError = null;
  let webWriteAccepted = false;

  // 1. Standard Browser Clipboard API (with readText verification when allowed)
  if (!isCurrent()) return cancelled;
  if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      await nav.clipboard.writeText(payload);
      if (!isCurrent()) return cancelled;
      webWriteAccepted = true;
      if (typeof nav.clipboard.readText === 'function') {
        try {
          const readBack = await nav.clipboard.readText();
          if (!isCurrent()) return cancelled;
          if (readBack === payload) {
            return { ok: true, method: 'clipboard_api_verified', verifiedByReadback: true, bytesWritten };
          }
          primaryError = 'clipboard_readback_mismatch';
          webWriteAccepted = false;
        } catch {
          // writeText succeeded, readText permission blocked — verify via local backend if available
        }
      }
    } catch (err) {
      primaryError = String(err?.message || err || 'clipboard_write_failed');
    }
  } else {
    primaryError = 'clipboard_api_unavailable';
  }

  // 2. Dialog-aware execCommand('copy') while transient user activation is available.
  //    Mounts inside open `<dialog>` to avoid Chromium's inert `document.body` top-layer trap.
  let execCopyOk = false;
  if (!isCurrent()) return cancelled;
  if (!webWriteAccepted && doc && typeof doc.createElement === 'function' && typeof doc.execCommand === 'function') {
    let mountRoot = null;
    let ta = null;
    let onCopy = null;
    const prevFocus = doc.activeElement && typeof doc.activeElement.focus === 'function' ? doc.activeElement : null;
    try {
      mountRoot =
        deps.container ||
        (typeof doc.querySelector === 'function' ? doc.querySelector('dialog[open]') : null) ||
        doc.body;
      if (mountRoot && typeof mountRoot.appendChild === 'function') {
        ta = doc.createElement('textarea');
        ta.value = payload;
        ta.setAttribute?.('readonly', 'true');
        if (ta.style) {
          ta.style.position = 'fixed';
          ta.style.top = '0';
          ta.style.left = '0';
          ta.style.width = '1px';
          ta.style.height = '1px';
          ta.style.opacity = '0.01';
          ta.style.pointerEvents = 'none';
          ta.style.border = '0';
          ta.style.padding = '0';
        }

        let copyEventCaptured = false;
        if (typeof doc.addEventListener === 'function') {
          onCopy = (ev) => {
            if (ev?.clipboardData && typeof ev.clipboardData.setData === 'function') {
              ev.clipboardData.setData('text/plain', payload);
              ev.preventDefault?.();
              copyEventCaptured = true;
            }
          };
          doc.addEventListener('copy', onCopy, true);
        }

        mountRoot.appendChild(ta);
        if (typeof ta.focus === 'function') ta.focus({ preventScroll: true });
        if (typeof ta.select === 'function') ta.select();
        if (typeof ta.setSelectionRange === 'function') ta.setSelectionRange(0, payload.length);

        const hasRealDomFocusCheck = 'activeElement' in doc && typeof ta.selectionEnd === 'number';
        const selectionReady = !hasRealDomFocusCheck || (doc.activeElement === ta && ta.selectionEnd > (ta.selectionStart ?? 0));
        if (!isCurrent()) return cancelled;
        const copied = Boolean(doc.execCommand('copy'));

        if (copied && (copyEventCaptured || selectionReady)) {
          execCopyOk = true;
        } else {
          primaryError = `${primaryError || 'clipboard_failed'}; ${
            !copied ? 'execCommand_returned_false' : 'execCommand_inert_empty_selection'
          }`;
        }
      }
    } catch (err) {
      primaryError = `${primaryError || 'clipboard_failed'}; execCommand_error:${String(err?.message || err)}`;
    } finally {
      if (onCopy && typeof doc.removeEventListener === 'function') {
        try { doc.removeEventListener('copy', onCopy, true); } catch {}
      }
      if (ta && mountRoot && typeof mountRoot.removeChild === 'function') {
        try { mountRoot.removeChild(ta); } catch {}
      }
      if (prevFocus && prevFocus !== ta && prevFocus.isConnected) {
        try { prevFocus.focus({ preventScroll: true }); } catch {}
      }
    }
  }

  // 3. Local Sidecar OS Clipboard Bridge (e.g. macOS pbcopy + pbpaste readback verification)
  //    A definitive mismatch here supersedes earlier unverified browser writes.
  if (!isCurrent()) return cancelled;
  if (backendCopy) {
    try {
      const bRes = await backendCopy(payload);
      if (!isCurrent()) return cancelled;
      if (bRes?.state === 'stale') return bRes;
      if (bRes && bRes.ok) {
        return {
          ok: true,
          method: bRes.method || 'host_os_clipboard',
          verifiedByReadback: Boolean(bRes.verifiedByReadback),
          bytesWritten,
        };
      }
      if (bRes?.error === 'clipboard_readback_mismatch') {
        return {ok:false, method:'manual_fallback', verifiedByReadback:false, bytesWritten:0, error:bRes.error, fallbackTextSelected:true};
      }
      if (bRes?.error) {
        primaryError = primaryError ? `${primaryError}; backend:${bRes.error}` : `backend:${bRes.error}`;
      }
    } catch (err) {
      const msg = String(err?.message || err || 'backend_copy_failed');
      primaryError = primaryError ? `${primaryError}; backend:${msg}` : `backend:${msg}`;
    }
  }

  if (webWriteAccepted) {
    return { ok: true, method: 'clipboard_api_write_only', verifiedByReadback: false, bytesWritten };
  }
  if (execCopyOk) {
    return { ok: true, method: 'exec_command_copy', verifiedByReadback: false, bytesWritten };
  }

  return {
    ok: false,
    method: 'manual_fallback',
    verifiedByReadback: false,
    bytesWritten: 0,
    error: primaryError || 'clipboard_unavailable',
    fallbackTextSelected: true,
  };
}
