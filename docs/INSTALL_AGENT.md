# ThreadWarp 安装指南 · Agent installation

当前版本 0.8.0 · Current version 0.8.0 · [正式版发布页](https://github.com/dc0622/ThreadWarp/releases/tag/v0.8.0)

用户已授权在 Mac 上安装 ThreadWarp 时，在本机终端执行以下步骤。安装包由 ThreadWarp 社区发布，安装器通过官方 `agy` 操作插件。

- 不要强制退出 Antigravity、改动其他插件、账号配置或聊天记录。无需 `sudo` 或 `npm install`。
- 需要 Antigravity 桌面端、Node.js 22.4 以上和官方 CLI。安装器从 `~/.local/bin`、`/opt/homebrew/bin`、`/usr/local/bin` 查找 `agy`。缺少工具时停止，报告缺少的项目。
- 只使用上述仓库的 Mac 包和同版 `SHA256SUMS`。每次解压到新目录，保留原有备份。校验失败或安装器报告未知本地改动时停止。

## 下载、校验、安装和检查

下面的命令在子 Shell 中顺序执行。任一步失败都会阻止后续安装操作。

```sh
(
  set -eu
  test "$(uname -s)" = Darwin
  node -e 'const [m,n] = process.versions.node.split(".").map(Number); if (m < 22 || (m === 22 && n < 4)) process.exit(1)'
  test -x "$HOME/.local/bin/agy" || test -x /opt/homebrew/bin/agy || test -x /usr/local/bin/agy || exit 1
  base="$HOME/Library/Application Support/ThreadWarp/Manual"
  mkdir -p "$base"
  dest=$(mktemp -d "$base/install-XXXXXXXX")
  cd "$dest"
  zip=conversation-recap-mac-v0.8.0.zip
  url=https://github.com/dc0622/ThreadWarp/releases/download/v0.8.0
  curl --proto '=https' --proto-redir '=https' -fsSL "$url/$zip" -o "$zip"
  curl --proto '=https' --proto-redir '=https' -fsSL "$url/SHA256SUMS" -o SHA256SUMS
  awk -v file="$zip" '$2 == file && NF == 2 {print $1 "  " file; n++} END {exit n != 1}' SHA256SUMS > mac.sha256
  shasum -a 256 -c mac.sha256
  ditto -x -k "$zip" "$dest"
  cd "ThreadWarp 0.8.0"
  pwd
  node scripts/manage.mjs install --human
  node scripts/manage.mjs status --human
)
```

## 确认启用与恢复

报告校验结果、版本、启用状态和安装记录是否匹配。若客户端要求审查权限，告知用户在 **Plugins → Installed → ThreadWarp → ⋮ → Enable** 核对后启用。不要代替用户接受权限。只有本次安装记录匹配时，才将输出的目录作为本次恢复目录。相同版本重复安装不会转移恢复记录。需要回退时参阅[安装与恢复](../安装说明.md)。

请用户先另存未发送的草稿，等回复结束并保存工作，再按 `⌘Q` 完全退出并重开客户端。需要增强模式且理解[本机调试接口风险](../SECURITY.md)时，可直接在侧栏顶部点「增强模式」一键开启或关闭（也保留「启动增强模式.command」作命令行兜底）。

Windows 请改用[标准插件预览说明](cookbook/windows-preview.md)。Mac 命令块不适用于 Windows。

## English

Run the block above only with permission to install the Mac plugin. It checks Node.js and the official CLI, downloads the Mac kit and checksums from this repository, verifies the exact file, then installs into the current account. Stop on failure. Never force-quit Antigravity, change unrelated plugins or touch account settings or chat logs.

Report the checksum, installed version, enabled state and whether the installation record matches. If the client asks for a permission review, direct the user to **Plugins → Installed → ThreadWarp → ⋮ → Enable**. Keep the entire matching folder for rollback. Ask the user to save drafts and let replies finish before quitting with `⌘Q` and reopening normally. Enhanced mode opens a local debugging endpoint and requires a trusted machine.
