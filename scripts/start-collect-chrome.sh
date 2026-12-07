#!/usr/bin/env bash
set -euo pipefail
umask 077

PORT="${1:-9222}"
PROFILE="${OPC_CHROME_PROFILE:-$HOME/.opc-chrome}"
CHROME="${CHROME_BIN:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"

[[ -x "$CHROME" ]] || { printf '找不到 Chrome：%s（可用 CHROME_BIN 指定）\n' "$CHROME" >&2; exit 1; }

if curl -fsS --noproxy '*' --max-time 2 "http://127.0.0.1:${PORT}/json/version" >/dev/null 2>&1; then
  printf '采集用 Chrome 已在运行：http://127.0.0.1:%s\n' "$PORT"
  exit 0
fi

mkdir -p "$PROFILE"
printf '启动采集用 Chrome（独立资料目录 %s，只监听 127.0.0.1:%s）\n' "$PROFILE" "$PORT"
printf '首次请在这个窗口登录各平台后台，之后保持它运行。\n'
exec "$CHROME" --remote-debugging-port="$PORT" --remote-debugging-address=127.0.0.1 --user-data-dir="$PROFILE" --no-first-run \
  "https://creator.xiaohongshu.com/" "https://mp.weixin.qq.com/" "https://wx.zsxq.com/"
