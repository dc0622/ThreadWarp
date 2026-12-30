<h1 align="center"><img src="plugin/assets/logo.svg" width="38" height="38" alt="" /> ThreadWarp</h1>

<p align="center">Resume long Antigravity chats</p>

<p align="center"><a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-mac-v0.12.0.zip"><strong>Mac</strong></a> · <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip"><strong>Windows&nbsp;x64</strong></a> · <a href="#try-the-seven-turn-example">Try</a> · <a href="README.md">中文</a></p>

<p align="center"><picture><source media="(max-width: 560px)" srcset="docs/images/workflow-mobile.png" /><img src="docs/images/workflow.png" width="100%" alt="Turn 4 is marked as read. Of the three unread turns, two need follow-up. Turn 6 reports a P99 improvement with production verification still pending." /></picture></p>

**P99 dropped from 1,840 ms to 190 ms. Can we ship?** In the [seven-turn example](#try-the-seven-turn-example), click the blue figure and choose **查看原文**. The next sentence says production testing is still pending.

The [Mac sidebar and Windows preview](#install-and-update) can find quotes, track decisions, draft follow-ups and export handoffs locally. These actions need no model. The UI is in Simplified Chinese.

## You left at turn 4. What changed?

1. **Mark your place.** On turn 4, press `B` or click **标记已读**. Look for the blue **已读至此** badge on the card and in the turn list, with a divider just before turn 5.
2. **Catch up.** Press `R` for turn 5 or click **查看变化** for a quick outline. Choose **只看新增 → 待跟进 2** to see the two open questions. Turn 6 still needed production checks at the time. Turn 7 has no final answer. Click the quote beside **当时待验证** to open the original exchange.
3. **Draft a follow-up.** Click **2 轮待跟进 → 选问题** and uncheck turn 7. Review the production question and its source sentence before you copy or download the draft. ThreadWarp never sends it for you.

**增量简报** includes all new exchanges, decisions and follow-ups. **导出 → 交接简报** adds earlier open questions and starred turns. Your selection only affects the draft.

<details>
<summary><strong>See the reading marker, Mac outline and follow-up draft</strong></summary>

<p align="center"><img src="docs/images/resume.png" width="680" alt="Three unread turns, three decisions, two follow-ups and two eligible answers in one estimated AI batch" /></p>

<p align="center"><img src="docs/images/read-line.png" width="750" alt="Blue badge and border at turn 4, with a divider before turn 5" /></p>
<p align="center"><img src="docs/images/dark.png" width="360" alt="Unread outline in a narrow dark pane" /> <img src="docs/images/follow-up.png" width="322" alt="Only the turn 6 production question is checked for the draft. Turn 7 stays in the brief." /></p>

If one question has several caveats, pick the individual sentences to keep. When the source or reading boundary changes, review the draft again. Closing the export panel or changing its scope resets the selection.

Mark turn 7 as read while waiting for a reply. When you refresh after the answer arrives, turn 7 becomes unread again. The native pane shares progress across windows and returns to the last matching turn after edits or truncation. Reading and running a recap leave the marker in place. You can undo marking everything read.

</details>

## Try the seven-turn example

**Windows x64**　Extract the [portable reader](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip) and double-click **Preview.cmd**. The runtime is included. No account or plugin setup is required.

**From source**　Use [Node.js](https://nodejs.org/) 22.4 or later. We recommend 24 LTS. Unpack the [source ZIP](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-source-v0.12.0.zip) and run this from the directory containing `scripts`.

```sh
node scripts/preview.mjs
```

Open the local URL printed in your terminal. Click **1840 毫秒降到 190 毫秒** to inspect the source. Mark turn 4 as read and try **查看变化** and **2 轮待跟进**. The [sample data](scripts/preview.mjs) stays in a temporary directory. The demo skips personal chats, AI, desktop integration and update checks. Stop with `Ctrl+C`. The server closes after 30 minutes.

## Use AI for the turns you choose

Turn 1 covered audit logs. Turns 5 and 6 investigated a slow query. A few days later, you want the latest on both.

1. In the **Mac sidebar**, open **模型 → 自选轮次**. Enter `1, 5-7`, or start from stars (**填入收藏**) or follow-ups (**填入待跟进**). Turn 7 has no final answer yet, so the pane skips it.
2. Review the questions and click **只复盘所选 3 轮**. If turn 4 is marked as read and **只看新增** is on, the same input selects only turns 5 and 6.
3. Click a turn number to check the original. Choose **导出所选 → 查看追问草稿**. If the audit question is resolved, use **选问题** to keep only the production check from turn 6. Copy the local draft or download it as Markdown.

<details>
<summary><strong>Compare the previews</strong>　Why does 1, 5-7 select three turns in one case and two in the other?</summary>

<p align="center"><img src="docs/images/selection.png" width="318" alt="Turns 1, 5 and 6 are selected. Turn 7 has no final answer." /> <img src="docs/images/selection-unread.png" width="318" alt="With unread only enabled after turn 4, the selection includes just turns 5 and 6." /></p>

The light preview includes turns 1, 5 and 6. Turn 1 is already read, so the dark preview excludes it. Both show the public example before submission. No model was called. The offline reader has no AI features.

</details>

**已核对 2/3 轮** means the current model’s output matched the source text in full for two turns. A production claim still needs test evidence. Choose **选出待复查的 1 轮** to fill in the remaining turn. You can edit the selection before confirming a new request.

<details>
<summary><strong>Scope and quota</strong>　What goes to the model for each action?</summary>

| Action | What goes to the model |
| --- | --- |
| Selection · 自选轮次 | Selected questions and their final answers |
| One turn · 复盘这轮 | The current question and reply. Each rerun makes a fresh request |
| Unread · AI 复盘新增 | Questions and final answers after the reading marker |
| Full · 显示全部 → AI 复盘 | All visible questions with final answers |
| Search · AI 语义 | Query plus visible questions, answers and progress across the **whole chat**, including hidden turns |

Use **复盘这轮** if one long reply covers several questions. **只看新增** limits regular, selected and quick recaps. Other filters only affect the display. Quick mode changes the recap model independently of your chat.

Batch estimates assume an empty cache. Long replies may take several batches. The pane shows **未发起模型推理** when the entire result came from the cache and no batches ran. New requests use your quota. Submitted batches may count even after you stop.

</details>

## Find the source and share the result

<details>
<summary><strong>Trace a number to the full answer and the original question</strong></summary>

Wide panes show answers on the left and questions on the right. Narrow panes stack them. Click an underlined term to preview the sentence, open the source or copy the quote. If the text changes or the location is uncertain, navigation stops. Enhanced mode also supports jumping to the main chat.

<p align="center"><img src="docs/images/keyword-menu.png" width="398" alt="Keyword menu for the timing measurement" /> <img src="docs/images/source-highlight.png" width="390" alt="Original answer with the cited sentence highlighted and the question below" /></p>
<p align="center"><img src="docs/images/recap.png" width="700" alt="Local recap pairs three questions from one turn with their answers" /></p>

</details>

<details>
<summary><strong>Find the second occurrence of a term within one reply</strong></summary>

Press `Tab`, then `Enter` to jump to the toolbar. From turn 6 press `⌘F` or `Ctrl+F`, choose 精确 and search for “刷新”. Step through matches with `F3` / `Shift+F3`. Press `Enter` on a match to open the source. Press `Esc` to close the source or search panel. From the results, press `Esc` again or click **回第 6 轮** to resume reading. Limit matches to your questions (我的提问) or replies (AI 回复), or turn on case sensitivity with `Aa`.

Click the turn counter and enter `T6`, `第 06 轮`, a heading copied from an export such as `### 第 06 轮 ★`, or part of a question. When several turns match, press `Tab` to choose one, then `Enter`.

<p align="center"><picture><source media="(max-width: 560px)" srcset="docs/images/search-mobile.png" /><img src="docs/images/search.png" width="665" alt="Exact search for 刷新, with the second of two occurrences highlighted" /></picture></p>

</details>

<details>
<summary><strong>Review decisions and their history</strong></summary>

Turn 2 rejects a Redis lock in favor of SingleFlight. Turn 4 defers PDF and limits the CSV requirement to that turn. Use 决定 for status and 演变 for the history by module. Agreement, evidence of implementation and verification appear separately. Check the original before relying on any of them.

<p align="center"><img src="docs/images/decisions.png" width="690" alt="Decision list separates approval, implementation evidence and verification" /></p>

</details>

<details>
<summary><strong>Save selected turns or print an offline brief</strong></summary>

Press `P` to star a turn or enter `3, 6-7` under 自选轮次. The six export options cover the full recap, starred turns, a custom selection, decisions, an incremental brief and a handoff. Switch between the formatted preview and Markdown source.

<p align="center"><img src="docs/images/export.png" width="322" alt="Custom range with a formatted Markdown preview and hidden conversation ID" /></p>

**Keep a printable brief on Windows.** Mark turn 4 and choose **增量简报 → 下载离线网页**. Close the reader and open the saved `.html` file. Click **T6** in the follow-up list to jump to turn 6. The turn number and star stay in view as you scroll. Press `Ctrl+P` to print. Long turns repeat their heading on subsequent pages.

<p align="center"><img src="docs/images/windows-report.png" width="720" alt="The offline brief links to turns 5, 6 and 7, with a link from the pending verification to turn 6" /></p>

You can also draft a follow-up directly from **导出 → 自选轮次**. Check later replies and uncheck resolved questions before copying or downloading the Markdown draft. Hiding the conversation ID changes only the heading and filename. Review the text before sharing.

</details>

**Shortcuts**　`J` / `K` move between turns, `1` / `2` / `3` change detail, `O` opens the original and `[` / `]` browse it. Press `?` for the full list.

## Install and update

Current version 0.12.0 · [Release and SHA-256](https://github.com/dc0622/ThreadWarp/releases/tag/v0.12.0) · [Mac installation and recovery](安装说明.md) · [Agent installation](docs/INSTALL_AGENT.md)

**macOS** requires the Antigravity desktop app, the official `agy` CLI and Node.js 22.4 or newer. No administrator access or npm dependencies are required.

1. Download the [Mac kit](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-mac-v0.12.0.zip). Check it against the matching `SHA256SUMS`, unzip it to a permanent directory and double-click **安装 ThreadWarp.command**. Keep the folder for recovery.
2. Look for ThreadWarp under **Plugins → Installed**. If prompted, check the permissions before choosing **⋮ → Enable**. Open an existing conversation and use the toolbar or plugin menu.
3. For an existing installation, click 更新. If an older version keeps reporting an incomplete update, use the latest Mac kit once. Save your drafts, let replies finish, quit with `⌘Q` and reopen.

**Windows preview**　Choose one download. [Verify its SHA-256](docs/cookbook/windows-preview.md) and extract everything into a new local folder.

- **Read in your browser.** The [x64 portable reader](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip) includes Node.js and weighs about 33 MiB. Use `Preview.cmd` for the example or `Read.cmd` to choose a local `transcript_full.jsonl`. Enable **变动提醒** to flag file changes. Click **刷新文件** to read replies. Failed reads keep the previous snapshot.
- **Already have Node.js or want to register the plugin?** The [lightweight kit](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-v0.12.0.zip) is under 1 MiB and has the same reading tools. With the official Windows `agy`, use `Status.cmd` to check, `Install.cmd` to register and `Restore.cmd` in the same folder to roll back. In-app permission prompts and display still need verification.

**File picker unavailable?** Run `.\Read.cmd --prompt` from the extracted folder. Wait for the prompt, paste the full path and press Enter. Open the printed address in a local browser. The path may remain in your terminal scrollback.

<details>
<summary><strong>Windows preview · Read the three turns after your marker</strong></summary>

<p align="center"><img src="docs/images/windows-reader.png" width="720" alt="An offline snapshot in a Windows browser with three unread turns and two follow-ups" /></p>

In the screenshot, **2 轮待跟进** counts the follow-ups after turn 4. **待跟进 3** also includes the audit log question from turn 1. Click **只看新增** to restrict the list to the unread turns.

**Pick up at turn 5 tomorrow**

1. Open a log with `Read.cmd`. Press `B` on turn 4 and `P` to star turn 6. Choose **阅读进度 → 保存进度** and check your browser’s downloads for `threadwarp-progress.json`.
2. Reopen the same original log. Choose **阅读进度 → 恢复进度** and select that JSON file. Check for turn 4 and one star in the preview, then click **合并到本页**. Press `R` to resume. If an earlier turn changed, review it first.

<p align="center"><img src="docs/images/windows-save.png" width="313" alt="Save or restore progress at turn 4 with one star" /> <img src="docs/images/windows-restore.png" width="313" alt="Review the proposed position and one added star before merging" /></p>

Progress stays in the tab unless you save it. A reminder appears five minutes before the 30-minute session ends. Keep the page open to download Markdown or offline HTML afterward. Click 只读快照 to check the log type. Refresh is manual. Run `Read.cmd` again to switch files or reopen a replaced log. The Windows preview runs locally, without AI, Mac enhanced mode or in-app updates.

</details>

<details>
<summary><strong>Ask a local agent to install the Mac version</strong></summary>

> Please install https://github.com/dc0622/ThreadWarp on this Mac. Read README_EN.md and docs/INSTALL_AGENT.md first. Download the latest stable Mac kit, check its SHA-256, run the bundled installer and keep a recoverable backup. Report the installed version, enabled state and recovery directory. Do not force-quit the client, read conversations or change accounts or other plugins.

</details>

<details>
<summary><strong>Mac enhanced mode</strong>　Composer button, model following and main-chat navigation</summary>

Open 增强模式 in the side pane. If the local endpoint is ready, toggle it without restarting. Save your work before confirming a restart when required. An optional launcher is available. You can still read sources in the pane if the bridge is unavailable.

<p align="center"><img src="docs/images/entry-wide.png" width="144" alt="ThreadWarp composer button" />　<img src="docs/images/entry-compact.png" width="34" alt="Compact W button" /></p>
<p align="center"><img src="docs/images/enhanced.png" width="440" alt="Enhanced mode panel showing three capabilities and the optional launcher" /></p>

Other programs on the computer may access client pages through the local debugging endpoint. Use it on trusted machines only. Never forward the port. Turning the bridge off can leave the endpoint listening. See [Security and privacy](SECURITY.md).

</details>

<details>
<summary><strong>Community activity</strong>　Stable releases, betas and main-branch commits</summary>

In the Mac pane, choose **更新 → 社区动态** and select releases (including betas) or main-branch commits. A blue dot and 新增 mark entries among the latest five that weren’t in the last successful check. Click a title to open it on GitHub.

Refresh manually or enable automatic checks for the visible feed roughly every two minutes. If a check fails, the pane keeps each feed’s last successful list and sync time until the page reloads. If GitHub limits requests, the pane shows when to retry. Installation requires confirmation and a verified stable release.

<p align="center"><img src="docs/images/update-prompt.png" width="454" alt="The release timeline shows one new release with a blue dot, a 新增 label and a link to the GitHub notes" /></p>

</details>

## Data and project

- **Local storage** holds reading position, stars and preferences. The native Mac pane checks GitHub anonymously for a stable version roughly every two minutes by default. You can turn it off. Checks exclude chat text and conversation IDs.
- **AI** runs only on explicit submission through the signed-in official `agy` CLI and uses account quota. File attachments and tool logs are excluded. Filtering cannot remove every sensitive detail. Use local features for private conversations.
- [Architecture](docs/architecture.md) · [Contributing](CONTRIBUTING.md) · [Maintenance](MAINTAINING.md) · [Changelog](CHANGELOG.md) · [Privacy](SECURITY.md) · [MIT license](LICENSE.md)

Thanks to [LINUX DO](https://linux.do/) and everyone who contributed code, ideas and reproducible reports. ThreadWarp is an independent community project with no official affiliation to Antigravity.
