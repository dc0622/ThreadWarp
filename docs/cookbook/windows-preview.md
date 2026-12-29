# Windows 预览版

**只想读对话？** Windows x64 选便携版，内含 Node.js，解压后双击 `Preview.cmd` 试读或 `Read.cmd` 选日志。已有 [Node.js](https://nodejs.org/) 22.4 以上版本或要安装插件，选轻量套件。

| 想做什么 | 双击 | 需要 |
| --- | --- | --- |
| 试读七轮公开样例 | `Preview.cmd` | 任一包和本机浏览器 |
| 打开一份本机日志 | `Read.cmd` | 同上，系统 PowerShell 提供文件选择器 |
| 检查插件与恢复记录 | `Status.cmd` | 轻量套件和官方 Windows CLI |
| 注册插件或升级已知旧版 | `Install.cmd` | 同上，使用同一用户的 Antigravity App |
| 撤销本次安装或升级 | `Restore.cmd` | 同上，保留实际安装时的整个目录 |

## 先核对下载

在[正式版发布页](https://github.com/dc0622/ThreadWarp/releases/latest)下载便携版 `windows-portable-x64` 或轻量套件 `windows-v`，和同版 `SHA256SUMS` 放进新文件夹。在该目录的 PowerShell 里整段运行以下命令。只校验并解压，不启动插件。打开输出的目录即可看到入口。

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

- **试读**　打开后按 `Tab` 再按回车直达工具栏。点第 6 轮的「1840 毫秒降到 190 毫秒」核对原句。给第 4 轮按 `B`，按 `R` 续读第 5 轮。点「只看新增 → 待跟进 2」，从高亮提示核对当时未验证的原句。在续读卡片点「2 轮待跟进 → 选问题」，取消第 7 轮。预览和下载只保留第 6 轮，增量简报仍含两轮。
- **复制**　用浏览器复制已核对的原句。权限受限时，在原文窗口点「复制原句」，再按 `Ctrl+C` 复制已选中的文字。长文可直接下载 Markdown。
- **选文件**　选择本机 Antigravity 的普通 UTF-8 `.jsonl` 文件，最大 96 MiB。通常从默认数据目录开始选择。路径为 `%USERPROFILE%\.gemini\antigravity\brain`，客户端也可指定其他位置。进入目标会话的 `.system_generated\logs`，优先选 `transcript_full.jsonl`。较小的 `transcript.jsonl` 可能缺早期内容。只解析选定文件，已读和收藏只在当前标签页保留。
- **刷新文件**　有新消息时手动点一次。标记已读后才收到的答复会重新列入未读。另一页已刷新过时，当前页先同步那份快照，再点一次才读文件。读取失败时保留原视图，等写入完成后重试。文件被替换或要换对话时，重新运行 `Read.cmd`。
- **结束**　浏览器未自动打开时，复制命令窗口里的本机地址。先下载要保留的结果，再在命令窗口按 `Ctrl+C`，服务最长运行 30 分钟。每次启动使用临时地址，已读和收藏不跨次延续。请勿转发地址，详见[隐私说明](../../SECURITY.md)。

<p align="center"><img src="../images/windows-reader.png" width="720" alt="Windows 浏览器中的只读快照，第 4 轮已读，后面有三轮未读和两轮待跟进" /></p>

续读卡片只统计未读的 2 轮待跟进。下方「待跟进 3」还包含第 1 轮，点「只看新增」即可对齐。

## 轻量套件的安装与恢复

1. 从 [Google 官网](https://antigravity.google/download/)安装 Windows 桌面端和[官方 CLI](https://antigravity.google/docs/getting-started/?tab=cli)。安装器只使用 `%LOCALAPPDATA%\agy\bin\agy.exe`。先检查状态。安装或恢复时，核对提示后输入 `y` 确认，直接回车可取消。已停用、内容被改动或版本未知的插件不会被覆盖。
2. 保留整个安装目录和 `.local-backups`。重复安装同一版本时，新的解压目录无法代替原目录恢复。保存草稿，等回复结束再重开应用，在 **Plugins → Installed → ThreadWarp** 核对权限，按需选择 **⋮ → Enable**。工作区里的 `.agents/plugins/` 不启动侧栏。找不到面板时仍可用 `Read.cmd`。
3. 回退前从原目录再查状态，核对恢复目标。首次安装会退回未安装状态，升级会还原备份。重装过、启用状态或文件变动后，恢复可能被拒绝。保留目录和提示信息，勿手动删除插件或备份。

如果能进入侧栏，可在非敏感会话中用 `Ctrl+F` 搜索，再按 `F3` 逐处定位。没有内容时，点顶部的阅读模式标签打开自检，核对是否已绑定当前会话、日志是否可读。只在可信本机上处理个人文件，WSL、远程和独立 IDE 不在预览范围内。

## 验证范围

[自动检查](https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml)覆盖两个包的入口、文件选择与取消、浏览器双页刷新、草稿下载和两种旧版的 CLI 升级与恢复。**[待验证]** 客户端权限提示、[侧栏加载](https://antigravity.google/docs/sidecars/)与系统下载保存对话框。反馈请附版本和复现步骤，勿附个人日志。Windows 预览不提供 AI、桌面增强或应用内更新。
