# Agent Note: 日志读取强制 O_NOFOLLOW 并对脱敏规则做零误伤平衡

Status: implemented

## Problem

侧栏服务只应读取当前会话目录内的真实日志文件，防止通过符号链接或硬链接跨目录读取敏感文件，或读入超大异常文件拖垮进程。同时在向模型提交可见问答前，本地脱敏需要覆盖数据库连接串、PGP 块与主流 API 令牌，但过度激进的正则会破坏正常技术讨论或引发回溯卡顿。

## Decision

1. `plugin/sidecars/recap_pane/lib/paths.mjs` 在解析会话目录时先用 `lstatSync` 显式拦截符号链接并返回 `symlink_escape_blocked`；`readSafeFileUtf8` 使用 `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` 句柄打开，校验常规文件、`nlink === 1` 与 96 MiB 上限。
2. `plugin/sidecars/recap_pane/lib/evidence.mjs` 扩展脱敏覆盖 DB DSN、PGP 私钥块、现代服务令牌与密钥变量，但使用线性扫描避免回溯，并对泛型语法（如 `Array<Analysis>`）、比较式（`a < system`）以及计数句（`token 是 4096`）设置精确豁免。

## Alternatives considered

1. 直接使用 `fs.readFileSync` 加 `realpathSync` 路径前缀比对
   - 最强理由：代码短、跨平台写法常见。
   - 为何被否：存在检查与打开之间的 TOCTOU 竞态窗口，且无法阻止硬链接或命名管道（FIFO）阻塞事件循环。
2. 对所有 `<...>` 尖括号与含 `token` 字样的整行一律替换为脱敏占位符
   - 最强理由：正则极简，几乎不可能漏掉任何形似令牌的文本。
   - 为何被否：会大面积误伤代码泛型、不等式与“上下文 token 是 4096”等正常研发对话，导致 AI 复盘丢失核心技术结论。

## Consequences

- 收益：消除符号链接/硬链接越界读取与 ReDoS 风险，同时在 405 项隐私回归用例下保持高准确脱敏与技术语境完整。
- 代价：新增脱敏规则时必须同步在 `scripts/check-privacy.mjs` 补正例（应脱敏）与反例（不应误伤），不得盲目追加宽泛正则。
