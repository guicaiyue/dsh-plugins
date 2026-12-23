#!/usr/bin/env bash
# CT2 独立检查：从零重跑全部探测（先删自己的临时目录也能跑）。
#
# 用法：bash docs/plan/checks/ct2/check/run-check.sh
#   CHK_KEEP_TMP=1  调试时保留 $CHK_TMP（默认跑完清理）
#
# 规矩：本脚本只读被检查的工作树（只写 docs/plan/checks/ct2/**）；改坏/还原全部在 $CHK_TMP/repo 副本；
# 隔离 DSH 用端口 13216、隔离 home $CHK_TMP/iso/home；开头无条件 export DSH_HOME 并拒绝非隔离路径；
# 不读 ~/.dsh；结束前只清自己起的进程/端口/临时目录。
set -uo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=${CHK_REPO:-$(cd "$HERE/../../../../.." && pwd)}
CHK_TMP=${CHK_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-ct2}
case "$CHK_TMP" in
  /home/xirizhi/work/tmp/2026-12-23/chk-ct2) ;;
  *) echo "REFUSE: CHK_TMP 必须是 /home/xirizhi/work/tmp/2026-12-23/chk-ct2（本脚本会 rm -rf 它）：$CHK_TMP" >&2; exit 2 ;;
esac
case "$REPO" in
  /home/xirizhi/work/worktrees/dsh-plugins/ct2) ;;
  *) echo "REFUSE: 只检查 ct2 工作树（/home/xirizhi/work/worktrees/dsh-plugins/ct2），收到 $REPO" >&2; exit 2 ;;
esac
# 无条件 export DSH_HOME 并拒绝非隔离（继承来的 DSH_HOME=/home/xirizhi/.dsh 会被覆盖并核对）
export DSH_HOME="$CHK_TMP/iso/home"
case "$DSH_HOME" in
  /home/xirizhi/work/tmp/2026-12-23/chk-ct2/iso/*) ;;
  *) echo "REFUSE: DSH_HOME 不是隔离目录：$DSH_HOME" >&2; exit 2 ;;
esac
PORT=13216
BASE=ea01921
ISO_ROOT="$CHK_TMP/iso"
USER_HOME="$ISO_ROOT/user-home"
COPY="$CHK_TMP/repo"
DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js
LOG="$HERE/last-run.txt"
: > "$LOG"
exec > >(tee -a "$LOG") 2>&1

FAILED=0
PASS_COUNT=0
step() { echo; echo "==================== $* ===================="; }
pass() { PASS_COUNT=$((PASS_COUNT + 1)); echo "PASS  $*"; }
fail() { FAILED=$((FAILED + 1)); echo "FAIL  $*"; }
expect() { # expect <label> <cond-cmd>
  local label="$1"; shift
  if "$@"; then pass "$label"; else fail "$label"; fi
}
run_cmd() { # run_cmd <label> <cmd...>; sets RC
  echo "---- $1"; shift
  echo "\$ $*"
  "$@"; RC=$?
  return 0
}

cleanup_server() {
  local pidfile="$ISO_ROOT/server.pid"
  if [ -f "$pidfile" ]; then
    local pid; pid=$(cat "$pidfile" 2>/dev/null || true)
    if [ -n "${pid:-}" ] && kill -0 "$pid" 2>/dev/null; then
      kill -TERM -"$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
      for _ in $(seq 1 40); do kill -0 "$pid" 2>/dev/null || break; sleep 0.25; done
      kill -KILL -"$pid" 2>/dev/null || true
    fi
    rm -f "$pidfile"
  fi
}
trap cleanup_server EXIT

start_dsh() { # start_dsh <home> <logfile>
  local home="$1" log="$2" pidfile="$ISO_ROOT/server.pid"
  if ss -ltn 2>/dev/null | grep -q ":$PORT "; then echo "FAIL 端口 $PORT 启动前已占用（不杀别人的进程）"; return 1; fi
  ( cd "$COPY" || exit 1; DSH_HOME="$home" HOME="$USER_HOME" setsid node "$DSH_BIN" web --no-open --host 127.0.0.1 --port "$PORT" --trusted-host "127.0.0.1:$PORT" > "$log" 2>&1 & echo $! > "$pidfile" )
  for _ in $(seq 1 120); do
    if grep -q 'dsh web: http' "$log" 2>/dev/null; then return 0; fi
    if [ -f "$pidfile" ] && ! kill -0 "$(cat "$pidfile")" 2>/dev/null; then echo "DSH 提前退出："; tail -20 "$log"; return 1; fi
    sleep 0.5
  done
  echo "DSH 启动超时："; tail -20 "$log"; return 1
}
stop_dsh() {
  cleanup_server
  for _ in $(seq 1 40); do
    if ! ss -ltn 2>/dev/null | grep -q ":$PORT "; then return 0; fi
    sleep 0.25
  done
  return 1
}

echo "CT2 检查：repo=$REPO  tmp=$CHK_TMP  base=$BASE  port=$PORT  时间=$(date -Is)"
echo "node=$(node --version)  dsh=$DSH_BIN"
echo "DSH_HOME（强制）=$DSH_HOME"

rm -rf "$CHK_TMP"
mkdir -p "$CHK_TMP" "$ISO_ROOT/evidence"
cd "$REPO" || { echo "无法进入 $REPO"; exit 1; }

# ─────────────────────────── 1. 地界 / 旧包 / 改动范围 ───────────────────────────
step "1 地界：工作树干净、旧包一行未改、改动都在允许范围"
echo "HEAD $(git rev-parse --short HEAD)  branch $(git rev-parse --abbrev-ref HEAD)"
DIRTY=$(git status --porcelain | grep -vE 'docs/plan/checks/ct2/' || true)
if [ -z "$DIRTY" ]; then pass "工作树干净（除本检查 docs/plan/checks/ct2/）"; else fail "工作树有开发改动：$DIRTY"; fi
OLD_DIFF=$(git diff --name-only "$BASE"...HEAD -- packages/dsh-context-domains | wc -l | tr -d ' ')
if [ "$OLD_DIFF" = "0" ]; then pass "旧包 packages/dsh-context-domains 一行未改（$BASE..HEAD）"; else fail "旧包被改：$OLD_DIFF 个文件"; fi
SCOPE_BAD=$(git diff --name-only "$BASE"...HEAD \
  | grep -vE '^(modules/context-domains/|docs/plan/worklog/ct2/|packages/dsh-harness/src/generated/modules\.ts$|libs/dsh-api/(api-inventory\.json|dsh-api\.md)$|libs/ui/|docs/plan/checks/ct2/)' || true)
if [ -z "$SCOPE_BAD" ]; then pass "CT2 改动路径都在任务书允许范围"; else fail "越界改动：$SCOPE_BAD"; fi

# ─────────────────────────── 2. 副本 + 干净 build ───────────────────────────
step "2 复制工作树到 $COPY 并从零 build（删除 dist 再 build）"
cp -a --reflink=auto "$REPO" "$COPY" || { echo "复制失败"; exit 1; }
rm -rf "$COPY/packages/dsh-harness/dist"
( cd "$COPY" && NX_DAEMON=false NX_SOCKET_DIR="$CHK_TMP/nx-socket" pnpm -s nx run dsh-harness:build --skip-nx-cache > "$CHK_TMP/build.log" 2>&1 )
RC=$?
tail -6 "$CHK_TMP/build.log"
if [ "$RC" = "0" ] && [ -f "$COPY/packages/dsh-harness/dist/client.js" ]; then pass "副本 dsh-harness:build exit 0（dist/client.js 在位）"; else fail "副本 build 失败（exit $RC）"; fi
ls "$COPY/packages/dsh-harness/dist"/*.js | xargs -n1 basename | tr '\n' ' '; echo

# ─────────────────────────── 3. 静态契约 / 页面对照 / 测试 ───────────────────────────
step "3 静态契约（module.json / 页面标记 / 生成物 / 依赖声明 / 报告数字）"
run_cmd "static-checks.mjs" node "$HERE/static-checks.mjs" "$REPO"
if [ "$RC" = "0" ]; then pass "static-checks 硬断言"; else fail "static-checks 硬断言失败"; fi

run_cmd "页面搬运对照（旧 client.js vs 新 client/**）" python3 "$HERE/compare-pages.py" "$REPO"
if [ "$RC" = "0" ]; then pass "页面搬运对照（类名/中文文案/属性/CSS 只有两处有意改动）"; else fail "页面搬运对照失败"; fi

run_cmd "manifest:check" node tools/harness-manifest/generate.mjs --check
if [ "$RC" = "0" ]; then pass "manifest:check"; else fail "manifest:check"; fi
run_cmd "inventory:check" node libs/dsh-api/scripts/inventory.mjs --check
if [ "$RC" = "0" ]; then pass "inventory:check"; else fail "inventory:check"; fi

step "3b 测试：134/0/0、无 skip/todo/only、无吞失败；老包 83"
( cd "$COPY" && node --test modules/context-domains/test > "$CHK_TMP/module-test.out" 2>&1 ); RC=$?
cat "$CHK_TMP/module-test.out" | grep -E '^ℹ (tests|pass|fail|skipped|todo)'
if [ "$RC" = "0" ] && grep -q '^ℹ tests 134$' "$CHK_TMP/module-test.out" && grep -q '^ℹ pass 134$' "$CHK_TMP/module-test.out" && grep -q '^ℹ fail 0$' "$CHK_TMP/module-test.out" && grep -q '^ℹ skipped 0$' "$CHK_TMP/module-test.out" && grep -q '^ℹ todo 0$' "$CHK_TMP/module-test.out"; then
  pass "mod-context-domains 测试 134 pass / 0 fail / 0 skipped / 0 todo"
else fail "mod-context-domains 测试不是 134/0/0"; fi
NO_SKIP=$(grep -rnE '\.(skip|todo|only)\(|skip:|todo:' modules/context-domains/test || true)
if [ -z "$NO_SKIP" ]; then pass "新增测试无 skip/todo/only"; else fail "测试里有 skip/todo/only：$NO_SKIP"; fi
TAUT=$(grep -rnE 'assert\.ok\(true\)|assert\.equal\(1, 1\)|\|\| true' modules/context-domains/test || true)
if [ -z "$TAUT" ]; then pass "测试里没有恒真断言 / || true 吞失败"; else fail "测试疑似假检查：$TAUT"; fi
( cd "$COPY" && node --test packages/dsh-context-domains/test > "$CHK_TMP/old-test.out" 2>&1 ); RC=$?
grep -E '^ℹ (tests|pass|fail)' "$CHK_TMP/old-test.out"
if [ "$RC" = "0" ] && grep -q '^ℹ pass 83$' "$CHK_TMP/old-test.out"; then pass "旧包测试 83/0/0（未改）"; else fail "旧包测试不是 83"; fi

# ─────────────────────────── 4. 设计门禁 ───────────────────────────
step "4 设计门禁：modules/context-domains/src/client/** 被 lint:design 扫到"
( cd "$REPO/modules/context-domains" && node ../../tools/design/cli.mjs lint --project . --fail --json > "$CHK_TMP/design.json" 2> "$CHK_TMP/design.err" ); RC=$?
if [ "$RC" = "0" ]; then
  python3 - "$CHK_TMP/design.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
files=d.get('files',[])
print('design files=%d total=%d' % (len(files), d.get('total',-1)))
print('\n'.join('  '+f for f in files))
assert len(files)==19, len(files)
assert d.get('total')==0, d.get('total')
PY
  if [ "$?" = "0" ]; then pass "lint:design 扫到 19 个 client 文件、total=0"; else fail "lint:design files/total 不符"; fi
else
  tail -5 "$CHK_TMP/design.err"; fail "lint:design 失败（exit $RC）"
fi

# ─────────────────────────── 5. 干净检出 verify 复现性（F1） ───────────────────────────
step "5 复现性：删掉 dist 后直接 nx run mod-context-domains:verify（预期红 = FINDING F1）"
# 先用刚 build 的 dist 记录一次绿
( cd "$COPY" && NX_DAEMON=false NX_SOCKET_DIR="$CHK_TMP/nx-socket" pnpm -s nx run mod-context-domains:verify --skip-nx-cache > "$CHK_TMP/verify-green.out" 2>&1 ); RC=$?
tail -4 "$CHK_TMP/verify-green.out"
if [ "$RC" = "0" ] && grep -q 'ℹ tests 134' "$CHK_TMP/verify-green.out"; then pass "有 dist 时 mod-context-domains:verify exit 0（134 条）"; else fail "有 dist 时 verify 也失败（exit $RC）"; fi
rm -rf "$COPY/packages/dsh-harness/dist"
( cd "$COPY" && NX_DAEMON=false NX_SOCKET_DIR="$CHK_TMP/nx-socket" pnpm -s nx run mod-context-domains:verify --skip-nx-cache > "$CHK_TMP/verify-clean.out" 2>&1 ); RC=$?
tail -18 "$CHK_TMP/verify-clean.out" | sed 's/^/    /'
sed 's/\x1b\[[0-9;]*m//g' "$CHK_TMP/verify-clean.out" | grep -E '缺少 dist|ℹ (tests|pass|fail)' | tail -8 | sed 's/^/    /'
if [ "$RC" != "0" ] && grep -qE '缺少 dist|Failed tasks|mod-context-domains:test' "$CHK_TMP/verify-clean.out"; then
  echo "FINDING F1 干净检出（无 packages/dsh-harness/dist）直接 nx run mod-context-domains:verify 失败：test target 没 dependsOn dsh-harness:build，inputs 也没 dist。开发 RESULT 的 134/0/0 依赖已构建的 dist。"
else
  fail "干净检出 verify 竟然通过或失败原因不符（exit $RC）"
fi
# 同一干净状态下直接跑 node --test，记录失败条数（与 Nx 的失败原因互证）
( cd "$COPY" && node --test modules/context-domains/test > "$CHK_TMP/clean-direct.out" 2>&1 ); RCDIRECT=$?
echo "---- 无 dist 时直接 node --test modules/context-domains/test"
sed 's/\x1b\[[0-9;]*m//g' "$CHK_TMP/clean-direct.out" | grep -E '^ℹ (tests|pass|fail|skipped|todo)' | sed 's/^/    /'
if [ "$RCDIRECT" != "0" ] && sed 's/\x1b\[[0-9;]*m//g' "$CHK_TMP/clean-direct.out" | grep -q '^ℹ fail 27$'; then
  echo "FINDING F1（直接测试计数）：无 dist 时 134 tests / fail 27（就是页面/入口 27 条读块用例）。"
fi

# ─────────────────────────── 6. 反向验证（自己的三组） ───────────────────────────
step "6 反向验证（不复用开发 reverse-verify）：页面 order / 阈值单位 / 套件清理"
# 需要 dist：先重建
( cd "$COPY" && NX_DAEMON=false NX_SOCKET_DIR="$CHK_TMP/nx-socket" pnpm -s nx run dsh-harness:build --skip-nx-cache > "$CHK_TMP/rebuild-for-reverse.log" 2>&1 ); RC=$?
if [ "$RC" = "0" ]; then pass "重建 dist 供反向验证"; else fail "重建 dist 失败"; fi
run_cmd "reverse.mjs" node "$HERE/reverse.mjs" "$COPY"
if [ "$RC" = "0" ]; then pass "反向验证脚本完成（R1/R2 红→绿；R3 FINDING 见输出）"; else fail "反向验证脚本异常"; fi

# ─────────────────────────── 7. 套件发布/卸载与可重入（vm 探针） ───────────────────────────
step "7 套件发布/卸载清理 + 入口 dispose→apply 可重入（node:vm 真实产物）"
run_cmd "kit-reentry.mjs" node "$HERE/kit-reentry.mjs" "$COPY"
if [ "$RC" = "0" ]; then pass "kit publish/dispose/reapply 探针"; else fail "kit-reentry 探针失败"; fi

# ─────────────────────────── 8. 隔离 DSH 准备（13216） ───────────────────────────
step "8 隔离 DSH 环境：$ISO_ROOT/home（只装 dsh-harness）、$ISO_ROOT/home-old（+旧包）"
rm -rf "$ISO_ROOT/home" "$ISO_ROOT/home-old" "$USER_HOME" "$ISO_ROOT/evidence"
mkdir -p "$ISO_ROOT/evidence" \
  "$ISO_ROOT/home/profiles/web" "$ISO_ROOT/home/context-domains" \
  "$ISO_ROOT/home-old/profiles/web" "$ISO_ROOT/home-old/context-domains" \
  "$USER_HOME/.config" "$USER_HOME/.agents/skills/demo-skill" \
  "$USER_HOME/Documents/deepseek-harness/default-workspace/.dsh/skills/check-proj"
printf 'XDG_DOCUMENTS_DIR="$HOME/Documents"\n' > "$USER_HOME/.config/user-dirs.dirs"
cat > "$USER_HOME/.agents/skills/demo-skill/SKILL.md" <<'EOF'
---
name: demo-skill
description: 检查用技能（隔离 DSH）
when: 检查用
---

# demo-skill

- 检查要点
EOF
cat > "$USER_HOME/Documents/deepseek-harness/default-workspace/.dsh/skills/check-proj/SKILL.md" <<'EOF'
---
name: check-proj
description: 项目级检查技能
when: 检查用
---

# check-proj

- 项目检查要点
EOF
cat > "$CHK_TMP/seed-state.json" <<'EOF'
{
  "version": 7,
  "compaction": { "budgetTokens": 400000, "at": 1 },
  "disabledSkills": [],
  "disabledPlugins": [],
  "providerPlugins": {},
  "hiddenPresetSkills": [],
  "skillPresets": [{ "id": "p-old", "name": "老预设", "hidden": ["demo-skill"], "at": 2 }],
  "sessionPresets": {},
  "updatedAt": 1
}
EOF
cp "$CHK_TMP/seed-state.json" "$ISO_ROOT/home/context-domains/state.json"
cp "$CHK_TMP/seed-state.json" "$ISO_ROOT/home-old/context-domains/state.json"
cat > "$ISO_ROOT/home/profiles/web/cordis.patch.yml" <<'EOF'
- id: ui-settings-general
  name: "@deepseek-ai/dsh-client-ui-settings-general"
  config:
    welcomeNoticeVersion: 2026-09-28.1

EOF
cat > "$ISO_ROOT/home-old/profiles/web/cordis.patch.yml" <<'EOF'
- id: ui-settings-general
  name: "@deepseek-ai/dsh-client-ui-settings-general"
  config:
    welcomeNoticeVersion: 2026-09-28.1

EOF
( cd "$COPY" && DSH_HOME="$ISO_ROOT/home" HOME="$USER_HOME" node "$DSH_BIN" plugin --profile web add "$COPY/packages/dsh-harness" > "$CHK_TMP/plugin-add-round1.log" 2>&1 ); RC=$?
tail -3 "$CHK_TMP/plugin-add-round1.log"
if [ "$RC" = "0" ]; then pass "round1 plugin add dsh-harness"; else fail "round1 plugin add 失败"; fi

# ─────────────────────────── 9. 隔离 DSH 第一轮（只装 harness） ───────────────────────────
step "9 隔离 DSH 第一轮（端口 $PORT，只装 dsh-harness）"
if start_dsh "$ISO_ROOT/home" "$ISO_ROOT/evidence/boot-round1.log"; then
  pass "第一轮 DSH 启动（$(grep -o 'dsh web: http[^ ]*' "$ISO_ROOT/evidence/boot-round1.log" | head -1 | sed 's/token=.*/token=<redacted>/')）"
  run_cmd "round1.mjs" node "$HERE/round1.mjs" "$COPY" "$ISO_ROOT" "$PORT"
  if [ "$RC" = "0" ]; then pass "第一轮浏览器实测"; else fail "第一轮浏览器实测失败"; fi
else
  fail "第一轮 DSH 启动失败"; tail -20 "$ISO_ROOT/evidence/boot-round1.log"
fi
if stop_dsh; then pass "端口 $PORT 释放（第一轮）"; else fail "端口 $PORT 仍被占用（第一轮）"; fi

# ─────────────────────────── 10. 隔离 DSH 第二轮（旧包 + 合包） ───────────────────────────
step "10 隔离 DSH 第二轮：dsh-harness + 旧包 dsh-context-domains"
( cd "$COPY" && DSH_HOME="$ISO_ROOT/home-old" HOME="$USER_HOME" node "$DSH_BIN" plugin --profile web add "$COPY/packages/dsh-harness" > "$CHK_TMP/plugin-add-old-harness.log" 2>&1 ); RC1=$?
( cd "$COPY" && DSH_HOME="$ISO_ROOT/home-old" HOME="$USER_HOME" node "$DSH_BIN" plugin --profile web add "$COPY/packages/dsh-context-domains" > "$CHK_TMP/plugin-add-old-old.log" 2>&1 ); RC2=$?
tail -2 "$CHK_TMP/plugin-add-old-old.log"
if [ "$RC1" = "0" ] && [ "$RC2" = "0" ]; then pass "第二轮 plugin add harness + 旧包"; else fail "第二轮 plugin add 失败（$RC1/$RC2）"; fi
python3 - "$ISO_ROOT/home-old/profiles/web/package.json" <<'PY'
import json,sys
p=json.load(open(sys.argv[1]))
deps=p.get('dependencies',{})
print('profile dependencies:', sorted(deps))
assert 'dsh-harness' in deps and 'dsh-context-domains' in deps
print('profile bundles:', p.get('dsh',{}).get('profile',{}).get('bundles'))
PY
if [ "$?" = "0" ]; then pass "home-old profile 同时装 harness 与旧包"; else fail "home-old profile 依赖缺项"; fi

# 10a 不禁用 harness-context：DSH 启动期 duplicate prefix route（已知）
( cd "$COPY" && DSH_HOME="$ISO_ROOT/home-old" HOME="$USER_HOME" timeout 25 node "$DSH_BIN" web --no-open --host 127.0.0.1 --port "$PORT" --trusted-host "127.0.0.1:$PORT" > "$ISO_ROOT/evidence/boot-old-duplicate.log" 2>&1 ); RCD=$?
tail -8 "$ISO_ROOT/evidence/boot-old-duplicate.log"
if [ "$RCD" != "0" ] && grep -q 'duplicate prefix route "/context-domains/api"' "$ISO_ROOT/evidence/boot-old-duplicate.log"; then
  pass "旧包+合包（harness-context 仍开）：DSH 启动期 fatal duplicate prefix route（预期）"
else
  fail "旧包+合包（harness-context 仍开）没有复现 duplicate prefix route（exit $RCD）"
fi
if ss -ltn 2>/dev/null | grep -q ":$PORT "; then fail "duplicate 启动后端口仍被占用"; kill -TERM "$(ss -ltnp 2>/dev/null | grep ":$PORT " | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2)" 2>/dev/null || true; else pass "duplicate 启动未留下监听端口"; fi

# 10b 用户层关掉 harness-context 后再起
cat >> "$ISO_ROOT/home-old/profiles/web/cordis.patch.yml" <<'EOF'
# 同装旧包时 harness-context 与旧包都注册 /context-domains/api；在隔离 profile 用户层关掉它。
- id: harness-context
  disabled: true
EOF
if start_dsh "$ISO_ROOT/home-old" "$ISO_ROOT/evidence/boot-old.log"; then
  pass "第二轮 DSH 启动（harness-context disabled）"
  run_cmd "round2.mjs" node "$HERE/round2.mjs" "$COPY" "$ISO_ROOT" "$PORT"
  if [ "$RC" = "0" ]; then pass "第二轮浏览器实测"; else fail "第二轮浏览器实测失败"; fi
else
  fail "第二轮 DSH 启动失败"; tail -20 "$ISO_ROOT/evidence/boot-old.log"
fi
if stop_dsh; then pass "端口 $PORT 释放（第二轮）"; else fail "端口 $PORT 仍被占用（第二轮）"; fi

# ─────────────────────────── 11. 收尾 ───────────────────────────
step "11 收尾：工作树 / 端口 / 进程 / 临时目录"
DIRTY2=$(git status --porcelain | grep -vE 'docs/plan/checks/ct2/' || true)
if [ -z "$DIRTY2" ]; then pass "全程未改工作树（除 docs/plan/checks/ct2/）"; else fail "工作树被写脏：$DIRTY2"; fi
if ss -ltnp 2>/dev/null | grep -E ":$PORT "; then fail "端口 $PORT 仍有监听"; else pass "端口 $PORT 无监听"; fi
echo "---- pgrep -af（检查自己的 DSH）"
pgrep -af "dsh/lib/bin.js web.*--port $PORT" | grep -v 'pgrep -af' || echo "(none)"
if pgrep -af "dsh/lib/bin.js web.*--port $PORT" | grep -v 'pgrep -af' > /dev/null; then fail "仍有检查起的 DSH 进程"; else pass "无残留 DSH 进程"; fi

echo
echo "==================== 结果 ===================="
echo "PASS=$PASS_COUNT FAIL=$FAILED"
if [ "$FAILED" -eq 0 ]; then echo "ALL PASS（0 FAIL；FINDING 见上面输出）"; else echo "FAILED=$FAILED"; fi
echo "完整输出：$LOG"
if [ "${CHK_KEEP_TMP:-0}" != "1" ]; then rm -rf "$CHK_TMP"; echo "已清理临时目录 $CHK_TMP"; else echo "CHK_KEEP_TMP=1，保留 $CHK_TMP"; fi
exit "$FAILED"
