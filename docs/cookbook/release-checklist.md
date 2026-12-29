# 实操手册：ThreadWarp 正式版发布验收清单

发版前在干净的完整 Git 仓库（含上一版可信标签）顺序执行以下步骤。不要在同一 `dist/` 目录并行构建或混放旧版 ZIP。

## 步骤 1：准备版本号与变更记录

1. 先预览版本变更，核对上一版标签与插件指纹后再写入：

```sh
node scripts/prepare-next.mjs <新版本号>
node scripts/prepare-next.mjs <新版本号> --write
```

2. 在 `CHANGELOG.md` 首个二级标题写入 `## <新版本号>`，并同步更新 `README.md` 与 `README_EN.md` 的更新日志节。
3. 将上一版可信 Mac ZIP 归档到 `.work/` 目录外备测，清空旧 `dist/` 目录。

## 步骤 2：运行全量离线、桌面与治理验收

```sh
node scripts/check-governance.mjs
CHROME_BIN=<chrome-headless-shell> node scripts/test-public.mjs --desktop
node scripts/check-version.mjs
python3 -IB scripts/check-docs.py
python3 -IB scripts/check-distribution.py
```

全部命令必须以退出码 `0` 通过，且确认无模型调用、无外部请求。

## 步骤 3：顺序构建三端产物并实测跨版升级

```sh
node scripts/build.mjs
python3 -IB scripts/package-mac.py
node scripts/check-update-install.mjs <上版可信 Mac ZIP 路径>
python3 -IB scripts/package-source.py
python3 -IB scripts/verify-release.py --write-checksums
python3 -IB scripts/verify-release.py
(cd dist && shasum -a 256 -c SHA256SUMS)
```

## 步骤 4：提交、打标签与草稿发布核验

1. 核对 `git status` 与 `git diff --check`，确认无本机路径、备份目录或构建产物混入提交。
2. 合并到 `main` 后打带注释标签 `v<新版本号>` 并推送：

```sh
git tag -a v<新版本号> -m "Release ThreadWarp <新版本号>"
git push origin main v<新版本号>
```

3. 使用 `gh release create --draft` 上传 `dist/` 下三个 ZIP 与 `SHA256SUMS`，逐项核对远端字节数与 `sha256:` 摘要与本地完全一致后再公开为 Latest Release。
4. 通过公开匿名 URL 下载全部 4 个附件至临时目录，执行 `shasum -a 256 -c SHA256SUMS` 并与本地 `dist/` 逐字节 `cmp`，同时确认 GitHub Actions `Verify ThreadWarp` 运行全绿。
