# Agent Note: 逐处查找、轮次导航与内容绑定的收藏

Status: implemented

## Problem

在公开样例中，同一答复两次出现「刷新」。只给第一处坐标无法检查第二处上下文。旧收藏只存轮号，同一位置的答复被改写后，新答复仍会带着原来的星标并进入导出。

## Decision

- 保留[右栏上限与单处标记](2026-12-29-rail-12-control-cap-and-single-mark-search.md)约定。[本地检索](../../../../plugin/sidecars/recap_pane/lib/search.mjs)按会话版本、轮号、发言方与命中序号取原文。首轮只下发每侧一个锚点，另给前后文、最多 50 处的计数与是否还有下一处。第 51 处之后仍能按需查到。字符位置以 UTF-16 计，片段不能切断代理对。
- [阅读交互](../../../../plugin/sidecars/recap_pane/web/reading.js)把发言方、大小写、逐处切换和轮号查找留在原有面板。按 `F3` 或 `Shift+F3` 遍历可见结果，在同一侧也可用前后按钮。查询变化时丢弃旧响应。摘要和原文的命中分开显示。
- [收藏存储](../../../../plugin/sidecars/recap_pane/web/app.js)沿用旧会话键，值升级为版本 2 的轮号与内容指纹列表。第一次成功读取时才迁移旧数字列表。编辑后内容不匹配的星标隐藏。每次操作前重读存储，避免短窗口覆盖较新窗口保存的其他轮次。读取最近 64 个会话的进度和收藏，不在本机另存原句。
- 交互参考 [VS Code 查找](https://code.visualstudio.com/docs/editing/codebasics)、[Markdown 预览](https://code.visualstudio.com/docs/languages/markdown)和 [Joplin 限定搜索](https://joplinapp.org/help/apps/search/)。本项目将范围直接做成开关，预览仅呈现本地导出文本。

## Alternatives considered

| 备选方案 | 最强理由 | 为何被否 |
| --- | --- | --- |
| 把每个命中都装进首个响应 | 后续移动不再请求 | 常用单字可能出现数万次。首次只返回一个坐标，更适合狭窄的对话侧栏 |
| 直接绑定整段会话指纹 | 失效判断容易实现 | 追加对话就会让全部旧收藏失效。按轮次内容核验可以保留没变的部分 |

## Consequences

- 收益在于[原文检查](../../../../scripts/check-source.mjs)和[浏览器检查](../../../../scripts/check-interactions.cjs)覆盖同侧重复、超过计数上限、短窗口、旧格式迁移、同轮改写、过期响应与实际下载。
- 代价在于选择某个远端序号时需要重新扫描该侧文本。旧数字列表没有原始内容，首次迁移只能以当前可读记录为准。
