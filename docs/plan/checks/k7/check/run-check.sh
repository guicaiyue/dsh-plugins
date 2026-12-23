#!/usr/bin/env bash
# K7（agent:context / agent:impact / agent:verify 三条入口与 CI 接线）检查脚本。
#
# 可从零重跑 CHECK.md 里的全部探测：
#   - 先删自己的临时目录（/home/xirizhi/work/tmp/2026-12-23/chk-k7/run-check）；
#   - 工作树只读；会改文件的探测都在 cp -a 出来的副本里做（copy1 / copy2），
#     每次探测后从工作树拷回原文件；
#   - 不启动 DSH、不碰 ~/.dsh、不访问本地端口、不 git push、不全局安装；
#   - NX_DAEMON=false，避免 Nx 后台 daemon 残留；
#   - 结果分 OK / FAIL / GAP / NOTE：
#       GAP  = 观察到的真实缺口（如实记录，不判脚本失败）
#       NOTE = 环境事实/观察项
#     FAIL>0 时脚本退出 1。
#   - KEEP_TMP=1 保留临时副本与日志；默认结束时删除 run-check 目录。
#   - 唯一的例外：`--affected` 探测需要 .git，在 k7 工作树里跑一次
#     `pnpm --silent agent:verify --affected ...`，只写 gitignore 里的 .nx/cache。
#
# 用法：bash docs/plan/checks/k7/check/run-check.sh
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(cd "$SCRIPT_DIR/../../../../.." && pwd)"
TMP_ROOT="${CHK_TMP_ROOT:-/home/xirizhi/work/tmp/2026-12-23/chk-k7}"
RUN_DIR="$TMP_ROOT/run-check"
COPY1="$RUN_DIR/copy1"
COPY2="$RUN_DIR/copy2"
LOGS="$RUN_DIR/logs"
KEEP_TMP="${KEEP_TMP:-0}"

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

clean() { sed -E $'s/\x1b\\[[0-9;]*[A-Za-z]//g' "$1" 2>/dev/null; }
has() { clean "$1" | grep -qF -- "$2"; }
hasre() { clean "$1" | grep -qE -- "$2"; }
show() { local f="$1" re="${2:-.}" n="${3:-8}"; clean "$f" | grep -E -- "$re" | head -n "$n"; }
expect_exit() {
  local desc="$1" expected="$2" actual="$3"
  if [ "$actual" -eq "$expected" ]; then ok "$desc（exit=$actual）"; else bad "$desc（期望 exit=$expected，实际 $actual）"; fi
}
expect_has() {
  local desc="$1" file="$2" needle="$3"
  if has "$file" "$needle"; then ok "$desc"; else bad "$desc（输出里没找到: $needle）"; fi
}
expect_absent() {
  local desc="$1" file="$2" needle="$3"
  if has "$file" "$needle"; then bad "$desc（不应出现却出现了: $needle）"; else ok "$desc"; fi
}
restore() { cp -a "$WORKTREE/$1" "$COPY2/$1"; }
edit_verify_script() {
  node -e '
const fs = require("fs");
const [p, cmd] = process.argv.slice(1);
const j = JSON.parse(fs.readFileSync(p, "utf8"));
if (cmd === "__DELETE__") delete j.scripts.verify;
else j.scripts.verify = cmd;
fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
' "$1" "$2"
}
verify_copy2() {
  local log="$1"
  ( cd "$COPY2" && node tools/agent/cli.mjs verify ) > "$log" 2>&1
  echo $?
}

# ── 0. 准备：清掉自己的临时目录，复制工作树（含 node_modules 副本，不用软链） ──
section "0. 环境与副本"
rm -rf "$RUN_DIR"
mkdir -p "$LOGS"
cp -a "$WORKTREE" "$COPY1"
rm -rf "$COPY1/.git" "$COPY1/.nx"
cp -a "$COPY1" "$COPY2"
echo "worktree:  $WORKTREE"
echo "copy1:     $COPY1 （无 .git / .nx）"
echo "copy2:     $COPY2 （探针用，探针后从工作树拷回原文件）"
echo "node:      $(node --version)；pnpm: $(pnpm --version)；jq: $(jq --version 2>/dev/null || echo missing)"
echo "提交范围（4482d4e..HEAD）:"
git -C "$WORKTREE" log --oneline 4482d4e..HEAD | cat

# ── 1. 基线：agent:verify 在干净副本里应绿，数字 7/7、8 包 902 ──
section "1. 基线：干净副本里的 agent:verify"
EC="$(verify_copy2 "$LOGS/baseline.log")"
expect_exit "干净副本 agent:verify" 0 "$EC"
expect_has "7/7 道门禁通过" "$LOGS/baseline.log" "7/7 道门禁通过"
expect_has "8 个包 902 个测试" "$LOGS/baseline.log" "8 个包 902 个测试"
expect_has "dsh-horon 360（基线 0，+360）" "$LOGS/baseline.log" "dsh-horon  — tests=360 · 基线 0，+360"

( cd "$COPY2" && node tools/agent/cli.mjs verify --json ) > "$LOGS/baseline.json" 2>&1
if jq -e '.ok == true and (.errors | length == 0) and (.summary | test("7/7"))' "$LOGS/baseline.json" > /dev/null 2>&1; then
  ok "agent:verify --json 是合法 JSON 且 ok=true"
else
  bad "agent:verify --json 不合法或 ok!=true"
fi

# ── 2. 门禁是否真门禁：删测试文件（leftpanel / archify） ──
section "2. 反向验证 A：删一个测试文件"
# A1：leftpanel（实际 69 > 旧基线 49）——棘轮咬不住
rm "$COPY2/packages/dsh-leftpanel/test/client-boundaries.test.mjs"
EC="$(verify_copy2 "$LOGS/a1-leftpanel-delete.log")"
expect_exit "删 leftpanel client-boundaries.test.mjs（69→57）后 agent:verify" 0 "$EC"
if [ "$EC" -eq 0 ] && has "$LOGS/a1-leftpanel-delete.log" "dsh-leftpanel  — tests=57 · 基线 49，+8"; then
  gap "删 leftpanel 的测试文件掉了 12 个测试仍绿（57 > 旧基线 49）：8 个基线包里只有 archify（217）和 vaultwarden（110）的棘轮真的会咬；其余 6 包需重录基线（归 K1）"
fi
restore "packages/dsh-leftpanel/test/client-boundaries.test.mjs"

# A2：archify（实际 217 == 基线 217）——真红
rm "$COPY2/packages/dsh-archify-projects/tests/unit/routes.test.ts"
EC="$(verify_copy2 "$LOGS/a2-archify-delete.log")"
expect_exit "删 archify routes.test.ts（217→182）后 agent:verify" 1 "$EC"
expect_has "指出 archify 182 < 217（baseline-regression）" "$LOGS/a2-archify-delete.log" "baseline-regression"
expect_has "写明少了 35 个" "$LOGS/a2-archify-delete.log" "测试数 182 < 基线期望 217（少了 35 个）"
restore "packages/dsh-archify-projects/tests/unit/routes.test.ts"

# ── 3. 全量 test.skip 必红（nx 退出码 0，agent:verify 红） ──
section "3. 反向验证 B：某包的测试文件全部 test.skip"
sed -i -E 's/(^|[^a-zA-Z.])test\(/\1test.skip(/g' "$COPY2/packages/dsh-leftpanel/test/host-state.test.mjs"
SKIPPED="$(grep -c 'test.skip(' "$COPY2/packages/dsh-leftpanel/test/host-state.test.mjs")"
( cd "$COPY2" && pnpm -s nx run dsh-leftpanel:verify --outputStyle=static ) > "$LOGS/b-raw-nx.log" 2>&1
NX_EC=$?
expect_exit "直接跑 nx dsh-leftpanel:verify（全 skip）仍 exit 0 —— 只看 nx 退出码会放行" 0 "$NX_EC"
if hasre "$LOGS/b-raw-nx.log" "skipped 8"; then ok "raw nx 输出显示 skipped 8（$SKIPPED 条 test.skip）"; else note "raw nx 输出未匹配到 skipped 8"; fi
EC="$(verify_copy2 "$LOGS/b-skip.log")"
expect_exit "全 skip 后 agent:verify" 1 "$EC"
expect_has "报 tests-skipped" "$LOGS/b-skip.log" "[tests-skipped] (nx-verify) dsh-leftpanel: 8 个测试被 skip"
restore "packages/dsh-leftpanel/test/host-state.test.mjs"

# ── 4. verify 脚本改为 exit 0（不跑测试） ──
section "4. 某包 verify 脚本直接 exit 0（不跑测试）"
# C1：leftpanel（基线 49）——抓得住
edit_verify_script "$COPY2/packages/dsh-leftpanel/package.json" 'node -e "process.exit(0)"'
EC="$(verify_copy2 "$LOGS/c1-leftpanel-noop.log")"
expect_exit "leftpanel verify 改成 no-op 后 agent:verify" 1 "$EC"
expect_has "报 baseline-regression（0 < 49）" "$LOGS/c1-leftpanel-noop.log" "[baseline-regression] (nx-verify) dsh-leftpanel: 测试数 0 < 基线期望 49"
restore "packages/dsh-leftpanel/package.json"

# C2：dsh-horon（旧基线 0）——抓不住
edit_verify_script "$COPY2/packages/dsh-horon/package.json" 'node -e "process.exit(0)"'
EC="$(verify_copy2 "$LOGS/c2-horon-noop.log")"
expect_exit "dsh-horon verify 改成 no-op 后 agent:verify" 0 "$EC"
if [ "$EC" -eq 0 ] && has "$LOGS/c2-horon-noop.log" "dsh-horon  — tests=0 · 基线 0"; then
  gap "dsh-horon 的 verify 被换成 exit 0，360 个测试消失（902→542），agent:verify 仍 7/7 绿：基线期望 0 == 实际 0，summary 里的总数也没和基线比"
fi
restore "packages/dsh-horon/package.json"

# C3：删掉基线包的 verify target —— 静默跳过
section "5. 基线包失去 verify target"
edit_verify_script "$COPY2/packages/dsh-leftpanel/package.json" "__DELETE__"
( cd "$COPY2" && pnpm -s nx show projects --with-target verify ) > "$LOGS/c3-show-projects.log" 2>&1
if has "$LOGS/c3-show-projects.log" "dsh-leftpanel"; then bad "leftpanel 仍出现在 verify 目标列表里"; else ok "删掉 scripts.verify 后 leftpanel 不再有 verify target"; fi
EC="$(verify_copy2 "$LOGS/c3-missing-target.log")"
expect_exit "leftpanel 失去 verify target 后 agent:verify" 0 "$EC"
if [ "$EC" -eq 0 ] && has "$LOGS/c3-missing-target.log" "这些包没有 verify target，已跳过：dsh-leftpanel"; then
  gap "基线包被删掉 verify target 后 agent:verify 只留一条 [info] 就放行（7 个包 833 测试，exit 0）：package-missing 不会触发，因为 scope 在比对前已被过滤掉"
fi
restore "packages/dsh-leftpanel/package.json"

# ── 5. contract-guard identifiers.json 改坏一条 ──
section "6. contract-guard：identifiers.json 改坏一条"
node -e '
const fs = require("fs");
const p = process.argv[1];
const j = JSON.parse(fs.readFileSync(p, "utf8"));
const e = j.immutable.find((x) => x.id === "route.left-panel.state");
e.source.line = 999;
fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
' "$COPY2/tools/contract-guard/identifiers.json"
( cd "$COPY2" && node tools/contract-guard/check.mjs ) > "$LOGS/d-contract-guard.log" 2>&1
CG_EC=$?
expect_exit "contract-guard check.mjs（声明行 999）" 1 "$CG_EC"
expect_has "check.mjs 指出声明行超出文件行数" "$LOGS/d-contract-guard.log" "声明行 999 超出文件行数"
EC="$(verify_copy2 "$LOGS/d-verify.log")"
expect_exit "identifiers 改坏后 agent:verify" 1 "$EC"
expect_has "报 gate-failed contract-guard:verify" "$LOGS/d-verify.log" "[gate-failed] (contract-guard:verify) contract-guard:verify 未通过"
restore "tools/contract-guard/identifiers.json"

# ── 6. 跨模块 import：boundaries 门禁必须红 ──
section "7. 跨模块 import（plugin → plugin）"
printf "\nimport '../dsh-leftpanel/index.js' // CHK-K7 boundary probe\n" >> "$COPY2/packages/dsh-cockpit/index.js"
( cd "$COPY2" && pnpm -s nx run workspace-tools:boundaries --outputStyle=static ) > "$LOGS/e-boundaries.log" 2>&1
B_EC=$?
expect_exit "workspace-tools:boundaries（cockpit → leftpanel 相对 import）" 1 "$B_EC"
expect_has "eslint 报 @nx/enforce-module-boundaries" "$LOGS/e-boundaries.log" "@nx/enforce-module-boundaries"
EC="$(verify_copy2 "$LOGS/e-verify.log")"
expect_exit "跨模块 import 后 agent:verify" 1 "$EC"
expect_has "报 gate-failed workspace-tools:boundaries" "$LOGS/e-verify.log" "[gate-failed] (workspace-tools:boundaries) workspace-tools:boundaries 未通过"
if has "$LOGS/e-verify.log" "[package-missing]"; then
  note "boundaries 先挂后，nx verify 的其余包因 dependsOn 级联未跑，nx-verify 额外报 package-missing（符合预期，不是独立故障）"
fi
( cd "$COPY2" && node tools/agent/cli.mjs impact packages/dsh-leftpanel/index.js ) > "$LOGS/e-impact-boundary.log" 2>&1
expect_has "agent:impact 在反向边上报越界 warn" "$LOGS/e-impact-boundary.log" "越界：type:plugin 只允许依赖 type:shared"
restore "packages/dsh-cockpit/index.js"

# ── 7. agent:context / agent:impact 输出可信度（工作树里只读） ──
section "8. agent:context：与手工 rg 对照（工作树）"
( cd "$WORKTREE" && node tools/agent/cli.mjs context packages/dsh-cockpit/client.js ) > "$LOGS/f-context-client.log" 2>&1
CTX_EC=$?
expect_exit "agent:context packages/dsh-cockpit/client.js" 0 "$CTX_EC"
# 手工 rg
( cd "$WORKTREE" && rg -l 'client\.js' packages/dsh-cockpit -g '*.{js,mjs,cjs,jsx,ts,tsx}' | sort ) > "$LOGS/f-rg-client-samepkg.log" 2>&1 || true
( cd "$WORKTREE" && rg -l 'packages/dsh-cockpit/client\.js' packages apps modules libs tools -g '*.{js,mjs,cjs,jsx,ts,tsx}' | sort ) > "$LOGS/f-rg-client-fullpath.log" 2>&1 || true
expect_has "手工 rg：同包引用 = console.test.mjs" "$LOGS/f-rg-client-samepkg.log" "packages/dsh-cockpit/test/console.test.mjs"
expect_has "手工 rg：同包引用 = pages.test.mjs" "$LOGS/f-rg-client-samepkg.log" "packages/dsh-cockpit/test/pages.test.mjs"
expect_has "手工 rg：跨包全路径引用 = tools/design/test/extract.test.mjs" "$LOGS/f-rg-client-fullpath.log" "tools/design/test/extract.test.mjs"
expect_has "agent:context 列 3 个相关测试（含上面 3 个）" "$LOGS/f-context-client.log" "3 个相关测试"
expect_has "agent:context 列 test console.test.mjs" "$LOGS/f-context-client.log" "test         packages/dsh-cockpit/test/console.test.mjs"
expect_has "agent:context 列 test pages.test.mjs" "$LOGS/f-context-client.log" "test         packages/dsh-cockpit/test/pages.test.mjs"
expect_has "agent:context 列 test extract.test.mjs" "$LOGS/f-context-client.log" "test         tools/design/test/extract.test.mjs"
expect_has "agent:context 报 0 个 import 方" "$LOGS/f-context-client.log" "0 个 import 方"
( cd "$WORKTREE" && rg -n "from ['\"][^'\"]*client\.js['\"]|require\(['\"][^'\"]*client\.js['\"]\)" packages apps modules libs tools ) > "$LOGS/f-rg-client-imports.log" 2>&1 || true
expect_absent "手工没有 import 边指向 dsh-cockpit/client.js" "$LOGS/f-rg-client-imports.log" "packages/dsh-cockpit/client.js"
expect_has "identifier storage.cockpit.active（declaration）" "$LOGS/f-context-client.log" "identifier   storage.cockpit.active  — declaration"
expect_has "identifier sidebar.panel.cockpit（declaration）" "$LOGS/f-context-client.log" "identifier   sidebar.panel.cockpit  — declaration"
expect_has "identifier package.dsh-cockpit（usage）" "$LOGS/f-context-client.log" "identifier   package.dsh-cockpit  — usage"
expect_has "doc README.md" "$LOGS/f-context-client.log" "doc          packages/dsh-cockpit/README.md  — project-doc"
expect_has "doc AGENTS.md" "$LOGS/f-context-client.log" "doc          packages/dsh-cockpit/AGENTS.md  — project-doc"
expect_has "doc docs/DETAIL.md" "$LOGS/f-context-client.log" "doc          packages/dsh-cockpit/docs/DETAIL.md  — project-doc"
expect_has "GitNexus 未索引写 null、不报错" "$LOGS/f-context-client.log" "[unavailable] null  — GitNexus 查不到（not-indexed）"

( cd "$WORKTREE" && node tools/agent/cli.mjs context packages/dsh-context-domains/lib/paths.js ) > "$LOGS/f-context-paths.log" 2>&1
expect_exit "agent:context packages/dsh-context-domains/lib/paths.js" 0 "$?"
expect_has "paths.js import 方 3 个" "$LOGS/f-context-paths.log" "3 个 import 方"
( cd "$WORKTREE" && rg -n "from '[^']*paths\.js'" packages/dsh-context-domains | sort ) > "$LOGS/f-rg-paths-importers.log" 2>&1
expect_has "手工 rg：runtime.js 是 importer" "$LOGS/f-rg-paths-importers.log" "packages/dsh-context-domains/lib/runtime.js:"
expect_has "手工 rg：skills.js 是 importer" "$LOGS/f-rg-paths-importers.log" "packages/dsh-context-domains/lib/skills.js:"
expect_has "手工 rg：store-version.test.js 是 importer" "$LOGS/f-rg-paths-importers.log" "packages/dsh-context-domains/test/store-version.test.js:"
expect_has "context 列 importer runtime.js" "$LOGS/f-context-paths.log" "importer     packages/dsh-context-domains/lib/runtime.js  — './paths.js'"
expect_has "context 列 importer skills.js" "$LOGS/f-context-paths.log" "importer     packages/dsh-context-domains/lib/skills.js  — './paths.js'"
expect_has "context 列 importer store-version.test.js" "$LOGS/f-context-paths.log" "importer     packages/dsh-context-domains/test/store-version.test.js"
expect_has "identifier data.context-domains.dir（declaration）" "$LOGS/f-context-paths.log" "identifier   data.context-domains.dir  — declaration"
expect_has "context-domains 有 11 篇文档" "$LOGS/f-context-paths.log" "11 篇文档"

# skill 发现：.dsh/skills 被 SKIP_DIR_NAMES 跳过
( cd "$WORKTREE" && find packages/dsh-context-domains -path '*/.dsh/skills/*/SKILL.md' | wc -l | tr -d ' ' ) > "$LOGS/f-skills-count.log" 2>&1
DOTDSH_SKILLS="$(cat "$LOGS/f-skills-count.log")"
if [ "$DOTDSH_SKILLS" = "3" ] && has "$LOGS/f-context-paths.log" "0 个 skill"; then
  gap "context-domains 有 $DOTDSH_SKILLS 个 .dsh/skills/*/SKILL.md，但 agent:context 报 0 个 skill：files.mjs 的 SKIP_DIR_NAMES 含 '.dsh'，与 docs.mjs / README 声称的 '.dsh/skills' 口径矛盾"
else
  note ".dsh/skills 数量=$DOTDSH_SKILLS；context 输出里的 skill 行需人工看"
fi
( cd "$WORKTREE" && node tools/agent/cli.mjs context packages/dsh-archify-projects/src/host/config.ts ) > "$LOGS/f-context-archify.log" 2>&1
expect_has "skills/ 布局（archify）能被发现：1 个 skill" "$LOGS/f-context-archify.log" "1 个 skill"
expect_has "skill 行工程路径" "$LOGS/f-context-archify.log" "skill        packages/dsh-archify-projects/skills/archify/SKILL.md"

section "9. agent:impact：影响面与 GitNexus 降级（工作树）"
( cd "$WORKTREE" && node tools/agent/cli.mjs impact packages/dsh-context-domains/lib/paths.js ) > "$LOGS/f-impact-paths.log" 2>&1
IMP_EC=$?
expect_exit "agent:impact packages/dsh-context-domains/lib/paths.js" 0 "$IMP_EC"
IMPACTED_N="$(clean "$LOGS/f-impact-paths.log" | grep -cE '^  impacted ')"
if [ "$IMPACTED_N" = "8" ]; then ok "影响面 8 个文件（逐条数 = 8）"; else bad "影响面条数 $IMPACTED_N != 8"; fi
expect_has "摘要：影响面 8 个文件" "$LOGS/f-impact-paths.log" "影响面 8 个文件"
for f in lib/runtime.js lib/skills.js test/store-version.test.js index.js lib/http.js test/skills.test.js test/_http-harness.js test/http-auth.test.js; do
  expect_has "影响面含 $f" "$LOGS/f-impact-paths.log" "packages/dsh-context-domains/$f  — depth="
done
expect_has "GitNexus 不可用写 null、退回 import 图" "$LOGS/f-impact-paths.log" "[unavailable] null  — GitNexus 不可用（not-indexed）：影响面退回 import 图，GitNexus 字段写 null"
expect_has "摘要：GitNexus 写 null" "$LOGS/f-impact-paths.log" "GitNexus 写 null（退回 import 图）"

# 手工反向 import 逐层核对（depth1/2/3）
( cd "$WORKTREE" && rg -n "from '[^']*runtime\.js'|from '[^']*skills\.js'|from '[^']*http\.js'" packages/dsh-context-domains | sort ) > "$LOGS/f-rg-impact-layers.log" 2>&1
expect_has "手工例如：runtime.js 的 importer 是 index.js" "$LOGS/f-rg-impact-layers.log" "packages/dsh-context-domains/index.js:10:import { createRuntime } from './lib/runtime.js'"
expect_has "手工例如：skills.js 有两个 importer（http.js / skills.test.js）" "$LOGS/f-rg-impact-layers.log" "packages/dsh-context-domains/lib/http.js:10:"
expect_has "手工例如：http.js 被 runtime.js / http-auth.test.js / _http-harness.js import" "$LOGS/f-rg-impact-layers.log" "packages/dsh-context-domains/test/http-auth.test.js:8:"
expect_has "手工：_http-harness.js 也 import http.js" "$LOGS/f-rg-impact-layers.log" "packages/dsh-context-domains/test/_http-harness.js:6:"

# 非 git 目录下 gitnexus status 文案没被识别 → summary 误报“已索引”
( cd "$COPY2" && gitnexus status ) > "$LOGS/g-gitnexus-nogit.log" 2>&1 || true
expect_has "副本（无 .git）gitnexus status 文案是「当前目录不是 git 仓库」" "$LOGS/g-gitnexus-nogit.log" "当前目录不是 git 仓库"
( cd "$COPY2" && node tools/agent/cli.mjs context packages/dsh-cockpit/client.js ) > "$LOGS/g-context-nogit.log" 2>&1
if has "$LOGS/g-context-nogit.log" "GitNexus 已索引，符号/流程见 items" && has "$LOGS/g-context-nogit.log" "[unavailable] null  — GitNexus 查不到（no-result）"; then
  gap "非 git 目录里 gitnexus status 的「当前目录不是 git 仓库」没被 gitnexus.mjs 识别：summary 写「GitNexus 已索引，符号/流程见 items」，items 却是 [unavailable] null（不报错，exit 0）"
else
  note "非 git 目录的 GitNexus 降级输出与预期不同（人工核对 $LOGS/g-context-nogit.log）"
fi

section "10. --json 与 pnpm 参数转发"
( cd "$WORKTREE" && pnpm --silent agent:context packages/dsh-cockpit/client.js --json ) > "$LOGS/h-context.json" 2>&1
if jq -e '.ok == true and .command == "context"' "$LOGS/h-context.json" > /dev/null 2>&1; then ok "pnpm --silent agent:context ... --json 是合法 JSON"; else bad "context --json 不合法"; fi
( cd "$WORKTREE" && pnpm --silent agent:impact packages/dsh-context-domains/lib/paths.js --json ) > "$LOGS/h-impact.json" 2>&1
if jq -e '.ok == true and ([.items[].kind] | index("impacted") != null)' "$LOGS/h-impact.json" > /dev/null 2>&1; then ok "pnpm --silent agent:impact ... --json 是合法 JSON"; else bad "impact --json 不合法"; fi

( cd "$WORKTREE" && pnpm --silent agent:verify --affected --base=4482d4e --head=HEAD --json ) > "$LOGS/h-affected.json" 2>&1
AFF_EC=$?
expect_exit "pnpm agent:verify --affected --base=4482d4e --head=HEAD（参数转发）" 0 "$AFF_EC"
if jq -e '.ok == true and ([.items[] | select(.kind=="gate" and .name=="nx-verify") | .detail] | join(" ") | test("8/8 个在验证范围内"))' "$LOGS/h-affected.json" > /dev/null 2>&1; then
  ok "affected 模式：8/8 个在验证范围内"
else
  bad "affected 模式的范围内计数不对"
fi

# ── 8. CI 改动 ──
section "11. CI 改动与 YAML 语法"
( cd "$WORKTREE" && git diff 4482d4e..HEAD -- .github/workflows/verify.yml ) > "$LOGS/i-ci.diff" 2>&1
expect_has "PR 步骤跑 agent:verify --affected" "$LOGS/i-ci.diff" "pnpm agent:verify --affected --base=\"\${{ steps.base.outputs.base }}\" --head=\"\${{ github.sha }}\""
expect_has "main/手动 步骤跑 pnpm agent:verify" "$LOGS/i-ci.diff" "+        run: pnpm agent:verify"
expect_has "全仓 verify 步骤仍在（nx run-many -t verify pack-check）" "$LOGS/i-ci.diff" "pnpm nx run-many -t verify pack-check"
expect_has "PR 全仓 affected 步骤仍在" "$LOGS/i-ci.diff" "pnpm nx affected -t verify pack-check"
( cd "$WORKTREE" && node -e '
const yaml = require("./node_modules/js-yaml");
const fs = require("fs");
const t = fs.readFileSync(".github/workflows/verify.yml", "utf8");
const doc = yaml.load(t);
const steps = doc.jobs.verify.steps;
const ids = steps.filter((s) => s.id).map((s) => s.id);
console.log("steps", steps.length);
console.log("ids", ids.join(","));
const used = [...new Set([...t.matchAll(/steps\.([A-Za-z0-9_-]+)\.outputs\.([A-Za-z0-9_-]+)/g)].map((m) => m[1] + "." + m[2]))];
for (const u of used) {
  const [id, out] = u.split(".");
  const step = steps.find((s) => s.id === id);
  console.log("use", u, "stepExists", !!step);
}
const agentPr = steps.find((s) => s.name === "Agent verify (PR, affected)");
const agentMain = steps.find((s) => s.name === "Agent verify (main / manual)");
console.log("agentPr", agentPr ? agentPr.if + " || " + agentPr.run : "MISSING");
console.log("agentMain", agentMain ? agentMain.if + " || " + agentMain.run : "MISSING");
' ) > "$LOGS/i-yaml.log" 2>&1
YAML_EC=$?
expect_exit "verify.yml 能被 js-yaml 解析" 0 "$YAML_EC"
expect_has "YAML 解析出的 step id 含 base" "$LOGS/i-yaml.log" "ids design-base,base"
expect_has "steps.base.outputs.base 对应的 step 存在" "$LOGS/i-yaml.log" "use base.base stepExists true"
expect_has "Agent verify (PR, affected) 存在且仅在 pull_request 跑" "$LOGS/i-yaml.log" "agentPr github.event_name == 'pull_request' || pnpm agent:verify --affected"
expect_has "Agent verify (main / manual) 存在且非 PR 跑" "$LOGS/i-yaml.log" "agentMain github.event_name != 'pull_request' || pnpm agent:verify"

# ── 9. 地界与基线文件未被 K7 改动 ──
section "12. 地界：K7 是否改过不该改的路径 / 基线文件"
( cd "$WORKTREE" && git diff --stat 4482d4e..HEAD -- tools/baseline tools/contract-guard tools/project.json tools/eslint.boundaries.config.mjs packages/devtools ) > "$LOGS/j-forbidden.diff" 2>&1
if [ -s "$LOGS/j-forbidden.diff" ]; then bad "K7 改到了地界外/基线路径（见 $LOGS/j-forbidden.diff）"; else ok "tools/baseline、tools/contract-guard、tools/project.json、devtools 在 4482d4e..HEAD 无改动"; fi
( cd "$WORKTREE" && git diff --name-only 4482d4e..HEAD ) > "$LOGS/j-changed-files.log" 2>&1
OUTSIDE="$(grep -vE '^(tools/agent/|docs/plan/worklog/k7/|package\.json$|\.github/workflows/)' "$LOGS/j-changed-files.log" || true)"
if [ -z "$OUTSIDE" ]; then ok "K7 的 diff 只在允许路径内（tools/agent/**、worklog、根 package.json、.github/workflows）"; else bad "K7 改到了允许路径之外: $OUTSIDE"; fi
if grep -q '^package.json$' "$LOGS/j-changed-files.log"; then
  PKG_DIFF="$(cd "$WORKTREE" && git diff 4482d4e..HEAD -- package.json | grep -E '^[+-] ' | grep -vE '^(\+\+\+|---)')"
  ADDED="$(printf '%s\n' "$PKG_DIFF" | grep -c '^+')"
  REMOVED="$(printf '%s\n' "$PKG_DIFF" | grep -c '^-')"
  if [ "$ADDED" = "3" ] && [ "$REMOVED" = "0" ]; then ok "根 package.json 只新增 3 条 scripts，未删改既有 scripts"; else bad "根 package.json 改动超出 3 条新增（+$ADDED / -$REMOVED）"; fi
fi
TRACKED_DIRTY="$(cd "$WORKTREE" && git status --porcelain --untracked-files=all | grep -vE 'docs/plan/checks/k7/' || true)"
if [ -z "$TRACKED_DIRTY" ]; then ok "工作树里除 docs/plan/checks/k7/ 外没有未提交改动"; else bad "工作树有非交付文件的未提交改动: $TRACKED_DIRTY"; fi

# ── 10. 假检查扫描 ──
section "13. 假检查扫描（tools/agent 的实现）"
( cd "$WORKTREE" && rg -n --no-heading '\|\|\s*true|process\.exit\(0\)|\bset \+e\b|\b902\b|\b439\b' tools/agent -g '*.mjs' ) > "$LOGS/k-fake-scan.log" 2>&1 || true
if [ -s "$LOGS/k-fake-scan.log" ]; then bad "tools/agent 的 .mjs 里出现可疑硬编码/吞错: $(cat "$LOGS/k-fake-scan.log")"; else ok "tools/agent 的 .mjs 里没有 || true / process.exit(0) / set +e / 硬编码 902 或 439"; fi
if rg -q 'baselineUpdateable' "$WORKTREE/tools/agent/lib/summary.mjs" && rg -q 'parseVerifyOutput' "$WORKTREE/tools/agent/lib/verify.mjs"; then ok "agent:verify 真的解析 nx 汇总（parseVerifyOutput + compareWithBaseline），不是只看退出码"; else bad "agent:verify 没在解析汇总"; fi
if rg -q 'tests\.skipped|counts\.skipped' "$WORKTREE/tools/agent/lib/summary.mjs"; then ok "skip/todo/cancelled 计入失败判定"; else bad "skip 未计入失败"; fi

# ── 11. --all-projects 与全仓范围 ──
section "14. --all-projects 与全仓范围"
( cd "$COPY1" && pnpm -s nx show projects --with-target verify ) > "$LOGS/l-projects-with-verify.log" 2>&1
PROJ_N="$(clean "$LOGS/l-projects-with-verify.log" | grep -cE '^[A-Za-z0-9_-]+$')"
echo "带 verify target 的项目数: $PROJ_N"
for p in devtools dsh-mobile-plugin dsh-mobile-app remote-engine protocol test-fixtures; do
  if has "$LOGS/l-projects-with-verify.log" "$p"; then ok "全仓 verify 覆盖 $p"; else bad "全仓 verify 列表缺 $p"; fi
done
# agent 项目也有 verify 目标：来自 tools/agent/package.json 的 "verify" script（Nx 自动推断），
# 与 README/PROGRESS 说的「target 故意不叫 verify，避免自己调自己」不符。
if has "$LOGS/l-projects-with-verify.log" "agent"; then
  ( cd "$COPY1" && pnpm -s nx show project agent --json ) > "$LOGS/l-agent-project.json" 2>&1
  if jq -e '.targets.verify.executor == "nx:run-script" and .targets.verify.options.script == "verify" and .targets.verify.cache == true' "$LOGS/l-agent-project.json" > /dev/null 2>&1; then
    gap "Nx 从 tools/agent/package.json 的 \"verify\": \"node cli.mjs verify\" 推断出 agent:verify 目标（nx:run-script）：根 pnpm verify / CI 余下 nx 步骤 / --all-projects 都会把 agent 自己再跑一遍；--all-projects 的 scope 含 agent 自己（见下），只因嵌套 cli 用默认八包才没无限递归——默认范围一旦改成全仓就会自调用成环"
  else
    note "agent 有 verify target，但不是预想的 nx:run-script/verify（看 $LOGS/l-agent-project.json）"
  fi
else
  note "nx show projects --with-target verify 列表里没有 agent"
fi
( cd "$COPY1" && pnpm -s nx run devtools:verify --outputStyle=static ) > "$LOGS/l-devtools-verify.log" 2>&1
D_EC=$?
expect_exit "副本里 devtools:verify（仓库根目录名断言）" 1 "$D_EC"
expect_has "断言失败信息是 root=... 目录名" "$LOGS/l-devtools-verify.log" "AssertionError"
expect_has "失败用例名：向上找到仓库根与关键目录" "$LOGS/l-devtools-verify.log" "从 packages/devtools/src 仍能向上找到仓库根与关键目录（双根）"

( cd "$COPY1/packages/remote-engine" && node --test test/*.test.cjs ) > "$LOGS/l-remote-engine.log" 2>&1
R_EC=$?
expect_exit "副本里 remote-engine tests（node --test）" 0 "$R_EC"
expect_has "remote-engine 有 8 条预存 skip（任何 checkout 都一样）" "$LOGS/l-remote-engine.log" "skipped 8"
note "remote-engine 的 8 条 skip 依赖仓库根 lib/shared（本仓不存在），主工作区同样 skip —— 所以 --all-projects 在任何 checkout 都会因 skipped>0 而红，不只 worktree"

( cd "$COPY1" && node tools/agent/cli.mjs verify --all-projects ) > "$LOGS/l-all-projects.log" 2>&1
ALL_EC=$?
expect_exit "副本里 agent:verify --all-projects" 1 "$ALL_EC"
expect_has "--all-projects 覆盖 15 个包" "$LOGS/l-all-projects.log" "15 个包"
expect_has "--all-projects 的 scope 里真的跑了 agent 自己（package agent tests=0）" "$LOGS/l-all-projects.log" "package      agent  — tests=0 · 基线无此包"
expect_has "--all-projects 报 devtools tests-failed" "$LOGS/l-all-projects.log" "[tests-failed] (nx-verify) devtools: 1 个测试失败"
expect_has "--all-projects 报 remote-engine tests-skipped" "$LOGS/l-all-projects.log" "[tests-skipped] (nx-verify) remote-engine: 8 个测试被 skip"
expect_has "--all-projects 报 dsh-mobile-plugin tests-failed（其 test:packages 含 devtools）" "$LOGS/l-all-projects.log" "[tests-failed] (nx-verify) dsh-mobile-plugin: 1 个测试失败"

# ── 12. 汇总与清理 ──
section "汇总"
echo "PASS=$PASS FAIL=$FAIL GAP=$GAPS NOTE=$NOTES"
echo "（GAP 是如实记录的缺口，不影响脚本退出码；FAIL>0 才退出 1）"
echo "临时目录: $RUN_DIR（KEEP_TMP=$KEEP_TMP）"
if [ "$KEEP_TMP" = "1" ]; then
  echo "保留临时目录：$RUN_DIR"
else
  rm -rf "$RUN_DIR"
  rmdir "$TMP_ROOT" 2>/dev/null || true
  echo "已删除临时目录：$RUN_DIR"
fi
echo "残留进程检查（只匹配本脚本会起的命令行）:"
pgrep -af 'tools/agent/cli.mjs|chk-k7/run-check|nx run-many -t verify' | grep -v 'pgrep -af' || echo "(无)"

if [ "$FAIL" -gt 0 ]; then exit 1; fi
exit 0
