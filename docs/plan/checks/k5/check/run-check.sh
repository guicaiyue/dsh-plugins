#!/usr/bin/env bash
# K5 检查复跑脚本：从零重跑本检查的全部探测（先删掉临时目录也能跑）。
#
# 用法：
#   bash docs/plan/checks/k5/check/run-check.sh           # 跑完清掉临时目录
#   bash docs/plan/checks/k5/check/run-check.sh --keep    # 保留 /home/xirizhi/work/tmp/2026-12-23/chk-k5
#
# 地界：
#   - 只读工作树 /home/xirizhi/work/worktrees/dsh-plugins/k5；不修改开发的文件。
#   - 只写 /home/xirizhi/work/tmp/2026-12-23/chk-k5/ 与 os.tmpdir() 下的临时目录。
#   - DSH 用隔离 DSH_HOME（chk-k5/iso/home）与端口 13200；开头无条件 export 并拒绝非隔离目录。
set -u

K5=/home/xirizhi/work/worktrees/dsh-plugins/k5
CHECK_DIR="$(cd "$(dirname "$0")" && pwd)"
TMP=/home/xirizhi/work/tmp/2026-12-23/chk-k5
ISO_HOME="$TMP/iso/home"
KEEP=0
[ "${1:-}" = "--keep" ] && KEEP=1

# ── 隔离：无条件钉死 DSH_HOME，非隔离目录直接拒绝 ───────────────────────────
DSH_HOME="$ISO_HOME"
export DSH_HOME
case "$DSH_HOME" in
  "$TMP"/*) ;;
  *) echo "拒绝运行：DSH_HOME=[$DSH_HOME] 不在 $TMP 下"; exit 3 ;;
esac
[ "$DSH_HOME" = "$ISO_HOME" ] || { echo "拒绝运行：DSH_HOME=[$DSH_HOME] 不是隔离目录 $ISO_HOME"; exit 3; }

rm -rf "$TMP"
mkdir -p "$ISO_HOME" "$TMP/iso/home-user" "$TMP/out" "$TMP/e2e"
STAMP="$TMP/out/.dsh-stamp"
: > "$STAMP"
sleep 0.05

say() { printf '%s\n' "$*"; }
hr() { printf '\n========== %s ==========\n' "$*"; }
FAILED=0
note_fail() { FAILED=$((FAILED + 1)); say "!!! 检查项未达预期：$*"; }

say "K5 检查复跑 · $(date -Ins)"
say "worktree=$K5"
say "tmp=$TMP"
say "DSH_HOME=$DSH_HOME（已钉死）"

# ── 1. kernel:verify（验收 1）────────────────────────────────────────────────
hr '1. kernel:verify（nx，跳过缓存）'
( cd "$K5" && pnpm -s nx run kernel:verify --skip-nx-cache ) > "$TMP/out/verify.log" 2>&1
VRC=$?
say "exit=$VRC"
grep -E 'check-no-global-tracer|^ℹ (tests|pass|fail|skipped|todo)|Successfully ran' "$TMP/out/verify.log" | tail -12
[ "$VRC" -eq 0 ] || note_fail "kernel:verify 退出码 $VRC"

# ── 2. 测试数：94 = K4 的 51 + K5 新增 43 ───────────────────────────────────
hr '2. 测试数拆分（K4 51 + K5 43）'
TOTAL=0
for f in "$K5"/libs/kernel/test/*.test.ts; do
  n=$( ( cd "$K5" && node --test "$f" 2>&1 ) | grep -E '^ℹ tests' | awk '{print $3}')
  say "$(printf '%3s' "$n")  $(basename "$f")"
  TOTAL=$((TOTAL + ${n:-0}))
done
say "合计 $TOTAL（期望 94）"
[ "$TOTAL" -eq 94 ] || note_fail "测试数合计 $TOTAL ≠ 94"
K4=0
for f in atomic-json data-dir http-auth http-types locale package-files registry; do
  n=$( ( cd "$K5" && git show "43c4239:libs/kernel/test/$f.test.ts" ) | grep -cE '^void test\(|^test\(')
  K4=$((K4 + n))
done
say "K4 基线（43c4239）七个旧测试文件 test() 数 = $K4（期望 51）"
[ "$K4" -eq 51 ] || note_fail "K4 旧测试数 $K4 ≠ 51"
( cd "$K5" && git diff --name-status 43c4239 ae3d519 -- libs/kernel/test ) | grep -v '^A' > "$TMP/out/old-tests-changed.txt" || true
say "旧测试文件被改/删的行数：$(wc -l < "$TMP/out/old-tests-changed.txt")（应为 0，全部是新增 A）"

# ── 3. 探测脚本（不注册全局 / 队列 / 租约 / 诊断 / 写盘边界）──────────────────
hr '3. 探测：tracing（不注册全局、队列、租约、文件上限、时间戳）'
node "$CHECK_DIR/tracing-probe.mjs" > "$TMP/out/tracing-probe.log" 2>&1
say "exit=$?"; cat "$TMP/out/tracing-probe.log"

hr '4. 探测：diagnostics（selfCheck fail-soft、匿名路由内容、tool 差别）'
node "$CHECK_DIR/diagnostics-probe.mjs" > "$TMP/out/diagnostics-probe.log" 2>&1
say "exit=$?"; cat "$TMP/out/diagnostics-probe.log"

hr '5. 探测：edge（写盘失败是否静默、fileName 边界、注入导出器副作用）'
node "$CHECK_DIR/edge-probe.mjs" > "$TMP/out/edge-probe.log" 2>&1
say "exit=$?"; cat "$TMP/out/edge-probe.log"

hr '6. 探测：门禁 check-no-global-tracer 红/绿与漏检写法'
bash "$CHECK_DIR/guard-probe.sh" > "$TMP/out/guard-probe.log" 2>&1
say "exit=$?"; cat "$TMP/out/guard-probe.log"

# ── 4. 副本 verify：门禁注入红、两条反向验证（换断点）─────────────────────────
hr '7. 副本 verify：基线 94 → 注入禁词红 → 还原绿'
VC="$TMP/verify-copy"
mkdir -p "$VC/libs"
cp -a "$K5/libs/kernel" "$VC/libs/kernel"
cp "$K5/tsconfig.harness.json" "$K5/tsconfig.base.json" "$VC/"
ln -s "$K5/node_modules" "$VC/node_modules"
( cd "$VC" && node node_modules/typescript/bin/tsc -p libs/kernel/tsconfig.json && node libs/kernel/scripts/check-no-global-tracer.mjs && node --test libs/kernel/test/*.test.ts ) > "$TMP/out/copy-baseline.log" 2>&1
BRC=$?
say "副本基线 exit=$BRC（期望 0）"
grep -E 'check-no-global-tracer|^ℹ (tests|pass|fail)' "$TMP/out/copy-baseline.log" | tail -5
[ "$BRC" -eq 0 ] || note_fail "副本基线 verify 退出码 $BRC"

cat > "$VC/libs/kernel/src/bad-global.ts" <<'TS'
import { trace } from '@opentelemetry/api'
import type { TracerProvider } from '@opentelemetry/sdk-trace'

// 检查侧注入：副本里加一行注册全局的调用，verify 必须红
export function bad(provider: TracerProvider): void {
  trace.setGlobalTracerProvider(provider)
}
TS
( cd "$VC" && node node_modules/typescript/bin/tsc -p libs/kernel/tsconfig.json ); say "tsc exit=$?（期望 0，坏样例是合法 TS）"
( cd "$VC" && node libs/kernel/scripts/check-no-global-tracer.mjs ) > "$TMP/out/copy-guard-red.log" 2>&1; GRC=$?
say "注入后 guard exit=$GRC（期望 1）"; cat "$TMP/out/copy-guard-red.log"
[ "$GRC" -eq 1 ] || note_fail "注入 setGlobalTracerProvider 后门禁没红"
rm -f "$VC/libs/kernel/src/bad-global.ts"
( cd "$VC" && node libs/kernel/scripts/check-no-global-tracer.mjs ) > "$TMP/out/copy-guard-green.log" 2>&1; GGC=$?
say "删掉后 guard exit=$GGC（期望 0）"; cat "$TMP/out/copy-guard-green.log"
[ "$GGC" -eq 0 ] || note_fail "删掉注入后门禁没绿"

hr '8. 反向验证 A（换断点）：让 dropped 计数不增 → 测试必须红；还原绿'
python3 - "$VC" <<'PY'
import sys
p = sys.argv[1] + '/libs/kernel/src/tracing.ts'
s = open(p).read()
old = '      this.dropped += 1\n'
assert old in s
open(p, 'w').write(s.replace(old, '      this.dropped += 0 // 检查侧注入：丢包不计数\n', 1))
PY
( cd "$VC" && node --test libs/kernel/test/tracing.test.ts libs/kernel/test/diagnostics.test.ts ) > "$TMP/out/rev-a-red.log" 2>&1; RARC=$?
say "注入后 exit=$RARC（期望 1）"
grep -E '^(✖|ℹ (tests|pass|fail))' "$TMP/out/rev-a-red.log" | tail -12
[ "$RARC" -ne 0 ] || note_fail "反向验证 A 没有红"
cp "$K5/libs/kernel/src/tracing.ts" "$VC/libs/kernel/src/tracing.ts"
( cd "$VC" && node --test libs/kernel/test/tracing.test.ts libs/kernel/test/diagnostics.test.ts ) > "$TMP/out/rev-a-green.log" 2>&1; RAGC=$?
say "还原后 exit=$RAGC（期望 0）"; grep -E '^ℹ (tests|pass|fail)' "$TMP/out/rev-a-green.log"
[ "$RAGC" -eq 0 ] || note_fail "反向验证 A 还原后没绿"

hr '9. 反向验证 B（换断点）：让 RotatingFileWriter 永不轮转 → 测试必须红；还原绿'
python3 - "$VC" <<'PY'
import sys
p = sys.argv[1] + '/libs/kernel/src/span-file.ts'
s = open(p).read()
old = '    const rotated = this.maxFileBytes > 0 && this.bytes > 0 && this.bytes + size > this.maxFileBytes\n'
assert old in s
open(p, 'w').write(s.replace(old, '    const rotated = false // 检查侧注入：不轮转\n', 1))
PY
( cd "$VC" && node --test libs/kernel/test/span-file.test.ts libs/kernel/test/tracing.test.ts ) > "$TMP/out/rev-b-red.log" 2>&1; RBRC=$?
say "注入后 exit=$RBRC（期望 1）"
grep -E '^(✖|ℹ (tests|pass|fail))' "$TMP/out/rev-b-red.log" | tail -10
[ "$RBRC" -ne 0 ] || note_fail "反向验证 B 没有红"
cp "$K5/libs/kernel/src/span-file.ts" "$VC/libs/kernel/src/span-file.ts"
( cd "$VC" && node --test libs/kernel/test/span-file.test.ts libs/kernel/test/tracing.test.ts ) > "$TMP/out/rev-b-green.log" 2>&1; RBGC=$?
say "还原后 exit=$RBGC（期望 0）"; grep -E '^ℹ (tests|pass|fail)' "$TMP/out/rev-b-green.log"
[ "$RBGC" -eq 0 ] || note_fail "反向验证 B 还原后没绿"

# ── 5. e2e 重跑（端口 13200，隔离 DSH_HOME）──────────────────────────────────
hr '10. e2e 重跑（改端口 13200 / 隔离目录，用开发脚本的副本）'
sed -e "s#^const WORKTREE_ROOT = .*#const WORKTREE_ROOT = '$K5'#" \
    -e "s#^const PLUGIN_DIR = .*#const PLUGIN_DIR = path.join(WORKTREE_ROOT, 'libs/kernel/test/e2e/plugin')#" \
    -e "s#^const ISO_ROOT = .*#const ISO_ROOT = '$TMP/iso'#" \
    -e "s#^const PORT = 13188#const PORT = 13200#" \
    -e "s#端口 13188 已释放#端口 13200 已释放#" \
    "$K5/libs/kernel/test/e2e/run-dsh.mjs" > "$TMP/e2e/run-dsh.mjs"
for pat in "const WORKTREE_ROOT = '$K5'" "libs/kernel/test/e2e/plugin" "const ISO_ROOT = '$TMP/iso'" "const PORT = 13200"; do
  grep -qF "$pat" "$TMP/e2e/run-dsh.mjs" || note_fail "e2e 副本常量没替换成功：$pat"
done
node "$TMP/e2e/run-dsh.mjs" > "$TMP/out/e2e.log" 2>&1
ERC=$?
say "exit=$ERC"
grep -E '^(PASS|FAIL|FATAL|PASS=|ss -ltnp|结论)' "$TMP/out/e2e.log" | tail -30
[ "$ERC" -eq 0 ] || note_fail "e2e 退出码 $ERC"

# ── 6. 其它门禁与回归 ────────────────────────────────────────────────────────
hr '11. 其它门禁（eslint libs / dsh-api inventory / 八包 verify）'
( cd "$K5" && pnpm exec eslint libs ) > "$TMP/out/eslint.log" 2>&1; say "eslint libs exit=$?"
( cd "$K5" && pnpm -s nx run dsh-api:inventory:check --skip-nx-cache ) > "$TMP/out/inventory.log" 2>&1; say "dsh-api:inventory:check exit=$?"; grep -E 'inventory:check ok|dsh-api inventory:' "$TMP/out/inventory.log" | tail -2
( cd "$K5" && pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static --skip-nx-cache ) > "$TMP/out/eight-verify.log" 2>&1; say "八包 verify exit=$?"

hr '12. 假检查扫描（skip/todo/|| true/宽松断言）与网络模块引用'
( cd "$K5" && grep -rn "test.skip\|test.todo\|test.only\|\.skip(\|assert.ok(true\|assert.ok(1\|assert.pass" libs/kernel/test/*.test.ts libs/kernel/test/e2e/*.mjs ) > "$TMP/out/weak.txt" 2>&1 || true
say "skip/todo/宽松断言命中行数：$(grep -c . "$TMP/out/weak.txt" || true)（期望 0）"
( cd "$K5" && grep -rn "|| true\|set +e" libs/kernel/scripts libs/kernel/test/e2e/run-dsh.mjs ) > "$TMP/out/swallow.txt" 2>&1 || true
say "脚本里 || true / set +e 命中行数：$(grep -c . "$TMP/out/swallow.txt" || true)（期望 0）"
say 'kernel src 里的 node: 内置模块引用：'
( cd "$K5" && grep -rhn "from 'node:" libs/kernel/src/ | sed "s/.*from '\(node:[^']*\)'.*/\1/" | sort -u | tr '\n' ' ' ); say ''

# ── 7. 收尾核对 ──────────────────────────────────────────────────────────────
hr '13. 收尾：端口 / 残留进程 / ~/.dsh / 工作树状态'
say "ss -ltnp | grep 13200：$(ss -ltnp 2>/dev/null | grep ':13200' || echo '(空)')"
say "残留的 e2e/DSH 进程（bin.js web --port 13200 或 run-dsh.mjs）：$(pgrep -af 'bin\.js web .*--port 13200|run-dsh\.mjs' | grep -v pgrep || echo '(无)')"
NEW=$(find /home/xirizhi/.dsh -newer "$STAMP" -type f 2>/dev/null)
say "~/.dsh 在本次运行期间新增/修改的文件数：$(printf '%s\n' "$NEW" | grep -c . || true)"
say '其中排除本会话自己的 session 存储后：'
printf '%s\n' "$NEW" | grep -Ev '/(sessions|storages/session_projcache)/|/file-activity\.json$' | sed 's/^/  /' || true
say "~/.dsh 下 dsh-harness / spans.jsonl：$(find /home/xirizhi/.dsh \( -name 'spans.jsonl' -o -name 'dsh-harness' \) 2>/dev/null | head -3 || true)"
say "工作树 git status --porcelain 行数：$(cd "$K5" && git status --porcelain | wc -l)"

hr '汇总'
say "未达预期的检查项：$FAILED"
if [ "$KEEP" -eq 1 ]; then
  say "保留临时目录：$TMP（日志在 $TMP/out）"
else
  say "清掉临时目录：$TMP"
  rm -rf "$TMP"
fi
say 'done'
