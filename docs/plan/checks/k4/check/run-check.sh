#!/usr/bin/env bash
# K4（libs/kernel）检查脚本 —— 从零重跑检查子代理的全部探测。
#
# 用法：
#   bash docs/plan/checks/k4/check/run-check.sh
#   K4_ROOT=/path/to/worktree bash .../run-check.sh     # 指定被测工作树
#
# 规矩（与 M1-CHECK.md 一致）：
#   - 不改被测工作树的任何文件（只读；唯一例外是 pnpm install 可能更新 node_modules，
#     不是 git 跟踪文件，脚本末尾会用 git status 证明工作树仍干净）。
#   - 所有临时文件落在 $K4_WORK（默认 /tmp/k4-check-work），开始时整个删掉重建，
#     所以删掉临时目录也能从零重跑。
#   - 不启动 DSH、不监听端口、不访问 127.0.0.1:13080 / :3080、不读 ~/.dsh。
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_ROOT="$(cd "$SCRIPT_DIR/../../../../.." && pwd)"  # check → k4 → checks → plan → docs → 工作树根
K4_ROOT="${K4_ROOT:-$DEFAULT_ROOT}"
K4_WORK="${K4_WORK:-/tmp/k4-check-work}"

if [ ! -f "$K4_ROOT/libs/kernel/src/http-auth.ts" ]; then
  echo "找不到 $K4_ROOT/libs/kernel/src/http-auth.ts：请用 K4_ROOT 指定 K4 工作树" >&2
  exit 2
fi
case "$K4_WORK" in
  *"/worktrees/"*|"$K4_ROOT"|"")
    echo "K4_WORK=$K4_WORK 不能是工作树或工作树内的目录（反向验证要在副本里改坏）" >&2
    exit 2
    ;;
esac

rm -rf "$K4_WORK"
mkdir -p "$K4_WORK/logs"
export K4_ROOT K4_WORK
export DSH_HOME="$K4_WORK/dsh-home"   # 隔离：本脚本不启动 DSH，仅防止任何代码落到用户 ~/.dsh
export NO_COLOR=1

cd "$K4_ROOT" || exit 2
PASS=0; FAIL=0; INFO=0
step() { # step <名字> <退出码> [期望退出码=0]
  local name="$1" code="$2" want="${3:-0}"
  if [ "$code" = "$want" ]; then echo "  ✅ $name (exit=$code)"; PASS=$((PASS+1));
  else echo "  ❌ $name (exit=$code，期望 $want)"; FAIL=$((FAIL+1)); fi
}
note() { echo "  ℹ️  $1"; INFO=$((INFO+1)); }
run() { # run <日志名> <命令...>；把输出写进 $K4_WORK/logs/<日志名>.log，返回退出码
  local log="$K4_WORK/logs/$1.log"; shift
  "$@" >"$log" 2>&1; local code=$?
  echo "$code"
}

echo "=============================================================="
echo "K4 检查 · 工作树 $K4_ROOT"
echo "临时目录 $K4_WORK   （本次全部探测的可重跑工作区）"
echo "基线 HEAD: $(git rev-parse --short HEAD)  分支: $(git branch --show-current)"
echo "工作树开始时 git status 行数: $(git status --porcelain | wc -l)"
echo "=============================================================="

echo
echo "───── 0. 提交范围：只动 libs/kernel/** 与 docs/plan/worklog/k4/** ─────"
K4_FEAT=$(git log --format=%H --grep='feat(K4)' -1 2>/dev/null || true)
if [ -n "${K4_FEAT:-}" ]; then BASE="$(git rev-parse "${K4_FEAT}^")"; else BASE="$(git rev-parse HEAD~1)"; fi
echo "  K4 代码提交: ${K4_FEAT:-未找到}  比对基线: $BASE"
OUTSIDE="$(git diff --name-only "$BASE"..HEAD | grep -vE '^(libs/kernel/|docs/plan/worklog/k4/|docs/plan/checks/k4/)' || true)"
if [ -z "$OUTSIDE" ]; then echo "  ✅ 提交范围干净（无地界外文件）"; PASS=$((PASS+1)); else echo "  ❌ 出现地界外文件：$OUTSIDE"; FAIL=$((FAIL+1)); fi

echo
echo "───── 1. 鉴权闸：匿名白名单精确性 / 三条鉴权路径 / 拒绝不进 handler / 两包装一致 ─────"
code=$(run probe-auth node "$SCRIPT_DIR/probe-auth.ts"); step "probe-auth" "$code"
grep -E '^(FAIL|===== 汇总)' "$K4_WORK/logs/probe-auth.log" || true

echo
echo "───── 2. 原子写：并发 50/100、跨进程 24 写、失败保留旧文件、清临时文件、0600、三种读错误 ─────"
code=$(run probe-atomic node "$SCRIPT_DIR/probe-atomic.ts"); step "probe-atomic" "$code"
grep -E '^(FAIL|===== 汇总)' "$K4_WORK/logs/probe-atomic.log" || true
code=$(run probe-atomic-xproc node "$SCRIPT_DIR/probe-atomic-xproc.ts"); step "probe-atomic-xproc" "$code"
tail -2 "$K4_WORK/logs/probe-atomic-xproc.log"

echo
echo "───── 3. 数据目录：DSH_HOME 空/空白/未设置、~ 展开、越界拒绝 ─────"
code=$(run probe-datadir node "$SCRIPT_DIR/probe-datadir.ts"); step "probe-datadir" "$code"
grep -E '^(FAIL|===== 汇总)' "$K4_WORK/logs/probe-datadir.log" || true

echo
echo "───── 4. 注册表：disabled / fiber.state / loader 取不到 / rows[0] 根行语义 / 列表路由形状 ─────"
code=$(run probe-registry node "$SCRIPT_DIR/probe-registry.ts"); step "probe-registry" "$code"
grep -E '^(FAIL|===== 汇总)' "$K4_WORK/logs/probe-registry.log" || true
grep -E 'entries\(\) 抛错时|响应体顶层字段|单个模块字段' "$K4_WORK/logs/probe-registry.log" || true

echo
echo "───── 5. 文案表是否真与各包页面 label 对齐 ─────"
code=$(run probe-locale-align node "$SCRIPT_DIR/probe-locale-align.ts"); step "probe-locale-align" "$code"
sed -n '/===== 结论/,$p' "$K4_WORK/logs/probe-locale-align.log" | head -8
grep -E '^(page\.|偏差)' "$K4_WORK/logs/probe-locale-align.log" | head -12 || true

echo
echo "───── 6. 反向验证：11 组破坏（不用开发的 R1–R8），在副本里改坏看 51 条测试是否变红 ─────"
code=$(run probe-breaks node "$SCRIPT_DIR/probe-breaks.ts"); step "probe-breaks" "$code"
grep -E '^(OK|UNEXPECTED|PATCH-FAIL|===== 基线|===== 汇总)' "$K4_WORK/logs/probe-breaks.log" || true

echo
echo "───── 7. 边界与依赖：零运行时依赖、eslint 真扫到、frozen 安装、tsconfig 没放宽 ─────"
node -e '
const p=require(process.env.K4_ROOT+"/libs/kernel/package.json");
const deps=["dependencies","devDependencies","peerDependencies","optionalDependencies"].filter(k=>p[k]&&Object.keys(p[k]).length);
console.log("  依赖字段非空: "+JSON.stringify(deps));
process.exit(deps.length===0?0:1)' ; step "kernel 无任何依赖字段" $?
BAD=$(grep -rhoE "from '[^']+'" libs/kernel/src libs/kernel/test | sed "s/from '//;s/'//" | sort -u | grep -vE '^(node:|\./|\.\./)' || true)
if [ -z "$BAD" ]; then echo "  ✅ 源码/测试只 import node 内置与相对路径"; PASS=$((PASS+1)); else echo "  ❌ 出现第三方 import：$BAD"; FAIL=$((FAIL+1)); fi

code=$(run eslint-libs pnpm exec eslint libs --format json); step "eslint libs" "$code"
node -e '
const r=JSON.parse(require("fs").readFileSync(process.env.K4_WORK+"/logs/eslint-libs.log","utf8"));
const files=r.map(f=>f.filePath);
const kernel=files.filter(f=>f.includes("/libs/kernel/"));
const errs=r.reduce((a,f)=>a+f.errorCount,0), warns=r.reduce((a,f)=>a+f.warningCount,0);
console.log("  eslint 实际 lint 的文件数: "+files.length+"（其中 libs/kernel: "+kernel.length+"）  errors="+errs+" warnings="+warns);
process.exit(kernel.length>=17 && errs===0 ? 0 : 1)' ; step "eslint 真扫到 kernel 的 17 个 src+test 文件且 0 error" $?

code=$(run frozen-install pnpm install --frozen-lockfile --offline); step "pnpm install --frozen-lockfile --offline" "$code"
tail -3 "$K4_WORK/logs/frozen-install.log"

node -e '
const fs=require("fs");
const root=process.env.K4_ROOT;
const harness=JSON.parse(fs.readFileSync(root+"/tsconfig.harness.json","utf8"));
const base=JSON.parse(fs.readFileSync(root+"/tsconfig.base.json","utf8"));
const kernel=JSON.parse(fs.readFileSync(root+"/libs/kernel/tsconfig.json","utf8"));
const want={...base.compilerOptions,...harness.compilerOptions};
const must=["strict","noUncheckedIndexedAccess","exactOptionalPropertyTypes","verbatimModuleSyntax","isolatedModules","noEmit"];
const bad=must.filter(k=>want[k]===true && kernel.compilerOptions[k]!==undefined && kernel.compilerOptions[k]!==want[k]);
const extra=Object.keys(kernel.compilerOptions).filter(k=>!(k in want));
console.log("  继承链要求的严格项: "+must.join(",")+"（全部 true）");
console.log("  kernel tsconfig 只额外设置: "+JSON.stringify(extra));
console.log("  放宽/覆盖严格项: "+JSON.stringify(bad));
process.exit(bad.length===0?0:1)' ; step "tsconfig 没放宽任何严格项" $?

echo
echo "───── 8. 接线：kernel 是否进了 verify 范围 / affected / agent:verify / dsh-api 清单 ─────"
code=$(run kernel-verify pnpm -s nx run kernel:verify --skip-nx-cache --output-style=static); step "nx run kernel:verify --skip-nx-cache" "$code"
grep -E '^ℹ (tests|pass|fail|skipped|todo|cancelled)' "$K4_WORK/logs/kernel-verify.log" | head -8

code=$(run kernel-typecheck pnpm -s nx run kernel:typecheck --skip-nx-cache); step "nx run kernel:typecheck" "$code"

OUT=$(pnpm -s nx show projects --with-target verify 2>/dev/null | tr -d '\r')
if echo "$OUT" | grep -qx 'kernel'; then echo "  ✅ nx show projects --with-target verify 含 kernel"; PASS=$((PASS+1)); else echo "  ❌ verify 范围里没有 kernel"; FAIL=$((FAIL+1)); fi
AFF=$(pnpm -s nx show projects --affected --files=libs/kernel/src/atomic-json.ts 2>/dev/null | tr -d '\r' | tr '\n' ',')
if echo "$AFF" | grep -q 'kernel'; then echo "  ✅ nx affected（改 kernel 文件）含 kernel：$AFF"; PASS=$((PASS+1)); else echo "  ❌ affected 不含 kernel：$AFF"; FAIL=$((FAIL+1)); fi

code=$(run inventory-check pnpm -s nx run dsh-api:inventory:check --skip-nx-cache); step "dsh-api:inventory:check（内核没写 ctx.get('loader')，清单不该变）" "$code"
KENT=$(node libs/dsh-api/scripts/inventory.mjs --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const arr=j.entries??j.items??j;const list=Array.isArray(arr)?arr:Object.values(arr).flat();console.log(list.length+"|"+list.filter(e=>JSON.stringify(e).includes("libs/kernel")).length)})')
echo "  dsh-api 清单条目数 | 其中来自 libs/kernel 的：$KENT"

echo "  ── agent:verify --affected 的实际覆盖范围（重点看 nx-verify 那一行）"
code=$(run agent-verify-affected pnpm agent:verify --affected --base="$BASE" --head=HEAD); step "pnpm agent:verify --affected --base=$BASE --head=HEAD" "$code"
grep -E 'nx-verify|摘要|agent:verify →' "$K4_WORK/logs/agent-verify-affected.log" || true

echo
echo "───── 9. 文档漂移（只记录，不判失败）─────"
ACTUAL=$(node --test libs/kernel/test/*.test.ts 2>&1 | sed -n 's/^ℹ tests //p' | head -1)
README_N=$(sed -n 's/.*node --test`，\([0-9]*\) 条.*/\1/p' libs/kernel/README.md | head -1)
if [ "$README_N" = "$ACTUAL" ]; then echo "  ✅ README 写的测试条数（$README_N）与实际（$ACTUAL）一致"; PASS=$((PASS+1));
else note "README 写的测试条数（$README_N）与实际（$ACTUAL）不一致"; fi
COMMON_N=$(node -e 'import(process.env.K4_ROOT+"/libs/kernel/src/locale.ts").then(m=>{const k=Object.keys(m.KERNEL_MESSAGES);console.log(k.filter(x=>x.startsWith("common.")).length+"|"+k.filter(x=>x.startsWith("page.")).length+"|"+k.length)})' 2>/dev/null || true)
note "KERNEL_MESSAGES 实际：common=$(echo "$COMMON_N" | cut -d'|' -f1) page=$(echo "$COMMON_N" | cut -d'|' -f2) 合计=$(echo "$COMMON_N" | cut -d'|' -f3)（RESULT.md 写「15 条 common.*」）"

echo
echo "───── 10. 工作树是否仍然干净（证明检查全程只读）─────"
DIRTY=$(git status --porcelain | wc -l)
echo "  git status --porcelain 行数: $DIRTY"
if [ "$DIRTY" = "0" ]; then echo "  ✅ 工作树干净"; PASS=$((PASS+1)); else echo "  ⚠️  工作树有改动（若只是本次检查产物则是预期）"; git status --porcelain | head; fi

echo
echo "=============================================================="
echo "汇总：通过 $PASS 项，失败 $FAIL 项，记录 $INFO 项"
echo "日志目录：$K4_WORK/logs"
echo "=============================================================="
[ "$FAIL" = "0" ] || exit 1
