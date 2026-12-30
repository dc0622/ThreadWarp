<div align="center">
  <img src="plugin/assets/logo.svg" width="60" height="60" alt="ThreadWarp Logo" />
  <h1>ThreadWarp</h1>
  <p><strong>给 Antigravity 长对话加一条已读线</strong></p>
  <p>离线续读与原句核对 · 逐项生成追问草稿 · 自选轮次 AI 复盘 · 决定演变与可打印离线简报</p>
  <p>
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.12.0"><img src="https://img.shields.io/github/v/release/dc0622/ThreadWarp?label=Release&color=2563eb" height="20" alt="Release" /></a>
    <a href="https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml"><img src="https://img.shields.io/github/actions/workflow/status/dc0622/ThreadWarp/verify.yml?label=CI" height="20" alt="CI" /></a>
    <a href="LICENSE.md"><img src="https://img.shields.io/github/license/dc0622/ThreadWarp?label=License&color=16a34a" height="20" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/macOS-Sidecar-0f172a" height="20" alt="macOS Sidecar" />
    <img src="https://img.shields.io/badge/Windows_x64-Portable_Preview-0284c7" height="20" alt="Windows x64 Portable Preview" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.4-339933" height="20" alt="Node.js >= 22.4" />
  </p>
  <p><strong>简体中文</strong> | <a href="README_EN.md">English</a></p>
  <p>
    <a href="#从第-4-轮接着读">已读线与追问</a> |
    <a href="#ai-复盘只选关心的几轮">自选 AI 复盘</a> |
    <a href="#查原话查决定带走结果">原话与离线简报</a> |
    <a href="#试用七轮样例">7 轮样例试用</a> |
    <a href="#安装与更新">安装与更新</a>
  </p>
  <p>
    当前版本 0.12.0 ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-mac-v0.12.0.zip"><strong>下载 Mac 安装包</strong></a> ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip"><strong>下载 Windows x64 便携版</strong></a> ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.12.0">发布说明与 SHA-256</a> ·
    <a href="docs/INSTALL_AGENT.md">Agent 安装指南</a>
  </p>
</div>

<p align="center">
  <picture>
    <source media="(max-width: 560px)" srcset="docs/images/workflow-mobile.png" />
    <img src="docs/images/workflow.png" width="100%" alt="已读至第 4 轮，3 轮未读、2 轮待跟进。第 6 轮显示 P99 降到了 190 毫秒，生产环境尚未验证。" />
  </picture>
</p>

> **P99 从 1840 毫秒降到 190 毫秒，能上线了吗？** 在[七轮样例](#试用七轮样例)里点蓝色数字选「查看原文」，下一句写着：“生产环境尚未验证。”
>
> 普通对话目录只能看到每轮提问的前几个字，聊到几十轮改方案、排故障、反复推翻结论时根本不够看。ThreadWarp 直接在本机只读解析 Antigravity 会话日志，**无需调用模型**就能给出已读线、原句核对、决定演变、逐项追问草稿和可打印简报；Mac 侧栏还提供按需自选轮次 AI 复盘和主聊天原句跳转。

---

## 为什么选 ThreadWarp · 双平台能力一览

| 能力 | macOS 原生侧栏 | Windows 便携版 / 轻量套件（预览） |
| --- | :---: | :---: |
| **本地只读摘要、关键词原句核对、决定与演变、精确查找**（不调用模型） | ✓ | ✓ |
| **已读线续读、待跟进筛选、逐项勾选追问草稿、6 种 Markdown 导出** | ✓ | ✓ |
| **开箱即用便携版**（内置 Node.js，解压双击即读）与 **可打印离线 HTML 简报** | 源码预览支持 | ✓ |
| **手动保存/合并进度文件** 与 **文件变动提醒（每 10 秒检查，点击刷新重读）** | 原生跨窗自动同步 | ✓ |
| **AI 复盘**（全量 / 仅新增 / 单轮 / **自选轮次** + 原句核对覆盖率）与 **AI 语义搜索** | ✓（主动点击触发） | — |
| **零重启增强热开关**（输入框旁按钮、模型跟随、跳回主聊天高亮原句） | ✓ | — |
| **客户端内 SHA-256 校验升级** 与 **GitHub 社区动态**（稳定版 / Beta / 主线提交） | ✓ | 轻量版支持 CLI 升级/恢复 |

> Windows 客户端授权与侧栏绑定仍在实机验证中，详情见 [Windows 指南](docs/cookbook/windows-preview.md)。

---

## 从第 4 轮接着读

聊到一半离开，回来不用再一屏一屏往上翻：

1. **离开前**，在第 4 轮按 `B` 或点 **标记已读**。卡片与轮次导航显示「已读至此」，第 5 轮前出现「从这里续读」分界线。
2. **回来后**，按 `R` 直接跳到第 5 轮，或点 **查看变化** 先扫大纲；选 **只看新增 → 待跟进 2**，一眼看到第 6 轮还缺生产验证、第 7 轮还没答完。
3. **准备追问时**，点 **2 轮待跟进 → 选问题**，取消勾选第 7 轮，草稿只保留第 6 轮原问与原话，核对后再复制或下载（插件绝不代发）。

<table>
  <tr>
    <th width="64%">续读大纲：未读轮数、决定变化与待跟进一目了然</th>
    <th width="36%">逐项选追问：按原句勾选本次要问的问题</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/resume.png" width="100%" alt="已读至第 4 轮。第 5 至 7 轮有 3 项决定、2 轮待跟进、2 轮可供 AI 复盘，预计一批" />
      <p><strong>增量简报</strong>保留已读线后的全部问答、决定变化和待跟进项；<strong>交接简报</strong>还会带上早先的未决问题与收藏。</p>
    </td>
    <td>
      <img src="docs/images/follow-up.png" width="100%" alt="勾选第 6 轮生产验证，取消第 7 轮，草稿只保留所选问题" />
      <p>勾选只影响当前追问草稿，完整简报仍保留全部待核对事项。</p>
    </td>
  </tr>
</table>

<details>
<summary><strong>展开更多实拍：已读分界线、深色窄栏续读与改写回退机制</strong></summary>

<p align="center"><img src="docs/images/read-line.png" width="750" alt="第 4 轮蓝色已读至此标签、卡片描边和第 5 轮前的从这里续读分界线" /></p>
<p align="center"><img src="docs/images/dark.png" width="380" alt="深色窄栏里的续读大纲" /></p>

同一个问题有多条待核对原句时，可逐条选择；原文或已读范围变化后，会提示重新核对再复制/下载。如果已读到还在等回复的第 7 轮，刷新收到新答复后该轮会自动重新标为未读。原生侧栏跨窗口同步进度，内容改写或截断时自动退到仍能核对的轮次；「标到最新」支持撤销。

</details>

---

## AI 复盘只选关心的几轮

一段对话聊了 50 轮，隔几天回来只关心第 1 轮审计日志和第 5、6 轮慢查询？不必把整段对话重跑一遍：

1. 在 **Mac 侧栏 → 模型 → 自选轮次** 输入 `1, 5-7`，或直接点 **填入收藏** / **填入待跟进**；第 7 轮还没答完会自动跳过。
2. 核对预览里的每轮提问，点 **只复盘所选 3 轮**；如果已读至第 4 轮且打开 **只看新增**，同样的输入自动排除已读的第 1 轮，只提交第 5、6 轮。
3. 完成后顶部显示原句核对覆盖率（如 **已核对 2/3 轮**），区分 AI 已核对与本地摘录；没核对完的轮次可点 **选出待复查的 1 轮** 确认后单独重试，也可点 **导出所选 → 查看追问草稿** 带走结果。

<table>
  <tr>
    <th width="50%">全部问答范围：输入 <code>1, 5-7</code> 提交第 1、5、6 轮</th>
    <th width="50%">开启「只看新增」（已读至第 4 轮）：同样输入只提交第 5、6 轮</th>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/images/selection.png" width="320" alt="全部问答范围内选择第 1、5、6 轮。第 7 轮暂无完整问答，不发送" />
    </td>
    <td align="center">
      <img src="docs/images/selection-unread.png" width="320" alt="已读至第 4 轮，开启仅新增后，第 1 轮已读，第 7 轮未答，只提交第 5、6 轮" />
    </td>
  </tr>
</table>

<sup>两张预览图均取自公开样例提交前界面，拍摄时未调用模型；真实系统是否上线仍需核对测试记录。离线阅读器不含 AI 复盘。</sup>

<details>
<summary><strong>展开查看：各类 AI 入口提交范围与额度边界</strong></summary>

| 入口 | 交给模型的内容 |
| --- | --- |
| 自选轮次 | 选中且有最终答复的问答 |
| 复盘这轮 | 仅这一轮，重做会重新请求 |
| AI 复盘新增 | 已读线后有最终答复的问答 |
| 显示全部 → AI 复盘 | 全部有最终答复的可见问答 |
| AI 语义搜索 | 搜索词和**整段**可见问答与进度，含隐藏轮次 |

一轮问了好几件事，可点 **复盘这轮** 按问题拆解；**只看新增** 同时约束常规、自选和快速复盘，其他筛选只改显示。快速档只切换复盘模型，不影响主聊天。全部命中缓存且实际处理零批时，界面会明确标注「未发起模型推理」；新请求通过已登录的官方 `agy` 消耗账号额度，中途停止后已提交批次仍可能计费。

</details>

---

## 查原话、查决定、带走结果

所有本地功能均**不调用模型、零额度消耗**：

- **关键词锚定与原文对照**：宽栏左答右问、窄栏上下排；点任意带下划线的关键词先看原句预览，可展开完整原文抽屉或验后复制（原文变动或坐标无法核实时停止定位）。
- **精确搜索 & 轮次直达**：按 `⌘F` / `Ctrl+F` 精确匹配，`F3` / `Shift+F3` 逐处跳转并支持筛选发言方与大小写；`Esc` 或 **回第 N 轮** 回到原阅读位置。点轮次编号可直接输入 `T6`、`第 06 轮` 或粘贴导出标题 `### 第 06 轮 ★`。
- **决定与演变视图**：把「确认要做」「实际执行证据」「验证状态」分开列出，跨多轮的方案拍板、暂缓与否决一目了然。
- **6 种 Markdown 导出 + Windows 离线可打印网页**：支持完整复盘、仅收藏、自选轮次、决定清单、增量简报与交接简报；Windows 阅读器还可下载独立 `.html` 离线简报，关掉服务双击即看、点目录轮号跳转、`Ctrl+P` 打印时跨页自动重复轮号。

<table>
  <tr>
    <th width="50%">Windows 独立阅读器：只读快照、变动提醒与续读大纲</th>
    <th width="50%">离线 HTML 增量简报：带轮号目录跳转，支持 Ctrl+P 打印</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/windows-reader.png" width="100%" alt="Windows 独立浏览器只读快照，列出三轮新增的原话、决定和待跟进内容" />
    </td>
    <td>
      <img src="docs/images/windows-report.png" width="100%" alt="下载的离线增量简报，可从目录跳到第 5、6、7 轮，也可从待验证事项回到第 6 轮" />
    </td>
  </tr>
</table>

<details>
<summary><strong>展开查看实拍：原文高亮、精确搜索、决定清单与 Markdown 导出预览</strong></summary>

<p align="center"><img src="docs/images/keyword-menu.png" width="398" alt="数字对应的关键词菜单" /> <img src="docs/images/source-highlight.png" width="390" alt="高亮对应原句，并显示当时的提问" /></p>
<p align="center"><img src="docs/images/recap.png" width="700" alt="本地摘要把同一轮的三个问题与答复逐一对齐" /></p>
<p align="center"><picture><source media="(max-width: 560px)" srcset="docs/images/search-mobile.png" /><img src="docs/images/search.png" width="665" alt="搜索刷新，同一条答复有两处匹配，已切到第二处" /></picture></p>
<p align="center"><img src="docs/images/decisions.png" width="690" alt="决定清单分开标注要求状态、执行证据与验证状态" /></p>
<p align="center"><img src="docs/images/export.png" width="322" alt="自选轮次、隐藏会话编号和 Markdown 预览" /></p>

</details>

**常用快捷键**：`J` / `K` 切轮 · `B` 标记已读 · `R` 回到首轮未读 · `P` 收藏 · `1` / `2` / `3` 调详略 · `O` 看原文 · `[` / `]` 抽屉翻轮 · `⌘F` / `Ctrl+F` 搜索 · `Tab` + 回车直达工具栏 · `?` 完整速查。

---

## 试用七轮样例

**Windows x64（开箱即用）**：解压 [x64 便携阅读器](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip)，直接双击 **Preview.cmd**。内置 Node.js，无需装环境、登录或注册插件。

**从源码试用（macOS / Windows / Linux）**：准备 [Node.js](https://nodejs.org/) `>= 22.4`（推荐 24 LTS），下载[源码包](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-source-v0.12.0.zip)解压并在含 `scripts` 的目录运行：

```sh
node scripts/preview.mjs
```

在浏览器打开终端打印的本机地址。推荐路线：先点 **1840 毫秒降到 190 毫秒** 核对原句 → 给第 4 轮按 `B` 标已读 → 点 **查看变化** 和 **2 轮待跟进**。[样例数据](scripts/preview.mjs)仅写入临时目录，不读取个人聊天、不调用 AI 或联网，最长运行 30 分钟（按 `Ctrl+C` 关闭）。

---

## 安装与更新

> 环境要求：macOS 安装包与 Windows 轻量套件需 Node.js `>= 22.4`（推荐 24 LTS），零第三方 npm 依赖、无需管理员权限；Windows x64 便携版自带运行时。

### macOS 原生侧栏

1. 下载 [Mac 安装包](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-mac-v0.12.0.zip)，对照 [v0.12.0 发布页](https://github.com/dc0622/ThreadWarp/releases/tag/v0.12.0) 里的 `SHA256SUMS` 核对校验值，解压到长期保留目录并双击 **安装 ThreadWarp.command**（保留原目录即可一键恢复）。
2. 在 Antigravity 的 **Plugins → Installed** 找到 ThreadWarp，核对权限后从 **⋮ → Enable** 启用；打开任意已有对话，点顶部图标进入侧栏。
3. 已安装用户可直接点侧栏顶部 **更新** 一键校验升级；旧版若反复提示更新未完成，下载新版 Mac 包覆盖安装一次即可。安装完成后保存草稿、等回复结束，按 `⌘Q` 完全退出并重开。

<details>
<summary><strong>或者：一句话交给本机 Agent 自动安装 Mac 版</strong></summary>

> 请在本机安装 https://github.com/dc0622/ThreadWarp 。先读 README.md 和 docs/INSTALL_AGENT.md，下载最新正式版 Mac 安装包，核对 SHA-256，用包内脚本安装并保留可恢复备份，报告版本、启用状态和恢复目录。不要强退客户端、读取会话、修改账号或其他插件。

</details>

### Windows 预览版（便携阅读器 & 轻量套件）

按[Windows 指南](docs/cookbook/windows-preview.md)核对 SHA-256 后完整解压到新目录：

- **只想读对话和导出简报**：下载 [x64 便携版](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip)（约 33 MiB）。双击 `Preview.cmd` 看样例，或双击 `Read.cmd` 选一份本机 `transcript_full.jsonl`；等待回复时勾选 **变动提醒**（每 10 秒检查文件状态），看到「有变动」后点 **刷新文件** 才会重读正文。
- **已有 Node.js 或想注册插件**：下载 [轻量套件](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-v0.12.0.zip)（不足 1 MiB）。同样具备完整阅读与导出能力，配合官方 Windows `agy` 还支持 `Status.cmd` 检查、`Install.cmd` 注册与 `Restore.cmd` 恢复。
- **选文件框打不开？** 在解压目录运行 `.\Read.cmd --prompt`，看到提示后再粘贴完整日志路径并回车（也支持 `Preview.cmd --no-open` / `Read.cmd --no-open "路径"` 自行选用浏览器）。

<details>
<summary><strong>展开查看：Windows 进度保存与合并恢复实拍</strong></summary>

1. 用 `Read.cmd` 打开日志，第 4 轮按 `B` 标记已读、第 6 轮按 `P` 收藏；点 **阅读进度 → 保存进度**，确认浏览器保存了 `threadwarp-progress.json`。
2. 下次打开同一原日志，点 **阅读进度 → 恢复进度** 选中该文件，预览核对后点 **合并到本页**，按 `R` 接着读（旧轮有改写时会从变化处提示重读）。

<p align="center"><img src="docs/images/windows-save.png" width="313" alt="阅读进度显示第 4 轮和 1 个收藏，提供保存进度、恢复进度" /> <img src="docs/images/windows-restore.png" width="313" alt="合并预览提示恢复至第 4 轮并新增 1 个收藏，确认前可取消" /></p>

服务最长运行 30 分钟，最后 5 分钟提醒保存；到期后页面仍保留，可继续下载 Markdown 和离线网页。

</details>

<details>
<summary><strong>Mac 增强模式：输入框按钮、模型跟随、原句跳回与零重启热开关</strong></summary>

点侧栏顶部 **增强模式** 即可管理。底层调试端口就绪时开启或关闭均**无需重启**且跨重启记住偏好；首次冷启动未开端口时按提示优雅重启一次即可，也支持一键生成/删除 `~/Applications/Antigravity (ThreadWarp).app` 直启图标。增强连接不可用时标准侧栏所有离线功能仍可正常使用。

<p align="center"><img src="docs/images/entry-wide.png" width="144" alt="输入框旁的 ThreadWarp 按钮" />　<img src="docs/images/entry-compact.png" width="34" alt="窄窗下的 W 按钮" /></p>
<p align="center"><img src="docs/images/enhanced.png" width="440" alt="增强模式面板列出三项能力和可选的直启图标" /></p>

> 本机调试接口可能允许同机其他程序访问客户端页面，请仅在可信电脑开启、不要转发端口；关闭增强仅断开插件连接，如需关闭底层端口请在面板内另行重启或手动 `⌘Q` 重开。详见[安全与隐私](SECURITY.md)。

</details>

<details>
<summary><strong>GitHub 社区动态：在侧栏跟踪稳定版、Beta 与主线提交</strong></summary>

在 Mac 侧栏点 **更新 → 社区动态**，可切换到「发布（含 Beta）」或「主线提交」查看最近五条记录；和上次同步相比新增的条目会带蓝点与「新增」标记，点标题直接打开 GitHub 原文。断网时保留本页各来源的上次结果，限流时提示重试时间；只有经 SHA-256 核验的正式版可在确认后安装。

<p align="center"><img src="docs/images/update-prompt.png" width="454" alt="发布列表顶部显示新增 1 条。新版本旁有蓝点和「新增」，可点标题查看 GitHub 说明" /></p>

</details>

---

## 数据与隐私边界

- **本地数据**：已读位置、收藏与部分偏好仅保存在本机，绝不改写 Antigravity 安装文件或聊天记录。Mac 原生侧栏默认约每两分钟匿名检查 GitHub 正式版（可关闭），不附带对话文本或会话编号。
- **模型额度**：仅在你主动提交 AI 复盘或 AI 语义搜索时，经已登录的官方 `agy` 消耗账号额度；工具日志与附件文件不随问答发送。本地脱敏不能保证清除全部敏感信息，涉密会话请只用本地功能。

---

## 社区致谢

感谢 [LINUX DO](https://linux.do/) 社区，以及每一位贡献代码、建议与复现步骤的朋友。

---

## 文档与许可

[系统架构](docs/architecture.md) · [Mac 安装与恢复](安装说明.md) · [Windows 指南](docs/cookbook/windows-preview.md) · [安全与隐私](SECURITY.md) · [更新记录](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [维护手册](MAINTAINING.md) · [MIT 许可](LICENSE.md)

ThreadWarp 是独立社区项目，与 Antigravity 官方无隶属关系。内部插件标识保持为 `conversation-recap-sidecar`，便于跨版本原位升级。
