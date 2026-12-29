# ThreadWarp 贡献指南

源码包可在独立目录里检查和构建。开工前先读 [AGENTS.md](AGENTS.md)、[系统架构全景](docs/architecture.md)、[许可说明](LICENSE.md) 和 [安全说明](SECURITY.md)。本项目采用 MIT 许可证，请只提交你有权发布的内容。

## 从干净目录开始

使用 Node.js 22.4 或更新版本，建议用当前 LTS。生成标准插件需要命令行工具 `zip` 和 `unzip`。文档与打包建议使用 Python 3.10 以上，版本测试需 Git。以下命令从源码根目录执行，无需安装 npm 依赖、登录账号或配置模型。

```sh
node scripts/check-governance.mjs
node scripts/test-public.mjs
node scripts/check-version.mjs
python3 -IB scripts/check-docs.py
node scripts/build.mjs
python3 -IB scripts/package-source.py
```

第一项在隔离目录运行七组核心测试，使用[五轮测试样例](scripts/recap-cases.mjs)和边界用例。第二项建立临时 Git 仓验证版本准备与旧版升级记录，第三项核对文档、图标、演示图和许可。标准插件目录、插件 ZIP、校验清单和源码 ZIP 都生成在 `dist/`。源码打包会检查文件清单、语法和路径，从临时解压目录重复执行离线检查并重建标准插件，核对每个文件的内容。

## 桌面与分发测试

在 macOS 中，将 `CHROME_BIN` 设为 Chrome for Testing 独立 `chrome-headless-shell` 的绝对路径，执行 `node scripts/test-public.mjs --desktop`。除七组核心测试外，还会运行窗口连接、模型跟随、断线恢复、导航、页面交互、停止处理和更新界面七组检查。使用 Node.js 24 LTS 或更新的受支持版本。临时测试资料与日常浏览器隔离。若本机系统路径中已有可用的 `agy`，部分停止测试会拒绝运行，以免误用真实账号。请在干净环境验证。

执行 `python3 -IB scripts/check-distribution.py` 可在隔离目录回归测试打包一致性、错误包拒绝与原包保全。创建版本及最终校验见[维护手册](MAINTAINING.md)。

## 专项检查

| 命令 | 前提和覆盖范围 |
| --- | --- |
| `node scripts/check-updates.mjs` | 使用内存响应和临时目录检查正式版筛选、下载限制、多窗提醒、故障与恢复。独立预览只访问本机。 |
| `node scripts/check-update-ui.cjs` | 在独立浏览器中检查浅色、深色、按钮焦点、手动选择和提示时机。更新场景由本地测试响应提供，偏好使用真实控制器保存。 |
| `node scripts/check-update-install.mjs` | 生成 Mac 包后运行，需要官方 `agy`。可在末尾追加上一个可信 Mac ZIP 的路径，在隔离 HOME 实测更新、中断和回退。 |
| `node scripts/check-selection.mjs` | 在 macOS 复核跟随模型时的缓存隔离、重连与低档选择，不访问模型账号。 |
| `node scripts/check-paragraphs.mjs` | 检查段落切分、否定、条件与单位，逐档核对原文链接。 |
| `node scripts/check-headline.mjs` | 检查首屏结论、实测数值与限制条件，避免把预期或版本号当作效果。 |
| `node scripts/check-privacy.mjs` | 离线检查公开样例的敏感字段、嵌套与截断标记是否在发送前被过滤。 |
| `node scripts/check-usage.mjs` | 由样例衍生长对话，检查分批估算和数量边界，结果写到 `verification/`。 |
| `node scripts/check-bridge.mjs` | 在 macOS 上检验本机 Unix 套接字、回执、跨窗口拒绝和清理。 |
| `node scripts/check-host.mjs` | macOS、Node.js 22.15 或更新的 22.x 版本，或 Node.js 24 及以上。用独立的无界面测试程序模拟多个窗口，验证断线恢复、同一会话冲突和异常退出清理。另在临时安装目录验证升级时只有旧服务退出。 |
| `node scripts/check-navigation.cjs` | 在 macOS 上使用 Chrome for Testing 的独立 `chrome-headless-shell` 和临时用户目录。用 `CHROME_BIN` 指定该测试程序，不使用日常浏览器和系统钥匙串。合成聊天页面覆盖分屏模型识别、中英文标签、输入框按钮、宽窄布局、跨页滚动、高亮、页面重绘、遮挡和会话切换。 |
| `python3 scripts/package-mac.py` | 在 macOS 上先完成标准构建，准备官方 `agy`、Node.js、Python 及系统命令工具。生成安装包并在隔离环境中检查安装与恢复。 |

桌面验收中的 `check-host.mjs`、`check-navigation.cjs`、`check-interactions.cjs` 和 `check-stop.cjs` 都需要独立的 `chrome-headless-shell`。用 `CHROME_BIN` 指定绝对路径。macOS 上先校验程序的本地签名和临时目录，校验失败就会停止。插件本身无需安装浏览器。

源码包不含本机历史会话、第三方插件副本、旧版本安装快照、真实模型回放或依赖这些材料的专项脚本。浏览器布局用例不代表真实客户端验收。变更主窗口适配后，还需在受支持的客户端和非敏感会话中检查首末轮跳转、折叠消息、切换会话和增强模式退出。

## 修改前后

- 从 `plugin/sidecars/recap_pane/` 查看侧栏服务、摘要分析和前端（契约见 [recap-pane.md](docs/subsystems/recap-pane.md)），从 `plugin/bridge/` 查看桌面连接与原文定位（契约见 [desktop-bridge.md](docs/subsystems/desktop-bridge.md)）。真实客户端运行侧栏时由 Antigravity 提供 `sidecar_sdk`。
- 非平凡改动（涉及行为、架构、跨文件契约、构建/测试或格式）需按 [.agents/notes/AGENTS.md](.agents/notes/AGENTS.md) 同批提交决策笔记，并通过 `node scripts/check-governance.mjs`。
- 用最短的合成对话展示原问题，并补充失败和成功两类断言。引文必须能回查到相同轮次、发言者和原文版本。客户端未显示目标时不可报告精确高亮。
- 新增分发文件时同步审查 `scripts/package-source.py` 的文件清单。更新版本时核对插件元数据、侧栏版本、健康检查以及用户说明。
- 提交说明写明改动、复现步骤、实际运行过的检查和未验证范围。只附去标识化证据。不要提交构建产物、本机日志、备份、缓存或账号配置。
