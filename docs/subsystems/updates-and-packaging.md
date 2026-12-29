# 子系统契约：应用内更新、安装器与三端构建

对应源码：`plugin/sidecars/recap_pane/lib/{github-release,updates,install-update}.mjs`、`scripts/{manage,release,build,prepare-next}.mjs`、`scripts/{package-mac,package-source,verify-release}.py`。

## 1. 应用内更新状态机（`github-release.mjs` / `updates.mjs` / `install-update.mjs`）

- **匿名只读查询**：Mac 原生侧栏服务定时匿名请求 `api.github.com/repos/dc0622/ThreadWarp/releases/latest`，仅接受 `v主版本.次版本.修订号`、非草稿、非预发布且含唯一同名 Mac ZIP 与完整 `sha256:` 摘要的正式版。
- **跨窗口协调与锁安全**：提醒状态与偏好保存在 `~/Library/Application Support/ThreadWarp/`，`readState` 强制 `O_NOFOLLOW`；陈旧锁通过原子 `renameSync` 与 `dev:ino` 核对回收；`recent()` 容忍 60 秒以内时钟回拨；检测到手动升级后自动清理过期的失败状态。
- **安装隔离与回执**：下载仅允许可信 GitHub 域并限制跳转次数和体积上限；`ReleaseError.retryable` 显式区分可重试网络/下载错误与不可重试校验错误；实际安装移交下载包内自带的 `scripts/manage.mjs`，并在独立进程中写入私有回执，调用者退出后安装与回滚仍可独立收口；超过 7 天的临时回执文件自动清理。

## 2. 安全安装器与回退链（`scripts/manage.mjs` / `release.mjs`）

- **身份与指纹校验**：安装前校验目标 `plugin/` 全部文件指纹，仅允许从 `manage.mjs` 已登记的官方历史版本原位升级；遇到未知本地改动立即停手并保留原文件。
- **双回退保护**：升级成功时将旧版备份至安装目录的 `.local-backups/versions/` 并写入带 `stableTxHash` 的回执；回滚后恢复正确回执状态，防止连续操作造成锁死。
- **无侵入与可控超时**：所有子进程调用（含 `agy`）均设超时与 2 MiB 缓冲上限；安装器永不强制关闭 Antigravity，也保留用户原有的插件启停状态。

## 3. 三端确定性构建与校验门禁

| 产物 | 构建脚本 | 文件清单来源 | 校验器 |
| --- | --- | --- | --- |
| `conversation-recap-sidecar-v<ver>.zip` | `scripts/build.mjs` | `scripts/plugin-files.json` | `verify-release.py` |
| `conversation-recap-mac-v<ver>.zip` | `scripts/package-mac.py` | 标准包 + 启动脚本 + 安装说明 + 安装器 | `verify-release.py` + `check-update-install.mjs` |
| `conversation-recap-source-v<ver>.zip` | `scripts/package-source.py` | 源码、脚本、公开文档、截图、治理与决策笔记 | `verify-release.py` + `check-distribution.py` |

- 所有压缩包固定 ZIP 时间戳与 Unix 权限位，并在独立临时目录解压复测，保证跨时区逐字节可复现。
- `scripts/prepare-next.mjs` 从已发布 Git 标签计算上一版精确插件指纹并同步更新全部 8 份版本文档及 `manage.mjs` 升级表。

## 对应验收脚本

- 更新逻辑与 UI：`node scripts/check-updates.mjs`、`CHROME_BIN=<shell> node scripts/check-update-ui.cjs`
- 版本与分发门禁：`node scripts/check-version.mjs && python3 -IB scripts/check-distribution.py`
- 真实跨版升级：`node scripts/check-update-install.mjs <上版可信 Mac ZIP>`
