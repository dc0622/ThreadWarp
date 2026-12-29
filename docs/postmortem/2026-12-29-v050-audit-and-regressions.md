# v0.5.0 开发期间的六个回归案例

以下记录说明各项检查要防止的用户可见问题。复测使用仓库内的公开样例和合成页面，环境要求见[贡献指南](../../CONTRIBUTING.md)。

## 1. 符号链接触发了错误的目录提示

会话目录是符号链接时，`lstatSync` 返回链接自身的信息。若先判断 `isDirectory()`，服务会返回 `conversation_not_directory`，丢失拒绝符号链接的原因。

[路径解析](../../plugin/sidecars/recap_pane/lib/paths.mjs)先判断链接类型。[回归用例](../../scripts/check-source.mjs)把另一个会话目录指向本机样例，要求返回 `symlink_escape_blocked`，同时确认日志文件的符号链接和多重硬链接都无法读取。

## 2. 脱敏误删正常数字，漏掉中文后的闭标签

空白匹配可以回退一个字符，使排除数字的判断落在空格上，导致 `token 是 4096` 被当作机密。另一条规则把汉字当成标识符前缀，跳过了紧随中文的 `</thinking>`。

[过滤器](../../plugin/sidecars/recap_pane/lib/evidence.mjs)检查数字前的空白，并将标识符豁免限制在标签栈为空时的开标签。[隐私测试](../../scripts/check-privacy.mjs)同时核对敏感内容是否移除、正常计数与代码泛型是否保留，以及标签后的可见内容是否完整。

## 3. 诊断原因改变了连接状态对象

给 `desktop.status()` 直接加入 `reason`，导致[连接测试](../../scripts/check-host.mjs)对普通状态的对象比较失败。普通状态只有 `available` 和 `connected`。确认换版的旧进程还需返回 `retiredVersion`，以便提醒保存并重启。

[桥接实现](../../plugin/bridge/host.mjs)通过 `desktop.reason(id)` 单独提供诊断原因。复测要覆盖普通连接、换版确认以及安装失败回退。

## 4. 输入框已恢复，备用按钮仍在

将界面调度改为固定 85 毫秒节流后，输入框恢复的下一帧仍能看到备用浮动按钮。延迟整个更新过程会同时延迟必要的按钮清理。

[主聊天适配](../../plugin/bridge/desktop.mjs)保留 `requestAnimationFrame` 调度，在 DOM 观察器中过滤消息正文的流式变化。[导航测试](../../scripts/check-navigation.cjs)检查输入框卸载、恢复与按钮切换。

## 5. 右侧第 13 个按钮挤出了底部操作

把导出加入固定工具栏后，320 像素高的窗口需要额外滚动才能到达底部按钮。导出入口移入顶部状态行，让右侧保留 12 个操作。

[布局测试](../../scripts/check-interactions.cjs)在 `378×570` 和 `378×320` 两个尺寸下检查按钮数量、实际可点击区域、轮次计数以及工具栏是否溢出。

## 6. 搜索结果高亮了相邻的同名词

对整段上下文做全局替换时，目标词在短距离内重复出现会生成多个 `<mark>`。八轮长答用例中，预期的 16 个目标变成了 24 个高亮，定位与计数产生分歧。

[侧栏服务](../../plugin/sidecars/recap_pane/main.mjs)分别提供前文、命中原句、后文和总次数。[搜索视图](../../plugin/sidecars/recap_pane/web/conversation.js)只标记目标原句，另行显示命中次数。[交互测试](../../scripts/check-interactions.cjs)核对目标数量与上下文。
