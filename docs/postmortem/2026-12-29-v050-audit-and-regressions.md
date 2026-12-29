# 复盘：v0.5.0 安全审计与架构改造期间的六次真实回归

本目录是全仓唯一记录真实踩坑经过与故障演进的位置。以下六起问题均在 `v0.5.0` 本地开发与集成测试中被真实拦截，现留档以防后续维护重踩。

## 1. 符号链接检查改用 `lstatSync` 后错误码漂移

- **现象**：将 `paths.mjs` 的 `statSync` 收紧为 `lstatSync` 防符号链接逃逸后，`check-source.mjs` 断言失败——返回了 `conversation_not_directory` 而非约定的 `symlink_escape_blocked`。
- **根因**：`lstatSync` 返回符号链接自身元数据，`isDirectory()` 为 `false`，提前落入了非目录分支。
- **防复发**：先显式判断 `if (st.isSymbolicLink()) return { ok: false, reason: 'symlink_escape_blocked', dir: null };`，并由 `check-source.mjs` 永久断言具体原因码。

## 2. 隐私脱敏正则回溯放行与中文后闭标签误跳

- **现象**：扩充 `evidence.mjs` 脱敏规则后，`check-privacy.mjs` 暴露两处缺陷：一是前瞻断言前写 `\s*` 发生单空格回溯，导致 `token 是 4096` 被误杀；二是通用后行断言跳过了紧跟汉字后的 `</thinking>` 闭标签。
- **根因**：`\s*(?!...)` 允许回退吃掉一个空格让负向先行在空格处成立；Unicode 字母类误把汉字当成代码标识符前缀。
- **防复发**：改为 `[ \t]*(?!\s*[\d.,]+...)\S` 并仅对未入栈且前驱为 ASCII 标识符字符的开标签豁免，405 项脱敏用例全部锁定回归。

## 3. 给 `desktop.status()` 追加 `reason` 字段破坏接口契约

- **现象**：为给 `/api/compat` 提供桥接诊断原因，直接向 `host.mjs` 的 `desktop.status()` 返回对象追加 `reason` 字段，导致 `check-host.mjs` 的 `deepStrictEqual` 失败。
- **根因**：既有消费者与测试依赖 `desktop.status()` 严格保持 `{ available, connected }` 两字段最小契约。
- **防复发**：保持 `status()` 结构不变，诊断原因改由独立方法 `desktop.reason(id)` 暴露（对应决策见 `.agents/notes/implemented/bridge/2026-12-29-minimal-status-and-raf-scheduling.md`）。

## 4. `desktop.mjs` 引入 85ms 节流导致备用按钮滞留

- **现象**：为抑制流式回复期 DOM 抖动，将 `schedule()` 从 `requestAnimationFrame` 改为 85ms 定时节流，导致 `check-navigation.cjs` 在输入框恢复后的下一帧仍检测到备用浮动按钮残留。
- **根因**：输入框重建后需要下一帧即时撤除备用按钮，固定毫秒节流拉长了恢复窗口。
- **防复发**：恢复 `schedule()` 为 `requestAnimationFrame`，改为在 `MutationObserver` 源头直接过滤消息步骤内部的流式文本变动，既消除抖动又保住单帧即时撤除。

## 5. 右侧工具栏新增第 13 个按钮导致 320px 矮窗溢出

- **现象**：将新增的「导出」入口放入 `#rail` 后，`check-interactions.cjs` 在 `378×570` 和 `378×320` 均失败——按钮数变为 13 且 320px 高度出现 13px 垂直滚动溢出，`btn-top` 不可达。
- **根因**：右侧固定工具栏按 12 键精确计算紧凑高度，任何额外纵向按钮都会打破矮窗免滚契约。
- **防复发**：将「导出」入口迁至 `.engine-line` 状态行右侧，永久锁定 `#rail` 12 键上限（对应决策见 `.agents/notes/implemented/ui/2026-12-29-rail-12-control-cap-and-single-mark-search.md`）。

## 6. 精确搜索上下文片段触发双 `<mark>` 破坏命中计数

- **现象**：后端返回一整段 `contextSnippet` 并由前端 `marked()` 全局替换后，在长回复中同一词短距离重复出现两次，导致每个 `.search-hit` 渲染出 2 个 `<mark>`，`check-interactions.cjs` 八轮长答用例等待 `mark.length === 16` 超时（实际 24）。
- **根因**：对拼接后的完整上下文再次执行全局高亮正则，误高亮了命中词之后的相邻重复词。
- **防复发**：改为后端精准拆分 `contextBefore` / `contextAfter`，前端只给目标 `exactQuote` 包裹唯一 `<mark>`，并用 `(N处)` 徽标提示该侧总命中次数。
