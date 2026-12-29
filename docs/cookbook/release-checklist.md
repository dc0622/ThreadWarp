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

在 macOS 按[贡献指南](../../CONTRIBUTING.md)设置并导出 `CHROME_BIN`。核对离线和桌面检查结果，确认无外部请求和模型调用。

```sh
node scripts/check-governance.mjs --self-test &&
node scripts/check-governance.mjs &&
node scripts/test-public.mjs --desktop &&
node scripts/check-version.mjs &&
python3 -IB scripts/check-docs.py &&
python3 -IB scripts/check-distribution.py
```

## 3. 顺序构建并验证升级与恢复

将 `PREVIOUS_MAC_ZIP` 设为已核对 SHA-256 的上一版 Mac ZIP 绝对路径，保留下载时的原始文件名。禁止在同一输出目录并行构建。

发布时显式指定已安装且通过签名校验的 Antigravity Helper。下方使用默认位置，其他安装位置请修改路径。结果中须同时出现 Helper 的 Electron 与 Node 版本、回执和回退检查。独立 Node 测试无法覆盖宿主进程的启动方式。

```sh
export ANTIGRAVITY_HELPER_BIN="/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper"
test -x "$ANTIGRAVITY_HELPER_BIN" &&
test -f "${PREVIOUS_MAC_ZIP:?请设置上版 Mac ZIP 路径}" &&
node scripts/build.mjs &&
python3 -IB scripts/package-mac.py &&
node scripts/check-update-install.mjs "$PREVIOUS_MAC_ZIP" &&
python3 -IB scripts/package-source.py &&
python3 -IB scripts/verify-release.py --write-checksums &&
python3 -IB scripts/verify-release.py &&
(cd dist && shasum -a 256 -c SHA256SUMS)
```

## 4. 核对提交与发布附件

审阅文件清单与提交，合入 `main`。确认提交与验收源码一致后在干净工作树创建带注释标签。

```sh
test "$(git branch --show-current)" = main &&
test -z "$(git status --porcelain)" &&
version=$(node -p 'require("./plugin/plugin.json").version') &&
test "$version" = "${NEXT_VERSION:?请核对目标版本号}" &&
git tag -a "v$version" -m "Release ThreadWarp $version" &&
git push origin main "v$version"
```

1. 确认该提交的 **Verify ThreadWarp** 全部通过。用已推送的标签创建 GitHub Release 草稿。
2. 上传三个 ZIP 和 `SHA256SUMS`，核对四个文件的名称、字节数与 SHA-256，再发布为 Latest。
3. 从公开地址匿名下载四个文件，复验校验清单并逐个与本机文件比对。在新目录检出标签重跑离线测试，验证上版更新器能识别本次正式版。
