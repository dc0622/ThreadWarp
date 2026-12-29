# 子系统契约：侧栏服务、离线引擎与前端 UI

对应源码：`plugin/sidecars/recap_pane/`。本页记录该子系统当前的接口契约、安全红线与 UI 布局不变量。

## 1. 服务端接口与安全边界（`main.mjs` / `lib/paths.mjs`）

- **核心端点**：`/api/health`、`/api/index`、`/api/recap`、`/api/original`、`/api/assist`、`/api/copy`、`/api/update`、`/api/compat`。
- **路径与文件读取红线**：
  - `resolveTranscriptFiles` 使用 `lstatSync` 检查会话目录，遇到符号链接立即返回 `symlink_escape_blocked`。
  - `readSafeFileUtf8` 使用 `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` 打开日志，校验普通文件、单硬链接（`nlink === 1`）与 96 MiB 体积上限。
  - 会话 ID 校验兼容标准 UUID 及 `v2–v9` 分层限定标识，拒绝 `..` 与控制字符。
- **只读自检契约（`/api/compat`）**：仅返回插件版本对齐状态、Node.js 版本合规性、Antigravity 版本号、`agy` CLI 可用性、`brain/` 就绪状态与桥接原因码；严禁泄露任何本机绝对路径、用户名或完整会话 ID。
- **剪贴板与独立预览隔离**：macOS `pbcopy` / `pbpaste` 使用剥离多余环境变量的 UTF-8 环境，Linux `xclip` 关闭无用流；独立 HTTP 预览强制下发 `frame-ancestors 'none'` 与 `X-Frame-Options: DENY`，不暴露 `/api/update` 写操作。

## 2. 离线解析、缓存与脱敏（`lib/{transcript,analyzer,evidence}.mjs`）

- **工具结果配对**：优先按工具调用 ID 匹配，其次按位置与兼容条件配对，防止多步并发工具记录错位。
- **缓存一致性**：`parseCache` 按 `${appDataDir}|${conversationId}` 隔离；`RecapCache.analyze` 对日志源升级使用 `metadata_refresh`、对会话截断使用 `truncated_rollback`，保证 `divergedAtTurn` 永不越界。
- **脱敏平衡**：`withoutMetadata` 与 `redact` 在提交模型前剔除数据库连接串、PGP 私钥块、主流 API 令牌、密钥变量与本机路径，同时保留合法技术表述（如泛型 `Array<Analysis>`、`a < system` 与 `token 是 4096`），且所有匹配模式保持线性时间复杂度，禁止回溯爆炸。

## 3. 受控 AI 流水线（`lib/{agy,intelligence}.mjs`）

- **CLI 解析与容错**：`findAgyBinary` 按 `ANTIGRAVITY_CLI_BIN` → 常见用户与 Homebrew 路径 → `Antigravity.app` 内置 CLI 顺序查找；`parseModels` 兼容 TSV、空格对齐表与 JSON 格式；`runModel` 设 35 秒握手超时并在 `stop()` 时立即销毁子进程流。
- **锚点核验与增量复盘**：AI 输出的句号与轮次 ID 同时兼容数字和字符串，每条证据必须回查原文块；`sinceTurn` 支持仅打包已读基准之后的新增轮次；单轮重做不清空其他轮次已核对的缓存。

## 4. 前端 UI 硬不变量（`web/{index.html,styles.css,app.js,conversation.js,features.js}`）

- **右侧工具栏 12 键锁定**：`#rail` 严格维持 12 个按钮，确保在 `378×320` 矮窗下 `scrollHeight <= clientHeight` 且全部按钮零滚动可点。新增辅助工具（如「导出」面板入口 `#btn-export`）放在 `.engine-line` 状态行中。
- **精确搜索单 `<mark>` 契约**：`/api/original?search` 返回 `contextBefore`、`contextAfter` 与 `hitCount`，前端以 `esc(contextBefore) + '<mark>' + esc(exactQuote) + '</mark>' + esc(contextAfter)` 渲染，确保每侧命中恰好生成一个 `<mark>` 且包含目标精确词；高亮正则必须完整转义 `{}` 等全部元字符。
- **无障碍与状态隔离**：面板和关键词菜单按 `Esc` 逐层退出并归还焦点；切书签仅本地重算增量，不中止在途 AI 任务；`localStorage` 中的书签与星标收藏按 64 会话 LRU 淘汰；切换会话立即递增代际计数并作废所有晚到异步响应。

## 对应验收脚本

- 离线核心：`node scripts/check-source.mjs && node scripts/check-privacy.mjs && node scripts/check-paragraphs.mjs && node scripts/check-headline.mjs && node scripts/check-editorial.mjs && node scripts/check-usage.mjs`
- 侧栏前端：`CHROME_BIN=<shell> RECAP_DISABLE_OS_CLIPBOARD=1 node scripts/check-interactions.cjs && CHROME_BIN=<shell> node scripts/check-stop.cjs`
