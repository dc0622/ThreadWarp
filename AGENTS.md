# ThreadWarp 协作约定

ThreadWarp 在 Antigravity 桌面端只读复盘对话，支持从摘要回查原句。先读本页，再按改动范围查阅对应说明。

| 目录 | 职责 | 说明 |
| --- | --- | --- |
| `plugin/sidecars/recap_pane/` | 侧栏服务、解析与脱敏、模型调用、界面 | [侧栏](docs/subsystems/recap-pane.md) |
| `plugin/bridge/` | macOS 增强入口、模型跟随、主聊天定位 | [桌面桥接](docs/subsystems/desktop-bridge.md) |
| `scripts/` | 测试、准备版本、构建与校验 | [脚本约定](scripts/AGENTS.md) |
| `docs/` | 架构、功能边界、操作步骤、故障复盘 | [文档约定](docs/AGENTS.md) |
| `.agents/notes/` | 设计取舍与备选方案 | [决策笔记](.agents/notes/AGENTS.md) |
| `*.command`、`安装说明.md` | macOS 安装、检查、增强启动与恢复 | [更新与打包](docs/subsystems/updates-and-packaging.md) |

## 开发边界

- 使用临时 `HOME`、`TMPDIR` 和 `RECAP_DISABLE_OS_CLIPBOARD=1` 测试。禁止读取真实会话、调用真实模型、写系统剪贴板或覆盖用户安装目录。
- `plugin/` 只放运行时文件。开发规范、测试和笔记放在目录外。增删文件要人工复核并同步 [scripts/plugin-files.json](scripts/plugin-files.json)。
- 保留插件标识 `conversation-recap-sidecar` 与 [scripts/manage.mjs](scripts/manage.mjs) 已登记的所有旧版指纹。不得弱化测试或提交个人路径、邮箱、会话标识和密钥。
- 本地摘要、精确搜索、书签、收藏、Markdown 导出和 `/api/compat` 不得联网或调用模型。AI 复盘与语义搜索只在用户明确触发后经官方 `agy` 发起。
- 引用、高亮、跳转和复制必须核对会话、轮次、块哈希与字符偏移。原文有变或定位不确定时停止操作。
- 增强模式失效时保留标准侧栏。客户端改版时按[适配手册](docs/cookbook/adapt-antigravity-upgrade.md)逐项复核。

## 记录与验证

当前行为写入 `docs/`，版本变化只在 [CHANGELOG.md](CHANGELOG.md) 维护。涉及用户可见行为、架构、跨文件约定、构建发布、测试策略或存储与通信格式的改动，在同一提交中附上 `.agents/notes/implemented/` 决策笔记。

先按下表在仓库根目录验证改动。桌面测试需要按[贡献指南](CONTRIBUTING.md)配置 `CHROME_BIN`。合并和发布前执行[完整验收](docs/cookbook/release-checklist.md)。

| 改动范围 | 检查命令 |
| --- | --- |
| 文档、协作规范、决策笔记 | `node scripts/check-governance.mjs && python3 -IB scripts/check-docs.py` |
| 解析、脱敏、摘要与用量 | `node scripts/check-source.mjs && node scripts/check-privacy.mjs`，按需追加 `check-paragraphs.mjs`、`check-headline.mjs`、`check-usage.mjs` 和 `check-editorial.mjs` |
| 更新逻辑、社区动态、下载校验 | `node scripts/check-updates.mjs`，界面改动再运行 `node scripts/check-update-ui.cjs` |
| 桥接、定位、模型跟随 | `node scripts/check-bridge.mjs && node scripts/check-selection.mjs && node scripts/check-host.mjs && node scripts/check-navigation.cjs` |
| 前端、搜索、快捷键 | `node scripts/check-interactions.cjs && node scripts/check-stop.cjs` |
| 发布、打包、安装 | `node scripts/check-version.mjs && python3 -IB scripts/check-distribution.py` |
