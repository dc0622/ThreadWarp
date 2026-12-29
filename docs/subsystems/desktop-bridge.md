# macOS 桌面桥接

增强模式提供输入框旁的开关、主聊天模型跟随和原句跳转。标准侧栏读取日志、显示原文和手动选择模型不依赖这条连接。

## 开关与启动入口

[原生侧栏](../../plugin/sidecars/recap_pane/main.mjs)仅在经认证的本机 macOS 环境提供 `POST /api/enhanced`。[开关控制器](../../plugin/sidecars/recap_pane/lib/enhanced.mjs)将偏好写入 `~/Library/Application Support/ThreadWarp/enhanced-prefs.json`。服务启动时先读偏好，随后每秒复核，隐藏窗口也会同步。关闭立即释放本窗口的桥接并丢弃切换前的异步探测结果。调试端口可用时可直接重开，当前会话连接后才显示「增强已开」。

| 入口 | 对客户端的影响 |
| --- | --- |
| 侧栏「增强模式」 | 关闭桥接保留端口。开启时缺少端口、插件换版或主动关闭端口时，需用户确认重启。 |
| 个人直启应用 `~/Applications/Antigravity (ThreadWarp).app` | 冷启动时请求开放端口。只管理带 `.threadwarp-launcher` 标记的目录，拒绝覆盖或删除符号链接及非受管应用。 |
| [启动脚本](../../启动增强模式.command) | 冷启动前通过官方 CLI `agy` 核对插件。加 `--check` 只检查接口与候选窗口。 |

直启应用和脚本都保留开关偏好。其他同机程序也可能访问调试接口，见[安全说明](../../SECURITY.md)。

## 重启与结果确认

确认后，`lockf` 保护独立后台任务。Electron Helper 使用 `ELECTRON_RUN_AS_NODE=1` 和 `ELECTRON_NO_ASAR=1`，调用外部工具前清除这两项。任务通过 AppleScript 请求目标应用正常退出。取消、拒绝授权、超时或无法核对进程时终止任务，不向客户端补发信号。主进程与 Helper 均退出且复核通过，才保存目标偏好并调用 `open`。打开失败时尝试恢复原偏好。

同目录的 `enhanced-state.json` 记录请求编号、模式、时间与结果码。[面板](../../plugin/sidecars/recap_pane/web/enhanced.js)按编号和模式核对本次重启，隐藏时保留失败提示。成功回执仅说明系统已接受打开请求。成功结果在 5 分钟内有效，失败结果在 24 小时内有效。

## 连接哪个窗口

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

[连接与换版测试](../../scripts/check-host.mjs) · [增强开关测试](../../scripts/check-enhanced.mjs) · [增强界面测试](../../scripts/check-enhanced-ui.cjs) · [导航测试](../../scripts/check-navigation.cjs) · [客户端升级排查](../cookbook/adapt-antigravity-upgrade.md)
