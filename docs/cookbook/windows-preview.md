# 在 Windows 预览标准侧栏

Windows 预览范围包括本地复盘、精确搜索、侧栏原文核对、收藏和 Markdown 导出。**Windows 上的 Antigravity App 能否加载 ThreadWarp 面板，仍需在对应客户端版本上实测。** 自动检查覆盖标准插件、本地服务和独立浏览器界面。

[Google 官方下载页](https://antigravity.google/download/)提供 Windows 桌面端和 CLI。[官方 Sidecars 文档](https://antigravity.google/docs/sidecars/)将此功能列在 Antigravity App 下，并明确工作区 `.agents/plugins/` 中的插件不会启动 sidecar。请使用 Windows 原生桌面端、PowerShell、官方 `agy` 和 Node.js 24 LTS，均在同一个 Windows 用户下运行。WSL、远程会话和独立 IDE 不在预览范围内。

## 核对环境与安装包

从 [ThreadWarp 正式版](https://github.com/dc0622/ThreadWarp/releases/latest)下载同一版本的 `conversation-recap-sidecar-v*.zip` 和 `SHA256SUMS`，放进一个新的本地文件夹。在该文件夹打开 PowerShell。先检查命令是否可用。

```powershell
node --version
agy --version
agy plugin list
```

找不到 `agy` 时，请按[官方 CLI 入门指南](https://antigravity.google/docs/getting-started/?tab=cli)检查安装和 PATH。默认目录是 `$env:LOCALAPPDATA\agy\bin`。已有 `conversation-recap-sidecar` 时先核对来源和版本，避免覆盖本地修改。以下命令只校验、解压和验证插件结构。

```powershell
$ErrorActionPreference = 'Stop'
$files = @(Get-ChildItem -File -Filter 'conversation-recap-sidecar-v*.zip')
if ($files.Count -ne 1) { throw '当前目录应只有一个标准插件包' }
$zip = $files[0]
$sha = (Get-FileHash -LiteralPath $zip.FullName -Algorithm SHA256).Hash
if ((Get-Content -LiteralPath .\SHA256SUMS) -notcontains "$sha  $($zip.Name)") {
    throw '文件名或 SHA-256 不匹配，请核对下载版本'
}
$folder = Join-Path $zip.DirectoryName $zip.BaseName
if (Test-Path -LiteralPath $folder) { throw '请使用新的解压目录' }
Expand-Archive -LiteralPath $zip.FullName -DestinationPath $folder
agy plugin validate --strict "$folder"
if ($LASTEXITCODE -ne 0) { throw '严格校验失败，停止安装' }
```

## 启用与核对

仅在严格校验成功且未安装同名插件时，在同一 PowerShell 窗口执行[官方本地目录安装命令](https://antigravity.google/docs/build-plugins/)。

```powershell
agy plugin install "$folder"
if ($LASTEXITCODE -ne 0) { throw '插件未安装成功' }
agy plugin list
```

1. 在 Antigravity App 的 **Plugins → Installed** 找到 ThreadWarp。按[插件权限说明](https://antigravity.google/docs/plugins/)，带有权限声明的插件可能需要从 **⋮ → Enable** 确认权限。核对内容后再启用。
2. 打开非敏感测试会话，检查能否进入侧栏。用 `Ctrl+F` 搜索同一轮出现多次的词，切换到末处，再打开原文检查高亮。标记已读后检查增量导出的起始轮次。
3. 找不到面板时，先检查插件状态、桌面端版本、Node 版本和是否为本地会话。插件列表能看到条目只说明注册成功。反馈时只附版本、复现步骤和公开样例，勿附聊天、路径或账号信息。

Windows 预览不提供 AI 复盘、语义搜索、Mac 增强模式、主聊天跳转、跟随模型或客户端内安装更新。可以标记已读、查看变化、生成追问草稿和导出简报。只需要标准插件 ZIP，无需运行任何 `.command` 文件。要停用，可在插件管理页关闭 ThreadWarp。

## 自动检查覆盖范围

[工作流](https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml)将 Ubuntu 构建的标准 ZIP 和校验清单交给 `windows-latest`。仅在 CI 准备阶段下载独立的 [Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/159.0.8154.112.json)，分别核对压缩包和可执行文件的 SHA-256。安装插件无需下载测试浏览器。

[检查脚本](../../scripts/check-windows.mjs)逐文件比对源码，在临时用户目录内运行六组公开用例，用含中文和空格的路径和 CRLF 日志验证追加、截断、原文定位与 Markdown 内容。独立浏览器从本机回环地址打开侧栏，输入“240 毫秒”，核对第 2 轮原文高亮和星标，再把自选轮次下载成文件，逐字节比对预览。检查还覆盖窄窗、宽窗和页面对外请求。

测试不安装插件，不访问账号、模型、日常浏览器资料或系统剪贴板。宿主菜单、插件启用和系统保存对话框仍需单独验证。
