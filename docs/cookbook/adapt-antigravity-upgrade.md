# 适配 Antigravity 新版本

## 1. 从侧栏自检定位问题

在非敏感会话中打开 **导出 → 环境与客户端兼容自检 → 运行自检**。自检只读取本机状态，不查询模型目录、不执行推理，也不验证日志能否完整解析。

| 界面提示或现象 | 下一步 |
| --- | --- |
| 插件版本与磁盘版本不同，或出现「已换版，请重启客户端」 | 保存工作和草稿，等回复结束后完全退出并重开 |
| 会话目录「未检测到 brain/」，或显示「只读就绪」但缺少轮次 | 检查会话目录和转录格式，见第 2 节 |
| 官方 CLI (agy)「未找到（仅本地模式）」 | 检查可执行文件，见第 3 节 |
| 主对话桥接「标准侧栏（未开增强端口）」 | 普通启动时符合预期。已开启增强模式时见第 4 节 |
| 「端口就绪，侧栏待同步」或「正在连接主窗口」 | 在同一聊天重新展开侧栏，持续未连接时见第 4 节 |

## 2. 复核会话目录和转录格式

以下 `lib/` 指 `plugin/sidecars/recap_pane/lib/`。检查 `lib/paths.mjs` 的数据目录与会话 ID 识别，保留符号链接、硬链接和文件类型检查。用[公开样例](../../scripts/recap-cases.mjs)在 `scripts/check-source.mjs` 复现格式差异，再修改 `lib/transcript.mjs`。同时检查旧格式和工具结果的轮次归属。

```sh
node scripts/check-source.mjs && node scripts/check-privacy.mjs
```

## 3. 区分 CLI 路径与模型列表

自检中「可用」仅表示 `findAgyBinary()` 找到可执行文件。若「模型」面板的列表为空，单独检查 `lib/agy.mjs` 中 `readModelDirectory()` 的重试条件和 `parseModels()` 的格式识别。用公开的输出格式补充离线用例。

```sh
node scripts/check-source.mjs
```

## 4. 复核增强模式

以下命令只读检查端口与本机会话窗口，不启动或切换客户端。

```sh
./启动增强模式.command --check
```

端口不可用时检查 `plugin/bridge/host.mjs` 和启动脚本的路径。已连接但入口、模型或高亮异常时，检查 `desktop.mjs` 与 `turns.mjs` 的控件文案、折叠结构和组件状态。保留 `schedule()` 按动画帧调度，避免依赖打包生成的类名。

在 `scripts/check-navigation.cjs` 用合成页面复现，按[贡献指南](../../CONTRIBUTING.md)设置 `CHROME_BIN` 后执行。

```sh
node scripts/check-bridge.mjs &&
node scripts/check-selection.mjs &&
node scripts/check-host.mjs &&
node scripts/check-navigation.cjs
```

## 5. 检查回归

协议或兼容边界有变时补充[决策笔记](../../.agents/notes/AGENTS.md)。分别确认普通启动的本地功能和增强启动的首尾轮定位。仅通过模拟页面检查时，注明真实客户端尚未验证。

```sh
node scripts/check-governance.mjs && node scripts/test-public.mjs
```
