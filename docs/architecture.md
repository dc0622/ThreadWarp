# ThreadWarp 系统架构全景

本页描述 ThreadWarp 当前的实际架构、模块边界与核心数据流。子系统内部不变量见 `docs/subsystems/`，历史决策与被否决方案见 [.agents/notes/](../.agents/notes/AGENTS.md)。

## 总体拓扑

```mermaid
flowchart LR
  Logs["Antigravity 本地日志\nbrain/<id>/logs/transcript*.jsonl"] -->|只读 O_NOFOLLOW| Engine["侧栏分析与脱敏内核\nplugin/sidecars/recap_pane/lib/"]
  Engine --> Service["侧栏服务\nrecap_pane/main.mjs"]
  Service <-->|"sidecar_sdk / 本地 HTTP"| UI["侧栏 Web UI\nrecap_pane/web/"]
  Service -->|"显式触发才调用"| Agy["官方 agy CLI\n独立临时目录"]
  Service -->|"匿名 GET Latest"| GH["GitHub Releases\n仅正式版 + SHA-256"]
  Service <-->|"本机 Unix Socket"| Bridge["macOS 增强桥接\nplugin/bridge/host.mjs"]
  Bridge <-->|"127.0.0.1 CDP"| Desktop["主聊天页面注入\nplugin/bridge/desktop.mjs"]
```

## 模块职责与边界

| 模块 | 目录 | 职责边界 | 契约详情 |
| --- | --- | --- | --- |
| 侧栏服务与前端 | `plugin/sidecars/recap_pane/` | 日志解析、离线问答摘要、原文锚点校验、脱敏、可控 AI 复盘/语义搜索、前端视图与导出 | [subsystems/recap-pane.md](subsystems/recap-pane.md) |
| macOS 增强桥接 | `plugin/bridge/` | 探测本机调试端口、注入输入框入口按钮、同步当前模型、主聊天滚动展开与原句高亮 | [subsystems/desktop-bridge.md](subsystems/desktop-bridge.md) |
| 更新与分发链 | `plugin/sidecars/recap_pane/lib/{github-release,updates,install-update}.mjs` + `scripts/` | 匿名检查正式版、校验 ZIP 与 SHA-256、调用 `agy` 原位安装与保留恢复备份、确定性构建 | [subsystems/updates-and-packaging.md](subsystems/updates-and-packaging.md) |

## 四条核心通道

1. **离线只读通道（默认）**：`paths.mjs` 解析会话目录并拒绝符号链接与硬链接逃逸 → `transcript.mjs` 读取并按 ID 优先配对工具记录 → `analyzer.mjs` 生成问答对照、决定清单与模块演变 → 前端直接渲染摘要、精确搜索、星标收藏与 Markdown 导出。全程零联网、零模型调用。
2. **显式 AI 通道**：用户点击 AI 复盘、单轮复盘、增量复盘或回车语义搜索后，`evidence.mjs` 本地脱敏并分批打包，`agy.mjs` 在独立临时目录调用已登录的官方 `agy` 推理，返回结果按原文锚点二次核验后才展示，核验不通过自动回退本地摘录。
3. **macOS 增强桥接通道（可选）**：`host.mjs` 异步读取本机 `DevToolsActivePort` 并通过 CDP 连接目标窗口，与 `desktop.mjs` 协作提供输入框开关、主模型跟随与主对话定位。该通道与标准侧栏完全解耦，桥接不可用时标准侧栏所有离线与手动 AI 功能正常运转。
4. **应用内更新通道（macOS 原生侧栏）**：`updates.mjs` 定时匿名查询 `dc0622/ThreadWarp` 的最新正式版，跨多窗口共享提醒状态；仅在用户确认后由 `github-release.mjs` 下载并校验 Mac 包，再由 `install-update.mjs` 移交包内 `scripts/manage.mjs` 经官方 `agy` 安装并生成回退备份。

## 关键跨层不变量

- **插件身份锁定**：`plugin/plugin.json` 的 `name` 固定为 `conversation-recap-sidecar`，保证跨版本原位升级与备份校验一致。
- **只读与最小权限**：插件不修改 Antigravity 客户端安装文件，不主动关闭客户端，也不修改用户会话日志。
- **运行时纯净度**：`plugin/` 仅包含交付到用户机器的运行时文件，受 [scripts/plugin-files.json](../scripts/plugin-files.json) 精确锁定。
