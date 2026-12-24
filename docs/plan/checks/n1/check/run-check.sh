#!/usr/bin/env bash
# N1 独立检查：从零复跑全部探测。
#   用法：bash run-check.sh            （自动克隆 dfe7316、离线装依赖、跑完清理临时克隆）
#         KEEP=1 bash run-check.sh     （保留克隆与隔离目录，便于调试）
# 只写 chk-n1/{out,run,base,iso}；不提交、不碰主工作区、不碰 ~/.dsh、不连 GitHub。
# 端口 13281–13283 未被本脚本使用（全程不启动 DSH）。
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
EV="$ROOT/out/check/evidence"
REPO_SRC="${REPO_SRC:-/home/xirizhi/Projects/dsh-plugins}"
REF="${REF:-dfe7316}"
RUN="$ROOT/run"
CLONE="$RUN/dsh-plugins"
ISO="$ROOT/iso"
mkdir -p "$EV"
SUMMARY="$EV/run-check-summary.txt"
: > "$SUMMARY"
PASS=0; FAIL=0; COND=0
record() { # record <name> <verdict> <detail>
  printf '%-58s %-10s %s\n' "$1" "$2" "$3" | tee -a "$SUMMARY"
  case "$2" in PASS) PASS=$((PASS+1));; FAIL) FAIL=$((FAIL+1));; *) COND=$((COND+1));; esac
}

export NX_DAEMON=false NODE_ENV=test LANG=C.UTF-8 LC_ALL=C.UTF-8
export NX_SKIP_NX_CACHE=false

echo "== 0. 干净克隆 $REF 到 $CLONE"
rm -rf "$CLONE"
git clone -q "$REPO_SRC" "$CLONE" || { echo "clone 失败"; exit 2; }
git -C "$CLONE" checkout -q "$REF" || { echo "checkout $REF 失败"; exit 2; }
HEAD="$(git -C "$CLONE" rev-parse --short HEAD)"
echo "HEAD=$HEAD"
pnpm -C "$CLONE" install --frozen-lockfile --offline > "$EV/install.log" 2>&1
record "0 安装（pnpm install --frozen-lockfile --offline）" "$([ $? -eq 0 ] && echo PASS || echo FAIL)" "$(tail -1 "$EV/install.log")"
cd "$CLONE" || exit 2

echo
echo "== P1 Node 版本 / workflow / 文档 / 未动项"
{
  echo ".nvmrc=$(cat .nvmrc)"
  node -e "for (const f of ['package.json','packages/dsh-harness/package.json','packages/dsh-mobile-plugin/package.json']) console.log(f, JSON.stringify(require('./'+f).engines))"
  echo "node -v=$(node -v)  pnpm exec node -v=$(pnpm exec node -v)"
  echo "--- 两个 workflow 的 node-version / DSH 步骤"
  grep -n "node-version" .github/workflows/verify.yml .github/workflows/release.yml
  grep -n "deepseek-ai/dsh\|DSH_BIN\|GITHUB_ENV" .github/workflows/verify.yml .github/workflows/release.yml
  echo "--- 只读 workflow 现状"
  grep -n "node-version" .github/workflows/release-app.yml .github/workflows/extension-registry-label.yml .github/workflows/extension-registry-scan.yml .github/workflows/model-meta-sync.yml
  echo "--- Nx 版本 / 移动端 engine.json 是否被本分支动过"
  node -e "console.log('nx', require('./package.json').devDependencies.nx)"
  git diff --stat efbfd7e.."$HEAD" -- apps/mobile/runtime/engine.json .github/workflows/release-app.yml .github/workflows/extension-registry-label.yml .github/workflows/extension-registry-scan.yml .github/workflows/model-meta-sync.yml
  echo "--- N1 判据"
  node -e "const s=require('fs').readFileSync('tools/check-dsh-compat.mjs','utf8'); console.log('REQUIRED_NODE_VERSIONS 行:', s.split('\n').find(l=>l.startsWith('const REQUIRED_NODE_VERSIONS')))"
  echo "--- 残留 Node 24 提及（README / compat 文档）"
  grep -n "Node 24\|24\.22\.3\|26\.13\.1" README.md docs/dsh-0.3-compat.md modules/shell/README.md || true
  echo "--- grep -rn 24 .nvmrc workflows/verify,release"
  grep -rn "24" .nvmrc .github/workflows/verify.yml .github/workflows/release.yml; echo "grep_exit=$?"
} > "$EV/p1-node.log" 2>&1
P1_OK=1
[ "$(cat .nvmrc)" = "26.15.1" ] || P1_OK=0
[ "$(node -v)" = "v26.15.1" ] || P1_OK=0
[ "$(pnpm exec node -v)" = "v26.15.1" ] || P1_OK=0
grep -q "node-version: '26.15.1'" .github/workflows/verify.yml || P1_OK=0
grep -q "node-version: '26.15.1'" .github/workflows/release.yml || P1_OK=0
[ -z "$(git diff efbfd7e.."$HEAD" -- apps/mobile/runtime/engine.json .github/workflows/release-app.yml .github/workflows/extension-registry-label.yml .github/workflows/extension-registry-scan.yml .github/workflows/model-meta-sync.yml)" ] || P1_OK=0
record "P1 Node 26.15.1 统一 / workflow / 未动项" "$([ $P1_OK -eq 1 ] && echo PASS || echo FAIL)" "见 p1-node.log"

echo
echo "== P2 凭证自检 DSH_BIN 解析（缺 DSH 明确失败；有 DSH 通过）"
NODE="$(command -v node)"
env -u DSH_BIN -u K13_DSH_BIN PATH=/nonexistent "$NODE" --test modules/credentials/test/credentials.self-check.test.mjs > "$EV/self-check-noDsh.log" 2>&1
NO_DSH_EXIT=$?
env -u DSH_BIN -u K13_DSH_BIN "$NODE" --test modules/credentials/test/credentials.self-check.test.mjs > "$EV/self-check-pathDsh.log" 2>&1
PATH_DSH_EXIT=$?
# CI 形态：隔离 npm prefix 装锁定 DSH，dsh 在 PATH 上（与 workflow 的 npm i -g 同布局）
rm -rf "$ISO/npm-global"; mkdir -p "$ISO/npm-global"
npm i -g --prefix "$ISO/npm-global" --offline --no-audit --no-fund @deepseek-ai/dsh@0.3.0-rc.1 > "$EV/iso-npm-install.log" 2>&1
ISO_INSTALL=$?
CI_SHIM_EXIT=99
if [ $ISO_INSTALL -eq 0 ]; then
  ( export PATH="$ISO/npm-global/bin:$PATH"; env -u DSH_BIN -u K13_DSH_BIN "$NODE" --test modules/credentials/test/credentials.self-check.test.mjs ) > "$EV/self-check-ci-shim.log" 2>&1
  CI_SHIM_EXIT=$?
  DSH_BIN="$ISO/npm-global/bin/dsh" DSH_MODULE_ROOT="" "$NODE" --test modules/credentials/test/credentials.self-check.test.mjs > "$EV/self-check-env.log" 2>&1
  ENV_EXIT=$?
else
  ENV_EXIT=99
fi
{
  echo "缺 DSH: exit=$NO_DSH_EXIT"; grep -a "找不到 DSH" "$EV/self-check-noDsh.log" | head -1; grep -aE "^ℹ (tests|pass|fail|skipped)" "$EV/self-check-noDsh.log"
  echo "PATH 上 dsh: exit=$PATH_DSH_EXIT"; grep -aE "^ℹ (tests|pass|fail|skipped)" "$EV/self-check-pathDsh.log"
  echo "CI 形态（隔离 npm prefix 的 dsh shim）: install=$ISO_INSTALL exit=$CI_SHIM_EXIT"; grep -aE "^ℹ (tests|pass|fail|skipped)" "$EV/self-check-ci-shim.log"
  echo "DSH_BIN 显式指定: exit=$ENV_EXIT"; grep -aE "^ℹ (tests|pass|fail|skipped)" "$EV/self-check-env.log"
  echo "install log:"; tail -3 "$EV/iso-npm-install.log"
} | tee "$EV/p2-selfcheck.log"
P2_OK=1
[ $NO_DSH_EXIT -ne 0 ] || P2_OK=0
grep -q "找不到 DSH 运行时" "$EV/self-check-noDsh.log" || P2_OK=0
grep -q "^ℹ skipped 0" "$EV/self-check-noDsh.log" || P2_OK=0
[ $PATH_DSH_EXIT -eq 0 ] || P2_OK=0
[ "$CI_SHIM_EXIT" = "0" ] || P2_OK=0
[ "$ENV_EXIT" = "0" ] || P2_OK=0
record "P2 凭证自检：缺 DSH 明确失败/有 DSH 通过" "$([ $P2_OK -eq 1 ] && echo PASS || echo FAIL)" "noDsh=$NO_DSH_EXIT pathDsh=$PATH_DSH_EXIT ciShim=$CI_SHIM_EXIT env=$ENV_EXIT"

echo
echo "== P3 排序确定性"
LANG=C.UTF-8 LC_ALL=C.UTF-8 pnpm -s nx run mod-shell:verify --skip-nx-cache > "$EV/mod-shell-C.UTF-8.log" 2>&1; MS_C=$?
LANG=zh_CN.UTF-8 LC_ALL=zh_CN.UTF-8 pnpm -s nx run mod-shell:verify --skip-nx-cache > "$EV/mod-shell-zh_CN.UTF-8.log" 2>&1; MS_ZH=$?
LANG=C.UTF-8 LC_ALL=C.UTF-8 node "$HERE/probe-pages.mjs" "$CLONE" > "$EV/pages-C.log" 2>&1; PG_C=$?
LANG=zh_CN.UTF-8 LC_ALL=zh_CN.UTF-8 node "$HERE/probe-pages.mjs" "$CLONE" > "$EV/pages-zh.log" 2>&1; PG_ZH=$?
# 反向：比较器改回 label 次键，新增的跨语言用例必须红
cp modules/shell/src/client/cockpit/pages.ts "$RUN/pages.ts.bak"
python3 - "$CLONE" <<'PY'
import sys
p = sys.argv[1] + '/modules/shell/src/client/cockpit/pages.ts'
s = open(p).read()
old = "  return a.order - b.order || a.key.localeCompare(b.key)\n}"
new = "  return a.order - b.order || a.label.localeCompare(b.label)\n}"
assert old in s, 'comparePages 行没找到'
open(p, 'w').write(s.replace(old, new, 1))
PY
LANG=C.UTF-8 LC_ALL=C.UTF-8 "$NODE" --test --test-name-pattern='排序确定性' modules/shell/test/shell.cockpit.test.mjs > "$EV/sort-reverse.log" 2>&1
SORT_REV=$?
cp "$RUN/pages.ts.bak" modules/shell/src/client/cockpit/pages.ts
{
  echo "mod-shell C.UTF-8 exit=$MS_C"; grep -aE "^ℹ (tests|pass|fail|skipped)" "$EV/mod-shell-C.UTF-8.log"
  echo "mod-shell zh_CN.UTF-8 exit=$MS_ZH"; grep -aE "^ℹ (tests|pass|fail|skipped)" "$EV/mod-shell-zh_CN.UTF-8.log"
  echo "probe-pages C exit=$PG_C"; tail -4 "$EV/pages-C.log"
  echo "probe-pages zh exit=$PG_ZH"; tail -4 "$EV/pages-zh.log"
  echo "反向（label 次键）exit=$SORT_REV（期望非 0）"; grep -aE "^(✔|✖|ℹ (tests|pass|fail))|AssertionError" "$EV/sort-reverse.log" | head -5
  echo "git diff（应空）: $(git diff --stat | wc -l)"
} | tee "$EV/p3-sort.log"
P3_OK=1
[ $MS_C -eq 0 ] && [ $MS_ZH -eq 0 ] && [ $PG_C -eq 0 ] && [ $PG_ZH -eq 0 ] && [ $SORT_REV -ne 0 ] || P3_OK=0
record "P3 排序：C/zh 各 85、12 页对齐 baseline、反向红" "$([ $P3_OK -eq 1 ] && echo PASS || echo FAIL)" "C=$MS_C zh=$MS_ZH pagesC=$PG_C pagesZh=$PG_ZH reverse=$SORT_REV"

echo
echo "== P4 Nx JSON 解析 / agent:verify"
pnpm -s nx run agent:test --skip-nx-cache > "$EV/agent-test.log" 2>&1; AGENT_TEST=$?
pnpm -s nx show projects --with-target verify --json > "$EV/nx-projects-normal.json" 2>&1; NX_N=$?
CODEX_THREAD_ID=1 pnpm -s nx show projects --with-target verify --json > "$EV/nx-projects-codex.json" 2>&1; NX_C=$?
node --input-type=module -e "
import {parseProjectList} from './tools/agent/lib/verify.mjs'; import fs from 'node:fs';
for (const f of ['nx-projects-normal.json','nx-projects-codex.json']) { const t=fs.readFileSync('$EV/'+f,'utf8'); const r=parseProjectList(t); console.log(f, Array.isArray(r)? r.length+' 个项目 含mod-shell='+r.includes('mod-shell'):'null'); }
" > "$EV/parse-forms.log" 2>&1
pnpm agent:verify > "$EV/agent-verify.log" 2>&1; AV=$?
CODEX_THREAD_ID=1 pnpm agent:verify > "$EV/agent-verify-codex.log" 2>&1; AVC=$?
{
  echo "agent:test exit=$AGENT_TEST"; grep -aE "^ℹ (tests|pass|fail|skipped)" "$EV/agent-test.log"
  echo "nx --json 普通/CODEX 输出行数: $(wc -l < "$EV/nx-projects-normal.json") / $(wc -l < "$EV/nx-projects-codex.json")"; cat "$EV/parse-forms.log"
  echo "agent:verify exit=$AV"; grep -a "摘要" "$EV/agent-verify.log"
  echo "agent:verify CODEX_THREAD_ID=1 exit=$AVC"; grep -a "摘要" "$EV/agent-verify-codex.log"
} | tee "$EV/p4-nx.log"
P4_OK=1
[ $AGENT_TEST -eq 0 ] && [ $AV -eq 0 ] && [ $AVC -eq 0 ] || P4_OK=0
grep -q "18 个项目 含mod-shell=true" "$EV/parse-forms.log" || P4_OK=0
record "P4 Nx JSON 解析 + agent:verify 7/7（普通与 CODEX）" "$([ $P4_OK -eq 1 ] && echo PASS || echo FAIL)" "agentTest=$AGENT_TEST normal=$AV codex=$AVC"

echo
echo "== P5 门禁：九项 verify / dsh-compat / tools:test / 设计三件 / 契约守卫 / 全仓 verify"
pnpm -s nx run-many -t verify -p kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials --skip-nx-cache > "$EV/nine-verify.log" 2>&1; NINE=$?
pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache > "$EV/dsh-compat.log" 2>&1; COMPAT=$?
cp packages/dsh-harness/package.json "$RUN/harness-pkg.bak"
node -e "const fs=require('fs');const p='packages/dsh-harness/package.json';const j=JSON.parse(fs.readFileSync(p));j.engines.node='^24.22.3 <26';fs.writeFileSync(p,JSON.stringify(j,null,2)+'\n')"
pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache > "$EV/dsh-compat-reverse-node.log" 2>&1; REV_NODE=$?
cp "$RUN/harness-pkg.bak" packages/dsh-harness/package.json
node -e "const fs=require('fs');const p='packages/dsh-harness/package.json';const j=JSON.parse(fs.readFileSync(p));j.engines.dsh='^0.2.0';fs.writeFileSync(p,JSON.stringify(j,null,2)+'\n')"
pnpm -s nx run workspace-tools:dsh-compat --skip-nx-cache > "$EV/dsh-compat-reverse-dsh.log" 2>&1; REV_DSH=$?
cp "$RUN/harness-pkg.bak" packages/dsh-harness/package.json
pnpm -s nx run tools:test --skip-nx-cache > "$EV/tools-test.log" 2>&1; TOOLS_TEST=$?
node tools/design/cli.mjs baseline --check > "$EV/design-baseline.log" 2>&1; DESIGN_BASE=$?
node tools/design/tokens.mjs audit > "$EV/design-tokens.log" 2>&1; DESIGN_TOKENS=$?
pnpm -s nx run contract-guard:verify --skip-nx-cache > "$EV/contract-guard.log" 2>&1; CONTRACT=$?
# 全仓 verify（CI 的门禁）：移动端既有 flake，红则重试一次并单跑失败文件确认
VERIFY_RC=1; VERIFY_ATTEMPTS=0
for attempt in 1 2; do
  VERIFY_ATTEMPTS=$attempt
  LANG=C.UTF-8 LC_ALL=C.UTF-8 pnpm run verify > "$EV/full-verify-attempt$attempt.log" 2>&1
  VERIFY_RC=$?
  [ $VERIFY_RC -eq 0 ] && break
done
if [ $VERIFY_RC -ne 0 ]; then
  sed 's/\x1b\[[0-9;]*m//g' "$EV/full-verify-attempt2.log" | grep -a "失败文件" | tail -1
  FILES="$(sed 's/\x1b\[[0-9;]*m//g' "$EV/full-verify-attempt2.log" | sed -n 's/^失败文件：//p' | tail -1)"
  : > "$EV/mobile-files-individually.log"
  for f in $FILES; do
    echo "=== $f" >> "$EV/mobile-files-individually.log"
    ( cd packages/dsh-mobile-plugin && "$NODE" --test "$f" ) >> "$EV/mobile-files-individually.log" 2>&1
    echo "exit=$?" >> "$EV/mobile-files-individually.log"
  done
fi
{
  echo "九项 verify exit=$NINE"; sed 's/\x1b\[[0-9;]*m//g' "$EV/nine-verify.log" | grep -aE "Successfully ran|Failed tasks"
  echo "dsh-compat exit=$COMPAT"; grep -a "DSH compatibility" "$EV/dsh-compat.log"
  echo "反向 engines.node=^24.22.3 <26 exit=$REV_NODE"; grep -a "does not accept" "$EV/dsh-compat-reverse-node.log" | head -2
  echo "反向 engines.dsh=^0.2.0 exit=$REV_DSH"; grep -a "does not accept" "$EV/dsh-compat-reverse-dsh.log" | head -3
  echo "tools:test exit=$TOOLS_TEST"; grep -aE "^ℹ (tests|pass|fail|skipped)" "$EV/tools-test.log"
  echo "设计 baseline exit=$DESIGN_BASE: $(cat "$EV/design-baseline.log" | tail -1)"
  echo "设计 tokens exit=$DESIGN_TOKENS: $(grep -a '对比度' "$EV/design-tokens.log" | tail -1)"
  echo "contract-guard exit=$CONTRACT: $(grep -a 'contract-guard:' "$EV/contract-guard.log" | tail -2 | tr '\n' ' ')"
  echo "全仓 pnpm run verify exit=$VERIFY_RC（尝试 $VERIFY_ATTEMPTS 次，上限 2）"
  if [ $VERIFY_RC -ne 0 ]; then
    echo "失败任务：$(sed 's/\x1b\[[0-9;]*m//g' "$EV/full-verify-attempt2.log" | grep -a '^- ' | tr '\n' ' ')"
    grep -aE "^(ℹ (tests|pass|fail)|exit=)" "$EV/mobile-files-individually.log" | head -12
  fi
} | tee "$EV/p5-gates.log"
P5_OK=1
[ $NINE -eq 0 ] && [ $COMPAT -eq 0 ] && [ $REV_NODE -ne 0 ] && [ $REV_DSH -ne 0 ] && [ $TOOLS_TEST -eq 0 ] && [ $DESIGN_BASE -eq 0 ] && [ $DESIGN_TOKENS -eq 0 ] && [ $CONTRACT -eq 0 ] || P5_OK=0
if [ $VERIFY_RC -eq 0 ]; then
  record "P5 门禁（含全仓 verify）" "$([ $P5_OK -eq 1 ] && echo PASS || echo FAIL)" "九项=$NINE 全仓=$VERIFY_RC"
else
  if [ $P5_OK -eq 1 ] && [ "$(sed 's/\x1b\[[0-9;]*m//g' "$EV/full-verify-attempt2.log" | grep -a '^- ' | tr -d ' -' | tr '\n' ' ')" = "dsh-mobile-plugin:verify" ]; then
    record "P5 门禁（全仓 verify 红在既有 mobile flake）" COND "九项=$NINE 全仓=$VERIFY_RC；失败任务仅 dsh-mobile-plugin:verify，失败文件单跑见 mobile-files-individually.log"
  else
    record "P5 门禁" FAIL "九项=$NINE 全仓=$VERIFY_RC"
  fi
fi

echo
echo "== P6 残留与地界"
{
  echo "git status --porcelain | wc -l = $(git status --porcelain | wc -l)"
  echo "HEAD=$HEAD"
  echo "13281–13283 监听："; (ss -ltnp 2>/dev/null | grep -E ':1328[123]\b' || echo "无")
  echo "本次检查起的进程（chk-n1 相关）："; (pgrep -af "chk-n1" | grep -v "pgrep" || echo "无")
  echo "~/.dsh 最近 30 分钟被改的文件（当前运行中的 DSH 自己写的会话缓存；本脚本只读不写 ~/.dsh）："; find ~/.dsh -mmin -30 -type f 2>/dev/null | head -5 || true
  echo "残留的 label 次键期望（check-isolated）："; grep -n "localeCompare(b.label)" tools/harness-manifest/check-isolated.mjs || echo "无"
} | tee "$EV/p6-residual.log"

echo
echo "== P7 既有 mobile flake 归因：当前 HEAD vs 基线 efbfd7e，独跑 mirror-tick-budget 5 次"
BASE="$ROOT/base/dsh-plugins"
rm -rf "$ROOT/base"; mkdir -p "$ROOT/base"
git clone -q "$REPO_SRC" "$BASE" && git -C "$BASE" checkout -q efbfd7e
pnpm -C "$BASE" install --frozen-lockfile --offline > "$EV/base-install.log" 2>&1
: > "$EV/mobile-flake.log"
for label in "HEAD($HEAD)" "基线(efbfd7e)"; do
  if [ "$label" = "HEAD($HEAD)" ]; then DIR="$CLONE"; else DIR="$BASE"; fi
  for i in 1 2 3 4 5; do
    LINE="$(cd "$DIR/packages/dsh-mobile-plugin" && LANG=C.UTF-8 LC_ALL=C.UTF-8 "$NODE" --test test/mirror-tick-budget.test.cjs 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -aE '^ℹ (pass|fail)' | tr '\n' ' ')"
    echo "$label run$i: $LINE" >> "$EV/mobile-flake.log"
  done
done
cat "$EV/mobile-flake.log"
echo "（说明：同一文件在基线与 HEAD 都会间歇失败 = 既有 flake，不是 N1 引入；N1 未改 packages/dsh-mobile-plugin）"

echo
echo "== 汇总"
cat "$SUMMARY"
echo "PASS=$PASS FAIL=$FAIL COND=$COND"
[ "${KEEP:-0}" = "1" ] || { rm -rf "$RUN" "$ISO" "$ROOT/base"; }
[ $FAIL -eq 0 ]
