# ThreadWarp 贡献指南

开始前请阅读[协作约定](AGENTS.md)、[架构说明](docs/architecture.md)和[安全说明](SECURITY.md)。项目采用 [MIT 许可证](LICENSE.md)，请只提交你有权发布的内容。

## 从干净目录开始

以下命令用于 macOS 和 Ubuntu。Windows 预览的验收方式见下方「桌面与分发测试」。使用 Node.js 22.4 或更新版本，建议用当前 LTS。生成标准插件需要命令行工具 `zip` 和 `unzip`。文档与打包建议使用 Python 3.10 以上，版本测试需 Git。在独立的源码目录下，使用临时 `HOME`、`TMPDIR` 和 `RECAP_DISABLE_OS_CLIPBOARD=1` 执行以下命令。无需安装 npm 依赖、登录账号或配置模型。

```sh
node scripts/check-governance.mjs --self-test &&
node scripts/check-governance.mjs &&
node scripts/test-public.mjs &&
node scripts/preview.mjs --check &&
node scripts/check-version.mjs &&
python3 -IB scripts/check-docs.py &&
node scripts/build.mjs &&
python3 -IB scripts/package-windows.py &&
python3 -IB scripts/package-source.py
```

- **协作规范与测试**　先用反例检查治理脚本，再验证实际文档和决策笔记。[测试入口](scripts/test-public.mjs)在隔离目录用[五轮公开样例](scripts/recap-cases.mjs)和边界用例运行八组核心测试。
- **首页样例**　[预览脚本](scripts/preview.mjs)在临时目录创建独立的七轮对话，核对第六轮原句和「生产环境尚未验证」的前提。手动查看时执行 `node scripts/preview.mjs`，访问终端显示的本机地址，按 `Ctrl+C` 结束。
- **版本与文档**　`check-version.mjs` 在临时 Git 仓库中验证版本准备与升级记录。`check-docs.py` 检查源码包内的文档、链接、图标、演示图和许可。
- **构建**　标准插件目录、插件 ZIP、清单、Windows 套件和源码 ZIP 生成在 `dist/`。源码包会在临时目录解压，重新检查治理规则、文档和离线测试，重建标准插件并逐个文件核对。

## 桌面与分发测试

在 macOS 中，将环境变量 `CHROME_BIN` 设置并导出为 Chrome for Testing 独立 `chrome-headless-shell` 的绝对路径，执行 `node scripts/test-public.mjs --desktop`。除八组核心测试外，还会运行窗口连接、模型跟随、断线恢复、导航、页面交互、停止处理、更新界面和增强模式界面八组桌面检查。使用 Node.js 24 LTS 或更新的受支持版本。临时测试资料与日常浏览器隔离。若本机系统路径中已有可用的 `agy`，部分停止测试会拒绝运行，以免误用真实账号。请在干净环境验证。

验证 [Windows 预览版](docs/cookbook/windows-preview.md)时，使用同一提交的源码和 Ubuntu Node 24 作业产物 `threadwarp-standard`，将标准 ZIP、两个 Windows ZIP 和 `manifest.sha256.json` 放在 `dist/`。

- **标准插件**　在原生 Windows 使用 Node 24，将 `CHROME_BIN` 指向[工作流](https://github.com/dc0622/ThreadWarp/actions/workflows/verify.yml)指定的独立 `chrome-headless-shell.exe`，运行 `node scripts/check-windows.mjs --require-windows`。记录系统、浏览器和被测包摘要。
- **便携阅读器**　按[发布清单](docs/cookbook/release-checklist.md)在准备阶段取得官方 Windows x64 ZIP，设置 `THREADWARP_NODE_ZIP`。构建标准插件后，执行 `python3 -IB scripts/package-portable.py "$THREADWARP_NODE_ZIP"`。Windows 原生作业验证随包运行时签名，在临时用户的 PATH 仅保留 System32，复验两个命令入口与长对话阅读。
- **套件与安装**　CI 用独立临时用户目录和固定摘要的官方 Windows CLI 验证严格校验、插件注册、升级、恢复和中断保护。个人机器只运行不改动安装的离线检查。请分开记录浏览器、CLI 和 Antigravity 内的结果，未操作过真实桌面端时保留预览标记。

执行 `python3 -IB scripts/check-distribution.py` 可离线验证四个无需外部输入的包，追加 `--node-zip "$THREADWARP_NODE_ZIP"` 则验证全部五个。检查覆盖跨时区重建、损坏输入、失败后保留原包和源码回验。创建版本及最终校验见[维护手册](MAINTAINING.md)。

## 专项检查

| 命令 | 前提和覆盖范围 |
| --- | --- |
| `node scripts/check-windows.mjs` | 先构建标准 ZIP，配置独立浏览器。用解压的插件执行六组离线测试，再检查中文路径、CRLF 日志、原文高亮、收藏和 Markdown 下载。在 Mac 上执行只验证本机行为。 |
| `python3 -IB scripts/package-windows.py` | 核对标准包与清单后生成 Windows 套件，包含同一份插件与双击入口。 |
| `node scripts/windows/check-manager.mjs --kit "$KIT"` | 将 `KIT` 设为含 `Install.cmd` 的解压目录。只检查文件、清单与升级记录，不注册插件。 |
| `node scripts/check-updates.mjs` | 用本地响应和临时目录检查正式版筛选、下载限制、多窗提醒、旧窗口与重试状态、只读动态缓存和限流。 |
| `node scripts/check-update-ui.cjs` | 在独立浏览器中检查主题、焦点、提醒、切换来源、刷新失败和手动重试。用本地响应提供更新数据，由真实控制器保存偏好。 |
| `node scripts/check-update-install.mjs` | 生成 Mac 包后运行，需要官方 `agy`。可在末尾追加上一个可信 Mac ZIP 的路径，在隔离 HOME 实测更新、中断和回退。 |
| `node scripts/check-enhanced.mjs` | 在临时目录检查增强偏好跨窗同步、直启图标管理和重启失败处理，不启动真实客户端。 |
| `node scripts/check-enhanced-ui.cjs` | 在独立浏览器中检查增强模式开关、重启确认、连接状态、窄窗布局及与更新卡片的交互。 |
| `node scripts/check-selection.mjs` | 在 macOS 复核跟随模型时的缓存隔离、重连与低档选择，不访问模型账号。 |
| `node scripts/check-paragraphs.mjs` | 检查段落切分、否定、条件与单位，逐档核对原文链接。 |
| `node scripts/check-headline.mjs` | 检查首屏结论、实测数值与限制条件，避免把预期或版本号当作效果。 |
| `node scripts/check-privacy.mjs` | 离线检查公开样例的敏感字段、嵌套与截断标记是否在发送前被过滤。 |
| `node scripts/check-usage.mjs` | 由样例衍生长对话，检查分批估算和数量边界，结果写到 `verification/`。 |
| `node scripts/check-bridge.mjs` | 在 macOS 上检验本机 Unix 套接字、回执、跨窗口拒绝和清理。 |
| `node scripts/check-host.mjs` | macOS、Node.js 22.15 或更新的 22.x 版本，或 Node.js 24 及以上。用独立的无界面测试程序模拟多个窗口，验证断线恢复、同一会话冲突和异常退出清理。另在临时安装目录验证升级时只有旧服务退出。 |
| `node scripts/check-navigation.cjs` | 在 macOS 上使用 Chrome for Testing 的独立 `chrome-headless-shell` 和临时用户目录。用 `CHROME_BIN` 指定该测试程序，不使用日常浏览器和系统钥匙串。合成聊天页面覆盖分屏模型识别、中英文标签、输入框按钮、宽窄布局、跨页滚动、高亮、页面重绘、遮挡和会话切换。 |
| `python3 -IB scripts/package-mac.py` | 在 macOS 上先完成标准构建，准备官方 `agy`、Node.js、Python 及系统命令工具。生成安装包并在隔离环境中检查安装与恢复。 |

Mac 验收检查测试浏览器的本地签名。Windows CI 核对 Chrome for Testing 的 ZIP 与可执行文件各自的 SHA-256。两者均要求全新的临时用户目录，校验失败时停止。插件本身无需安装测试浏览器。

手动运行 Verify ThreadWarp 时，[Edge 检查](scripts/windows/check-edge.mjs)还会在 GitHub 托管的 Windows x64 临时机上，分别对轻量套件和便携版执行同一组阅读、续读和导出操作。查看两条 `edgeReader` 记录，核对版本、进程数、搜索返回轮次及下载结果。检查只启动通过微软签名验证的预装 Edge，使用新的资料目录。系统默认浏览器接管、资源管理器双击和 Antigravity 桌面端需单独验收。

源码包不含本机历史会话、第三方插件副本、旧版本安装快照、真实模型回放或依赖这些材料的专项脚本。浏览器布局用例不代表真实客户端验收。变更主窗口适配后，还需在受支持的客户端和非敏感会话中检查首末轮跳转、折叠消息、切换会话和增强模式退出。

## 修改前后

- 从 `plugin/sidecars/recap_pane/` 查看侧栏服务、摘要分析和前端（契约见 [recap-pane.md](docs/subsystems/recap-pane.md)），从 `plugin/bridge/` 查看桌面连接与原文定位（契约见 [desktop-bridge.md](docs/subsystems/desktop-bridge.md)）。真实客户端运行侧栏时由 Antigravity 提供 `sidecar_sdk`。
- 涉及行为、架构、跨文件约定、构建流程、测试策略或格式的改动，需按[笔记规范](.agents/notes/AGENTS.md)同批提交决策笔记，并通过 `node scripts/check-governance.mjs`。
- 用最短的合成对话展示原问题，并补充失败和成功两类断言。引文必须能回查到相同轮次、发言者和原文版本。客户端未显示目标时不可报告精确高亮。
- 新增公开治理文档时按[文档约定](docs/AGENTS.md)登记篇幅上限。新增其他分发文件时核对 `scripts/package-source.py`。版本变化只写入 [CHANGELOG.md](CHANGELOG.md)，同时核对插件元数据、侧栏版本、健康检查和双语首页的下载链接。
- 提交说明写明改动、复现步骤、实际运行过的检查和未验证范围。只附去标识化证据。不要提交构建产物、本机日志、备份、缓存或账号配置。
