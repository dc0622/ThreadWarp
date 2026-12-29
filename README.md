<div align="center">
  <img src="plugin/assets/logo.svg" width="72" height="72" alt="ThreadWarp Logo" />
  <h1>ThreadWarp</h1>
  <p><strong>Antigravity 长对话总结、关键词回溯与主聊天跳转插件</strong></p>
  <p>自动问答总结、关键词锚定核对、一键跳回主聊天高亮原句、决定与演变复盘、上下文与语义搜索、Markdown 导出、应用内更新</p>
  <p>
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.7.1"><img src="https://img.shields.io/github/v/release/dc0622/ThreadWarp?label=Release&color=2563eb" height="20" alt="Release" /></a>
    <a href="https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml"><img src="https://img.shields.io/github/actions/workflow/status/dc0622/ThreadWarp/verify.yml?label=CI" height="20" alt="CI" /></a>
    <a href="LICENSE.md"><img src="https://img.shields.io/github/license/dc0622/ThreadWarp?label=License&color=16a34a" height="20" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/Antigravity-2.43%2B-0f172a" height="20" alt="Antigravity 2.43+" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.4-339933" height="20" alt="Node.js >= 22.4" />
    <img src="https://img.shields.io/badge/Platform-macOS-475569" height="20" alt="Platform macOS" />
  </p>
  <p><strong>简体中文</strong> | <a href="README_EN.md">English</a></p>
  <p>
    <a href="#核心功能实战">总结与关键词</a> |
    <a href="#对话跳转与增强模式">对话跳转</a> |
    <a href="#深度复盘与续读">深度复盘</a> |
    <a href="#安装与更新">安装与更新</a> |
    <a href="#隐私边界与技术细节">技术细节</a>
  </p>
  <p>
    当前版本 0.7.1 ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.7.1/conversation-recap-mac-v0.7.1.zip"><strong>下载 Mac 安装包</strong></a> ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.7.1">发布页与 SHA-256</a> ·
    <a href="docs/INSTALL_AGENT.md">Agent 自动安装</a> ·
    <a href="安装说明.md">安装与恢复</a>
  </p>
</div>

<p align="center">
  <img src="docs/images/workflow.png" alt="增强模式全景：右侧点击关键词「1840 毫秒降到 190 毫秒」，左侧 Antigravity 主聊天自动定位至第 6 轮并高亮对应原句" width="100%" />
</p>

> 只读解析本机 Antigravity 会话日志，不改客户端文件，也不在后台偷偷跑模型。本地总结、关键词核对、决定清单、精确搜索、星标收藏和 Markdown 导出全部离线完成；AI 复盘与语义搜索只在你主动点按后经官方 `agy` 发起。独立运行，无需安装其他扩展。

在 Antigravity 里排查线上 504 超时、改缓存、修 JWT 并发、补支付幂等，聊到七八轮甚至几十轮后，往上翻半天找“最后到底拍板了什么、那句性能数据有没有线上验证过”实在太费劲。下面用一段完整的 **7 轮后端排障与重构实战对话**（覆盖慢 SQL 联合索引、否决 Redis 分布式锁改 SingleFlight、JWT 刷新竞态、流式导出、支付幂等与从库压测），直接演示 ThreadWarp 最常用到的四组核心功能。

---

## 核心功能实战

### 1. 长对话自动总结：先看实测结果，再逐轮核对问答

打开侧栏立刻生成离线总结，无需等模型响应。ThreadWarp 会把动辄几百字的排查与改动回复拆成一眼能扫完的结构：

- **首屏直接拎出有原文依据的结论**：比如第 6 轮加完联合索引后“订单列表查询的 P99 耗时从 1840 毫秒降到 190 毫秒”，同时单独保留“生产环境尚未验证”这种限制前提，不把未上线结果当成已验证事实。
- **逐轮左答右问对照**：宽栏左侧看 AI 实际答复、右侧对照你的原始提问，窄栏自动切为上下排布；还没答完的进度轮（如第 7 轮从库脚本运行中）自动标出「1 轮答复不完整」和「末轮还没答完」，点击即可筛选。
- **简 / 中 / 详三档自由切**：右侧常驻 12 键工具栏随时切换详略（自动记住偏好），键盘按 `1 / 2 / 3` 切详略、`j / k` 顺滑切轮。

<p align="center">
  <img src="docs/images/recap.png" alt="浅色宽栏自动总结：首屏突出第 6 轮 P99 从 1840 毫秒降到 190 毫秒及生产环境尚未验证，下方逐轮对照 JWT 刷新与 Redis 方案取舍" width="760" />
</p>

---

### 2. 关键词总结与原文核对：摘要里的每个蓝词都能直接查证

只看摘要最怕 AI 漏掉细节或概括跑偏。ThreadWarp 在总结里自动提炼关键技术词、耗时数字与改动动作（如 `联合索引`、`P99 耗时`、`1840 毫秒降到 190 毫秒`、`10 秒`、`Redis`），**每个带下划线的词都锚定到具体轮次、日志行号和文本哈希**：

- **点关键词弹出三联操作**：先看原句片段预览，再决定是「跳到主对话」「查看原文」，还是「复制原句」（复制前会重验原文哈希，避免误复制已修改的旧结论）。
- **原文抽屉对照完整上下文**：点「查看原文」后，在 200 多字的完整排查原文中直接黄色高亮目标句，下方紧跟「你当时说」还原原始提问；按 `[` / `]` 即可在抽屉里连续翻看上一轮或下一轮原文。

<table>
  <tr>
    <th width="50%">点击摘要关键词：原句预览 + 三联操作</th>
    <th width="50%">打开原文抽屉：完整排查原文黄色高亮 + 同轮提问</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/keyword-menu.png" alt="点击关键词 1840 毫秒降到 190 毫秒，弹出原句预览及跳到主对话、查看原文、复制原句三项操作" width="100%" />
      <p>点击摘要里任意下划线关键词，无需离开当前阅读位置就能先核对原句，再一键跳转、展开原文或验后复制。</p>
    </td>
    <td>
      <img src="docs/images/source-highlight.png" alt="第 6/7 轮原文抽屉在完整慢查询分析段落中黄色高亮 P99 耗时降幅与未验证前提，下方展示对应提问" width="100%" />
      <p>一句话总结背后对应整段慢查询执行计划与连接池分析；目标句精确高亮，底部可直接点「跳到主对话」「复制引用」或「复制原句」。</p>
    </td>
  </tr>
</table>

---

## 对话跳转与增强模式

在侧栏看完总结，想回到 Antigravity 主聊天接着那条上下文继续追问？点一下侧栏顶部的 **「增强模式」** 开关就能随时开启或关闭（如顶部全景图所示），不必翻找文件夹运行脚本：

- **侧栏零重启即时开关**：点击侧栏顶部「增强模式」（开启后变为绿色「增强已开」，关闭后变为「增强已关」），**关闭无需重启**、立刻撤下输入框按钮并跨重启记住关闭状态（不会被其他带自动重启的插件顶回开启）；若本机调试端口已就绪，重新开启也零重启秒生效，仅首次未开端口时优雅重启一次。
- **可选一键生成直启图标**：在开关面板里还可一键创建 `~/Applications/Antigravity (ThreadWarp).app`，拖进程序坞或用聚焦搜索直接打开，以后每次冷启动直接就是增强模式；不用时同面板一键删除。
- **一键跳回主聊天并高亮**：点关键词菜单或原文抽屉里的「跳到主对话」，主聊天会自动滚动到目标轮次、尝试展开被折叠的长回复，并把原句移入视野做黄色高亮；无法确认精确位置时会明确提示，宁可停下也不乱跳。
- **输入框旁快捷开关与模型跟随**：在 Antigravity 输入框旁挂载常驻按钮，点击即展开或收起侧栏，并自动跟随主聊天当前模型（如 `Gemini Neon (High)`），换模型时侧栏同步更新。

<p>
  <img src="docs/images/entry-wide.png" alt="输入框较宽时的 ThreadWarp 完整入口按钮" width="117" height="28" />
  &nbsp;
  <img src="docs/images/entry-compact.png" alt="输入框较窄时的 W 紧凑图标入口" width="28" height="28" />
</p>

<sup>增强模式输入框入口：空间充足时显示 ThreadWarp 全名，窄窗自动缩成 W 图标。</sup>

| 功能 | 标准模式 | macOS 增强模式 |
| --- | :---: | :---: |
| 长对话本地总结、关键词核对、原文抽屉、验后复制 | ✓ | ✓ |
| 决定清单、模块演变、精确上下文搜索、星标收藏、Markdown 导出 | ✓ | ✓ |
| 手动选模型、全量 / 单轮 / 增量 AI 复盘、AI 语义搜索 | ✓ | ✓ |
| 侧栏查看 GitHub 社区动态、检查更新与一键校验安装 | 打开侧栏时提醒 | 收起侧栏也能在主聊天提醒 |
| 输入框旁一键开关、自动跟随主聊天当前模型 | — | ✓ |
| 一键跳回主聊天、自动展开折叠消息并高亮原句 | — | ✓ |

> **增强模式安全边界**：增强模式开启仅监听 `127.0.0.1` 的本机调试接口，同机其他有权限的程序也可能访问客户端页面，请只在信任本机程序的环境启用，不要转发端口。关闭侧栏「增强已开」会立即断开 ThreadWarp 桥接并保持关闭；如需同时关闭底层调试端口，可在同一面板点「重启关闭底层端口」（或保存工作后 `⌘Q` 完全退出并从普通图标重开；若装有 `agy-powertools` 等插件请一并检查其设置）。详见 [安全与隐私](SECURITY.md)。

---

## 深度复盘与续读

除了逐轮对照，ThreadWarp 把长对话沉淀成真正能拿来交接和继续推进的复盘视图：

- **决定清单与模块演变**：切到右侧「决定」或「演变」，把跨多轮的架构拍板自动按 `生效 / 待确认 / 暂缓 / 过期/否决` 归类（例如“确认补建联合索引”“确认接入 `out_trade_no` 唯一幂等表”“PDF 对账单暂缓”“否决 Redis SETNX”），每张卡片都附带原文跳转与演变记录。
- **精确上下文搜索 & AI 语义找原话**：按 `⌘F` 输入关键词（如搜「刷新」），离线即时筛出相关轮次，并直接显示前后文片段与 `(2处)` 命中计数；只记得大概意思、忘了原词时，切到「AI 语义」按回车让所选模型按相关度找回原话，看完上下文还能原位返回原排序。

<table>
  <tr>
    <th width="50%">决定清单：按生效 / 暂缓 / 否决沉淀多轮拍板</th>
    <th width="50%">精确搜索：直接标出前后文片段与命中次数</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/decisions.png" alt="决定清单视图按生效、暂缓、过期否决分类展示联合索引、幂等表和流式下载等工程拍板" width="100%" />
      <p>不用人工翻记录整理纪要，每个模块拍过什么板、改过几轮、哪条还没验证，切到「决定」和「演变」一目了然。</p>
    </td>
    <td>
      <img src="docs/images/search.png" alt="精确搜索关键词刷新，命中第 1、2、4 轮并高亮前后文片段与 2 处计数" width="100%" />
      <p>输入即做本机精确匹配，黄色高亮目标词并附带上下文与命中次数，点击片段直接定位原文抽屉。</p>
    </td>
  </tr>
</table>

- **接着上次读、增量 AI 复盘与一键导出 Markdown**：对话中途离开时，按 `b` 标记「已读至此」、按 `p` 星标收藏重点轮次。回来后可一键筛选 **「仅看 T1 后变化」** 或点 **「AI 复盘新增 N 轮」**，只把新增轮次交给模型总结，省额度也更快；点顶部「导出」可一键复制或下载完整复盘、决定清单或已读后增量简报（`.md`），并内置「环境与客户端兼容自检」。

<table>
  <tr>
    <th width="46%">深色窄侧栏：已读标记、收藏筛选与增量 AI 复盘</th>
    <th width="54%">关于与更新：版本检查、SHA-256 校验与社区动态</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/dark.png" alt="深色窄侧栏展示已读至此标记、收藏筛选、仅看后续变化与 AI 复盘新增 6 轮按钮" width="100%" />
      <p>自动跟随客户端深浅主题；标好「已读至此」与星标后，顶部直接浮出「仅看 T1 后变化」「AI 复盘新增 6 轮」与「收藏」筛选。</p>
    </td>
    <td>
      <img src="docs/images/update-prompt.png" alt="关于与更新面板展示当前运行版本、自动检查开关与 GitHub 社区动态" width="100%" />
      <p>点侧栏顶部「更新」可查看当前版本、自动检查开关，以及 GitHub 最新稳定版、预发布（含 Beta）或主线提交；仅经 SHA-256 核验的正式版可一键安装，并自动保留旧版恢复备份。</p>
    </td>
  </tr>
</table>

---

## 安装与更新

> 环境要求：macOS、Antigravity 桌面端、官方命令行工具 `agy` 和 [Node.js](https://nodejs.org/) `>= 22.4`（推荐 24 LTS）。无需 `npm install` 或管理员权限；本地总结、搜索、决定清单和导出无需登录模型账号。

### 方式一：发给 Agent 自动安装（推荐）

把下面这段话发给 Antigravity 或其他可执行本地命令的 Agent：

> 请帮我安装 ThreadWarp：https://github.com/dc0622/ThreadWarp 。先阅读 README.md 和 docs/INSTALL_AGENT.md，下载最新正式版的 Mac 安装包并核对 SHA-256，使用包内自带的官方安装脚本安装。不要修改其他插件、账号配置或聊天记录，也不要强制退出正在运行的 Antigravity。装完后运行状态检查把结果告诉我，如果需要重启再提醒我先保存草稿。

详细执行约束见 [Agent 安装指南](docs/INSTALL_AGENT.md)。

### 方式二：下载 Mac 安装包双击安装

1. 从 [v0.7.1 发布页](https://github.com/dc0622/ThreadWarp/releases/tag/v0.7.1) 下载 [`conversation-recap-mac-v0.7.1.zip`](https://github.com/dc0622/ThreadWarp/releases/download/v0.7.1/conversation-recap-mac-v0.7.1.zip)，解压到长期保留的文件夹（升级备份也会存放在这里）。
2. 双击 **安装 ThreadWarp.command**，等终端确认安装成功。
3. 在 Antigravity 打开任意已有对话，点顶部 **ThreadWarp** 图标（工具栏较窄时从 **概览 → 插件** 打开）。
4. **开关对话跳转与输入框按钮（增强模式）**：在侧栏顶部点 **「增强模式」** 即可即时开关——关闭与端口已就绪时的重开都无需重启，首次未开调试端口时确认优雅重启一次即可（同面板也支持一键生成直启应用图标；**启动增强模式.command** 保留作命令行兜底）。

> **旧版（0.4.0–0.6.0）提示「更新未完成」？** 按上方第 1–2 步手动覆盖安装一次即可，无需先卸载；装完保存草稿并 `⌘Q` 重启生效。已安装 `0.6.1+` 的用户可直接在侧栏点「更新」一键升级。

### 方式三：命令行仅安装插件本体

下载 [`conversation-recap-sidecar-v0.7.1.zip`](https://github.com/dc0622/ThreadWarp/releases/download/v0.7.1/conversation-recap-sidecar-v0.7.1.zip)，解压到空目录后在含 `plugin.json` 的目录执行 `agy plugin install .`（卸载执行 `agy plugin uninstall conversation-recap-sidecar`）。

---

## 隐私边界与技术细节

<details>
<summary><strong>展开查看：快捷键速查、联网与模型边界、跨版本兼容保障、发行包与校验文件</strong></summary>

### 快捷键速查

| 快捷键 | 作用 |
| --- | --- |
| `j` / `k` | 切换到下一轮 / 上一轮 |
| `o` | 打开当前轮次的原文抽屉 |
| `1` / `2` / `3` | 切换「简 / 中 / 详」摘要详略 |
| `b` / `p` | 标记「已读至此」 / 星标收藏当前轮 |
| `⌘F` / `Ctrl+F` | 打开搜索面板 |
| `[` / `]` | 在原文抽屉中翻看上一轮 / 下一轮 |
| `?` | 打开导出面板并展开快捷键速查 |
| `Esc` | 逐层收起菜单、工具栏、更新卡片或抽屉 |

### 哪些操作会联网或消耗额度

- **100% 本机离线（零联网、零额度）**：本地总结、关键词核对、原文抽屉、决定与演变视图、精确搜索、星标收藏、Markdown 导出与环境兼容自检。
- **仅在主动发起时调用官方 `agy`**：全量 AI 复盘、单轮「复盘这轮」、增量「AI 复盘新增 N 轮」以及回车提交的 AI 语义搜索（语义搜索会分批提交整段会话的可见问答与进度，包括被筛选隐藏的轮次）。发送前会做本地脱敏，但自动过滤有局限，敏感对话请只用本地功能。
- **版本检查与社区动态**：Mac 原生侧栏默认约每两分钟匿名查询 GitHub 正式版，不传对话、不消耗模型额度；在「关于与更新」选择其他动态源后，面板可见时会定时刷新，关闭「自动检查更新」后仍可手动查询。

### Antigravity 客户端更新时的兼容保障

- 离线核心只读官方会话转录日志（`O_NOFOLLOW` 防符号链接逃逸，兼容 `v2–v9` 会话标识与多策略工具配对），不改动客户端文件或私有数据库。
- 增强模式支持 Antigravity 正式版及 Beta / Canary / Next / Insiders 应用包、多语言控件与动态 React Fiber 探测，并支持 `ANTIGRAVITY_USER_DATA_DIR`、`ANTIGRAVITY_CLI_DATA_DIR`、`ANTIGRAVITY_CLI_BIN`、`ANTIGRAVITY_CDP_PORT_FILE` 环境变量覆盖。
- 若客户端大改版导致增强桥接暂不可用，标准侧栏功能不受影响，可在侧栏「导出 → 环境与客户端兼容自检」一键排查状态。

### 发行包与校验文件

| 文件 | 用途 |
| --- | --- |
| `conversation-recap-mac-v0.7.1.zip` | **Mac 用户首选**，含插件本体、双击安装、状态检查、增强启动与一键恢复工具。 |
| `conversation-recap-sidecar-v0.7.1.zip` | 仅含标准插件目录，适合命令行 `agy plugin install .`。 |
| `conversation-recap-source-v0.7.1.zip` | 含完整源码、文档与离线回归测试的可复现源码包。 |
| [SHA256SUMS](https://github.com/dc0622/ThreadWarp/releases/download/v0.7.1/SHA256SUMS) | 三份压缩包的 SHA-256 校验清单（`shasum -a 256 -c SHA256SUMS`）。 |

</details>

---

## 社区致谢

感谢 [LINUX DO](https://linux.do/)，以及所有贡献代码、反馈与建议的朋友。

---

## 文档与许可

[安装与恢复](安装说明.md) · [安全与隐私](SECURITY.md) · [变更记录](CHANGELOG.md) · [系统架构](docs/architecture.md) · [贡献指南](CONTRIBUTING.md) · [维护手册](MAINTAINING.md) · [反馈问题](https://github.com/dc0622/ThreadWarp/issues)

> 说明：上方展示截图均由 ThreadWarp `0.6.2` 真实界面在隔离环境中渲染公开虚构的 7 轮排障示例生成，不含任何真实用户会话或隐私数据；核心回归测试使用 [scripts/recap-cases.mjs](scripts/recap-cases.mjs)。

ThreadWarp 是独立社区项目，与 Antigravity 官方没有隶属关系。内部插件标识保持为 `conversation-recap-sidecar`，便于跨版本原位升级。

© 2026 dc0622 · [MIT License](LICENSE.md)
