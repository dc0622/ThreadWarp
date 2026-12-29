# 更新、安装和发布包

[侧栏服务](../../plugin/sidecars/recap_pane/main.mjs)只在本机 macOS 原生侧栏具备宿主界面令牌且未通过 SSH 运行时注册 `/api/update`。独立预览没有更新服务。

## 哪些操作会访问 GitHub

[更新卡片](../../plugin/sidecars/recap_pane/web/updates.js)通过[更新服务](../../plugin/sidecars/recap_pane/lib/updates.mjs)查询 [GitHub 公开接口](../../plugin/sidecars/recap_pane/lib/github-release.mjs)。请求目标固定为 `dc0622/ThreadWarp`，无需 GitHub 登录，不发送会话内容或标识。

| 入口 | 请求与展示 | 对安装的影响 |
| --- | --- | --- |
| 最新稳定版 | 默认约每两分钟检查一次 `releases/latest`，也能手动检查。显示标题、发布日期和最多三条发布要点 | 唯一的候选版本来源 |
| 发布（含 Beta） | 用户选中后查询 `releases`，最多显示五条公开发布记录，标明预发布版本 | 仅供浏览 |
| 主线提交 | 用户选中后查询 `commits` 的 `main` 分支，最多显示五条提交 | 仅供浏览 |

发布记录和主线提交只在进程内缓存，按纯文本显示。浏览列表不写入安装记录。关闭卡片会重置为稳定版，切换列表时丢弃上一次选择的迟到响应。

- **选择列表**　`activity` 请求按来源合并正在进行的查询。成功结果缓存 15 秒，普通错误缓存 5 秒。
- **手动刷新**　`mode=refresh` 跳过普通缓存，仍复用同一来源正在进行的请求，并遵守 GitHub 限流等待时间。关闭自动检查后仍能手动刷新。
- **自动刷新**　开启自动检查且页面和卡片可见时，所选列表约每两分钟刷新一次。`mode=auto` 发起查询前复核共享开关和安装状态。后台刷新失败时保留已有记录并标明结果过期。

多个窗口通过 `~/Library/Application Support/ThreadWarp/update-state.json` 共享正式版信息、检查时间和提醒偏好。回读状态时，仅运行当前安装版本的窗口可以清理过期的安装错误，避免等待重启的旧窗口清掉重试提示。状态文件禁止跟随符号链接。过期锁先改名再清理，正常释放锁时核对设备号与文件编号。GitHub 限流时延后请求，「稍后」推迟 24 小时，「跳过此版」只针对所选版本。

## 点击「立即更新」后

1. 再次查询最新正式版，核对三段数字版本、发布地址、唯一同名 Mac ZIP、字节数和 SHA-256。拒绝草稿、预发布、降级、同版替换或超过 8 MiB 的包。下载只允许指定的 GitHub 主机和有限次数的跳转。
2. [独立安装进程](../../plugin/sidecars/recap_pane/lib/install-update.mjs)检查 ZIP 条目、版本及内外层插件的一致性。安装完成后写入可供其他窗口核对的结果。版本清单变化本身不能证明安装成功。
3. 包内 [manage.mjs](../../scripts/manage.mjs) 核对既有安装的指纹，遇到未知改动停止覆盖。变更前备份至本次安装目录中的 `.local-backups/versions/`，经官方 `agy` 安装并保留启停状态。应用内升级的安装目录位于 `Updates/` 下。恢复时需核对安装目录、实例和回执，见[恢复说明](../../安装说明.md)。

侧栏在 Electron 下运行时，安装子进程沿用宿主可执行文件，显式设置 `ELECTRON_RUN_AS_NODE=1` 与 `ELECTRON_NO_ASAR=1`，通过真实文件系统核对安装包。子进程只接收指定环境变量。携带事务编号的请求还要核对独立回执中的编号、原版、目标版和成功状态。增强模式只把已知错误类别传给主窗口，遇到未知错误提示核对版本，不回显路径或进程输出。

## 五种发布包

| 产物 | 构建依据 |
| --- | --- |
| [标准插件](../../scripts/build.mjs) | 只包含[运行时清单](../../scripts/plugin-files.json)中的文件 |
| [Mac 安装包](../../scripts/package-mac.py) | 插件目录、标准 ZIP、校验清单、安装工具和说明 |
| [Windows 轻量套件](../../scripts/package-windows.py) | 标准插件、清单、升级指纹、五个入口与本地阅读器 |
| [Windows x64 便携版](../../scripts/package-portable.py) | 两个阅读入口、页面和服务、官方 Node.js 运行时与许可。不含安装器或插件注册文件 |
| [源码包](../../scripts/package-source.py) | 源码、测试、公开文档、审核过的截图及[指定范围的决策笔记](../AGENTS.md) |

两种 Windows ZIP 共用[写入流程](../../scripts/package-windows.py)。先核对标准包，临时文件写好后，再核对源码、标准包、清单和原有输出。便携版还要复查 Node.js 归档。全部一致才替换目标文件。

[Windows 安装器](../../scripts/windows/manage-windows.mjs)通过用户目录中的官方 CLI 注册插件。替换前核对版本、启用状态和文件指纹，在解压目录的 `.local-backups` 中保留恢复记录和原版。恢复要求目录、注册实例和启用状态相符。中断后先查状态，按 [Windows 指南](../cookbook/windows-preview.md)恢复。[原生检查](../../scripts/windows/check-native.mjs)为每个已登记的升级基线分别创建临时用户，比较安装和回退的检查结果。

[版本准备工具](../../scripts/prepare-next.mjs)从可信的本地 Git 标签计算上版插件指纹。完整仓库涉及八个文件，包含两份版本配置、五份说明和 `scripts/manage.mjs`。维护者另写[变更记录](../../CHANGELOG.md)。五个包固定条目时间与权限，按[发布清单](../cookbook/release-checklist.md)验证构建、升级、恢复和正式附件。

[更新逻辑测试](../../scripts/check-updates.mjs) · [更新界面测试](../../scripts/check-update-ui.cjs) · [跨版本安装测试](../../scripts/check-update-install.mjs)
