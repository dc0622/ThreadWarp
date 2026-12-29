# ThreadWarp 安装指南 · Agent installation

当前版本 0.12.0 · Current version 0.12.0 · [正式版发布页](https://github.com/dc0622/ThreadWarp/releases/tag/v0.12.0)

用户已授权安装时，先确认平台。Windows 见下方「Windows 预览版」。在 Mac 上执行以下步骤。安装包由 ThreadWarp 社区发布，安装器通过官方 `agy` 操作插件。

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
  zip=conversation-recap-mac-v0.12.0.zip
  url=https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0
  curl --proto '=https' --proto-redir '=https' -fsSL "$url/$zip" -o "$zip"
  curl --proto '=https' --proto-redir '=https' -fsSL "$url/SHA256SUMS" -o SHA256SUMS
  awk -v file="$zip" '$2 == file && NF == 2 {print $1 "  " file; n++} END {exit n != 1}' SHA256SUMS > mac.sha256
  shasum -a 256 -c mac.sha256
  ditto -x -k "$zip" "$dest"
  cd "ThreadWarp 0.12.0"
  pwd
  node scripts/manage.mjs install --human
  node scripts/manage.mjs status --human
)
```

## 确认启用与恢复

报告校验结果、版本、启用状态和安装记录是否匹配。若客户端要求审查权限，告知用户在 **Plugins → Installed → ThreadWarp → ⋮ → Enable** 核对后启用。不要代替用户接受权限。只有本次安装记录匹配时，才将输出的目录作为本次恢复目录。相同版本重复安装不会转移恢复记录。需要回退时参阅[安装与恢复](../安装说明.md)。

请用户先另存未发送的草稿，等回复结束并保存工作，再按 `⌘Q` 完全退出并重开客户端。需要增强模式且理解[本机调试接口风险](../SECURITY.md)时，可直接在侧栏顶部点「增强模式」一键开启或关闭（也保留「启动增强模式.command」作命令行兜底）。

## Windows 预览版

1. 在 Windows x64 上只用浏览器阅读，可选 [便携版](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-portable-x64-v0.12.0.zip)，内含 Node.js。注册插件请下载 [轻量套件](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/conversation-recap-windows-v0.12.0.zip)，需要 Windows 原生 Node.js 22.4 或以上，推荐 24 LTS。请同时下载所选包对应的 [SHA256SUMS](https://github.com/dc0622/ThreadWarp/releases/download/v0.12.0/SHA256SUMS)。在新的本地文件夹按[Windows 指南](cookbook/windows-preview.md)整段执行 PowerShell 校验与解压命令。校验失败即停止。
2. 只想试读时，无需注册插件。`Preview.cmd` 打开公开样例。`Read.cmd` 仅在用户选择文件后读取，点「刷新文件」才会重读。安装验收只用公开样例。
3. 仅在用户授权注册插件后，确认同一用户的 Windows 桌面端和官方 `%LOCALAPPDATA%\agy\bin\agy.exe` 已就绪。在含 `Install.cmd` 的目录运行 `node scripts/windows/manage-windows.mjs status --json`。命令失败、`pending`、未识别来源或旧版已停用时，保留现场并报告。若 `matchesRelease` 为真，保留原安装和原恢复入口。
4. 需新装或升级时执行 `node scripts/windows/manage-windows.mjs install --json`，成功后再查状态。核对 `version`、`kitVersion`、`enabled` 和 `matchesRelease`。仅当 `matchesInstallation` 与 `canRestore` 均为真且没有未完成操作时，将当前文件夹及其中的 `.local-backups` 作为恢复入口，报告 `backupVersion`。首次安装回退到未安装状态。获授权回退时从原目录运行 `Restore.cmd`。
5. 请用户保存工作，等回复结束后正常重开应用并核对权限。只验证 CLI 时，报告注册结果并将桌面侧栏加载标为 [待验证]。

## English

Run the shell block above only with permission to install the Mac plugin. It checks Node.js and the official CLI, downloads the Mac kit and checksums from this repository, verifies the exact file, then installs into the current account. Stop on failure. Never force-quit Antigravity, change unrelated plugins or touch account settings or chat logs.

Report the checksum, installed version, enabled state and whether the installation record matches. If the client asks for a permission review, direct the user to **Plugins → Installed → ThreadWarp → ⋮ → Enable**. Keep the entire matching folder for rollback. Ask the user to save drafts and let replies finish before quitting with `⌘Q` and reopening normally. Enhanced mode opens a local debugging endpoint and requires a trusted machine.

On Windows, choose the x64 portable reader for local reading or the lightweight kit for plugin registration. Verify the matching checksum and extract into a fresh local directory. Use `Preview.cmd` for the public sample. Never open a personal log to test an installation. With permission to register the plugin, use the official Windows CLI via the bundled manager. Keep the original folder and its `.local-backups`. Report CLI registration and in-app loading separately.
