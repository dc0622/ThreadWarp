# 侧栏、日志与原文核对

[main.mjs](../../plugin/sidecars/recap_pane/main.mjs) 在 Antigravity 内通过 `sidecar_sdk` 提供页面和接口。服务把本地脚本组合为 `/recap.js`，其中 [updates.js](../../plugin/sidecars/recap_pane/web/updates.js) 单独管理更新卡片和社区动态，[enhanced.js](../../plugin/sidecars/recap_pane/web/enhanced.js) 在 Mac 原生侧栏管理增强模式开关与直启图标卡片。独立预览通过本机 HTTP 提供，数据请求要求同源 JSON POST，不提供安装更新和增强模式重启接口。

## 怎样读取当前会话

1. [paths.mjs](../../plugin/sidecars/recap_pane/lib/paths.mjs) 按顺序检查 `ANTIGRAVITY_SIDECAR_APP_DATA_DIR`、`ANTIGRAVITY_EXECUTABLE_DATA_DIR`、`ANTIGRAVITY_APP_DATA_DIR` 与默认数据目录中的 `brain/`。宿主固定会话后，其他会话的读取请求会被拒绝。
2. 会话 ID 可以是 UUID、十六进制标识，或符合格式约束的 `v1` 至 `v9` 分层路径。会话目录必须匹配规范化路径。只读取 `.system_generated/logs/` 下的 `transcript_full.jsonl` 或备用的 `transcript.jsonl`。打开文件时拒绝跟随符号链接，复核文件身份、所有者和链接数。只接受链接数为 1、大小不超过 96 MiB 的普通文件。
3. [transcript.mjs](../../plugin/sidecars/recap_pane/lib/transcript.mjs) 只在同一批调用内配对工具结果。带 ID 的结果留给唯一对应的调用。无 ID 时，数量一致、已知 ID 未错位且内容匹配才按位置配对。其余结果要求双方都只有一个候选，不能据此推断 `ask_question` 的用户回答。
4. 轮询与完整读取共用按数据目录、会话划分的解析缓存。轮询还要比对文件身份、时间、大小与客户端指纹。[analyzer.mjs](../../plugin/sidecars/recap_pane/lib/analyzer.mjs) 区分日志来源变化、轮次新增和截断，修订处之后的摘要需要重新核对。

## 哪些内容会交给模型

[模型任务](../../plugin/sidecars/recap_pane/lib/intelligence.mjs)只在用户发起 AI 操作时提交。全量复盘选取有最终答复的可见问答，单轮复盘只取指定轮次，增量复盘只取已读基准之后符合条件的轮次。语义搜索提交搜索词，并分批检索全会话的可见问答及进度。

[本地过滤](../../plugin/sidecars/recap_pane/lib/evidence.mjs)会移除元数据和可识别的敏感字段，无法保证清除全部机密。[agy.mjs](../../plugin/sidecars/recap_pane/lib/agy.mjs) 在临时目录启动 CLI，核对初始化结果后才发送文本。引用需要在相应轮次的原文块中验证。复制原句或跳转前还要核对消息版本与字符位置。

侧栏依次查找 `ANTIGRAVITY_CLI_BIN`、常用安装目录和正式版客户端内置的 `agy`。Mac [安装工具](../../scripts/release.mjs)只查找 `~/.local/bin`、`/opt/homebrew/bin` 和 `/usr/local/bin`。排查安装问题时需要单独确认这三个位置。

## 界面与状态

- **查原文**　精确搜索按发言侧展示前后文和命中次数。每项只高亮一个目标词，避免把相邻的同名词当成定位目标。
- **读到哪里**　收藏、已读和打开原文的快捷键跟随当前阅读轮次。已读与星标在本机最多保留 64 个会话。改动已读位置只重算本地范围，日志分叉时回退到能核实的已读位置。
- **导出**　[app.js](../../plugin/sidecars/recap_pane/web/app.js) 区分完整问答、决定清单和增量简报。增量只含基准后的问答和在此之后更新的决定。未设置基准时禁用增量复制与下载。
- **自检**　「导出 → 环境与客户端兼容自检」检查版本、CLI 文件、会话根目录和桥接状态，不读取模型目录或发送会话。目录存在不代表当前日志完整可用。
- **小窗口**　右侧工具栏保留 12 键，增强模式、更新与导出位于顶部状态行。切换会话后丢弃旧会话的迟到响应。

[解析回归](../../scripts/check-source.mjs) · [增强开关测试](../../scripts/check-enhanced.mjs) · [增强界面测试](../../scripts/check-enhanced-ui.cjs) · [隐私用例](../../scripts/check-privacy.mjs) · [界面回归](../../scripts/check-interactions.cjs) · [测试环境](../../CONTRIBUTING.md)
