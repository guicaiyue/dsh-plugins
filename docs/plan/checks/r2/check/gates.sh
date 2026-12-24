#!/usr/bin/env bash
# 检查子代理的门禁复跑（r2 工作树，只读；不写工作树源码）。输出到 evidence/gates.log。
set +e
WT=/home/xirizhi/work/worktrees/dsh-plugins/r2
OUT=/home/xirizhi/work/tmp/2026-12-23/chk-r2/out/check/evidence
export DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/chk-r2/iso/gates-dsh-home
export HOME=/home/xirizhi/work/tmp/2026-12-23/chk-r2/iso/gates-home
case "$DSH_HOME" in /home/xirizhi/work/tmp/*) ;; *) echo "REFUSE: 非隔离 DSH_HOME"; exit 1;; esac
case "$HOME" in /home/xirizhi/work/tmp/*) ;; *) echo "REFUSE: 非隔离 HOME"; exit 1;; esac
mkdir -p "$DSH_HOME" "$HOME"
cd "$WT" || exit 1
LOG="$OUT/gates.log"
: > "$LOG"
run() {
  local name="$1"; shift
  echo "===== $name =====" >> "$LOG"
  local t0=$SECONDS
  "$@" >> "$LOG" 2>&1
  local rc=$?
  echo "EXIT[$name]=$rc (${SECONDS}s)" >> "$LOG"
  echo "EXIT[$name]=$rc"
}

run verify-all env NODE_ENV=test NX_SKIP_NX_CACHE=true pnpm -s nx run-many -t verify --projects=kernel,ui,dsh-harness,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials
run manifest-check env NX_SKIP_NX_CACHE=true pnpm -s nx run dsh-harness:manifest:check
run build env NX_SKIP_NX_CACHE=true pnpm -s nx run dsh-harness:build
run inventory env NX_SKIP_NX_CACHE=true pnpm -s nx run dsh-api:inventory:check
run eslint-modules pnpm -s exec eslint modules libs packages/dsh-harness
run eslint-tools pnpm -s exec eslint tools/release tools/harness-manifest
run deps env NX_SKIP_NX_CACHE=true pnpm -s nx run workspace-tools:deps
run design-lint node tools/design/cli.mjs lint --all --fail
run design-baseline node tools/design/cli.mjs baseline --check
run design-tokens node tools/design/tokens.mjs audit
run contract-guard env NX_SKIP_NX_CACHE=true pnpm -s nx run contract-guard:verify
run tools-test env NX_SKIP_NX_CACHE=true pnpm -s nx run tools:test
run agent-verify env NX_SKIP_NX_CACHE=true pnpm -s agent:verify
echo "GATES DONE" >> "$LOG"
echo "GATES DONE"
