# macOS 桌面桥接

增强模式提供输入框旁的开关、主聊天模型跟随和原句跳转。标准侧栏读取日志、显示原文和手动选择模型不依赖这条连接。

## 连接哪个窗口

[enhanced.mjs](../../plugin/sidecars/recap_pane/lib/enhanced.mjs) 为 Mac 原生侧栏提供 `/api/enhanced` 控制接口，支持零重启热开关（偏好持久化于 `~/Library/Application Support/ThreadWarp/enhanced-prefs.json` 并跨窗口同步至 `connectDesktop.setEnabled()`）、按需优雅重启，以及管理个人直启应用 `~/Applications/Antigravity (ThreadWarp).app`。仅当未开放调试端口时开启、插件换版，或用户主动点击关闭底层端口并确认后，才经 `lockf` 启动独立后台进程（在 Electron Helper 下注入 `ELECTRON_RUN_AS_NODE=1` 与 `ELECTRON_NO_ASAR=1`，并在重启子进程前清洗环境），以 AppleScript 请求正常退出（超时或遇未保存弹窗绝不补发信号，仅在权限明确拒绝时对主进程发 `SIGTERM`），待主进程与 Helper 排空后再拉起客户端并在 `enhanced-state.json` 记录白名单结果码。直启图标仅操作带 `.threadwarp-launcher` 标记的受管目录，拒绝覆写或删除符号链接及非受管应用。[启动脚本](../../启动增强模式.command)保留作命令行与排查兜底，`--check` 只检查连接。其他同机程序也可能访问调试接口，使用条件见[安全说明](../../SECURITY.md)。

[host.mjs](../../plugin/bridge/host.mjs) 从 `DevToolsActivePort` 读取端口。可用 `ANTIGRAVITY_USER_DATA_DIR` 指定用户数据目录，或用 `ANTIGRAVITY_CDP_PORT_FILE` 直接指定端口文件。连接前检查目录和文件权限，按完整目录和应用路径匹配进程，异步执行 `lsof`、`ps` 核对监听地址、进程和应用路径。进程识别也接受 Next、Insiders 的路径，这两种渠道不在启动脚本的查找范围内。

桥接通过本机 Chrome DevTools Protocol（CDP）连接候选页面。窗口必须属于本机，且目标会话只能由一个可确认的侧栏接收。多个窗口同时打开同一会话时，拒绝有歧义的模型读取和跳转。

## 请求与回执

[导航请求](../../plugin/bridge/navigation.mjs)使用一次性的 Unix 套接字传递目标、会话和请求标识。[接收端](../../plugin/bridge/receiver.mjs)按目录共享监听器，并定期扫描遗漏的请求。窗口脱离时取消等待，回执必须对应原请求。

[主聊天适配](../../plugin/bridge/desktop.mjs)结合控件属性、多语言标签与[页面组件状态](../../plugin/bridge/turns.mjs)识别入口、模型和消息。输入框变化通过 `requestAnimationFrame` 调度，消息正文的流式变更由观察器提前过滤。模型读取独立于跳转，连续跳转以最新请求为准。

| 回执 | 可向用户确认的定位程度 |
| --- | --- |
| `quote`、`fragment` | 原句或片段已高亮，并通过可见区域检查 |
| `message`、`turn` | 只能确认对应消息或轮次，保留侧栏原文入口 |
| `ambiguous`、`changed`、`missing` | 窗口不唯一、会话已切换或目标未显示，停止定位 |

折叠消息只能操作归属明确的展开控件或正文容器。遇到正文链接、交互控件、子代理消息或遮挡时，先核对可操作范围与高亮位置。无法确认精确高亮时只能报告实际达到的定位程度。

## 如何判断连接状态

`desktop.status(id)` 通常返回 `available` 和 `connected`。确认磁盘换版并释放入口后，旧进程还返回 `retiredVersion`。诊断原因通过 `desktop.reason(id)` 单独提供给 `/api/compat`。端口可用只表示已找到调试接口，当前会话是否接入要看 `connected`。

[连接与换版测试](../../scripts/check-host.mjs) · [增强开关测试](../../scripts/check-enhanced.mjs) · [导航测试](../../scripts/check-navigation.cjs) · [客户端升级排查](../cookbook/adapt-antigravity-upgrade.md)
