#!/usr/bin/env bash
# ME4（记忆 · 收尾）独立检查 · 可复跑探测
#
# 用法：bash docs/plan/checks/me4/check/run-check.sh
# 有 FAIL 时 exit 1；NOTE 只是限定条件/待决，不判失败。
# 脚本先删掉自己的临时根再从头跑；成功结束时会删掉临时根。
#
# 地界：只写 docs/plan/checks/me4/** 与 /home/xirizhi/work/tmp/2026-12-23/chk-me4/**。
# 反转变异一律在 $CHK/copy 的 git archive 副本里做，不动工作树的开发文件。
set -uo pipefail

WORKTREE=/home/xirizhi/work/worktrees/dsh-plugins/me4
BASE=c41dd25
# ME4 合入态 = 2471548（ebcb277 merge ME4 + 8d34806 基线重录 9 项 1179 + 合入记录）。
# 注意：refactor/harness 之后已被 CR2 返修 / R1 继续推进，不能拿它当 ME4 的合入态。
MERGED_REF=2471548
CHK=/home/xirizhi/work/tmp/2026-12-23/chk-me4
ISO="$CHK/iso"
PORT=13232
DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js
CALLER_HOME="${HOME:-/home/xirizhi}"

# ── 隔离（无条件 export + 拒绝非隔离） ──────────────────────────────────────────
export HOME="$CHK/shell-home"
export DSH_HOME="$ISO/home"
case "$HOME" in
  /home/xirizhi/work/tmp/2026-12-23/chk-me4/*) ;;
  *) echo "REFUSE：HOME 不在隔离根下：$HOME"; exit 2 ;;
esac
case "$DSH_HOME" in
  /home/xirizhi/work/tmp/2026-12-23/chk-me4/iso/home) ;;
  *) echo "REFUSE：DSH_HOME 不是隔离目录：$DSH_HOME"; exit 2 ;;
esac
if [ "$PORT" != "13232" ]; then
  echo "REFUSE：本检查只允许用端口 13232（实际 $PORT）"
  exit 2
fi
if [ ! -d "$WORKTREE/.git" ] && [ ! -f "$WORKTREE/.git" ]; then
  echo "REFUSE：找不到工作树 $WORKTREE"
  exit 2
fi

PASS=0
FAIL=0
NOTE=0
ok() { PASS=$((PASS + 1)); printf 'PASS  %s\n' "$*"; }
no() { FAIL=$((FAIL + 1)); printf 'FAIL  %s\n' "$*"; }
note() { NOTE=$((NOTE + 1)); printf 'NOTE  %s\n' "$*"; }
section() { printf '\n== %s\n' "$*"; }
gitw() { git -C "$WORKTREE" "$@"; }

rm -rf "$CHK"
mkdir -p "$CHK/out" "$CHK/tmp" "$HOME" "$ISO/home" "$ISO/home-user"
export TMPDIR="$CHK/tmp"
cd "$WORKTREE" || exit 1

printf 'ME4 检查 · 工作树 %s · HEAD %s · 端口 %s · 隔离根 %s\n' \
  "$WORKTREE" "$(gitw rev-parse --short HEAD)" "$PORT" "$CHK"
printf 'HOME=%s  DSH_HOME=%s\n' "$HOME" "$DSH_HOME"

wait_port_free() {
  local i
  for i in $(seq 1 "${1:-180}"); do
    if ! ss -ltn 2>/dev/null | grep -q ":${PORT} "; then return 0; fi
    sleep 1
  done
  return 1
}

# ───────────────────────────── 1. 删包残留 ─────────────────────────────
section "1. 删包残留与现役引用"

if [ ! -e "$WORKTREE/packages/dsh-horon" ]; then
  ok "磁盘上不存在 packages/dsh-horon"
else
  no "磁盘上仍有 packages/dsh-horon"
fi

actual_pkgs=$(ls "$WORKTREE/packages" | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')
expected_pkgs="devtools dsh-harness dsh-mobile-plugin protocol remote-engine test-fixtures"
if [ "$actual_pkgs" = "$expected_pkgs" ]; then
  ok "ls packages/ = [$actual_pkgs]"
else
  no "ls packages/ 不符合预期：[$actual_pkgs]"
fi

residual_tracked=$(gitw ls-files | grep -i dsh-horon || true)
residual_outside=$(printf '%s\n' "$residual_tracked" | grep -v '^docs/plan/' || true)
if [ -z "$residual_outside" ]; then
  ok "git ls-files 的 dsh-horon 残留只在 docs/plan/**（$(printf '%s\n' "$residual_tracked" | grep -c . ) 个 worklog evidence 文件）"
  printf '      %s\n' $residual_tracked
else
  no "git ls-files 仍有 docs/plan 之外的 dsh-horon 路径：$residual_outside"
fi

# `packages/dsh-horon` 字面路径只允许出现在历史文档 / 出处注释 / 移动端测试夹具里
bad_path_refs=""
while IFS= read -r f; do
  [ -z "$f" ] && continue
  case "$f" in
    AGENTS.md|docs/mobile/architecture-review.md|tools/mobile/test/check-mobile-runtime.test.mjs) ;;
    modules/memory/*) ;;
    *) bad_path_refs="$bad_path_refs $f" ;;
  esac
done < <(gitw grep -l "packages/dsh-horon" -- . ':!docs/plan/**' || true)
if [ -z "$bad_path_refs" ]; then
  ok "packages/dsh-horon 字面路径仅剩历史文档/出处注释/移动端测试夹具"
else
  no "packages/dsh-horon 出现在不该出现的现役文件：$bad_path_refs"
fi

# modules/memory 里除了注释/README 没有旧包路径（可执行代码零依赖）
mem_code_refs=$(gitw grep -n "packages/dsh-horon" -- modules/memory | awk -F: '
  { f=$1; rest=substr($0, length($1)+length($2)+3);
    if (f ~ /README\.md$/) next;
    if (rest ~ /^[[:space:]]*(\*|\/\/|#|\/\*)/) next;
    print }')
if [ -z "$mem_code_refs" ]; then
  ok "modules/memory 没有可执行代码引用 packages/dsh-horon（只剩注释/README 出处）"
else
  no "modules/memory 仍有可执行代码里的旧包路径：$mem_code_refs"
fi

tool_path_refs=$(gitw grep -l "packages/dsh-horon" -- tools ':!tools/**/test/**' || true)
if [ -z "$tool_path_refs" ]; then
  ok "tools/**（除测试夹具）没有 packages/dsh-horon 路径"
else
  no "tools/** 仍有旧包路径：$tool_path_refs"
fi

wf_noncomment=$(gitw grep -n "dsh-horon" -- .github/workflows 2>/dev/null | grep -vE ':[0-9]+:[[:space:]]*#' || true)
if [ -z "$wf_noncomment" ]; then
  ok ".github/workflows 里的 dsh-horon 只剩注释（非注释命中 0）"
else
  no ".github/workflows 仍有非注释的 dsh-horon：$wf_noncomment"
fi

if ! grep -q "dsh-horon" "$WORKTREE/pnpm-lock.yaml"; then
  ok "pnpm-lock.yaml 无 dsh-horon importer"
else
  no "pnpm-lock.yaml 仍含 dsh-horon"
fi

# 旧包清单里 modules/memory 已自带的运行期资产：逐字节比对
asset_files=(
  console_api.py graph.py horon.lock.json requirements.lock.txt env.example
  horon-project/SKILL.md locale/en.json locale/zh.json "tag_plugins/记忆入库.py"
  web/index.html web/favicon.svg web/design-system.css web/app.css web/theme.js
  web/api.js web/app.js web/dom.js web/graph-view.js web/review-view.js web/dissection-view.js
)
same=0
diff_assets=""
for f in "${asset_files[@]}"; do
  a=$(gitw show "$BASE:packages/dsh-horon/$f" 2>/dev/null | sha256sum | cut -d' ' -f1)
  b=$(gitw show "HEAD:modules/memory/$f" 2>/dev/null | sha256sum | cut -d' ' -f1)
  if [ -n "$a" ] && [ "$a" = "$b" ]; then
    same=$((same + 1))
  else
    diff_assets="$diff_assets $f"
  fi
done
if [ "$same" -eq "${#asset_files[@]}" ]; then
  ok "modules/memory 自带旧包运行期资产逐字节相同（$same/${#asset_files[@]}）"
else
  no "运行期资产有差异/缺失：$diff_assets"
fi

# 冻结标识值之外，旧包名在非 docs/plan 下的命中文件分类（只打印，供人过目）
printf '  [refs] 非 docs/plan 且含 dsh-horon 的文件数：%s（冻结值/历史/出处/夹具）\n' \
  "$(gitw grep -l "dsh-horon" -- . ':!docs/plan/**' | wc -l)"

# 锁文件一致性（pnpm 的 store 在调用者 HOME；不是 DSH 进程，不受 DSH_HOME 隔离约束）
if ( env HOME="$CALLER_HOME" pnpm install --frozen-lockfile --offline ) > "$CHK/out/install.out" 2>&1; then
  ok "pnpm install --frozen-lockfile --offline exit 0（$(grep -a 'Done in' "$CHK/out/install.out" | tail -1)）"
else
  no "pnpm install --frozen-lockfile --offline 失败：$(tail -3 "$CHK/out/install.out" | tr '\n' ' ')"
fi

# 检查用副本（git archive 的 HEAD；逆变异都在这里做）
mkdir -p "$CHK/copy"
gitw archive HEAD | tar -x -C "$CHK/copy"
ln -sfn "$WORKTREE/node_modules" "$CHK/copy/node_modules"

# ───────────────────────────── 2. 契约守卫 ─────────────────────────────
section "2. 契约守卫（horon 条目 source 迁 modules/memory）"

if pnpm -s nx run contract-guard:verify --skip-nx-cache > "$CHK/out/contract-green.out" 2>&1; then
  if grep -aq "不可变 41 条（失败 0 条）" "$CHK/out/contract-green.out" && grep -aq "report.mjs: docs/contracts/external-identifiers.md 已同步" "$CHK/out/contract-green.out"; then
    ok "contract-guard:verify exit 0：不可变 41 条（失败 0 条）；report.mjs --check 与 identifiers.json 同步（41+11+8=60）"
  else
    no "contract-guard:verify exit 0，但输出缺关键行"
  fi
else
  no "contract-guard:verify 未通过：$(tail -5 "$CHK/out/contract-green.out" | tr '\n' ' ')"
fi

node - <<'JS' > "$CHK/out/contract-sources.out" 2>&1
const fs = require('fs')
const { execFileSync } = require('child_process')
const manifest = JSON.parse(fs.readFileSync('tools/contract-guard/identifiers.json', 'utf8'))
const base = JSON.parse(execFileSync('git', ['show', 'c41dd25:tools/contract-guard/identifiers.json'], { encoding: 'utf8' }))
let fieldChanges = 0
let sourceChanges = 0
let badImmutable = 0
let shownImmutable = 0
for (const group of ['immutable', 'mutable', 'm4Relocate']) {
  const byId = new Map(base[group].map((entry) => [entry.id, entry]))
  for (const entry of manifest[group]) {
    const before = byId.get(entry.id)
    if (!before) {
      console.log(`ADDED ${group} ${entry.id}`)
      fieldChanges += 1
      continue
    }
    for (const field of ['value', 'match', 'kind']) {
      if (entry[field] !== before[field]) {
        console.log(`CHANGED ${entry.id}.${field}: ${JSON.stringify(before[field])} -> ${JSON.stringify(entry[field])}`)
        fieldChanges += 1
      }
    }
    if (entry.source.file !== before.source.file || entry.source.line !== before.source.line) sourceChanges += 1
    if (/horon/.test(entry.id)) {
      const lines = fs.readFileSync(entry.source.file, 'utf8').split(/\r?\n/)
      const line = lines[entry.source.line - 1] ?? ''
      const matches = new RegExp(entry.match).test(line)
      const inModule = entry.source.file.startsWith('modules/memory/')
      console.log(
        `${group === 'immutable' ? 'IMMUTABLE' : group === 'mutable' ? 'MUTABLE' : 'M4'} ${entry.id} ` +
          `${entry.source.file}:${entry.source.line} lineMatchesMatch=${matches} inModulesMemory=${inModule} ` +
          `line=${JSON.stringify(line.trim())}`,
      )
      if (group === 'immutable') {
        shownImmutable += 1
        if (!matches || !inModule) badImmutable += 1
      }
    }
  }
}
console.log(`SUMMARY sourceMoved=${sourceChanges} value/match/kindChanged=${fieldChanges} immutableHoron=${shownImmutable} immutableProblems=${badImmutable}`)
process.exitCode = fieldChanges === 0 && badImmutable === 0 && shownImmutable === 11 ? 0 : 1
JS
sources_rc=$?
cat "$CHK/out/contract-sources.out"
if [ "$sources_rc" -eq 0 ] && grep -aq "SUMMARY sourceMoved=13 value/match/kindChanged=0 immutableHoron=11 immutableProblems=0" "$CHK/out/contract-sources.out"; then
  ok "13 条 horon source 都迁了（行号逐条核到声明行）；value/match/kind 相对 c41dd25 一字未变；11 条 immutable 全在 modules/memory"
else
  no "契约条目核对未达预期（退出码 $sources_rc）：$(grep -a SUMMARY "$CHK/out/contract-sources.out" || true)"
fi

# 说明：mutable 的 package.dsh-horon 指向 packages/dsh-harness/package.json:2（不在 modules/memory）
if grep -aq "MUTABLE package.dsh-horon packages/dsh-harness/package.json:2" "$CHK/out/contract-sources.out"; then
  note "mutable package.dsh-horon 的 source 在 packages/dsh-harness/package.json:2（其它已删包同口径），不在 modules/memory；声明行不含 dsh-horon（mutable 只报告、不判失败）"
fi

# 反向：改坏一条 horon match → 红；还原 → 绿（在副本里做）
cp "$CHK/copy/tools/contract-guard/identifiers.json" "$CHK/tmp/identifiers.bak"
CDIR="$CHK/copy" node - <<'JS'
const fs = require('fs')
const p = `${process.env.CDIR}/tools/contract-guard/identifiers.json`
const d = JSON.parse(fs.readFileSync(p, 'utf8'))
for (const entry of d.immutable) if (entry.id === 'route.horon.prefix') entry.match = '[\'"]/dsh-horon-v2[\'"]'
fs.writeFileSync(p, JSON.stringify(d, null, 2))
JS
( cd "$CHK/copy" && node tools/contract-guard/check.mjs ) > "$CHK/out/contract-red.out" 2>&1
red_rc=$?
if [ "$red_rc" -ne 0 ] && grep -aq "FAIL route.horon.prefix" "$CHK/out/contract-red.out" && grep -aq "不可变 41 条（失败 1 条）" "$CHK/out/contract-red.out"; then
  ok "反向红：改坏 route.horon.prefix 的 match → check.mjs exit $red_rc（不可变 41 条、失败 1 条）"
else
  no "反向红未出现（exit $red_rc）：$(grep -aE 'FAIL |不可变 41' "$CHK/out/contract-red.out" | tail -3 | tr '\n' ' ')"
fi
cp "$CHK/tmp/identifiers.bak" "$CHK/copy/tools/contract-guard/identifiers.json"
if ( cd "$CHK/copy" && node tools/contract-guard/check.mjs ) > /dev/null 2>&1; then
  ok "反向绿：还原 identifiers.json 后 check.mjs exit 0"
else
  no "还原后 check.mjs 仍失败"
fi

# 反向：手改生成报告 → report.mjs --check 红；还原 → 绿
cp "$CHK/copy/docs/contracts/external-identifiers.md" "$CHK/tmp/report.bak"
sed -i 's/| 3 | `\/dsh-horon`/| 3 | `\/dsh-horon-HANDEDIT`/' "$CHK/copy/docs/contracts/external-identifiers.md"
if ( cd "$CHK/copy" && node tools/contract-guard/report.mjs --check ) > "$CHK/out/report-drift.out" 2>&1; then
  no "手改 external-identifiers.md 后 report.mjs --check 仍通过"
else
  ok "report.mjs --check 能发现 md 被手改（exit 非 0）"
fi
cp "$CHK/tmp/report.bak" "$CHK/copy/docs/contracts/external-identifiers.md"
if ( cd "$CHK/copy" && node tools/contract-guard/report.mjs --check ) > /dev/null 2>&1; then
  ok "还原后 report.mjs --check exit 0"
else
  no "还原后 report.mjs --check 仍失败"
fi

# ───────────────────────────── 3. 两处既有红 ─────────────────────────────
section "3. 两处既有红修复（tools:test 22 / tools/design/test 104）"

if pnpm -s nx run tools:test --skip-nx-cache > "$CHK/out/tools-test.out" 2>&1; then
  if grep -aq "ℹ tests 22" "$CHK/out/tools-test.out" && grep -aq "ℹ fail 0" "$CHK/out/tools-test.out"; then
    ok "pnpm -s nx run tools:test → tests 22 / fail 0 / exit 0"
  else
    no "tools:test exit 0 但计数不是 22/0：$(grep -aE 'ℹ tests |ℹ fail ' "$CHK/out/tools-test.out" | tr '\n' ' ')"
  fi
else
  no "tools:test 未通过：$(tail -4 "$CHK/out/tools-test.out" | tr '\n' ' ')"
fi

if node --test tools/design/test > "$CHK/out/design-test.out" 2>&1; then
  if grep -aq "ℹ tests 104" "$CHK/out/design-test.out" && grep -aq "ℹ fail 0" "$CHK/out/design-test.out"; then
    ok "node --test tools/design/test → tests 104 / fail 0 / exit 0"
  else
    no "design/test exit 0 但计数不是 104/0"
  fi
else
  no "node --test tools/design/test 未通过：$(tail -4 "$CHK/out/design-test.out" | tr '\n' ' ')"
fi

# 3.1 两处在合并态 c41dd25 确实是红的（旧版测试跑在当前仓库上）
cp "$CHK/copy/tools/generators/test/generators.test.mjs" "$CHK/tmp/gen-head.bak"
cp "$CHK/copy/tools/design/test/extract.test.mjs" "$CHK/tmp/extract-head.bak"
gitw show "$BASE:tools/generators/test/generators.test.mjs" > "$CHK/copy/tools/generators/test/generators.test.mjs"
gitw show "$BASE:tools/design/test/extract.test.mjs" > "$CHK/copy/tools/design/test/extract.test.mjs"
( cd "$CHK/copy" && node --test tools/generators/test/generators.test.mjs ) > "$CHK/out/old-generators.out" 2>&1
old_gen_rc=$?
if [ "$old_gen_rc" -ne 0 ] && grep -aq "夹具模块 modules/memory 的页面 key 应是 harness-" "$CHK/out/old-generators.out"; then
  ok "旧版 generators 测试在当前仓库上红（exit $old_gen_rc，夹具前提不成立）"
else
  no "旧版 generators 测试没有红（exit $old_gen_rc）"
fi
( cd "$CHK/copy" && node --test tools/design/test/extract.test.mjs ) > "$CHK/out/old-extract.out" 2>&1
old_extract_rc=$?
if [ "$old_extract_rc" -ne 0 ] && grep -aq "discover: the workspace frontend set" "$CHK/out/old-extract.out"; then
  ok "旧版 discover 快照在当前仓库上红（exit $old_extract_rc）"
else
  no "旧版 discover 快照没有红（exit $old_extract_rc）"
fi
cp "$CHK/tmp/gen-head.bak" "$CHK/copy/tools/generators/test/generators.test.mjs"
cp "$CHK/tmp/extract-head.bak" "$CHK/copy/tools/design/test/extract.test.mjs"

# 3.2 生成器「撞车」断言真在钉哪一支：A 删组件文件撞车 → 红；B 删页面 key 撞车 → 仍绿（覆盖缺口）
cp "$CHK/copy/tools/generators/add-page/index.mjs" "$CHK/tmp/addpage.bak"
TARGET="$CHK/copy/tools/generators/add-page/index.mjs" node - <<'JS'
const fs = require('fs')
const p = process.env.TARGET
let s = fs.readFileSync(p, 'utf8')
const needle = '  if (tree.exists(`modules/${moduleId}/${component}`)) clashes.push(`组件文件 ${component} 已存在`)\n'
if (!s.includes(needle)) { console.error('needle A not found'); process.exit(2) }
fs.writeFileSync(p, s.replace(needle, ''))
JS
( cd "$CHK/copy" && node --test tools/generators/test/generators.test.mjs ) > "$CHK/out/gen-mut-a.out" 2>&1
mut_a_rc=$?
if [ "$mut_a_rc" -ne 0 ]; then
  ok "生成器变异 A：删掉「组件文件已存在」撞车分支 → 测试红（exit $mut_a_rc），新断言确实在钉该分支"
else
  no "生成器变异 A 未红：组件撞车分支好像没被测到"
fi
cp "$CHK/tmp/addpage.bak" "$CHK/copy/tools/generators/add-page/index.mjs"
TARGET="$CHK/copy/tools/generators/add-page/index.mjs" node - <<'JS'
const fs = require('fs')
const p = process.env.TARGET
let s = fs.readFileSync(p, 'utf8')
const needle = '  if (usage.pageKeys.has(pageKey)) clashes.push(`页面 key ${pageKey} 已被占用`)\n'
if (!s.includes(needle)) { console.error('needle B not found'); process.exit(2) }
fs.writeFileSync(p, s.replace(needle, ''))
JS
( cd "$CHK/copy" && node --test tools/generators/test/generators.test.mjs ) > "$CHK/out/gen-mut-b.out" 2>&1
mut_b_rc=$?
cp "$CHK/tmp/addpage.bak" "$CHK/copy/tools/generators/add-page/index.mjs"
if [ "$mut_b_rc" -eq 0 ]; then
  note "生成器变异 B：删掉「页面 key 撞车」分支后测试仍绿 → 页面 key 撞名这一支已无覆盖（BLOCKED 1 已披露；要恢复需主会话定生成器读假 tree 或改 key 规则）"
else
  ok "生成器变异 B：删掉页面 key 撞车分支 → 测试红（exit $mut_b_rc），该支仍有覆盖"
fi

# 当前真实仓库里已没有 harness-* 页面 key（新页面 key 形如 harness-<page-id>，因而撞不上）
node - <<'JS' > "$CHK/out/page-keys.out" 2>&1
const fs = require('fs')
const keys = []
for (const d of fs.readdirSync('modules')) {
  const f = `modules/${d}/module.json`
  if (!fs.existsSync(f)) continue
  for (const p of JSON.parse(fs.readFileSync(f, 'utf8')).pages ?? []) keys.push(p.key)
}
const harnessKeys = keys.filter((k) => k.startsWith('harness-'))
console.log(`pageKeys=${keys.length} harnessPrefixed=${harnessKeys.length} keys=${keys.join(',')}`)
process.exitCode = harnessKeys.length === 0 ? 0 : 1
JS
if [ $? -eq 0 ]; then
  ok "现役 12 个页面 key 没有 harness-*（新页面 key=harness-<page-id>，故页面 key 撞名分支确实构造不出来）"
else
  note "现役模块里出现了 harness-* 页面 key，页面 key 撞名分支现在可构造"
fi

# 3.3 设计快照：精确 deepEqual、127 项、无旧包；加一项假条目 → 红
node - <<'JS' > "$CHK/out/snapshot.out" 2>&1
const fs = require('fs')
const s = fs.readFileSync('tools/design/test/extract.test.mjs', 'utf8')
const m = s.match(/test\('discover: the workspace frontend set'[\s\S]*?assert\.deepEqual\(files, \[([\s\S]*?)\]\)/)
if (!m) { console.error('snapshot assertion not found'); process.exit(2) }
const files = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1])
console.log(`files=${files.length} oldPackage=${files.filter((f) => f.startsWith('packages/dsh-horon')).length}`)
process.exitCode = files.length === 127 && files.every((f) => !f.startsWith('packages/dsh-horon')) ? 0 : 1
JS
if [ $? -eq 0 ]; then
  ok "design discover 快照：127 项精确 deepEqual、不含 packages/dsh-horon（$(cat "$CHK/out/snapshot.out")）"
else
  no "快照计数/内容不符合预期：$(cat "$CHK/out/snapshot.out")"
fi
cp "$CHK/copy/tools/design/test/extract.test.mjs" "$CHK/tmp/extract-tamper.bak"
sed -i 's|    "modules/memory/src/client/ConsolePage.tsx",|    "modules/memory/src/client/ConsolePage.tsx",\n    "modules/memory/src/client/Ghost.tsx",|' "$CHK/copy/tools/design/test/extract.test.mjs"
( cd "$CHK/copy" && node --test tools/design/test/extract.test.mjs ) > "$CHK/out/extract-tamper.out" 2>&1
tamper_rc=$?
cp "$CHK/tmp/extract-tamper.bak" "$CHK/copy/tools/design/test/extract.test.mjs"
if [ "$tamper_rc" -ne 0 ]; then
  ok "设计快照变异：加一条假文件 → extract 测试红（exit $tamper_rc），快照不是宽松断言"
else
  no "设计快照变异未红"
fi

# 3.4 旧包 test/host-smoke.mjs 的覆盖去向（删包后哪些断言没有对应测试）
smoke_asserts=$(gitw show "$BASE:packages/dsh-horon/test/host-smoke.mjs" | grep -c 'assert\.' || true)
old_verify_smoke=$(gitw show "$BASE:packages/dsh-horon/scripts/verify.mjs" | grep -c 'host-smoke' || true)
skill_hits=$(grep -rnE 'skills: true|provider\.(list|get)|renderHoronSkill|registerSkills|horonSkillFile' modules/memory/test 2>/dev/null || true)
if [ -n "$skill_hits" ]; then
  ok "modules/memory/test 已覆盖 skills provider / skill 渲染（$(printf '%s\n' "$skill_hits" | grep -c . ) 处命中）"
else
  note "覆盖空白：旧包 test/host-smoke.mjs（$smoke_asserts 条 assert；旧 scripts/verify.mjs 里 $old_verify_smoke 处调用会跑它）随 ME4 删包消失；其中 skills provider / skill 正文渲染在 modules/memory/test 无任何覆盖（skills: true / provider.list/get / renderHoronSkill / registerSkills / horonSkillFile 全 0 命中；测试统一传 skills:false，生产默认 config.ts:86 skills=true）。ME1 CHECK §1.4 已指出；ME4 BLOCKED 未登记"
fi

# 3.5 ME3 CHECK 建议 2 的收尾情况
if grep -aq 'graph: (session)' modules/memory/src/client/kit/console-api.ts && \
   [ -z "$(grep -rnE 'consoleApi\.(graph|concept)\b' modules/memory/src --include='*.ts' --include='*.tsx' | grep -v 'kit/console-api.ts' || true)" ]; then
  note "ME3 CHECK 建议 2 未收尾：consoleApi.graph()/concept() 仍是模块内零调用死代码；worklog/me3/RESULT.md:144「旧 web 视图也没调用」与旧 graph-view.js:412 的 api.graph(...) 不符（建议原文写「删旧包（ME4）前」处理）"
fi

# 3.6 旧包非测试文件去向
note "旧包非测试文件未搬清单：icon.svg（./icon 导出）、docs/deployment.md、market/dsh-horon.json、scripts/{verify,market-entry,sync-design-system}.mjs；现役 grep 只命中注释/README；assemble.mjs 的发布组装缺口见 BLOCKED 3"

# ───────────────────────────── 4. 基线 / 门禁 / 发版 ─────────────────────────────
section "4. 基线、九项 verify、agent:verify、其它门禁与 release.yml"

if NODE_ENV=test pnpm -s nx run-many -t verify \
  -p kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials \
  --skip-nx-cache --outputStyle=static > "$CHK/out/verify-9.out" 2>&1; then
  ok "九项 verify 一条命令 exit 0"
else
  no "九项 verify 未通过：$(tail -5 "$CHK/out/verify-9.out" | tr '\n' ' ')"
fi

OUT_FILE="$CHK/out/verify-9.out" PARSED_FILE="$CHK/out/verify-9.json" node - <<'JS'
const fs = require('fs')
const raw = fs.readFileSync(process.env.OUT_FILE, 'utf8').replace(/\u001b\[[0-9;]*m/g, '')
const ALLOWED = new Set([
  'kernel', 'dsh-harness', 'ui', 'mod-shell', 'mod-context-domains',
  'mod-archify', 'mod-distribution', 'mod-memory', 'mod-credentials',
])
const per = {}
let cur = null
for (const line of raw.split(/\r?\n/)) {
  const h = /^> nx run ([^:\s]+):(\S+)\s*$/.exec(line)
  if (h) {
    if (!ALLOWED.has(h[1])) { cur = null; continue }
    cur = (per[h[1]] ??= { tests: 0, passed: 0, failed: 0, skipped: 0 })
    continue
  }
  if (!cur) continue
  let m
  if ((m = /^ℹ tests (\d+)/.exec(line))) { cur.tests += Number(m[1]); continue }
  if ((m = /^ℹ pass (\d+)/.exec(line))) { cur.passed += Number(m[1]); continue }
  if ((m = /^ℹ fail (\d+)/.exec(line))) { cur.failed += Number(m[1]); continue }
  if ((m = /^ℹ skipped (\d+)/.exec(line))) { cur.skipped += Number(m[1]); continue }
  if ((m = /Tests\s+(\d+) passed/i.exec(line))) { cur.tests += Number(m[1]); cur.passed += Number(m[1]); continue }
}
fs.writeFileSync(process.env.PARSED_FILE, JSON.stringify(per, null, 2))
for (const [name, c] of Object.entries(per)) console.log(`${name} tests=${c.tests} pass=${c.passed} fail=${c.failed} skip=${c.skipped}`)
JS
if [ -f "$CHK/out/verify-9.json" ]; then
  cat "$CHK/out/verify-9.json" | node -e "
    const fs=require('fs'); const cur=JSON.parse(fs.readFileSync(0,'utf8'));
    const rec=fs.readFileSync('tools/baseline/record.mjs','utf8');
    const block=/const EXPECTED = \{([\s\S]*?)\n\}/.exec(rec)[1];
    const exp={}; for(const m of block.matchAll(/(?:'([^']+)'|([A-Za-z][\w-]*))\s*:\s*(\d+)/g)) exp[m[1]||m[2]]=+m[3];
    let bad=0; let total=0;
    for(const [name,n] of Object.entries(exp)) {
      const c=cur[name];
      if(!c || c.tests!==n || c.passed!==n || c.failed!==0 || c.skipped!==0) { bad++; console.log('MISMATCH', name, JSON.stringify(c), 'expected', n) }
      total += c ? c.tests : 0;
    }
    for(const name of Object.keys(cur)) if(!(name in exp)) { bad++; console.log('EXTRA', name) }
    console.log('perPackage=true total='+total+' expected='+Object.values(exp).reduce((a,b)=>a+b,0)+' mismatches='+bad);
    process.exitCode = (bad===0 && total===1179) ? 0 : 1
  " > "$CHK/out/verify-9-check.out" 2>&1
  if [ $? -eq 0 ]; then
    ok "九项计数逐包对齐 record.mjs，合计 1179（$(tail -1 "$CHK/out/verify-9-check.out")）"
  else
    no "九项计数与基线不符：$(cat "$CHK/out/verify-9-check.out" | tr '\n' ' ')"
  fi
fi

# record.mjs 与合入态 verify-baseline.json 一致
node - <<'JS' > "$CHK/out/baseline-consistency.out" 2>&1
const fs = require('fs')
const { execFileSync } = require('child_process')
const record = fs.readFileSync('tools/baseline/record.mjs', 'utf8')
const pkgBlock = /const PACKAGES = \[([\s\S]*?)\n\]/.exec(record)[1]
const packages = [...pkgBlock.matchAll(/'([^']+)'/g)].map((m) => m[1])
const expBlock = /const EXPECTED = \{([\s\S]*?)\n\}/.exec(record)[1]
const expected = {}
for (const m of expBlock.matchAll(/(?:'([^']+)'|([A-Za-z][\w-]*))\s*:\s*(\d+)/g)) expected[m[1] || m[2]] = Number(m[3])
const merged = JSON.parse(execFileSync('git', ['show', '2471548:tools/baseline/verify-baseline.json'], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }))
const wantCommand = `pnpm -s nx run-many -t verify -p ${packages.join(',')} --outputStyle=static`
const problems = []
if (JSON.stringify(packages) !== JSON.stringify(Object.keys(merged.expectedPerPackage))) problems.push('packageOrder')
if (JSON.stringify(expected) !== JSON.stringify(merged.expectedPerPackage)) problems.push('expectedPerPackage')
if (merged.totals.tests !== 1179 || merged.totals.passed !== 1179 || merged.totals.failed !== 0 || merged.totals.skipped !== 0) problems.push('totals')
if (merged.expectedBaseline.tests !== 1179 || merged.expectedBaseline.passed !== 1179) problems.push('expectedBaseline')
if (merged.commands.verify !== wantCommand) problems.push('command')
if (JSON.stringify(merged.packages.map((p) => p.name)) !== JSON.stringify(packages)) problems.push('packagesArray')
if (JSON.stringify(merged).includes('dsh-horon')) problems.push('dsh-horon-left')
const sum = Object.values(expected).reduce((a, b) => a + b, 0)
console.log(`record packages=${packages.length} sum=${sum} command=${wantCommand}`)
console.log(`merged totals=${JSON.stringify(merged.totals)} expectedBaseline=${JSON.stringify(merged.expectedBaseline)}`)
console.log(`problems=${problems.join(',') || 'none'}`)
process.exitCode = problems.length === 0 ? 0 : 1
JS
if [ $? -eq 0 ]; then
  ok "record.mjs 9 项 1179 与 ME4 合入态 2471548 的 verify-baseline.json 逐项一致（$(tail -1 "$CHK/out/baseline-consistency.out")）"
else
  no "record.mjs 与合入态基线不一致：$(cat "$CHK/out/baseline-consistency.out" | tr '\n' ' ')"
fi
if gitw diff --quiet "$BASE"..HEAD -- tools/baseline/verify-baseline.json; then
  note "wp/me4 工作树里 verify-baseline.json 仍是 10 包 1539（未动，任务书要求留主会话重录）；ME4 合入态 2471548 已重录为 9 项 1179"
else
  no "wp/me4 改了 verify-baseline.json（任务书要求本轮不重录）"
fi
if [ "$(gitw rev-parse refactor/harness)" != "$(gitw rev-parse "$MERGED_REF")" ]; then
  cur_totals=$(gitw show "refactor/harness:tools/baseline/verify-baseline.json" 2>/dev/null | grep -A4 '"totals"' | grep '"tests"' | head -1 | tr -d ' ,')
  note "refactor/harness 已前进到 $(gitw rev-parse --short refactor/harness)（不再是 ME4 合入态；当前基线 totals $cur_totals，是之后 CR2 返修/R1 的）。本脚本按 ME4 合入态 $MERGED_REF（9 项 1179）复现"
fi

# agent:verify（在 refactor/harness 的副本里跑，基线与合入态一致）
mkdir -p "$CHK/merged"
gitw archive "$MERGED_REF" | tar -x -C "$CHK/merged"
ln -sfn "$WORKTREE/node_modules" "$CHK/merged/node_modules"
for d in libs/dsh-api modules/archify; do
  ln -sfn "$WORKTREE/$d/node_modules" "$CHK/merged/$d/node_modules"
done
( cd "$CHK/merged" && node tools/agent/cli.mjs verify --json ) > "$CHK/out/agent-verify-merged.json" 2> "$CHK/out/agent-verify-merged.err"
agent_rc=$?
if [ "$agent_rc" -eq 0 ]; then
  OUT_FILE="$CHK/out/agent-verify-merged.json" node - <<'JS' > "$CHK/out/agent-verify-summary.out" 2>&1
const fs = require('fs')
const r = JSON.parse(fs.readFileSync(process.env.OUT_FILE, 'utf8'))
const gates = r.items.filter((i) => i.kind === 'gate')
const pkgs = r.items.filter((i) => i.kind === 'package')
console.log(`ok=${r.ok} summary=${r.summary}`)
console.log(`gates=${gates.map((g) => `${g.name}:${g.status}`).join(',')}`)
console.log(`packages=${pkgs.map((p) => `${p.name}:${p.status}:${p.detail}`).join(' | ')}`)
console.log(`errors=${r.errors.length}`)
process.exitCode = r.ok === true && String(r.summary).includes('1179')
  && gates.length === 7 && gates.every((g) => g.status === 'ok')
  && pkgs.length === 9 && pkgs.every((p) => p.status === 'ok')
  && r.errors.length === 0 ? 0 : 1
JS
  if [ $? -eq 0 ]; then
    ok "ME4 合入态 $MERGED_REF 副本 pnpm agent:verify → 7/7 道门禁 ok、9 包 1179 全部与基线一致（$(head -1 "$CHK/out/agent-verify-summary.out")）"
  else
    no "agent:verify 结果不符：$(cat "$CHK/out/agent-verify-summary.out" | tr '\n' ' ')"
  fi
else
  no "agent:verify exit $agent_rc：$(tail -4 "$CHK/out/agent-verify-merged.err" | tr '\n' ' ')"
fi

# 其它门禁（一次跑，逐条记录）
run_gate() {
  local label=$1
  shift
  if "$@" > "$CHK/out/gate-$(printf '%s' "$label" | tr ' /:' '___').out" 2>&1; then
    ok "门禁通过：$label"
  else
    local f="$CHK/out/gate-$(printf '%s' "$label" | tr ' /:' '___').out"
    no "门禁失败：$label —— $(tail -3 "$f" | tr '\n' ' ')"
  fi
}
run_gate "dsh-harness:manifest:check" pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
run_gate "eslint modules" pnpm exec eslint --no-error-on-unmatched-pattern modules
run_gate "workspace-tools:deps" pnpm -s nx run workspace-tools:deps --skip-nx-cache
run_gate "design lint --all --fail" node tools/design/cli.mjs lint --all --fail
run_gate "design baseline --check" node tools/design/cli.mjs baseline --check
run_gate "design tokens audit" node tools/design/tokens.mjs audit
run_gate "design install-targets --check" node tools/design/install-targets.mjs --check
run_gate "workspace-tools:dsh-compat" pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache
run_gate "workspace-tools:mobile-runtime" pnpm -s nx run workspace-tools:mobile-runtime --skip-nx-cache
run_gate "dsh-api inventory --check" node libs/dsh-api/scripts/inventory.mjs --check
run_gate "agent:test" pnpm -s nx run agent:test --skip-nx-cache

# release.yml：YAML 可解析、step 数、dsh-harness 发版路径、TODO 缺口
node - <<'JS' > "$CHK/out/release-parse.out" 2>&1
const yaml = require('yaml')
const fs = require('fs')
const { execFileSync } = require('child_process')
const baseText = execFileSync('git', ['show', 'c41dd25:.github/workflows/release.yml'], { encoding: 'utf8' })
const headText = fs.readFileSync('.github/workflows/release.yml', 'utf8')
const base = yaml.parse(baseText)
const head = yaml.parse(headText)
const baseSteps = base.jobs.release.steps
const headSteps = head.jobs.release.steps
const names = headSteps.map((s) => s.name || s.uses)
const problems = []
if (baseSteps.length !== 19) problems.push(`baseSteps=${baseSteps.length}`)
if (headSteps.length !== 16) problems.push(`headSteps=${headSteps.length}`)
for (const gone of ['Read pinned Horon source (dsh-horon)', 'Generate package inputs (dsh-horon skills + source)']) {
  if (names.includes(gone)) problems.push(`still-has:${gone}`)
}
for (const want of [
  'Verify',
  'Pack',
  'Create versioned GitHub Release',
  'Update stable alias release',
  'Verify the stable download URL',
]) {
  if (!names.includes(want)) problems.push(`missing:${want}`)
}
if (/steps\.dep\b/.test(headText)) problems.push('dangling-steps.dep-reference')
if (/packages\/dsh-horon/.test(headText)) problems.push('packages/dsh-horon-left')
console.log(`parsed=true baseSteps=${baseSteps.length} headSteps=${headSteps.length}`)
console.log(`steps=${names.join(' | ')}`)
console.log(`markers=${problems.join(',') || 'none'}`)
process.exitCode = problems.length === 0 ? 0 : 1
JS
if [ $? -eq 0 ]; then
  ok "release.yml YAML 可解析；19 → 16 个 step；dsh-horon 专属两步已删；dsh-harness 的 verify→pack→版本化 Release→latest 别名→URL 自检路径齐全；无 steps.dep 悬挂引用"
else
  no "release.yml 结构不符：$(cat "$CHK/out/release-parse.out" | tr '\n' ' ')"
fi
if node tools/release-meta.mjs dsh-harness-v0.0.0 > "$CHK/out/release-meta-harness.out" 2>&1; then
  ok "release-meta 仍能解析 dsh-harness 标签（$(tr '\n' ' ' < "$CHK/out/release-meta-harness.out")）"
else
  no "release-meta 解析 dsh-harness 标签失败"
fi
if node tools/release-meta.mjs dsh-horon-v1.8.0 > "$CHK/out/release-meta-horon.out" 2>&1; then
  no "旧的 dsh-horon-v1.8.0 标签仍能解析（旧包应已不存在）"
else
  ok "release-meta 拒绝旧包标签 dsh-horon-v1.8.0（packages/dsh-horon 不存在）"
fi

# 缺口（按用户已定「不做市场条目、只走 GitHub Release」）
if grep -aq "Publish to npm (optional)" .github/workflows/release.yml; then
  note "发版缺口：release.yml 仍保留可选 npm 发布（Publish to npm (optional)，HAS_NPM_TOKEN 条件；TODO(ME4) 待主会话确认是否彻底删掉）"
fi
if grep -aq "TODO(ME4)" .github/workflows/release.yml; then
  note "发版缺口：release.yml 有 $(grep -ac 'TODO(ME4)' .github/workflows/release.yml) 处 TODO(ME4)——horon-src/ + skills/ 组装未搬（dsh-harness files 仅 lib/dist/cordis.patch.yml/README.md；assemble.mjs 随旧包删除）"
fi
if grep -aq "Publish to npm" README.md || grep -aq "NPM_TOKEN" README.md; then
  note "文档残留：README.md 仍有 NPM_TOKEN / npm publish 旧说法（含 :172「需配 NPM_TOKEN 才能自动 npm publish；dsh-plugin topic 供插件市场校验」与 :45-48 仍教写 docs/market/*.yml），与「不做市场条目、只走 GitHub Release」相左"
fi
if gitw ls-files | grep -q "packages/dsh-mobile-plugin/docs/market/"; then
  note "市场条目残留：packages/dsh-mobile-plugin/docs/market/guicaiyue__...yml 与 verify.yml 的 Extension market manifest guard 仍在（不在 ME4 可写清单；与 AGENTS「不再维护市场条目」措辞相左）"
fi

# ───────────────────────────── 5. 隔离 DSH：K13 与 check-isolated ─────────────────────────────
section "5. 隔离 DSH 复现（端口 $PORT，K13 17 条 / check-isolated 50 PASS）"

run_k13() {
  ( cd "$WORKTREE/packages/dsh-harness" && \
    env DSH_HOME="$ISO/home" HOME="$ISO/home-user" K13_PORT="$PORT" K13_ISO_ROOT="$ISO" \
      K13_DSH_BIN="$DSH_BIN" pnpm exec playwright test ) > "$CHK/out/k13.out" 2>&1
}
k13_rc=1
for attempt in 1 2 3; do
  if ! wait_port_free 180; then
    note "端口 $PORT 被其它会话占用（等待 180s 未释放），本轮跳过 K13"
    k13_rc=99
    break
  fi
  run_k13
  k13_rc=$?
  if [ "$k13_rc" -eq 0 ]; then break; fi
  if grep -aq "已被占用\|已被别的进程" "$CHK/out/k13.out"; then
    printf '  端口 %s 被别的会话抢占，10s 后重试 K13（第 %s/3 次）\n' "$PORT" "$attempt"
    sleep 10
    continue
  fi
  break
done
if [ "$k13_rc" -eq 0 ]; then
  if grep -aq "17 passed" "$CHK/out/k13.out" && grep -aq "端口 $PORT 空闲" "$CHK/out/k13.out"; then
    ok "K13：17 passed，且清理后端口 $PORT 空闲、iso 临时目录已删（$(grep -a '17 passed' "$CHK/out/k13.out" | tail -1)）"
  else
    no "K13 exit 0 但输出缺 17 passed/端口空闲"
  fi
else
  if [ "$k13_rc" -ne 99 ]; then
    no "K13 未通过（exit $k13_rc）：$(tail -5 "$CHK/out/k13.out" | tr '\n' ' ')"
  fi
fi

run_check_isolated() {
  ( cd "$WORKTREE" && \
    env DSH_HOME="$ISO/home" HOME="$ISO/home-user" HARNESS_CHECK_PORT="$PORT" HARNESS_CHECK_ISO_ROOT="$ISO" \
      node tools/harness-manifest/check-isolated.mjs ) > "$CHK/out/check-isolated.out" 2>&1
}
ci_rc=1
for attempt in 1 2 3; do
  if ! wait_port_free 180; then
    note "端口 $PORT 被其它会话占用（等待 180s 未释放），本轮跳过 check-isolated"
    ci_rc=99
    break
  fi
  run_check_isolated
  ci_rc=$?
  if [ "$ci_rc" -eq 0 ]; then break; fi
  if grep -aq "已被占用\|已被别的进程" "$CHK/out/check-isolated.out"; then
    printf '  端口 %s 被别的会话抢占，10s 后重试 check-isolated（第 %s/3 次）\n' "$PORT" "$attempt"
    sleep 10
    continue
  fi
  break
done
if [ "$ci_rc" -eq 0 ]; then
  if grep -aq "结果：50 PASS / 0 FAIL" "$CHK/out/check-isolated.out" && grep -aq "残留进程（$PORT）：无" "$CHK/out/check-isolated.out"; then
    ok "check-isolated：50 PASS / 0 FAIL，端口 $PORT 释放、无残留进程"
  else
    no "check-isolated exit 0 但输出不是 50 PASS/无残留"
  fi
else
  if [ "$ci_rc" -ne 99 ]; then
    no "check-isolated 未通过（exit $ci_rc）：$(tail -5 "$CHK/out/check-isolated.out" | tr '\n' ' ')"
  fi
fi

# ───────────────────────────── 6. 地界、残留与报告一致性 ─────────────────────────────
section "6. 地界、工作树与报告一致性"

status_noncheck=$(gitw status --porcelain | grep -v '^?? docs/plan/checks/me4/' || true)
if [ -z "$status_noncheck" ]; then
  ok "工作树干净（git status --porcelain 除本检查的 docs/plan/checks/me4/ 外为空）"
else
  no "工作树有非检查改动：$status_noncheck"
fi

if [ -z "$(gitw diff --name-only "$BASE"..HEAD -- modules/memory)" ]; then
  ok "modules/memory 在本轮零改动（任务书「只读优先」）"
else
  no "modules/memory 被改：$(gitw diff --name-only "$BASE"..HEAD -- modules/memory | tr '\n' ' ')"
fi

extra=" "
implied=" "
while read -r status path; do
  [ -z "${status:-}" ] && continue
  if [ "$status" = "D" ] && [ "${path#packages/dsh-horon/}" != "$path" ]; then
    continue
  fi
  case "$path" in
    tools/contract-guard/*|tools/baseline/record.mjs|tools/baseline/README.md|tools/design/*|\
    tools/agent/README.md|tools/harness-manifest/*|tools/mobile/*|.github/workflows/*|\
    libs/kernel/README.md|libs/ui/README.md|docs/dsh-0.3-compat.md|CODEOWNERS|README.md|AGENTS.md|\
    packages/dsh-harness/README.md|packages/dsh-harness/tests/pages/*|modules/memory/*|pnpm-lock.yaml|\
    docs/plan/worklog/me4/*)
      ;;
    docs/contracts/external-identifiers.md|libs/dsh-api/api-inventory.json|libs/dsh-api/dsh-api.md)
      implied="$implied $path" ;;
    *)
      extra="$extra$path " ;;
  esac
done < <(gitw -c core.quotepath=false diff --name-status "$BASE"..HEAD)
extra_trim=$(printf '%s' "$extra" | sed 's/^ *//; s/ *$//')
if [ "$extra_trim" = "package.json tools/eslint.boundaries.config.mjs tools/generators/drill.mjs tools/generators/test/generators.test.mjs" ]; then
  note "越界小改（不在 ME4 地界清单，但改动本身很小）：$extra_trim"
else
  no "地界外改动清单与已知不符：[$extra_trim]"
fi
if [ -n "$(printf '%s' "$implied" | tr -d ' ')" ]; then
  note "生成物重生成（report.mjs / inventory --write 的产物，属任务书动作的隐含范围）：$(printf '%s' "$implied" | sed 's/^ *//')"
fi

# 已改文件里的旧口径残留（只记录，不改）
stale=""
for spec in \
  "packages/dsh-harness/tests/pages/README.md:十个模块页面|Memory 四页|十个页面|15 条测试|10 个页面" \
  "packages/dsh-harness/tests/pages/page-catalog.mjs:horon 四页" \
  "docs/dsh-0.3-compat.md:10 页基线" \
  "libs/dsh-api/dsh-api.md:10 个页面 key" \
  "modules/memory/README.md:删除留 ME4"
do
  file="${spec%%:*}"
  pat="${spec#*:}"
  hits=$(grep -nE "$pat" "$file" 2>/dev/null | wc -l | tr -d ' ')
  [ "$hits" != "0" ] && stale="$stale $file($pat)"
done
if [ -n "$stale" ]; then
  note "旧口径文字残留（ME4 可写/已改文件）：$stale"
fi

# 报告一致性：RESULT 的提交哈希
if grep -aq "09a9a52" docs/plan/worklog/me4/RESULT.md; then
  if gitw merge-base --is-ancestor 09a9a52 HEAD 2>/dev/null; then
    ok "RESULT.md 的 worklog 提交 09a9a52 在 HEAD 祖先链上"
  else
    note "RESULT.md「提交」段把 worklog 提交写成 09a9a52（悬挂提交、不在 HEAD 祖先链上）；分支上实际是 c6cebd9（PROGRESS 写的是 git log -1，正确）"
  fi
fi

# 清理：端口 / 自己的进程 / 临时根
if ss -ltn 2>/dev/null | grep -q ":${PORT} "; then
  note "端口 $PORT 当前被别的会话占用（不是本脚本遗留）：$(ss -ltn 2>/dev/null | grep ":$PORT " | head -1 | sed 's/^ *//')"
else
  ok "端口 $PORT 空闲"
fi
own_procs=$(pgrep -af "chk-me4" | grep -v " pgrep " | grep -v "$CHK/shell-home" || true)
if [ -z "$own_procs" ]; then
  ok "没有本检查起的残留进程（pgrep chk-me4 为空；DSH/Playwright 已由脚本清理）"
else
  note "仍看到 chk-me4 相关进程（请人工看清）：$own_procs"
fi

NOTE_TEXT=$(printf 'NOTE=%s FAIL=%s PASS=%s' "$NOTE" "$FAIL" "$PASS")
printf '\n== 总结\n  %s\n' "$NOTE_TEXT"

if [ "$FAIL" -eq 0 ]; then
  rm -rf "$CHK"
  echo "run-check: ALL PROBE CHECKS PASSED（$NOTE 条 NOTE 是限定条件/待决，不判失败）；临时根 $CHK 已删"
  exit 0
else
  echo "run-check: FAIL=$FAIL；临时根保留供排查：$CHK"
  exit 1
fi
