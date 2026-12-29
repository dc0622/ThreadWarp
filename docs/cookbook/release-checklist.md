# ThreadWarp 正式版发布清单

从完整 Git 仓库根目录执行。构建环境和人工验收范围见[维护手册](../../MAINTAINING.md)。任一步失败先停止发布，修复后用同一份源码重跑受影响的检查。

## 1. 准备版本

在开发分支将 `NEXT_VERSION` 设为目标版本号，使用三段数字且不带 `v`。先预览，核对上版可信标签、提交与插件指纹。

```sh
node scripts/prepare-next.mjs "${NEXT_VERSION:?请设置目标版本号}"
```

核对无误后写入并审阅变更。

```sh
node scripts/prepare-next.mjs "${NEXT_VERSION:?请设置目标版本号}" --write &&
git diff --check &&
git diff
```

仅在 [CHANGELOG.md](../../CHANGELOG.md) 首个二级标题下记录新版本变化。核对中英文首页的版本、下载链接和截图。保留旧包与恢复备份，选用没有历史产物的 `dist/` 目录。

## 2. 运行隔离检查

在 macOS 按[贡献指南](../../CONTRIBUTING.md)隔离测试目录并导出 `CHROME_BIN`。核对八组核心和八组桌面检查，再用七轮公开样例复核第六轮原句。测试期间不得发出外部请求或调用模型。

```sh
node scripts/check-governance.mjs --self-test &&
node scripts/check-governance.mjs &&
node scripts/test-public.mjs --desktop &&
node scripts/preview.mjs --check &&
node scripts/check-version.mjs &&
python3 -IB scripts/check-docs.py &&
python3 -IB scripts/check-distribution.py
```

## 3. 顺序构建并验证升级与恢复

将 `PREVIOUS_MAC_ZIP` 设为已核对 SHA-256 的上一版 Mac ZIP 绝对路径，保留下载时的原始文件名。禁止在同一输出目录并行构建。

显式指定通过签名校验的 Antigravity Helper。下方使用默认位置，其他安装位置请修改路径。结果中须同时出现 Helper 的 Electron 与 Node 版本、回执和回退检查。

构建标准 ZIP 后，在本机运行 `check-windows.mjs`，复核解压内容、离线服务和浏览器下载。输出中的 `platform` 标明实际平台。Windows 验收另见第 4 步。

```sh
export ANTIGRAVITY_HELPER_BIN="/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper"
test -x "$ANTIGRAVITY_HELPER_BIN" &&
test -f "${PREVIOUS_MAC_ZIP:?请设置上版 Mac ZIP 路径}" &&
node scripts/build.mjs &&
node scripts/check-windows.mjs &&
python3 -IB scripts/package-mac.py &&
node scripts/check-update-install.mjs "$PREVIOUS_MAC_ZIP" &&
python3 -IB scripts/package-source.py &&
python3 -IB scripts/verify-release.py --write-checksums &&
python3 -IB scripts/verify-release.py &&
(cd dist && shasum -a 256 -c SHA256SUMS)
```

## 4. 核对提交与发布附件

审阅文件清单与提交，合入 `main`。从干净工作树推送主线，记录待验收的提交号。

```sh
test "$(git branch --show-current)" = main &&
test -z "$(git status --porcelain)" &&
git push origin main &&
git rev-parse HEAD
```

核对该提交的 **Verify ThreadWarp**，确认 Ubuntu 两个 Node 版本和 Windows 作业均通过。

Windows 作业从 Ubuntu 的 Node 24 作业接收标准 ZIP 和清单，执行 `node scripts/check-windows.mjs --require-windows`。核对 `platform` 为 `win32`、六组离线用例通过、下载与预览一致、无模型调用和页面外部请求。比对日志中的 `zipSha256` 与候选标准包，若不同须核对两份清单及解压内容。按[Windows 预览说明](windows-preview.md)单独记录宿主验证范围。

确认提交与验收源码一致后在干净工作树创建带注释标签。

```sh
test "$(git branch --show-current)" = main &&
test -z "$(git status --porcelain)" &&
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" &&
version=$(node -p 'require("./plugin/plugin.json").version') &&
test "$version" = "${NEXT_VERSION:?请核对目标版本号}" &&
git tag -a "v$version" -m "Release ThreadWarp $version" &&
git push origin "v$version"
```

1. 用已推送的标签创建 GitHub Release 草稿。
2. 上传三个 ZIP 和 `SHA256SUMS`，核对四个文件的名称、字节数与 SHA-256，再发布为 Latest。
3. 从公开地址匿名下载四个文件，复验校验清单并逐个与本机文件比对。在新目录检出标签重跑离线测试，验证上版更新器能识别本次正式版。
