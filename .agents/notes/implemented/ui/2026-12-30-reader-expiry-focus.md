# Agent Note: 服务到期前移交刷新按钮的键盘焦点

Status: implemented

## Problem

从「有变动」回到顶部，或手动刷新后，焦点会停在「刷新文件」。服务到期后按钮停用，键盘焦点落到页面主体。此时若正在看快捷键，按 Esc 也无法回到可操作的位置。

## Decision

[到期处理](../../../../plugin/sidecars/recap_pane/web/reader-time.js)提供统一的焦点移交函数。在[刷新按钮](../../../../plugin/sidecars/recap_pane/web/session.js)、[变动提醒](../../../../plugin/sidecars/recap_pane/web/reader-alerts.js)和[阅读进度入口](../../../../plugin/sidecars/recap_pane/web/progress-panel.js)失效前，仅当焦点或面板的返回目标正是该控件时，改用仍可操作的导出按钮。[双包回归](../../../../scripts/windows/check-launchers.mjs)保留原页的帮助返回检查，在第二页检查刷新按钮到期和请求数。

## Alternatives considered

1. 到期后一律切到导出按钮
   - 最强理由：所有入口都可以共用一次切换。
   - 为何被否：正在勾选追问、核对合并预览或阅读原文时会丢失操作位置。

2. 按钮停用后再从页面主体回到导出
   - 最强理由：可以集中在到期提示里处理。
   - 为何被否：无法分辨焦点本来就在页面主体，还是刚从按钮丢失，也照顾不到尚未关闭的快捷键面板。

## Consequences

- 收益：从提醒或刷新入口等待到期后，可直接用键盘导出，保留原来的阅读位置和草稿选择。
- 代价：新增会随到期失效的入口时，须在隐藏或停用前移交焦点。
