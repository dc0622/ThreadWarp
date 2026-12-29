# scripts/ 工程与发版测试规矩

本目录承载测试、治理门禁、版本准备与三端构建。修改前须同时遵守根目录 [AGENTS.md](../AGENTS.md)。

## 不可逾越的卡点

- **运行时白名单**：[plugin-files.json](plugin-files.json) 必须按字典序排列、无重复、无符号链接、无 `AGENTS.md` 或开发笔记；增删 `plugin/` 内任何文件后须人工核对再更新。
- **升级指纹只增不删**：[manage.mjs](manage.mjs) 中 `release_*` 常量与 `independent` 集合必须完整覆盖 `CHANGELOG.md` 中高于 `0.3.9` 的所有旧版；新版本一律通过 [prepare-next.mjs](prepare-next.mjs) 从可信 Git 标签计算指纹，严禁手填或覆盖旧版指纹。
- **确定性可复现打包**：[build.mjs](build.mjs)、[package-mac.py](package-mac.py) 与 [package-source.py](package-source.py) 固定 ZIP 时间戳 `2026-01-01T00:00:00Z` 与条目权限（`.command` 为 `0755`，其余 `0644`），在任意 `TZ` 下必须逐字节一致。
- **零隐私门禁**：所有纳入源码包的文件必须通过 `package-source.py` 的 `FORBIDDEN` 正则（禁止本机绝对路径、UUID、邮箱、常见 API 令牌与私钥块）。
- **隔离测试铁律**：所有检查脚本必须在临时 `HOME` / `TMPDIR` 中执行，禁止真实网络外发、真实模型推理（`modelCalls === 0`）与真实剪贴板写入（`RECAP_DISABLE_OS_CLIPBOARD=1`）。

## 常用单点命令

- 治理与字数预算：`node scripts/check-governance.mjs`
- 文档与图片哈希：`python3 -IB scripts/check-docs.py`
- 离线七组核心测试：`node scripts/test-public.mjs`
- 含 macOS 无头浏览器全套：`CHROME_BIN=<chrome-headless-shell> node scripts/test-public.mjs --desktop`
- 版本工具回归：`node scripts/check-version.mjs`
- 打包篡改与回退回归：`python3 -IB scripts/check-distribution.py`
- 真实跨版升级实测：`node scripts/check-update-install.mjs <上一个可信 Mac ZIP 路径>`
