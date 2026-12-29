# Agent Note: 维护稳定回退指纹链并保持运行时 plugin/ 目录零开发文档污染

Status: implemented

## Problem

ThreadWarp 同时面向终端用户分发极简 Mac/标准插件包，以及面向开发者维护完整 Git 仓库与治理文档。若安装器在连续回退时覆盖稳定指纹会导致用户无法二次恢复；若将开发期 `AGENTS.md` 或决策笔记放进 `plugin/` 目录，则会污染每个终端用户的安装目录并增加插件校验指纹变更噪音。

## Decision

1. 保持 `plugin/plugin.json` 内部标识为 `conversation-recap-sidecar`，`scripts/manage.mjs` 使用 `stableTxHash` 并在回滚后恢复正确回执记录，防止连续回退锁死；所有高于 `0.3.9` 的已发布版本指纹按只增不删原则登记在 `manage.mjs`。
2. `plugin/` 与 `scripts/plugin-files.json` 严格只收纳终端运行时文件，**禁止在 `plugin/` 下放置任何 `AGENTS.md`、测试脚本或 `.agents/` 笔记**；针对 `plugin/` 子系统的工程契约统一放在仓库 `docs/subsystems/`，并由 `scripts/check-governance.mjs` 与 `scripts/package-source.py` 强制校验。

## Alternatives considered

1. 在 `plugin/bridge/` 与 `plugin/sidecars/recap_pane/` 内直接放置子目录 `AGENTS.md`
   - 最强理由：遵循最字面的“每层子目录放一份 `AGENTS.md`”形式。
   - 为何被否：`plugin/` 整个目录树受 `scripts/plugin-files.json` 严格锁定并直接打包进用户侧栏插件 ZIP，放入开发期文档既无运行时价值，又会因为改一句开发规范就改变插件 SHA-256 指纹。
2. 放宽 `manage.mjs` 指纹校验，允许无条件覆盖任意已安装文件
   - 最强理由：减少升级或恢复时的拒绝分支。
   - 为何被否：可能静默覆盖用户本地手工改动或损坏备份链，违背安全安装与可逆回退的核心设计。

## Consequences

- 收益：用户运行时插件包保持最小体积与稳定指纹；开发规范修改不触碰运行时产物，跨版本升级链保持可审计、可回退。
- 代价：Agent 修改 `plugin/` 代码时需按根 `AGENTS.md` 索引去读 `docs/subsystems/` 对应契约页，而非在 `plugin/` 子目录内直接看到 `AGENTS.md`。
