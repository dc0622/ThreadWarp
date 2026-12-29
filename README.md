<h1 align="center"><img src="plugin/assets/logo.svg" width="32" height="32" alt="" /> ThreadWarp</h1>

<p align="center"><strong>在 Antigravity 里，从结论回到原句。</strong></p>

<p align="center">
  <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.6.2/conversation-recap-mac-v0.6.2.zip"><strong>下载 Mac 版</strong></a> ·
  <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.6.2">当前版本 0.6.2</a> ·
  <a href="README_EN.md">English</a>
</p>

![从浅色复盘的耗时变化，回查深色原文抽屉中高亮的答复与同轮提问](docs/images/workflow.png)

**“查询快了多少？上线验证过吗？”** 在这段[示例对话](scripts/recap-cases.mjs)里，答复给出了两个数字，也留了一个条件。点摘要里的「240 毫秒降到 60 毫秒」，选「查看原文」，就能一起看到「生产环境尚未验证」和当时的提问。

## 安装到 Antigravity

需要 macOS、Antigravity 桌面端、官方命令行工具 `agy` 和 [Node.js](https://nodejs.org/) 22.4 以上，推荐 24 LTS。桌面适配以 Antigravity 2.43.1 为基准。

1. [下载 Mac 安装包](https://github.com/dc0622/ThreadWarp/releases/download/v0.6.2/conversation-recap-mac-v0.6.2.zip)，解压到长期保留的文件夹。升级备份也会存放在这里。
2. 双击 **安装 ThreadWarp.command**，等待终端确认安装成功。
3. 打开已有对话，点顶部 **ThreadWarp** 图标。找不到时从 **概览 → 插件** 打开。

**旧版提示「更新未完成」？** 请按上面前两步手动升级一次，无需先卸载。保存草稿并等回复结束后，按 ⌘Q 完全退出，再打开 Antigravity。

[SHA-256](https://github.com/dc0622/ThreadWarp/releases/download/v0.6.2/SHA256SUMS) · [Agent 安装](docs/INSTALL_AGENT.md) · [插件包](https://github.com/dc0622/ThreadWarp/releases/download/v0.6.2/conversation-recap-sidecar-v0.6.2.zip) · [安装与恢复](安装说明.md)

## 从长对话里找答案

- **核对答复**　逐轮对照要求和回答，单独查看答复不完整和待核对的问题。切到「决定」或「演变」，看方案改过几次。
- **找回原句**　按 <kbd>⌘ F</kbd> 输入原词，在本机匹配上下文。只记得大意时，切到「AI 语义」再提交搜索。
- **接着上次读**　按 <kbd>b</kbd> 标记已读，按 <kbd>p</kbd> 收藏当前轮。点「导出」保存完整复盘、决定清单，或只导出已读位置之后的增量简报。

<details>
<summary>查看逐轮问答、深色窄窗和精确搜索</summary>

**逐轮问答**　宽窗左右对照，窄窗上下排列。按 <kbd>j</kbd> / <kbd>k</kbd> 切轮，按 <kbd>?</kbd> 查看全部快捷键。

<p align="center"><img src="docs/images/recap.png" width="620" alt="逐轮对照问题与实际答复" /></p>
<p align="center"><img src="docs/images/dark.png" width="350" alt="深色窄窗下的同一份本地复盘" /></p>

**精确搜索**　搜索「索引」，同一轮的提问和答复分别显示命中位置。

<p align="center"><img src="docs/images/search.png" width="540" alt="精确找到关于索引的提问和答复" /></p>
</details>

<details>
<summary>查看关键词菜单、原文抽屉和增强模式入口</summary>

点带下划线的词，可查看或复制核对过的原句。在原文里按 <kbd>[</kbd> / <kbd>]</kbd> 查看相邻轮次。

<p align="center"><img src="docs/images/keyword-menu.png" width="580" alt="点击关键词后出现原句与可用操作" /></p>
<p align="center"><img src="docs/images/source-highlight.png" width="580" alt="原文抽屉同时显示高亮答复与对应提问" /></p>

增强模式在输入框旁增加开关，空间不足时缩成 W 图标。

<p align="center"><img src="docs/images/entry-wide.png" width="117" alt="完整入口" />　<img src="docs/images/entry-compact.png" width="28" alt="紧凑入口" /></p>
</details>

**想直接跳回主聊天？** 保存草稿，等回复结束，按 <kbd>⌘ Q</kbd> 完全退出，再双击 **启动增强模式.command**。增强模式可跟随当前模型、定位并尝试高亮原句。它会开启本机调试接口，同机其他程序也可能访问客户端页面。仅在可信电脑上开启，完全退出后从普通图标重开即可关闭。

## 查看社区动态

点侧栏上方的 **更新**，查看当前版本、上次检查时间和 GitHub 发布说明。下拉菜单还能看最近五条发布记录（含 Beta）或主线提交。只有正式版可以点「立即更新」，安装前会核对 SHA-256。完成后保存工作，完全退出并重开 Antigravity。

<details>
<summary>查看「关于与更新」面板</summary>

<p align="center"><img src="docs/images/update-prompt.png" width="520" alt="更新面板里的版本、手动检查、自动检查开关和社区动态" /></p>

上图来自发布前的公开仓库快照。在线记录见 [GitHub Releases](https://github.com/dc0622/ThreadWarp/releases) 和 [主线提交](https://github.com/dc0622/ThreadWarp/commits/main/)。
</details>

## 哪些内容会联网？

本地复盘、精确查找、收藏和 Markdown 导出在本机完成。插件只读会话日志。

- **模型请求**　主动使用 AI 复盘或语义搜索时，官方 `agy` 会向所选模型提交文字并消耗额度。语义搜索可能包含整段会话的可见问答和进度，包括被筛选隐藏的轮次。自动脱敏有局限，敏感对话请只用本地功能。
- **版本检查**　Mac 原生侧栏默认约每两分钟匿名查询 GitHub 正式版，不传对话。选择其他社区动态后，面板可见时也会定时刷新。关闭「自动检查更新」后仍可手动查询。

[安全与隐私](SECURITY.md) · [变更记录](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [架构](docs/architecture.md) · [维护手册](MAINTAINING.md) · [反馈问题](https://github.com/dc0622/ThreadWarp/issues)

ThreadWarp 是独立社区项目，与 Antigravity 官方无隶属关系。采用 [MIT 许可](LICENSE.md)。
