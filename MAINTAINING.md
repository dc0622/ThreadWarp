# ThreadWarp 维护手册

维护主线为 [dc0622/ThreadWarp 的 main 分支](https://github.com/dc0622/ThreadWarp)。[贡献指南](CONTRIBUTING.md)说明日常测试，[发布清单](docs/cookbook/release-checklist.md)按实际执行顺序列出版本准备、构建和发布命令。

**0.6 的社区动态只供阅读。** 选择「发布（含 Beta）」或「主线提交」后，插件会匿名查询公开记录。预发布和开发提交没有安装入口。插件只会安装 GitHub Latest 中版本更高、且校验通过的正式版。

## 选择工作目录

- **本地检查**　GitHub 自动生成的源码包带有 `ThreadWarp.code-workspace`，可在支持该格式的编辑器中运行「ThreadWarp · 离线检查」。项目提供的源码 ZIP 可直接解压，按贡献指南运行脚本。Mac 上若 `unzip` 无法正确处理中文文件名，改用 `ditto -x -k` 或 `tar -xf`。
- **准备版本**　两类 ZIP 均不含提交历史和标签。使用 `git clone https://github.com/dc0622/ThreadWarp.git` 在新目录获取完整仓库，核对上次发布的标签与提交，再把已有改动移到开发分支。禁止在源码快照上补建发布标签。

## 文件与责任

| 位置 | 维护内容 |
| --- | --- |
| [AGENTS.md](AGENTS.md) 与各目录的协作约定 | 开发边界与对应检查命令 |
| [架构说明](docs/architecture.md) | 模块、数据流与各子系统的接口约定 |
| [决策笔记](.agents/notes/AGENTS.md) | 同批记录设计取舍与备选方案，按目录管理，不建全局索引 |
| `plugin/plugin.json` 与 `plugin/sidecars/recap_pane/sidecar.json` | 插件标识、名称与原生侧栏入口。保留 `conversation-recap-sidecar` 以支持原位升级 |
| `plugin/bridge/` | 输入框按钮、窗口识别、模型跟随与主聊天定位 |
| `plugin/sidecars/recap_pane/` | `main.mjs` 提供侧栏服务，`lib/` 处理解析、模型与更新，`web/` 实现交互与布局 |
| [plugin-files.json](scripts/plugin-files.json) | 标准插件文件清单。增删运行时文件后人工核对 |
| [源码包脚本](scripts/package-source.py) | 分发清单与隐私检查。按[文档约定](docs/AGENTS.md)登记公开文档，使用公开样例制作截图并审核 [SHA-256](scripts/doc-images.json) |
| `dist/` | 同一版本的三个 ZIP、标准包展开目录、清单与 `SHA256SUMS`。仅发布三个 ZIP 和 `SHA256SUMS` |
| `.work/`、`.local-backups/`、`verification/` | 本机测试与恢复资料，排除在 Git 和发布包之外。保留仍需恢复的安装目录 |

## 准备与验收

1. 从可信来源核对上版标签。工具仅检查本地历史和内容，无法鉴定标签来源。用[公开样例](scripts/recap-cases.mjs)复现问题，保留失败断言后修复。问题单中不要粘贴真实聊天、用户日志或模型回放。
2. 按[发布清单](docs/cookbook/release-checklist.md)先预览再写入。`prepare-next.mjs` 从上版标签计算插件指纹，更新升级记录、版本、说明标题和下载链接。它不会提交、安装、打标签或推送。若中断后留下 `.prepare-next/`，先确认没有其他写入进程，对照 `.prepare-next/before/` 和当前改动恢复。
3. 仅在 [CHANGELOG.md](CHANGELOG.md) 维护版本历史，首个二级标题写本次版本号，保留旧版标题。若升级记录缺失，从可信标签恢复指纹并核对 `scripts/manage.mjs` 的版本常量和 `independent` 集合。检查双语首页与实际界面是否一致。
4. 使用 macOS、Node.js 24 LTS、Python 3.10 以上、Git、`zip`、`unzip`、官方 `agy` 和独立的 `chrome-headless-shell` 完成发布检查。无需安装 npm 包。顺序构建三个 ZIP，使用上一版的可信 Mac 包在隔离环境验证升级、调用者中断、恢复和启停状态。
5. 真实客户端需在非敏感测试会话中分别验证普通与增强启动、输入框展开收起、首尾轮定位、模型跟随与手选、停止和重开。客户端改版时另查多窗口冲突、历史链接、窄输入框、折叠长文和定位不确定的情况，见[适配手册](docs/cookbook/adapt-antigravity-upgrade.md)。真实推理会消耗额度，应由获授权的测试账号单独验证。
6. **Verify ThreadWarp** 在推送主线、向主线提交拉取请求或手动触发时运行。它在 Ubuntu 验证治理规则、核心测试、版本工具、文档和打包，不登录 Antigravity，也不安装或发布插件。

已知问题未解决、验收与提交不一致或文档使用过时实测结果时，保留本地候选，暂缓创建公开标签与发布附件。修复后用同一份最终源码重建和复验。

## 更新与社区动态

- **正式版**　更新服务读取 `dc0622/ThreadWarp` 的 `/releases/latest`。只接受非草稿、非预发布、标签符合 `v主版本.次版本.修订号` 的正式版。Mac ZIP 必须保留原始名称和结构，大小不超过 8 MiB。下载后按附件元数据核对字节数和 SHA-256，拒绝同版替换。
- **只读动态**　「最新稳定版」复用更新检查结果。另两种视图分别展示最多五条记录。开启自动检查且动态面板可见时，所选列表约每两分钟刷新一次。核对预发布标记、加载失败与手动重试。动态列表不得影响安装资格或改写升级记录。正式版说明开头可用短列表概括用户可见变化，供更新界面提取摘要。
- **多窗口与离线**　检查收起侧栏时的主窗口提醒、手动检查、同版本去重、稍后提醒、跳过、断网重试和关闭自动检查。包结构改变时，先确认上版更新器能读取新包。

## 公开发布

先检查待提交文件、许可、双语首页图片和链接，排除个人路径、聊天、凭据、安装目录与多余压缩包。按发布清单核验带注释的标签和草稿附件，确认无误后设为 Latest。不要通过试发公开版本测试提醒。

发布后核对匿名下载地址、字节数与 SHA-256，逐个比对本机原包。校验清单可以检查内容完整性，下载来源仍须确认是预期仓库。若新版出现问题，保留历史标签与可用安装包，在发布页注明影响范围，用新版本号交付修复。
