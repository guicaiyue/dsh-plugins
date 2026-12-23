#!/usr/bin/env bash
# K1（工具链与根配置）检查脚本 —— 可从零重跑 CHECK.md 里的全部探测。
#
# 设计：
#   - 只读工作树；所有会改动文件的探测都在临时副本里做：
#       /home/xirizhi/work/tmp/2026-12-23/chk-k1/run-check/{copy,install-probe}
#   - 不启动 DSH，不碰 ~/.dsh，不访问本地端口，不 git push。
#   - 每次运行先删自己的 run-check 子目录；默认结束时删掉它。
#     KEEP_TMP=1 可保留临时副本与日志。
#   - 结果分 OK / FAIL / GAP / NOTE：
#       GAP = 观察到的覆盖缺口或接线缺口（如实记录，不判脚本失败）
#       NOTE = 环境事实/观察项
#     FAIL>0 时脚本退出 1。
set -u

WORKTREE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_ROOT="${CHK_TMP_ROOT:-/home/xirizhi/work/tmp/2026-12-23/chk-k1}"
RUN_DIR="$TMP_ROOT/run-check"
COPY="$RUN_DIR/copy"
INSTALL="$RUN_DIR/install-probe"
FAKEBIN="$RUN_DIR/fakebin"
LOGS="$RUN_DIR/logs"
K1_COMMIT="${K1_COMMIT:-c787aa1}"
KEEP_TMP="${KEEP_TMP:-0}"
REAL_PNPM="$(command -v pnpm || true)"

# 避免 Nx 起后台 daemon（此前的探测发现 Nx daemon 会留在后台）。
export NX_DAEMON=false

PASS=0
FAIL=0
GAPS=0
NOTES=0

ok()   { PASS=$((PASS + 1)); printf '  [OK]   %s\n' "$*"; }
bad()  { FAIL=$((FAIL + 1)); printf '  [FAIL] %s\n' "$*"; }
gap()  { GAPS=$((GAPS + 1)); printf '  [GAP]  %s\n' "$*"; }
note() { NOTES=$((NOTES + 1)); printf '  [NOTE] %s\n' "$*"; }
section() { printf '\n=== %s ===\n' "$*"; }

clean_ansi() { sed -E $'s/\x1b\\[[0-9;]*[A-Za-z]//g' "$1" 2>/dev/null; }
contains() { clean_ansi "$1" | grep -qF -- "$2"; }
contains_re() { clean_ansi "$1" | grep -qE -- "$2"; }
show() {
  local file="$1" regex="${2:-.}" n="${3:-12}"
  clean_ansi "$file" | grep -E -- "$regex" | head -n "$n" || true
}
expect_exit() {
  local desc="$1" expected="$2" actual="$3"
  if [ "$actual" -eq "$expected" ]; then ok "$desc（exit=$actual）"; else bad "$desc（期望 exit=$expected，实际 $actual）"; fi
}
restore() { cp -a "$WORKTREE/$1" "$COPY/$1"; }

if [ ! -d "$WORKTREE" ]; then
  echo "工作树不存在：$WORKTREE" >&2
  exit 1
fi
if [ -z "$REAL_PNPM" ]; then
  echo "找不到 pnpm" >&2
  exit 1
fi

rm -rf "$RUN_DIR"
mkdir -p "$LOGS" "$FAKEBIN"

section "0. 准备工作（复制工作树；只读工作树）"
echo "worktree = $WORKTREE"
echo "run dir  = $RUN_DIR"
echo "K1 commit = $K1_COMMIT"
# 复制完整工作树（含 node_modules，供副本内直接跑工具）；.git/.gitnexus/.nx 不需要。
rsync -a --exclude='.git' --exclude='.gitnexus' --exclude='.nx' "$WORKTREE/" "$COPY/"
# 安装探测用一份不含 node_modules 的副本，避免破坏上面带 node_modules 的副本。
rsync -a --exclude='.git' --exclude='.gitnexus' --exclude='.nx' --exclude='node_modules' "$WORKTREE/" "$INSTALL/"
if [ -d "$COPY/node_modules" ] && [ -d "$INSTALL/packages" ]; then
  ok "临时副本已建立（copy 含 node_modules，install-probe 不含）"
else
  bad "临时副本建立不完整"
fi

# ---------------------------------------------------------------------------
section "1. K1 提交事实（不改工作树）"
if git -C "$WORKTREE" rev-parse --verify "${K1_COMMIT}^{commit}" >/dev/null 2>&1; then
  ok "K1 提交 ${K1_COMMIT} 存在（HEAD=$(git -C "$WORKTREE" rev-parse --short HEAD)）"
else
  bad "找不到 K1 提交 ${K1_COMMIT}"
fi

lockstat="$(git -C "$WORKTREE" diff --stat "${K1_COMMIT}^" "$K1_COMMIT" -- pnpm-lock.yaml | tail -n 1)"
if [ -n "$lockstat" ]; then
  ok "pnpm-lock.yaml 在 K1 里有变动：$lockstat"
else
  bad "pnpm-lock.yaml 在 K1 里没有变动"
fi

if git -C "$WORKTREE" diff --quiet "${K1_COMMIT}^" "$K1_COMMIT" -- tsconfig.base.json \
    packages/dsh-archify-projects/tsconfig.json packages/dsh-archify-projects/tsconfig.host.json \
    packages/dsh-archify-projects/vitest.config.ts; then
  ok "tsconfig.base.json 与 archify 的 tsconfig/vitest 配置未被 K1 修改"
else
  bad "K1 修改了 tsconfig.base.json 或 archify 的配置"
fi
if git -C "$WORKTREE" diff --quiet "${K1_COMMIT}^" "$K1_COMMIT" -- packages/dsh-archify-projects; then
  ok "K1 未改 archify 的任何文件（测试/源码/配置）"
else
  bad "K1 改了 archify 的文件"
fi

# 提交里的文件是否都在 K1 白名单（pnpm-workspace.yaml 是已知的白名单外例外）。
changed_files="$(git -C "$WORKTREE" diff --name-only "${K1_COMMIT}^" "$K1_COMMIT")"
outside=""
while IFS= read -r f; do
  [ -z "$f" ] && continue
  case "$f" in
    package.json|pnpm-lock.yaml|pnpm-workspace.yaml|tsconfig.harness.json|vitest.config.ts|\
    eslint.config.mjs|tools/eslint.types.config.mjs|tools/project.json|nx.json|.gitignore|\
    PROGRESS.md|BLOCKED.md|tools/selftest/*|tools/baseline/*) ;;
    *) outside="$outside $f" ;;
  esac
done <<EOF
$changed_files
EOF
if [ -z "$outside" ]; then
  ok "K1 提交文件都在白名单内（含 pnpm-workspace.yaml 这一已知例外）"
else
  bad "K1 提交有白名单外文件：$outside"
fi
if echo "$changed_files" | grep -qx 'pnpm-workspace.yaml'; then
  note "pnpm-workspace.yaml 在白名单外，但为 @ast-grep/cli 的 allowBuilds 所必需（见第 8 节与 BLOCKED.md）"
fi

base_json="$WORKTREE/tools/baseline/verify-baseline.json"
if node -e '
const fs=require("fs");
const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
const sum=j.packages.reduce((a,p)=>a+p.tests,0);
const ok=j.totals.tests===438&&j.totals.passed===438&&j.totals.failed===0&&j.totals.skipped===0
  &&sum===438&&j.matchesBaseline===true&&j.mismatches.length===0;
console.log(JSON.stringify({totals:j.totals,sum,matchesBaseline:j.matchesBaseline,mismatches:j.mismatches.length}));
process.exit(ok?0:1);
' "$base_json" >"$LOGS/baseline-json-check.log" 2>&1; then
  ok "verify-baseline.json 记录为 438/0/0、matchesBaseline=true、无 mismatches"
  cat "$LOGS/baseline-json-check.log"
else
  bad "verify-baseline.json 与 438/0/0 不一致"
  cat "$LOGS/baseline-json-check.log"
fi

if [ -f "$WORKTREE/tools/baseline/verify-run.log" ]; then
  if grep -qE 'Cache: +0/19 hit' "$WORKTREE/tools/baseline/verify-run.log"; then
    ok "工作树 verify-run.log 显示 Cache 0/19（dev 那次录制没有读缓存）"
  else
    note "工作树 verify-run.log 未见 Cache 0/19 行（可能是旧日志或被重写）"
  fi
else
  note "工作树没有 tools/baseline/verify-run.log（按 .gitignore 不入库；副本会重新生成）"
fi

# ---------------------------------------------------------------------------
section "2. 基线录制（副本：nx reset → 八包 verify）"
( cd "$COPY" && node tools/baseline/record.mjs ) >"$LOGS/record-unmodified.log" 2>&1
code=$?
expect_exit "副本里未修改时 record.mjs 退出码" 0 "$code"
if contains "$LOGS/record-unmodified.log" "总计: tests=438 passed=438 failed=0 skipped=0" \
   && contains "$LOGS/record-unmodified.log" "基线一致。"; then
  ok "副本真跑得到 438/0/0，与基线一致"
else
  bad "副本真跑没有得到 438/0/0"
fi
show "$LOGS/record-unmodified.log" '^  dsh-|^  总计|^  期望|^基线一致|^与基线不一致|测试数' 20

if grep -qE 'Cache: +0/19 hit' "$COPY/tools/baseline/verify-run.log" \
   && ! grep -qF 'existing outputs match the cache' "$COPY/tools/baseline/verify-run.log"; then
  ok "副本 record 的 verify-run.log 显示 Cache 0/19，且无缓存回放行"
else
  bad "副本 record 的 verify-run.log 不是清缓存后的真跑（Cache/缓存回放行异常）"
  grep -E 'Cache:|existing outputs match' "$COPY/tools/baseline/verify-run.log" | head -n 8 || true
fi
show "$COPY/tools/baseline/verify-run.log" 'Cache:|Successfully ran target verify|Tests  +[0-9]+ passed|ℹ (tests|pass|fail|skipped)' 16

# 2a. 单包 verify 与 selftest 的接线：archify 显式 dependsOn 覆盖 targetDefaults。
( cd "$COPY" && pnpm exec nx run-many -t verify -p dsh-archify-projects --outputStyle=static ) \
  >"$LOGS/nx-verify-archify-only.log" 2>&1
code=$?
if [ "$code" -eq 0 ] && ! contains "$LOGS/nx-verify-archify-only.log" "workspace-tools:selftest"; then
  gap "单跑 dsh-archify-projects:verify（缓存热）只跑 9 个依赖，未包含 workspace-tools:selftest"
  show "$LOGS/nx-verify-archify-only.log" 'Running target verify|^> nx run|Successfully ran|Cache:' 14
elif [ "$code" -ne 0 ]; then
  bad "dsh-archify-projects:verify 单跑失败（exit=$code）"
else
  note "dsh-archify-projects:verify 单跑包含了 workspace-tools:selftest（与 nx show 解析不一致，请复查）"
fi

( cd "$COPY" && pnpm exec nx run-many -t verify -p dsh-cockpit --outputStyle=static ) \
  >"$LOGS/nx-verify-cockpit-only.log" 2>&1
code=$?
if [ "$code" -eq 0 ] && contains "$LOGS/nx-verify-cockpit-only.log" "workspace-tools:selftest"; then
  ok "对照：单跑 dsh-cockpit:verify 包含 workspace-tools:selftest"
  show "$LOGS/nx-verify-cockpit-only.log" 'Running target verify|^> nx run|Successfully ran|Cache:' 10
else
  bad "对照：单跑 dsh-cockpit:verify 没有 workspace-tools:selftest（exit=$code）"
fi

( cd "$COPY" && pnpm exec nx show project dsh-archify-projects --json ) >"$LOGS/nx-show-archify.json" 2>"$LOGS/nx-show-archify.err"
node -e '
const fs=require("fs");
const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
const d=j.targets.verify.dependsOn;
console.log("archify verify dependsOn =",JSON.stringify(d));
process.exit(d.includes("workspace-tools:selftest")?0:1);
' "$LOGS/nx-show-archify.json" >"$LOGS/nx-show-archify.out" 2>&1
code=$?
cat "$LOGS/nx-show-archify.out"
if [ "$code" -ne 0 ]; then
  gap "nx 解析后的 dsh-archify-projects:verify.dependsOn 不含 workspace-tools:selftest（targetDefaults 被项目级 dependsOn 覆盖）"
else
  note "nx 解析后的 dsh-archify-projects:verify.dependsOn 含 selftest"
fi
for d in build artifact:check typecheck lint format:check deps:check test workspace-tools:boundaries workspace-tools:dsh-compat; do
  if node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(j.targets.verify.dependsOn.includes(process.argv[2])?0:1)' "$LOGS/nx-show-archify.json" "$d"; then
    :
  else
    bad "archify verify.dependsOn 缺少原有依赖 $d"
  fi
done
if node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(j.targets.verify.dependsOn.includes("workspace-tools:mobile-runtime")?0:1)' "$LOGS/nx-show-archify.json"; then
  ok "archify verify.dependsOn 含 mobile-runtime"
else
  note "archify verify.dependsOn 也不含 workspace-tools:mobile-runtime（K1 之前就有的覆盖问题，同由显式 dependsOn 造成）"
fi

# 2b. record 不检查 nx reset 退出码：模拟 reset 失败 + 缓存热。
cat >"$FAKEBIN/pnpm" <<EOF
#!/usr/bin/env bash
if [ "\$1" = "-s" ] && [ "\$2" = "nx" ] && [ "\$3" = "reset" ]; then
  echo "FAKE pnpm: simulated 'nx reset' failure" >&2
  exit 1
fi
exec "$REAL_PNPM" "\$@"
EOF
chmod +x "$FAKEBIN/pnpm"
( cd "$COPY" && PATH="$FAKEBIN:$PATH" node tools/baseline/record.mjs ) >"$LOGS/record-fake-reset-fail.log" 2>&1
code=$?
if [ "$code" -eq 1 ] && contains "$LOGS/record-fake-reset-fail.log" "FAKE pnpm: simulated 'nx reset' failure" \
   && contains "$LOGS/record-fake-reset-fail.log" "与基线不一致"; then
  ok "模拟 nx reset 失败 + 缓存热：record 以 exit 1 失败（没有把缓存输出当新跑通过）"
  show "$LOGS/record-fake-reset-fail.log" 'FAKE|tests=|总计|与基线不一致|dsh-cockpit: 测试数' 12
  if grep -qF 'existing outputs match the cache' "$COPY/tools/baseline/verify-run.log"; then
    note "此时 verify 输出确实来自 Nx 缓存（含 'existing outputs match the cache' 行）；解析器因此得到 0，反而避免了假过"
  fi
else
  bad "模拟 nx reset 失败时 record 的行为不符合预期（exit=$code）"
  show "$LOGS/record-fake-reset-fail.log" 'FAKE|tests=|总计|与基线不一致' 12
fi
if grep -n "const reset = run('pnpm'" "$WORKTREE/tools/baseline/record.mjs" >/dev/null; then
  if ! grep -n 'reset\.status' "$WORKTREE/tools/baseline/record.mjs" >/dev/null; then
    gap "record.mjs 不检查 nx reset 的退出码（record.mjs:132 只调用不判 status）；当前靠缓存回放头解析为 0 才没有假过"
  fi
fi

# 2c. 故意少跑一个包的测试：record 必须报与基线不一致。
cp -a "$COPY/packages/dsh-cockpit/package.json" "$RUN_DIR/cockpit-package.json.bak"
node -e '
const fs=require("fs");
const p=process.argv[1];
const j=JSON.parse(fs.readFileSync(p,"utf8"));
j.scripts.test="node --test --test-name-pattern \"registers the sidebar entry\" \"test/*.mjs\"";
fs.writeFileSync(p,JSON.stringify(j,null,2)+"\n");
' "$COPY/packages/dsh-cockpit/package.json"
( cd "$COPY" && node tools/baseline/record.mjs ) >"$LOGS/record-reduced-cockpit.log" 2>&1
code=$?
if [ "$code" -eq 1 ] \
   && contains "$LOGS/record-reduced-cockpit.log" "dsh-cockpit: 测试数 1 ≠ 期望 4" \
   && contains "$LOGS/record-reduced-cockpit.log" "总计 tests: 435 ≠ 期望 438"; then
  ok "把 dsh-cockpit 测试从 4 减到 1：record 报 dsh-cockpit 1≠4、总计 435≠438，exit 1"
else
  bad "故意少跑 dsh-cockpit 测试时 record 没有报告不一致（exit=$code）"
fi
show "$LOGS/record-reduced-cockpit.log" '^  dsh-|^  总计|^  期望|^与基线不一致|测试数' 20
cp -a "$RUN_DIR/cockpit-package.json.bak" "$COPY/packages/dsh-cockpit/package.json"
rm -f "$RUN_DIR/cockpit-package.json.bak"

# ---------------------------------------------------------------------------
section "3. selftest 每条都能失败（副本里改坏样例/改好样例）"
run_selftest() {
  local name="$1"
  ( cd "$COPY" && node tools/selftest/run.mjs ) >"$LOGS/selftest-$name.log" 2>&1
  echo $?
}
code="$(run_selftest baseline)"
if [ "$code" -eq 0 ] && contains "$LOGS/selftest-baseline.log" "selftest 全部通过：5/5 组"; then
  ok "selftest 基线：5/5 通过，exit 0"
else
  bad "selftest 基线不是 5/5 通过（exit=$code）"
fi
show "$LOGS/selftest-baseline.log" '^\[(PASS|FAIL)\]|^selftest ' 10

# 3.1 tsconfig 坏样例改成好样例
cp "$COPY/tools/selftest/fixtures/tsconfig-good/good.ts" "$COPY/tools/selftest/fixtures/tsconfig-bad/bad.ts"
code="$(run_selftest s1)"
if [ "$code" -eq 1 ] && contains "$LOGS/selftest-s1.log" "[FAIL] 1."; then
  ok "s1：tsconfig 坏样例改好 → selftest 红（exit 1，第 1 组 FAIL）"
else
  bad "s1：tsconfig 坏样例改好却没有让 selftest 红（exit=$code）"
fi
show "$LOGS/selftest-s1.log" '^\[(PASS|FAIL)\] 1|坏样例应当报错' 4
restore tools/selftest/fixtures/tsconfig-bad/bad.ts

# 3.2 eslint 坏样例改成干净样例
cp "$COPY/tools/selftest/fixtures/eslint/clean.ts" "$COPY/tools/selftest/fixtures/eslint/floating.ts"
code="$(run_selftest s2a)"
if [ "$code" -eq 1 ] && contains "$LOGS/selftest-s2a.log" "[FAIL] 2."; then
  ok "s2a：eslint 坏样例改干净 → selftest 红（exit 1，第 2 组 FAIL）"
else
  bad "s2a：eslint 坏样例改干净却没有让 selftest 红（exit=$code）"
fi
show "$LOGS/selftest-s2a.log" '^\[(PASS|FAIL)\] 2|坏样例应当报错' 4
restore tools/selftest/fixtures/eslint/floating.ts

# 3.3 把 tools/eslint.types.config.mjs 的规则删掉
node -e '
const fs=require("fs");
const p=process.argv[1];
let s=fs.readFileSync(p,"utf8");
s=s.replace(/rules:\s*\{[^}]*\}/,"rules: {}");
fs.writeFileSync(p,s);
' "$COPY/tools/eslint.types.config.mjs"
code="$(run_selftest s2b)"
if [ "$code" -eq 1 ] && contains "$LOGS/selftest-s2b.log" "[FAIL] 2."; then
  ok "s2b：删掉 eslint.types 的 rules → selftest 红（exit 1，第 2 组 FAIL）"
else
  bad "s2b：删掉 eslint.types 的 rules 却没有让 selftest 红（exit=$code）"
fi
show "$LOGS/selftest-s2b.log" '^\[(PASS|FAIL)\] 2|坏样例应当报错' 4
restore tools/eslint.types.config.mjs

# 3.4 ast-grep 坏样例改成好样例
cp "$COPY/tools/selftest/fixtures/ast-grep/good.ts" "$COPY/tools/selftest/fixtures/ast-grep/bad.ts"
code="$(run_selftest s3a)"
if [ "$code" -eq 1 ] && contains "$LOGS/selftest-s3a.log" "[FAIL] 3."; then
  ok "s3a：ast-grep 坏样例改好 → selftest 红（exit 1，第 3 组 FAIL）"
else
  bad "s3a：ast-grep 坏样例改好却没有让 selftest 红（exit=$code）"
fi
show "$LOGS/selftest-s3a.log" '^\[(PASS|FAIL)\] 3|坏样例应命中' 4
restore tools/selftest/fixtures/ast-grep/bad.ts

# 3.5 ast-grep 规则文件清空
: >"$COPY/tools/selftest/fixtures/ast-grep/rule.yml"
code="$(run_selftest s3b)"
if [ "$code" -eq 1 ] && contains "$LOGS/selftest-s3b.log" "[FAIL] 3."; then
  ok "s3b：清空 ast-grep 规则 → selftest 红（exit 1，第 3 组 FAIL；命不中坏样例）"
else
  bad "s3b：清空 ast-grep 规则却没有让 selftest 红（exit=$code）"
fi
show "$LOGS/selftest-s3b.log" '^\[(PASS|FAIL)\] 3|坏样例应命中' 4
restore tools/selftest/fixtures/ast-grep/rule.yml

# 3.6 Playwright 页面标题改坏
sed -i 's/selftest-ok/selftest-bad/' "$COPY/tools/selftest/fixtures/playwright/page.html"
code="$(run_selftest s4)"
if [ "$code" -eq 1 ] && contains "$LOGS/selftest-s4.log" "[FAIL] 4."; then
  ok "s4：Playwright 页面标题改坏 → selftest 红（exit 1，第 4 组 FAIL）"
else
  bad "s4：Playwright 页面标题改坏却没有让 selftest 红（exit=$code）"
fi
show "$LOGS/selftest-s4.log" '^\[(PASS|FAIL)\] 4|页面标题应为' 4
restore tools/selftest/fixtures/playwright/page.html

# 3.7 ts-morph 读取的真实文件里函数改名
sed -i 's/export function modelKey(/export function modelKeyRenamed(/' \
  "$COPY/packages/dsh-archify-projects/src/shared/model-key.ts"
code="$(run_selftest s5)"
if [ "$code" -eq 1 ] && contains "$LOGS/selftest-s5.log" "[FAIL] 5."; then
  ok "s5：真实源文件函数 modelKey 改名 → selftest 红（exit 1，第 5 组 FAIL）"
else
  bad "s5：真实源文件函数改名却没有让 selftest 红（exit=$code）"
fi
show "$LOGS/selftest-s5.log" '^\[(PASS|FAIL)\] 5|应读出 modelKey' 4
restore packages/dsh-archify-projects/src/shared/model-key.ts

# ---------------------------------------------------------------------------
section "4. 类型感知 ESLint 的作用范围（副本里造文件）"
mkdir -p "$COPY/libs/probe"
cat >"$COPY/libs/probe/bad.ts" <<'EOF'
async function load(): Promise<number> {
  return 1
}

load()
EOF
( cd "$COPY" && pnpm exec eslint libs ) >"$LOGS/eslint-libs-no-tsconfig.log" 2>&1
code=$?
if [ "$code" -ne 0 ] && contains "$LOGS/eslint-libs-no-tsconfig.log" "was not found by the project service"; then
  gap "libs/probe/bad.ts 没有 tsconfig 时，根 eslint libs 报的是 projectService 解析错误（exit=$code），不是 no-floating-promises"
  show "$LOGS/eslint-libs-no-tsconfig.log" 'error|problem' 6
else
  note "libs 无 tsconfig 的 eslint 结果与预期不同（exit=$code）"
  show "$LOGS/eslint-libs-no-tsconfig.log" 'error|problem' 6
fi
cat >"$COPY/libs/probe/tsconfig.json" <<'EOF'
{
  "extends": "../../tsconfig.harness.json",
  "include": ["bad.ts"]
}
EOF
( cd "$COPY" && pnpm exec eslint libs ) >"$LOGS/eslint-libs-with-tsconfig.log" 2>&1
code=$?
if [ "$code" -ne 0 ] && contains "$LOGS/eslint-libs-with-tsconfig.log" "@typescript-eslint/no-floating-promises"; then
  ok "libs 有 tsconfig 时，根 pnpm exec eslint libs 报 no-floating-promises（exit=$code）"
else
  bad "libs 有 tsconfig 时，根 eslint libs 没有报 no-floating-promises（exit=$code）"
fi
show "$LOGS/eslint-libs-with-tsconfig.log" 'no-floating-promises|problem' 6

# 旧包负例：packages/dsh-cockpit 不应被类型规则影响。
cat >"$COPY/packages/dsh-cockpit/probe-floating.ts" <<'EOF'
async function load(): Promise<number> {
  return 1
}

load()
EOF
( cd "$COPY" && pnpm exec eslint packages/dsh-cockpit/probe-floating.ts ) \
  >"$LOGS/eslint-cockpit-probe.log" 2>&1
code=$?
if [ "$code" -eq 0 ] && ! contains "$LOGS/eslint-cockpit-probe.log" "no-floating-promises"; then
  ok "旧包负例：dsh-cockpit 下的浮动 Promise 文件不被类型规则报错（exit 0）"
else
  bad "旧包负例失败：dsh-cockpit 下的浮动 Promise 被类型规则报错或退出码异常（exit=$code）"
fi
show "$LOGS/eslint-cockpit-probe.log" 'no-floating-promises|enforce-module-boundaries|problem|error' 8

# 其余覆盖范围：modules 和 packages/dsh-harness。
mkdir -p "$COPY/modules/probe" "$COPY/packages/dsh-harness/probe"
for d in modules/probe packages/dsh-harness/probe; do
  cat >"$COPY/$d/bad.ts" <<'EOF'
async function load(): Promise<number> {
  return 1
}

load()
EOF
done
cat >"$COPY/modules/probe/tsconfig.json" <<'EOF'
{ "extends": "../../tsconfig.harness.json", "include": ["bad.ts"] }
EOF
cat >"$COPY/packages/dsh-harness/probe/tsconfig.json" <<'EOF'
{ "extends": "../../../tsconfig.harness.json", "include": ["bad.ts"] }
EOF
( cd "$COPY" && pnpm exec eslint modules ) >"$LOGS/eslint-modules.log" 2>&1
code=$?
if [ "$code" -ne 0 ] && contains "$LOGS/eslint-modules.log" "@typescript-eslint/no-floating-promises"; then
  ok "modules/** 有 tsconfig 时命中 no-floating-promises（exit=$code）"
else
  bad "modules/** 没有命中 no-floating-promises（exit=$code）"
fi
( cd "$COPY" && pnpm exec eslint packages/dsh-harness ) >"$LOGS/eslint-harness.log" 2>&1
code=$?
if [ "$code" -ne 0 ] && contains "$LOGS/eslint-harness.log" "@typescript-eslint/no-floating-promises"; then
  ok "packages/dsh-harness/** 有 tsconfig 时命中 no-floating-promises（exit=$code）"
else
  bad "packages/dsh-harness/** 没有命中 no-floating-promises（exit=$code）"
fi

# 根 eslint.config.mjs 接线：把 types 组合删掉，selftest 会不会红？
section "5. 根 eslint.config.mjs 接线是否被 selftest 守住"
cp -a "$COPY/eslint.config.mjs" "$RUN_DIR/eslint.config.mjs.bak"
cat >"$COPY/eslint.config.mjs" <<'EOF'
// 检查用：故意只保留 boundaries，删掉 types 组合
import boundaries from './tools/eslint.boundaries.config.mjs'

export default [...boundaries]
EOF
code="$(run_selftest root-wiring-removed)"
if [ "$code" -eq 0 ] && contains "$LOGS/selftest-root-wiring-removed.log" "selftest 全部通过：5/5 组"; then
  gap "根 eslint.config.mjs 删掉 types 组合后 selftest 仍然 5/5 绿（第 2 组用 --config 直接测 tools/eslint.types.config.mjs，不经过根配置）"
else
  note "根 eslint.config.mjs 删掉 types 组合后 selftest 变红（exit=$code），说明第 2 组覆盖到了根配置"
fi
show "$LOGS/selftest-root-wiring-removed.log" '^\[(PASS|FAIL)\]|^selftest ' 8
( cd "$COPY" && pnpm exec eslint libs ) >"$LOGS/eslint-libs-root-wiring-removed.log" 2>&1
code=$?
if [ "$code" -ne 0 ] && contains "$LOGS/eslint-libs-root-wiring-removed.log" "all of the files matching the glob pattern"; then
  note "根配置去掉 types 后，pnpm exec eslint libs 以 exit=$code 报“所有匹配文件被忽略”（没有静默通过）"
elif [ "$code" -eq 0 ]; then
  bad "根配置去掉 types 后 eslint libs 竟然 exit 0"
else
  note "根配置去掉 types 后 eslint libs exit=$code（输出见日志）"
  show "$LOGS/eslint-libs-root-wiring-removed.log" 'error|ignored|problem' 8
fi
cp -a "$RUN_DIR/eslint.config.mjs.bak" "$COPY/eslint.config.mjs"
rm -f "$RUN_DIR/eslint.config.mjs.bak"
( cd "$COPY" && pnpm exec eslint libs ) >"$LOGS/eslint-libs-restored.log" 2>&1
code=$?
if [ "$code" -ne 0 ] && contains "$LOGS/eslint-libs-restored.log" "@typescript-eslint/no-floating-promises"; then
  ok "恢复根配置后，eslint libs 重新报 no-floating-promises（exit=$code）"
else
  bad "恢复根配置后 eslint libs 未恢复报错（exit=$code）"
fi
# 清理 ESLint 探针文件（不要影响后续 vitest / 其它探测）。
rm -rf "$COPY/libs" "$COPY/modules" "$COPY/packages/dsh-harness" "$COPY/packages/dsh-cockpit/probe-floating.ts"

# 最终再确认 selftest 恢复 5/5。
code="$(run_selftest restored-green)"
if [ "$code" -eq 0 ] && contains "$LOGS/selftest-restored-green.log" "selftest 全部通过：5/5 组"; then
  ok "所有 selftest 探针改回后，selftest 恢复 5/5 绿"
else
  bad "所有 selftest 探针改回后，selftest 没有恢复 5/5（exit=$code）"
fi

# ---------------------------------------------------------------------------
section "6. tsconfig.harness.json 严格项与 archify typecheck"
mkdir -p "$COPY/tsprobe"
cat >"$COPY/tsprobe/sample.ts" <<'EOF'
const items: string[] = ['alpha']
const first: string = items[0]
void first
EOF
cat >"$COPY/tsprobe/tsconfig.harness.json" <<'EOF'
{ "extends": "../tsconfig.harness.json", "compilerOptions": { "types": [] }, "include": ["sample.ts"] }
EOF
cat >"$COPY/tsprobe/tsconfig.base.json" <<'EOF'
{ "extends": "../tsconfig.base.json", "compilerOptions": { "types": [] }, "include": ["sample.ts"] }
EOF
( cd "$COPY" && pnpm exec tsc -p tsprobe/tsconfig.base.json ) >"$LOGS/tsc-base-only.log" 2>&1
code=$?
if [ "$code" -eq 0 ] && [ -f "$COPY/tsprobe/sample.js" ]; then
  ok "对照：只继承 tsconfig.base.json 时同样的样例通过并产出 sample.js（exit 0）"
else
  bad "对照：base-only 编译结果异常（exit=$code，sample.js 存在=$([ -f "$COPY/tsprobe/sample.js" ] && echo yes || echo no)）"
fi
rm -f "$COPY/tsprobe/sample.js"
( cd "$COPY" && pnpm exec tsc -p tsprobe/tsconfig.harness.json ) >"$LOGS/tsc-harness.log" 2>&1
code=$?
if [ "$code" -ne 0 ] && contains "$LOGS/tsc-harness.log" "TS2322" && [ ! -f "$COPY/tsprobe/sample.js" ]; then
  ok "harness 预设：noUncheckedIndexedAccess 报 TS2322（exit=$code），且 noEmit 未产出 sample.js"
else
  bad "harness 预设未按预期生效（exit=$code，TS2322=$(contains "$LOGS/tsc-harness.log" "TS2322" && echo yes || echo no)，sample.js 存在=$([ -f "$COPY/tsprobe/sample.js" ] && echo yes || echo no)）"
fi
show "$LOGS/tsc-harness.log" 'error TS' 6

# isolatedModules / verbatimModuleSyntax 的 TS1205（selftest 没有断言这一项）。
mkdir -p "$COPY/tsprobe-iso"
cat >"$COPY/tsprobe-iso/types.ts" <<'EOF'
export interface Foo {
  x: number
}
EOF
cat >"$COPY/tsprobe-iso/re.ts" <<'EOF'
export { Foo } from './types'
EOF
cat >"$COPY/tsprobe-iso/tsconfig.harness.json" <<'EOF'
{ "extends": "../tsconfig.harness.json", "compilerOptions": { "types": [] }, "include": ["re.ts", "types.ts"] }
EOF
( cd "$COPY" && pnpm exec tsc -p tsprobe-iso/tsconfig.harness.json ) >"$LOGS/tsc-iso-harness.log" 2>&1
code=$?
if [ "$code" -ne 0 ] && contains "$LOGS/tsc-iso-harness.log" "TS1205"; then
  ok "isolatedModules/verbatimModuleSyntax 生效：类型 re-export 报 TS1205（exit=$code）"
  note "selftest 第 1 组只断言 TS1484/TS2322/TS2375，未断言 isolatedModules(TS1205) 与 noEmit；这里手动验证了它们生效"
else
  bad "isolatedModules/verbatimModuleSyntax 的 TS1205 未触发（exit=$code）"
fi
rm -rf "$COPY/tsprobe" "$COPY/tsprobe-iso"

( cd "$COPY" && pnpm --dir packages/dsh-archify-projects run typecheck ) >"$LOGS/archify-typecheck.log" 2>&1
code=$?
if [ "$code" -eq 0 ]; then
  ok "archify typecheck 仍用原配置（tsc --noEmit && tsc -p tsconfig.host.json --noEmit）并通过"
else
  bad "archify typecheck 失败（exit=$code）"
fi
show "$LOGS/archify-typecheck.log" '^\$ |error TS' 6

# ---------------------------------------------------------------------------
section "7. NODE_ENV=test 是环境修正还是放宽断言"
cp -a "$COPY/vitest.config.ts" "$RUN_DIR/vitest.config.ts.bak"
sed -i "s|^process\.env\.NODE_ENV = 'test'|// probe: NODE_ENV line removed|" "$COPY/vitest.config.ts"
( cd "$COPY" && NODE_ENV=production pnpm exec vitest run --project dsh-archify-projects tests/component/page.test.tsx ) \
  >"$LOGS/vitest-prod-no-line.log" 2>&1
code=$?
if [ "$code" -eq 1 ] && contains "$LOGS/vitest-prod-no-line.log" "Tests  14 failed (14)" \
   && contains "$LOGS/vitest-prod-no-line.log" "Test Files  1 failed (1)"; then
  ok "去掉 NODE_ENV 固定行 + NODE_ENV=production：component 测试 14 failed (14)，exit 1"
else
  bad "production 下没有出现预期的 component 14 failed (14)（exit=$code）"
fi
show "$LOGS/vitest-prod-no-line.log" 'Test Files|Tests  |FAIL' 6

cp -a "$RUN_DIR/vitest.config.ts.bak" "$COPY/vitest.config.ts"
rm -f "$RUN_DIR/vitest.config.ts.bak"
( cd "$COPY" && NODE_ENV=production pnpm exec vitest run --project dsh-archify-projects tests/component/page.test.tsx ) \
  >"$LOGS/vitest-prod-with-line.log" 2>&1
code=$?
if [ "$code" -eq 0 ] && contains "$LOGS/vitest-prod-with-line.log" "Tests  14 passed (14)" \
   && contains "$LOGS/vitest-prod-with-line.log" "Test Files  1 passed (1)"; then
  ok "恢复 vitest.config.ts 的 NODE_ENV=test 固定行 + NODE_ENV=production：component 测试 14/14 通过，exit 0"
else
  bad "恢复 NODE_ENV 固定行后 component 测试没有 14/14（exit=$code）"
fi
show "$LOGS/vitest-prod-with-line.log" 'Test Files|Tests  ' 4

( cd "$COPY" && NODE_ENV=production pnpm exec vitest run ) >"$LOGS/vitest-root-all.log" 2>&1
code=$?
if [ "$code" -eq 0 ] && contains "$LOGS/vitest-root-all.log" "Tests  216 passed (216)" \
   && contains "$LOGS/vitest-root-all.log" "Test Files  16 passed (16)"; then
  ok "根 vitest.config.ts 不传 --project：仍是 16 files / 216 tests（未重复收集、未漏）"
elif [ "$code" -eq 1 ] && contains "$LOGS/vitest-root-all.log" "newProjectId > 可重复且不撞" \
     && contains "$LOGS/vitest-root-all.log" "Tests  1 failed | 215 passed (216)"; then
  gap "根 vitest 全量运行碰到预存 flaky：newProjectId 200 个随机 id 撞了 1 个（tests/unit/routes.test.ts:421，约 1% 概率）；与 NODE_ENV/K1 无关"
  show "$LOGS/vitest-root-all.log" 'FAIL|AssertionError|expected|Test Files|Tests  ' 10
else
  bad "根 vitest 全量运行不是 216/216（exit=$code）"
fi
show "$LOGS/vitest-root-all.log" 'Test Files|Tests  |RUN  v' 5

# ---------------------------------------------------------------------------
section "8. 依赖版本与工具可用性"
( cd "$WORKTREE" && node -e '
const fs=require("fs");
const want={"@ast-grep/cli":"0.51.4","dependency-cruiser":"18.9.1","playwright":"1.66.1","vitest":"5.1.2","@opentelemetry/api":"1.9.1","@opentelemetry/sdk-trace":"2.11.0","ts-morph":"28.0.0","typescript":"6.0.3"};
const root=JSON.parse(fs.readFileSync("package.json","utf8"));
const got={};
for (const [p,v] of Object.entries(want)) got[p]=root.devDependencies[p];
console.log(JSON.stringify(got));
const bad=Object.entries(want).filter(([p,v])=>got[p]!==v);
process.exit(bad.length?1:0);
' ) >"$LOGS/root-package-versions.log" 2>&1
code=$?
cat "$LOGS/root-package-versions.log"
if [ "$code" -eq 0 ]; then
  ok "根 package.json devDependencies 版本与 K1 声明一致"
else
  bad "根 package.json devDependencies 版本与 K1 声明不一致"
fi

( cd "$COPY" && node -e '
for (const p of ["ts-morph","@ast-grep/cli","playwright","dependency-cruiser","vitest","@opentelemetry/api","@opentelemetry/sdk-trace","typescript"]) {
  console.log(p, require("./node_modules/"+p+"/package.json").version);
}
' ) >"$LOGS/installed-versions.log" 2>&1
cat "$LOGS/installed-versions.log"
if [ "$(grep -c . "$LOGS/installed-versions.log")" -eq 8 ]; then
  ok "node_modules 实际安装版本已打印（8 个包）"
else
  bad "node_modules 实际安装版本读取不完整"
fi

( cd "$COPY" && pnpm exec ast-grep --version ) >"$LOGS/version-astgrep.log" 2>&1
( cd "$COPY" && pnpm exec playwright --version ) >"$LOGS/version-playwright.log" 2>&1
( cd "$COPY" && pnpm exec depcruise --version ) >"$LOGS/version-depcruise.log" 2>&1
( cd "$COPY" && pnpm exec vitest --version ) >"$LOGS/version-vitest.log" 2>&1
( cd "$COPY" && pnpm exec tsc --version ) >"$LOGS/version-tsc.log" 2>&1
if contains "$LOGS/version-astgrep.log" "ast-grep 0.51.4" \
   && contains "$LOGS/version-playwright.log" "Version 1.66.1" \
   && contains "$LOGS/version-depcruise.log" "18.9.1" \
   && contains "$LOGS/version-vitest.log" "vitest/5.1.2" \
   && contains "$LOGS/version-tsc.log" "Version 6.0.3"; then
  ok "ast-grep / playwright / depcruise / vitest / tsc 版本命令输出正确"
else
  bad "某个工具版本命令输出与预期不符"
fi
echo "  ast-grep: $(cat "$LOGS/version-astgrep.log" | tr '\n' ' ')"
echo "  playwright: $(cat "$LOGS/version-playwright.log" | tr '\n' ' ')"
echo "  depcruise: $(cat "$LOGS/version-depcruise.log" | tr '\n' ' ')"
echo "  vitest: $(cat "$LOGS/version-vitest.log" | tr '\n' ' ')"
echo "  tsc: $(cat "$LOGS/version-tsc.log" | tr '\n' ' ')"

( cd "$COPY" && node -e "import('ts-morph').then(m=>console.log(typeof m.Project))" ) \
  >"$LOGS/ts-morph-import.log" 2>&1
code=$?
if [ "$code" -eq 0 ] && contains "$LOGS/ts-morph-import.log" "function"; then
  ok "node -e import('ts-morph') 打印 function"
else
  bad "ts-morph import 失败（exit=$code）"
fi
cat "$LOGS/ts-morph-import.log"

( cd "$COPY" && node --input-type=module -e '
import { Project, ts } from "ts-morph";
const p = new Project({ useInMemoryFileSystem: true, skipAddingFilesFromTsConfig: true, compilerOptions: { strict: true, noEmit: true } });
p.createSourceFile("/a.ts", "const x: number = \"bad\"\nexport function f(n: number): number { return n + 1 }\nexport const y: string = f(1)\n");
const ds = p.getPreEmitDiagnostics();
console.log("ts.version " + ts.version);
console.log("diagnostics " + ds.map(d => d.getCode() + ": " + String(d.getMessageText())).join(" | "));
const fn = p.getSourceFileOrThrow("/a.ts").getFunctions()[0];
console.log("function " + fn.getName() + " returnType " + fn.getReturnType().getText());
' ) >"$LOGS/ts-morph-diagnostics.log" 2>&1
code=$?
cat "$LOGS/ts-morph-diagnostics.log"
if [ "$code" -eq 0 ] && contains "$LOGS/ts-morph-diagnostics.log" "ts.version 6.0.2" \
   && contains "$LOGS/ts-morph-diagnostics.log" "2322:" \
   && contains "$LOGS/ts-morph-diagnostics.log" "function f returnType number"; then
  ok "ts-morph 28.0.0 真能用：内存工程诊断返回 TS2322，函数返回类型可读"
  note "ts-morph 28.0.0 自带的 TypeScript 是 6.0.2（ts.version），并不消费根 typescript@6.0.3；两条线都工作"
else
  bad "ts-morph 诊断探测未得到预期结果（exit=$code）"
fi

if [ -f "$COPY/node_modules/typescript-eslint/package.json" ]; then
  ( cd "$COPY" && node -e '
const fs=require("fs");
const p=JSON.parse(fs.readFileSync("node_modules/typescript-eslint/package.json","utf8"));
console.log("typescript-eslint",p.version,"peer typescript",p.peerDependencies.typescript);
' ) >"$LOGS/tseslint-peer.log" 2>&1
  cat "$LOGS/tseslint-peer.log"
  if contains "$LOGS/tseslint-peer.log" "<6.1.0"; then
    ok "typescript-eslint peer 上限为 <6.1.0，typescript 6.0.3 在允许范围内"
  else
    note "typescript-eslint peer 输出未包含 <6.1.0"
  fi
fi

# ---------------------------------------------------------------------------
section "9. @ast-grep/cli 的 allowBuilds 是否必需（副本里删掉再 plain pnpm install）"
cp -a "$INSTALL/pnpm-workspace.yaml" "$RUN_DIR/workspace.yaml.bak"
node -e '
const fs=require("fs");
const p=process.argv[1];
let s=fs.readFileSync(p,"utf8");
s=s.replace("  \x27@ast-grep/cli\x27: true\n","");
fs.writeFileSync(p,s);
' "$INSTALL/pnpm-workspace.yaml"
if grep -qF "'@ast-grep/cli': true" "$INSTALL/pnpm-workspace.yaml"; then
  bad "没能从 install-probe 的 pnpm-workspace.yaml 删掉 allowBuilds 行"
else
  ok "已从 install-probe 副本删掉 allowBuilds 的 @ast-grep/cli 行"
fi
( cd "$INSTALL" && pnpm install ) >"$LOGS/install-no-allowbuilds.log" 2>&1
code=$?
if [ "$code" -eq 1 ] && contains "$LOGS/install-no-allowbuilds.log" "ERR_PNPM_IGNORED_BUILDS" \
   && contains "$LOGS/install-no-allowbuilds.log" "@ast-grep/cli"; then
  ok "删掉 allowBuilds 后 plain pnpm install 失败（exit 1，ERR_PNPM_IGNORED_BUILDS: @ast-grep/cli）"
else
  bad "删掉 allowBuilds 后 plain pnpm install 未按预期失败（exit=$code）"
fi
show "$LOGS/install-no-allowbuilds.log" 'ERR_PNPM_IGNORED_BUILDS|Ignored build|@ast-grep/cli' 8

cp -a "$WORKTREE/pnpm-workspace.yaml" "$INSTALL/pnpm-workspace.yaml"
rm -f "$RUN_DIR/workspace.yaml.bak"
rm -rf "$INSTALL/node_modules"
( cd "$INSTALL" && pnpm install ) >"$LOGS/install-with-allowbuilds.log" 2>&1
code=$?
if [ "$code" -eq 0 ] && [ -x "$INSTALL/node_modules/.bin/ast-grep" ]; then
  ok "保留 allowBuilds 后 plain pnpm install 成功（exit 0），ast-grep 可执行"
else
  bad "保留 allowBuilds 后 plain pnpm install 仍失败（exit=$code）"
fi
astver="$( ( cd "$INSTALL" && ./node_modules/.bin/ast-grep --version ) 2>&1 )"
if [ "$astver" = "ast-grep 0.51.4" ]; then
  ok "安装后的 ast-grep --version = $astver"
else
  bad "安装后的 ast-grep --version 异常：$astver"
fi
if [ "$(git -C "$WORKTREE" diff --name-only "${K1_COMMIT}^" "$K1_COMMIT" -- pnpm-workspace.yaml)" = "pnpm-workspace.yaml" ]; then
  note "该行位于 pnpm-workspace.yaml（K1 白名单外），已由 dev 写进 BLOCKED.md 并称 lead 批准；合入时需保留"
fi

# ---------------------------------------------------------------------------
section "10. GitNexus 索引与忽略"
if [ -d "$WORKTREE/.gitnexus" ]; then
  ok ".gitnexus/ 目录存在（本机索引产物）"
else
  note ".gitnexus/ 目录不存在（可能尚未在本工作树跑 analyze）"
fi
git -C "$WORKTREE" check-ignore -v .gitnexus/ >"$LOGS/gitignore-gitnexus.log" 2>&1
code=$?
cat "$LOGS/gitignore-gitnexus.log"
if [ "$code" -eq 0 ] && grep -q '\.gitnexus/' "$LOGS/gitignore-gitnexus.log"; then
  ok ".gitnexus/ 被 .gitignore 忽略"
else
  bad ".gitnexus/ 未被忽略"
fi
tracked_gitnexus="$(git -C "$WORKTREE" ls-files .gitnexus | wc -l)"
if [ "$tracked_gitnexus" -eq 0 ]; then
  ok "git ls-files .gitnexus 为空（没有把索引提交进 git）"
else
  bad "有 $tracked_gitnexus 个 .gitnexus 文件被 git 跟踪"
fi
( cd "$WORKTREE" && gitnexus status ) >"$LOGS/gitnexus-status.log" 2>&1
code=$?
clean_ansi "$LOGS/gitnexus-status.log" >"$LOGS/gitnexus-status.clean.log"
show "$LOGS/gitnexus-status.clean.log" '仓库:|分支:|索引时间:|索引提交:|当前提交:|状态:' 8
if grep -q '索引提交:' "$LOGS/gitnexus-status.clean.log"; then
  idx="$(sed -n 's/^索引提交: //p' "$LOGS/gitnexus-status.clean.log" | head -n 1)"
  cur="$(sed -n 's/^当前提交: //p' "$LOGS/gitnexus-status.clean.log" | head -n 1)"
  if [ "$idx" = "$cur" ] && grep -q '已是最新' "$LOGS/gitnexus-status.clean.log"; then
    ok "gitnexus status：索引提交 ${idx} 与当前提交一致，且已是最新"
  elif [ "$idx" = "$cur" ]; then
    note "gitnexus 索引提交 ${idx} 与当前提交一致，但工作树有未提交改动（本次 check/ 或后续产物），gitnexus 标为过期；索引本身已建"
  elif [ "$idx" = "$K1_COMMIT" ]; then
    note "gitnexus 索引提交 ${idx}（K1 提交），当前 HEAD ${cur}（本次检查提交了 check/ 与 CHECK.md 后会这样）；索引仍覆盖 K1 提交，需要时重跑 gitnexus analyze . --index-only"
  else
    note "gitnexus 索引提交 ${idx}，当前提交 ${cur}（不一致，请按需重跑 analyze）"
  fi
else
  bad "gitnexus status 没有显示已索引（exit=$code）"
fi

# ---------------------------------------------------------------------------
section "11. 工作树状态与残留进程"
echo "git status --porcelain（工作树；只应出现 check/ 与 CHECK.md，或为空）："
git -C "$WORKTREE" status --porcelain | head -n 20
leftovers="$(ps -eo pid=,args= | awk -v p="$RUN_DIR/" 'index($0,p) && $0 !~ /awk/ && $0 !~ /bash -c/ {print $1}')"
if [ -n "$leftovers" ]; then
  echo "发现本脚本目录相关残留进程（仅列出/清理自己起的）："
  # shellcheck disable=SC2086
  ps -o pid=,ppid=,etime=,args= -p $leftovers | head -n 20
  # shellcheck disable=SC2086
  kill $leftovers 2>/dev/null || true
  sleep 1
  leftovers="$(ps -eo pid=,args= | awk -v p="$RUN_DIR/" 'index($0,p) && $0 !~ /awk/ && $0 !~ /bash -c/ {print $1}')"
fi
if [ -z "$leftovers" ]; then
  ok "没有发现本脚本临时目录相关的残留进程"
else
  bad "仍有残留进程：$leftovers"
fi
# 再检查一下 Chrome/Playwright 是否有本次副本的进程（命令行含 copy 路径）。
chrome_left="$(ps -eo pid=,args= | awk -v p="$COPY" 'index($0,p) && $0 !~ /awk/ {print $1}')"
if [ -z "$chrome_left" ]; then
  ok "没有发现本次 copy 路径相关的 Chrome/Playwright 残留进程"
else
  note "仍有 copy 路径相关进程：$chrome_left（未自动杀，需人工确认）"
fi

printf '\n=== 汇总 ===\n'
printf 'PASS=%d FAIL=%d GAP=%d NOTE=%d\n' "$PASS" "$FAIL" "$GAPS" "$NOTES"
if [ "$KEEP_TMP" = "1" ]; then
  echo "保留临时目录：$RUN_DIR"
else
  rm -rf "$RUN_DIR"
  echo "已删除临时目录：$RUN_DIR"
fi
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
