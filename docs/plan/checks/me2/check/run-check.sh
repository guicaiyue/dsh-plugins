#!/usr/bin/env bash
# ME2 检查探测重跑脚本（检查子代理 me2-check；不写工作树里的开发文件）。
#
# 用法：
#   bash docs/plan/checks/me2/check/run-check.sh
#   CHK_KEEP=1 bash docs/plan/checks/me2/check/run-check.sh   # 保留临时目录与日志
#
# 做的事：
#   0. 把工作树复制到 /home/xirizhi/work/tmp/2026-12-23/chk-me2/repo（排除 .git/.nx，复制 node_modules），
#      之后所有构建 / 改坏 / 还原都在副本里做，工作树一个字节不写；
#   1. 副本里跑 manifest:check、build、四套 node --test（mod-memory 374 / dsh-harness 21 /
#      mod-shell 84 / harness-manifest 9）；
#   2. 页面搬运保真：旧 packages/dsh-horon/client.js 与新 modules/memory/src/client/** 的
#      中英文文案表（218 键）、CSS、类名、t() 键、元素 tag 计数、属性逐项对比；
#   3. 反向验证（我自己重做的 6 段，不复用开发那 3 段）：GraphPage 页面标记 / module.json order
#      不重生成 / install.ts 套件清理 / 入口同 key 冲突优先 / 入口跳过 memory 页 / 标签兜底；
#   3b. nx 缓存探针：改 harness 入口源码后 mod-memory:test 是否缓存命中（复现 inputs 缺 dist）；
#   4. 入口 dispose→apply 重入探针（kit undefined→object、活跃样式 1 份）；
#   5. check-isolated（端口 13221、隔离 HOME + DSH_HOME）复跑 45 PASS；再跑一遍 LANG=C.UTF-8
#      记录它对 zh 界面的依赖；
#   6. 地界：分支 / 工作树干净 / 旧包一行未改 / 端口与进程清干净。
#
# 隔离规矩：只写 $TMP（/home/xirizhi/work/tmp/2026-12-23/chk-me2）与工作树的
# docs/plan/checks/me2/；不碰 ~/.dsh、~/.horon、dsh-dev、:3080、:13080 上的 GUI。
set -uo pipefail

WORKTREE="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../../.." && pwd)"
TMP="/home/xirizhi/work/tmp/2026-12-23/chk-me2"
PORT=13221
EXPECTED_WORKTREE="/home/xirizhi/work/worktrees/dsh-plugins/me2"
REPO="$TMP/repo"
BACKUP="$TMP/backup"
ISO_ROOT="$TMP/iso"
ISO_HOME="$ISO_ROOT/home"

fail=0
pass=0
ok() { pass=$((pass + 1)); echo "  PASS $1"; }
bad() { fail=$((fail + 1)); echo "  FAIL $1"; }
step() { echo; echo "== $1"; }
info() { echo "  INFO $1"; }

# ── 地界与隔离：无条件钉死，拒绝非隔离路径 ─────────────────────────────────
case "$TMP" in /home/xirizhi/work/tmp/*) ;; *)
  echo "REFUSE: 临时目录必须 /home/xirizhi/work/tmp/ 下（实际 $TMP）"
  exit 2
  ;;
esac
if [ "$WORKTREE" != "$EXPECTED_WORKTREE" ]; then
  echo "REFUSE: 必须在 me2 工作树里跑（实际 $WORKTREE）"
  exit 2
fi
if [ ! -d "$WORKTREE/node_modules" ]; then
  echo "REFUSE: $WORKTREE/node_modules 不存在；先在工作树里 pnpm install"
  exit 2
fi
if ss -ltn 2>/dev/null | grep -qE ":$PORT "; then
  echo "REFUSE: 端口 $PORT 已被占用，先确认是谁的进程"
  exit 2
fi

rm -rf "$TMP"
mkdir -p "$TMP" "$BACKUP"
LOG="$TMP/run.log"
exec > >(tee "$LOG") 2>&1

echo "ME2 检查探测：工作树 $WORKTREE"
echo "临时目录：$TMP（端口 $PORT；隔离 HOME：$ISO_HOME）"

step "0. 复制工作树到临时目录（工作树只读）"
rsync -a --exclude node_modules --exclude .git --exclude .nx "$WORKTREE/" "$REPO/"
cp -a "$WORKTREE/node_modules" "$REPO/node_modules"
if [ -f "$REPO/modules/memory/module.json" ] && [ -f "$REPO/packages/dsh-horon/client.js" ]; then
  ok "副本就绪（源码与 node_modules）"
else
  bad "副本缺少关键文件"
  exit 1
fi

step "1. 副本里构建与跑测试"
if (cd "$REPO" && node tools/harness-manifest/generate.mjs --check >/dev/null 2>&1); then
  ok "harness-manifest:check"
else
  bad "harness-manifest:check"
fi
if (cd "$REPO" && node tools/harness-manifest/build.mjs >/dev/null 2>&1); then
  ok "dsh-harness build（9 个页面块）"
else
  bad "dsh-harness build"
fi

test_summary() { # $1=label $2=test dir $3=期望 tests 数
  local label="$1" dir="$2" want="$3" out tests pass_n fail_n skipped todo
  out="$(cd "$REPO" && node --test "$dir" 2>&1 | tr -d '\0')"
  tests=$(printf '%s\n' "$out" | awk '/^ℹ tests /{print $3; exit}')
  pass_n=$(printf '%s\n' "$out" | awk '/^ℹ pass /{print $3; exit}')
  fail_n=$(printf '%s\n' "$out" | awk '/^ℹ fail /{print $3; exit}')
  skipped=$(printf '%s\n' "$out" | awk '/^ℹ skipped /{print $3; exit}')
  todo=$(printf '%s\n' "$out" | awk '/^ℹ todo /{print $3; exit}')
  echo "    $label: tests=$tests pass=$pass_n fail=$fail_n skipped=$skipped todo=$todo"
  if [ "$tests" = "$want" ] && [ "$pass_n" = "$want" ] && [ "$fail_n" = "0" ] && [ "$skipped" = "0" ] && [ "$todo" = "0" ]; then
    ok "$label $want/0/0（0 skipped 0 todo）"
  else
    bad "$label 期望 $want/0/0（实际 tests=$tests pass=$pass_n fail=$fail_n skipped=$skipped todo=$todo）"
  fi
}
test_summary "mod-memory（含 14 条新页面测试）" modules/memory/test 374
test_summary "dsh-harness/test" packages/dsh-harness/test 21
test_summary "mod-shell/test" modules/shell/test 84
test_summary "tools/harness-manifest/test" tools/harness-manifest/test 9

step "2. 页面搬运保真：旧 client.js vs modules/memory/src/client/**"
cat > "$TMP/fidelity.cjs" <<'EOF'
const fs = require('node:fs')
const path = require('node:path')
const root = process.argv[2]
const verbose = process.argv[3] === '--print'
const old = fs.readFileSync(path.join(root, 'packages/dsh-horon/client.js'), 'utf8')
const files = []
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full)
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full)
  }
}
walk(path.join(root, 'modules/memory/src/client'))
const neu = files.map((file) => fs.readFileSync(file, 'utf8')).join('\n')
function objectOf(src, name) {
  const re = new RegExp(`const ${name} = \\{[\\s\\S]*?\\n    \\}`)
  const m = src.match(re)
  if (m === null) throw new Error('缺 ' + name)
  return eval('(' + m[0].slice(m[0].indexOf('{'), m[0].lastIndexOf('}') + 1) + ')')
}
function tsObject(p) {
  const s = fs.readFileSync(p, 'utf8')
  return eval('(' + s.slice(s.indexOf('= {') + 2, s.lastIndexOf('\n}') + 2) + ')')
}
const oldZh = objectOf(old, 'zh')
const oldEn = objectOf(old, 'en')
const newZh = tsObject(path.join(root, 'modules/memory/src/client/kit/messages-zh.ts'))
const newEn = tsObject(path.join(root, 'modules/memory/src/client/kit/messages-en.ts'))
const cmp = (a, b) => ({
  missing: Object.keys(a).filter((k) => !(k in b)),
  extra: Object.keys(b).filter((k) => !(k in a)),
  diff: Object.keys(a).filter((k) => k in b && a[k] !== b[k]),
})
const zh = cmp(oldZh, newZh)
const en = cmp(oldEn, newEn)
const oldCss = old.match(/const CSS = `([\s\S]*?)`\n/)[1]
const newCss = fs.readFileSync(path.join(root, 'modules/memory/src/client/styles.ts'), 'utf8').match(/export const HORON_CSS = `([\s\S]*?)`\n/)[1]
const classOf = (src) => new Set([...src.matchAll(/className: '([^']+)'/g)].map((m) => m[1]))
const oldClasses = classOf(old)
const newClasses = classOf(neu)
const tags = (src) => {
  const out = {}
  for (const m of src.matchAll(/\bh\(\s*'([a-z]+)'/g)) out[m[1]] = (out[m[1]] ?? 0) + 1
  return out
}
const oldTags = tags(old)
const newTags = tags(neu)
const tagDiff = Object.keys({ ...oldTags, ...newTags })
  .filter((k) => (oldTags[k] ?? 0) !== (newTags[k] ?? 0))
  .map((k) => [k, oldTags[k] ?? 0, newTags[k] ?? 0])
const attrs = (src) => new Set([...src.matchAll(/'(aria-[a-z]+|role|data-[a-z-]+|pointerEvents|spellCheck|preserveAspectRatio)':/g)].map((m) => m[1]))
const oldAttrs = attrs(old)
const newAttrs = attrs(neu)
const oldKeys = new Set([...old.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)].map((m) => m[1]))
const newKeys = new Set([...neu.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)].map((m) => m[1]))
const missingKeys = [...oldKeys].filter((k) => !newKeys.has(k)).sort()
if (verbose) {
  console.log(`    zh: old=${Object.keys(oldZh).length} new=${Object.keys(newZh).length} missing=${JSON.stringify(zh.missing)} extra=${JSON.stringify(zh.extra)} diff=${zh.diff.length}`)
  console.log(`    en: old=${Object.keys(oldEn).length} new=${Object.keys(newEn).length} missing=${JSON.stringify(en.missing)} extra=${JSON.stringify(en.extra)} diff=${en.diff.length}`)
  console.log(`    CSS: old=${oldCss.length}B new=${newCss.length}B equal=${oldCss === newCss}`)
  console.log(`    className: old=${oldClasses.size} new=${newClasses.size} 旧有新无=${JSON.stringify([...oldClasses].filter((c) => !newClasses.has(c)).sort())} 新有旧无=${JSON.stringify([...newClasses].filter((c) => !oldClasses.has(c)).sort())}`)
  console.log(`    元素 tag 计数差: ${JSON.stringify(tagDiff)}`)
  console.log(`    属性: 旧有新无=${JSON.stringify([...oldAttrs].filter((a) => !newAttrs.has(a)))} 新有旧无=${JSON.stringify([...newAttrs].filter((a) => !oldAttrs.has(a)))}`)
  console.log(`    t() 键: old=${oldKeys.size} new=${newKeys.size} 只在旧代码里=${JSON.stringify(missingKeys)}`)
}
let bad = 0
if (Object.keys(oldZh).length !== 218 || Object.keys(oldEn).length !== 218) { console.error('旧文案表不是 218 键'); bad += 1 }
if (zh.missing.length + zh.extra.length + zh.diff.length + en.missing.length + en.extra.length + en.diff.length > 0) { console.error('文案表不一致'); bad += 1 }
if (oldCss !== newCss) { console.error('CSS 不一致'); bad += 1 }
if ([...oldClasses].some((c) => !newClasses.has(c)) || [...newClasses].some((c) => !oldClasses.has(c))) { console.error('className 不一致'); bad += 1 }
if (tagDiff.some(([k]) => k !== 'style')) { console.error('元素 tag 计数不一致'); bad += 1 }
if ([...oldAttrs].some((a) => !newAttrs.has(a))) { console.error('属性缺失'); bad += 1 }
if (JSON.stringify(missingKeys) !== JSON.stringify(['graphNav', 'maintNav', 'nav'])) { console.error('t() 键缺失异常: ' + JSON.stringify(missingKeys)); bad += 1 }
process.exit(bad === 0 ? 0 : 1)
EOF
node "$TMP/fidelity.cjs" "$WORKTREE" --print
if node "$TMP/fidelity.cjs" "$WORKTREE" >/dev/null 2>&1; then
  ok "文案 218 键 zh/en 逐字一致、CSS 逐字一致、45 个类名一致、元素 tag 计数一致、t() 键只少页面标签 3 键"
else
  bad "页面搬运保真对比有差异"
fi

step "3. 反向验证（我自己重做的 6 段；每段改坏副本 → 必须红 → 还原 → 必须绿）"
backup_file() { cp "$REPO/$1" "$BACKUP/$(printf '%s' "$1" | tr '/' '_')"; }
restore_file() { cp "$BACKUP/$(printf '%s' "$1" | tr '/' '_')" "$REPO/$1"; }
rebuild() { (cd "$REPO" && node tools/harness-manifest/build.mjs >/dev/null 2>&1); }

# R1：改坏 GraphPage 的 data-harness-page（开发改的是 ConsolePage）
backup_file modules/memory/src/client/GraphPage.tsx
sed -i 's/memory:horon-graph/memory:broken-graph/g' "$REPO/modules/memory/src/client/GraphPage.tsx"
rebuild
out="$(cd "$REPO" && node --test modules/memory/test/pages-contract.test.mjs modules/memory/test/pages.test.mjs 2>&1)"
echo "$out" | grep -aE '^ℹ (tests|pass|fail) ' | sed 's/^/    /'
if grep -aq '根元素缺 data-harness-page' <<< "$out" && grep -aq '图谱页：挂载渲染' <<< "$out" && grep -aqE '^ℹ fail 2$' <<< "$out"; then
  ok "R1 红：GraphPage 标记改坏 → 契约测试与真实产物测试都失败（12/2）"
else
  bad "R1 没红（GraphPage 标记改坏应被测试发现）"
fi
restore_file modules/memory/src/client/GraphPage.tsx
rebuild
out="$(cd "$REPO" && node --test modules/memory/test/pages-contract.test.mjs modules/memory/test/pages.test.mjs 2>&1)"
if grep -aqE '^ℹ fail 0$' <<< "$out" && grep -aqE '^ℹ pass 14$' <<< "$out"; then
  ok "R1 还原绿：14/14"
else
  bad "R1 还原没绿"
fi

# R2：module.json 改 horon-graph 的 order 22→21，不重生成
backup_file modules/memory/module.json
python3 - "$REPO/modules/memory/module.json" <<'PY'
import json, sys
p = sys.argv[1]
data = json.load(open(p, encoding='utf-8'))
for page in data['pages']:
    if page['key'] == 'horon-graph':
        page['order'] = 21
open(p, 'w', encoding='utf-8').write(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
PY
if (cd "$REPO" && node tools/harness-manifest/generate.mjs --check > "$TMP/r2-manifest.log" 2>&1); then
  bad "R2 manifest:check 没红"
else
  grep -aq '未重新生成' "$TMP/r2-manifest.log" && ok "R2 红：manifest:check 发现生成物未重生成" || bad "R2 manifest:check 报错不是「未重新生成」"
fi
out="$(cd "$REPO" && node --test modules/memory/test/pages-contract.test.mjs 2>&1)"
grep -aq '页面 key / 标签 / order 必须与旧包一致' <<< "$out" && ok "R2 红：契约测试报冻结面不一致" || bad "R2 契约测试没红"
restore_file modules/memory/module.json
if (cd "$REPO" && node tools/harness-manifest/generate.mjs --check >/dev/null 2>&1); then
  ok "R2 还原绿：manifest:check ok"
else
  bad "R2 还原没绿"
fi

# R3：去掉 install.ts 的 publishKit(null)（开发改的是样式清理）
backup_file modules/memory/src/client/install.ts
python3 - "$REPO/modules/memory/src/client/install.ts" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
old = "      publishKit(createKit(t))\n      return () => publishKit(null)"
assert old in s, 'install.ts 里找不到 kit 清理段'
open(p, 'w', encoding='utf-8').write(s.replace(old, "      publishKit(createKit(t))"))
PY
rebuild
out="$(cd "$REPO" && node --test modules/memory/test/pages.test.mjs 2>&1)"
if grep -aq '卸载时样式与套件一起摘掉' <<< "$out" && grep -aqE '^ℹ fail 1$' <<< "$out"; then
  ok "R3 红：去掉套件清理 → 入口卸载测试失败（pass 8 / fail 1）"
else
  bad "R3 没红"
fi
restore_file modules/memory/src/client/install.ts
rebuild
out="$(cd "$REPO" && node --test modules/memory/test/pages.test.mjs 2>&1)"
grep -aqE '^ℹ pass 9$' <<< "$out" && ok "R3 还原绿：9/9" || bad "R3 还原没绿"

# R5：入口去掉同 key 冲突的旧插件优先（slotHasKey 恒 false）
backup_file packages/dsh-harness/src/client/entry/apply.ts
python3 - "$REPO/packages/dsh-harness/src/client/entry/apply.ts" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
old = "function slotHasKey(ctx: HarnessClientContext, slot: string, key: string): boolean {\n  try {"
assert old in s, 'apply.ts 里找不到 slotHasKey'
open(p, 'w', encoding='utf-8').write(s.replace(old, "function slotHasKey(ctx: HarnessClientContext, slot: string, key: string): boolean {\n  return false\n  try {"))
PY
rebuild
out="$(cd "$REPO" && node --test packages/dsh-harness/test/entry.test.mjs 2>&1)"
if grep -aq '同 key 冲突时插槽/旧插件优先' <<< "$out" && grep -aqE '^ℹ fail 1$' <<< "$out"; then
  ok "R5 红：去掉旧插件优先 → 同 key 冲突测试失败（12/1）"
else
  bad "R5 没红"
fi
restore_file packages/dsh-harness/src/client/entry/apply.ts
rebuild
out="$(cd "$REPO" && node --test packages/dsh-harness/test/entry.test.mjs 2>&1)"
grep -aqE '^ℹ pass 13$' <<< "$out" && ok "R5 还原绿：13/13" || bad "R5 还原没绿"

# R6：入口 selectPages 跳过 memory 页（验证驾驶舱测试还守着四页 Horon）
backup_file packages/dsh-harness/src/client/entry/pages.ts
python3 - "$REPO/packages/dsh-harness/src/client/entry/pages.ts" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
old = "    if (moduleId === '' || !active.has(moduleId)) continue"
assert old in s, 'pages.ts 里找不到 selectPages 过滤行'
open(p, 'w', encoding='utf-8').write(s.replace(old, old + "\n    if (moduleId === 'memory') continue"))
PY
rebuild
out="$(cd "$REPO" && node --test modules/shell/test/shell.cockpit.test.mjs 2>&1)"
if grep -aq '入口按模块清单把页面登记进 cockpit.page' <<< "$out" && grep -aq '关掉模块行后它的标签消失' <<< "$out" && grep -aqE '^ℹ fail 2$' <<< "$out"; then
  ok "R6 红：入口跳过 memory 页 → 驾驶舱两条测试失败（16/2）"
else
  bad "R6 没红"
fi
restore_file packages/dsh-harness/src/client/entry/pages.ts
rebuild
out="$(cd "$REPO" && node --test modules/shell/test/shell.cockpit.test.mjs 2>&1)"
grep -aqE '^ℹ pass 18$' <<< "$out" && ok "R6 还原绿：18/18" || bad "R6 还原没绿"

# R7：标签兜底改成返回 key（验证「内核表没有的页退回 module.json label」）
backup_file packages/dsh-harness/src/client/entry/labels.ts
python3 - "$REPO/packages/dsh-harness/src/client/entry/labels.ts" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
old = "    return page.label\n  }\n}"
assert old in s, 'labels.ts 里找不到兜底 return page.label'
open(p, 'w', encoding='utf-8').write(s.replace(old, "    return page.key\n  }\n}"))
PY
rebuild
out="$(cd "$REPO" && node --test packages/dsh-harness/test/entry.test.mjs 2>&1)"
if grep -aq '页面标签走 locale' <<< "$out" && grep -aqE '^ℹ fail 1$' <<< "$out"; then
  ok "R7 红：标签兜底改坏 → locale 标签测试失败（12/1）"
else
  bad "R7 没红"
fi
restore_file packages/dsh-harness/src/client/entry/labels.ts
rebuild
out="$(cd "$REPO" && node --test packages/dsh-harness/test/entry.test.mjs 2>&1)"
grep -aqE '^ℹ pass 13$' <<< "$out" && ok "R7 还原绿：13/13" || bad "R7 还原没绿"

step "3b. nx 缓存探针：改 harness 入口源码后 mod-memory:test 会不会重跑"
# 第一次（副本没有 .nx 缓存）：build + test 都真跑。
if ( cd "$REPO" && env NX_DAEMON=false NX_SOCKET_DIR="$TMP/nx-sock" pnpm -s nx run mod-memory:test --output-style=static > "$TMP/nx-first.log" 2>&1 ); then
  # 只改 harness 浏览器入口（在 dsh-harness:build 的 inputs 里，不在 mod-memory:test 的 inputs 里）。
  backup_file packages/dsh-harness/src/client/entry/labels.ts
  printf '\n// probe: nx cache invalidation\n' >> "$REPO/packages/dsh-harness/src/client/entry/labels.ts"
  if ( cd "$REPO" && env NX_DAEMON=false NX_SOCKET_DIR="$TMP/nx-sock" pnpm -s nx run mod-memory:test --output-style=static > "$TMP/nx-second.log" 2>&1 ); then
    if grep -aq 'nx run mod-memory:test.*existing outputs match the cache' "$TMP/nx-second.log" && grep -aq 'nx run dsh-harness:build' "$TMP/nx-second.log"; then
      info "改 harness 入口源码后：dsh-harness:build 重跑，但 mod-memory:test 缓存命中（project.json 的 test inputs 没含它实际执行的 dist/**）→ 单跑 mod-memory:verify 可能拿到旧结果；dsh-harness:test 会兜住入口变化"
    else
      info "nx 第二次运行没有复现「build 重跑 + mod-memory:test 缓存命中」（看 $TMP/nx-second.log）"
    fi
  else
    info "nx 第二次运行失败（看 $TMP/nx-second.log），跳过缓存结论"
  fi
  restore_file packages/dsh-harness/src/client/entry/labels.ts
else
  info "nx 在副本里没跑起来（看 $TMP/nx-first.log），跳过缓存探针"
fi

step "4. 入口 dispose→apply 重入探针（vm：kit undefined→object、活跃样式 1 份）"
cat > "$TMP/reentry.mjs" <<'EOF'
import { createRuntime, installEntry, settle } from '__REPO__/modules/memory/test/_client-harness.mjs'
const runtime = createRuntime({ fetch: async () => ({ ok: true, status: 200, text: async () => '{}', json: async () => ({}) }) })
const horonStyles = () => runtime.document.styles.filter((s) => s.attributes['data-plugin-css'] === 'dsh-horon/plugin.css')
const active = () => horonStyles().filter((s) => s.removed !== true).length
const mountOk = () => {
  try {
    runtime.mountPage('client.ConsolePage.js', 'ConsolePage')
    return true
  } catch (error) {
    return String(error.message).includes('__dshMemoryKit') ? false : String(error.message)
  }
}
let bad = 0
const check = (cond, msg) => {
  if (cond) console.log('  ok ' + msg)
  else {
    bad += 1
    console.error('  ASSERT FAIL ' + msg)
  }
}
const h1 = installEntry(runtime)
await settle(runtime)
check(mountOk() === true, 'apply#1 后套件已发布（页面块能拿到 __dshMemoryKit）')
check(active() === 1, 'apply#1 后活跃 dsh-horon 样式 1 份')
h1.dispose()
check(mountOk() === false, 'dispose#1 后套件摘掉（页面块因 __dshMemoryKit 缺失而拒绝挂载）')
check(active() === 0, 'dispose#1 后活跃样式 0 份')
const h2 = installEntry(runtime)
await settle(runtime)
check(mountOk() === true, 'apply#2（重入）后套件重新发布')
check(active() === 1, 'apply#2 后活跃样式仍 1 份（不叠标签）')
const h3 = installEntry(runtime)
await settle(runtime)
check(active() === 1, 'apply#3（未 dispose 再 apply）样式仍 1 份（幂等）')
h3.dispose()
h2.dispose()
check(active() === 0, '全部 dispose 后活跃样式 0 份')
process.exit(bad === 0 ? 0 : 1)
EOF
sed -i "s#__REPO__#$REPO#" "$TMP/reentry.mjs"
if node "$TMP/reentry.mjs"; then
  ok "重入探针：kit undefined→object、活跃样式各 1 份"
else
  bad "重入探针失败"
fi

step "5. check-isolated 复跑（端口 $PORT / 隔离 HOME + DSH_HOME；只装 dsh-harness）"
STORE="$(cd "$WORKTREE" && pnpm store path 2>/dev/null | tail -1 || true)"
run_iso() { # $1=LANG $2=输出文件
  local lang="$1" out="$2" store_env=()
  if [ -n "$STORE" ]; then store_env=(npm_config_store_dir="$STORE"); fi
  ( cd "$REPO" && env -u LC_ALL -u LANGUAGE LANG="$lang" HOME="$ISO_HOME" "${store_env[@]}" \
      HARNESS_CHECK_PORT="$PORT" HARNESS_CHECK_ISO_ROOT="$ISO_ROOT" \
      node tools/harness-manifest/check-isolated.mjs ) > "$out" 2>&1
}
run_iso zh_CN.UTF-8 "$TMP/check-isolated-zh.log"; rc=$?
grep -aE '结果：|端口已释放|残留进程' "$TMP/check-isolated-zh.log" | tail -3 | sed 's/^/    /'
if [ "$rc" -eq 0 ] && grep -aq '45 PASS / 0 FAIL' "$TMP/check-isolated-zh.log"; then
  ok "check-isolated（zh 界面、隔离 HOME）：45 PASS / 0 FAIL"
else
  bad "check-isolated 失败（rc=$rc）"
fi
if grep -aq '默认：/home/xirizhi/work/tmp/' "$TMP/check-isolated-zh.log" && ! grep -aq '默认：/home/xirizhi/.horon' "$TMP/check-isolated-zh.log"; then
  ok "四页 Horon 的默认数据目录落在隔离 HOME（不是真 ~/.horon）"
else
  bad "默认数据目录没有落在隔离 HOME"
fi
if [ ! -e "$ISO_HOME/.horon" ]; then
  ok "隔离 HOME 下没有创建 .horon（四页只读状态，未落数据）"
else
  bad "隔离 HOME 下出现了 .horon"
fi
if grep -qE 'process\.env\.HOME|HOME=' "$WORKTREE/tools/harness-manifest/check-isolated.mjs"; then
  info "check-isolated.mjs 里有 HOME 相关设置"
else
  info "check-isolated.mjs 自身不设置 HOME（只钉 DSH_HOME）→ 必须像本脚本这样从外部给 HOME 才能保证不碰真 ~/.horon"
fi
run_iso C.UTF-8 "$TMP/check-isolated-en.log"; rc_en=$?
grep -aE '结果：|FAIL 异常|hover' "$TMP/check-isolated-en.log" | head -3 | sed 's/^/    /'
if [ "$rc_en" -ne 0 ]; then
  info "LANG=C.UTF-8 下 check-isolated 失败（rc=$rc_en）：开屏弹窗按钮名是中文（继续/关闭），英文界面关不掉 → 复跑需 zh 界面"
else
  info "LANG=C.UTF-8 下 check-isolated 也通过（未复现 zh 依赖，记录）"
fi

step "6. 地界与残留"
BRANCH="$(git -C "$WORKTREE" rev-parse --abbrev-ref HEAD)"
[ "$BRANCH" = "wp/me2" ] && ok "分支 wp/me2" || bad "分支不是 wp/me2（$BRANCH）"
DIRTY="$(git -C "$WORKTREE" status --porcelain | grep -v 'docs/plan/checks/me2' | wc -l)"
[ "$DIRTY" = "0" ] && ok "工作树除检查产物外干净" || bad "工作树有其它改动（$DIRTY 行）"
if git -C "$WORKTREE" diff --quiet 2416652..HEAD -- packages/dsh-horon; then
  ok "packages/dsh-horon 一行未改（2416652..HEAD）"
else
  bad "packages/dsh-horon 被改过"
fi
if [ "$(git -C "$WORKTREE" rev-parse HEAD)" = "df28d0169cc547221eb444f402f4765b199c97dc" ]; then
  ok "HEAD = df28d01（被检查的提交）"
else
  info "HEAD 已不是 df28d01（可能是检查提交之后）：$(git -C "$WORKTREE" rev-parse --short HEAD)"
fi
if ss -ltn 2>/dev/null | grep -qE ":$PORT "; then bad "端口 $PORT 未释放"; else ok "端口 $PORT 已释放"; fi
if pgrep -af "dsh/lib/bin.js web.*--port $PORT" | grep -v pgrep | grep -v 'grep' >/dev/null; then bad "有残留 DSH 进程（$PORT）"; else ok "无残留 DSH 进程（$PORT）"; fi

step "汇总"
echo "  PASS=$pass FAIL=$fail"
if [ "${CHK_KEEP:-0}" = "1" ]; then
  echo "  CHK_KEEP=1：保留临时目录 $TMP（日志 $LOG）"
else
  rm -rf "$TMP"
  echo "  已清理临时目录 $TMP"
fi
[ "$fail" -eq 0 ] || exit 1
echo "ME2 检查探测全部通过"
