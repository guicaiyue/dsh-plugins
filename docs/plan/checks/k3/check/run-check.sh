#!/usr/bin/env bash
# K3（libs/dsh-api）检查脚本：从零重跑 CHECK.md 里的全部探测。
#
#   bash docs/plan/checks/k3/check/run-check.sh
#
# 默认临时目录 /home/xirizhi/work/tmp/2026-12-23/chk-k3（可用 CHK_K3_TMP 覆盖，只允许在
# /home/xirizhi/work/tmp 或 /tmp 下）。工作树只读：所有改文件的探测都在临时副本里做；
# 副本的 node_modules 与 libs/dsh-api/node_modules 软链回工作树，但不跑 pnpm install（只跑
# --lockfile-only 校验），不会动工作树。
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
K3_ROOT="$(cd "$SCRIPT_DIR/../../../../.." && pwd)"
TMP_ROOT="${CHK_K3_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-k3}"
WORK="$TMP_ROOT/run"
AFF="$TMP_ROOT/aff"
OUT="$WORK/.chk"
BACKUP="$WORK/.backup"
case "$TMP_ROOT" in
  /home/xirizhi/work/tmp/*|/tmp/*) ;;
  *) echo "refuse: CHK_K3_TMP ($TMP_ROOT) must be under /home/xirizhi/work/tmp or /tmp"; exit 1 ;;
esac

PASS=0
FAIL=0
INFO=0
pass() { PASS=$((PASS + 1)); echo "PASS  $*"; }
fail() { FAIL=$((FAIL + 1)); echo "FAIL  $*"; }
info() { INFO=$((INFO + 1)); echo "INFO  $*"; }
say() { echo; echo "== $* =="; }

LAST_OUT=""
LAST_RC=0

# run <desc> <want-exit> <cmd...>
run() {
  local desc="$1" want="$2"
  shift 2
  echo "  \$ $*"
  LAST_OUT=$("$@" 2>&1)
  LAST_RC=$?
  if [ "$LAST_RC" -eq "$want" ]; then
    pass "$desc (exit=$LAST_RC)"
  else
    fail "$desc (want exit=$want, got $LAST_RC)"
    printf '%s\n' "$LAST_OUT" | sed 's/^/    /' | head -n 20
  fi
  return 0
}

show() { printf '%s\n' "${1:-$LAST_OUT}" | sed 's/^/    /' | head -n "${2:-8}"; }

contains() { # desc, needle
  if printf '%s' "$LAST_OUT" | grep -qF -- "$2"; then pass "$1"; else fail "$1（输出里没有: $2）"; fi
}

not_contains() { # desc, needle
  if printf '%s' "$LAST_OUT" | grep -qF -- "$2"; then fail "$1（输出里不该有: $2）"; else pass "$1"; fi
}

assert_node() { # desc, js, [args...]
  local desc="$1" js="$2"
  shift 2
  local out rc
  out=$(node -e "$js" "$@" 2>&1)
  rc=$?
  if [ "$rc" -eq 0 ]; then
    pass "$desc"
    [ -n "$out" ] && printf '%s\n' "$out" | sed 's/^/    /' | head -n 4
  else
    fail "$desc"
    printf '%s\n' "$out" | sed 's/^/    /' | head -n 12
  fi
}

backup_file() { mkdir -p "$BACKUP/$(dirname "$1")"; cp "$1" "$BACKUP/$1"; }
restore_file() { cp "$BACKUP/$1" "$1"; }

cleanup() {
  cd "$K3_ROOT" 2>/dev/null || true
  rm -rf "$WORK" "$AFF"
}
trap cleanup EXIT

# ---------------------------------------------------------------------------
say "0. 工作树与提交"
git -C "$K3_ROOT" log --oneline -4 | sed 's/^/  /'
status_out=$(git -C "$K3_ROOT" status --porcelain -- . ':(exclude)docs/plan/checks/k3')
if [ -z "$status_out" ]; then
  pass "除 docs/plan/checks/k3 外工作树没有改动（开发文件未被检查者修改）"
else
  fail "除 docs/plan/checks/k3 外还有改动："
  printf '%s\n' "$status_out" | sed 's/^/    /'
fi

# ---------------------------------------------------------------------------
say "1. 从零准备副本并跑基线"
if [ ! -d "$K3_ROOT/node_modules" ]; then
  echo "缺少 $K3_ROOT/node_modules，无法在副本里跑 tsc；先 pnpm install。"
  exit 1
fi
rm -rf "$WORK"
mkdir -p "$WORK" "$OUT"
( cd "$K3_ROOT" && tar --exclude=node_modules --exclude=.nx --exclude=.git -cf - . ) | ( cd "$WORK" && tar -xf - )
ln -s "$K3_ROOT/node_modules" "$WORK/node_modules"
ln -s "$K3_ROOT/libs/dsh-api/node_modules" "$WORK/libs/dsh-api/node_modules"
cd "$WORK"
for f in \
  libs/dsh-api/api-inventory.json \
  libs/dsh-api/dsh-api.md \
  libs/dsh-api/tsconfig.json \
  libs/dsh-api/scripts/inventory.mjs \
  packages/dsh-context-domains/lib/compaction.js \
  packages/dsh-leftpanel/index.js ; do
  backup_file "$f"
done
echo "  copy=$WORK (node_modules 与 libs/dsh-api/node_modules 软链回工作树)"

run "清单 --check（基线）" 0 node libs/dsh-api/scripts/inventory.mjs --check
contains "基线清单 102 条 / 五种 kind 计数" "102 entries (service 11, inject 33, event 12, slot 36, page 10)"
contains "基线清单 check ok" "inventory:check ok"

run "dsh-api:typecheck 的等价命令 tsc -p libs/dsh-api/tsconfig.json" 0 node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json

run "清单结构/抽样/via/inject/page-slot 口径（probe-inventory）" 0 node "$SCRIPT_DIR/probe-inventory.mjs" "$WORK"
show "$LAST_OUT" 60

# ---------------------------------------------------------------------------
say "2. 类型入口有没有放水"
echo "  2.1 有效编译配置（tsc --showConfig）"
node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json --showConfig > "$OUT/showconfig.json" 2>&1
assert_node "extends tsconfig.harness.json 后严格项全在：strict/noUncheckedIndexedAccess/exactOptionalPropertyTypes/verbatimModuleSyntax/isolatedModules/noEmit" '
const fs=require("fs");
const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
const c=j.compilerOptions;
const want={strict:true,noUncheckedIndexedAccess:true,exactOptionalPropertyTypes:true,verbatimModuleSyntax:true,isolatedModules:true,noEmit:true,rootDir:"./src"};
for(const [k,v] of Object.entries(want)){ if(c[k]!==v) throw new Error(k+"="+JSON.stringify(c[k])+" want "+v); }
if(!Array.isArray(c.types)||c.types.length!==0) throw new Error("types="+JSON.stringify(c.types));
if(j.files.length!==4) throw new Error("files="+JSON.stringify(j.files));
console.log(JSON.stringify({strict:c.strict,noUncheckedIndexedAccess:c.noUncheckedIndexedAccess,exactOptionalPropertyTypes:c.exactOptionalPropertyTypes,verbatimModuleSyntax:c.verbatimModuleSyntax,isolatedModules:c.isolatedModules,noEmit:c.noEmit,skipLibCheck:c.skipLibCheck,rootDir:c.rootDir,types:c.types,files:j.files}));
' "$OUT/showconfig.json"

echo "  2.2 src 里只有类型再导出（无 any / @ts-ignore / 运行时代码）"
if grep -nE '@ts-(ignore|expect-error|nocheck)|\bany\b' libs/dsh-api/src/*.ts > "$OUT/any.txt" 2>&1; then
  fail "src 里出现 any/@ts-ignore"
  sed 's/^/    /' "$OUT/any.txt" | head -n 10
else
  pass "src 里没有 any / @ts-ignore / @ts-expect-error / @ts-nocheck"
fi
run "发烟编译（noEmit=false）到临时 outDir" 0 node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json --noEmit false --outDir "$OUT/emit" --declaration false --declarationMap false
assert_node "四个入口编译产物都没有运行时代码（去掉注释后每份只剩 export {};）" '
const fs=require("fs"),path=require("path");
const dir=process.argv[1];
const files=fs.readdirSync(dir).filter((f)=>f.endsWith(".js")).sort();
if(files.length!==4) throw new Error("emitted files="+files.length+" "+files.join(","));
for(const f of files){
  let s=fs.readFileSync(path.join(dir,f),"utf8");
  s=s.replace(/\/\*[\s\S]*?\*\//g,"").replace(/\/\/[^\n]*/g,"").replace(/\s+/g,"");
  if(s!=="export{};") throw new Error(f+" 有运行时代码: "+s.slice(0,80));
}
console.log("emitted js: "+files.join(", ")+" -> 全部只有 export {};");
' "$OUT/emit"

echo "  2.3 types:[] 有没有把必要的类型环境弄丢"
cat > libs/dsh-api/src/zz-type-probe.ts <<'EOF'
export const buf: Buffer = Buffer.alloc(0)
EOF
run "当前 types:[] 下，src 用 Node 全局 Buffer 会报错（环境被挡住，符合纯类型入口）" 2 node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json
contains "Buffer 报错是 TS2591 Cannot find name" "Cannot find name 'Buffer'"
node -e 'const fs=require("fs");const p="libs/dsh-api/tsconfig.json";const j=JSON.parse(fs.readFileSync(p,"utf8"));delete j.compilerOptions.types;fs.writeFileSync(p,JSON.stringify(j,null,2)+"\n")'
run "去掉 types:[] 后同一个探针仍然报错（本机 @types/node 不会被自动加载，types:[] 没丢东西）" 2 node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json
node -e 'const fs=require("fs");const p="libs/dsh-api/tsconfig.json";const j=JSON.parse(fs.readFileSync(p,"utf8"));j.compilerOptions.types=["node"];fs.writeFileSync(p,JSON.stringify(j,null,2)+"\n")'
run "显式 types:[node] 才通过（说明 Node 类型环境本来就在，只是不自动注入）" 0 node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json
restore_file libs/dsh-api/tsconfig.json
rm -f libs/dsh-api/src/zz-type-probe.ts
run "还原 tsconfig 后基线绿" 0 node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json

echo "  2.4 反向验证：换成 DSH 0.3 里不存在的服务名 sessionArchiver（不是开发的 apiProxy）"
if [ -d /home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai ]; then
  if grep -rlE 'sessionArchiver' /home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai --include='*.ts' --include='*.d.ts' > "$OUT/upstream.txt" 2>/dev/null; then
    fail "DSH 0.3 上游树里竟然有 sessionArchiver"
    sed 's/^/    /' "$OUT/upstream.txt" | head -n 5
  else
    pass "DSH 0.3 上游树（@deepseek-ai 包）里没有 sessionArchiver（0 处）"
  fi
else
  info "上游 DSH 树不存在，跳过 sessionArchiver 在 DSH 里的存在性核对"
fi
cat > libs/dsh-api/src/zz-reverse-probe.ts <<'EOF'
import type { Context } from './host.js'

// 反向验证探针：DSH 0.3 不存在的服务名 sessionArchiver
export function probe(ctx: Context): unknown {
  return ctx.sessionArchiver
}
EOF
run "红：ctx.sessionArchiver 被 tsc 拒绝" 2 node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json
contains "红是 TS2339 Property 'sessionArchiver' does not exist on type 'Context'" "Property 'sessionArchiver' does not exist on type 'Context'"
cat > libs/dsh-api/src/zz-reverse-probe.ts <<'EOF'
import type { SessionArchiverService } from './browser.js'
export type Probe = SessionArchiverService
EOF
run "红：从 ./browser.js 要一个不存在的类型名也被拒绝" 2 node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json
contains "红是 TS2305 no exported member 'SessionArchiverService'" "has no exported member 'SessionArchiverService'"
rm -f libs/dsh-api/src/zz-reverse-probe.ts
run "还原绿：删掉探针后 tsc 退出 0" 0 node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json

echo "  2.5 消费者探针：从四个入口取类型（tsconfig.harness.json 严格设置）"
mkdir -p modules/zz-consumer
cat > modules/zz-consumer/tsconfig.json <<'EOF'
{
  "extends": "../../tsconfig.harness.json",
  "include": ["probe.ts"]
}
EOF
cat > modules/zz-consumer/probe.ts <<'EOF'
import type { Context, Service, DshApiInventory, DshApiKind } from '@dsh-harness/dsh-api'
import type { Context as HostContext, CredentialRef, ToolDefinition } from '@dsh-harness/dsh-api/host'
import type { SlotMap, LocaleId, ThemePreference, StoreDecl } from '@dsh-harness/dsh-api/browser'
import type { DshApiUse } from '@dsh-harness/dsh-api/inventory'

export type Probe = {
  ctx: Context
  service: Service
  host: HostContext
  ref: CredentialRef
  tool: ToolDefinition
  slotMap: SlotMap
  locale: LocaleId
  theme: ThemePreference
  store: StoreDecl
  inv: DshApiInventory
  kind: DshApiKind
  use: DshApiUse
}
EOF
run "消费者从 . / /host / /browser / /inventory 取类型编译通过" 0 node node_modules/typescript/bin/tsc -p modules/zz-consumer/tsconfig.json
rm -rf modules/zz-consumer

# ---------------------------------------------------------------------------
say "3. 清单对不对：抽样、via、inject、slot/page（probe-inventory 已在第 1 节跑）"
echo "  3.1 逐条 file:line 已核（probe-inventory 第 2 项）；再贴 5 条服务的 grep 形式"
for pair in "skills:packages/dsh-context-domains/lib/catalog.js" "agents:packages/dsh-context-domains/lib/projects.js" "llm:packages/dsh-context-domains/lib/compaction.js" "configEditor:packages/dsh-horon/index.js" "pluginManager:packages/dsh-context-domains/lib/plugins.js"; do
  name=${pair%%:*}
  file=${pair##*:}
  echo "  --- service $name"
  grep -nE "ctx\??\.get\??\.?\(\s*'$name'\)" "$file" | sed 's/^/    /' | head -n 3
done
echo "  3.2 任务书字面 grep 只命中 3/11（另 8 处是 ctx.get?. / ctx?.get?.）；README/BLOCKED 已写明，核实需带 \\??"
grep -rnE "ctx\.get\(\s*'(agentPresets|configEditor|credentials|llm|pluginManager)'\)" packages --include='*.js' --include='*.ts' --include='*.tsx' 2>/dev/null | grep -v node_modules | grep -v 'packages/dsh-mobile-plugin/' | sed 's/^/    /'

# ---------------------------------------------------------------------------
say "4. 漏项探测：自己搜一遍（probe-missing + AST 盲区实测）"
run "漏项账目：serviceOf 15 处/7 名字 + scope.on 1 处 + 动态 ctx.get" 0 node "$SCRIPT_DIR/probe-missing.mjs" "$WORK"
show "$LAST_OUT" 60

echo "  4.1 别名接收者/helper 包装/动态参数确实不被清单抓到（副本里加探针，--check 仍绿）"
mkdir -p packages/zz-probe-alias
cat > packages/zz-probe-alias/index.js <<'EOF'
export function wire(ctx, scope, name) {
  ctx.get(name)
  scope.on('ghost/alias-event', () => {})
  serviceOf(ctx, 'ghostHelperService')
}
EOF
run "泄漏形态探针（ctx.get(name) / scope.on / serviceOf）不触发 --check（假通过盲区）" 0 node libs/dsh-api/scripts/inventory.mjs --check
echo "  （对照）同文件 const 的动态参数会被解析到："
mkdir -p packages/zz-probe-const
cat > packages/zz-probe-const/index.js <<'EOF'
const SERVICE = 'ghostConstService'
export function wire(ctx) { ctx.get(SERVICE) }
EOF
run "同文件 const 做参数时 --check 会红（total 103 / service 12）" 1 node libs/dsh-api/scripts/inventory.mjs --check
contains "const 解析生效" "\"total\": 103"
rm -rf packages/zz-probe-alias packages/zz-probe-const

echo "  4.2 对象形式 inject / 非数组 ctx.inject 在仓库里是否存在（存在就说明漏了）"
if grep -rnE "inject\s*[:=]\s*\{|ctx\??\.inject\s*\(\s*\{" packages libs modules --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.ts' --include='*.tsx' 2>/dev/null | grep -v node_modules | grep -vE '/(test|tests|docs|scripts|locale|design|skills)/' | grep -vE '\.(test|spec)\.' > "$OUT/object-inject.txt"; then
  fail "发现了对象形式 inject（清单未扫这种形式）"
  sed 's/^/    /' "$OUT/object-inject.txt" | head -n 10
else
  pass "扫描范围内没有 inject: { … } / ctx.inject({ … }) 对象形式（当前无漏）"
fi
if grep -rnE "ctx\??\.inject\s*\(\s*[^\[]" packages libs modules --include='*.js' --include='*.mjs' --include='*.ts' --include='*.tsx' 2>/dev/null | grep -v node_modules | grep -v 'packages/dsh-mobile-plugin/' | grep -vE '/(test|tests|docs|scripts)/' | grep -vE '\.(test|spec)\.' | grep -vE 'ctx\??\.inject\s*\(\s*$' > "$OUT/non-array-inject.txt"; then
  info "有非数组形式的 ctx.inject 调用（见下），逐条判断是否真漏："
  sed 's/^/    /' "$OUT/non-array-inject.txt" | head -n 10
else
  pass "扫描范围内 ctx.inject 调用全是数组字面量（唯一的非数组形式 ctx.inject(names, …) 在已排除的 packages/dsh-mobile-plugin/lib/client.js:469）"
fi

# ---------------------------------------------------------------------------
say "5. 清单会不会假通过"
echo "  5.1 加一条新的源码（覆盖五种 kind）→ --check 必须红"
mkdir -p packages/zz-probe
cat > packages/zz-probe/index.js <<'EOF'
export function probe(ctx, scope) {
  ctx.get('ghostServiceA')
  ctx.on?.('ghost/eventA', () => {})
  ctx.slots.inject('ghost.slotA', () => {})
  ctx.slots.register({ name: 'cockpit.page', key: 'ghost-page' }, () => null)
  ctx.inject(['ghostDependency'], () => {})
}
export const inject = ['ghostDeclared']
EOF
run "新增 5 种 kind 探针 → --check 红" 1 node libs/dsh-api/scripts/inventory.mjs --check
contains "期望 total 109" "\"total\": 109"
contains "期望计数 12/35/13/38/11" "service 12 · inject 35 · event 13 · slot 38 · page 11"
rm -rf packages/zz-probe

echo "  5.2 删/改一条已有源码（去掉 llm 的 ctx.get）→ --check 必须红"
sed -i "s/return ctx.get('llm')/return undefined \/\/ probe/" packages/dsh-context-domains/lib/compaction.js
run "删掉一处 service 使用 → --check 红" 1 node libs/dsh-api/scripts/inventory.mjs --check
contains "期望 total 101 / service 10" "service 10 · inject 33 · event 12 · slot 36 · page 10"
restore_file packages/dsh-context-domains/lib/compaction.js

echo "  5.3 注释/字符串里的调用 → --check 仍绿（AST 不当证据）"
cat >> packages/dsh-leftpanel/index.js <<'EOF'
// ctx.get('ghostInComment') ctx.on('ghost/comment-event')
export const __probeString = "ctx.get('ghostInString') ctx.slots.inject('ghost.slotInString')"
EOF
run "注释+字符串里的伪调用不产生条目（--check 绿）" 0 node libs/dsh-api/scripts/inventory.mjs --check
restore_file packages/dsh-leftpanel/index.js

echo "  5.4 modules/ 与 libs/ 两个扫描根都真的被扫"
mkdir -p modules/zz-probe
printf "export const x = (ctx) => ctx.get('ghostFromModules')\n" > modules/zz-probe/index.js
run "modules/ 下新增调用 → --check 红" 1 node libs/dsh-api/scripts/inventory.mjs --check
rm -rf modules/zz-probe
mkdir -p libs/zz-probe
printf "export const x = (ctx) => ctx.slots.inject('ghost.from.libs', () => {})\n" > libs/zz-probe/index.js
run "libs/ 下新增调用 → --check 红" 1 node libs/dsh-api/scripts/inventory.mjs --check
contains "libs 探针算 slot" "slot 37"
rm -rf libs/zz-probe

echo "  5.5 手改 dsh-api.md / api-inventory.json → --check 必须红"
printf '\n手改一行\n' >> libs/dsh-api/dsh-api.md
run "手改 md → --check 红" 1 node libs/dsh-api/scripts/inventory.mjs --check
contains "md diff 指到第 138 行" "dsh-api.md: 与源码生成结果不一致"
restore_file libs/dsh-api/dsh-api.md
node -e 'const fs=require("fs");const p="libs/dsh-api/api-inventory.json";const j=JSON.parse(fs.readFileSync(p,"utf8"));j.total=101;fs.writeFileSync(p,JSON.stringify(j,null,2)+"\n")'
run "手改 json → --check 红" 1 node libs/dsh-api/scripts/inventory.mjs --check
contains "json diff 显示 total 101/102" "\"total\": 101"
restore_file libs/dsh-api/api-inventory.json

echo "  5.6 --roots 带不存在的根：--json 跳过；--check 只能对默认 roots 用"
run "--json --roots packages,no-such-root" 0 bash -c 'node libs/dsh-api/scripts/inventory.mjs --json --roots packages,no-such-root > .chk/roots.json 2>&1'
assert_node "--json 结果：roots=packages,no-such-root、skippedRoots=[no-such-root]、total=102" '
const j=require(process.argv[1]);
if(j.roots.join(",")!=="packages,no-such-root"||j.skippedRoots.join(",")!=="no-such-root"||j.total!==102) throw new Error(JSON.stringify({roots:j.roots,skipped:j.skippedRoots,total:j.total}));
console.log("roots="+j.roots.join(",")+" skipped="+j.skippedRoots.join(",")+" total="+j.total);
' "$OUT/roots.json"
run "--check --roots packages,no-such-root 会红（因为清单里记着默认 roots；不是崩溃）" 1 node libs/dsh-api/scripts/inventory.mjs --check --roots packages,no-such-root
contains "红的原因：roots 元数据差异" "no-such-root"
info "--check 只能按清单自己的 roots 校验；要用非默认 roots 只能 --json/--write（--write 会把 roots 写进文件，别对已提交清单跑）"

echo "  5.7 --write 后必须与 --check 一致"
mkdir -p packages/zz-probe
printf "export const x = (ctx) => ctx.get('ghostWriteService')\n" > packages/zz-probe/index.js
run "--write 重新生成" 0 node libs/dsh-api/scripts/inventory.mjs --write
run "紧接着 --check 绿" 0 node libs/dsh-api/scripts/inventory.mjs --check
assert_node "生成的 JSON 含 ghostWriteService" 'const j=require(require("path").resolve(process.argv[1]));if(!j.entries.some(e=>e.name==="ghostWriteService"))throw new Error("missing");console.log("ghost entries: "+JSON.stringify(j.entries.filter(e=>/ghost/.test(e.name))))' "libs/dsh-api/api-inventory.json"
rm -rf packages/zz-probe
restore_file libs/dsh-api/api-inventory.json
restore_file libs/dsh-api/dsh-api.md
run "还原后 --check 绿" 0 node libs/dsh-api/scripts/inventory.mjs --check

echo "  5.8 排除项：mobile / archify lib / design-system client 不参与（改了不影响 check）"
mkdir -p packages/dsh-mobile-plugin/zz-probe packages/dsh-archify-projects/lib/zz-probe packages/dsh-design-system/client/zz-probe
printf "export const x = (ctx) => ctx.get('ghostMobile')\n" > packages/dsh-mobile-plugin/zz-probe/index.js
printf "export const x = (ctx) => ctx.get('ghostArchifyLib')\n" > packages/dsh-archify-projects/lib/zz-probe/index.js
printf "export const x = (ctx) => ctx.get('ghostDsClient')\n" > packages/dsh-design-system/client/zz-probe/index.js
run "排除目录里加调用 → --check 仍绿" 0 node libs/dsh-api/scripts/inventory.mjs --check
rm -rf packages/dsh-mobile-plugin/zz-probe packages/dsh-archify-projects/lib/zz-probe packages/dsh-design-system/client/zz-probe
run "清掉探针后基线 --check 绿" 0 node libs/dsh-api/scripts/inventory.mjs --check

echo "  5.9 核开发说的数字：去掉 mobile 排除 → 158 条 / mobile 56 条 / 30 文件"
node - <<'NODE'
const fs = require('fs')
const p = 'libs/dsh-api/scripts/inventory.mjs'
let s = fs.readFileSync(p, 'utf8')
const needle = "  'packages/dsh-mobile-plugin': '不在八个合包目标里（M4 搬走），不进主清单',\n"
if (!s.includes(needle)) { console.error('needle not found'); process.exit(1) }
fs.writeFileSync(p, s.replace(needle, ''))
NODE
run "去掉 mobile 排除后生成（只输出到 stdout，不写工作树）" 0 bash -c 'node libs/dsh-api/scripts/inventory.mjs --json > .chk/with-mobile.json 2>&1'
assert_node "with-mobile 账目 = total 158 / mobile 56 / service 38 inject 7 event 5 slot 6 / 30 files" '
const j=require(process.argv[1]);
const mobile=j.entries.filter(e=>e.file.startsWith("packages/dsh-mobile-plugin/"));
const byKind={}; for(const e of mobile) byKind[e.kind]=(byKind[e.kind]||0)+1;
const files=new Set(mobile.map(e=>e.file)).size;
if(j.total!==158||mobile.length!==56||files!==30||byKind.service!==38||byKind.inject!==7||byKind.event!==5||byKind.slot!==6) throw new Error(JSON.stringify({total:j.total,mobile:mobile.length,byKind,files}));
console.log("totalWithMobile="+j.total+" mobileEntries="+mobile.length+" byKind="+JSON.stringify(byKind)+" files="+files);
' "$OUT/with-mobile.json"
restore_file libs/dsh-api/scripts/inventory.mjs
run "还原清单脚本后 --check 绿" 0 node libs/dsh-api/scripts/inventory.mjs --check

# ---------------------------------------------------------------------------
say "6. 依赖钉死（probe-deps + 锁文件 + 安装版本）"
run "package.json / lockfile importer / 实际安装版本（probe-deps）" 0 node "$SCRIPT_DIR/probe-deps.mjs" "$WORK"
show "$LAST_OUT" 80
echo "  6.1 离线 frozen lockfile 校验（不改 lockfile）"
if command -v pnpm >/dev/null 2>&1; then
  run "pnpm install --frozen-lockfile --lockfile-only --offline --ignore-scripts" 0 pnpm install --frozen-lockfile --lockfile-only --offline --ignore-scripts
  if cmp -s pnpm-lock.yaml "$K3_ROOT/pnpm-lock.yaml"; then pass "lockfile 未被改动（package.json 与 lockfile 一致）"; else fail "lockfile 不一致（副本里被改）"; fi
else
  info "本机没有 pnpm，跳过 --lockfile-only"
fi
echo "  6.2 环境事实（不是 K3 缺陷，但会影响类型入口的纯度）"
info "root node_modules 有移动插件的旧线 DSH 包（cordis 4.0.4 / dsh-credentials 0.1.1-rc.2 / dsh-tools 0.1.1-rc.2 / dsh-home-paths 0.3.0-rc.4 / schemastery 3.20.1）；libs/dsh-api 的直连依赖解析到钉版（probe-deps 已核）"
info "tsc --traceResolution 显示：直连 cordis 解析 libs/dsh-api/node_modules/@deepseek-ai/cordis@4.2.0；dsh-client-* 的嵌套 cordis 也是 4.2.0；但 dsh-llm(0.3.0-rc.1) 的 d.ts 里 import 的 @deepseek-ai/dsh-attachment 解析到 root 的 0.1.1-rc.2（DSH 该包未声明它，靠根 hoist 兜底；skipLibCheck:true 让它不报错）"
info "tsconfig.base.json 自带 skipLibCheck:true（K3 未加也未关）：DSH 自己 .d.ts 内部的类型漂移不会被这层抓到；抓到的是再导出符号缺失（TS2305）与 Context 成员缺失（TS2339）"
info "@deepseek-ai/dsh-invariants：上游 DSH 0.3 树里不存在，@deepseek-ai/dsh 的 dependencies 里也没有（与 BLOCKED §1 一致）"

# ---------------------------------------------------------------------------
say "7. 会不会被后续破坏（Nx / 根 verify / CI / affected）"
run "nx show projects --with-target verify" 0 env NX_DAEMON=false node node_modules/nx/dist/bin/nx.js show projects --with-target verify
contains "verify 目标集合里有 dsh-api" "dsh-api"
run "nx show projects --with-target typecheck" 0 env NX_DAEMON=false node node_modules/nx/dist/bin/nx.js show projects --with-target typecheck
contains "typecheck 目标集合里有 dsh-api" "dsh-api"
run "nx show projects --with-target inventory:check" 0 env NX_DAEMON=false node node_modules/nx/dist/bin/nx.js show projects --with-target inventory:check
contains "inventory:check 目标在 dsh-api 上" "dsh-api"
assert_node "根 package.json 的 verify 走 nx run-many -t verify（会覆盖 dsh-api）" '
const p=require(process.argv[1]);
if(!/run-many -t verify/.test(p.scripts.verify)) throw new Error("verify="+p.scripts.verify);
console.log("scripts.verify="+p.scripts.verify);
' "$K3_ROOT/package.json"
if grep -q "nx run-many -t verify pack-check" .github/workflows/verify.yml && grep -q "nx affected -t verify pack-check" .github/workflows/verify.yml; then
  pass "CI verify.yml 同时有 nx run-many -t verify pack-check（main/manual）与 nx affected -t verify pack-check（PR）"
else
  fail "CI verify.yml 没有按预期接 verify"
fi
if [ -d "$K3_ROOT/tools/agent" ]; then info "存在 tools/agent（本检查未预期）"; else info "没有 tools/agent 目录"; fi
if grep -rn "agent:verify" "$K3_ROOT/package.json" "$K3_ROOT/tools" "$K3_ROOT/.github" "$K3_ROOT/nx.json" > "$OUT/agent-verify.txt" 2>/dev/null; then
  info "存在 agent:verify：" && sed 's/^/    /' "$OUT/agent-verify.txt" | head -n 5
else
  info "不存在 agent:verify 脚本；接线完全靠 Nx 自动发现（run-many / affected）"
fi

echo "  7.1 affected：改 packages/ 或 libs/dsh-api 会不会带上 dsh-api"
rm -rf "$AFF"
mkdir -p "$AFF"
( cd "$K3_ROOT" && tar --exclude=node_modules --exclude=.nx --exclude=.git -cf - . ) | ( cd "$AFF" && tar -xf - )
ln -s "$K3_ROOT/node_modules" "$AFF/node_modules"
ln -s "$K3_ROOT/libs/dsh-api/node_modules" "$AFF/libs/dsh-api/node_modules"
git -C "$AFF" init -q
git -C "$AFF" config user.email chk@example.invalid
git -C "$AFF" config user.name chk
git -C "$AFF" add -A >/dev/null
git -C "$AFF" commit -qm base
printf '\n// affected probe\n' >> "$AFF/packages/dsh-cockpit/client.js"
git -C "$AFF" add -A >/dev/null
git -C "$AFF" commit -qm change-cockpit
echo "  \$ (cd aff) nx show projects --affected --base=HEAD~1 --head=HEAD  # 改 packages/dsh-cockpit"
LAST_OUT=$(cd "$AFF" && env NX_DAEMON=false node node_modules/nx/dist/bin/nx.js show projects --affected --base=HEAD~1 --head=HEAD 2>&1)
LAST_RC=$?
if [ "$LAST_RC" -eq 0 ] && printf '%s\n' "$LAST_OUT" | grep -qx "dsh-api"; then
  pass "改 packages/dsh-cockpit → affected 包含 dsh-api（Nx 按 verify inputs 的 packages/**/* 计入）"
else
  fail "改 packages/dsh-cockpit → affected 不含 dsh-api"
fi
show "$LAST_OUT" 6
printf '\n<!-- affected probe -->\n' >> "$AFF/modules/README.md"
git -C "$AFF" add -A >/dev/null
git -C "$AFF" commit -qm change-modules
echo "  \$ (cd aff) nx show projects --affected --base=HEAD~1 --head=HEAD  # 改 modules/README.md"
LAST_OUT=$(cd "$AFF" && env NX_DAEMON=false node node_modules/nx/dist/bin/nx.js show projects --affected --base=HEAD~1 --head=HEAD 2>&1)
LAST_RC=$?
if printf '%s\n' "$LAST_OUT" | grep -qx "dsh-api"; then
  pass "改 modules/README.md → affected 包含 dsh-api"
else
  info "改 modules/README.md（当前 modules/ 下没有 Nx 项目）→ affected 输出为空、不含 dsh-api；PR 的 affected CI 不会跑到，等合入 main 的 run-many 才跑（见 CHECK.md 建议）"
fi
show "$LAST_OUT" 4
printf '\n// affected probe\n' >> "$AFF/libs/dsh-api/scripts/inventory.mjs"
git -C "$AFF" add -A >/dev/null
git -C "$AFF" commit -qm change-libs-api
echo "  \$ (cd aff) nx show projects --affected --base=HEAD~1 --head=HEAD  # 改 libs/dsh-api"
LAST_OUT=$(cd "$AFF" && env NX_DAEMON=false node node_modules/nx/dist/bin/nx.js show projects --affected --base=HEAD~1 --head=HEAD 2>&1)
if printf '%s\n' "$LAST_OUT" | grep -qx "dsh-api"; then pass "改 libs/dsh-api → affected 包含 dsh-api"; else fail "改 libs/dsh-api → affected 不含 dsh-api"; fi
show "$LAST_OUT" 4

# ---------------------------------------------------------------------------
say "8. 报告/数字口径一致性"
assert_node "worklog 三份文件存在" '
const fs=require("fs");
for(const f of ["PROGRESS.md","BLOCKED.md","RESULT.md"]){ if(!fs.existsSync(process.argv[1]+"/docs/plan/worklog/k3/"+f)) throw new Error("missing "+f); }
console.log("PROGRESS.md, BLOCKED.md, RESULT.md ok");
' "$K3_ROOT"
echo "  --- devDependencies 口径说法（实际 17 个全是 @deepseek-ai/*，含 @deepseek-ai/schemastery）"
grep -n "16 个\|17 个" "$K3_ROOT/docs/plan/worklog/k3/PROGRESS.md" "$K3_ROOT/docs/plan/worklog/k3/BLOCKED.md" "$K3_ROOT/docs/plan/worklog/k3/RESULT.md" | sed 's/^/    /' | head -n 12
assert_node "实际 17 个 devDependencies 全部以 @deepseek-ai/ 开头（含 schemastery）" '
const p=require(process.argv[1]+"/libs/dsh-api/package.json");
const names=Object.keys(p.devDependencies);
const non=names.filter(n=>!n.startsWith("@deepseek-ai/"));
if(names.length!==17||non.length) throw new Error(JSON.stringify({count:names.length,non}));
console.log("17/17 全部 @deepseek-ai/*（schemastery 也在内）");
' "$K3_ROOT"
info "PROGRESS/BLOCKED 写「16 个 @deepseek-ai/* + schemastery」而 RESULT 写「17 个 @deepseek-ai/*」；两种口径指同一份 17 项，只是把同属 @deepseek-ai 的 schemastery 拆开数了"

# ---------------------------------------------------------------------------
say "9. 汇总"
echo "PASS=$PASS FAIL=$FAIL INFO=$INFO"
if [ "$FAIL" -eq 0 ]; then
  echo "RESULT: OK（所有硬断言通过；限定条件见 CHECK.md）"
  exit 0
else
  echo "RESULT: FAILED（$FAIL 条硬断言未通过）"
  exit 1
fi
