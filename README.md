<div align="center">
  <img src="plugin/assets/logo.svg" width="72" height="72" alt="ThreadWarp Logo" />
  <h1>ThreadWarp</h1>
  <p><strong>Antigravity 长对话本地复盘与原文跳转插件</strong></p>
  <p>逐轮问答对照、决定与演变视图、一键跳回主聊天高亮原句、精确与语义搜索、Markdown 导出、应用内自动更新</p>
  <p>
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.5.0"><img src="https://img.shields.io/github/v/release/dc0622/ThreadWarp?label=Release&color=2563eb" height="20" alt="Release" /></a>
    <a href="https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml"><img src="https://img.shields.io/github/actions/workflow/status/dc0622/ThreadWarp/verify.yml?label=CI" height="20" alt="CI" /></a>
    <a href="LICENSE.md"><img src="https://img.shields.io/github/license/dc0622/ThreadWarp?label=License&color=16a34a" height="20" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/Antigravity-2.43%2B-0f172a" height="20" alt="Antigravity 2.43+" />
    <img src="https://img.shields.io/badge/Node.js-%3E%3D22.4-339933" height="20" alt="Node.js >= 22.4" />
    <img src="https://img.shields.io/badge/Platform-macOS-475569" height="20" alt="Platform macOS" />
  </p>
  <p><strong>简体中文</strong> | <a href="README_EN.md">English</a></p>
  <p>
    <a href="#界面预览">界面预览</a> |
    <a href="#主要功能">主要功能</a> |
    <a href="#标准模式与增强模式">标准模式与增强模式</a> |
    <a href="#安装与更新">安装与更新</a> |
    <a href="#跨版本兼容与细节">跨版本兼容与细节</a> |
    <a href="#更新日志">更新日志</a>
  </p>
  <p>
    当前版本 0.5.0 ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/download/v0.5.0/conversation-recap-mac-v0.5.0.zip"><strong>下载 Mac 安装包</strong></a> ·
    <a href="https://github.com/dc0622/ThreadWarp/releases/tag/v0.5.0">发布页与 SHA-256</a> ·
    <a href="安装说明.md">安装与恢复</a>
  </p>
</div>

<!-- 待补主视觉实景图：拍摄 Antigravity 真实工作区（左侧主聊天高亮原句 + 右侧 ThreadWarp 侧栏 + 输入框入口）保存至 docs/images/hero-workspace.png 后取消下方注释
<p align="center">
  <img src="docs/images/hero-workspace.png" alt="ThreadWarp 在 Antigravity 工作区中的界面" width="100%" />
</p>
-->

> 只读解析本机 Antigravity 会话日志，不改客户端文件，也不在后台偷偷跑模型。本地摘要、精确搜索、星标收藏与 Markdown 导出全部离线可用；AI 复盘和语义搜索只在你点按后经官方 `agy` 发起。插件独立运行，不需要装其他扩展。

在 Antigravity 里聊上三五十轮后，往上翻半天找“刚才改了哪处、那条约束到底答应没有”实在太费劲。ThreadWarp 把长对话摊成能直接回查的问答清单，点一下摘要里的词就能核对原句，或者直接跳回主聊天的那一条回复。

---

## 界面预览

<!-- 待补动图/视频槽位：录制「点击关键词 -> 主聊天自动展开折叠并高亮原句」保存为 docs/images/demo-jump.webp 后取消下方注释
<p align="center">
  <img src="docs/images/demo-jump.webp" alt="从复盘关键词一键跳回主对话高亮原句" width="100%" />
</p>
-->

<table>
  <tr>
    <th width="50%">问答对照与指标变化（浅色）</th>
    <th width="50%">窄侧栏紧凑视图（深色）</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/recap.png" alt="浅色界面：首页突出指标变化，下方左答右问逐项核对" width="100%" />
      <p>打开侧栏即出本地摘要，首页先提炼有原文依据的指标和改动，下方左边看实际答复、右边对照自己的提问，漏答、仅建议和未验证条件单独标出。</p>
    </td>
    <td>
      <img src="docs/images/dark.png" alt="深色窄侧栏：问答上下排列，右侧固定工具栏随时切换" width="100%" />
      <p>自动跟随客户端浅色与深色主题，侧栏收窄时切换为上下排布；右侧 12 键工具栏常驻，滑到对话末尾也能切视图、选轮次和改详略。</p>
    </td>
  </tr>
  <tr>
    <th>关键词菜单：跳转、查原文或复制</th>
    <th>原文抽屉：高亮原句与同轮上下文</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/keyword-menu.png" alt="点击摘要关键词弹出原句预览及跳转、查看原文、复制原句三项操作" width="100%" />
      <p>点摘要里带下划线的词先看原句片段，再决定跳到主对话、在侧栏展开原文，还是核对版本后直接复制原句。</p>
    </td>
    <td>
      <img src="docs/images/source-highlight.png" alt="原文抽屉黄色高亮目标原句，并同屏展示本轮提问" width="100%" />
      <p>在侧栏对照高亮原句与同轮另一方发言，可按 <code>[</code> / <code>]</code> 翻看相邻轮次，也能点「定位与引用详情」查看行号和块哈希。</p>
    </td>
  </tr>
  <tr>
    <th>精确查找与 AI 语义搜索</th>
    <th>客户端内更新提醒与一键安装</th>
  </tr>
  <tr>
    <td>
      <img src="docs/images/search.png" alt="AI 语义搜索按相关度排序，直接命中目标轮次的原话" width="100%" />
      <p>输入时先做本机精确匹配并展示上下文与命中次数；忘了原词时按回车发起 AI 语义搜索，即便打错字也能按意思找回原话，看完上下文还能原位返回原排序。</p>
    </td>
    <td>
      <img src="docs/images/update-prompt.png" alt="增强模式更新卡片，提供跳过此版、稍后和立即更新" width="100%" />
      <p>匿名查询 GitHub 正式版，不传对话也无需登录。点「立即更新」自动下载、校验 SHA-256 并经官方 <code>agy</code> 安装，同时留好上一版恢复备份。</p>
    </td>
  </tr>
</table>

---

## 主要功能

- **问答对照与多视图**：把多轮长聊按问题逐一拆开，提供「对话」「决定」「演变」三个视图和「简 / 中 / 详」三档详略（自动记住偏好）；「答复不完整」与「待核对」分开计数筛选，漏答和“仅停留在建议阶段”不会混进已做完的改动。
- **原句锚定与主聊天跳转**：每条摘要结论都绑定到具体轮次、块哈希和字符偏移。点关键词可在侧栏核对原文或验后复制；开启增强模式后，可直接让主聊天滚动到目标消息、尝试展开折叠区并高亮原句，定位不准时宁可停下也不乱跳。
- **精确搜索与 AI 语义找原话**：按 `⌘F` 搜索，输入过程中只在本机匹配并附带前后文预览与多处命中计数；需要按意思反查时再回车调用 AI 语义搜索，点「看这轮」后随时点「返回搜索结果」恢复原排序和滚动位置。
- **已读基准、增量 AI 复盘与星标收藏**：任意轮次都能标「已读至此」或点星标收藏，支持按 `改动`、`报错/中断`、`附件/引用`、`收藏` 快速筛选；后续新增对话后，可直接点 **AI 复盘新增 N 轮**，只把新轮次交给模型，省额度也更快。
- **一键导出 Markdown 与键盘操作**：点顶部「导出」把完整复盘、决定清单或已读后的增量简报直接复制为 Markdown，或保存为 `.md` 文件。常用操作都配了快捷键：`j` / `k` 切轮、`o` 看原文、`1` / `2` / `3` 切详略、`b` 标已读、`p` 收藏、`?` 打开快捷键面板。
- **应用内检查更新与安全回退**：Mac 端默认约每两分钟检查一次 GitHub 正式版，支持「稍后（24 小时）」「跳过此版」或关闭自动检查；多窗口共享同一提醒。每次实际升级都会保留恢复目录，随时能一键退回旧版。
- **客户端更新防断联与内置自检**：桥接层兼容中、英、日、韩等客户端界面文本、动态查找 React 组件状态，支持 `v2–v9` 新会话标识与 Antigravity Beta / Canary 渠道；客户端大改版导致增强入口失效时自动回退到标准侧栏，不影响本地复盘与搜索，也能在「导出 → 环境与客户端兼容自检」一键排查状态。

---

## 标准模式与增强模式

ThreadWarp 开箱即可作为标准侧栏使用；如果你希望在输入框旁一键展开、跟随主聊天当前模型或直接跳回主聊天高亮原句，可按需开启 macOS 增强模式。

<p>
  <img src="docs/images/entry-wide.png" alt="输入框较宽时的 ThreadWarp 完整按钮" width="117" height="28" />
  &nbsp;
  <img src="docs/images/entry-compact.png" alt="输入框较窄时的 W 紧凑图标" width="28" height="28" />
</p>

<sup>增强模式输入框入口：空间充足时显示 ThreadWarp 全名，窗口较窄时自动收缩为 W 图标。</sup>

| 功能 | 标准模式 | macOS 增强模式 |
| --- | :---: | :---: |
| 本地摘要、精确搜索、原文抽屉、验后复制 | ✓ | ✓ |
| 决定视图、模块演变、轮次导航、星标收藏、Markdown 导出 | ✓ | ✓ |
| 手动指定可用模型、全量 / 单轮 / 增量 AI 复盘、语义搜索 | ✓ | ✓ |
| 应用内检查正式版与一键安装更新 | 打开侧栏时提醒 | 收起侧栏后也能在主聊天提醒 |
| 输入框旁一键开关、自动跟随主聊天当前模型 | — | ✓ |
| 跳回主聊天、自动展开折叠消息并高亮目标原句 | — | ✓ |

> **增强模式安全边界**：增强模式依赖仅监听 `127.0.0.1` 的本机调试端口连接主聊天。同机其他有权限的进程也能访问该接口，请只在信任本机程序的环境中使用，不要转发端口。不需要时保存工作、`⌘Q` 完全退出 Antigravity，再从普通图标重新打开即可关闭调试接口。详见 [安全与隐私](SECURITY.md)。

---

## 安装与更新

> 环境要求：macOS、Antigravity 桌面端、官方命令行工具 `agy` 以及 [Node.js](https://nodejs.org/) `>= 22.4`（推荐 24 LTS）。无需 `npm install` 或管理员权限；本地功能无需登录 `agy` 账号。

### 方式一：发给 Agent 自动安装（推荐）

把下面这段话直接发给 Antigravity 或其他可执行本机命令的 Agent：

> 请帮我安装 ThreadWarp：https://github.com/dc0622/ThreadWarp 。先阅读 README.md 和 docs/INSTALL_AGENT.md，下载最新正式版的 Mac 安装包并核对 SHA-256，使用包内自带的官方安装脚本安装。不要修改其他插件、账号配置或聊天记录，也不要强制退出正在运行的 Antigravity。装完后运行状态检查把结果告诉我，如果需要重启再提醒我先保存草稿。

完整步骤与安全约束见 [Agent 安装指南](docs/INSTALL_AGENT.md)。

### 方式二：下载 Mac 安装包双击安装

1. 从 [Release 页面](https://github.com/dc0622/ThreadWarp/releases/tag/v0.5.0) 下载 [`conversation-recap-mac-v0.5.0.zip`](https://github.com/dc0622/ThreadWarp/releases/download/v0.5.0/conversation-recap-mac-v0.5.0.zip)，解压到一个长期保留的文件夹（不要放在临时下载目录里删掉，后续恢复旧版会用到它）。
2. 双击目录里的 **安装 ThreadWarp.command**，等待终端输出安装成功。
3. 在 Antigravity 打开任意已有会话，点击顶部工具栏的 **ThreadWarp** 图标（工具栏较窄时从 **概览 → 插件** 打开）。
4. 需要增强模式时，先保存未发出的草稿并等回复结束，按 `⌘Q` 完全退出 Antigravity，再双击 **启动增强模式.command**。

### 方式三：命令行手动安装（仅插件本体）

如果不需要双击安装器与恢复工具，可下载标准插件包 `conversation-recap-sidecar-v0.5.0.zip`，解压到独立目录后在含 `plugin.json` 的目录执行：

```sh
agy plugin install .
```

> 注：实测 `agy` 需对解压后的插件目录执行安装，直接传入 `.zip` 会报错。卸载请执行 `agy plugin uninstall conversation-recap-sidecar`。

### 更新与回退

- **客户端内更新**：收到新版提示后点「立即更新」，或点侧栏顶部标题 / 底部版本号手动检查。装完后保存草稿和工作，`⌘Q` 完全退出再重开 Antigravity 生效。
- **退回上一版**：通过应用内更新升级时，恢复包保存在 `~/Library/Application Support/ThreadWarp/Updates/` 对应版本目录；手动升级则保留在新版解压目录中。进入目录先双击 **检查安装状态.command** 核对匹配，再双击 **恢复安装前.command** 即可还原旧版与原有启停状态。详细排错见 [安装与恢复说明](安装说明.md)。

---

## 跨版本兼容与细节

<details>
<summary><strong>展开查看：Antigravity 更新兼容性设计、快捷键、实测耗时、数据边界与发行包清单</strong></summary>

### Antigravity 更新后如何保证可用

ThreadWarp 把“读日志、做摘要”和“挂主聊天 UI”彻底解耦，并做了四层抗升级设计：

1. **会话目录与协议前向兼容**：优先读取宿主注入的目录环境变量（`ANTIGRAVITY_APP_DATA_DIR` / `ANTIGRAVITY_DATA_DIR`），支持 `v2–v9` 新会话 ID 形态与工具调用结果的多策略配对；日志只读打开并校验符号链接，不依赖客户端内部数据库私有表结构。
2. **主窗口与多语言自适应**：增强模式不写死某一个类名或中文文案，而是同时识别简中、繁中、英文、日文、韩文控件标签，动态扫描 React Fiber 节点定位组件状态，并支持 Antigravity 正式版与 Beta / Canary / Insiders 应用包。
3. **官方 CLI 与 SDK 多路径回退**：自动从环境变量（`ANTIGRAVITY_CLI_BIN`）、常见安装路径与 `Antigravity.app` 内置目录查找 `agy`，兼容 TSV、空格对齐表与 JSON 等模型列表输出格式；`sidecar_sdk` 加载支持环境变量和宿主目录多路径回退。
4. **独立降级与内置自检**：就算 Antigravity 未来大幅改版导致增强模式输入框入口或高亮暂时失效，也不会拖垮主界面，标准侧栏的本地复盘、原文核对、搜索、收藏和 Markdown 导出依然照常工作；侧栏「导出 → 环境与客户端兼容自检」可一键核查 Node.js、CLI、会话目录和桥接状态，不输出任何隐私路径。

### 快捷键速查

| 快捷键 | 作用 |
| --- | --- |
| `j` / `k` | 切换到下一轮 / 上一轮 |
| `o` | 打开当前轮次的原文抽屉 |
| `1` / `2` / `3` | 切换「简 / 中 / 详」摘要详略 |
| `b` / `p` | 标记已读至此轮 / 星标收藏此轮 |
| `⌘F` / `Ctrl+F` | 打开搜索面板 |
| `[` / `]` | 在原文抽屉中切换上一轮 / 下一轮 |
| `?` | 打开导出面板并展开快捷键速查 |
| `Esc` | 逐层收起关键词菜单、侧栏面板、更新卡片或抽屉 |

### 实测耗时参考

下表为本插件在 Apple 芯片 Mac 上运行[公开五轮样例](scripts/recap-cases.mjs)（前四轮有最终答复，第五轮仅进度）的单次实测，不同账号、网络和推理档位会有波动：

| 操作 | 耗时 | 说明 |
| --- | ---: | --- |
| 快速复盘 · Gemini Neon (Low) | 约 15 秒 | 首段预览约 12 秒，四轮共七问，保留数字、漏答与未验证条件 |
| 重看同一份快速复盘 | 214 毫秒 | 进程内命中已核对缓存，零新增推理 |
| 含错别字的语义搜索 | 约 13 秒 | 含打开面板、输入与等待；首条命中第二轮查询耗时原话 |

### 模型与隐私数据边界

- **完全离线（零联网、零额度）**：本地摘要、三视图切换、精确搜索、原文抽屉、验后复制、星标收藏、Markdown 导出、兼容自检。
- **仅在主动操作时调用官方 `agy`**：全量 AI 复盘（只提交有最终答复的可见问答）、单轮「复盘这轮」、增量「AI 复盘新增 N 轮」、以及按回车发起的 AI 语义搜索（分批提交当前会话可见问答与进度）。提交前会做本地敏感信息脱敏，但自动过滤无法保证 100% 清除所有机密，敏感对话请只使用本地功能。
- **环境变量支持**：支持 `ANTIGRAVITY_USER_DATA_DIR`、`ANTIGRAVITY_CLI_DATA_DIR`、`ANTIGRAVITY_CLI_BIN`、`ANTIGRAVITY_CDP_PORT_FILE`（自定义独立数据目录或调试端口路径）。

### 发行包与校验文件

| 文件 | 适用对象 |
| --- | --- |
| `conversation-recap-mac-v0.5.0.zip` | **Mac 用户首选**，含插件本体、双击安装、状态检查、增强启动和恢复工具。 |
| `conversation-recap-sidecar-v0.5.0.zip` | 仅含标准插件目录，适合习惯 `agy plugin install .` 的命令行用户。 |
| `conversation-recap-source-v0.5.0.zip` | 含完整源码、文档与离线可复现测试的干净源码包（不含 Git 历史）。 |
| `SHA256SUMS` | 三份 ZIP 的 SHA-256 校验清单，下载同目录后运行 `shasum -a 256 -c SHA256SUMS` 核验。 |

</details>

---

## 更新日志

### v0.5.0

**新功能**
- **导出与自检**：新增顶部「导出」工具面板，支持一键复制或下载完整复盘 / 决定清单 / 增量简报 Markdown，并内置只读零隐私的「环境与客户端兼容自检」。
- **增量复盘与星标收藏**：标记已读后支持一键「AI 复盘新增 N 轮」；每轮支持星标收藏，新增 `改动`、`报错/中断`、`附件/引用`、`收藏` 筛选栏并持久化详略档位。
- **键盘导航与上下文搜索**：新增 `j/k`、`o`、`1/2/3`、`b`、`p`、`[`/`]`、`?` 全套快捷键；精确搜索结果现在直接显示命中上下文片段与命中次数。

**兼容性与安全修复**
- **Antigravity 升级适配**：桥接层改为异步端口探测并放宽心跳与控制通道配额，适配多语言控件、动态 React Fiber、多渠道（Beta / Canary / Insiders）应用包、`v2–v9` 会话 ID 以及多格式 `agy` CLI 输出；移除流式输出期的多余 DOM 布局抖动。
- **安全与更新加固**：修复安装器连续两次恢复锁死、锁文件竞态、时间回拨误判、手动升级后旧报错残留，以及 `pbcopy` 环境变量泄漏；扩展脱敏规则（数据库连接串、PGP、主流 API 令牌与密钥变量）并消除 `evidence.mjs` 正则回溯卡顿；修复搜索 `{}` 正则崩溃与前端监听器泄漏。

<details>
<summary>查看 v0.4.0 及更早版本记录</summary>

### v0.4.0

- 新增 Mac 客户端内检查 GitHub 正式版、一键校验安装与回退备份（支持「稍后」「跳过此版」及多窗口共享提醒）。
- 完整变更历史见 [CHANGELOG.md](CHANGELOG.md)。

</details>

---

## 文档与许可

- **使用与排错**：[安装与恢复说明](安装说明.md) · [Agent 安装指南](docs/INSTALL_AGENT.md) · [安全与隐私](SECURITY.md)
- **开发与维护**：[更新记录](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [维护手册](MAINTAINING.md)

ThreadWarp 是独立社区项目，与 Antigravity 官方没有隶属关系。内部插件标识保持为 `conversation-recap-sidecar`，以便从旧版原位升级。

© 2026 dc0622 · [MIT License](LICENSE.md)
