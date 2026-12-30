<div align="center">
  <img src="plugin/assets/logo.svg" width="60" height="60" alt="ThreadWarp Logo" />
  <h1>ThreadWarp</h1>
  <p><strong>Resume long Antigravity chats with a reading line</strong></p>
  <p>Offline recaps &amp; quote tracing · Selective follow-up drafts · Turn-picked AI recap · Decisions &amp; printable offline HTML briefs</p>
  <p>
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.12.0"><img src="https://img.shields.io/github/v/release/dc0622/ThreadWarp?label=Release&color=2563eb" height="20" alt="Release" /></a>
    <a href="https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml"><img src="https://img.shields.io/github/actions/workflow/status/dc0622/ThreadWarp/verify.yml?label=CI" height="20" alt="CI" /></a>
    <a href="LICENSE.md"><img src="https://img.shields.io/github/license/dc0622/ThreadWarp?label=License&color=16a34a" height="20" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/macOS-Sidecar-0f172a" height="20" alt="macOS Sidecar" />
    <img src="https://img.shields.io/badge/Windows_x64-Portable_Preview-0284c7" height="20" alt="Windows x64 Portable Preview" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.4-339933" height="20" alt="Node.js >= 22.4" />
  </p>
  <p><a href="README.md">简体中文</a> | <strong>English</strong></p>
  <p>
    <a href="#you-left-at-turn-4-what-changed">Resume &amp; Follow-Ups</a> |
    <a href="#use-ai-for-the-turns-you-choose">Selected AI Recap</a> |
    <a href="#find-the-source-and-share-the-result">Sources &amp; Offline Briefs</a> |
    <a href="#try-the-seven-turn-example">7-Turn Demo</a> |
    <a href="#install-and-update">Install</a>
  </p>
  <p>
    Current version 0.12.0 ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-mac-v0.12.0.zip"><strong>Download macOS Kit</strong></a> ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip"><strong>Download Windows x64 Portable</strong></a> ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.12.0">Release &amp; SHA-256</a> ·
    <a href="docs/INSTALL_AGENT.md">Agent Install</a>
  </p>
</div>

<p align="center">
  <picture>
    <source media="(max-width: 560px)" srcset="docs/images/workflow-mobile.png" />
    <img src="docs/images/workflow.png" width="100%" alt="Turn 4 is marked as read. Of the three unread turns, two need follow-up. Turn 6 reports a P99 improvement with production verification still pending." />
  </picture>
</p>

> **P99 dropped from 1,840 ms to 190 ms. Can we ship?** In the [seven-turn example](#try-the-seven-turn-example), click the blue figure and choose **查看原文**. The next sentence says production testing is still pending.
>
> Plain prompt outlines only show a few words of what you asked. ThreadWarp reads local Antigravity transcripts in read-only mode to surface outcomes, caveats, decisions, selective follow-up drafts, and printable offline briefs **without calling any model**. The Mac sidecar also adds turn-picked AI recaps and jump-to-chat quote highlighting. *(The UI is currently in Simplified Chinese.)*

---

## Platform Comparison at a Glance

| Capability | macOS Native Sidecar | Windows Portable / Lightweight (Preview) |
| --- | :---: | :---: |
| **Offline summaries, keyword quote tracing, Decisions & Evolution, exact search** (0 model calls) | ✓ | ✓ |
| **Reading line, follow-up filter, per-item follow-up drafts, 6 Markdown exports** | ✓ | ✓ |
| **Zero-setup portable build** (bundled Node.js) & **printable offline HTML briefs** | Source preview | ✓ |
| **Save/merge progress JSON** & **10s file change watch (manual refresh to reload)** | Auto-syncs across panes | ✓ |
| **AI recaps** (full / unread / single-turn / **selected turns** + citation coverage) & **semantic search** | ✓ (explicit click only) | — |
| **Zero-restart Enhanced Mode hot toggle** (composer button, model follow, jump to highlight) | ✓ | — |
| **In-app SHA-256 verified updates** & **GitHub community activity** (stable / beta / commits) | ✓ | CLI install/upgrade/restore in lightweight kit |

> Windows in-app host authorization and sidecar binding are still pending on-device verification. See [Windows preview guide](docs/cookbook/windows-preview.md).

---

## You left at turn 4. What changed?

1. **Mark your place.** On turn 4, press `B` or click **标记已读** to add a blue **已读至此** marker and a resume divider before turn 5.
2. **Catch up.** Press `R` to jump to turn 5 or click **查看变化** for a quick outline. Choose **只看新增 → 待跟进 2** to see that turn 6 still lacks production verification and turn 7 has no final answer yet.
3. **Draft a follow-up.** Click **2 轮待跟进 → 选问题** and uncheck turn 7. The local draft keeps only turn 6’s question and exact caveat for you to copy or download. ThreadWarp never sends messages on your behalf.

<table>
  <tr>
    <th width="64%">Unread Outline: Decisions, Follow-Ups &amp; Eligible AI Turns</th>
    <th width="36%">Per-Item Follow-Up Picker</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/resume.png" width="100%" alt="Three unread turns, three decisions, two follow-ups and two eligible answers in one estimated AI batch" />
      <p><strong>增量简报</strong> keeps all unread Q&amp;A, decision changes, and follow-ups; <strong>交接简报</strong> also pulls in earlier open questions and starred turns.</p>
    </td>
    <td>
      <img src="docs/images/follow-up.png" width="100%" alt="Only the turn 6 production question is checked for the draft. Turn 7 stays in the brief." />
      <p>Unchecking an item narrows only the current draft while keeping the full brief intact.</p>
    </td>
  </tr>
</table>

<details>
<summary><strong>More screenshots: reading divider, narrow dark outline &amp; edit-safe fallback</strong></summary>

<p align="center"><img src="docs/images/read-line.png" width="750" alt="Blue badge and border at turn 4, with a divider before turn 5" /></p>
<p align="center"><img src="docs/images/dark.png" width="380" alt="Unread outline in a narrow dark pane" /></p>

When a single question has multiple caveats, pick the exact sentences you want to follow up on. Marking an in-progress turn read automatically flips it back to unread once the reply arrives on refresh. Native sidecars share progress across windows, fall back safely if earlier turns are edited or truncated, and allow undoing “mark all read”.

</details>

---

## Use AI for the turns you choose

In a 50-turn thread where you only care about turn 1 (audit logs) and turns 5–6 (slow query), skip re-summarizing everything else:

1. In **Mac sidebar → 模型 → 自选轮次**, enter `1, 5-7`, or prefill from **填入收藏** / **填入待跟进**. Turn 7 has no final answer yet and is skipped automatically.
2. Inspect the exact questions before clicking **只复盘所选 3 轮**. Turn on **只看新增** after marking turn 4 read, and the same input narrows to just turns 5 and 6.
3. Review citation coverage (e.g., **已核对 2/3 轮**), use **选出待复查的 1 轮** to retry only unverified turns after confirming, or jump straight to **导出所选 → 查看追问草稿**.

<table>
  <tr>
    <th width="50%">All Turns: <code>1, 5-7</code> selects turns 1, 5, and 6</th>
    <th width="50%">Unread Only (after turn 4): same input selects turns 5 and 6</th>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/images/selection.png" width="320" alt="Turns 1, 5 and 6 are selected. Turn 7 has no final answer." />
    </td>
    <td align="center">
      <img src="docs/images/selection-unread.png" width="320" alt="With unread only enabled after turn 4, the selection includes just turns 5 and 6." />
    </td>
  </tr>
</table>

<sup>Both previews come from the public example before submission with zero model calls. Citation verification confirms text alignment with the transcript; real-world deployment still requires test evidence. Offline readers have no AI features.</sup>

<details>
<summary><strong>Scope and quota: what each AI action sends</strong></summary>

| Action | What goes to the model |
| --- | --- |
| Selection · 自选轮次 | Selected questions and their final answers |
| One turn · 复盘这轮 | The current question and reply; reruns make a fresh request |
| Unread · AI 复盘新增 | Questions and final answers after the reading marker |
| Full · 显示全部 → AI 复盘 | All visible questions with final answers |
| Search · AI 语义 | Query plus visible questions, answers and progress across the **whole chat**, including hidden turns |

**只看新增** scopes regular, selected, and quick recaps; other filters only affect display. Quick mode changes the recap model without changing your chat model. When every selected turn hits cache with zero batches executed, the pane notes **未发起模型推理**. New requests run through signed-in `agy` and consume account quota; already-submitted batches may still count if stopped mid-run.

</details>

---

## Find the source and share the result

Every local feature below uses **zero model calls**:

- **Verified keyword anchors & source drawer**: Answers appear beside your questions (stacked in narrow panes). Click any underlined term to preview, inspect the full highlighted turn, or copy after hash verification.
- **Exact search & fast turn lookup**: Press `⌘F` / `Ctrl+F` for local matching, step through hits with `F3` / `Shift+F3`, filter by speaker or case (`Aa`), and press `Esc` or click **回第 N 轮** to return where you were reading. Paste `T6`, `第 06 轮`, or an exported heading like `### 第 06 轮 ★` into the turn counter.
- **Decisions & Evolution**: Separates agreement, implementation evidence, and verification status across turns.
- **6 Markdown exports & printable Windows offline HTML**: Export full, starred, selected turns, decisions, incremental, or handoff briefs. On Windows, download a standalone `.html` brief with working turn links, sticky turn headers, and clean `Ctrl+P` pagination.

<table>
  <tr>
    <th width="50%">Windows Standalone Reader: Read-Only Snapshot &amp; Change Watch</th>
    <th width="50%">Offline HTML Brief: Jumpable Turn Links &amp; Print Layout</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/windows-reader.png" width="100%" alt="An offline snapshot in a Windows browser with three unread turns and two follow-ups" />
    </td>
    <td>
      <img src="docs/images/windows-report.png" width="100%" alt="The offline brief links to turns 5, 6 and 7, with a link from the pending verification to turn 6" />
    </td>
  </tr>
</table>

<details>
<summary><strong>More screenshots: quote highlight, exact search, decision ledger &amp; Markdown preview</strong></summary>

<p align="center"><img src="docs/images/keyword-menu.png" width="398" alt="Keyword menu for the timing measurement" /> <img src="docs/images/source-highlight.png" width="390" alt="Original answer with the cited sentence highlighted and the question below" /></p>
<p align="center"><img src="docs/images/recap.png" width="700" alt="Local recap pairs three questions from one turn with their answers" /></p>
<p align="center"><picture><source media="(max-width: 560px)" srcset="docs/images/search-mobile.png" /><img src="docs/images/search.png" width="665" alt="Exact search for 刷新, with the second of two occurrences highlighted" /></picture></p>
<p align="center"><img src="docs/images/decisions.png" width="690" alt="Decision list separates approval, implementation evidence and verification" /></p>
<p align="center"><img src="docs/images/export.png" width="322" alt="Custom range with a formatted Markdown preview and hidden conversation ID" /></p>

</details>

**Shortcuts**: `J` / `K` step turns · `B` mark read · `R` jump to first unread · `P` star · `1` / `2` / `3` detail level · `O` open source · `[` / `]` browse source drawer · `⌘F` / `Ctrl+F` search · `Tab` + Enter jump to toolbar · `?` full list.

---

## Try the seven-turn example

**Windows x64 (zero setup)**: Extract the [x64 portable reader](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip) and double-click **Preview.cmd**. Node.js is bundled — no account or plugin setup needed.

**From source (macOS / Windows / Linux)**: With [Node.js](https://nodejs.org/) `>= 22.4` (24 LTS recommended), unpack the [source ZIP](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-source-v0.12.0.zip) and run from the directory containing `scripts`:

```sh
node scripts/preview.mjs
```

Open the printed local URL in your browser. Click **1840 毫秒降到 190 毫秒** to inspect the source, mark turn 4 read (`B`), and try **查看变化** and **2 轮待跟进**. The [sample data](scripts/preview.mjs) stays in a temp folder without reading personal logs or calling models (stops with `Ctrl+C`, max 30 minutes).

---

## Install and update

> Requirements: macOS kit and Windows lightweight kit require Node.js `>= 22.4` (24 LTS recommended) with zero npm dependencies and no admin rights. The Windows x64 portable kit bundles Node.js.

### macOS Native Sidecar

1. Download the [Mac kit](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-mac-v0.12.0.zip), check it against `SHA256SUMS` on the [v0.12.0 Release page](https://github.com/dc0622/ThreadWarp/releases/tag/v0.12.0), unzip to a permanent folder, and double-click **安装 ThreadWarp.command** (keep the folder for rollback).
2. Find ThreadWarp under **Plugins → Installed**, review permissions if prompted, and choose **⋮ → Enable**. Open an existing chat and click the toolbar icon.
3. Existing installations can update in-app via **更新**; if an older build repeatedly reports an incomplete update, install the latest Mac kit once. Save drafts, wait for replies to finish, quit with `⌘Q`, and reopen.

<details>
<summary><strong>Or ask a local agent to install the Mac version</strong></summary>

> Please install https://github.com/dc0622/ThreadWarp on this Mac. Read README_EN.md and docs/INSTALL_AGENT.md first. Download the latest stable Mac kit, check its SHA-256, run the bundled installer and keep a recoverable backup. Report the installed version, enabled state and recovery directory. Do not force-quit the client, read conversations or change accounts or other plugins.

</details>

### Windows Preview (Portable & Lightweight)

Verify SHA-256 per the [Windows guide](docs/cookbook/windows-preview.md) and unpack into a new folder:

- **Read & export immediately**: Download the [x64 portable reader](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip) (~33 MiB). Use `Preview.cmd` for the demo or `Read.cmd` to open a local `transcript_full.jsonl`. Enable **变动提醒** to poll file metadata every 10s while visible; click **刷新文件** to reload.
- **Already have Node.js or want CLI registration**: Download the [lightweight kit](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-v0.12.0.zip) (< 1 MiB). Includes the same reader plus `Status.cmd`, `Install.cmd`, and `Restore.cmd` using official Windows `agy`.
- **File picker unavailable?** Run `.\Read.cmd --prompt`, wait for the prompt, and paste the full log path (`Preview.cmd --no-open` / `Read.cmd --no-open "<path>"` also let you open the URL in a browser of your choice).

<details>
<summary><strong>Windows progress save &amp; merge screenshots</strong></summary>

1. Open a log with `Read.cmd`, press `B` on turn 4 and `P` on turn 6, then choose **阅读进度 → 保存进度** to save `threadwarp-progress.json`.
2. Next time you open the same log, choose **阅读进度 → 恢复进度**, review the merge preview, and click **合并到本页** before pressing `R` to resume.

<p align="center"><img src="docs/images/windows-save.png" width="313" alt="Save or restore progress at turn 4 with one star" /> <img src="docs/images/windows-restore.png" width="313" alt="Review the proposed position and one added star before merging" /></p>

The local server runs up to 30 minutes with a 5-minute reminder; after expiry, keep the tab open to download Markdown or offline HTML.

</details>

<details>
<summary><strong>Mac enhanced mode: composer button, model follow, jump-to-chat &amp; zero-restart hot toggle</strong></summary>

Open **增强模式** near the top of the sidecar. Toggle on or off without restarting whenever the local debugging endpoint is ready, with preferences persisted across restarts; a polite restart is requested only on a cold standard launch. An optional `~/Applications/Antigravity (ThreadWarp).app` direct launcher is also built in.

<p align="center"><img src="docs/images/entry-wide.png" width="144" alt="ThreadWarp composer button" />　<img src="docs/images/entry-compact.png" width="34" alt="Compact W button" /></p>
<p align="center"><img src="docs/images/enhanced.png" width="440" alt="Enhanced mode panel showing three capabilities and the optional launcher" /></p>

> Other programs on the same machine may access client pages through the local debugging endpoint. Enable only on trusted machines and never forward the port; turning Enhanced Mode off disconnects ThreadWarp immediately while leaving any underlying endpoint state unchanged unless restarted. See [Security and privacy](SECURITY.md).

</details>

<details>
<summary><strong>GitHub community activity: stable releases, betas &amp; main commits</strong></summary>

In the Mac pane, choose **更新 → 社区动态** to browse the latest five releases (including betas) or main-branch commits. Newly observed items show a blue dot and **新增** badge, linking directly to GitHub. Offline tabs retain each feed’s last successful list; only SHA-256 verified stable kits can be installed after confirmation.

<p align="center"><img src="docs/images/update-prompt.png" width="454" alt="The release timeline shows one new release with a blue dot, a 新增 label and a link to the GitHub notes" /></p>

</details>

---

## Data & Privacy Boundaries

- **Local storage**: Reading markers, stars, and preferences stay local; Antigravity binaries and chat logs are never modified. The native Mac pane anonymously checks GitHub for a stable release roughly every two minutes by default (can be turned off) without sending chat text or conversation IDs.
- **Model quota**: AI recaps and semantic search run only when explicitly triggered through signed-in `agy` and use account quota. Attachments and tool logs are excluded; automatic redaction has limits, so keep sensitive chats offline.

---

## Community Acknowledgments

Thanks to [LINUX DO](https://linux.do/) and everyone who has contributed code, ideas, and reproducible reports.

---

## Docs & License

[Architecture](docs/architecture.md) · [Mac Install & Recovery](安装说明.md) · [Windows Guide](docs/cookbook/windows-preview.md) · [Security & Privacy](SECURITY.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Maintenance](MAINTAINING.md) · [MIT License](LICENSE.md)

ThreadWarp is an independent community project with no official affiliation to Antigravity. The internal plugin ID remains `conversation-recap-sidecar` to preserve in-place upgrades.
