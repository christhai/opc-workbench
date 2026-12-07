#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
FAILED=0

report() {
  printf 'PRIVACY CHECK FAILED: %s\n' "$1" >&2
  FAILED=1
}

FORBIDDEN_FILES="$(find . -path './.git' -prune -o -type f \( -name '.env.local' -o -name '*.db' -o -name '*.db-*' -o -name '*.sqlite' -o -name '*.wal' -o -name '*.shm' -o -name '*.bak' -o -name '*.log' -o -name '.DS_Store' -o -name '*.tsbuildinfo' \) -print)"
[[ -z "$FORBIDDEN_FILES" ]] || report '发现运行时、数据库、日志或系统文件'

FORBIDDEN_DIRS="$(find . -path './.git' -prune -o -type d \( -name node_modules -o -name dist -o -name logs -o -name backups \) -print)"
[[ -z "$FORBIDDEN_DIRS" ]] || report '发现依赖、构建、日志或备份目录'

if command -v rg >/dev/null 2>&1; then
  rg -n -uu 'sk-[A-Za-z0-9_-]{20,}|ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{20,}' . \
    --glob '!.git/**' --glob '!scripts/privacy-check.sh' --glob '!backend/.env.example' \
    --glob '!backend/test/**' --glob '!**/*.test.*' >/dev/null && report '发现真实账号或疑似凭证' || true
else
  grep -R --exclude-dir=.git --exclude-dir=node_modules --exclude='*.test.*' --exclude-dir=test -E 'sk-[A-Za-z0-9_-]{20,}|ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{20,}' . >/dev/null 2>&1 && report '发现真实账号或疑似凭证' || true
fi

if [[ "$FAILED" == '0' ]]; then
  printf 'Privacy check passed: no private runtime data or obvious credentials found.\n'
fi
exit "$FAILED"
