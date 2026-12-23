#!/usr/bin/env bash
# DS1 验收命令一键跑（输出落 docs/plan/worklog/ds1/evidence/acceptance/）。只跑本工作树，不 push。
set -uo pipefail
cd /home/xirizhi/work/worktrees/dsh-plugins/ds1
OUT=docs/plan/worklog/ds1/evidence/acceptance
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
run mod-distribution-verify pnpm -s nx run mod-distribution:verify --skip-nx-cache || fail=1
run plugin-updater-verify pnpm -s nx run dsh-plugin-updater:verify --skip-nx-cache || fail=1
run harness-verify pnpm -s nx run dsh-harness:verify --skip-nx-cache || fail=1
for p in dsh-context-domains dsh-archify-projects dsh-horon dsh-credentials-vaultwarden; do
  run "$p-verify" pnpm -s nx run "$p:verify" --skip-nx-cache || fail=1
done
run manifest-check pnpm -s nx run dsh-harness:manifest:check || fail=1
run harness-build pnpm -s nx run dsh-harness:build --skip-nx-cache || fail=1
run dsh-api-verify pnpm -s nx run dsh-api:verify --skip-nx-cache || fail=1
run eslint-modules pnpm exec eslint modules --ext .ts,.tsx || fail=1
run deps pnpm -s nx run workspace-tools:deps || fail=1
run boundaries pnpm -s nx run workspace-tools:boundaries || fail=1
run design-lint node tools/design/cli.mjs lint --all --fail || fail=1
run design-baseline node tools/design/cli.mjs baseline --check || fail=1
run design-tokens node tools/design/tokens.mjs audit || fail=1
run contract-guard pnpm -s nx run contract-guard:verify --skip-nx-cache || fail=1
run agent-verify pnpm agent:verify || fail=1
echo "ALL_EXIT=$fail"
exit $fail
