# Agent Note: 用同一份 Windows 套件分别验证旧版升级与恢复

Status: implemented

## Problem

[Windows 套件](2026-12-30-windows-kit.md)发布后，用户既可能从标准插件开始，也可能从已有的套件升级。只验证其中一种情况无法确认另一路径的备份和恢复。

## Decision

`scripts/windows/check-native.mjs` 列出已发布标准插件 ZIP 及其 SHA-256。`.github/workflows/verify.yml`仅在准备阶段获取规定的输入。校验脚本分别创建新的临时用户与安装环境，使用固定版本的官方 Windows CLI，核对每个旧版、候选包及两组检查项一致性。一次失败不会跳过其余已列基线，任一失败都会阻止通过。

`check-windows.mjs` 沿标准包实际声明的侧栏入口加载静态资源。`check-launchers.mjs` 在解压后的套件中验证下载内容、双页刷新、焦点和长对话。只使用公开样例和临时记录。

## Alternatives considered

1. 原地逐版本升级再逐级恢复。
   - 最强理由：少准备几个临时目录，也更接近部分老用户的操作。
   - 为何被否：中间版本的状态会影响下一组结果，无法验证用户跳版时的直接恢复。

## Consequences

- 收益：同一提交能分别验证从两个旧版直接升级与回退。
- 代价：CI 需要额外准备一个旧版附件。官方 CLI 和独立浏览器仍无法确认桌面应用中的授权、会话绑定和侧栏显示。
