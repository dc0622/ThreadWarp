<div align="center">
  <img src="plugin/assets/logo.svg" width="72" height="72" alt="ThreadWarp Logo" />
  <h1>ThreadWarp</h1>
  <p><strong>Conversation recap, keyword tracing, and jump-to-source sidecar for Antigravity</strong></p>
  <p>Automatic Q&amp;A recaps, clickable keyword verification, one-click jump to main chat highlights, decision &amp; evolution review, context &amp; semantic search, Markdown export, in-app updates</p>
  <p>
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.7.1"><img src="https://img.shields.io/github/v/release/dc0622/ThreadWarp?label=Release&color=2563eb" height="20" alt="Release" /></a>
    <a href="https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml"><img src="https://img.shields.io/github/actions/workflow/status/dc0622/ThreadWarp/verify.yml?label=CI" height="20" alt="CI" /></a>
    <a href="LICENSE.md"><img src="https://img.shields.io/github/license/dc0622/ThreadWarp?label=License&color=16a34a" height="20" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/Antigravity-2.43%2B-0f172a" height="20" alt="Antigravity 2.43+" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.4-339933" height="20" alt="Node.js >= 22.4" />
    <img src="https://img.shields.io/badge/Platform-macOS-475569" height="20" alt="Platform macOS" />
  </p>
  <p><a href="README.md">简体中文</a> | <strong>English</strong></p>
  <p>
    <a href="#core-features">Summaries &amp; Keywords</a> |
    <a href="#jump-to-chat-and-enhanced-mode">Jump to Chat</a> |
    <a href="#deep-recap-and-search">Deep Recap</a> |
    <a href="#installation-and-updates">Installation</a> |
    <a href="#privacy-and-technical-details">Details</a>
  </p>
  <p>
    Current version 0.7.1 ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.7.1/conversation-recap-mac-v0.7.1.zip"><strong>Download macOS Kit</strong></a> ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.7.1">Release &amp; SHA-256</a> ·
    <a href="docs/INSTALL_AGENT.md">Agent Install</a> ·
    <a href="安装说明.md">Troubleshooting (中文)</a>
  </p>
</div>

<p align="center">
  <img src="docs/images/workflow.png" alt="Enhanced mode walkthrough: click a highlighted keyword on the right sidecar to jump straight to Turn 6 and highlight the exact sentence in the Antigravity main chat on the left" width="100%" />
</p>

> Reads local Antigravity session logs in read-only mode without modifying client files or silently running models. Offline recaps, keyword tracing, decision tracking, exact search, pins, and Markdown export stay 100% local; AI recaps and semantic search run via official `agy` only when you trigger them. Standalone — no companion plugins required. *(The sidecar UI is currently in Chinese.)*

After 10+ turns debugging 504 timeouts, cache stampedes, JWT refresh races, and payment idempotency, scrolling back to remember what was actually shipped — and what still lacks production verification — burns time. The walkthrough below uses a realistic **7-turn full-stack debugging session** to show ThreadWarp's four most frequently used capabilities.

---

## Core Features

### 1. Automatic Long-Chat Summary: Verified Outcomes First, Paired Q&A Below

Open the sidecar to get an immediate offline recap with zero model wait time:

- **Measured outcomes surfaced at the top**: Pulls evidence-backed results (such as *"P99 latency dropped from 1840 ms to 190 ms"*) into the headline while explicitly keeping caveats like *"not yet verified in production"*.
- **Turn-by-turn paired Q&A**: Places replies alongside your original questions in wide panes (stacked cleanly in narrow panes) and automatically flags incomplete / in-progress turns (`1 轮答复不完整`) so unfinished work never blends into shipped changes.
- **Brief / Medium / Detailed density & keyboard flow**: Switch detail levels anytime with `1 / 2 / 3` (persisted across sessions) and step through turns with `j / k`.

<p align="center">
  <img src="docs/images/recap.png" alt="Light wide recap surfacing Turn 6 P99 latency drop and production caveat above paired Q&A for JWT refresh and cache decisions" width="760" />
</p>

---

### 2. Keyword Summary & Quote Verification: Every Underlined Term Links Back to Proof

Summaries are only trustworthy when you can verify them in one click. ThreadWarp turns key metrics, components, and actions (`联合索引`, `P99 耗时`, `1840 毫秒降到 190 毫秒`, `10 秒`, `Redis`) into **verified anchors tied to turn index, log line, and block hash**:

- **Instant 3-action keyword popover**: Click any underlined term to preview the exact source sentence, then choose **Jump to main chat**, **View source**, or **Copy quote** (re-verifies the block hash before copying to prevent stale citations).
- **Full-context source drawer**: Highlights the verified sentence inside the complete multi-paragraph engineering reply alongside your original question (`你当时说`). Step across adjacent turns with `[` / `]`.

<table>
  <tr>
    <th width="50%">Keyword Popover: Quote Preview &amp; 3 Quick Actions</th>
    <th width="50%">Source Drawer: Highlighted Quote in Full Engineering Context</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/keyword-menu.png" alt="Clicking a recap keyword opens a preview of the verified quote with jump, inspect, and copy actions" width="100%" />
      <p>Preview the exact quote without losing your reading position, then jump straight to main chat, inspect the full turn, or copy safely.</p>
    </td>
    <td>
      <img src="docs/images/source-highlight.png" alt="Source drawer highlighting the verified P99 latency sentence inside the complete Turn 6 root-cause reply alongside the user question" width="100%" />
      <p>Trace a one-line takeaway back to the full slow-query and connection-pool analysis, with the original prompt directly below.</p>
    </td>
  </tr>
</table>

---

## Jump to Chat and Enhanced Mode

Need to continue right from an earlier reply in Antigravity? Toggle **macOS Enhanced Mode** directly from the **「增强模式」** button at the top of the sidecar (shown in the hero banner above) — no manual scripts needed:

- **Instant in-UI toggle**: Click **增强模式** (turns green as **增强已开** when active, **增强已关** when disabled). Turning Enhanced Mode **off** — or back **on** when the debug port is already listening — takes effect immediately with zero restart and persists across restarts (even if another plugin such as `agy-powertools` keeps `--remote-debugging-port=0` enabled). A polite graceful restart (never `SIGKILL`) is requested only when enabling without an open debug port.
- **Optional direct-launch app icon**: From the same popover, create or remove `~/Applications/Antigravity (ThreadWarp).app` in one click so you can launch Enhanced Mode straight from Spotlight or the Dock.
- **Jump and highlight in place**: Clicking **Jump to main chat** scrolls the main conversation to the target turn, attempts to expand collapsed replies, and highlights the exact sentence. When a target cannot be confirmed, ThreadWarp stops and tells you instead of jumping blindly.
- **Composer toggle & live model following**: Adds a quick toggle beside the Antigravity composer and automatically tracks your active chat model (e.g., `Gemini Neon (High)`).

<p>
  <img src="docs/images/entry-wide.png" alt="Full ThreadWarp button beside a wide composer" width="117" height="28" />
  &nbsp;
  <img src="docs/images/entry-compact.png" alt="Compact W icon beside a narrow composer" width="28" height="28" />
</p>

<sup>Enhanced Mode composer entry: shows the full ThreadWarp label when room permits and collapses to a W icon in narrow layouts.</sup>

| Capability | Standard Mode | macOS Enhanced Mode |
| --- | :---: | :---: |
| Offline summary, keyword anchors, source drawer, verified copy | ✓ | ✓ |
| Decisions, Evolution, exact context search, star pins, Markdown export | ✓ | ✓ |
| Manual model selection, full / single-turn / delta AI recap, semantic search | ✓ | ✓ |
| In-app release notes, community feed & SHA-256 verified updates | Prompts when sidecar is open | Also prompts in main chat when closed |
| Composer toggle & live model following | — | ✓ |
| Jump to main chat, expand collapsed turns & highlight exact quote | — | ✓ |

> **Enhanced Mode security boundary**: Enhanced Mode uses a loopback-only (`127.0.0.1`) debugging port. Other local processes with access to that port can inspect or control client pages, so enable it only on trusted machines and never forward the port. Switching **增强已开** off disconnects ThreadWarp immediately without restarting; to also close the underlying debug port, use **重启关闭底层端口** inside the same card (or quit with `⌘Q` and reopen normally; check companion plugins such as `agy-powertools` if they auto-relaunch with debug flags). See [SECURITY.md](SECURITY.md).

---

## Deep Recap and Search

Beyond turn summaries, ThreadWarp organizes long engineering threads for handoff and follow-through:

- **Decision ledger & evolution views**: Switch to **决定** (Decisions) or **演变** (Evolution) to see active, deferred, and rejected engineering choices grouped automatically (e.g., composite index approved, `out_trade_no` webhook idempotency active, PDF billing deferred, Redis `SETNX` lock rejected), each linked back to its source turns.
- **Exact context search & AI semantic lookup**: Press `⌘F` for instant local matching with surrounding snippets and per-side hit counts (`2处`). When you only remember the idea, switch to **AI 语义** and jump back to the exact ranking after checking any turn.

<table>
  <tr>
    <th width="50%">Decisions View: Active, Deferred &amp; Rejected Engineering Choices</th>
    <th width="50%">Exact Context Search: Surrounding Snippets &amp; Match Counts</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/decisions.png" alt="Decisions view categorizing active, deferred, and rejected engineering choices with source turn links" width="100%" />
      <p>Review what is active, deferred, or rejected across the entire session without manually compiling notes.</p>
    </td>
    <td>
      <img src="docs/images/search.png" alt="Exact search showing highlighted matches with surrounding context snippets and hit count badges" width="100%" />
      <p>Instant offline matching highlights every hit in context with match counts; click any snippet to open the exact line in the drawer.</p>
    </td>
  </tr>
</table>

- **Read bookmarks, incremental AI recap & Markdown export**: Press `b` to mark your reading baseline and `p` to star key turns. When new turns arrive, filter to **only changes after T1** or click **AI 复盘新增 N 轮** to summarize only the new turns without re-paying quota for older ones. Use top **导出** (Export) to copy or download the full recap, decisions, or delta brief as `.md`, or run the zero-PII compatibility self-check.

<table>
  <tr>
    <th width="46%">Dark Narrow Sidecar: Bookmarks, Pins &amp; Delta AI Recap</th>
    <th width="54%">About &amp; Updates: Verified Releases &amp; GitHub Community Feed</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/dark.png" alt="Dark narrow sidecar showing read bookmark, starred filter, delta filter, and incremental AI recap button" width="100%" />
      <p>Matches client dark/light themes automatically; once bookmarked and pinned, delta filters and incremental AI recap appear right at the top.</p>
    </td>
    <td>
      <img src="docs/images/update-prompt.png" alt="About and updates panel showing running version, auto-check switch, and GitHub stable release notes" width="100%" />
      <p>Click <strong>更新</strong> near the top to inspect the running build, toggle auto-checks, or browse latest stable releases, previews, and main commits. Only SHA-256 verified stable kits can be installed, with rollback backups preserved.</p>
    </td>
  </tr>
</table>

---

## Installation and Updates

> Requirements: macOS, Antigravity desktop, official `agy` CLI, and [Node.js](https://nodejs.org/) `>= 22.4` (24 LTS recommended). No `npm install` or administrator privileges required; offline features work without signing in to `agy`.

### Option 1: Let an Agent install it (recommended)

Send this prompt to Antigravity or another local coding agent:

> Please install ThreadWarp from https://github.com/dc0622/ThreadWarp . Read README_EN.md and docs/INSTALL_AGENT.md first, download the latest macOS release kit, verify its SHA-256 checksum, and run the bundled official installer. Keep all other plugins, account settings, and chat history untouched, and do not force-quit Antigravity. Run the status check afterward and remind me to save drafts before restarting if needed.

See [docs/INSTALL_AGENT.md](docs/INSTALL_AGENT.md) for the exact steps and safety boundaries.

### Option 2: macOS installer kit

1. Download [`conversation-recap-mac-v0.7.1.zip`](https://github.com/dc0622/ThreadWarp/releases/download/v0.7.1/conversation-recap-mac-v0.7.1.zip) from the [v0.7.1 Release page](https://github.com/dc0622/ThreadWarp/releases/tag/v0.7.1) and unzip it into a folder you can keep (rollback backups live there).
2. Double-click **安装 ThreadWarp.command** and wait for Terminal confirmation.
3. Open an existing chat in Antigravity and click **ThreadWarp** in the session toolbar (or **Overview → Plugins**).
4. **Toggle jump-to-chat & composer button (Enhanced Mode)**: Click **增强模式** at the top of the sidecar. Turning it off — or back on while a debug port is open — happens instantly without restarting; enabling from a cold standard launch asks for one graceful restart (you can also create a Dock/Spotlight direct launcher from the same card, and **启动增强模式.command** stays available as a CLI fallback).

> **Upgrading from 0.4.0–0.6.0 with “更新未完成”?** Run steps 1–2 once to upgrade in place without uninstalling, then save drafts and quit/reopen Antigravity with `⌘Q`. Users on `0.6.1+` can update directly via the top **更新** button.

### Option 3: CLI install (plugin archive only)

Download [`conversation-recap-sidecar-v0.7.1.zip`](https://github.com/dc0622/ThreadWarp/releases/download/v0.7.1/conversation-recap-sidecar-v0.7.1.zip), extract it to an empty directory, and run `agy plugin install .` inside the directory containing `plugin.json`. Uninstall with `agy plugin uninstall conversation-recap-sidecar`.

---

## Privacy and Technical Details

<details>
<summary><strong>Expand: Keyboard shortcuts, network &amp; model boundaries, client update resilience, release archives</strong></summary>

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
| `Esc` | Dismiss menus, trays, update card, or drawer one layer at a time |

### What goes online?

- **100% offline (0 network, 0 quota)**: Local summaries, keyword tracing, source drawer, Decisions/Evolution views, exact search, pins, Markdown export, and compatibility self-check.
- **Explicit AI actions only**: Full, single-turn, and delta AI recaps plus submitted semantic search invoke signed-in `agy` and use account quota. Semantic search can send visible questions, answers, and progress from the entire session (including filtered turns). Local redaction has limits — keep sensitive chats offline.
- **Release checks & community feed**: Native Mac sidecars check GitHub for a stable release about every 2 minutes by default without sending chat data. Selecting another feed refreshes periodically while the panel is visible; manual checks remain available when auto-check is turned off.

### Resilience across Antigravity updates

- Read-only transcript analysis (`O_NOFOLLOW`, `v2–v9` IDs, ID-first tool pairing) never modifies client files or private databases.
- Enhanced Mode detects Stable, Beta, Canary, Next, and Insiders bundles, supports multi-locale controls and dynamic React Fiber lookup, and honors `ANTIGRAVITY_USER_DATA_DIR`, `ANTIGRAVITY_CLI_DATA_DIR`, `ANTIGRAVITY_CLI_BIN`, and `ANTIGRAVITY_CDP_PORT_FILE`.
- If a future Antigravity update changes main-chat DOM structure, Enhanced Mode degrades gracefully while all standard sidecar features keep running. Use **导出 → 环境与客户端兼容自检** for a zero-PII diagnostic snapshot.

### Release archives

| File | Intended for |
| --- | --- |
| `conversation-recap-mac-v0.7.1.zip` | **macOS users** — plugin bundle plus click-to-run installer, status check, enhanced launcher, and rollback kit. |
| `conversation-recap-sidecar-v0.7.1.zip` | Plugin directory only (`agy plugin install .`). |
| `conversation-recap-source-v0.7.1.zip` | Reproducible source archive with docs and offline tests. |
| [SHA256SUMS](https://github.com/dc0622/ThreadWarp/releases/download/v0.7.1/SHA256SUMS) | SHA-256 manifest for all three archives (`shasum -a 256 -c SHA256SUMS`). |

</details>

---

## Community Acknowledgments

Thanks to [LINUX DO](https://linux.do/), as well as everyone who has contributed code, feedback, and suggestions.

---

## Docs & License

[Install & Recovery (中文)](安装说明.md) · [Security & Privacy](SECURITY.md) · [Changelog](CHANGELOG.md) · [Architecture](docs/architecture.md) · [Contributing](CONTRIBUTING.md) · [Maintaining](MAINTAINING.md) · [Issues](https://github.com/dc0622/ThreadWarp/issues)

> Note: Screenshots above are rendered directly by ThreadWarp `0.6.2` in an isolated environment using a synthetic 7-turn engineering walkthrough with zero private data. Automated regression suites continue to use [scripts/recap-cases.mjs](scripts/recap-cases.mjs).

ThreadWarp is an independent community project and is not affiliated with Antigravity. The internal plugin ID remains `conversation-recap-sidecar` to preserve in-place upgrades.

© 2026 dc0622 · [MIT License](LICENSE.md)
