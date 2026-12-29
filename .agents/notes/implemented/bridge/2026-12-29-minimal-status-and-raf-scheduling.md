# Agent Note: 保持 desktop.status 最小契约并采用 rAF + 流式过滤调度

Status: implemented

## Problem

在扩展 `/api/compat` 诊断与抑制 AI 流式输出期 60FPS 布局重算时，遇到两类隐性契约约束：既有测试与消费者要求正常运行时 `desktop.status()` 返回 `{ available, connected }` 两字段；同时输入框从临时卸载恢复时，备用浮动按钮必须在下一动画帧立即撤除，不得滞留。

## Decision

1. 保持 `plugin/bridge/host.mjs` 中 `desktop.status(id)` 正常运行时返回 `{ available, connected }`，旧服务换版退出时另带 `retiredVersion`。所有桥接诊断码（`no_devtools_port`、`pane_not_open`、`attaching`、`retired` 等）通过独立方法 `desktop.reason(id)` 暴露给 `/api/compat`。
2. 保持 `plugin/bridge/desktop.mjs` 的 `schedule()` 使用 `requestAnimationFrame` 实现单帧即时响应；流式输出期的性能抖动改为在 `MutationObserver` 回调入口直接过滤消息步骤内部的流式文本变动。

## Alternatives considered

1. 直接在 `desktop.status()` 返回对象里追加 `reason` 字段
   - 最强理由：调用方一次调用即可同时拿到布尔状态与原因码，接口数量少一个。
   - 为何被否：破坏 `scripts/check-host.mjs` 与既有消费者的精确结构契约，且在常规高频轮询路径中混入了仅自检页面才需要的诊断语义。
2. 把 `desktop.mjs` 的 `schedule()` 改为 85ms 固定定时节流
   - 最强理由：改动仅几行，可直接限制所有重绘最高约 12 FPS。
   - 为何被否：会延迟输入框恢复后的备用按钮移除时机，导致短窗口内同时存在两个入口或跨帧视觉残留，被 `scripts/check-navigation.cjs` 明确拦截。

## Consequences

- 收益：既消除流式输出期间的无意义全页重排，又维持单帧切换响应与严格接口向后兼容。
- 代价：调用方需显式区分 `status()` 与 `reason()`；`MutationObserver` 过滤逻辑需随 Antigravity 消息节点结构保持审慎更新。
