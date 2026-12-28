#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
unset NODE_OPTIONS NODE_PATH NODE_USE_ENV_PROXY
if ! command -v node >/dev/null || [[ "$(node -p 'const [a,b]=process.versions.node.split(".").map(Number); (a>22||a===22&&b>=4)&&typeof WebSocket==="function"' 2>/dev/null)" != true ]]; then
  print -u2 '双击脚本未找到可用的 Node.js 22.4 或更高版本，建议用 24 LTS。请检查 ~/.local/bin、/opt/homebrew/bin 或 /usr/local/bin 中的 node。'
  exit 2
fi
if ! node --input-type=module -e 'const m=await import("./scripts/manage.mjs"); if(typeof m.manage!=="function") process.exit(1)' >/dev/null 2>&1; then
  print -u2 '安装包不完整。请保留原安装文件夹和隐藏备份，重新下载同版本的完整 Mac 安装包，解压到新文件夹。'
  exit 2
fi
exec node scripts/manage.mjs install --human
