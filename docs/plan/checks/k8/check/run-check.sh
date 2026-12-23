#!/usr/bin/env bash
# K8（生成器与规矩）检查复跑脚本。
#
# 用法：
#   bash docs/plan/checks/k8/check/run-check.sh
#   RUN_INTEGRATION_CHECK=0 bash ...      # 跳过集成分支（refactor/harness）交叉验证（省 ~2 分钟）
#   KEEP=1 bash ...                        # 保留副本与日志（默认只保留日志、删掉副本）
#
# 安全约束（本脚本自己守着）：
#   - 所有生成/删除/构建都在 $CHK/rc 下的副本里做；工作树只跑只读命令（git / agent:context）。
#   - 不启动 DSH、不用端口、不读写 ~/.dsh、不 git push、不全局安装。
#   - pnpm 安装用 --offline --frozen-lockfile + 本机 store（copy 导入，只读 store）。
#   - TMPDIR 若落在 $HOME 下会被改成 /tmp：dsh-horon 的隔离测试断言临时 HOME 不在真实 HOME 下
#     （packages/dsh-horon/tests/isolation.test.mjs:69），TMPDIR 在 $HOME 下会假红。
#   - 结束前删掉副本；进程只跑同步的 node/pnpm（NX_DAEMON=false），脚本退出时无残留子进程。
set -uo pipefail

WORKTREE=${WORKTREE:-/home/xirizhi/work/worktrees/dsh-plugins/k8}
CHK=${CHK:-/home/xirizhi/work/tmp/2026-12-23/chk-k8}
RC="$CHK/rc"
REPO="$RC/repo"
INT="$RC/int"
LOG="$RC/logs"
STORE=${PNPM_STORE:-$(pnpm store path 2>/dev/null | tail -1)}
RUN_INTEGRATION_CHECK=${RUN_INTEGRATION_CHECK:-1}
KEEP=${KEEP:-0}
BASE_COMMIT=32d1e44

export NX_DAEMON=false
unset FORCE_COLOR || true
export NO_COLOR=1
export CI=1
case "${TMPDIR:-}" in
  "$HOME"/*) export TMPDIR=/tmp ;;
esac

FAIL=0
LAST_LOG=""
pass() { printf 'PASS  %s\n' "$*"; }
fail() { printf 'FAIL  %s\n' "$*"; FAIL=$((FAIL + 1)); }

strip_ansi() { sed -e $'s/\x1b\\[[0-9;]*m//g'; }

# run_expect <name> <expect-exit> <cmd...>
run_expect() {
  local name="$1" expect="$2"; shift 2
  local logfile
  logfile="$LOG/$(printf '%s' "$name" | tr -c 'A-Za-z0-9._-' '_').log"
  "$@" >"$logfile" 2>&1
  local st=$?
  if [ "$st" -eq "$expect" ]; then
    pass "$name — exit=$st（期望 $expect）"
  else
    fail "$name — exit=$st（期望 $expect）"
    strip_ansi <"$logfile" | tail -25 | sed 's/^/      /'
  fi
  LAST_LOG="$logfile"
}

# grep_log <name> <regex>
grep_log() {
  local name="$1" pattern="$2"
  if strip_ansi <"$LAST_LOG" | grep -qE -- "$pattern"; then
    pass "$name（输出含 /$pattern/）"
  else
    fail "$name（输出不含 /$pattern/）"
    strip_ansi <"$LAST_LOG" | tail -15 | sed 's/^/      /'
  fi
}

assert_eq() { # <name> <actual> <expected>
  if [ "$2" = "$3" ]; then pass "$1 = $2"; else fail "$1: 实际 [$2]，期望 [$3]"; fi
}

assert_file() { if [ -f "$2" ]; then pass "存在 $2"; else fail "缺文件 $2"; fi; }

echo "== K8 检查复跑 =="
echo "工作树：$WORKTREE"
echo "副本根：$CHK（会先删掉重来）"
echo "pnpm store：$STORE"
echo "开始：$(date -Is)"

# ── 0. 工作树基线（只读）────────────────────────────────────────────────────
BRANCH=$(git -C "$WORKTREE" branch --show-current)
assert_eq "工作树分支" "$BRANCH" "wp/k8"
assert_eq "工作树 git status（除本次检查的 check/ 与 CHECK.md 外为空）" \
  "$(git -C "$WORKTREE" status --porcelain | grep -v 'docs/plan/checks/k8/' | wc -l | tr -d ' ')" "0"
assert_eq "工作树 modules/ 目录" "$(ls "$WORKTREE/modules" | tr '\n' ' ' | sed 's/ $//')" "memory README.md shell"
assert_eq "node_modules 悬空软链数" "$(find "$WORKTREE/node_modules" -maxdepth 3 -xtype l 2>/dev/null | wc -l | tr -d ' ')" "0"
assert_eq "node_modules/tools 指向" "$(readlink "$WORKTREE/node_modules/tools")" "../tools/generators"
assert_eq "pnpm-lock.yaml 相对 $BASE_COMMIT 改动行数" "$(git -C "$WORKTREE" diff "$BASE_COMMIT"..HEAD -- pnpm-lock.yaml | wc -l | tr -d ' ')" "0"
if git -C "$WORKTREE" diff "$BASE_COMMIT"..HEAD -- pnpm-workspace.yaml | grep -q '^+  - tools/generators$'; then
  pass "pnpm-workspace.yaml 只加了一行 \`- tools/generators\`"
else
  fail "pnpm-workspace.yaml 里没看到 \`- tools/generators\`"
fi

rm -rf "$RC"
mkdir -p "$REPO" "$LOG"

# ── 1. 从工作树导出副本（已跟踪 + 未跟踪，不含 node_modules/.git/.nx）──────────
echo
echo "-- 1. 导出副本 + 离线安装"
{ git -C "$WORKTREE" ls-files -z; git -C "$WORKTREE" ls-files -z --others --exclude-standard; } \
  | tar -C "$WORKTREE" --null -T - -cf - | tar -xf - -C "$REPO"

cd "$REPO" || exit 1
run_expect "副本 pnpm install --frozen-lockfile --offline" 0 \
  pnpm install --frozen-lockfile --offline --store-dir "$STORE" --config.package-import-method=copy
assert_eq "副本锁文件 sha256 = 工作树" "$(sha256sum pnpm-lock.yaml | cut -d' ' -f1)" "$(sha256sum "$WORKTREE/pnpm-lock.yaml" | cut -d' ' -f1)"
assert_eq "副本 node_modules/tools 指向" "$(readlink node_modules/tools)" "../tools/generators"

# 三份装配产物生成前的哈希（逐字节还原的对照基线）
sha256sum packages/dsh-harness/cordis.patch.yml \
          packages/dsh-harness/package.json \
          packages/dsh-harness/src/generated/modules.ts >"$RC/pre-hashes.txt"
PRE_HASHES=$(cat "$RC/pre-hashes.txt")
echo "生成前三份装配产物哈希："
echo "$PRE_HASHES" | sed 's/^/  /'

# ── 2. 探测 1：dry-run 不落盘 + 真生成 → 全部门禁 ────────────────────────────
echo
echo "-- 2. 探测 1：add-module probe（dry-run → 真生成 → 门禁）"
run_expect "add-module probe --dry-run" 0 pnpm -s nx g tools:add-module probe --dry-run
grep_log "dry-run 列 9 个 CREATE" "^(CREATE modules/probe/)"
assert_eq "dry-run 的 CREATE 行数" "$(strip_ansi <"$LAST_LOG" | grep -c '^CREATE modules/probe/')" "9"
if [ -e modules/probe ]; then fail "dry-run 建出了 modules/probe"; else pass "dry-run 不落盘：modules/probe 不存在"; fi
assert_eq "dry-run 不改装配产物（哈希仍等于生成前）" "$(sha256sum packages/dsh-harness/cordis.patch.yml packages/dsh-harness/package.json packages/dsh-harness/src/generated/modules.ts)" "$PRE_HASHES"

run_expect "add-module probe（真生成）" 0 pnpm -s nx g tools:add-module probe
grep_log "add-module 重写了三份装配产物" "harness-manifest: 已重写 3 个文件"
for f in module.json project.json tsconfig.json src/host/index.ts src/client/ProbePage.tsx \
         test/probe.module.test.mjs test/probe.host.test.mjs README.md AGENTS.md; do
  assert_file "生成文件" "modules/probe/$f"
done
assert_eq "module.json 字段（行 id / 页面 key / slot / tag）" \
  "$(node -e "const m=require('./modules/probe/module.json');const p=require('./modules/probe/project.json');console.log([m.hostRows[0].id,m.pages[0].key,m.client.slot,p.tags.join('+')].join('|'))")" \
  "harness-probe|harness-probe|cockpit.page|type:module+stack:typescript"

run_expect "manifest:check（生成后）" 0 pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache --outputStyle=static
grep_log "manifest:check ok" "harness-manifest:check ok"

run_expect "mod-probe:verify（生成后）" 0 pnpm -s nx run mod-probe:verify --skip-nx-cache --outputStyle=static
grep_log "mod-probe:verify tests 4" "tests 4"
grep_log "mod-probe:verify fail 0" "fail 0"

run_expect "dsh-harness:build（生成后）" 0 pnpm -s nx run dsh-harness:build --skip-nx-cache --outputStyle=static
grep_log "build: 3 个模块行入口 / 3 个页面 / require.async 3 处" "3 个模块行入口.*页面 3 个，require\\.async 3 处"
assert_eq "dist 页面块" "$(ls packages/dsh-harness/dist | grep -v map | tr '\n' ' ' | sed 's/ $//')" \
  "client.js client.MemoryPage.js client.ProbePage.js client.ShellPage.js"

run_expect "pnpm agent:verify（wp/k8 副本，生成后）" 0 pnpm agent:verify
grep_log "agent:verify 7/7 · 8 包 902" "7/7 道门禁通过；8 个包 902 个测试"
grep_log "agent:verify 的 nx-verify 只跑了 8 个包（mod-probe 不在范围）" "nx-verify  — exit=0 · 8 个包"

run_expect "eslint modules" 0 pnpm exec eslint modules
run_expect "workspace-tools:deps（带 probe，跳过缓存）" 0 pnpm -s nx run workspace-tools:deps --skip-nx-cache --outputStyle=static
grep_log "depcruise 无违规" "no dependency violations found"
run_expect "workspace-tools:dsh-compat（带 probe，跳过缓存）" 0 pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache --outputStyle=static
grep_log "dsh-compat ok" "DSH compatibility check ok"

# 接口清单：带 probe 时必须红（inject 36 → 37），这是已知口径
run_expect "inventory:check（带 probe → 期望红）" 1 node libs/dsh-api/scripts/inventory.mjs --check
grep_log "inventory 漂移是 inject 36→37" 'inject 37|"total": 123'
run_expect "dsh-api:verify（带 probe → 期望红，根 verify 因此会红）" 1 pnpm -s nx run dsh-api:verify --skip-nx-cache --outputStyle=static
grep_log "dsh-api:verify 红在 inventory:check" "inventory:check FAILED"

# ── 3. 探测 2：add-page ─────────────────────────────────────────────────────
echo
echo "-- 3. 探测 2：add-page probe probe-page"
run_expect "add-page probe probe-page" 0 pnpm -s nx g tools:add-page probe probe-page
grep_log "add-page 建了 Panel 组件与页面测试" "ProbePagePanel.tsx"
assert_file "页面组件" "modules/probe/src/client/ProbePagePanel.tsx"
assert_file "页面测试" "modules/probe/test/probe-page.page.test.mjs"
assert_eq "module.json 页面数 / 新页面 key / order" \
  "$(node -e "const m=require('./modules/probe/module.json');const p=m.pages[1];console.log([m.pages.length,p.key,p.order,typeof p.order].join('|'))")" \
  "2|harness-probe-page|93|number"

run_expect "manifest:check（加页面后）" 0 pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache --outputStyle=static
run_expect "mod-probe:verify（加页面后）" 0 pnpm -s nx run mod-probe:verify --skip-nx-cache --outputStyle=static
grep_log "mod-probe:verify tests 6" "tests 6"
run_expect "dsh-harness:build（加页面后）" 0 pnpm -s nx run dsh-harness:build --skip-nx-cache --outputStyle=static
grep_log "build: 页面 4 个 / require.async 4 处" "页面 4 个，require\\.async 4 处"
assert_eq "dist 多一个 client.ProbePagePanel.js" "$(ls packages/dsh-harness/dist | grep -c '^client\.ProbePagePanel\.js$')" "1"
run_expect "pnpm agent:verify（加页面后）" 0 pnpm agent:verify
grep_log "agent:verify 7/7" "7/7 道门禁通过"

# ── 4. 探测 4：反向验证（自己重做，红 → 绿）──────────────────────────────────
echo
echo "-- 4. 探测 4：反向验证"
cp modules/probe/src/host/index.ts "$RC/host-index.ts.bak"
sed -i "s/auth: 'anonymous'/auth: 'required'/" modules/probe/src/host/index.ts
run_expect "改坏生成的宿主行（auth: required）→ mod-probe:verify 必须红" 1 \
  pnpm -s nx run mod-probe:verify --skip-nx-cache --outputStyle=static
grep_log "红在宿主行行为断言" "apply 注册一条匿名只读路由"
cp "$RC/host-index.ts.bak" modules/probe/src/host/index.ts
run_expect "还原宿主行 → mod-probe:verify 绿" 0 pnpm -s nx run mod-probe:verify --skip-nx-cache --outputStyle=static
grep_log "还原后 tests 6 pass 6" "pass 6"

cp modules/probe/test/probe.host.test.mjs "$RC/probe.host.test.mjs.bak"
rm modules/probe/test/probe.host.test.mjs
run_expect "删掉生成的宿主测试 → mod-probe:verify 仍然绿（棘轮没咬住）" 0 \
  pnpm -s nx run mod-probe:verify --skip-nx-cache --outputStyle=static
grep_log "只剩 4 条测试却通过" "tests 4"
cp "$RC/probe.host.test.mjs.bak" modules/probe/test/probe.host.test.mjs

cp tools/generators/lib/templates.mjs "$RC/templates.mjs.bak"
sed -i "s/export const name = '\${row}'/export const name = '\${id}'/" tools/generators/lib/templates.mjs
run_expect "改坏生成器模板（宿主行名）→ tools:test 必须红" 1 \
  pnpm -s nx run tools:test --skip-nx-cache --outputStyle=static
grep_log "tools:test 红 2 条" "fail 2"
cp "$RC/templates.mjs.bak" tools/generators/lib/templates.mjs
run_expect "还原生成器模板 → tools:test 绿" 0 pnpm -s nx run tools:test --skip-nx-cache --outputStyle=static
grep_log "tools:test 22 条全过" "tests 22"

# ── 5. 探测 5：不覆盖已有 / 重复名拒绝 / --order ─────────────────────────────
echo
echo "-- 5. 探测 5：撞车与删除保护"
run_expect "add-module probe 再跑一次 → 拒绝" 1 pnpm -s nx g tools:add-module probe
grep_log "拒绝理由：已存在" "modules/probe 已存在"
run_expect "add-page probe probe-page 重复 → 拒绝" 1 pnpm -s nx g tools:add-page probe probe-page
grep_log "拒绝理由：名字撞车" "名字撞车"
run_expect "add-page nope x（模块不存在）→ 拒绝" 1 pnpm -s nx g tools:add-page nope x
grep_log "拒绝理由：模块不存在" "模块 nope 不存在"
run_expect "add-module shell（既有模块）→ 拒绝" 1 pnpm -s nx g tools:add-module shell
grep_log "拒绝理由：已存在" "modules/shell 已存在"
run_expect "remove-module shell 不带 --force → 拒绝" 1 pnpm -s nx g tools:remove-module shell --dry-run
grep_log "shell 默认不删" "shell 是 M1 的示例模块，默认不删"
run_expect "remove-module memory 不带 --force → 拒绝" 1 pnpm -s nx g tools:remove-module memory --dry-run
grep_log "memory 默认不删" "memory 是 M1 的示例模块，默认不删"
assert_eq "shell/memory 仍在" "$(ls modules | tr '\n' ' ' | sed 's/ $//')" "memory probe README.md shell"
run_expect "add-page probe probe-order --order 77（数字被正确转成 number）" 0 \
  pnpm -s nx g tools:add-page probe probe-order --order 77
assert_eq "新页面 order 类型与值" "$(node -e "const m=require('./modules/probe/module.json');const p=m.pages.find(x=>x.key==='harness-probe-order');console.log(typeof p.order+'|'+p.order)")" "number|77"

# ── 6. 探测 1 附带：dry-run（新增页面）也不落盘 ───────────────────────────────
echo
echo "-- 6. add-page --dry-run 不落盘"
sha256sum modules/probe/module.json packages/dsh-harness/src/generated/modules.ts >"$RC/dry-page-before.txt"
run_expect "add-page probe probe-dry --dry-run" 0 pnpm -s nx g tools:add-page probe probe-dry --dry-run
if [ -e modules/probe/src/client/ProbeDryPanel.tsx ] || [ -e modules/probe/test/probe-dry.page.test.mjs ]; then
  fail "add-page --dry-run 落盘了新文件"
else
  pass "add-page --dry-run 没建组件/测试"
fi
if sha256sum -c "$RC/dry-page-before.txt" >/dev/null 2>&1; then pass "add-page --dry-run 没改 module.json / modules.ts"; else fail "add-page --dry-run 改了文件"; fi

# ── 7. 探测 3：remove-module → 三份产物逐字节还原 ─────────────────────────────
echo
echo "-- 7. 探测 3：remove-module probe + 逐字节还原"
run_expect "remove-module probe" 0 pnpm -s nx g tools:remove-module probe
if [ -e modules/probe ]; then fail "modules/probe 还在"; else pass "modules/probe 已删除"; fi
assert_eq "modules/ 回到 memory/shell" "$(ls modules | tr '\n' ' ' | sed 's/ $//')" "memory README.md shell"
assert_eq "三份装配产物哈希 = 生成前（逐字节）" "$(sha256sum packages/dsh-harness/cordis.patch.yml packages/dsh-harness/package.json packages/dsh-harness/src/generated/modules.ts)" "$PRE_HASHES"
run_expect "manifest:check（删除后）" 0 pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache --outputStyle=static
run_expect "dsh-harness:build（删除后）" 0 pnpm -s nx run dsh-harness:build --skip-nx-cache --outputStyle=static
grep_log "build: 2 个模块行入口 / 页面 2 个 / require.async 2 处" "2 个模块行入口.*页面 2 个，require\\.async 2 处"
run_expect "inventory:check（删除后 → 恢复绿）" 0 node libs/dsh-api/scripts/inventory.mjs --check
grep_log "inventory:check ok（122 uses / inject 36）" "inventory:check ok"
run_expect "pnpm agent:verify（删除后）" 0 pnpm agent:verify
grep_log "agent:verify 7/7 · 8 包 902" "7/7 道门禁通过；8 个包 902 个测试"

# ── 8. 探测 6：skill 命令与仓库现状；agent:context 在两个分支上的行为 ───────────
echo
echo "-- 8. 探测 6：SKILL.md 命令 / 路径核对 + agent:context"
for p in tools/harness-manifest/module.schema.json libs/kernel/src/data-dir.ts \
         packages/dsh-harness/tests/pages/baseline.json tools/baseline/record.mjs \
         tools/generators/README.md modules/README.md skills/harness/SKILL.md; do
  if [ -e "$REPO/$p" ]; then pass "SKILL 指的路径存在：$p"; else fail "SKILL 指的路径不存在：$p"; fi
done
assert_eq "kernel 包名" "$(node -e "console.log(require('./libs/kernel/package.json').name)")" "@dsh-harness/kernel"
for t in manifest:write manifest:check build verify; do
  if node -e "const p=require('./packages/dsh-harness/project.json');process.exit(p.targets['$t']?0:1)"; then
    pass "dsh-harness:$t target 存在"
  else
    fail "dsh-harness:$t target 不存在"
  fi
done
run_expect "pnpm -s nx run dsh-harness:manifest:write（删完后应报已是最新）" 0 \
  pnpm -s nx run dsh-harness:manifest:write --skip-nx-cache --outputStyle=static

cd "$WORKTREE"
run_expect "agent:context skills/harness/SKILL.md（wp/k8 工作树）" 0 pnpm -s agent:context skills/harness/SKILL.md
grep_log "wp/k8：skills/harness 识别为 0 个 skill（BLOCKED §5 复现）" "0 篇文档 / 0 个 skill"

# 集成分支（refactor/harness）行为：docs.mjs 已加 repo-skill 发现
mkdir -p "$INT"
git -C "$WORKTREE" archive refactor/harness | tar -x -C "$INT"
cd "$INT"
run_expect "agent:context skills/harness/SKILL.md（refactor/harness 导出）" 0 \
  node tools/agent/cli.mjs context skills/harness/SKILL.md
grep_log "集成分支：仓库级 skill 被识别（repo-skill）" "1 篇文档|1 个 skill"
grep_log "集成分支：标为 repo-skill" "repo-skill"

# ── 9. 集成分支交叉验证（关键发现：add-module 在合入后会让 agent:verify 红）────
if [ "$RUN_INTEGRATION_CHECK" = "1" ]; then
  echo
  echo "-- 9. 探测 7：集成分支（refactor/harness）上 add-module 之后的 agent:verify"
  run_expect "集成分支 pnpm install --frozen-lockfile --offline" 0 \
    pnpm install --frozen-lockfile --offline --store-dir "$STORE" --config.package-import-method=copy
  run_expect "集成分支 add-module probe" 0 pnpm -s nx g tools:add-module probe
  run_expect "集成分支 dsh-harness:test（带 probe → 期望红）" 1 \
    pnpm -s nx run dsh-harness:test --skip-nx-cache --outputStyle=static
  grep_log "红在 kernel.test.mjs:97（missingRowNames 期望 []，实际 ['dsh-harness/probe']）" \
    "dsh-harness/probe"
  grep_log "红在 kernel.test.mjs" "kernel\\.test\\.mjs:(97|142)"
  run_expect "集成分支 pnpm agent:verify（带 probe → 期望红）" 1 pnpm agent:verify
  grep_log "agent:verify 失败在 dsh-harness: 2 个测试失败" "dsh-harness: 2 个测试失败"
  grep_log "摘要 6/7 道门禁" "6/7 道门禁通过"
  run_expect "集成分支 remove-module probe" 0 pnpm -s nx g tools:remove-module probe
  run_expect "集成分支 pnpm agent:verify（删掉 probe → 恢复绿）" 0 pnpm agent:verify
  grep_log "恢复后 10 个包 1021" "7/7 道门禁通过；10 个包 1021 个测试"
else
  echo
  echo "-- 9. RUN_INTEGRATION_CHECK=0：跳过集成分支交叉验证（关键发现见 CHECK.md 第 7 条）"
fi

# ── 10. 收尾 ────────────────────────────────────────────────────────────────
echo
echo "-- 10. 收尾"
cd / || true
if [ "$KEEP" = "1" ]; then
  echo "KEEP=1：保留 $RC"
else
  rm -rf "$REPO" "$INT"
  echo "已删掉副本 $REPO 与 $INT（日志留在 $LOG）"
fi

echo
if [ "$FAIL" -eq 0 ]; then
  echo "== 全部断言通过（$(date -Is)）=="
  exit 0
else
  echo "== 有 $FAIL 条断言失败（$(date -Is)）=="
  exit 1
fi
