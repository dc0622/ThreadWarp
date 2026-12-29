# Agent Note: 在侧栏内置 macOS 增强模式一键开关与可选直启应用图标

Status: implemented

## Problem

Electron 客户端仅在启动参数包含 `--remote-debugging-address=127.0.0.1 --remote-debugging-port=0` 时开放本机调试接口。过去用户必须每次手动退出 Antigravity 并到目录里寻找双击 `启动增强模式.command`，操作门槛高且无法直观切换回标准模式。

## Decision

1. 在原生 macOS 侧栏新增受鉴权端点 `POST /api/enhanced`（`plugin/sidecars/recap_pane/lib/enhanced.mjs`）与顶部一键开关卡片 `#enhanced-card`（`web/enhanced.js`，由独立编译期开关 `nativeEnhanced` 控制，不污染离线预览与现有更新 UI 契约）。
2. 用户翻转开关并经受信任点击（`e.isTrusted` + `confirm: true`）二次确认后，通过 `/usr/bin/lockf` 派生脱离父进程的后台重启器（Electron Helper 环境下自动注入 `ELECTRON_RUN_AS_NODE=1` 与 `ELECTRON_NO_ASAR=1`），先用 AppleScript 优雅请求退出（绝不 `SIGKILL`，超时 18 秒则放弃并写状态回报），等待退出后再按目标模式用 `/usr/bin/open` 重启当前受信任的 Antigravity 应用包。
3. 同步在卡片内提供一键创建/删除 `~/Applications/Antigravity (ThreadWarp).app` 直启图标（写入 `.threadwarp-launcher` 标记，绝不覆盖或误删外部应用）；保留 `启动增强模式.command` 作为命令行与只读 `--check` 后备工具。

## Alternatives considered

1. 维持只通过 Finder 双击 `启动增强模式.command` 开启与手动 `⌘Q` 关闭
   - 最强理由：零进程管理代码，零自动重启风险。
   - 为何被否：普通用户日常开关成本过高，难以发现如何开启或关闭增强模式。
2. 侧栏检测到未开启调试端口时静默自动重启 Antigravity
   - 最强理由：用户从普通图标启动后无需点任何确认即可进入增强模式。
   - 为何被否：会突然打断正在输入草稿或正在生成回复的会话，存在丢失未保存内容的风险。
3. 直接修改系统 `/Applications/Antigravity.app` 启动脚本或 Info.plist
   - 最强理由：改完后点原图标永远自带调试参数。
   - 为何被否：破坏 macOS 应用代码签名并在每次客户端更新时被覆盖，违背“绝不修改客户端安装文件”的红线。

## Consequences

- 收益：用户在侧栏内一键即可开启/关闭增强模式或生成直启图标，彻底告别寻找脚本；跨平台测试与安全隔离边界完整保留。
- 代价：切换开关仍需一次优雅重启以生效调试参数；`scripts/plugin-files.json` 新增 `lib/enhanced.mjs` 与 `web/enhanced.js` 两项运行时文件。
