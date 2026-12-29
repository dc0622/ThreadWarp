# 侧栏如何复盘、续读和核对原文

[main.mjs](../../plugin/sidecars/recap_pane/main.mjs) 通过 `sidecar_sdk` 提供页面和接口，把本地脚本组合为 `/recap.js`。宿主绑定会话后，服务拒绝跨会话读取。独立预览的数据请求使用同源 JSON POST。[安装更新](updates-and-packaging.md)和[增强模式开关](desktop-bridge.md)只在本机 Mac 原生侧栏提供。[Windows 预览](../cookbook/windows-preview.md)使用离线阅读模式。

## 从日志到决定清单

1. [路径解析](../../plugin/sidecars/recap_pane/lib/paths.mjs)在宿主内依次检查 `ANTIGRAVITY_SIDECAR_APP_DATA_DIR`、`ANTIGRAVITY_EXECUTABLE_DATA_DIR`、`ANTIGRAVITY_APP_DATA_DIR`、宿主 `sidecar_data` 上级和默认目录中的 `brain/`。会话 ID 可用 UUID、十六进制标识或受限的 `v1` 至 `v9` 分层路径。
2. 在会话的 `.system_generated/logs/` 中优先读取 `transcript_full.jsonl`，备选 `transcript.jsonl`。拒绝符号链接，打开后复核文件身份，只接受链接数为 1、大小不超过 96 MiB 的普通文件。支持用户 ID 的系统还核对所有者。
3. [日志解析](../../plugin/sidecars/recap_pane/lib/transcript.mjs)在同批工具调用中优先核对唯一 ID，归属不明保留未知。答复分为已答、仅有进度、已中断和未答。轮询与读取按数据目录、会话及文件元数据复用解析结果。
4. [本地分析](../../plugin/sidecars/recap_pane/lib/analyzer.mjs)区分要求是否生效、是否执行、是否验证和用户是否认可。确认实施后，若只有 AI 自述改动成功，仍显示「未见执行证据」和「未验证」。状态追问保留在对话和演变中。日志不完整时，结论只覆盖可读部分。

[单文件阅读器](../../scripts/windows/reader.mjs)把手选文件绑定到临时会话，关闭轮询和模型接口。只有「刷新文件」会重读。过期页先取服务中的快照。核对文件身份、解析和分析均成功后才替换快照，否则保留上次内容。[会话管理](../../plugin/sidecars/recap_pane/web/session.js)在变化后重查检索和引用。已读与收藏只留在当前标签页。

## 从已读位置继续

[续读区](../../plugin/sidecars/recap_pane/web/resume.js)可续读、查看新增问答与决定、预览增量简报。`b` 标记或取消已读，`r` 续读，`p` 收藏，`o` 打开原文。已读位置仅手动推进。指纹和标记仍匹配时可撤销「标到最新」。

| 显示值 | 计算方式 |
| --- | --- |
| 未读轮数 | 已读轮之后的所有轮次，含进度和未答 |
| 可复盘轮数 | 有最终答复，且有可见提问或附件的新增轮次 |
| 预计批数 | 按未命中缓存的内容分批。一个长答复可以占多批，复用结果可减少调用 |

[阅读状态](../../plugin/sidecars/recap_pane/web/marks.js)在原生侧栏保存最多 64 个会话的已读位置和收藏。分叉或截断时只保留前缀指纹能核对的进度。未答轮的原问指纹仍匹配时，新增答复会重新列入未读。收藏按轮号和内容核验。

「只看新增」重算轮次分类、决定和模块，只列新增或更新，保留仍有效的筛选。「待跟进」沿用追问草稿的判定，按轮计数，可回查各条原句。关键词查找不改变分类计数。[轮次导航](../../plugin/sidecars/recap_pane/web/reading.js)识别 `T6` 与导出标题，有多处匹配时先选目标。远距离或开启「减少动态效果」时直接定位。

## 哪些内容会交给模型

[AI 复盘](../../plugin/sidecars/recap_pane/lib/intelligence.mjs)需手动触发。单轮只取该轮。「只看新增」时，[常规复盘和快速档](../../plugin/sidecars/recap_pane/web/features.js)只取未读且可复盘的轮次。确认快速档时改变范围会取消提交。「显示全部」恢复全量。

语义搜索针对整个会话，会提交搜索词、可见问答和进度。精确搜索、增量估算与导出都在本机完成。超过 1,000 轮或可见文本超过 2,000,000 个 UTF-16 码元时，侧栏只显示可复盘轮数，不预报具体批数。

[过滤器](../../plugin/sidecars/recap_pane/lib/evidence.mjs)移除元数据和可识别的敏感字段，无法保证清除全部机密。附件只标记存在，不发送文件内容。[agy.mjs](../../plugin/sidecars/recap_pane/lib/agy.mjs) 在临时目录启动 CLI，先核对初始化结果。侧栏查找 `ANTIGRAVITY_CLI_BIN`、常用安装目录和客户端内置的 `agy`。[Mac 安装工具](../../scripts/release.mjs)只检查 `~/.local/bin`、`/opt/homebrew/bin` 和 `/usr/local/bin`。

## 查原文与导出

- [精确搜索](../../plugin/sidecars/recap_pane/lib/search.mjs)可限定发言方、区分大小写。同一轮同一侧超过 50 处显示 `50+`，仍可逐处查看。[原文核对](../../plugin/sidecars/recap_pane/lib/anchor.mjs)校验块指纹、原句和字符位置，位置不确定时停止自动跳转。
- [Markdown 导出](../../plugin/sidecars/recap_pane/web/export.js)可选完整复盘、仅收藏或自选轮次。自选按原序去重。决定清单单列生效、待确认、暂缓、已过期和已替代或否决的事项。「隐藏会话编号」只移除标题和文件名中的短编号，分享前请核对正文。
- 增量简报需要已读标记和后续轮次。它收录已读位置后的问答，以及此后新增或更新的决定，包括已替代或否决的事项。过期的单轮要求只在决定清单中单列。交接简报汇总全会话的生效、待确认和暂缓事项，附收藏问答。
- [追问草稿](../../plugin/sidecars/recap_pane/web/follow-up.js)按待核对原句或未答问题勾选，简报仍按轮统计。内容或已读位置改变后须重新核对。选择只在当前面板和范围内有效，不会自动发送。
- 离线服务核对原句，浏览器复制。关闭面板、切换会话或改变导出内容会停止后续复制尝试，已提交的写入无法撤回。
- 「导出」下的环境自检核对本机版本与日志状态。Mac 还显示 CLI 和桥接状态。切换会话时丢弃迟到的旧结果。

[解析与缓存约定](../../.agents/notes/implemented/engine/2026-12-29-evidence-and-decisions.md) · [界面回归](../../scripts/check-interactions.cjs) · [测试环境](../../CONTRIBUTING.md)
