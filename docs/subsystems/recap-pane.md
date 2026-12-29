# 侧栏如何复盘、续读和核对原文

[main.mjs](../../plugin/sidecars/recap_pane/main.mjs) 用 `sidecar_sdk` 提供页面和接口，合并脚本为 `/recap.js`。拒绝跨绑定会话读取。独立预览使用同源 JSON POST。[安装更新](updates-and-packaging.md)和[增强模式开关](desktop-bridge.md)只在本机 Mac 原生侧栏提供。[Windows 预览](../cookbook/windows-preview.md)使用离线阅读模式。

## 从日志到决定清单

1. [路径解析](../../plugin/sidecars/recap_pane/lib/paths.mjs)在宿主内依次检查 `ANTIGRAVITY_SIDECAR_APP_DATA_DIR`、`ANTIGRAVITY_EXECUTABLE_DATA_DIR`、`ANTIGRAVITY_APP_DATA_DIR`、宿主 `sidecar_data` 上级和默认目录中的 `brain/`。会话 ID 可用 UUID、十六进制标识或受限的 `v1` 至 `v9` 分层路径。
2. 在会话的 `.system_generated/logs/` 中优先读取 `transcript_full.jsonl`，备选 `transcript.jsonl`。只读无符号链接、链接数为 1、至多 96 MiB 的普通文件。打开后复核身份，支持用户 ID 时核对所有者。先验 UTF-8，末行字符未写完时侧栏提示并仅读取完整行。
3. [日志解析](../../plugin/sidecars/recap_pane/lib/transcript.mjs)按唯一 ID 匹配同批工具调用，归属不明标为未知。答复分为已答、仅有进度、已中断和未答。按数据目录、会话及文件元数据缓存。
4. [本地分析](../../plugin/sidecars/recap_pane/lib/analyzer.mjs)区分生效、执行、验证与用户认可。仅有 AI 自述成功仍显示「未见执行证据」和「未验证」。状态追问保留在对话和演变中。日志不完整时，结论只覆盖可读部分。

[单文件阅读器](../../scripts/windows/reader.mjs)仅绑定所选文件。[变动提醒](../../plugin/sidecars/recap_pane/web/reader-alerts.js)默认关闭，开启后可见页只查元数据。手动刷新先同步快照，核对原件、解析和分析成功才替换。[会话管理](../../plugin/sidecars/recap_pane/web/session.js)在变化后重查检索和引用。标记默认限本页。

[进度工具](../../plugin/sidecars/recap_pane/web/progress-panel.js)凭临时编号和随机盐向本机核对文件身份。[读写与合并](../../plugin/sidecars/recap_pane/web/progress.js)核对已读前缀和收藏。确认合并时保留较晚的已读位置。刷新取消预览。[服务到期](../../plugin/sidecars/recap_pane/web/reader-time.js)后保留已核对的预览和导出。

## 从已读位置继续

[续读区](../../plugin/sidecars/recap_pane/web/resume.js)列出新增问答、决定与简报。已读仅手动推进。指纹与标记匹配时可撤销「标到最新」。

| 显示值 | 计算方式 |
| --- | --- |
| 未读轮数 | 已读轮之后的所有轮次，含进度和未答 |
| 可复盘轮数 | 有最终答复，且有可见提问或附件的新增轮次 |
| 预计批数 | 按空缓存估算，长答复可能拆批 |

[阅读状态](../../plugin/sidecars/recap_pane/web/marks.js)在原生侧栏保存最多 64 个会话的已读位置和收藏。分叉或截断时只保留前缀指纹能核对的进度。原问指纹仍匹配的补答重新列入未读。收藏按轮号和内容核验。

「只看新增」重算分类、决定和模块。「待跟进」按追问草稿规则数轮，支持回查原句。关键词查找不改计数。[轮次导航](../../plugin/sidecars/recap_pane/web/reading.js)识别 `T6` 与导出标题，多处匹配须先选目标。

## 哪些内容会交给模型

[AI 复盘](../../plugin/sidecars/recap_pane/lib/intelligence.mjs)手动触发。单轮仅重做该轮。「只看新增」限制[常规复盘、快速档](../../plugin/sidecars/recap_pane/web/features.js)和[自选轮次](../../plugin/sidecars/recap_pane/web/ai-selection.js)。自选仅处理已答轮次，预约须回显相同轮号。自选或快速档等待中改变范围会取消提交。

[核对状态](../../plugin/sidecars/recap_pane/web/review-status.js)只计当前模型完整匹配原文的轮次。复查仅预填未核对完的所选轮次。全量复用且完成零批才标明未推理。

语义搜索提交搜索词、整段可见问答和进度。精确搜索、增量估算与导出在本机完成。超过 1,000 轮或可见文本超过 2,000,000 个 UTF-16 码元时，只列可复盘轮数，不预报批数。

[过滤器](../../plugin/sidecars/recap_pane/lib/evidence.mjs)移除元数据和可识别的敏感字段，无法保证清除全部机密。附件只标记存在，不发送文件内容。[agy.mjs](../../plugin/sidecars/recap_pane/lib/agy.mjs) 在临时目录启动 CLI，先核对初始化结果。侧栏查找 `ANTIGRAVITY_CLI_BIN`、常用安装目录和客户端内置的 `agy`。[Mac 安装工具](../../scripts/release.mjs)只检查 `~/.local/bin`、`/opt/homebrew/bin` 和 `/usr/local/bin`。

## 查原文与导出

- [精确搜索](../../plugin/sidecars/recap_pane/lib/search.mjs)可限定发言方、区分大小写。同一轮同一侧超过 50 处显示 `50+`，仍可逐处查看。[原文核对](../../plugin/sidecars/recap_pane/lib/anchor.mjs)校验块指纹、原句和字符位置，位置不确定时停止自动跳转。
- [Markdown 导出](../../plugin/sidecars/recap_pane/web/export.js)可选完整复盘、仅收藏或自选轮次。自选按原序去重。决定清单单列生效、待确认、暂缓、已过期和已替代或否决的事项。「隐藏会话编号」只移除标题和文件名中的短编号，分享前请核对正文。
- 增量简报要求有未读轮次及已读标记，收录新增问答与变化的决定，含已替代或否决的事项。过期的单轮要求只在决定清单中单列。交接简报汇总全会话的生效、待确认和暂缓事项，附收藏问答。
- [追问草稿](../../plugin/sidecars/recap_pane/web/follow-up.js)按原句勾选。自选限所选轮次，增量限已读后，交接覆盖全对话。自选记录当时情况，需对照后续答复。轮号、内容或已读位置改变后须重新核对。关闭面板清空选择，不会自动发送。
- 独立阅读器可将同范围的 Markdown 字段另存为[离线网页](../../plugin/sidecars/recap_pane/web/report.js)。仅链接文件内的问答。草稿仍用 Markdown。
- 离线服务核对原句，浏览器复制。关闭面板、切换会话或改变导出内容会停止后续复制尝试，已提交的写入无法撤回。
- 「导出」下自检版本与日志，Mac 另查 CLI 与桥接。换会话丢弃旧结果。

[解析与缓存约定](../../.agents/notes/implemented/engine/2026-12-29-evidence-and-decisions.md) · [界面回归](../../scripts/check-interactions.cjs) · [测试环境](../../CONTRIBUTING.md)
