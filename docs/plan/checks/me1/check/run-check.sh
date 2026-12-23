#!/usr/bin/env bash
# ME1 检查轮 · 从零重跑全部探测。
#
# 坐标：工作树 /home/xirizhi/work/worktrees/dsh-plugins/me1；临时根
#      /home/xirizhi/work/tmp/2026-12-23/chk-me1；端口 13213。
# 开头无条件 export 隔离的 DSH_HOME / HOME / TMPDIR 并拒绝非隔离；清理只用于自己的临时根。
#
# 步骤：
#   0. 隔离变量钉住 + 拒绝非隔离 + 从零重建 chk-me1
#   1. 副本 typecheck（mod-memory 副本）
#   2. 静态保真 / 冻结面 / 发布面 / 隔离（check/probe-static.mjs）
#   2b. 函数面结构对拍（check/emit-diff.mjs）
#   3. 模块 360 条 + 旧包 360 条（副本里跑，只读工作树）
#   3b. skill provider 与本地运行时 status 旧/新对拍（check/skill-parity.mjs）
#   4. 隔离 DSH 实测 13213（check/iso-check.mjs，检查方自写）
#   5. npm 包布局探测（check/npm-layout-probe.mjs）
#   6. 反向验证 5 处变异 + K6 分流双向反证（check/reverse.mjs）
#   7. 收尾核对：端口 13213、DSH 进程、工作树状态；默认清理临时根
set -uo pipefail

ROOT=/home/xirizhi/work/tmp/2026-12-23/chk-me1
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
WT=$(cd "$SCRIPT_DIR/../../../../.." && pwd)
PORT=13213

# 无条件钉住隔离变量。
export DSH_HOME="$ROOT/iso/home"
export HOME="$ROOT/home"
export TMPDIR="$ROOT/tmp"
export TMP="$TMPDIR"
export TEMP="$TMPDIR"

refuse() { echo "REFUSE: $*" >&2; exit 2; }
case "$DSH_HOME" in "$ROOT"/*) ;; *) refuse "DSH_HOME 不是隔离目录（$DSH_HOME）" ;; esac
case "$HOME" in "$ROOT"/*) ;; *) refuse "HOME 不是隔离目录（$HOME）" ;; esac
case "$TMPDIR" in "$ROOT"/*) ;; *) refuse "TMPDIR 不是隔离目录（$TMPDIR）" ;; esac
case "$ROOT" in /home/xirizhi/work/tmp/2026-12-23/chk-me1*) ;; *) refuse "临时根不对（$ROOT）" ;; esac
[ "$DSH_HOME" != "/home/xirizhi/.dsh" ] || refuse "DSH_HOME 指向真实 ~/.dsh"
[ "$HOME" != "/home/xirizhi" ] || refuse "HOME 指向真实 home"
[ -d "$WT/modules/memory" ] || refuse "工作树不对（$WT）"

probe=$(node -e 'process.stdout.write(process.env.DSH_HOME ?? "")')
[ "$probe" = "$DSH_HOME" ] || refuse "子进程拿到的 DSH_HOME 不对（$probe）"

FAILED=0
step() {
  local label=$1
  shift
  echo
  echo "########## $label"
  if ! "$@"; then
    echo "########## FAILED: $label"
    FAILED=1
  fi
}

echo "== 0. 隔离变量与临时根"
echo "   WT=$WT"
echo "   DSH_HOME=$DSH_HOME"
echo "   HOME=$HOME TMPDIR=$TMPDIR"
if ss -ltn 2>/dev/null | grep -q ":$PORT "; then
  refuse "端口 $PORT 已被占用（先 ss -ltnp | grep $PORT 看清是谁）"
fi

rm -rf "$ROOT"
mkdir -p "$ROOT/src/modules" "$ROOT/old" "$ROOT/evidence" "$ROOT/iso/home" "$ROOT/home" "$ROOT/tmp"
cp -a "$WT/modules/memory" "$ROOT/src/modules/memory"
cp -a "$WT/packages/dsh-horon" "$ROOT/old/dsh-horon"
cp "$WT/tsconfig.base.json" "$WT/tsconfig.harness.json" "$ROOT/src/"
ln -s "$WT/node_modules" "$ROOT/src/node_modules"

echo
echo "== 1. mod-memory 副本 typecheck"
if ( cd "$ROOT/src" && "$WT/node_modules/.bin/tsc" -p modules/memory/tsconfig.json ); then
  echo "typecheck ok (exit=0)"
else
  echo "typecheck FAILED"; FAILED=1
fi

step "2. 静态保真/冻结面/发布面/隔离" node "$SCRIPT_DIR/probe-static.mjs"
step "2b. 函数面结构对拍（旧包 8 个 JS → 新模块 29 个 TS）" node "$SCRIPT_DIR/emit-diff.mjs"


echo
echo "########## 3. 模块 360 条与旧包 360 条（副本）"
echo "--- modules/memory/test"
if ( cd "$ROOT/src" && node --test modules/memory/test ) > "$ROOT/evidence/mod-memory-test.out" 2>&1; then
  grep -aE "^ℹ (tests|pass|fail|cancelled|skipped|todo)" "$ROOT/evidence/mod-memory-test.out"
else
  echo "mod-memory tests FAILED"; tail -20 "$ROOT/evidence/mod-memory-test.out"; FAILED=1
fi
echo "--- packages/dsh-horon/tests"
if ( cd "$ROOT/old/dsh-horon" && node --test tests ) > "$ROOT/evidence/old-horon-test.out" 2>&1; then
  grep -aE "^ℹ (tests|pass|fail|cancelled|skipped|todo)" "$ROOT/evidence/old-horon-test.out"
else
  echo "old dsh-horon tests FAILED"; tail -20 "$ROOT/evidence/old-horon-test.out"; FAILED=1
fi

step "3b. skill provider / 本地运行时 status 旧新对拍" node "$SCRIPT_DIR/skill-parity.mjs"
step "4. 隔离 DSH 实测（端口 $PORT）" node "$SCRIPT_DIR/iso-check.mjs"
step "5. npm 布局探测（M3 资产解析缺口）" node "$SCRIPT_DIR/npm-layout-probe.mjs"
step "6. 反向验证（5 变异 + K6 分流双向反证）" node "$SCRIPT_DIR/reverse.mjs"

echo
echo "########## 7. 收尾核对"
PORT_LINE=$(ss -ltn 2>/dev/null | grep -E ":$PORT " || true)
if [ -z "$PORT_LINE" ]; then echo "端口 $PORT 已释放（ss -ltn 无 $PORT）"; else echo "端口 $PORT 仍被占用：$PORT_LINE"; FAILED=1; fi
DSH_PROCS=$(pgrep -af 'dsh/lib/bin.js web' | grep -E -- "--port $PORT( |$)" || true)
if [ -z "$DSH_PROCS" ]; then echo "没有 --port $PORT 的 DSH 进程（pgrep -af 'dsh/lib/bin.js web' | grep $PORT 为空）"; else echo "残留 DSH 进程：$DSH_PROCS"; FAILED=1; fi
STAGE_PROCS=$(pgrep -af 'harness-root' || true)
if [ -z "$STAGE_PROCS" ]; then echo "没有 harness-root 子进程残留"; else echo "残留 harness-root 进程：$STAGE_PROCS"; FAILED=1; fi

echo "--- 工作树 git status --porcelain（应只有检查自己的 docs/plan/checks/me1/）"
git -C "$WT" status --porcelain || true
STATUS_EXTRA=$(git -C "$WT" status --porcelain | grep -v 'docs/plan/checks/me1/' || true)
if [ -n "$STATUS_EXTRA" ]; then echo "工作树有意外改动：$STATUS_EXTRA"; FAILED=1; else echo "工作树除检查目录外干净"; fi

if [ "${KEEP_CHK:-0}" = "1" ]; then
  echo "KEEP_CHK=1，保留 $ROOT"
else
  rm -rf "$ROOT"
  echo "已清理临时根 $ROOT"
fi

echo
if [ "$FAILED" -eq 0 ]; then echo "run-check: ALL PASS"; else echo "run-check: FAILED"; fi
exit "$FAILED"
