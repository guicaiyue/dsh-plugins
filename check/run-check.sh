#!/usr/bin/env bash
# K12a 检查：从零重跑全部探测（删掉临时目录后再跑也能跑）。
#
#   bash check/run-check.sh
#   （建议：bash check/run-check.sh 2>&1 | tee check/logs/last-run.log）
#
# 只读工作树的业务文件；反向验证在 $CHECK_TMP 的副本上改坏再还原。
# 探测对象：三个包的测试数（基线与现状）、官方 verify、反向验证、桩依赖、用户目录是否被写、
# BLOCKED.md 报的三条既有 bug。
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
TMP_ROOT="${CHECK_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-k12a}"

# rm -rf 前先确认临时目录是我们自己的。
case "$TMP_ROOT" in
  /home/xirizhi/work/tmp/2026-12-23/chk-k12a | /home/xirizhi/work/tmp/2026-12-23/chk-k12a/* | /tmp/chk-k12a | /tmp/chk-k12a/*) ;;
  *) echo "refusing to use unsafe CHECK_TMP=$TMP_ROOT"; exit 2 ;;
esac

check_fail=0
fail() { echo "  !! $*"; check_fail=1; }
counts() { sed -r 's/\x1B\[[0-9;]*[mK]//g' "$1" | grep -E '^ℹ (tests|pass|fail|skipped|todo) ' | tr '\n' ' '; echo; }
failed_names() { sed -r 's/\x1B\[[0-9;]*[mK]//g' "$1" | grep -E '^✖ ' | sort -u | head -n 8; }

# 运行日志写到 check/logs/last-run.log（该目录被 check/logs/.gitignore 忽略，不会弄脏工作树）。
mkdir -p "$HERE/logs"
if [ "${CHECK_NO_LOG:-0}" != "1" ]; then
  exec > >(tee "$HERE/logs/last-run.log") 2>&1
fi

echo "== K12a check =="
echo "worktree : $ROOT"
echo "branch   : $(git -C "$ROOT" branch --show-current)"
echo "HEAD     : $(git -C "$ROOT" rev-parse --short HEAD)"
echo "node     : $(node -v)"
echo "tmp      : $TMP_ROOT"
echo "DSH_HOME : ${DSH_HOME:-<unset>} (inherited; tests must not use it)"
echo

rm -rf "$TMP_ROOT"
mkdir -p "$TMP_ROOT"

# ── 0. 用户目录快照（只看 metadata，不读文件内容） ───────────────────────────
HOME_TS="$(find /home/xirizhi/.dsh /home/xirizhi/.horon -type f -printf '%T@\n' 2>/dev/null | sort -n | tail -1 | cut -d. -f1)"
HOME_TS="${HOME_TS:-0}"
LEFT_STATE="/home/xirizhi/.dsh/left-panel.json"
LEFT_BEFORE="$(stat -c '%Y %s' "$LEFT_STATE" 2>/dev/null || echo 'absent')"

echo "[0] 用户目录快照"
echo "    newest file mtime in ~/.dsh + ~/.horon (epoch): ${HOME_TS:-unknown}"
echo "    ~/.dsh/left-panel.json (mtime size) before     : $LEFT_BEFORE"
echo

# ── A. 测试数：开工基线（只跑原有测试文件）与现状（全量） ────────────────────
echo "[A1] 开工基线（三个包原有的测试文件）"
( cd "$ROOT/packages/dsh-cockpit" && node --test test/console.test.mjs ) > "$TMP_ROOT/base-cockpit.log" 2>&1
rc=$?; echo "    cockpit          exit=$rc : $(counts "$TMP_ROOT/base-cockpit.log")"
[ "$rc" -eq 0 ] || fail "cockpit baseline exit $rc"
( cd "$ROOT/packages/dsh-leftpanel" && node --test test/client-selfcheck.mjs test/dom-pass.mjs test/mock-integrity.mjs ) > "$TMP_ROOT/base-leftpanel.log" 2>&1
rc=$?; echo "    leftpanel        exit=$rc : $(counts "$TMP_ROOT/base-leftpanel.log")"
[ "$rc" -eq 0 ] || fail "leftpanel baseline exit $rc"
( cd "$ROOT/packages/dsh-design-system" && node --test test/client.mjs test/spec.mjs ) > "$TMP_ROOT/base-design.log" 2>&1
rc=$?; echo "    design-system    exit=$rc : $(counts "$TMP_ROOT/base-design.log")"
[ "$rc" -eq 0 ] || fail "design-system baseline exit $rc"
echo

echo "[A2] 现状（新增测试之后，node --test \"test/*.mjs\"）"
( cd "$ROOT/packages/dsh-cockpit" && node --test "test/*.mjs" ) > "$TMP_ROOT/new-cockpit.log" 2>&1
rc=$?; echo "    cockpit          exit=$rc : $(counts "$TMP_ROOT/new-cockpit.log")"
[ "$rc" -eq 0 ] || fail "cockpit new exit $rc"
( cd "$ROOT/packages/dsh-leftpanel" && node --test "test/*.mjs" ) > "$TMP_ROOT/new-leftpanel.log" 2>&1
rc=$?; echo "    leftpanel        exit=$rc : $(counts "$TMP_ROOT/new-leftpanel.log")"
[ "$rc" -eq 0 ] || fail "leftpanel new exit $rc"
( cd "$ROOT/packages/dsh-design-system" && node --test "test/*.mjs" ) > "$TMP_ROOT/new-design.log" 2>&1
rc=$?; echo "    design-system    exit=$rc : $(counts "$TMP_ROOT/new-design.log")"
[ "$rc" -eq 0 ] || fail "design-system new exit $rc"
echo

# ── B. 官方 verify（前置脚本 + nx run-many，跳过缓存） ─────────────────────
echo "[B] 官方 verify 入口（--skip-nx-cache）"
( cd "$ROOT/packages/dsh-cockpit" && node scripts/syntax-check.mjs ) > /dev/null 2>&1; rc=$?
echo "    cockpit syntax-check exit=$rc"; [ "$rc" -eq 0 ] || fail "cockpit syntax-check"
( cd "$ROOT/packages/dsh-leftpanel" && node scripts/syntax-check.mjs ) > /dev/null 2>&1; rc=$?
echo "    leftpanel syntax-check exit=$rc"; [ "$rc" -eq 0 ] || fail "leftpanel syntax-check"
( cd "$ROOT/packages/dsh-design-system" && node scripts/syntax-check.mjs > /dev/null 2>&1 && node scripts/build.mjs --check > /dev/null 2>&1 && node scripts/kit-types.mjs --check > /dev/null 2>&1 && node scripts/cli.mjs spec validate > /dev/null 2>&1 ); rc=$?
echo "    design-system syntax-check + build --check + kit-types --check + spec validate exit=$rc"; [ "$rc" -eq 0 ] || fail "design-system pre-steps"
( cd "$ROOT" && pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system --outputStyle=static --skip-nx-cache ) > "$TMP_ROOT/runmany.log" 2>&1
rc=$?
echo "    nx run-many exit=$rc"
sed -r 's/\x1B\[[0-9;]*[mK]//g' "$TMP_ROOT/runmany.log" | grep -E 'Successfully ran|Cache:' | sed 's/^/    /'
[ "$rc" -eq 0 ] || fail "nx run-many exit $rc"
echo

# ── C. 反向验证：在副本上改坏被测逻辑 → 对应测试必须红 → 还原 → 绿 ──────────
echo "[C] 反向验证（改坏副本，不动工作树）"
mkdir -p "$TMP_ROOT/rev"
cp -r "$ROOT/packages/dsh-cockpit" "$TMP_ROOT/rev/cockpit"
cp -r "$ROOT/packages/dsh-leftpanel" "$TMP_ROOT/rev/leftpanel"
cp -r "$ROOT/packages/dsh-design-system" "$TMP_ROOT/rev/design"

echo "  C1 cockpit: 去掉 readPages 的「key 必须非空」过滤"
node "$HERE/break-logic.mjs" cockpit "$TMP_ROOT/rev/cockpit/client.js" || fail "break cockpit"
( cd "$TMP_ROOT/rev/cockpit" && node --test test/pages.test.mjs ) > "$TMP_ROOT/red-cockpit.log" 2>&1
rc=$?; echo "    RED   exit=$rc : $(counts "$TMP_ROOT/red-cockpit.log")"
failed_names "$TMP_ROOT/red-cockpit.log" | sed 's/^/      /'
[ "$rc" -ne 0 ] || fail "cockpit red run exited 0"
cp "$ROOT/packages/dsh-cockpit/client.js" "$TMP_ROOT/rev/cockpit/client.js"
( cd "$TMP_ROOT/rev/cockpit" && node --test test/pages.test.mjs ) > "$TMP_ROOT/green-cockpit.log" 2>&1
rc=$?; echo "    GREEN exit=$rc : $(counts "$TMP_ROOT/green-cockpit.log")"
[ "$rc" -eq 0 ] || fail "cockpit green run failed"
diff -q "$ROOT/packages/dsh-cockpit/client.js" "$TMP_ROOT/rev/cockpit/client.js" > /dev/null || fail "cockpit copy not restored"
echo

echo "  C2 leftpanel: 去掉 projectPanels 的重复 id 跳过"
node "$HERE/break-logic.mjs" leftpanel "$TMP_ROOT/rev/leftpanel/client/client.js" || fail "break leftpanel"
( cd "$TMP_ROOT/rev/leftpanel" && node --test "test/*.mjs" ) > "$TMP_ROOT/red-leftpanel.log" 2>&1
rc=$?; echo "    RED   exit=$rc : $(counts "$TMP_ROOT/red-leftpanel.log")"
failed_names "$TMP_ROOT/red-leftpanel.log" | sed 's/^/      /'
[ "$rc" -ne 0 ] || fail "leftpanel red run exited 0"
cp "$ROOT/packages/dsh-leftpanel/client/client.js" "$TMP_ROOT/rev/leftpanel/client/client.js"
( cd "$TMP_ROOT/rev/leftpanel" && node --test "test/*.mjs" ) > "$TMP_ROOT/green-leftpanel.log" 2>&1
rc=$?; echo "    GREEN exit=$rc : $(counts "$TMP_ROOT/green-leftpanel.log")"
[ "$rc" -eq 0 ] || fail "leftpanel green run failed"
diff -q "$ROOT/packages/dsh-leftpanel/client/client.js" "$TMP_ROOT/rev/leftpanel/client/client.js" > /dev/null || fail "leftpanel copy not restored"
echo

echo "  C3 design-system: 去掉 readDesignId 的合法设计 id 白名单校验（改 src 后重建再跑）"
node "$HERE/break-logic.mjs" design "$TMP_ROOT/rev/design/src/client.js" || fail "break design"
( cd "$TMP_ROOT/rev/design" && node scripts/build.mjs > /dev/null && node --test test/design-switch.test.mjs ) > "$TMP_ROOT/red-design.log" 2>&1
rc=$?; echo "    RED   exit=$rc : $(counts "$TMP_ROOT/red-design.log")"
failed_names "$TMP_ROOT/red-design.log" | sed 's/^/      /'
[ "$rc" -ne 0 ] || fail "design red run exited 0"
cp "$ROOT/packages/dsh-design-system/src/client.js" "$TMP_ROOT/rev/design/src/client.js"
( cd "$TMP_ROOT/rev/design" && node scripts/build.mjs > /dev/null && node --test test/design-switch.test.mjs ) > "$TMP_ROOT/green-design.log" 2>&1
rc=$?; echo "    GREEN exit=$rc : $(counts "$TMP_ROOT/green-design.log")"
[ "$rc" -eq 0 ] || fail "design green run failed"
diff -q "$ROOT/packages/dsh-design-system/src/client.js" "$TMP_ROOT/rev/design/src/client.js" > /dev/null || fail "design src copy not restored"
diff -q "$ROOT/packages/dsh-design-system/client/client.js" "$TMP_ROOT/rev/design/client/client.js" > /dev/null || fail "design built client differs from worktree"
echo

# ── D. 桩依赖探测：cockpit 的「key 去重」测试到底钉的是谁 ────────────────────
echo "[D] keyed 去重测试对桩的依赖（把桩的 keyedProjection 关掉再跑同一条测试）"
cp -r "$ROOT/packages/dsh-cockpit" "$TMP_ROOT/keyed-probe"
node "$HERE/break-logic.mjs" keyed "$TMP_ROOT/keyed-probe/test/pages.test.mjs" || fail "break keyed"
( cd "$TMP_ROOT/keyed-probe" && node --test test/pages.test.mjs ) > "$TMP_ROOT/keyed-probe.log" 2>&1
rc=$?; echo "    exit=$rc : $(counts "$TMP_ROOT/keyed-probe.log")"
failed_names "$TMP_ROOT/keyed-probe.log" | sed 's/^/      /'
echo "    （该测试只依赖桩模拟 DSH SlotCore.entriesOfSlot 的 keyed 去重；DSH 0.3.0-rc.1 确实按 key 去重）"
echo

# ── E. BLOCKED.md 三条既有 bug ─────────────────────────────────────────────
echo "[E] BLOCKED.md 三条既有 bug 的独立复现"
node "$HERE/probe-leftpanel-collection-toggle.mjs"; rc=$?
echo "    bug1 (leftpanel runtime collection off) exit=$rc"; [ "$rc" -eq 0 ] || fail "bug1 not reproduced"
echo
node "$HERE/probe-leftpanel-concurrent-post.mjs"; rc=$?
echo "    bug2 (leftpanel concurrent POST) exit=$rc"; [ "$rc" -eq 0 ] || fail "bug2 not reproduced"
echo
node "$HERE/probe-cockpit-label-throw.mjs"; rc=$?
echo "    bug3 (cockpit pageLabel no try/catch) exit=$rc"; [ "$rc" -eq 0 ] || fail "bug3 not reproduced"
echo

# ── F. 提交范围核对 ─────────────────────────────────────────────────────────
echo "[F] 提交范围（a89c03e 相对它的父提交）"
git -C "$ROOT" diff --name-status aa56e3d a89c03e | sed 's/^/    /'
echo "    提交里 test/ 与三份 md 之外的文件："
git -C "$ROOT" diff --name-only aa56e3d a89c03e | grep -vE '^packages/dsh-(cockpit|leftpanel|design-system)/test/|^(PROGRESS|BLOCKED|RESULT)\.md$' | sed 's/^/      /' || echo "      (无)"
echo

# ── G. 用户目录没有被写 ─────────────────────────────────────────────────────
echo "[G] 用户目录（~/.dsh、~/.horon）在测试期间有没有新增/改动插件数据"
echo "    ~/.dsh/left-panel.json (mtime size) after      : $(stat -c '%Y %s' "$LEFT_STATE" 2>/dev/null || echo 'absent')"
NEW_FILES="$(find /home/xirizhi/.dsh /home/xirizhi/.horon -type f -newermt "@$HOME_TS" 2>/dev/null | grep -vE '/\.dsh/(sessions|storages)/|/\.dsh/file-activity\.json|/\.dsh/read-receipts\.json|/\.horon/docker/' || true)"
if [ -n "$NEW_FILES" ]; then
  echo "    新增/改动（排除 DSH 自身的会话存储与回执）："
  printf '%s\n' "$NEW_FILES" | sed 's/^/      /'
  fail "plugin data appeared under the user home"
else
  echo "    新增/改动（排除 DSH 自身的会话存储与回执）：(无)"
fi
echo "    测试临时目录残留（/tmp/left-panel-*、/tmp/chk-k12a-*）："
ls -d /tmp/left-panel-* /tmp/chk-k12a-* 2>/dev/null | sed 's/^/      /' || echo "      (无)"
echo
echo "    哨兵探测：给 leftpanel 全量测试一个空的 DSH_HOME，跑完它里面必须还是空的（证明测试不写继承来的 DSH_HOME）"
SENTINEL="$TMP_ROOT/sentinel-dsh-home"
rm -rf "$SENTINEL"
mkdir -p "$SENTINEL"
cp -r "$ROOT/packages/dsh-leftpanel" "$TMP_ROOT/sentinel-leftpanel"
( cd "$TMP_ROOT/sentinel-leftpanel" && DSH_HOME="$SENTINEL" node --test "test/*.mjs" ) > "$TMP_ROOT/sentinel.log" 2>&1
rc=$?
echo "      leftpanel tests with DSH_HOME=<sentinel> exit=$rc : $(counts "$TMP_ROOT/sentinel.log")"
SENTINEL_FILES="$(find "$SENTINEL" -type f 2>/dev/null || true)"
if [ -n "$SENTINEL_FILES" ]; then
  echo "      sentinel files:"
  printf '%s\n' "$SENTINEL_FILES" | sed 's/^/        /'
  fail "a test wrote to the inherited DSH_HOME"
else
  echo "      sentinel files: (none)"
fi
echo

# ── H. 清理 ────────────────────────────────────────────────────────────────
echo "[H] 清理与残留检查"
rm -rf "$TMP_ROOT"
echo "    removed $TMP_ROOT"
echo "    本脚本起的后台进程：$(pgrep -af 'probe-leftpanel|probe-cockpit|break-logic' 2>/dev/null | grep -v pgrep || echo '(无)')"
echo "    git status --porcelain | wc -l : $(git -C "$ROOT" status --porcelain | wc -l)"
echo "    git status --porcelain:"
git -C "$ROOT" status --porcelain | sed 's/^/      /' || true
echo

echo "== K12a check done: check_fail=$check_fail =="
exit "$check_fail"
