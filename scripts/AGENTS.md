# 测试与发布脚本

先读[仓库协作约定](../AGENTS.md)。命令均从仓库根目录执行。

## 构建约定

- [plugin-files.json](plugin-files.json) 按字典序列出全部运行时文件。增删后人工复核，排除重复项、符号链接、测试、`AGENTS.md` 和开发笔记。
- [manage.mjs](manage.mjs) 中的 `release_*` 常量与 `independent` 集合须覆盖 [CHANGELOG.md](../CHANGELOG.md) 中高于 `0.3.9` 的所有旧版。用 [prepare-next.mjs](prepare-next.mjs) 从可信标签计算指纹，禁止手填或覆盖。
- [标准包](build.mjs)、[Mac 包](package-mac.py)、[Windows 套件](package-windows.py)、[便携版](package-portable.py)和[源码包](package-source.py)固定 ZIP 时间戳为 `2026-01-01T00:00:00Z`。`.command` 权限为 `0755`，其余为 `0644`。不同时区构建的内容须逐字节一致。
- 源码包按[文档规则](../docs/AGENTS.md)收录公开文档。文本通过 `FORBIDDEN` 检查，排除个人路径、UUID、邮箱、令牌和私钥。图片按[已审核的 SHA-256](doc-images.json)核对。

## 验证方式

所有检查使用临时 `HOME` 与 `TMPDIR`，设置 `RECAP_DISABLE_OS_CLIPBOARD=1`。测试期间禁止外部请求、模型推理和写入系统剪贴板。

| 范围 | 命令 |
| --- | --- |
| 治理规则自测与仓库检查 | `node scripts/check-governance.mjs --self-test && node scripts/check-governance.mjs` |
| 文档与图片 | `python3 -IB scripts/check-docs.py` |
| 离线测试 | `node scripts/test-public.mjs` |
| macOS 桌面与离线测试 | `node scripts/test-public.mjs --desktop` |
| 版本工具 | `node scripts/check-version.mjs` |
| 分发与回退 | `python3 -IB scripts/check-distribution.py`，加入便携版时追加 `--node-zip "$THREADWARP_NODE_ZIP"` |

桌面测试的浏览器要求见[贡献指南](../CONTRIBUTING.md)。跨版升级需要上一版可信 Mac ZIP，按[发布清单](../docs/cookbook/release-checklist.md)验证。
