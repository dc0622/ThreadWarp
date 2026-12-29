# ThreadWarp Agent 安装指南 / Agent Installation Guide

> 当前版本 0.5.0 · Current version 0.5.0 · 适用于 macOS 上的 Antigravity 桌面端，供 Antigravity 或其他可执行本地命令的 Agent 按步骤安全安装。

## 硬性边界（执行前必读）

1. **绝不强制退出客户端**：不要执行 `killall`、`pkill` 或强制关闭正在运行的 Antigravity；安装完成后提醒用户保存草稿并手动按 `⌘Q` 重启。
2. **只走官方发布包与校验**：只从 [v0.5.0 发布页](https://github.com/dc0622/ThreadWarp/releases/tag/v0.5.0) 下载 `conversation-recap-mac-v0.5.0.zip` 与 `SHA256SUMS`，安装前必须用 `shasum -a 256` 逐字比对校验值，不匹配立即停止。
3. **不触碰其他插件与用户数据**：不要修改 `~/.gemini/config/plugins/` 下其他插件目录、账号配置或历史会话日志，一律通过包内自带的 `scripts/manage.mjs` 安装（保留原启停状态并自动建立恢复备份）。
4. **保留恢复目录**：解压目录要放在长期可保留的位置（例如 `~/Library/Application Support/ThreadWarp/Manual/` 或用户指定目录），不要放在会被清空的 `/tmp` 中。

## 执行步骤

### 1. 检查本地前提

确认以下工具可用（无需 `npm install`，也无需 `sudo`）：

```sh
node -v        # 需要 >= 22.4，推荐 24 LTS
which agy      # 或检查 ~/.local/bin/agy、/opt/homebrew/bin/agy、/usr/local/bin/agy
```

如果 `node` 版本低于 22.4 或未找到 `agy`，如实告知用户缺少的前置条件并停止，不要擅自改写用户全局 shell 环境。

### 2. 下载并校验 Mac 安装包

```sh
DEST="$HOME/Library/Application Support/ThreadWarp/Manual"
mkdir -p "$DEST"
curl -fL "https://github.com/dc0622/ThreadWarp/releases/download/v0.5.0/conversation-recap-mac-v0.5.0.zip" -o "$DEST/conversation-recap-mac-v0.5.0.zip"
curl -fL "https://github.com/dc0622/ThreadWarp/releases/download/v0.5.0/SHA256SUMS" -o "$DEST/SHA256SUMS"

# 核对 Mac 包的 SHA-256，必须严格匹配
(cd "$DEST" && grep "conversation-recap-mac-v0.5.0.zip" SHA256SUMS | shasum -a 256 -c -)
```

### 3. 解压并运行官方安装脚本

使用 macOS 自带 `ditto` 解压以完整保留中文文件名和脚本权限：

```sh
ditto -x -k "$DEST/conversation-recap-mac-v0.5.0.zip" "$DEST"
cd "$DEST/ThreadWarp 0.5.0"
node scripts/manage.mjs install --human
node scripts/manage.mjs status --human
```

- 升级已有版本时，`manage.mjs` 会先校验当前安装的指纹并把旧版备份到 `.local-backups/versions/`，遇到未知手动改动会自动停下，切勿强行覆盖。
- 不要在安装过程中删除解压后的 `ThreadWarp 0.5.0` 目录。

### 4. 向用户汇报结果

汇报以下四项即可：

1. 已安装版本与 SHA-256 校验是否通过。
2. `manage.mjs status --human` 的输出（已安装版本与启用状态）。
3. 恢复目录所在路径（便于日后执行 `恢复安装前.command` 回退）。
4. 提醒用户：**如需立刻生效或启用 macOS 增强模式，请先保存输入框草稿并等回复结束，用 `⌘Q` 完全退出 Antigravity，再正常打开或双击目录里的 `启动增强模式.command`。**

---

## English Quick Reference (for Agents)

- **Hard limits**: Never force-quit Antigravity (`killall` / `pkill`), never modify unrelated plugins, account settings, or chat logs, and never skip SHA-256 verification.
- **Prerequisites**: macOS, Node.js `>= 22.4` (24 LTS recommended), and official `agy` CLI. No `npm install` or `sudo`.
- **Install**: Download `conversation-recap-mac-v0.5.0.zip` and `SHA256SUMS` from the [Release page](https://github.com/dc0622/ThreadWarp/releases/tag/v0.5.0) into a permanent folder (e.g. `~/Library/Application Support/ThreadWarp/Manual`), verify with `shasum -a 256`, extract using `ditto -x -k`, enter `ThreadWarp 0.5.0`, and run `node scripts/manage.mjs install --human` followed by `node scripts/manage.mjs status --human`.
- **Report**: Confirm installed version, checksum verification, status check output, rollback folder path, and remind the user to save unsent drafts before quitting with `⌘Q` and reopening Antigravity (or running `启动增强模式.command` for Enhanced Mode).
