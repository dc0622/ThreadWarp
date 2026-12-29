# ThreadWarp 架构

[侧栏服务](../plugin/sidecars/recap_pane/main.mjs)根据宿主绑定的会话读取本机日志。打开侧栏就能核对问答和原文。模型推理、桌面增强和 GitHub 更新各有独立的触发条件。

```mermaid
flowchart TB
  Logs["会话日志"] -->|只读| Service["侧栏服务"]
  View["复盘侧栏"] <-->|sidecar_sdk| Service
  Service -->|主动提交| AI["agy 模型推理"]
  File["手选 JSONL"] -->|打开或手动刷新| Snapshot["只读快照"]
  Snapshot --> Service
  Preview["独立预览"] <-->|本机 HTTP| Service
  Service <-->|Mac Unix 套接字| Bridge["增强桥接"]
  Bridge <-->|本机 CDP| Chat["主聊天窗口"]
  Service -->|本机 Mac| Updates["更新服务"]
  Updates -->|匿名查询| Repo["GitHub"]
  Updates -->|确认后| Install["agy 插件安装"]
```

## 数据去向

| 操作 | 处理范围 | 不可用时 |
| --- | --- | --- |
| 本地复盘、精确搜索、续读与导出 | 侧栏读取当前会话，按发言方和命中位置定位原文，在本机生成摘要和 Markdown | 缺少会话标识时停止读取。只有精简日志时提示内容可能不全 |
| AI 复盘或语义搜索 | 官方 `agy` 将过滤后的文字交给所选模型。语义搜索覆盖当前会话的可见问答和进度，包括已读筛选隐藏的轮次 | 模型不可用或证据不足时保留本地摘要与原文入口 |
| 增强模式 | 经本机调试接口连接主聊天，显示输入框入口、读取当前模型、定位原句；Mac 侧栏提供一键开关与可选直启图标 | 窗口归属不明时停止操作。标准侧栏可独立使用 |
| 检查更新与浏览社区动态 | Mac 原生侧栏默认约每两分钟匿名查询正式版。选择其他动态后才请求发布记录或主线提交 | 检查失败不打断阅读。安装只接受经过校验的正式版 |

本地功能本身无需联网。自动检查更新是独立的后台请求，可在「更新」中关闭。模型用量、调试端口和更新来源的信任范围见[安全与隐私](../SECURITY.md)。

## 运行环境

- **Mac 原生侧栏**　宿主提供 `sidecar_sdk`。具备界面令牌且不在 SSH 会话中时，注册增强模式和更新接口。本地阅读不依赖增强模式。
- **[Windows 预览](cookbook/windows-preview.md)**　与 Mac 共用标准插件文件。[轻量套件](../scripts/package-windows.py)使用系统 Node.js。[x64 便携版](../scripts/package-portable.py)随附运行时，仅提供浏览器阅读。两者可试读样例，或通过[阅读器](../scripts/windows/reader.mjs)手选一份日志。服务和界面使用离线阅读模式，不启用模型推理、桌面增强或内置更新。[打包检查](../scripts/check-windows.mjs)在 Windows 作业中启动解压后的本地服务与独立浏览器。[安装器](../scripts/windows/manage-windows.mjs)通过官方 Windows CLI 注册和恢复。桌面应用内的授权与显示须另行验证。
- **[公开样例](../scripts/preview.mjs)**　在临时目录写入七轮示例，只监听本机回环地址。页面与服务绑定到示例会话，关闭时清理临时目录。

## 从哪里开始修改

- **[侧栏与解析](subsystems/recap-pane.md)**　从 `brain/<会话 ID>/.system_generated/logs/` 到逐轮摘要、引文校验、搜索和导出。
- **读取与续读**　[会话管理](../plugin/sidecars/recap_pane/web/session.js)处理绑定、读取和刷新。[阅读标记](../plugin/sidecars/recap_pane/web/marks.js)核对进度和收藏。Windows 手选日志可由[进度工具](../plugin/sidecars/recap_pane/web/progress-panel.js)手动保存和恢复。[续读面板](../plugin/sidecars/recap_pane/web/resume.js)展示未读轮次和决定变化。
- **检索与导出**　[原文搜索](../plugin/sidecars/recap_pane/lib/search.mjs)定位核对过的命中。[追问草稿](../plugin/sidecars/recap_pane/web/follow-up.js)保留选中的原问与依据。[Markdown 导出](../plugin/sidecars/recap_pane/web/export.js)用同一份文本生成预览、复制和下载。
- **[桌面桥接](subsystems/desktop-bridge.md)**　从本机窗口识别到模型跟随、跳转和定位回执。客户端升级时按[适配手册](cookbook/adapt-antigravity-upgrade.md)排查。
- **[更新与打包](subsystems/updates-and-packaging.md)**　从 GitHub 元数据到安装与回退。正式发布按[验收清单](cookbook/release-checklist.md)核对。

内部标识 `conversation-recap-sidecar` 用于识别既有安装。运行时文件以[插件清单](../scripts/plugin-files.json)为准。开发文档和测试随源码分发。
