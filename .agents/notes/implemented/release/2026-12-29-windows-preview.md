# Agent Note: Windows 复用标准包并单独验收离线能力

Status: implemented

## Problem

桌面桥接和安装器依赖 macOS。只在 Mac 执行解析测试，无法判断标准 ZIP 在 Windows 文件路径、换行、浏览器和下载流程中能否使用。用户也需要无需交出个人对话就能查看的真实运行样例。

## Decision

- [标准侧栏](../../../../plugin/sidecars/recap_pane/main.mjs)在 Windows 采用离线阅读模式。关闭模型操作和 Mac 专属入口，保留本地会话解析、精确搜索、收藏、续读和导出。沿用同一插件标识和同一套文件，不单设 Windows 安装程序。
- [预览工具](../../../../scripts/preview.mjs)把七轮公开样例写入临时目录。只绑定一个随机会话和回环端口，30 分钟后结束。检查模式定位第 6 轮具体短语，同时核对生产验证限定和零模型调用。首页截图限用公开样例，更新页取公开 GitHub 列表。
- [验证工作流](https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml)在 Ubuntu 上从同一提交构建标准包，将 Node 24 的 ZIP 与清单传到 Windows 作业。[Windows 检查](../../../../scripts/check-windows.mjs)要求实际平台匹配，逐个核对文件，在中文路径和 CRLF 日志上运行公开用例，启动归档里的服务和独立浏览器。外部浏览器仅在准备阶段获取，固定版本并核对归档和程序摘要。
- [预览说明](../../../../docs/cookbook/windows-preview.md)将独立浏览器、CLI 注册和宿主加载分开记录。Mac 手工安装和更新仍按原流程验收。

## Alternatives considered

| 备选方案 | 最强理由 | 为何被否 |
| --- | --- | --- |
| 将 Mac 安装脚本直接转写为 PowerShell | 安装体验相似 | 路径、启用和恢复机制必须先在真实宿主证实，公开预览只复用官方 CLI 的目录安装 |
| 仅在非 Windows 环境中更改平台变量 | 节省一次远端构建 | 无法覆盖系统归档工具、路径以及浏览器在 Windows 的实际行为 |

## Consequences

- 收益在于开发者可以从一个标准 ZIP 核对两端运行时内容，使用同一公开样例复现阅读和导出问题。
- 代价在于单独下载测试浏览器会增加 CI 时间。预览不证明 Antigravity for Windows 能加载面板，需在相应宿主上检查授权、入口和保存对话框。
