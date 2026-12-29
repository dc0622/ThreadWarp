# Agent Note: 变动提醒保留阅读快捷键

Status: implemented

## Problem

[变动提醒](../architecture/2026-12-30-selected-file-alerts.md)使用复选框。勾选后焦点仍在控件上，文本输入保护会一并挡住续读和快捷键说明。

## Decision

[快捷键处理](../../../../plugin/sidecars/recap_pane/web/features.js)在输入过滤中仅放行提醒复选框。空格仍由浏览器切换勾选，按问号查看帮助，再按 Escape 回到提醒。查看帮助期间若服务到期，焦点改回可用的导出按钮。保留输入法、文本输入、其他表单和面板的保护。[双包回归](../../../../scripts/windows/check-launchers.mjs)从开启提醒的控件打开帮助、收起并按 R 继续未读轮次。

## Alternatives considered

1. 开启后立即移走焦点。
   - 最强理由：无需调整快捷键。
   - 为何被否：空格不能立即撤销，读屏位置也会跳动。
2. 所有复选框都接收阅读快捷键。
   - 最强理由：规则简短。
   - 为何被否：导出选择和其他设置有自己的键盘操作，不应间接触发正文行为。

## Consequences

- 收益：开启提醒后能直接续读，帮助也能原路返回。
- 代价：全局快捷键依赖提醒控件的稳定标识。
