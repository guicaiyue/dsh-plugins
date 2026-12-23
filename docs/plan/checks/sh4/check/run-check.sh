#!/usr/bin/env bash
# SH4 检查：从零重跑全部探测。
#   - 只在 /home/xirizhi/work/tmp/2026-12-23/chk-sh4 下写（先删掉它也能跑）；
#   - 不改工作树一个字节（工作树只读；所有改坏/重建都在副本 repo/ 里）；
#   - 隔离 DSH 端口 13202，DSH_HOME 钉在 chk-sh4/iso 下，拒绝非隔离；
#   - 结束前杀掉自己起的进程、确认端口释放、清掉副本与隔离 home；evidence 保留供查看。
#
# 用法：bash docs/plan/checks/sh4/check/run-check.sh
set -uo pipefail

WORKTREE="${SH4_CHECK_WORKTREE:-/home/xirizhi/work/worktrees/dsh-plugins/sh4}"
TEMP_ROOT="/home/xirizhi/work/tmp/2026-12-23/chk-sh4"
REPO="$TEMP_ROOT/repo"
ISO_ROOT="$TEMP_ROOT/iso"
EVIDENCE="$TEMP_ROOT/evidence"
CHECK_DIR="$WORKTREE/docs/plan/checks/sh4/check"
PORT=13202

export DSH_HOME="$ISO_ROOT/home"
case "$DSH_HOME" in
  /home/xirizhi/work/tmp/2026-12-23/chk-sh4/*) ;;
  *) echo "REFUSE: DSH_HOME($DSH_HOME) 不是隔离目录"; exit 2 ;;
esac
[ "$DSH_HOME" = "/home/xirizhi/.dsh" ] && { echo "REFUSE: 不许用 ~/.dsh"; exit 2; }

fail=0
pass=0
ok() { pass=$((pass + 1)); echo "PASS $1"; }
bad() { fail=$((fail + 1)); echo "FAIL $1"; }

echo "== 0. 准备副本（从工作树复制，reflink）"
rm -rf "$REPO" "$ISO_ROOT" "$EVIDENCE"
mkdir -p "$TEMP_ROOT" "$EVIDENCE"
cp -a --reflink=auto "$WORKTREE/." "$REPO/" || { echo "复制失败"; exit 3; }
# 副本不能沿用工作树的 .git 文件：本仓库的 worktree `.git` 指向主仓库共享的
# `.git/worktrees/sh4`，在副本里跑 `git checkout <分支>` 会改到真实工作树的 HEAD
# （检查过程中踩过一次：真实工作树被 detach 到 refactor/harness，已恢复）。
# 所以复制后在副本里重建一个独立仓库作为「改坏→还原」的还原点。
rm -rf "$REPO/.git"
git -C "$REPO" init -q
git -C "$REPO" add -A
git -C "$REPO" -c user.email=check@chk-sh4 -c user.name=chk-sh4 commit -qm "check copy baseline"
git -C "$REPO" clean -fdq
(cd "$REPO" && git status --porcelain | grep -q .) && bad "副本不干净（git status 非空）" || ok "副本干净（git status 为空）"

echo
echo "== 1. 工作树干净 & 入口/产物/测试形状（只读）"
WT_STATUS=$(cd "$WORKTREE" && git status --porcelain | grep -v '^?? docs/plan/checks/sh4/' | wc -l)
[ "$WT_STATUS" = "0" ] && ok "工作树除 docs/plan/checks/sh4/ 外干净" || bad "工作树有其它改动（$WT_STATUS 行）"
for f in packages/dsh-harness/src/client/entry.tsx packages/dsh-harness/src/client/entry/apply.ts packages/dsh-harness/src/client/entry/pages.ts packages/dsh-harness/src/client/entry/labels.ts packages/dsh-harness/src/client/entry/types.ts packages/dsh-harness/src/client/entry/page-host.tsx; do
  n=$(wc -l < "$WORKTREE/$f")
  [ "$n" -le 400 ] && ok "单文件 ≤ 400 行：$f = $n" || bad "单文件超 400 行：$f = $n"
done
if grep -qE '^[[:space:]]*(document\.|fetch\(|customElements|window\.)' <(grep -vE '^\s*[/*]' "$WORKTREE/packages/dsh-harness/src/client/entry.tsx"); then
  bad "entry.tsx 顶层有副作用语句"
else
  ok "entry.tsx 顶层只有 import / name / inject / apply（无 DOM/fetch 副作用）"
fi

node - "$WORKTREE" <<'NODE' || bad "dist 形状检查失败"
const fs = require('node:fs')
const path = require('node:path')
const root = process.argv[2]
const dist = path.join(root, 'packages/dsh-harness/dist')
const entry = fs.readFileSync(path.join(dist, 'client.js'), 'utf8')
const files = fs.readdirSync(dist).filter((f) => f.endsWith('.js')).sort()
const manifests = fs.readdirSync(path.join(root, 'modules')).filter((d) => fs.existsSync(path.join(root, 'modules', d, 'module.json'))).map((d) => JSON.parse(fs.readFileSync(path.join(root, 'modules', d, 'module.json'), 'utf8')))
const pages = manifests.flatMap((m) => m.pages.map((p) => `client.${path.basename(p.component).replace(/\.[^.]+$/, '')}.js`))
const req = [...new Set([...entry.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]))]
const asyncs = [...entry.matchAll(/require\.async\("([^"]+)"\)/g)].map((m) => m[1])
console.log(`   dist 文件 = ${JSON.stringify(files)}`)
console.log(`   入口 require = ${JSON.stringify(req)}`)
console.log(`   入口 require.async = ${JSON.stringify(asyncs)}（页面数 ${pages.length}）`)
const okReq = req.every((r) => r === 'react' || r === 'react/jsx-runtime')
const okCount = asyncs.length === pages.length
const okChunks = pages.every((p) => files.includes(p) && asyncs.includes(`./${p}`))
const okMarkers = !entry.includes('data-harness-page": "') && !entry.includes('data-dsh-design-system')
console.log(`   require 只有 react/jsx-runtime=${okReq}；require.async 数=页面数=${okCount}；页面块齐全=${okChunks}；入口无页面 DOM 标记=${okMarkers}`)
process.exit(okReq && okCount && okChunks && okMarkers ? 0 : 1)
NODE

echo
echo "== 2. i18n 静态核对"
grep -q "'page.design-system.title'" "$WORKTREE/libs/kernel/src/locale.ts" && ok "KERNEL_MESSAGES 有 page.design-system.title" || bad "KERNEL_MESSAGES 缺 page.design-system.title"
grep -q "'page.plugin-updater.title'" "$WORKTREE/libs/kernel/src/locale.ts" && ok "KERNEL_MESSAGES 有 page.plugin-updater.title（旧插件页同口径）" || bad "KERNEL_MESSAGES 缺 page.plugin-updater.title"
A=$(grep -o "PAGE_TITLES_NAMESPACE = '[^']*'" "$WORKTREE/packages/dsh-harness/src/client/entry/labels.ts")
B=$(grep -o "PAGE_TITLES_NAMESPACE = '[^']*'" "$WORKTREE/modules/shell/src/client/cockpit/constants.ts")
[ -n "$A" ] && [ "$A" = "$B" ] && ok "入口与驾驶舱的页面标题命名空间一致：$A" || bad "命名空间不一致：入口[$A] 驾驶舱[$B]"
grep -q "dsh-harness:pages" "$WORKTREE/packages/dsh-harness/test/entry.test.mjs" && ok "entry.test 断言了 dsh-harness:pages 字典" || bad "entry.test 没断言 dsh-harness:pages"

echo
echo "== 3. 副本里跑测试基线（dsh-harness 29 / mod-shell 101）"
(cd "$REPO" && node --test tools/harness-manifest/test packages/dsh-harness/test >"$EVIDENCE/tests-harness.log" 2>&1)
grep -qE "^ℹ pass 29" "$EVIDENCE/tests-harness.log" && grep -qE "^ℹ fail 0" "$EVIDENCE/tests-harness.log" && ok "dsh-harness 包测试 29 pass / 0 fail（entry.test 13 条）" || bad "dsh-harness 测试数不符（见 $EVIDENCE/tests-harness.log）"
(cd "$REPO" && node --test modules/shell/test >"$EVIDENCE/tests-shell.log" 2>&1)
grep -qE "^ℹ pass 101" "$EVIDENCE/tests-shell.log" && grep -qE "^ℹ fail 0" "$EVIDENCE/tests-shell.log" && ok "mod-shell 测试 101 pass / 0 fail" || bad "mod-shell 测试数不符（见 $EVIDENCE/tests-shell.log）"

echo
echo "== 4. 反向验证（副本里改坏 → 红 → 还原 → 绿）"
bash "$CHECK_DIR/reverse-probe.sh" 2>&1 | tee "$EVIDENCE/reverse-probe.out"
grep -q "0 FAIL" "$EVIDENCE/reverse-probe.out" && ok "反向验证无 FAIL（GAP 见输出）" || bad "反向验证有 FAIL"

echo
echo "== 5. 独立 vm 探测（第一页冲突/抛错不中断、layout inject 必要性）"
SH4_CHECK_REPO="$REPO" node "$CHECK_DIR/vm-probes.mjs" 2>&1 | tee "$EVIDENCE/vm-probes.out"
[ "${PIPESTATUS[0]}" = "0" ] && ok "vm-probes 全过" || bad "vm-probes 有失败"

echo
echo "== 6. 隔离 DSH 浏览器探测（端口 $PORT）"
SH4_CHECK_REPO="$REPO" SH4_CHECK_PORT="$PORT" node "$CHECK_DIR/isolated-probe.mjs" 2>&1 | tee "$EVIDENCE/isolated-probe.out"
[ "${PIPESTATUS[0]}" = "0" ] && ok "isolated-probe 全过" || bad "isolated-probe 有失败（见输出）"
SH4_CHECK_REPO="$REPO" SH4_CHECK_PORT="$PORT" node "$CHECK_DIR/browser-probe2.mjs" 2>&1 | tee "$EVIDENCE/browser-probe2.out"
[ "${PIPESTATUS[0]}" = "0" ] && ok "browser-probe2 全过" || bad "browser-probe2 有失败（见输出）"

echo
echo "== 7. 收尾门禁（副本里跑，不写工作树）"
run_gate() {
  local name="$1"; shift
  (cd "$REPO" && "$@" >"$EVIDENCE/gate-$name.log" 2>&1)
  local code=$?
  if [ "$code" = "0" ]; then ok "门禁 $name exit=0"; else bad "门禁 $name exit=$code（见 $EVIDENCE/gate-$name.log）"; fi
}
run_gate manifest-check node tools/harness-manifest/generate.mjs --check
run_gate build node tools/harness-manifest/build.mjs
run_gate inventory-check node libs/dsh-api/scripts/inventory.mjs --check
run_gate contract-guard node tools/contract-guard/check.mjs
run_gate deps pnpm exec depcruise -C --config tools/depcruise.config.mjs packages apps modules libs
run_gate eslint pnpm exec eslint modules libs packages/dsh-harness
run_gate design-baseline node tools/design/cli.mjs baseline --check
run_gate design-lint node tools/design/cli.mjs lint --all --fail
run_gate design-tokens node tools/design/tokens.mjs audit

echo
echo "== 8. 清理：端口 / 进程 / 副本 / 隔离 home"
LISTEN=$(ss -ltn 2>/dev/null | grep -c ":$PORT " || true)
[ "$LISTEN" = "0" ] && ok "端口 $PORT 未监听" || bad "端口 $PORT 仍在监听"
# 只找「DSH web + 本端口」——本脚本自己的命令行/tee 里也带 chk-sh4 字样，不能按 chk-sh4 模糊匹配。
MINE=$(pgrep -af "dsh/lib/bin\.js web" 2>/dev/null | grep -- "--port $PORT" | grep -v pgrep | wc -l)
[ "$MINE" = "0" ] && ok "没有残留的本端口 DSH 进程（dsh/lib/bin.js web --port $PORT）" || { bad "有残留进程：$(pgrep -af "dsh/lib/bin\.js web" | grep -- "--port $PORT" | grep -v pgrep)"; }
rm -rf "$REPO" "$ISO_ROOT"
ok "已清理副本与隔离 home（evidence 保留在 $EVIDENCE）"

echo
echo "SH4 run-check: $pass PASS / $fail FAIL"
[ "$fail" = "0" ]
