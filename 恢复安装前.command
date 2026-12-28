#!/bin/zsh -f
set -eu
cd -- "${0:A:h}"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
unset NODE_OPTIONS NODE_PATH
if ! command -v node >/dev/null; then
  print -u2 '未找到 Node.js，请检查本机安装。'
  exit 1
fi
exec node scripts/manage.mjs restore --human
