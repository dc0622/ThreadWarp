# Agent Note: 源码包只收录已确认公开的文档和决策

Status: implemented

## Problem

维护者在 `docs/` 下写的临时草稿或 `.agents/notes/proposed/` 中的提案，即使通过敏感字段检查，也可能含有未定的方案。递归打包所有 Markdown 会让本地草稿改变分发内容。

## Decision

`scripts/package-source.py` 以 `scripts/doc-budgets.json` 的 `files` 键作为公开治理文档清单。根目录用户文档与 `docs/INSTALL_AGENT.md` 保留固定条目。决策只收录 `implemented/` 与 `archived/` 下按规范命名的笔记。治理检查按目录默认预算继续检查草稿，归档声明与代码引用必须指向可分发的决策。分发测试在临时目录放入额外文档与提案，逐项核对源码 ZIP 清单。

## Alternatives considered

1. 调用 `git ls-files` 筛选受版本控制的文件
   - 最强理由是直接复用提交清单，维护者无需再登记文档。
   - 为何被否？解压后的源码包没有 Git 历史，仍需支持离线构建和逐字节复验。已入库的草稿也可能并不适合打进发行附件。

## Consequences

- 收益是发布内容可预测，草稿不会混进源码包，笔记无需维护全局索引。
- 代价是新增要随源码包分发的治理文档时，必须在同一提交登记文件名和预算。公开 Git 仓库仍能看到所有已提交的内容。
