# .agents/notes/ 决策笔记规范

本目录保存代码装不下的**因果、权衡与被否决方案**，防止后续新会话的 Agent 忘记隐性约束或重提已被否决的方案。

## 何时必须写笔记（非平凡改动判定）

命中下列任一项时，代码与笔记必须同批提交；纯样式微调、拼写修正、单文件局部修补不写笔记：

1. **行为**：用户可见功能、默认行为、排序或报错口径变化。
2. **架构**：模块拆分、进程/桥接边界或依赖方向变化。
3. **跨文件契约**：改一处必须同步改另一处的接口形状、DOM 选择器或测试不变量。
4. **流程与工具链**：构建、打包、CI、发版脚本或环境变量约定变化。
5. **测试策略**：新增/收窄验收边界或明确某类场景的隔离测试方式。
6. **落盘、网络与配置格式**：本地缓存、更新状态、书签/收藏结构或会话格式变化。

## 生命周期与目录即状态

- `proposed/YYYY-MM-DD-<slug>.md`：动手前的方案稿（`Status: proposed`）。
- `implemented/<category>/YYYY-MM-DD-<slug>.md`：已落地决策（`Status: implemented`），只写已发生的事实，**严禁残留 `## Proposal` / `## Plan` / `## 计划` / `TODO`**。
- `archived/<category>/YYYY-MM-DD-<slug>.md`：被新方案取代后迁入（`Status: archived`），顶部必须注明 `Superseded-by: .agents/notes/...`，**永久冻结严禁篡改**。
- **闭合分类（`<category>`）**：仅限 `architecture`、`bridge`、`engine`、`privacy`、`ui`、`release`、`process`。
- **严禁全局索引**：本目录及子目录下**禁止创建 `INDEX.md` 或 `README.md`**，避免多分支并行开发产生合并冲突。

## 标准四格模板（CI 强制校验）

```markdown
# Agent Note: <简明标题>

Status: implemented

## Problem
<具体背景、约束与要解决的问题>

## Decision
<最终决定、硬门槛与关联路径>

## Alternatives considered
1. <被放弃方案>
   - 最强理由：<为什么它看起来有吸引力>
   - 为何被否：<为何在本项目不采用>

## Consequences
- 收益：<实际获得的工程价值>
- 代价：<必须接受的复杂度或折中>
```

## 升级原则

大版本协议或架构升级时，**不覆写旧笔记结论**：旧笔记原地保留以解释历史数据或旧兼容路径，新写一篇笔记并显式引用旧笔记说明管辖边界。由 `node scripts/check-governance.mjs` 自动校验全部规则。
