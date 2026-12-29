<h1 align="center"><img src="plugin/assets/logo.svg" width="32" height="32" alt="" /> ThreadWarp</h1>

<p align="center"><strong>Review Antigravity chats and trace each answer to its source.</strong></p>

<p align="center">
  <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.6.2/conversation-recap-mac-v0.6.2.zip"><strong>Mac download</strong></a> ·
  <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.6.2">Current version 0.6.2</a> ·
  <a href="README.md">简体中文</a>
</p>

![The light recap links a timing change to the highlighted answer and original question in the dark source drawer](docs/images/workflow.png)

**“How much faster is the query? Did we verify it in production?”** In the [sample conversation](scripts/recap-cases.mjs), the answer gives two numbers and a caveat. Click the change from 240 ms to 60 ms, then choose **查看原文** (View source). The original reply says production testing is still pending. The question appears right below it.

## Install on macOS

You need the Antigravity desktop app, its official `agy` CLI and [Node.js](https://nodejs.org/) 22.4 or later. We recommend Node 24 LTS. Desktop integration targets Antigravity 2.43.1. The plugin UI is in Chinese.

1. [Download the Mac kit](https://github.com/dc0622/ThreadWarp/releases/download/v0.6.2/conversation-recap-mac-v0.6.2.zip). Unzip it into a folder you can keep. It also holds rollback backups.
2. Double-click **安装 ThreadWarp.command** and wait for Terminal to confirm the installation.
3. Open an existing conversation and click **ThreadWarp** in the top toolbar or under **Overview → Plugins**.

**Stuck on “更新未完成” (update incomplete)?** Follow steps 1 and 2 once to upgrade in place. Save drafts, wait for replies to finish, then quit Antigravity with ⌘Q and reopen it.

[SHA-256 checksums](https://github.com/dc0622/ThreadWarp/releases/download/v0.6.2/SHA256SUMS) · [Agent installation](docs/INSTALL_AGENT.md) · [Plugin only](https://github.com/dc0622/ThreadWarp/releases/download/v0.6.2/conversation-recap-sidecar-v0.6.2.zip) · [Troubleshooting (中文)](安装说明.md)

## Find the answer in a long chat

- **Review each request.** See what was answered, what is missing and what still needs checking. Switch to 决定 (Decisions) or 演变 (Changes) to follow a proposal over time.
- **Find a quote.** Press <kbd>⌘ F</kbd> and type to match the exact words locally. If you only remember the meaning, select AI 语义 and submit a semantic search.
- **Pick up where you left off.** Press <kbd>b</kbd> to mark your place or <kbd>p</kbd> to star a turn. Use 导出 (Export) to save the full recap, decisions or just the turns after your reading marker as Markdown.

<details>
<summary>See the recap, narrow dark layout and exact search</summary>

**Turn review.** The two columns stack in narrow windows. Use <kbd>j</kbd> / <kbd>k</kbd> to move between turns and <kbd>?</kbd> to see shortcuts.

<p align="center"><img src="docs/images/recap.png" width="620" alt="Questions alongside replies in the recap" /></p>
<p align="center"><img src="docs/images/dark.png" width="350" alt="The same local recap in a narrow dark panel" /></p>

**Exact search.** Searching for 索引 (index) shows the matching question and answer in context.

<p align="center"><img src="docs/images/search.png" width="540" alt="Exact matches in both sides of a turn" /></p>
</details>

<details>
<summary>See the keyword menu, source drawer and enhanced entry</summary>

Click an underlined term to inspect or copy the verified quote. Use <kbd>[</kbd> / <kbd>]</kbd> to read adjacent turns in the drawer.

<p align="center"><img src="docs/images/keyword-menu.png" width="580" alt="Keyword menu with the original sentence" /></p>
<p align="center"><img src="docs/images/source-highlight.png" width="580" alt="Highlighted reply and the question that prompted it" /></p>

Enhanced mode adds a button beside the composer. It collapses to a W icon when space is tight.

<p align="center"><img src="docs/images/entry-wide.png" width="117" alt="Full button" />　<img src="docs/images/entry-compact.png" width="28" alt="Compact button" /></p>
</details>

**Want to jump to the main chat?** Save drafts, wait for replies to finish, quit with <kbd>⌘ Q</kbd> and double-click **启动增强模式.command**. Enhanced mode can follow the active model, locate a message and highlight the quote when verified. It opens a local debugging endpoint that other processes on the Mac may access. Use it only on a trusted machine. Quit fully and reopen normally to close it.

## Follow the project

Click **更新** (Updates) near the top of the sidebar to see the running version, last check and GitHub release notes. Choose the latest five releases including previews, or the latest five commits on main. Only verified stable releases can be installed. After an update, save your work, quit Antigravity completely and reopen it.

<details>
<summary>See About and updates</summary>

<p align="center"><img src="docs/images/update-prompt.png" width="520" alt="Running version, manual check, automatic checks and GitHub activity" /></p>

The screenshot shows the public repository before this release. See [GitHub Releases](https://github.com/dc0622/ThreadWarp/releases) and [main](https://github.com/dc0622/ThreadWarp/commits/main/) for live activity.
</details>

## What goes online?

Local recaps, exact matches, stars and Markdown exports stay on your Mac. ThreadWarp reads conversation logs without modifying them.

- **Models.** AI recaps and semantic search use the official `agy` CLI and account quota when you submit them. Semantic search can send visible questions, answers and progress from the entire chat, including filtered turns. Redaction has limits. Keep sensitive chats local.
- **Updates.** The native Mac sidebar checks GitHub for a stable release about every two minutes by default. It sends no chat text. Selecting another feed also enables periodic refresh while the panel is visible. Turn off 自动检查更新 to check manually.

[Privacy](SECURITY.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Architecture](docs/architecture.md) · [Maintenance](MAINTAINING.md) · [Issues](https://github.com/dc0622/ThreadWarp/issues)

ThreadWarp is an independent community project, unaffiliated with Antigravity. [MIT License](LICENSE.md).
