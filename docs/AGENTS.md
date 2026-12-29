# 文档维护约定

## 内容放在哪里

| 位置 | 内容 |
| --- | --- |
| [architecture.md](architecture.md) | 模块边界、主要数据流和各子系统入口 |
| `subsystems/` | 侧栏、桌面桥接、更新与打包的接口约定和失败处理 |
| `cookbook/` | 按顺序执行的操作步骤、环境要求和验收命令 |
| `postmortem/` | 历史故障的复现条件、原因和回归检查 |
| [INSTALL_AGENT.md](INSTALL_AGENT.md) | 供 Agent 执行的安装与恢复步骤 |
| `images/` | 仅使用公开样例制作并审核的 PNG |

架构、子系统和操作手册只描述当前行为。历史故障只写入 `postmortem/`，设计取舍写入[决策笔记](../.agents/notes/AGENTS.md)，版本变化写入[变更记录](../CHANGELOG.md)。直接链接源码或[运行时清单](../scripts/plugin-files.json)，避免手抄文件列表与接口签名。手册中的命令必须与现有脚本和参数一致。

## 源码包如何选取文档

- 新增公开治理文档时，在 [doc-budgets.json](../scripts/doc-budgets.json) 的 `files` 中登记路径和篇幅上限。`defaults` 为指定目录的新增文档设置上限，单凭目录匹配不会进入发行包。
- [源码打包脚本](../scripts/package-source.py)固定收录根目录用户文档和安装指南。决策笔记收录 `implemented/` 和 `archived/` 中的有效条目，排除 `proposed/`。已提交的草稿仍可在公开 Git 仓库中看到。
- 图片需同步审核打包清单和 [doc-images.json](../scripts/doc-images.json) 的 SHA-256，核对中英文首页是否都能显示。

设置篇幅上限时按汉字与英文词计数。超限先删重复内容，细节放进对应子系统页面。确需调整上限时在提交说明中写明原因。提交前运行 `node scripts/check-governance.mjs && python3 -IB scripts/check-docs.py`。
