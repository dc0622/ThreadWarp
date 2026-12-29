# 子系统契约：macOS 增强模式桥接

对应源码：`plugin/bridge/`（`host.mjs`、`desktop.mjs`、`turns.mjs`、`receiver.mjs`、`navigation.mjs`）。本页定义增强模式的进程通信契约、DOM 适配原则与降级红线。

## 1. 宿主连接与多渠道发现（`host.mjs` / `receiver.mjs`）

- **异步端口探测**：本机调试端口通过异步方式读取（支持 `ANTIGRAVITY_CDP_PORT_FILE` 与 `ANTIGRAVITY_USER_DATA_DIR` 覆盖），禁止在事件循环中使用同步外部进程探测导致心跳断链。
- **多渠道应用包识别**：自动匹配标准 `Antigravity.app` 以及 `Beta`、`Canary`、`Next`、`Insiders` 应用包和内置 `Electron` 进程。
- **状态接口最小契约**：
  - `desktop.status(id)` 严格只返回 `{ available, connected }`，保持向后兼容与断言精确匹配。
  - 详细诊断原因码（如 `ok`、`no_devtools_port`、`pane_not_open`、`attaching`、`retired`、`unsupported_platform`）通过独立的 `desktop.reason(id)` 暴露给 `/api/compat`。
- **并发与生命周期清理**：控制类指令拥有独立队列配额，避免轮询阻塞；每个窗口绑定 `AbortController`，握手关闭时强制清理；`receiver.mjs` 按目录复用 `fs.watch` 并定时清理失效 Unix Socket。

## 2. 主聊天页面注入与适配（`desktop.mjs` / `turns.mjs`）

- **多语言与动态节点识别**：输入框按钮、模型选择器与推理档位解析同时支持简体中文、繁体中文、英文、日文与韩文；组件状态通过动态扫描 React Fiber 节点发现，不绑定易失效的静态类名或固定属性名。
- **帧调度与流式抗抖动**：UI 挂载调度采用 `requestAnimationFrame`（确保输入框恢复后下一帧即时撤除备用按钮，不得引入固定毫秒节流造成残留）；`MutationObserver` 主动忽略 AI 流式输出期间的消息内部文本变动，消除高频重排。
- **跳转抢占与精确定位**：
  - `op: 'model'` 与 `op: 'jump'` 互相独立，连续跳转支持抢占取消旧定位。
  - 折叠长消息只点击归属同一消息的原生展开控件，不误触正文链接、子代理子树或工具按钮；多行引文按真实可见矩形校验，被滚动条遮挡时等待重核，无法确认目标时停止并明确回报层级（`quote` / `fragment` / `message` / `turn`）。
  - 文本索引与聚焦按 Unicode 码点切片，不拆断代理对（Emoji）。
- **换版退位与更新卡片**：检测到磁盘插件版本变更时，`updateChannel` 返回 `unsupported` 且旧窗口主动释放输入框入口，避免阻塞新进程；更新卡片键盘触发需支持 `event.button <= 0`。

## 3. 优雅降级边界

当 Antigravity 客户端升级导致端口不可达、DOM 结构大幅变更或分屏归属存在歧义时：

- 桥接层停止猜测点击，记录明确状态码供 `/api/compat` 展示；
- 标准侧栏继续运行离线摘要、精确搜索、原文抽屉、验后复制、星标收藏、Markdown 导出及手动指定模型的 AI 复盘。

## 对应验收脚本

- 桥接与选择：`node scripts/check-bridge.mjs && node scripts/check-selection.mjs`
- 宿主与导航：`CHROME_BIN=<shell> node scripts/check-host.mjs && CHROME_BIN=<shell> node scripts/check-navigation.cjs`
