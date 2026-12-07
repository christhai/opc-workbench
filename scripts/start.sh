#!/usr/bin/env bash
set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [[ ! -d backend/node_modules || ! -d frontend/node_modules || ! -f frontend/dist/index.html ]]; then
  bash scripts/setup.sh
fi

# 还没有任何配置时直接进演示模式，让首次双击就能看到完整界面；
# 填好 backend/.env.local（Notion 等）后自动恢复正式模式。
DEMO_FALLBACK=()
if [[ ! -f backend/.env.local ]]; then
  DEMO_FALLBACK=(WORKBENCH_DEMO_MODE=true)
  printf '未找到 backend/.env.local，本次以「演示模式」启动（全部为虚构数据，不会访问任何外部服务）。\n'
  printf '接入你自己的数据：cp backend/.env.example backend/.env.local，填 NOTION_API_KEY 和任务库 ID 后重启。\n'
fi

PORT_VALUE="$(awk -F= '/^PORT=[0-9]+$/ { print $2; exit }' backend/.env.local 2>/dev/null || true)"
PORT_VALUE="${PORT_VALUE:-3456}"
HEALTH="http://127.0.0.1:${PORT_VALUE}/api/health"
HOME_URL="http://127.0.0.1:${PORT_VALUE}/"

if curl -fsS --noproxy '*' --max-time 2 "$HEALTH" >/dev/null 2>&1; then
  printf '工作台已在运行：%s\n' "$HOME_URL"
  if [[ "${OPEN_BROWSER:-1}" == '1' && "$(uname -s)" == 'Darwin' ]]; then
    open "$HOME_URL" || true
  fi
  exit 0
fi

if command -v lsof >/dev/null 2>&1 && lsof -nP -iTCP:"$PORT_VALUE" -sTCP:LISTEN >/dev/null 2>&1; then
  printf 'ERROR: 端口 %s 已被其他程序占用。\n' "$PORT_VALUE" >&2
  exit 1
fi

mkdir -p .runtime
chmod 700 .runtime
FINGERPRINT="v$(tr -d '[:space:]' < VERSION)"

cleanup() {
  rm -f .runtime/backend.pid
  if [[ -n "${BACKEND_PID:-}" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
    kill "$BACKEND_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

(cd backend && exec env "${DEMO_FALLBACK[@]+"${DEMO_FALLBACK[@]}"}" WORKBENCH_SOURCE_FINGERPRINT="$FINGERPRINT" node --import tsx src/index.ts) &
BACKEND_PID=$!
printf '%s\n' "$BACKEND_PID" > .runtime/backend.pid
chmod 600 .runtime/backend.pid

for _ in $(seq 1 40); do
  if curl -fsS --noproxy '*' --max-time 2 "$HEALTH" >/dev/null 2>&1; then
    printf 'OPC 一个公司 v%s 已启动：%s\n' "$(cat VERSION)" "$HOME_URL"
    if [[ "${OPEN_BROWSER:-1}" == '1' && "$(uname -s)" == 'Darwin' ]]; then
      open "$HOME_URL" || true
    fi
    wait "$BACKEND_PID"
    exit $?
  fi
  if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    wait "$BACKEND_PID" || true
    printf 'ERROR: 后端提前退出。请运行 ./scripts/doctor.sh。\n' >&2
    exit 1
  fi
  sleep 0.5
done

printf 'ERROR: 40 次探测后仍未通过健康检查：%s\n' "$HEALTH" >&2
exit 1
