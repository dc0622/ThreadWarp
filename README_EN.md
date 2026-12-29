<div align="center">
  <img src="plugin/assets/logo.svg" width="72" height="72" alt="ThreadWarp Logo" />
  <h1>ThreadWarp</h1>
  <p><strong>Local conversation recap and jump-to-source sidecar for Antigravity</strong></p>
  <p>Turn-by-turn Q&amp;A recap, decision &amp; evolution views, jump-to-source highlights, exact &amp; semantic search, Markdown export, in-app updates</p>
  <p>
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.5.0"><img src="https://img.shields.io/github/v/release/dc0622/ThreadWarp?label=Release&color=2563eb" height="20" alt="Release" /></a>
    <a href="https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml"><img src="https://img.shields.io/github/actions/workflow/status/dc0622/ThreadWarp/verify.yml?label=CI" height="20" alt="CI" /></a>
    <a href="LICENSE.md"><img src="https://img.shields.io/github/license/dc0622/ThreadWarp?label=License&color=16a34a" height="20" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/Antigravity-2.43%2B-0f172a" height="20" alt="Antigravity 2.43+" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.4-339933" height="20" alt="Node.js >= 22.4" />
    <img src="https://img.shields.io/badge/Platform-macOS-475569" height="20" alt="Platform macOS" />
  </p>
  <p><a href="README.md">简体中文</a> | <strong>English</strong></p>
  <p>
    <a href="#screenshots">Screenshots</a> |
    <a href="#features">Features</a> |
    <a href="#standard-vs-enhanced-mode">Standard vs Enhanced</a> |
    <a href="#installation">Installation</a> |
    <a href="#compatibility-and-details">Compatibility &amp; Details</a> |
    <a href="#changelog">Changelog</a>
  </p>
  <p>
    Current version 0.5.0 ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.5.0/conversation-recap-mac-v0.5.0.zip"><strong>Download macOS Kit</strong></a> ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.5.0">Release &amp; SHA-256</a> ·
    <a href="docs/INSTALL_AGENT.md">Agent Install Guide</a>
  </p>
</div>

<!-- Hero workspace screenshot slot: capture a real Antigravity workspace showing the main chat highlight + ThreadWarp sidecar + composer toggle at docs/images/hero-workspace.png and uncomment below
<p align="center">
  <img src="docs/images/hero-workspace.png" alt="ThreadWarp running inside Antigravity" width="100%" />
</p>
-->

> Reads local Antigravity session logs in read-only mode without patching client files or running background model calls. Local recaps, exact search, bookmarks, pins, and Markdown export work fully offline; AI recaps and semantic search run via official `agy` only when you trigger them. Standalone — no companion plugins required.

Scrolling back through 40+ turns in Antigravity just to check what actually changed or which question got skipped wastes time. ThreadWarp turns long chats into a verifiable Q&A index where every takeaway links back to the exact sentence in the transcript or jumps straight to that message in the main chat.

---

## Screenshots

<!-- Demo recording slot: record clicking a recap keyword -> main chat auto-expanding & highlighting the quote as docs/images/demo-jump.webp and uncomment below
<p align="center">
  <img src="docs/images/demo-jump.webp" alt="Jump from a recap keyword straight to the highlighted sentence in main chat" width="100%" />
</p>
-->

<table>
  <tr>
    <th width="50%">Q&amp;A Recap &amp; Headline Metrics (Light)</th>
    <th width="50%">Compact Narrow Sidecar (Dark)</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/recap.png" alt="Light theme recap showing verified metric changes at the top and side-by-side Q&A below" width="100%" />
      <p>Opens immediately with an offline recap. Verified metric changes and actions surface at the top, followed by side-by-side answers and questions with missed items, proposals, and unverified caveats clearly flagged.</p>
    </td>
    <td>
      <img src="docs/images/dark.png" alt="Dark narrow sidecar stacking Q&A vertically with the fixed tool rail on the right" width="100%" />
      <p>Follows Antigravity light and dark themes automatically, stacking turns cleanly in narrow panes while keeping the 12-control right tool rail accessible at any scroll depth.</p>
    </td>
  </tr>
  <tr>
    <th>Keyword Menu: Jump, Inspect, or Copy</th>
    <th>Source Drawer: Exact Highlight &amp; Turn Context</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/keyword-menu.png" alt="Keyword popover previewing the source sentence with jump, inspect, and copy actions" width="100%" />
      <p>Click any underlined term in the recap to preview the exact quote before jumping to the main chat, inspecting the turn in the drawer, or copying the verified quote.</p>
    </td>
    <td>
      <img src="docs/images/source-highlight.png" alt="Source drawer highlighting the verified quote alongside the turn question" width="100%" />
      <p>Verify the highlighted quote together with the other side of the turn, step across adjacent turns with <code>[</code> / <code>]</code>, or expand anchor metadata to inspect line numbers and block hashes.</p>
    </td>
  </tr>
  <tr>
    <th>Exact Match &amp; AI Semantic Search</th>
    <th>In-App Release Prompts &amp; Verified Updates</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/search.png" alt="Semantic search ranking relevant quotes across turns" width="100%" />
      <p>Instant local matching shows surrounding context snippets and hit counts while typing. Press Enter for AI semantic search when you only remember the idea, then return to the exact ranking and scroll position after checking a turn.</p>
    </td>
    <td>
      <img src="docs/images/update-prompt.png" alt="Update card offering Skip, Later, and Install Now" width="100%" />
      <p>Checks official GitHub releases anonymously without uploading chat data. Clicking Install downloads the release kit, verifies its SHA-256 and identity, installs via official <code>agy</code>, and keeps a rollback backup.</p>
    </td>
  </tr>
</table>

---

## Features

- **Structured Q&A, Decisions, and Evolution views**: Breaks multi-question turns into paired answers and asks across **Chat**, **Decisions**, and **Evolution** views with persisted **Brief / Medium / Detailed** density. Incomplete replies and items needing verification are tracked separately from completed changes.
- **Verified quote anchors & jump-to-source**: Every linked keyword maps to a turn index, block hash, and character offset. Inspect or copy verified quotes in the sidecar, or use macOS Enhanced Mode to scroll the main chat, expand collapsed messages, and highlight the sentence in place.
- **Exact search with context snippets & AI semantic lookup**: Press `⌘F` for instant offline filtering with surrounding text snippets and hit counts. When exact wording escapes you, trigger AI semantic search and jump back and forth without re-running queries.
- **Read bookmarks, incremental AI recap & star pins**: Mark any turn as read, pin key turns, and filter by `Changed`, `Error / Interrupted`, `Attachments / Quotes`, or `Pinned`. Once new turns arrive, run **AI Recap New Turns** to summarize only the delta after your bookmark.
- **One-click Markdown export & keyboard navigation**: Open the top **Export** panel to copy or download the full recap, decision checklist, or post-bookmark delta as `.md`. Navigate hands-free with `j`/`k` (turns), `o` (source drawer), `1`/`2`/`3` (density), `b` (bookmark), `p` (pin), `[`/`]` (drawer turns), and `?` (shortcuts).
- **In-app updates with rollback protection**: Checks official GitHub releases every two minutes by default (configurable), with 24-hour snooze and per-version skip shared across windows. Every upgrade keeps a rollback directory so you can restore the previous build in one click.
- **Cross-version resilience & built-in compatibility check**: Supports multi-locale UI controls (ZH / EN / JA / KO), dynamic React Fiber discovery, Antigravity Stable / Beta / Canary / Insiders bundles, `v2–v9` conversation IDs, and multiple `agy` CLI output formats. If a future Antigravity update changes main-chat DOM structure, Enhanced Mode degrades cleanly while the standard sidecar stays fully usable; run **Export → Compatibility Self-Check** anytime to verify Node, CLI, storage, and bridge status without exposing private paths.

---

## Standard vs Enhanced Mode

ThreadWarp works out of the box as a standard sidecar. Enable macOS Enhanced Mode if you also want the composer toggle, live model following, and jump-to-source highlighting in the main chat.

<p>
  <img src="docs/images/entry-wide.png" alt="Full ThreadWarp button in a wide composer" width="117" height="28" />
  &nbsp;
  <img src="docs/images/entry-compact.png" alt="Compact W button in a narrow composer" width="28" height="28" />
</p>

<sup>Composer entry in Enhanced Mode: shows the full ThreadWarp label when space permits and collapses to the compact W icon in narrow panes.</sup>

| Capability | Standard Mode | macOS Enhanced Mode |
| --- | :---: | :---: |
| Offline recap, exact search, source drawer, verified copy | ✓ | ✓ |
| Decisions, Evolution, turn navigation, pins, Markdown export | ✓ | ✓ |
| Manual model selection, full / single-turn / delta AI recap, semantic search | ✓ | ✓ |
| In-app release checks & one-click verified installation | Prompts when sidecar is open | Also prompts in main chat when sidecar is closed |
| Composer toggle & live model following | — | ✓ |
| Scroll main chat, expand collapsed turns & highlight exact quote | — | ✓ |

> **Enhanced Mode security boundary**: Enhanced Mode uses a loopback-only (`127.0.0.1`) debugging port to bridge the main chat. Other local processes with access to the port can inspect or control the window, so only enable it in trusted local environments and never forward the port. To disable it, save your work, quit Antigravity completely with `⌘Q`, and reopen from the standard app icon. See [SECURITY.md](SECURITY.md).

---

## Installation

> Requirements: macOS, Antigravity desktop, official `agy` CLI, and [Node.js](https://nodejs.org/) `>= 22.4` (24 LTS recommended). No `npm install` or administrator privileges required; offline features do not require signing in to `agy`.

### Option 1: Let an Agent install it (recommended)

Send this prompt to Antigravity or another local coding agent:

> Please install ThreadWarp from https://github.com/dc0622/ThreadWarp . Read README_EN.md and docs/INSTALL_AGENT.md first, download the latest macOS release kit, verify its SHA-256 checksum, and run the bundled official installer. Keep all other plugins, account settings, and chat history untouched, and do not force-quit Antigravity. Run the status check afterward and remind me to save drafts before restarting if needed.

See [docs/INSTALL_AGENT.md](docs/INSTALL_AGENT.md) for the exact workflow and safety rules.

### Option 2: macOS installer kit

1. Download [`conversation-recap-mac-v0.5.0.zip`](https://github.com/dc0622/ThreadWarp/releases/download/v0.5.0/conversation-recap-mac-v0.5.0.zip) from the [v0.5.0 Release page](https://github.com/dc0622/ThreadWarp/releases/tag/v0.5.0) and extract it to a permanent folder (keep the folder for rollback backups).
2. Double-click **安装 ThreadWarp.command** and wait for the terminal confirmation.
3. Open an existing chat in Antigravity and click **ThreadWarp** in the session toolbar (or **Overview → Plugins** when the toolbar is narrow).
4. For Enhanced Mode, save drafts, wait for active replies to finish, quit Antigravity with `⌘Q`, and launch via **启动增强模式.command**.

### Option 3: CLI install (plugin archive only)

Download `conversation-recap-sidecar-v0.5.0.zip`, extract it to an empty directory, and run inside the directory containing `plugin.json`:

```sh
agy plugin install .
```

> Note: `agy` installs from the unpacked directory rather than the raw `.zip`. To uninstall: `agy plugin uninstall conversation-recap-sidecar`.

### Updates and rollback

- **In-app updates**: Click **Install** when prompted, or click the sidecar title / footer version to check manually. After installation finishes, save drafts and fully restart Antigravity (`⌘Q`).
- **Rollback**: In-app upgrades keep recovery kits under `~/Library/Application Support/ThreadWarp/Updates/`; manual upgrades keep `.local-backups/` inside the extracted installer folder. Run **检查安装状态.command** to confirm the matching receipt, then double-click **恢复安装前.command**. See [安装说明.md](安装说明.md) for detailed troubleshooting.

---

## Compatibility and Details

<details>
<summary><strong>Expand: Antigravity update resilience, shortcuts, benchmarks, privacy boundary &amp; release assets</strong></summary>

### Staying compatible across Antigravity updates

ThreadWarp separates read-only transcript analysis from desktop UI bridging with four layers of resilience:

1. **Forward-compatible storage & IDs**: Honors official host environment variables (`ANTIGRAVITY_APP_DATA_DIR`, `ANTIGRAVITY_DATA_DIR`), supports `v2–v9` qualified conversation IDs, pairs tool calls/results by ID first with safe fallbacks, and reads transcripts with `O_NOFOLLOW` instead of touching private client databases.
2. **Adaptive main-chat bridge**: Detects controls across Simplified/Traditional Chinese, English, Japanese, and Korean locales, locates component state via dynamic React Fiber scanning rather than brittle static class names, and discovers Antigravity Stable, Beta, Canary, Next, and Insiders app bundles.
3. **Resilient CLI & SDK loading**: Locates `agy` via `ANTIGRAVITY_CLI_BIN`, standard user/Homebrew paths, or the binary bundled inside `Antigravity.app`, parses TSV / whitespace-aligned / JSON model listings, and supports fallback SDK paths.
4. **Graceful degradation & self-check**: If a major client update breaks Enhanced Mode DOM selectors, the sidecar degrades cleanly without stalling the main window — offline recaps, source verification, search, pins, and Markdown export keep working. Use **Export → Compatibility Self-Check** for a zero-PII diagnostic snapshot.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `j` / `k` | Move to next / previous turn |
| `o` | Open source drawer for current turn |
| `1` / `2` / `3` | Switch Brief / Medium / Detailed density |
| `b` / `p` | Toggle read bookmark / star pin on current turn |
| `⌘F` / `Ctrl+F` | Open search panel |
| `[` / `]` | Step to previous / next turn inside source drawer |
| `?` | Open Export panel and expand shortcut reference |
| `Esc` | Dismiss keyword menu, tool panel, update card, or drawer one layer at a time |

### Measured timings

Single-run reference timings on an Apple Silicon Mac against the public [5-turn sample](scripts/recap-cases.mjs) (4 answered turns, 1 in-progress turn):

| Action | Duration | Result |
| --- | ---: | --- |
| Quick Recap · Gemini Neon (Low) | ~15 s | First preview in ~12 s; 7 questions across 4 turns with caveats intact |
| Re-opening the same Quick Recap | 214 ms | Served from verified in-process cache (0 model calls) |
| Semantic search with typo | ~13 s | Including panel open & input; top hit matched Turn 2 latency answer |

### Privacy boundary & environment overrides

- **100% offline**: Local recaps, Decisions/Evolution views, exact search, source drawer, verified copy, bookmarks/pins, Markdown export, and compatibility self-check make zero network or model calls.
- **Explicit AI actions only**: Full, single-turn, and post-bookmark incremental AI recaps submit only visible answered Q&A text; semantic search submits visible conversation turns and progress in batches via signed-in `agy`. Local redaction strips common secrets and paths before sending, but automated filtering cannot guarantee 100% removal — keep sensitive chats in offline mode.
- **Environment variables**: Supports `ANTIGRAVITY_USER_DATA_DIR`, `ANTIGRAVITY_CLI_DATA_DIR`, `ANTIGRAVITY_CLI_BIN`, and `ANTIGRAVITY_CDP_PORT_FILE`.

### Release archives

| File | Intended for |
| --- | --- |
| `conversation-recap-mac-v0.5.0.zip` | **macOS users** — plugin bundle plus click-to-run installer, status check, enhanced launcher, and rollback kit. |
| `conversation-recap-sidecar-v0.5.0.zip` | Plugin directory only, for `agy plugin install .`. |
| `conversation-recap-source-v0.5.0.zip` | Clean, reproducible source archive with docs and offline tests (no Git history). |
| `SHA256SUMS` | Checksums for all three ZIPs (`shasum -a 256 -c SHA256SUMS`). |

</details>

---

## Changelog

### v0.5.0

**New Features**
- **Export & Compatibility Self-Check**: Added the top **Export** panel to copy or download full recaps, decision checklists, or post-bookmark deltas as Markdown, alongside a read-only zero-PII compatibility self-check.
- **Incremental AI Recap & Turn Pins**: Run AI recap on only the new turns after your read bookmark; star-pin key turns, filter chat by `Changed`, `Error / Interrupted`, `Attachments / Quotes`, or `Pinned`, and persist recap density across sessions.
- **Keyboard Navigation & Context Search**: Added `j`/`k`, `o`, `1`/`2`/`3`, `b`, `p`, `[`/`]`, and `?` shortcuts; exact search hits now display surrounding context snippets and per-side match counts.

**Cross-Version Resilience & Security Fixes**
- **Antigravity update resilience**: Replaced blocking port detection with async probing, expanded control queue budgets, added multi-locale UI/effort parsing, dynamic React Fiber lookup, Stable/Beta/Canary/Insiders bundle discovery, `v2–v9` conversation IDs, multi-format `agy` CLI parsing, and streaming DOM layout-thrash prevention.
- **Security & reliability hardening**: Fixed double-rollback receipt lockup, atomic lock races, clock-skew update throttling, stale issue messages after manual upgrades, and macOS `pbcopy` environment leakage; expanded secret redaction (DB DSNs, PGP blocks, modern API tokens) and eliminated ReDoS in `evidence.mjs`; fixed `{}` regex crashes in search highlighting and listener leaks.

<details>
<summary>Earlier releases (v0.4.0 and prior)</summary>

### v0.4.0

- Added in-app GitHub release checks, SHA-256 verified macOS installation, shared multi-window update prompts, and automatic rollback backups.
- See [CHANGELOG.md](CHANGELOG.md) for full version history.

</details>

---

## Docs & License

- **Setup & Security**: [macOS Install & Recovery (ZH)](安装说明.md) · [Agent Install Guide](docs/INSTALL_AGENT.md) · [Security & Privacy](SECURITY.md)
- **Development**: [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Maintaining](MAINTAINING.md)

ThreadWarp is an independent community project and is not affiliated with Antigravity. The internal plugin ID remains `conversation-recap-sidecar` to preserve in-place upgrades from earlier releases.

© 2026 dc0622 · [MIT License](LICENSE.md)
