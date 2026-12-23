#!/usr/bin/env bash
# ME3 检查轮 · 从零重跑全部探测。
#
# 坐标：工作树 /home/xirizhi/work/worktrees/dsh-plugins/me3；临时根
#      /home/xirizhi/work/tmp/2026-12-23/chk-me3；端口 13227。
# 开头无条件 export 隔离的 DSH_HOME / HOME / TMPDIR 并拒绝非隔离；清理只用于自己的临时根。
# 只在 chk-me3 的副本里改坏/还原（工作树只读），证据最后抄进 check/evidence/。
#
# 步骤：
#   0. 隔离变量钉住 + 拒绝非隔离 + 从零重建 chk-me3（拷贝 me3 工作树 + refactor/harness 副本）
#   1. 副本构建 dsh-harness（两页块）+ 全量 modules/memory 测试（383/0/0）
#   2. 静态探测（地界 / 搬迁保真 / 路由 / 测试真假 / K13+locale）：check/static-probe.mjs
#   3. 反向验证 4 处变异（搜索参数 / 回滚路由 / 标签 / 权重文案）：check/reverse.mjs
#   4. K13 15 条 Playwright（12 页，13227，隔离 iso-k13）：在 refactor/harness 副本里跑
#   5. 隔离 DSH 实测（只装 dsh-harness，11 标签 / 按需块 / 空库降级 / 补库交互）：check/iso-check.mjs
#   6. 收尾核对：端口 13227、DSH 进程、工作树状态；证据抄进 check/evidence/；默认清理临时根
set -uo pipefail

ROOT=/home/xirizhi/work/tmp/2026-12-23/chk-me3
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
WT=$(cd "$SCRIPT_DIR/../../../../.." && pwd)
LEAD=${K13_TREE:-/home/xirizhi/work/worktrees/dsh-plugins/lead}
PORT=13227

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
case "$ROOT" in /home/xirizhi/work/tmp/2026-12-23/chk-me3*) ;; *) refuse "临时根不对（$ROOT）" ;; esac
[ "$DSH_HOME" != "/home/xirizhi/.dsh" ] || refuse "DSH_HOME 指向真实 ~/.dsh"
[ "$HOME" != "/home/xirizhi" ] || refuse "HOME 指向真实 home"
[ -d "$WT/modules/memory" ] || refuse "工作树不对（$WT）"
[ -d "$LEAD/packages/dsh-harness/tests/pages" ] || refuse "找不到 refactor/harness 工作树（$LEAD）；用 K13_TREE 指定"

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
echo "   LEAD=$LEAD"
echo "   DSH_HOME=$DSH_HOME"
echo "   HOME=$HOME TMPDIR=$TMPDIR"
if ss -ltn 2>/dev/null | grep -q ":$PORT "; then
  refuse "端口 $PORT 已被占用（先 ss -ltnp | grep $PORT 看清是谁）"
fi

rm -rf "$ROOT"
mkdir -p "$ROOT/evidence" "$ROOT/iso/home" "$ROOT/iso/home-user" "$ROOT/home" "$ROOT/tmp"
LOG="$ROOT/run-check.out"
exec > >(tee "$LOG") 2>&1

echo "== 0b. 拷贝工作树副本（node_modules 链回工作树，工作树不写）"
rsync -a --exclude node_modules --exclude .git --exclude test-results --exclude .nx \
  --exclude design-report.md --exclude design-report.sarif "$WT/" "$ROOT/repo/"
ln -s "$WT/node_modules" "$ROOT/repo/node_modules"
for d in libs/dsh-api/node_modules modules/archify/node_modules packages/dsh-credentials-vaultwarden/node_modules; do
  if [ -d "$WT/$d" ]; then mkdir -p "$(dirname "$ROOT/repo/$d")"; ln -s "$WT/$d" "$ROOT/repo/$d"; fi
done
rsync -a --exclude node_modules --exclude .git --exclude test-results --exclude .nx \
  --exclude design-report.md --exclude design-report.sarif "$LEAD/" "$ROOT/k13-repo/"
ln -s "$LEAD/node_modules" "$ROOT/k13-repo/node_modules"
for d in libs/dsh-api/node_modules modules/archify/node_modules packages/dsh-credentials-vaultwarden/node_modules; do
  if [ -d "$LEAD/$d" ]; then mkdir -p "$(dirname "$ROOT/k13-repo/$d")"; ln -s "$LEAD/$d" "$ROOT/k13-repo/$d"; fi
done
echo "repo 副本 $(du -sh "$ROOT/repo" | cut -f1)；k13 副本 $(du -sh "$ROOT/k13-repo" | cut -f1)"

echo
echo "########## 1. 副本构建 + modules/memory 全量测试"
if ( cd "$ROOT/repo" && node tools/harness-manifest/build.mjs ) > "$ROOT/evidence/build.txt" 2>&1; then
  echo "构建 exit=0：$(grep -a 'harness build ok' "$ROOT/evidence/build.txt" | tail -1)"
else
  echo "构建 FAILED"; tail -20 "$ROOT/evidence/build.txt"; FAILED=1
fi
if ( cd "$ROOT/repo" && node --test modules/memory/test ) > "$ROOT/evidence/mod-memory.txt" 2>&1; then
  grep -aE "^ℹ (tests|pass|fail|cancelled|skipped|todo)" "$ROOT/evidence/mod-memory.txt"
else
  echo "modules/memory 测试 FAILED"; tail -20 "$ROOT/evidence/mod-memory.txt"; FAILED=1
fi
if ( cd "$ROOT/repo" && "$ROOT/repo/node_modules/.bin/tsc" -p modules/memory/tsconfig.json ) > "$ROOT/evidence/typecheck.txt" 2>&1; then
  echo "typecheck exit=0（tsc -p modules/memory/tsconfig.json）"
else
  echo "typecheck FAILED"; tail -20 "$ROOT/evidence/typecheck.txt"; FAILED=1
fi
if ( cd "$ROOT/repo" && node tools/harness-manifest/generate.mjs --check ) > "$ROOT/evidence/manifest-check.txt" 2>&1; then
  echo "manifest:check exit=0"
else
  echo "manifest:check FAILED"; tail -10 "$ROOT/evidence/manifest-check.txt"; FAILED=1
fi
if ( cd "$ROOT/repo/modules/memory" && node ../../tools/design/cli.mjs lint --project . --fail ) > "$ROOT/evidence/design.txt" 2>&1; then
  echo "design lint（modules/memory）exit=0：$(tail -1 "$ROOT/evidence/design.txt")"
else
  echo "design lint FAILED"; tail -10 "$ROOT/evidence/design.txt"; FAILED=1
fi

echo
echo "########## 2. 静态探测（地界 / 搬迁保真 / 路由 / 测试真假 / K13+locale）"
if node "$SCRIPT_DIR/static-probe.mjs" --wt="$WT" --k13="$ROOT/k13-repo" --repo="$ROOT/repo" > "$ROOT/evidence/static.txt" 2>&1; then
  grep -aE "FAIL|NOTE|static-probe:" "$ROOT/evidence/static.txt" || true
else
  cat "$ROOT/evidence/static.txt"; echo "静态探测 FAILED"; FAILED=1
fi

echo
echo "########## 3. 反向验证（4 处变异，红→绿）"
if node "$SCRIPT_DIR/reverse.mjs" --repo="$ROOT/repo" > "$ROOT/evidence/reverse.txt" 2>&1; then
  grep -aE "PASS|FAIL|reverse:" "$ROOT/evidence/reverse.txt"
else
  grep -aE "PASS|FAIL|reverse:" "$ROOT/evidence/reverse.txt"; echo "反向验证 FAILED"; FAILED=1
fi

echo
echo "########## 4. K13 15 条 Playwright（12 页，端口 $PORT，隔离 iso-k13）"
(
  cd "$ROOT/k13-repo/packages/dsh-harness" &&
  K13_ISO_ROOT="$ROOT/iso-k13" K13_PORT="$PORT" "$ROOT/k13-repo/node_modules/.bin/playwright" test
) > "$ROOT/evidence/k13.txt" 2>&1
K13_EXIT=$?
grep -aE "passed|failed|页面「(审核|解剖)」|驾驶舱 12 个页面|白名单命中|清理：" "$ROOT/evidence/k13.txt" | tail -12
if [ "$K13_EXIT" -ne 0 ]; then echo "K13 FAILED（exit=$K13_EXIT）"; tail -30 "$ROOT/evidence/k13.txt"; FAILED=1; fi

echo
echo "########## 5. 隔离 DSH 实测（只装 dsh-harness，端口 $PORT）"
if node "$SCRIPT_DIR/iso-check.mjs" --wt="$WT" > "$ROOT/evidence/iso.txt" 2>&1; then
  grep -aE "FAIL|iso-check:|NOTE|^    \.\." "$ROOT/evidence/iso.txt"
else
  grep -aE "PASS|FAIL|iso-check:" "$ROOT/evidence/iso.txt"; echo "隔离 DSH FAILED"; FAILED=1
fi

echo
echo "########## 6. 收尾核对"
PORT_LINE=$(ss -ltn 2>/dev/null | grep -E ":$PORT " || true)
if [ -z "$PORT_LINE" ]; then echo "端口 $PORT 已释放（ss -ltn 无 $PORT）"; else echo "端口 $PORT 仍被占用：$PORT_LINE"; FAILED=1; fi
DSH_PROCS=$(pgrep -af 'dsh/lib/bin.js web' | grep -E -- "--port $PORT( |$)" || true)
if [ -z "$DSH_PROCS" ]; then echo "没有 --port $PORT 的 DSH 进程（pgrep -af 'dsh/lib/bin.js web' | grep $PORT 为空）"; else echo "残留 DSH 进程：$DSH_PROCS"; FAILED=1; fi
STAGE_PROCS=$(pgrep -af 'chk-me3/(iso|k13-repo|repo)' || true)
if [ -z "$STAGE_PROCS" ]; then echo "没有 chk-me3 子进程残留"; else echo "残留 chk-me3 进程：$STAGE_PROCS"; FAILED=1; fi
echo "--- 工作树 git status --porcelain（应只有检查自己的 docs/plan/checks/me3/）"
git -C "$WT" status --porcelain || true
STATUS_EXTRA=$(git -C "$WT" status --porcelain | grep -v 'docs/plan/checks/me3/' || true)
if [ -n "$STATUS_EXTRA" ]; then echo "工作树有意外改动：$STATUS_EXTRA"; FAILED=1; else echo "工作树除检查目录外干净"; fi

echo
echo "########## 7. 证据抄进 check/evidence/"
sleep 0.3
mkdir -p "$SCRIPT_DIR/evidence"
cp "$ROOT/evidence/"* "$SCRIPT_DIR/evidence/" 2>/dev/null || true
ls -la "$SCRIPT_DIR/evidence/"

echo
if [ "$FAILED" -eq 0 ]; then echo "run-check: ALL PASS"; else echo "run-check: FAILED"; fi
# 把本轮完整日志（含上面这行结论）抄进证据，再清临时根。
sleep 0.3
cp "$LOG" "$SCRIPT_DIR/evidence/run-check.out" 2>/dev/null || true

if [ "${KEEP_CHK:-0}" = "1" ]; then
  echo "KEEP_CHK=1，保留 $ROOT"
else
  rm -rf "$ROOT"
  echo "已清理临时根 $ROOT"
fi

exit "$FAILED"
