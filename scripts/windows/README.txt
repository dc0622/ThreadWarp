ThreadWarp  |  Windows 预览版  /  Windows preview

先将整个 ZIP 解压到一个新的本机目录。需要 Node.js 22.4 或更新版本，推荐 24 LTS。
https://nodejs.org/  无需 npm install 或管理员权限。

快速体验
  Preview.cmd   试读七轮公开样例。点第 6 轮的数字查看原文。
  Read.cmd      选择一份本机 Antigravity JSONL，建议用 transcript_full.jsonl。
                只读此文件，最大 96 MiB。点「刷新文件」查看新回复，失败时保留原内容。
                可勾选「变动提醒」。本页可见时每 10 秒检查文件信息，提醒后暂停。
                不会自动重读。换文件或原文件被替换时请重新运行 Read.cmd。

找日志
  双击 Read.cmd。在选择器地址栏粘贴默认位置，或进入你设置的数据目录。
  %USERPROFILE%\.gemini\antigravity\brain
  进入目标会话文件夹。在「文件名」粘贴下一行并打开。
  .system_generated\logs\transcript_full.jsonl
  只有 transcript.jsonl 时可手动选它，早期记录可能不全。

可选命令行模式（只打印本机地址，按回车停止）
  Preview.cmd --no-open
  Read.cmd --no-open "D:\记录\transcript_full.jsonl"
  Read.cmd --prompt
--no-open 后的路径可能进入命令历史。若选文件窗口打不开，请从解压目录打开命令提示符，
运行 Read.cmd --prompt。看到提示后粘贴文件完整路径（可含双引号），按回车确认。
空行取消。路径不进启动参数，但可能显示在终端窗口。

浏览器未自动打开时，复制窗口中的 127.0.0.1 地址。仅在可信电脑使用，不要共享地址。
Ctrl+F 查原句，B 标记已读，R 继续，P 收藏。点待跟进轮数，再点「选问题」挑出要追问的事项。
在「导出」选范围，点「下载离线网页」。双击 .html 阅读，按 Ctrl+P 打印。分享前请核对正文。
进度默认只留在本页。Read.cmd 打开的原日志可手动保存进度。
  关闭前点「阅读进度 → 保存进度」，在浏览器下载列表确认 threadwarp-progress.json 已保存。
  重开同一原件，点「阅读进度 → 恢复进度」，选择进度文件，核对已读和收藏再合并。
  副本或替换后的日志不能恢复。进度文件含轮数和收藏位置，不含正文，请妥善保管。
保持窗口开启，按 Ctrl+C 停止，最长运行 30 分钟。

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
Optional 变动提醒 checks file metadata every 10 seconds while this tab is visible.
It pauses on a change. Click 刷新文件 to read the log. Failed reads keep your snapshot.
Run Read.cmd again to switch files or to reopen one that has been replaced.
Use the printed loopback URL if your browser does not open. Keep the window open.
Stop with Ctrl+C. The server closes after 30 minutes.
Under 导出, select a scope and choose 下载离线网页. Open the .html file offline.
Press Ctrl+P to print. Check the text before sharing it.
No AI or in-app updates.

To find a log, run Read.cmd and go to the configured folder or the default address below.
%USERPROFILE%\.gemini\antigravity\brain
Open the folder for one conversation. Paste the next line in File name and choose Open.
.system_generated\logs\transcript_full.jsonl
If only transcript.jsonl is present, you can select it. Earlier messages may be missing.

Progress stays in the tab by default. When using Read.cmd, choose 阅读进度 → 保存进度
while the server is running. Check Downloads for threadwarp-progress.json. To resume,
open the same original log, select 阅读进度 → 恢复进度 and choose your progress file.
Check the position and stars, then click 合并到本页. Copies and replacements won't match.
Keep progress files private. They include turn counts and star positions, without text.

Optional desktop integration requires the official Windows agy CLI.
Check Status.cmd first. Confirm Install.cmd or Restore.cmd with y. Keep the entire
folder including .local-backups. Restoring a fresh installation removes that copy.
Registration does not guarantee that your desktop build will show the pane.

To open the local URL yourself, run Preview.cmd --no-open or
Read.cmd --no-open "D:\logs\transcript_full.jsonl". Press Enter to stop.
Paths passed to --no-open may appear in shell history. To enter a path without the
file picker or a command argument, run Read.cmd --prompt in Command Prompt from
the extracted folder. At the prompt, paste one full .jsonl path, with or without
double quotes. Press Enter. Leave the line blank to cancel. Terminal scrollback
may still contain the path. Open the printed local URL and press Enter to stop.
