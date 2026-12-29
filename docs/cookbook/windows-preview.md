# Windows 预览版

**Windows x64 直接阅读** 选便携版，内含 Node.js。已有 [Node.js](https://nodejs.org/) 22.4+ 或需安装插件，选轻量套件。

| 想做什么 | 双击 | 需要 |
| --- | --- | --- |
| 试读七轮公开样例 | `Preview.cmd` | 任一包和本机浏览器 |
| 打开一份本机日志 | `Read.cmd` | 同上，系统 PowerShell 提供文件选择器 |
| 检查插件与恢复记录 | `Status.cmd` | 轻量套件和官方 Windows CLI |
| 注册插件或升级已知旧版 | `Install.cmd` | 同上，使用同一用户的 Antigravity App |
| 撤销本次安装或升级 | `Restore.cmd` | 同上，保留实际安装时的整个目录 |

## 先核对下载

从[发布页](https://github.com/dc0622/ThreadWarp/releases/latest)下载 `windows-portable-x64` 或 `windows-v` 和同版 `SHA256SUMS` 至新目录。在此目录的 PowerShell 整段运行，核对后解压。

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $files = @(Get-ChildItem -File -Filter 'conversation-recap-windows-*.zip')
    if ($files.Count -ne 1) { throw '文件夹中应有且仅有一个 Windows 包' }
    $zip = $files[0]
    if ($zip.Name -cnotmatch '^conversation-recap-windows(-portable-x64)?-v(\d+\.\d+\.\d+)\.zip$') {
        throw '请保留原始文件名'
    }
    $prefix = if ($Matches[1]) { 'ThreadWarp-Reader-x64' } else { 'ThreadWarp-Windows' }
    $folder = [IO.Path]::Combine($zip.DirectoryName, "$prefix-$($Matches[2])")
    $manifest = [IO.Path]::Combine($zip.DirectoryName, 'SHA256SUMS')
    if (![IO.File]::Exists($manifest)) { throw '缺少 SHA256SUMS' }
    $sha = (Get-FileHash -LiteralPath $zip.FullName -Algorithm SHA256).Hash
    $lines = @([IO.File]::ReadAllLines($manifest) | Where-Object { $_.EndsWith("  $($zip.Name)") })
    if ($lines.Count -ne 1 -or $lines[0] -ne "$sha  $($zip.Name)") {
        throw '文件名或 SHA-256 不匹配，请核对发布页'
    }
    if (Test-Path -LiteralPath $folder) { throw '请换新目录，保留原有备份' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip.FullName, $zip.DirectoryName)
    Get-Item -LiteralPath $folder
}
```

## 在浏览器里读

- **试读**　`Tab` 加回车直达工具栏。第 4 轮按 `B` 标记，`R` 续读。点「2 轮待跟进 → 选问题」，取消第 7 轮。草稿仅含第 6 轮，简报保留两轮。
- **复制**　权限受限时，点「复制原句」后按 `Ctrl+C`。长文可下载 Markdown。
- **离线阅读**　在「导出」选范围，点「下载离线网页」。双击 `.html`，点轮号跳到问答，按 `Ctrl+P` 打印。草稿仅有 Markdown。分享前核对正文。下载列表没有文件时，稍后重试。
- **选文件**　限本机普通 UTF-8 `.jsonl`，最大 96 MiB。默认目录为 `%USERPROFILE%\.gemini\antigravity\brain`，或用自定义目录。进入会话文件夹，在「文件名」粘贴 `.system_generated\logs\transcript_full.jsonl` 或逐层打开。`transcript.jsonl` 可能缺早期内容。只读所选文件。
- **隔天续读**　进度默认只留本页。用 `Read.cmd` 打开日志，按 `B` 标记已读或 `P` 收藏，点「阅读进度 → 保存进度」。在下载列表确认 `threadwarp-progress.json`。重开同一原件，点「恢复进度」选该文件。核对预览后点「合并到本页」。改写过的部分需重读，已有的标记会保留。副本、替换文件或无可靠文件标识时无法恢复。
- **等答复**　勾选「变动提醒」。本页可见时每 10 秒查文件信息。有变动时暂停，点「刷新文件」才重读。进度写入也可能提醒。
- **刷新文件**　补答列入未读。另一页已刷新时，先同步快照，再点一次重读。读取失败保留原页，写完再试。更换文件请重开 `Read.cmd`。
- **结束**　本机服务限 30 分钟，最后 5 分钟提醒。请在结束前保存进度。到时后保留本页仍可下载简报，草稿请在关闭面板前下载。`Ctrl+C` 可提前结束。[请勿转发地址](../../SECURITY.md)。

<p align="center"><img src="../images/windows-reader.png" width="720" alt="Windows 浏览器中的只读快照，第 4 轮已读，后面有三轮未读和两轮待跟进" /></p>

续读区只计未读的 2 轮。下方「待跟进 3」含第 1 轮，点「只看新增」可对齐。

<p align="center"><img src="../images/windows-save.png" width="313" alt="保存第 4 轮与 1 个收藏" /> <img src="../images/windows-restore.png" width="313" alt="用原日志核对进度后再合并" /></p>

## 手动打开浏览器

未自动打开时，复制终端里的地址。也可在解压目录用 PowerShell 运行 `.\Preview.cmd --no-open`，或用 `.\Read.cmd --no-open "D:\记录\transcript_full.jsonl"` 指定文件。按回车结束。路径可能进入终端历史，介意时请双击 `Read.cmd` 选文件。

## 轻量套件的安装与恢复

1. 从 [Google 官网](https://antigravity.google/download/)安装 Windows 桌面端和[官方 CLI](https://antigravity.google/docs/getting-started/?tab=cli)。安装器只使用 `%LOCALAPPDATA%\agy\bin\agy.exe`。先检查状态。安装或恢复时，核对提示后输入 `y` 确认，直接回车可取消。已停用、内容被改动或版本未知的插件不会被覆盖。
2. 保留整个安装目录和 `.local-backups`。重复安装同一版本时，新的解压目录无法代替原目录恢复。保存草稿，等回复结束再重开应用，在 **Plugins → Installed → ThreadWarp** 核对权限，按需选择 **⋮ → Enable**。工作区里的 `.agents/plugins/` 不启动侧栏。找不到面板时仍可用 `Read.cmd`。
3. 回退前从原目录再查状态，核对恢复目标。首次安装会退回未安装状态，升级会还原备份。重装过、启用状态或文件变动后，恢复可能被拒绝。保留目录和提示信息，勿手动删除插件或备份。

侧栏中按 `Ctrl+F` 搜索，`F3` 逐处定位。无内容时点顶部模式标签自检绑定与日志权限。仅限可信本机，暂不支持 WSL、远程或独立 IDE。

## 验证范围

[自动检查](https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml)覆盖命令行启停、选取与取消、变动提醒、双页刷新、恢复进度、下载重试和三种旧版的 CLI 升级与恢复。**[待验证]** 默认浏览器接管、客户端权限提示、[侧栏加载](https://antigravity.google/docs/sidecars/)和系统保存框。反馈请附版本与复现步骤，勿附个人日志。Windows 预览不提供 AI、桌面增强或应用内更新。
