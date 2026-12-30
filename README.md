<h1 align="center"><img src="plugin/assets/logo.svg" width="38" height="38" alt="" /> ThreadWarp</h1>

<p align="center">给 Antigravity 长对话加一条<strong>已读线</strong></p>

<p align="center"><a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-mac-v0.12.0.zip"><strong>Mac</strong></a> · <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip"><strong>Windows&nbsp;x64</strong></a> · <a href="#试用七轮样例">试用</a> · <a href="README_EN.md">EN</a></p>

<p align="center"><picture><source media="(max-width: 560px)" srcset="docs/images/workflow-mobile.png" /><img src="docs/images/workflow.png" width="100%" alt="已读至第 4 轮，3 轮未读、2 轮待跟进。第 6 轮显示 P99 降到了 190 毫秒，生产环境尚未验证。" /></picture></p>

**P99 从 1840 毫秒降到 190 毫秒，能上线了吗？** 在[七轮样例](#试用七轮样例)里点蓝色数字，选「查看原文」。下一句是“生产环境尚未验证。”

[Mac 侧栏和 Windows 预览版](#安装与更新)都能在本机查原话、找决定、起草追问和导出交接简报，无需调用模型。

## 从第 4 轮接着读

1. **离开前**，在第 4 轮按 `B` 或点 **标记已读**。卡片和轮次导航显示「已读至此」，第 5 轮前出现「从这里续读」。
2. **回来后**，按 `R` 继续第 5 轮，或点 **查看变化** 先看大纲。选 **只看新增 → 待跟进 2**，能看到第 6 轮还缺生产验证，第 7 轮还没答完。
3. **准备追问时**，点 **2 轮待跟进 → 选问题**，取消勾选第 7 轮。草稿只保留第 6 轮的问题和原话，核对后可复制或下载。插件不会代发。

**增量简报** 保留已读线后的全部问答、决定变化和待跟进项。**导出 → 交接简报** 还会带上早先的未决问题和收藏。勾选只影响当前草稿。

<details>
<summary><strong>实拍 · 已读线、Mac 续读大纲与追问草稿</strong></summary>

<p align="center"><img src="docs/images/resume.png" width="680" alt="已读至第 4 轮。第 5 至 7 轮有 3 项决定、2 轮待跟进、2 轮可供 AI 复盘，预计一批" /></p>

<p align="center"><img src="docs/images/read-line.png" width="750" alt="第 4 轮蓝色已读至此标签、卡片描边和第 5 轮前的从这里续读分界线" /></p>
<p align="center"><img src="docs/images/dark.png" width="360" alt="深色窄栏里的续读大纲" /> <img src="docs/images/follow-up.png" width="322" alt="勾选第 6 轮生产验证，取消第 7 轮，草稿只保留所选问题" /></p>

同一个问题有多条待核对原句时，可逐条选择。原文或已读范围变了，请按提示重新核对。关闭导出面板或切换范围会重置选择。

如果已读到第 7 轮时还在等回复，刷新收到答复后，第 7 轮会重新变成未读。原生侧栏跨窗口同步进度。已读内容被改写或截断时，标记会退到仍能核对的轮次。阅读和复盘不会自动推进标记，「标到最新」可以撤销。

</details>

## 试用七轮样例

**Windows x64**　解压 [便携阅读器](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip)，双击 **Preview.cmd**。无需预装 Node.js、登录或注册插件。

**从源码试用**　安装 [Node.js](https://nodejs.org/) 22.4 或以上，推荐 24 LTS。下载[源码包](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-source-v0.12.0.zip)解压，在含 `scripts` 的目录运行。

```sh
node scripts/preview.mjs
```

在本机浏览器打开终端打印的地址。先点 **1840 毫秒降到 190 毫秒** 看原文，再给第 4 轮标记已读，点「查看变化」和「2 轮待跟进」。[样例数据](scripts/preview.mjs)只写入临时目录。试用时不读取个人聊天，不提供 AI、桌面桥接或更新。按 `Ctrl+C` 关闭，最长运行 30 分钟。

## AI 复盘只选关心的几轮

第 1 轮问审计日志，第 5、6 轮查慢查询。隔了几天再接手，可以只让模型整理这两件事。

1. 在 **Mac 侧栏 → 模型 → 自选轮次** 输入 `1, 5-7`，或先点 **填入收藏**、**填入待跟进**。第 7 轮还没答完，会自动跳过。
2. 核对每轮问题，点 **只复盘所选 3 轮**。如果已读至第 4 轮，打开 **只看新增**，同样的输入只处理第 5、6 轮。
3. 点结果里的轮号回查原文。点 **导出所选 → 查看追问草稿**。如果审计问题已解决，在 **选问题** 里取消勾选，只留第 6 轮的生产验证问题。草稿在本机生成，可复制或下载为 Markdown。

<details>
<summary><strong>实拍对照</strong>　同样输入 1, 5-7，哪些轮次会提交？</summary>

<p align="center"><img src="docs/images/selection.png" width="318" alt="全部问答范围内选择第 1、5、6 轮。第 7 轮暂无完整问答，不发送" /> <img src="docs/images/selection-unread.png" width="318" alt="已读至第 4 轮，开启仅新增后，第 1 轮已读，第 7 轮未答，只提交第 5、6 轮" /></p>

浅色图选了第 1、5、6 轮。深色图中，已读线又排除了第 1 轮。两张图都来自公开样例提交前的界面，拍摄时没有调用模型。离线阅读器不提供 AI 复盘。

</details>

**已核对 2/3 轮** 表示有两轮结果能完整对应原句。生产环境是否验证过，仍需核对测试记录。点 **选出待复查的 1 轮** 可预填轮号，确认前还能删改。

<details>
<summary><strong>用量与范围</strong>　复盘这轮、只看新增和语义搜索各会发送什么？</summary>

| 入口 | 交给模型的内容 |
| --- | --- |
| 自选轮次 | 选中且有最终答复的问答 |
| 复盘这轮 | 仅这一轮，重做会重新请求 |
| AI 复盘新增 | 已读线后有最终答复的问答 |
| 显示全部 → AI 复盘 | 全部有最终答复的可见问答 |
| AI 语义搜索 | 搜索词和**整段**可见问答与进度，含隐藏轮次 |

一轮问了好几件事，可以点 **复盘这轮**，按问题整理答复。**只看新增** 限制常规、自选和快速复盘。其他筛选只改变显示。快速档只更换复盘模型，不改主聊天。

预计批数按空缓存计算，长答复可能拆批。全部命中缓存且实际处理零批时，才显示「未发起模型推理」。重新请求会使用账号额度，停止后已提交的批次仍可能计费。

</details>

## 查原话、查决定、带走结果

<details>
<summary><strong>核对原文</strong>　从一个数字回到提问和完整答复</summary>

宽栏左答右问，窄栏上下排。点击带下划线的词，可以预览、查看原文或复制原句。原文变动或位置无法确认时，会停止定位。增强模式还支持跳回主聊天。

<p align="center"><img src="docs/images/keyword-menu.png" width="398" alt="数字对应的关键词菜单" /> <img src="docs/images/source-highlight.png" width="390" alt="高亮对应原句，并显示当时的提问" /></p>
<p align="center"><img src="docs/images/recap.png" width="700" alt="本地摘要把同一轮的三个问题与答复逐一对齐" /></p>

</details>

<details>
<summary><strong>精确搜索</strong>　同一轮出现两次“刷新”，定位第二处</summary>

打开后按 `Tab` 再按回车直达工具栏。从第 6 轮按 `⌘F` 或 `Ctrl+F`，选「精确」搜“刷新”。用 `F3` / `Shift+F3` 逐处切换，按回车看原文。按 `Esc` 先收起原文或搜索框，再按一次，或点 **回第 6 轮**，接着读。可以限定「我的提问」或「AI 回复」，用 `Aa` 区分大小写。

点右侧轮次编号，输入 `T6`、`第 06 轮` 或提问关键词。也可直接粘贴导出的 `### 第 06 轮 ★`。有多个结果时，用 `Tab` 选择后按回车。

<p align="center"><picture><source media="(max-width: 560px)" srcset="docs/images/search-mobile.png" /><img src="docs/images/search.png" width="665" alt="搜索刷新，同一条答复有两处匹配，已切到第二处" /></picture></p>

</details>

<details>
<summary><strong>决定与演变</strong>　哪些已生效，哪些已被否决？</summary>

第 2 轮否决 Redis 锁，改用 SingleFlight。第 4 轮暂缓 PDF，CSV 限制只适用于当轮。「决定」按状态筛选，「演变」按模块回看。确认要做、实际执行和验证结果分别列出，重要事项请对照原文。

<p align="center"><img src="docs/images/decisions.png" width="690" alt="决定清单分开标注要求状态、执行证据与验证状态" /></p>

</details>

<details>
<summary><strong>收藏与导出</strong>　选几轮带走，或留一份可打印的离线简报</summary>

按 `P` 收藏当前轮，或在「自选轮次」输入 `3, 6-7`。导出支持完整复盘、仅收藏、自选轮次、决定清单、增量简报和交接简报。可切换预览和 Markdown 源码。

<p align="center"><img src="docs/images/export.png" width="322" alt="自选轮次、隐藏会话编号和 Markdown 预览" /></p>

**在 Windows 上留一份能跳转的简报**　标记第 4 轮后，选「增量简报 → 下载离线网页」。关掉阅读器，双击 `.html` 仍能看。点「需要跟进」里的 **T6** 跳到第 6 轮。滚动时轮号和星标会留在上方。按 `Ctrl+P` 打印，长轮次会在续页重复轮号。

<p align="center"><img src="docs/images/windows-report.png" width="720" alt="下载的离线增量简报，可从目录跳到第 5、6、7 轮，也可从待验证事项回到第 6 轮" /></p>

也可以直接从 **导出 → 自选轮次** 生成追问草稿。对照后续答复，取消勾选已解决的问题，再复制或下载 Markdown。隐藏会话编号只影响标题和文件名，分享前仍需检查正文。

</details>

**常用快捷键**　`J` / `K` 切轮，`1` / `2` / `3` 调详略，`O` 看原文，`[` / `]` 在原文里翻轮。`?` 打开完整速查。

## 安装与更新

当前版本 0.12.0 · [发布说明和 SHA-256](https://github.com/dc0622/ThreadWarp/releases/tag/v0.12.0) · [Mac 安装与恢复](安装说明.md) · [Agent 安装指南](docs/INSTALL_AGENT.md)

**macOS**　准备 Antigravity 桌面端、官方 `agy` 和 Node.js 22.4 以上。无需管理员权限或安装 npm 依赖。

1. 下载 [Mac 安装包](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-mac-v0.12.0.zip)，核对同版 `SHA256SUMS`。解压到长期保留的目录，双击 **安装 ThreadWarp.command**，保留文件夹用于恢复。
2. 在 **Plugins → Installed** 查找 ThreadWarp。如需授权，核对权限后从 **⋮ → Enable** 启用。打开已有会话，从工具栏或插件菜单进入侧栏。
3. 已安装用户可点侧栏「更新」。旧版若反复提示更新未完成，用新版 Mac 包手动升级一次。保存草稿，等回复结束，再按 `⌘Q` 完全退出并重开。

**Windows 预览**　按用途选一个包，按[Windows 指南](docs/cookbook/windows-preview.md)核对 SHA-256 后完整解压到新目录。

- **只想读对话**　选 [x64 便携版](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip)，约 33 MiB。双击 `Preview.cmd` 看样例，或用 `Read.cmd` 选择本机的 `transcript_full.jsonl`。等回复时可勾选 **变动提醒**。看到「有变动」，点 **刷新文件** 才会重读，失败时保留上次内容。
- **已装 Node.js 或要注册插件**　选 [轻量套件](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-v0.12.0.zip)，不足 1 MiB。它有相同的阅读功能。配合官方 Windows `agy`，可用 `Status.cmd` 检查、`Install.cmd` 注册、`Restore.cmd` 恢复。客户端内的授权和侧栏显示待实测。

**打不开选文件窗口？** 在解压目录运行 `.\Read.cmd --prompt`，等提示后再粘贴完整路径，按回车。复制打印的地址到本机浏览器。路径可能留在终端窗口。

<details>
<summary><strong>Windows 实拍　从文件读到第 4 轮，接着看 3 轮变化</strong></summary>

<p align="center"><img src="docs/images/windows-reader.png" width="720" alt="Windows 独立浏览器只读快照，列出三轮新增的原话、决定和待跟进内容" /></p>

上图里，续读区的 **2 轮待跟进** 只算第 4 轮之后。下方的 **待跟进 3** 还包括第 1 轮的审计日志。点 **只看新增**，两处就会对齐。

**明天从第 5 轮接着读**

1. 用 `Read.cmd` 打开日志，第 4 轮按 `B` 标记已读，第 6 轮按 `P` 收藏。点 **阅读进度 → 保存进度**，到浏览器下载列表确认 `threadwarp-progress.json` 已保存。
2. 下次打开同一份原日志，点 **阅读进度 → 恢复进度**，选这个 JSON 文件。核对预览里的第 4 轮和 1 个收藏，点 **合并到本页**。按 `R` 继续。旧内容有改动时，从变化处看起。

<p align="center"><img src="docs/images/windows-save.png" width="313" alt="阅读进度显示第 4 轮和 1 个收藏，提供保存进度、恢复进度" /> <img src="docs/images/windows-restore.png" width="313" alt="合并预览提示恢复至第 4 轮并新增 1 个收藏，确认前可取消" /></p>

进度默认只留在本页。服务最长运行 30 分钟，最后 5 分钟会提醒保存。到时后保留当前页面，仍可下载 Markdown 和离线网页。点「只读快照」核对日志类型，换文件或原文件被替换后重新运行 `Read.cmd`。Windows 预览不调用模型，也不提供 Mac 的增强模式和应用内更新。

</details>

<details>
<summary><strong>交给本机 Agent 安装 Mac 版</strong></summary>

> 请在本机安装 https://github.com/dc0622/ThreadWarp 。先读 README.md 和 docs/INSTALL_AGENT.md，下载最新正式版 Mac 安装包，核对 SHA-256，用包内脚本安装并保留可恢复备份，报告版本、启用状态和恢复目录。不要强退客户端、读取会话、修改账号或其他插件。

</details>

<details>
<summary><strong>Mac 增强模式</strong>　输入框按钮、跟随模型和主聊天定位</summary>

点侧栏顶部「增强模式」。端口已就绪时可以直接开关。首次启用若需重启，先保存工作再确认。也可创建直启应用图标。增强连接不可用时仍可在侧栏读原文。

<p align="center"><img src="docs/images/entry-wide.png" width="144" alt="输入框旁的 ThreadWarp 按钮" />　<img src="docs/images/entry-compact.png" width="34" alt="窄窗下的 W 按钮" /></p>
<p align="center"><img src="docs/images/enhanced.png" width="440" alt="增强模式面板列出三项能力和可选的直启图标" /></p>

本机调试接口可能允许同机其他程序访问客户端页面。仅在可信电脑上开启，不要转发端口。关闭增强会断开插件连接，底层端口可能仍在监听。详见[安全与隐私](SECURITY.md)。

</details>

<details>
<summary><strong>GitHub 社区动态</strong>　查看最新稳定版、Beta 和主线提交</summary>

在 Mac 侧栏点 **更新 → 社区动态**，选「发布（含 Beta）」或「主线提交」。最近五条里，蓝点和「新增」标出和上次同步相比新出现的记录。点标题在 GitHub 打开原文。

点刷新立即重查。开启自动检查后，可见列表约每两分钟刷新一次。断网时，同一侧栏页面保留各来源的上次结果和同步时间。遇到限流会提示何时再试。只有核验通过的正式版可在确认后安装。

<p align="center"><img src="docs/images/update-prompt.png" width="454" alt="发布列表顶部显示新增 1 条。新版本旁有蓝点和「新增」，可点标题查看 GitHub 说明" /></p>

</details>

## 数据与项目

- **本机**保存已读位置、收藏和部分偏好。Mac 原生侧栏默认约每两分钟匿名检查 GitHub 正式版，可关闭。检查更新不附带对话或会话编号。
- **AI** 仅在主动提交后经已登录的官方 `agy` 使用账号额度。附件文件和工具日志不随问答发送。文字过滤不能保证去除所有敏感信息，私密会话请用本地功能。
- [架构](docs/architecture.md) · [贡献指南](CONTRIBUTING.md) · [维护手册](MAINTAINING.md) · [更新记录](CHANGELOG.md) · [隐私](SECURITY.md) · [MIT 许可](LICENSE.md)

感谢 [LINUX DO](https://linux.do/) 社区和每一位贡献代码、建议与复现步骤的朋友。ThreadWarp 是独立社区项目，与 Antigravity 官方无隶属关系。
