#!/usr/bin/env bash
# CT1 独立检查：从零重跑全部探测（先删掉自己的临时目录也能跑）。
#
# 用法：bash docs/plan/checks/ct1/check/run-check.sh
#   CHK_REPO  被检查的工作树（默认：由本脚本位置推出仓库根）
#   CHK_TMP   本检查的临时区（默认 /home/xirizhi/work/tmp/2026-12-23/chk-ct1）
#   CHK_BASE  CT1 的基线提交（默认 8637895）
#
# 规矩：不写被检查的工作树（除本 check/ 与 CHECK.md）；改坏/还原都在 CHK_TMP 的副本里；
# 隔离 DSH 用端口 13208 + $CHK_TMP/iso/home；不读 ~/.dsh；结束前只检查自己起的进程与端口。
set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=${CHK_REPO:-$(cd "$HERE/../../../../.." && pwd)}
CHK_TMP=${CHK_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-ct1}
CHK_BASE=${CHK_BASE:-8637895}
case "$CHK_TMP" in
  */chk-ct1) ;;
  *) echo "REFUSE: CHK_TMP 必须以 /chk-ct1 结尾（本脚本开头会 rm -rf 它）：$CHK_TMP" >&2; exit 2 ;;
esac
export CHK_REPO="$REPO" CHK_TMP="$CHK_TMP" CHK_BASE="$CHK_BASE"
PORT=13208
LOG="$HERE/last-run.txt"
: > "$LOG"
exec > >(tee -a "$LOG") 2>&1

FAILED=0
step() { echo; echo "==================== $* ===================="; }
run() { # run <label> <cmd...>
  local label="$1"; shift
  echo "---- $label"
  echo "\$ $*"
  if "$@"; then echo "==> $label: exit 0"; else echo "==> $label: FAILED (exit $?)"; FAILED=$((FAILED + 1)); fi
}
check() { # check <label> <expected> <actual>
  if [ "$2" = "$3" ]; then echo "PASS $1 ($3)"; else echo "FAIL $1: expected [$2] got [$3]"; FAILED=$((FAILED + 1)); fi
}

echo "CT1 检查：repo=$REPO  tmp=$CHK_TMP  base=$CHK_BASE  时间=$(date -Is)"
echo "node=$(node --version)  dsh_bin=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js"

# 重开临时区（脚本本身在仓库里，删除的是自己的临时区）
rm -rf "$CHK_TMP"
mkdir -p "$CHK_TMP"

cd "$REPO" || exit 1

# ─────────────────────────── 1. 地界与静态检查 ───────────────────────────
step "1 地界 / 未动旧包 / 生成物 / 测试数"
run "工作树干净（除本检查目录）" bash -c 'git status --porcelain | grep -vE "^.. docs/plan/checks/ct1/" | wc -l | grep -qx 0'
run "旧包 packages/dsh-context-domains 一行未改（base..HEAD）" bash -c 'test "$(git diff --name-only "$CHK_BASE"...HEAD -- packages/dsh-context-domains | wc -l)" = 0'
run "改动路径都在 CT1 允许范围（除本检查目录）" bash -c '
  bad=$(git diff --name-only "$CHK_BASE"...HEAD \
    | grep -vE "^(modules/context-domains/|docs/plan/worklog/ct1/|docs/plan/checks/ct1/)" \
    | grep -vE "^(packages/dsh-harness/(cordis\.patch\.yml|package\.json|src/generated/modules\.ts)|libs/dsh-api/(api-inventory\.json|dsh-api\.md)|packages/dsh-harness/test/entry\.test\.mjs)$" || true)
  if [ -n "$bad" ]; then echo "$bad"; exit 1; fi; echo "(all in scope)"'
run "manifest:check" node tools/harness-manifest/generate.mjs --check
run "inventory:check" node libs/dsh-api/scripts/inventory.mjs --check
echo "---- contract-guard"
node tools/contract-guard/check.mjs 2>&1 | tail -3
check "contract-guard 不可变 41 条 0 失败" 1 "$(node tools/contract-guard/check.mjs 2>&1 | grep -c '不可变 41 条（失败 0 条）')"
run "旧包测试 83/0/0" bash -c 'out=$(node --test packages/dsh-context-domains/test 2>&1); echo "$out" | grep -E "^ℹ (tests|pass|fail|skipped|todo)"; echo "$out" | grep -q "^ℹ pass 83$"'
run "新模块测试 94/0/0" bash -c 'out=$(node --test modules/context-domains/test 2>&1); echo "$out" | grep -E "^ℹ (tests|pass|fail|skipped|todo)"; echo "$out" | grep -q "^ℹ pass 94$"'
run "装配包测试 30/0/0" bash -c 'out=$(node --test tools/harness-manifest/test packages/dsh-harness/test 2>&1); echo "$out" | grep -E "^ℹ (tests|pass|fail|skipped|todo)"; echo "$out" | grep -q "^ℹ pass 30$"'
run "94 条里没有 skip/todo/only 与 || true" bash -c '
  if grep -rnE "\.(skip|todo|only)\(|skip:|todo:|\|\| true|set \+e" modules/context-domains/test; then exit 1; fi; echo "(none)"'
run "模块源码单文件 ≤ 400 行" bash -c 'export LC_ALL=C; wc -l $(find modules/context-domains/src -name "*.ts") | grep -v " total$" | sort -n | tail -3; test "$(wc -l $(find modules/context-domains/src -name "*.ts") | grep -v " total$" | sort -n | tail -1 | awk "{print \$1}")" -le 400' 

step "1b 入口测试与合入态（只读 git 核对）"
run "entry.test.mjs 与合入提交 9b39161 里的一致（合并取了 CT1 版）" bash -c 'test -z "$(git diff 9b39161 HEAD -- packages/dsh-harness/test/entry.test.mjs)"'
run "合入态 entry.test.mjs 两处改动仍在（:454 并集 / :572 筛有页面模块）" bash -c '
  git show 9b39161:packages/dsh-harness/test/entry.test.mjs | grep -q "flatMap((id) => pagesOf(id))" &&
  git show 9b39161:packages/dsh-harness/test/entry.test.mjs | grep -q "const withPages = ALL_MODULES.filter((id) => pagesOf(id).length > 0)"'
run "合入态基线含 mod-context-domains 94、合计 1362（11 包）" bash -c '
  git show d3530c3:tools/baseline/record.mjs | grep -qE "mod-context-domains.{0,2}: 94" &&
  git show d3530c3:tools/baseline/record.mjs | grep -q "tests: 1362" &&
  git show d3530c3:tools/baseline/verify-baseline.json | grep -q "\"tests\": 1362"'
run "合入态 modules 含 archify 页（withPages 仍 ≥2：archify/memory）" bash -c '
  git show d3530c3:modules/archify/module.json | grep -q "\"key\": \"archify-projects\""'

# ─────────────────────────── 2. 行为对拍（旧 lib vs 新 src/host） ───────────────────────────
step "2 行为对拍：28 条 HTTP + 11 条鉴权 + 边角 + 落盘"
run "HTTP/鉴权/落盘对拍（old vs new）" node "$HERE/diff/run-diff.mjs"
run "落盘格式对拍（normalizeDocument / load / 坏文件留证 / >v7 只读 / v1）" node "$HERE/diff/compare-store.mjs"

# ─────────────────────────── 3. 反向验证（模块测试） ───────────────────────────
step "3 反向验证：改坏新模块逻辑 → 测试必须红 → 还原必须绿"
run "模块测试反向验证（5 个独立变异）" node "$HERE/reverse/reverse-modules.mjs"

# ─────────────────────────── 4. 反向验证（入口测试） ───────────────────────────
step "4 反向验证：入口测试（镜像里改源码 → 重建）"
run "入口测试反向验证（E1 内层 catch / E2 全部 catch / E3 关行过滤）" node "$HERE/reverse/reverse-entry.mjs"
echo "（E1 只去掉一层 try/catch 仍绿：另一层 per-page catch 还在兜底，行为未变；E2 全去掉才红 —— 见 CHECK.md 限定条件）"

# ─────────────────────────── 5. 隔离 DSH（13208） ───────────────────────────
step "5 隔离 DSH 实测（端口 $PORT，隔离 home $CHK_TMP/iso/home，只装 dsh-harness）"
# 用上一节镜像里从当前源码重建的 harness（不依赖工作树里 gitignore 的 lib/dist）
run "隔离 DSH 实测" env CHK_HARNESS_DIR="$CHK_TMP/reverse/entry/repo/packages/dsh-harness" node "$HERE/iso/run-iso.mjs"
run "Cordis inject 语义探针（connection 不加 inject 会不会抛/挂不上）" node "$HERE/iso/cordis-probe.mjs"

# ─────────────────────────── 6. 收尾 ───────────────────────────
step "6 收尾：端口与进程"
echo "---- ss -ltnp | grep -E ':1320[48]'"
if ss -ltnp 2>/dev/null | grep -E ':1320[48]'; then echo "FAIL 端口仍被占用"; FAILED=$((FAILED + 1)); else echo "PASS 13204/13208 无监听"; fi
echo "---- pgrep -af（本次检查起的进程）"
if pgrep -af 'dsh.*--port 13208|node .*chk-ct1/(iso|reverse|diff)/' | grep -v 'pgrep -af'; then
  echo "FAIL 有残留进程（上面列出的）"; FAILED=$((FAILED + 1))
else
  echo "PASS 无残留的检查进程"
fi

echo
echo "==================== 结果 ===================="
if [ "$FAILED" -eq 0 ]; then echo "ALL PASS（0 FAIL）"; else echo "FAILED=$FAILED"; fi
echo "完整输出：$LOG"
exit "$FAILED"
