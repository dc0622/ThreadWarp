# ThreadWarp 维护手册

以 [dc0622/ThreadWarp](https://github.com/dc0622/ThreadWarp) 的 `main` 为维护主线。完整 Git 仓库提供 `ThreadWarp.code-workspace`、问题模板和手动检查工作流。源码 ZIP 保留插件、构建工具、演示图与离线测试，可在独立目录运行。

## 文件与责任

| 位置 | 用途 |
| --- | --- |
| `plugin/plugin.json` 与 `plugin/sidecars/recap_pane/sidecar.json` | 安装标识、插件名称和原生侧栏入口。保留 `conversation-recap-sidecar` 内部标识以便升级。 |
| `plugin/bridge/` | 输入框按钮、当前窗口、模型读取和原文定位。随桌面端升级重点复查。 |
| `plugin/sidecars/recap_pane/lib/` | 对话解析、分段、摘要、证据校验、本机缓存和模型调用。 |
| `plugin/sidecars/recap_pane/web/` | 界面、无障碍标签、键盘操作、颜色和布局。 |
| `scripts/plugin-files.json` | 安装包允许进入的文件。新增或删除文件后需人工复查并更新。 |
| `scripts/package-source.py` 与 `scripts/doc-images.json` | 源码 ZIP 文件清单与已审核截图的 SHA-256。只允许使用公开样例，不可直接导入真实界面截图。 |
| `dist/` | 当前版本三个 ZIP、标准包展开目录、清单和 SHA256SUMS。仅发布三个 ZIP 与 SHA256SUMS。 |
| `.work/`、`.local-backups/`、`verification/` | 本机测试和恢复资料，不进 Git，不进发布包。禁止清理用户仍需恢复的安装目录。 |

## 修改和版本准备

1. 从可信来源核对上次发布的 Git 标签及提交，确认本地分支含有该标签。测试工具只检查本地记录和内容，不联网鉴定标签来源。
2. 从独立分支开发，先用[公开样例](scripts/recap-cases.mjs)复现并保留失败断言，修复后复测。不要把用户日志、模型回放或完整聊天传入问题单。
3. 确定新版本号后先预览。以下以 0.3.7 升至 0.3.8 为例。

```sh
node scripts/prepare-next.mjs 0.3.8
node scripts/prepare-next.mjs 0.3.8 --write
git diff --check
git diff
```

工具从已提交的上版插件文件计算指纹，更新升级识别表、插件及侧栏版本、说明标题与当前下载链接。它不会提交、创建标签、安装或推送。强制中断后如留下 `.prepare-next/`，对照 `.prepare-next/before/` 和当前改动恢复，确认没有其他写入进程再处理该目录。手工更新[变更记录](CHANGELOG.md)，对照实际演示检查文案和截图。

## 发布前检查

在干净工作目录顺序执行。Node.js 24 LTS、Git、Python 3.10 以上、`zip`、`unzip` 为推荐构建环境。Mac 包需要 macOS 和官方 `agy`。无需安装 npm 包。

```sh
node scripts/test-public.mjs
node scripts/check-version.mjs
python3 -IB scripts/check-docs.py
python3 -IB scripts/check-distribution.py
node scripts/build.mjs
python3 -IB scripts/package-mac.py
python3 -IB scripts/package-source.py
python3 -IB scripts/verify-release.py --write-checksums
python3 -IB scripts/verify-release.py
(cd dist && shasum -a 256 -c SHA256SUMS)
```

- 不要在同一输出目录并行构建和安装。将历史版本 ZIP 保存在单独的归档目录。校验器会拒绝当前 `dist/` 中的其他附件。
- macOS 桌面测试还需独立的 `chrome-headless-shell`，见[贡献指南](CONTRIBUTING.md)。在非敏感对话实测输入框展开和收起、首尾轮定位、主模型跟随、主动选择、停止和重新打开。用自己的非敏感测试账号验证模型时会产生用量。
- 当桌面端升级，分别对普通启动和增强启动测试。检查多个标签、同名历史链接、同一会话两个窗口、窄输入框有长模型名、原文折叠和无法精确定位的情况。核对升级前后启停状态及恢复结果。
- 运行 GitHub Actions 里的 **Verify ThreadWarp**，可手动选择分支验证 Ubuntu 上的核心测试、文档和源码构建。它不使用 Antigravity 登录，不安装插件，不发布产物。实际桌面效果另行验证。

## 创建发布

检查待提交文件清单、产品版本、许可证、README 图片和链接，确认没有本机路径、个人聊天、凭据、安装目录或多余压缩包。使用经审阅的提交打带注释的 `v` 版本标签。GitHub Release 从该标签创建，先在草稿中核对四个附件的名称、大小和校验值，再发布。校验清单只能核对完整性，下载来源仍应是预期仓库。

发布后，在新目录检出标签并重跑核心测试。从发布页下载三个 ZIP 和 SHA256SUMS，对下载目录运行 `shasum -a 256 -c SHA256SUMS`，并同本机原包逐字节比对。检查 README 的 Mac 下载链接、版本链接及所有图片。若新版有问题，保留历史标签和可用安装包，在发布页标明影响范围，修复后使用新版本号，避免同号分发不同内容。
