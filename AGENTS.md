# ThreadWarp Agent Operating Rules

ThreadWarp 是 Antigravity 桌面端的长对话只读复盘与原文跳转插件（内部标识 `conversation-recap-sidecar`）。开工前先读本页；进入子目录再读对应子目录的 `AGENTS.md` 或子系统契约文档，不把局部细则往本页堆。

## 仓库版图

| 路径 | 职责 | 详规入口 |
| --- | --- | --- |
| `plugin/sidecars/recap_pane/` | 侧栏 HTTP/SDK 服务、离线分析引擎、脱敏、AI 流水线与前端 UI | [docs/subsystems/recap-pane.md](docs/subsystems/recap-pane.md) |
| `plugin/bridge/` | macOS 增强模式 CDP/Unix 桥接、多语言控件与原文高亮跳转 | [docs/subsystems/desktop-bridge.md](docs/subsystems/desktop-bridge.md) |
| `scripts/` | 离线/桌面测试、版本升级链、零 PII 门禁与三端确定性打包 | [scripts/AGENTS.md](scripts/AGENTS.md) |
| `docs/` | **当下系统运转事实**（架构全景、子系统契约、实操手册、事故复盘） | [docs/AGENTS.md](docs/AGENTS.md) |
| `.agents/notes/` | **仓库级决策与取舍记忆**（为什么这么写、否决过什么方案） | [.agents/notes/AGENTS.md](.agents/notes/AGENTS.md) |
| `*.command` / `安装说明.md` | macOS 双击安装、检查、增强启动与一键恢复入口 | [docs/subsystems/updates-and-packaging.md](docs/subsystems/updates-and-packaging.md) |

## 操作禁区

- **禁止触碰真实用户环境**：测试与调试严禁读取用户真实 `~/.gemini/antigravity/brain/`、调用真实 `agy` 模型额度、写入系统剪贴板或覆盖 `~/.gemini/config/plugins/`；一律使用隔离临时 `HOME` 与 `RECAP_DISABLE_OS_CLIPBOARD=1`。
- **禁止污染运行时插件包**：`plugin/` 只放运行时文件，严禁在 `plugin/` 内放 `AGENTS.md`、测试脚本或开发笔记；任何 `plugin/` 文件增删必须同步人工复核 [scripts/plugin-files.json](scripts/plugin-files.json)。
- **禁止私改历史指纹或绕过校验**：严禁删改 [scripts/manage.mjs](scripts/manage.mjs) 中已登记的旧版指纹，严禁弱化测试断言或把本机路径、邮箱、UUID、密钥写入任何文件。

## 核心军规（Conventions）

- **离线优先，零静默外发**：本地摘要、精确搜索、书签收藏、Markdown 导出与 `/api/compat` 必须零联网、零模型调用；AI 复盘与语义搜索只允许在用户显式触发后经官方 `agy` 发起。
- **原文锚点可核验**：任何引用、高亮、跳转与复制都必须绑定同会话、同轮次、块哈希与字符偏移；原文变更或定位不确定时必须停下，不得静默猜跳。
- **跨版本优雅降级**：Antigravity 客户端更新导致增强模式 DOM 适配失效时，只能降级增强桥接，绝不得阻塞或破坏标准侧栏。见 [docs/cookbook/adapt-antigravity-upgrade.md](docs/cookbook/adapt-antigravity-upgrade.md)。
- **保持插件身份稳定**：内部插件名 `conversation-recap-sidecar` 永不修改，保障跨版本原位升级与备份回退。
- **一事实一归宿**：现状写进 `docs/`（严禁混入“以前/不再”等变迁废话），因果与否决方案写进 `.agents/notes/`，发布变更写进 [CHANGELOG.md](CHANGELOG.md)。
- **非平凡改动必留决策笔记**：只要改动涉及用户可见行为、架构边界、跨文件契约、构建/发版流程、测试策略或落盘/通信格式，必须同批提交 `.agents/notes/implemented/` 笔记。

## 按改动层级精准跑检

**不要在每次小改后盲目默认跑最慢的全套集成与构建**；先按改动面跑对应检查，合入或发版前再跑全套：

| 改动面 | 必跑命令 |
| --- | --- |
| 文档 / 规范 / 决策笔记 | `node scripts/check-governance.mjs && python3 -IB scripts/check-docs.py` |
| 脱敏 / 摘要 / 标题 / 用量 / 解析 | `node scripts/check-source.mjs && node scripts/check-privacy.mjs`（按需加 `check-paragraphs.mjs` / `check-headline.mjs` / `check-usage.mjs` / `check-editorial.mjs`） |
| 更新逻辑 / 下载校验 | `node scripts/check-updates.mjs`（改更新卡片再跑 `check-update-ui.cjs`） |
| 桥接 / 主聊天定位 / 模型跟随 | `node scripts/check-bridge.mjs && node scripts/check-selection.mjs && CHROME_BIN=... node scripts/check-host.mjs && CHROME_BIN=... node scripts/check-navigation.cjs` |
| 侧栏前端 UI / 搜索 / 快捷键 | `CHROME_BIN=... RECAP_DISABLE_OS_CLIPBOARD=1 node scripts/check-interactions.cjs && CHROME_BIN=... node scripts/check-stop.cjs` |
| 发版 / 打包 / 安装脚本 | `node scripts/check-version.mjs && python3 -IB scripts/check-distribution.py` |
| 合并或发版前终验 | 见 [docs/cookbook/release-checklist.md](docs/cookbook/release-checklist.md) |
