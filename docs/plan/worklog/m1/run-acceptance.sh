#!/usr/bin/env bash
# M1 验收命令一键跑（输出落 docs/plan/worklog/m1/evidence/）。只跑本工作树，不 push。
set -uo pipefail
cd /home/xirizhi/work/worktrees/dsh-plugins/m1
OUT=docs/plan/worklog/m1/evidence
mkdir -p "$OUT"
run() {
  local name="$1"; shift
  echo "===== $*" | tee "$OUT/$name.txt"
  "$@" >> "$OUT/$name.txt" 2>&1
  local code=$?
  echo "exit=$code" | tee -a "$OUT/$name.txt"
  return $code
}
fail=0
run mod-context-domains-verify pnpm -s nx run mod-context-domains:verify --skip-nx-cache || fail=1
run manifest-check pnpm -s nx run dsh-harness:manifest:check || fail=1
run inventory-check pnpm -s nx run dsh-api:inventory:check || fail=1
run contract-guard pnpm -s nx run contract-guard:verify --skip-nx-cache || fail=1
run eslint-modules pnpm exec eslint modules --ext .ts,.tsx || fail=1
run deps pnpm -s nx run workspace-tools:deps || fail=1
run design-lint node tools/design/cli.mjs lint --all --fail || fail=1
run design-baseline node tools/design/cli.mjs baseline --check || fail=1
run design-tokens node tools/design/tokens.mjs audit || fail=1
echo "ALL_EXIT=$fail"
exit $fail
