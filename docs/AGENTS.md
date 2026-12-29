# docs/ 文档治理与防注水规范

`docs/` 是**当前系统实际运转方式的真理源（Single Source of Truth）**，面向人类开发者与新会话 Agent。

## 目录分层（一事实一归宿）

| 路径 | 职责边界 |
| --- | --- |
| [architecture.md](architecture.md) | 全仓骨架全景图、模块边界与核心数据流；不写细枝末节，只做总导航。 |
| `subsystems/` | 一子系统一契约页（侧栏引擎、桌面桥接、更新与打包），写清接口不变量与降级边界。 |
| `cookbook/` | 带编号步骤与精确验证命令的操作手册（适配客户端升级、发版验收等）。 |
| `postmortem/` | **全仓唯一允许写踩坑叙事和历史故障复盘的目录**，记录根因与防复发门禁。 |
| [INSTALL_AGENT.md](INSTALL_AGENT.md) | 面向外部 Agent 的安全安装执行指南。 |
| `images/` | 公开样例生成的已审核 PNG 截图，哈希锁定于 [scripts/doc-images.json](../scripts/doc-images.json)。 |

## 防注水守则（Slop Checklist）

1. **只写当下事实**：`architecture.md`、`subsystems/` 与 `cookbook/` 严禁出现“以前、此前、原本是、不再使用、现已改为、改名为”等历史变迁词；历史取舍写进 [.agents/notes/](../.agents/notes/AGENTS.md)，版本变化写进 [CHANGELOG.md](../CHANGELOG.md)。
2. **严禁手抄易过期清单**：不要在正文里人肉抄写完整源码文件列表或长串 API 签名；文件边界以 [scripts/plugin-files.json](../scripts/plugin-files.json) 和源码为准。
3. **验证命令必须真实可执行**：`cookbook/` 里的每条命令都必须是当前仓库真实存在的脚本与参数。

## 物理熔断：字数预算

[scripts/doc-budgets.json](../scripts/doc-budgets.json) 为每份治理文档和核心 `docs/` 文档设置了硬上限，由 `node scripts/check-governance.mjs` 在本地与 CI 强制卡死。超限时按三步处理：

1. **下沉迁移**：把实现细节移到对应 `subsystems/` 或 `.agents/notes/`，上层只留一行链接。
2. **精简浓缩**：删去套话、重复说明和废词。
3. **审慎提额**：确需扩容时，才调整 `scripts/doc-budgets.json` 并在提交说明中写清原因。
