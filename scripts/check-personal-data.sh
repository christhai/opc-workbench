#!/usr/bin/env bash
# Fails if any personal identifier of the author remains in the tree.
# The identifiers themselves are NOT stored in this (public) script: put one regex per line
# in an untracked file (default: .personal-patterns at the repo root, or $PERSONAL_PATTERNS_FILE).
# Run before packaging a release: ./scripts/check-personal-data.sh
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
FAILED=0

PATTERNS_FILE="${PERSONAL_PATTERNS_FILE:-$ROOT/.personal-patterns}"
PATTERNS=()
if [[ -f "$PATTERNS_FILE" ]]; then
  while IFS= read -r line; do
    [[ -z "$line" || "$line" == \#* ]] && continue
    PATTERNS+=("$line")
  done < "$PATTERNS_FILE"
else
  printf 'NOTE: %s not found; only the generic checks run. Create it with one regex per line to check your own identifiers.\n' "$PATTERNS_FILE" >&2
fi

EXCLUDES=(
  '--exclude-dir=node_modules'
  '--exclude-dir=.git'
  '--exclude-dir=dist'
  '--exclude=check-personal-data.sh'
  '--exclude=.personal-patterns'
)

for pat in ${PATTERNS[@]+"${PATTERNS[@]}"}; do
  if grep -rniE "${EXCLUDES[@]}" -- "$pat" . >/dev/null 2>&1; then
    printf 'PERSONAL DATA FOUND (pattern %s):\n' "$pat" >&2
    grep -rniE "${EXCLUDES[@]}" -- "$pat" . | head -10 >&2
    FAILED=1
  fi
done

# Hard-coded Notion database / data-source ids (32 hex chars with or without dashes) outside tests are not allowed:
# all ids must come from env vars.
if grep -rniE "${EXCLUDES[@]}" -- '[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}' . \
    | grep -vE 'test|\.test\.|fixture|sha|commit|token|color|#' >/dev/null 2>&1; then
  printf 'NOTE: review the following hex ids manually (may be legit hashes):\n' >&2
  grep -rniE "${EXCLUDES[@]}" -- '[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}' . \
    | grep -vE 'test|\.test\.|fixture|sha|commit|token|color|#' | head -20 >&2
fi

if [[ "$FAILED" == '0' ]]; then
  printf 'Personal-data check passed: no forbidden identifiers found.\n'
fi
exit "$FAILED"
