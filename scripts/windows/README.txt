ThreadWarp  |  Windows 预览版  /  Windows preview

先将整个 ZIP 解压到一个新的本机目录。需要 Node.js 22.4 或更新版本，推荐 24 LTS。
https://nodejs.org/  无需 npm install 或管理员权限。

快速体验
  Preview.cmd   试读七轮公开样例。点第 6 轮的数字查看原文。
  Read.cmd      选择一份本机 Antigravity JSONL，建议用 transcript_full.jsonl。
                只读此文件，最大 96 MiB。点「刷新文件」查看新回复，失败时保留原内容。
                不会自动重读。换文件或原文件被替换时请重新运行 Read.cmd。

可选命令行模式（只打印本机地址，按回车停止）
  Preview.cmd --no-open
  Read.cmd --no-open "D:\记录\transcript_full.jsonl"
文件路径可能进入终端历史，介意时请直接双击 Read.cmd。

浏览器未自动打开时，复制窗口中的 127.0.0.1 地址。仅在可信电脑使用，不要共享地址。
Ctrl+F 查原句，B 标记已读，R 继续，P 收藏。点待跟进轮数，再点「选问题」挑出要追问的事项。
快照的进度只在本次标签页保留。保持窗口开启，按 Ctrl+C 停止，最长运行 30 分钟。

可选的 Antigravity 桌面插件
  需要同一用户安装的官方 Windows agy CLI。https://antigravity.google/download/
  Status.cmd    查看版本、启用情况和恢复记录。
  Install.cmd   核对状态后输入 y 确认安装或升级。
  Restore.cmd   从原目录恢复，初次安装前没有旧版时会移除本次安装。

请完整保留本目录和 .local-backups，不要在原目录覆盖解压。桌面端加载仍需按版本核对。
如需授权，请在 Plugins > Installed 核对并启用。Windows 预览不提供模型、Mac 增强或内置更新。
https://github.com/dc0622/ThreadWarp/blob/main/docs/cookbook/windows-preview.md

Extract the whole ZIP into a new local folder. Use Node.js 22.4+ (24 LTS recommended).
Preview.cmd opens a seven-turn example. Read.cmd opens one Antigravity JSONL file
as a read-only snapshot (96 MiB maximum). Click 刷新文件 to check for changes.
Updates are manual. If reading fails, your previous snapshot remains available.
Run Read.cmd again to switch files or to reopen one that has been replaced.
Use the printed loopback URL if your browser does not open. Keep the window open.
Stop with Ctrl+C. The server closes after 30 minutes. Export Markdown before leaving.
Snapshot reading progress belongs to this tab only. No AI or in-app updates.

Optional desktop integration requires the official Windows agy CLI.
Check Status.cmd first. Confirm Install.cmd or Restore.cmd with y. Keep the entire
folder including .local-backups. Restoring a fresh installation removes that copy.
Registration does not guarantee that your desktop build will show the pane.

To open the local URL yourself, run Preview.cmd --no-open or
Read.cmd --no-open "D:\logs\transcript_full.jsonl". Press Enter to stop.
File paths may appear in shell history. Double-click Read.cmd to use the picker.
