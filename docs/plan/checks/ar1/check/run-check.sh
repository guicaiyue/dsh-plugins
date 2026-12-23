#!/usr/bin/env bash
# AR1（架构建模搬进 modules/archify）检查轮：从零重跑全部探测。
#
#   - 被测对象 = 主会话合入后的 refactor/harness（`git archive` 到临时副本；AR1 工作树只读）。
#   - 只在 /home/xirizhi/work/tmp/2026-12-23/chk-ar1 下写；先删掉它也能跑。
#   - 隔离 DSH：端口 13209、DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/chk-ar1/iso/home；
#     脚本开头无条件 export 并拒绝非隔离目录。
#   - 不改 AR1 工作树一个字节（只有最后把证据抄进 docs/plan/checks/ar1/check/evidence/）。
#   - 结束前清掉自己起的进程、确认端口释放、删掉副本与隔离目录。
#
# 用法：bash docs/plan/checks/ar1/check/run-check.sh
set -uo pipefail

WORKTREE="${AR1_CHECK_WORKTREE:-/home/xirizhi/work/worktrees/dsh-plugins/ar1}"
BASE="858f5a2"   # AR1 开工前的 refactor/harness（见 docs/plan/worklog/ar1/PROGRESS.md）
TEMP_ROOT="/home/xirizhi/work/tmp/2026-12-23/chk-ar1"
MERGED="$TEMP_ROOT/merged"
M4="$TEMP_ROOT/m4-probe"
ISO_ROOT="$TEMP_ROOT/iso"
JOBS="$TEMP_ROOT/jobs"
LOGS="$TEMP_ROOT/logs"
EVIDENCE="$TEMP_ROOT/evidence"
CHECK_DIR="$WORKTREE/docs/plan/checks/ar1/check"
PORT=13209

export DSH_HOME="$ISO_ROOT/home"
case "$DSH_HOME" in
  /home/xirizhi/work/tmp/2026-12-23/chk-ar1/*) ;;
  *) echo "REFUSE: DSH_HOME($DSH_HOME) 不是隔离目录"; exit 2 ;;
esac
[ "$DSH_HOME" = "/home/xirizhi/.dsh" ] && { echo "REFUSE: 不许用 ~/.dsh"; exit 2; }

pass=0
fail=0
gap=0
ok()  { pass=$((pass + 1)); echo "PASS $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }
warn(){ gap=$((gap + 1));  echo "GAP  $1"; }

run_gate() { # name, cmd...
  local name="$1"; shift
  if "$@" > "$LOGS/$name.log" 2>&1; then
    ok "$name exit=0"
  else
    local code=$?
    bad "$name exit=$code（日志 $LOGS/$name.log）"
  fi
}

expect_log() { # file, pattern, label
  if grep -qF -- "$2" "$LOGS/$1.log"; then ok "$3"; else bad "$3（$1.log 里找不到：$2）"; fi
}

echo "== 0. 准备副本（被测 = refactor/harness 合入态）"
rm -rf "$MERGED" "$M4" "$ISO_ROOT" "$JOBS" "$LOGS" "$EVIDENCE" "$TEMP_ROOT/probe-home"
mkdir -p "$MERGED" "$JOBS" "$LOGS" "$EVIDENCE"
TARGET_COMMIT=$(git -C "$WORKTREE" log --oneline -1 refactor/harness)
echo "   被测提交：$TARGET_COMMIT"
git -C "$WORKTREE" archive refactor/harness | tar -x -C "$MERGED" || { echo "archive 失败"; exit 3; }
if (cd "$MERGED" && pnpm install --frozen-lockfile --offline --ignore-scripts > "$LOGS/install.log" 2>&1); then
  ok "合入态 pnpm install --frozen-lockfile --offline exit=0（锁文件可复现）"
else
  bad "合入态 frozen-lockfile 安装失败（$LOGS/install.log）"
fi
cd "$MERGED" || { echo "cd 副本失败"; exit 3; }
if grep -q "modules/archify: {}" "$MERGED/pnpm-lock.yaml"; then
  echo "INFO 合入态 pnpm-lock.yaml 有 modules/archify: {} importer"
else
  echo "INFO 合入态 pnpm-lock.yaml 没有 modules/archify: {} importer（合入取主线版所致）；frozen install 仍 exit=0"
fi

echo
echo "== 1. 工作树地界与搬迁保真（只读）"
WT_STATUS=$(cd "$WORKTREE" && git status --porcelain | grep -v '^?? docs/plan/checks/ar1/' | grep -v '^ M docs/plan/checks/ar1/' | wc -l)
[ "$WT_STATUS" = "0" ] && ok "工作树除 docs/plan/checks/ar1/ 外干净" || bad "工作树有其它改动（$WT_STATUS 行）"
OLD_TOUCHED=$(git -C "$WORKTREE" diff --name-only "$BASE..HEAD" -- packages/dsh-archify-projects)
[ -z "$OLD_TOUCHED" ] && ok "旧包 packages/dsh-archify-projects/** 自基线起一行未改" || bad "旧包被改：$OLD_TOUCHED"
node "$CHECK_DIR/parity-probe.mjs" --worktree "$WORKTREE" --merged "$MERGED" > "$LOGS/parity-probe.log" 2>&1
PARITY_CODE=$?
grep -E '^(PASS|GAP|INFO) ' "$LOGS/parity-probe.log" | sed 's/^/   /'
PARITY_GAP=$(grep -c '^GAP ' "$LOGS/parity-probe.log" || true)
PARITY_PASS=$(grep -c '^PASS ' "$LOGS/parity-probe.log" || true)
echo "   静态探测：$PARITY_PASS PASS / $PARITY_GAP GAP（exit=$PARITY_CODE；GAP 是下面要报的发现，不是门禁红灯）"
[ "$PARITY_CODE" = "0" ] || warn "静态探测有 $PARITY_GAP 条 GAP（见上）"

echo
echo "== 2. 门禁（合入态副本里真跑）"
run_gate mod-archify-verify       pnpm -s nx run mod-archify:verify --skip-nx-cache
run_gate old-archify-verify       pnpm -s nx run dsh-archify-projects:verify --skip-nx-cache
run_gate harness-verify           pnpm -s nx run dsh-harness:verify --skip-nx-cache
run_gate manifest-check           pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
run_gate harness-build            pnpm -s nx run dsh-harness:build --skip-nx-cache
run_gate inventory-check          node libs/dsh-api/scripts/inventory.mjs --check
run_gate deps                     pnpm -s nx run workspace-tools:deps --skip-nx-cache
run_gate contract-guard           pnpm -s nx run contract-guard:verify --skip-nx-cache
run_gate design-module            pnpm -s nx run mod-archify:lint:design --skip-nx-cache
run_gate design-baseline          node tools/design/cli.mjs baseline --check
run_gate design-tokens            node tools/design/tokens.mjs audit
run_gate eslint-modules           pnpm exec eslint modules

expect_log mod-archify-verify "ℹ pass 8"                        "mod-archify node 结构契约 8 条全过"
expect_log mod-archify-verify "Tests  225 passed (225)"         "mod-archify vitest 225/225（外加 node 8 = 233）"
expect_log mod-archify-verify "ℹ fail 0"                        "mod-archify node fail=0"
expect_log old-archify-verify "Tests  217 passed (217)"         "旧包仍 217/217"
expect_log harness-verify     "ℹ pass 30"                       "dsh-harness 30/30"
expect_log manifest-check     "harness-manifest:check ok"       "manifest:check ok"
expect_log harness-build      "harness build ok"                "harness build ok"
expect_log harness-build      "client.ArchifyPage.js"           "构建产物有 client.ArchifyPage.js 按需块"
if grep -qF 'require.async("./client.ArchifyPage.js")' "$MERGED/packages/dsh-harness/dist/client.js"; then
  ok "dist/client.js 对 client.ArchifyPage.js 有 require.async（按需块入口）"
else
  bad "dist/client.js 没有 require.async(\"./client.ArchifyPage.js\")"
fi
expect_log inventory-check    "inventory:check ok"              "inventory:check ok"
expect_log deps               "no dependency violations found"  "dependency-cruiser 0 违规"
expect_log contract-guard     "不可变 41 条（失败 0 条）"         "contract-guard 41 条不可变 0 失败"
expect_log design-module      '"currentTotal":0'                "mod-archify 设计 lint 0 违规"
expect_log design-baseline    "基线 0 条；当前 0 条；无变化"      "设计基线无变化"
expect_log design-tokens      "Token 审计通过"                   "设计 token 审计通过"

if (cd "$MERGED" && node tools/design/cli.mjs lint --project modules/archify --json > "$LOGS/design-archify-json.json" 2>/dev/null); then
  DESIGN_FILES=$(node -e "const j=require('$LOGS/design-archify-json.json'); console.log(j.files.length + '/' + j.total)")
  if [ "$DESIGN_FILES" = "11/0" ]; then ok "设计 lint 确实扫了 modules/archify/src/client 的 11 个文件、0 违规"; else bad "设计 lint 扫描面/计数异常：files/total=$DESIGN_FILES"; fi
else
  bad "设计 lint --json 失败"
fi

if (cd "$MERGED" && pnpm -s agent:verify > "$LOGS/agent-verify.log" 2>&1); then
  ok "agent:verify exit=0"
else
  bad "agent:verify 失败（$LOGS/agent-verify.log）"
fi
TOTAL_LINE=$(grep -o 'nx-verify  — exit=0 · [0-9]* 个包 · [0-9]* tests' "$LOGS/agent-verify.log" | head -1)
if [ -n "$TOTAL_LINE" ]; then ok "agent:verify：$TOTAL_LINE（包数/总数会随主线合入涨，AR1 只钉 mod-archify=233）"; else bad "agent:verify 输出里没有 nx-verify 汇总行"; fi
expect_log agent-verify "mod-archify  — tests=233 · 基线 233" "基线含 mod-archify 233（与 record.mjs / verify-baseline.json 一致）"

if (cd "$MERGED/packages/dsh-harness" && npm pack --dry-run > "$LOGS/npm-pack.log" 2>&1); then
  PACK_FILES=$(grep -c 'npm notice [0-9].*B ' "$LOGS/npm-pack.log" || true)
  if grep -q 'skills' "$LOGS/npm-pack.log"; then
    ok "npm pack 产物包含 skills/（缺口已补）"
  else
    warn "发布 tarball（$PACK_FILES 个文件）不含 modules/archify/skills：npm 安装后 resolveBundledSkillRoot()=null，两个 preset 会被跳过（BLOCKED #3 仍在）"
  fi
else
  warn "npm pack --dry-run 跑不出来（$LOGS/npm-pack.log）"
fi

echo
echo "== 3. M4 预演（删掉旧包 + clean install；这是给主会话的隐患证据，不是 AR1 门禁）"
mkdir -p "$M4"
git -C "$WORKTREE" archive refactor/harness | tar -x -C "$M4"
rm -rf "$M4/packages/dsh-archify-projects"
if (cd "$M4" && pnpm install --offline --ignore-scripts > "$LOGS/m4-install.log" 2>&1); then
  echo "   INFO M4 预演 clean install exit=0"
else
  warn "M4 预演 clean install 失败（$LOGS/m4-install.log）"
fi
if (cd "$M4" && pnpm -s nx run mod-archify:verify --skip-nx-cache > "$LOGS/m4-archify-verify.log" 2>&1); then
  ok "M4 预演：旧包删掉后 mod-archify:verify 仍 exit=0"
else
  RTL_HITS=$(grep -c "Failed to resolve import \"@testing-library/react\"\|Cannot find package '@testing-library/react'\|Cannot find module '@testing-library/react'" "$LOGS/m4-archify-verify.log" || true)
  warn "M4 预演：删掉旧包后 mod-archify:verify 变红（@testing-library/react 缺失命中 $RTL_HITS 处，tsc TS2307）→ 模块测试工具链 jsdom/@testing-library/react/@vitest/coverage-v8 不能留在旧包"
fi
if (cd "$M4" && pnpm -s nx run contract-guard:verify --skip-nx-cache > "$LOGS/m4-contract.log" 2>&1); then
  ok "M4 预演：旧包删掉后 contract-guard 仍 exit=0"
else
  CG_FAILS=$(grep -c '^FAIL ' "$LOGS/m4-contract.log" || true)
  warn "M4 预演：删掉旧包后 contract-guard 有 $CG_FAILS 条 FAIL（archify 的 source.file:line 仍指旧包，要改成 modules/archify/**）"
fi

echo
echo "== 4. 反向验证（在合并态副本里改坏→红→还原→绿）"
cp "$MERGED/modules/archify/src/host/config.ts" "$TEMP_ROOT/config.ts.orig"
cp "$MERGED/modules/archify/src/host/presets.ts" "$TEMP_ROOT/presets.ts.orig"

echo "-- 4A 改坏数据目录字面量 'dsh-archify-projects' → '-BROKEN'"
sed -i "s/path.join(dshHome(), 'dsh-archify-projects')/path.join(dshHome(), 'dsh-archify-projects-BROKEN')/" "$MERGED/modules/archify/src/host/config.ts"
if (cd "$MERGED" && pnpm -s nx run mod-archify:verify --skip-nx-cache > "$LOGS/reverse-A-red.log" 2>&1); then
  bad "反向 A：改坏数据目录字面量后测试仍绿"
else
  if grep -q "数据目录必须仍是" "$LOGS/reverse-A-red.log"; then ok "反向 A 红：冻结标识结构测试拦住（AssertionError: 数据目录必须仍是…）"; else bad "反向 A 红了但不是预期断言（$LOGS/reverse-A-red.log）"; fi
fi
cp "$TEMP_ROOT/config.ts.orig" "$MERGED/modules/archify/src/host/config.ts"

echo "-- 4B 删掉问答 preset 的 tool-todo 行（preset 行为）"
python3 - "$MERGED/modules/archify/src/host/presets.ts" <<'PY'
import sys
from pathlib import Path
p = Path(sys.argv[1])
s = p.read_text()
needle = "        { id: 'tool-todo', name: '@deepseek-ai/dsh-tool-todo', config: { allowParallelInProgress: false } },\n"
first = s.find(needle)
second = s.find(needle, first + len(needle))
assert first >= 0 and second >= 0, 'tool-todo row not found twice'
p.write_text(s[:second] + s[second + len(needle):])
PY
if (cd "$MERGED" && pnpm -s nx run mod-archify:verify --skip-nx-cache > "$LOGS/reverse-B-red.log" 2>&1); then
  bad "反向 B：删掉 preset 工具行后测试仍绿"
else
  if grep -q "只读问答 preset 没有 shell / 写工具" "$LOGS/reverse-B-red.log"; then ok "反向 B 红：presets.test.ts 行为断言拦住（工具面不匹配）"; else bad "反向 B 红了但不是预期断言（$LOGS/reverse-B-red.log）"; fi
fi
cp "$TEMP_ROOT/presets.ts.orig" "$MERGED/modules/archify/src/host/presets.ts"

echo "-- 4C 改坏 dshHome() 的实际解析行为（保留 path.join 字面量）"
python3 - "$MERGED/modules/archify/src/host/config.ts" <<'PY'
import sys
from pathlib import Path
p = Path(sys.argv[1])
s = p.read_text()
old = "export function dshHome(): string {\n  return path.resolve(resolveDshHome())\n}"
new = "export function dshHome(): string {\n  return path.resolve('/tmp/chk-ar1-WRONG-dsh-home')\n}"
assert old in s
p.write_text(s.replace(old, new))
PY
if (cd "$MERGED" && pnpm -s nx run mod-archify:verify --skip-nx-cache > "$LOGS/reverse-C-broken-green.log" 2>&1); then
  warn "反向 C：数据目录解析行为改坏（dshHome 返回错路径）时 233 条仍全绿 → 冻结数据目录只有源码形状断言，没有行为测试（见 4C 探针）"
else
  ok "反向 C：改坏 dshHome() 行为后测试变红"
fi
cat > "$MERGED/modules/archify/tests/unit/zz-check-dshhome-probe.test.ts" <<'TS'
// @vitest-environment node
import path from 'node:path'
import { expect, test } from 'vitest'
import { resolveConfig } from '../../src/host/config.js'

test('check 探针：默认 dataDir 必须在 $DSH_HOME/dsh-archify-projects 下', () => {
  const home = process.env.DSH_HOME
  expect(home).toBeTruthy()
  expect(resolveConfig(undefined, []).dataDir).toBe(path.join(String(home), 'dsh-archify-projects'))
})
TS
if (cd "$MERGED/modules/archify" && DSH_HOME="$TEMP_ROOT/probe-home" pnpm exec vitest run tests/unit/zz-check-dshhome-probe.test.ts > "$LOGS/reverse-C-probe-red.log" 2>&1); then
  bad "反向 C 探针：dshHome 坏时行为探针应红却绿"
else
  ok "反向 C 探针红：同一改坏下新增行为断言能抓到（proof 行为确实变了）"
fi
cp "$TEMP_ROOT/config.ts.orig" "$MERGED/modules/archify/src/host/config.ts"
if (cd "$MERGED/modules/archify" && DSH_HOME="$TEMP_ROOT/probe-home" pnpm exec vitest run tests/unit/zz-check-dshhome-probe.test.ts > "$LOGS/reverse-C-probe-green.log" 2>&1); then
  ok "反向 C 探针绿：还原后行为断言通过"
else
  bad "反向 C 探针还原后仍红"
fi
rm -f "$MERGED/modules/archify/tests/unit/zz-check-dshhome-probe.test.ts"

if (cd "$MERGED" && pnpm -s nx run mod-archify:verify --skip-nx-cache > "$LOGS/reverse-restored-green.log" 2>&1) \
  && grep -q "Tests  225 passed (225)" "$LOGS/reverse-restored-green.log" \
  && cmp -s "$TEMP_ROOT/config.ts.orig" "$MERGED/modules/archify/src/host/config.ts" \
  && cmp -s "$TEMP_ROOT/presets.ts.orig" "$MERGED/modules/archify/src/host/presets.ts"; then
  ok "反向验证后还原：文件逐字节还原，mod-archify:verify 225+8 全绿"
else
  bad "反向验证后还原不彻底或 verify 不绿"
fi

echo
echo "== 5. 隔离 DSH 实测（端口 $PORT，只装 dsh-harness，检查方自写脚本）"
if node "$CHECK_DIR/iso-check.mjs" --source "$MERGED" --out "$EVIDENCE/iso-check.json" > "$LOGS/iso-check.log" 2>&1; then
  grep '^\[iso\]' "$LOGS/iso-check.log" | sed 's/^/   /'
  ok "隔离 DSH 实测全过（标签/按需块 1 次/health 200/数据目录在隔离 home/registry 活跃/0 error）"
else
  grep '^\[iso\]' "$LOGS/iso-check.log" | sed 's/^/   /'
  tail -20 "$LOGS/iso-check.log" | sed 's/^/   /'
  bad "隔离 DSH 实测失败（$LOGS/iso-check.log）"
fi

echo
echo "== 6. 清理与残留"
if ss -ltnp 2>/dev/null | grep -qE ':13209\b|:13207\b'; then
  bad "端口 13209/13207 仍被监听：$(ss -ltnp 2>/dev/null | grep -E ':13209\b|:13207\b' | tr '\n' ' ')"
else
  ok "端口 13209 / 13207 空闲"
fi
LEFTOVER=$(pgrep -af 'iso-check.mjs|dsh.*--port 13209' | grep -v 'pgrep' || true)
[ -z "$LEFTOVER" ] && ok "没有检查起过的 DSH/检查脚本残留进程" || bad "残留进程：$LEFTOVER"
if ls /home/xirizhi/work/tmp/2026-12-23/iso-ar1 >/dev/null 2>&1; then
  warn "开发自己的 /home/xirizhi/work/tmp/2026-12-23/iso-ar1 还在（不是检查起的）"
else
  echo "   INFO 开发的 iso-ar1 临时目录不存在（已清）；13207 空"
fi

rm -rf "$MERGED" "$M4" "$ISO_ROOT" "$JOBS" "$TEMP_ROOT/probe-home" "$TEMP_ROOT/config.ts.orig" "$TEMP_ROOT/presets.ts.orig"
mkdir -p "$CHECK_DIR/evidence"
cp "$LOGS/parity-probe.log" "$CHECK_DIR/evidence/parity-probe.log"
cp "$EVIDENCE/iso-check.json" "$CHECK_DIR/evidence/iso-check.json" 2>/dev/null || true
echo "   已清副本/隔离目录；证据在 $EVIDENCE 并抄进 check/evidence/"

echo
echo "==== 汇总：$pass PASS / $fail FAIL / $gap GAP ===="
[ "$fail" = "0" ] || exit 1
exit 0
