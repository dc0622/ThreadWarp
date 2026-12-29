# 实操手册：适配 Antigravity 新版本升级

当 Antigravity 发布新版本导致增强模式入口消失、模型跟随失效、主聊天跳转不准确或日志解析异常时，按以下编号步骤排查和适配。

## 步骤 1：先用内置自检区分故障层

1. 在 Antigravity 打开任意非敏感会话，展开 ThreadWarp 侧栏，点击顶部「导出 → 环境与客户端兼容自检 → 运行自检」。
2. 根据状态码定位归属层：
   - **会话目录异常 / 无法解析日志** → 进入步骤 2（检查 `paths.mjs` 与 `transcript.mjs`）。
   - **`agy` CLI 不可用或模型列表为空** → 进入步骤 3（检查 `agy.mjs`）。
   - **主对话桥接显示 `no_devtools_port` / `pane_not_open` / `attaching`** → 进入步骤 4（检查 `host.mjs`、`desktop.mjs`、`turns.mjs`）。

## 步骤 2：适配会话目录或日志格式变化

1. 核对 `plugin/sidecars/recap_pane/lib/paths.mjs` 中宿主目录环境变量与会话 ID 校验规则，确保不破坏 `symlink_escape_blocked` 与 `O_NOFOLLOW` 约束。
2. 若日志行结构或工具结果字段新增变体，在 `plugin/sidecars/recap_pane/lib/transcript.mjs` 中新增兼容分支，保持旧日志可读且不引入双重别名污染核心摘要器。
3. 在 `scripts/check-source.mjs` 补充最小合成用例并运行：

```sh
node scripts/check-source.mjs && node scripts/check-privacy.mjs
```

## 步骤 3：适配 `agy` CLI 路径或输出变更

1. 检查 `plugin/sidecars/recap_pane/lib/agy.mjs` 的 `findAgyBinary` 候选路径与 `parseModels` 解析器。
2. 在 `scripts/check-source.mjs` 为新输出格式补一条离线单测，运行：

```sh
node scripts/check-source.mjs
```

## 步骤 4：适配主窗口桥接、控件文案或 DOM 结构

1. 用只读方式检查端口探测结果（绝不重启客户端）：

```sh
./启动增强模式.command --check
```

2. 若为新渠道包名或端口文件路径变化，更新 `plugin/bridge/host.mjs` 与 `启动增强模式.command`。
3. 若为主窗口控件文案、模型选择器、折叠按钮或气泡层级变化，在 `plugin/bridge/desktop.mjs` 与 `plugin/bridge/turns.mjs` 中优先补充多语言匹配或 React Fiber 探测，严禁依赖易碎哈希类名，且不得把 `schedule()` 改为固定毫秒节流。
4. 在 `scripts/check-navigation.cjs` 用最小合成 DOM 复现新结构并验证：

```sh
node scripts/check-bridge.mjs && \
node scripts/check-selection.mjs && \
CHROME_BIN=<chrome-headless-shell> node scripts/check-host.mjs && \
CHROME_BIN=<chrome-headless-shell> node scripts/check-navigation.cjs
```

## 步骤 5：落盘决策笔记与终检

1. 若改动触及跨文件契约、兼容边界或协议演进，在 `.agents/notes/implemented/bridge/` 或对应分类新增笔记（保留旧笔记结论不变）。
2. 执行治理与离线检查确认无回归：

```sh
node scripts/check-governance.mjs && node scripts/test-public.mjs
```
