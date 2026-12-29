# Agent Note: 锁定右侧工具栏 12 键上限并采用单 mark 上下文搜索渲染

Status: implemented

## Problem

侧栏在 Antigravity 窄窗与矮窗（最小回归尺寸 `280×310` 与 `378×320`）下必须保证所有主工具无需滚动即可点选；同时精确搜索需要给用户展示前后文上下文和命中次数，但测试与高亮聚焦逻辑依赖每侧命中只存在唯一目标 `<mark>` 节点。

## Decision

1. 锁定 `plugin/sidecars/recap_pane/web/index.html` 中 `#rail` 为 12 个按钮；「导出 / 快捷键 / 兼容自检」入口固定放在 `.engine-line` 状态行右侧（`#btn-export`），并允许 `.engine-line` 在极窄窗自动换行。
2. `/api/original?search` 返回拆分好的 `contextBefore`、`contextAfter` 与 `hitCount`；前端 `conversation.js` 仅给精确命中的 `exactQuote` 包裹唯一 `<mark>`，并在标签上用 `(N处)` 显示多处命中次数，不再对整段上下文重复运行全局 `marked()` 替换。

## Alternatives considered

1. 将「导出」按钮直接加入右侧 `#rail` 形成第 13 个工具键
   - 最强理由：所有侧栏工具面板入口集中在右栏，视觉对称。
   - 为何被否：在 `378×320` 矮窗下 `#rail` 的 `scrollHeight` 增至 333px，导致底部「顶部」按钮被挤出可视区，打破免滚动可达契约。
2. 后端返回整段 `contextSnippet`，前端用全局正则 `marked()` 标黄全部出现位置
   - 最强理由：一段里词出现多次时都能看到黄色标记，实现简单。
   - 为何被否：长回复中短距离重复命中同一词时会在单张卡片内生成多个 `<mark>`，干扰自动滚入焦点判定，并打破每侧精确命中单 `<mark>` 计数契约。

## Consequences

- 收益：矮窗右栏 12 键零滚动稳定通过回归；长回答精确搜索同时获得前后文语境、多处命中计数与稳定单焦点高亮。
- 代价：`.engine-line` 承担模型选择、完整度徽章与导出入口三项信息，后续若继续新增工具入口必须收敛进现有托盘面板，不得无限往状态行堆按钮。
