#!/usr/bin/env bash
# SH2 检查 · 从零重跑全部探测。
#
# 用法：bash docs/plan/checks/sh2/check/run-check.sh
# 临时目录固定为 /home/xirizhi/work/tmp/2026-12-23/chk-sh2（开头删掉重建）；
# 隔离 DSH 端口固定 13197，DSH_HOME 固定为 <临时目录>/iso/home，脚本开头无条件 export
# 并在任何子进程前核对（拒绝 ~/.dsh、拒绝非隔离目录）。
# 所有测试/构建都在临时副本里跑，不写开发工作树（只读源 + 读 git 状态）。
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_SRC="$(cd "$HERE/../../../../.." && pwd)"
TMP="/home/xirizhi/work/tmp/2026-12-23/chk-sh2"
ISO_ROOT="$TMP/iso"
export DSH_HOME="$ISO_ROOT/home"

# 无条件钉死 + 拒绝非隔离目录（子脚本还会再核一次）。
case "$DSH_HOME" in
  "$ISO_ROOT"/*) ;;
  *) echo "REFUSE: DSH_HOME 不是隔离目录（$DSH_HOME）"; exit 2 ;;
esac
if [ "$DSH_HOME" = "/home/xirizhi/.dsh" ]; then
  echo "REFUSE: DSH_HOME 指向真实 ~/.dsh"
  exit 2
fi

FAILURES=0
pass() { echo "PASS $*"; }
fail() { echo "FAIL $*"; FAILURES=$((FAILURES + 1)); }
section() { printf '\n===== %s =====\n' "$*"; }

rm -rf "$TMP"
mkdir -p "$TMP/logs" "$TMP/evidence" "$TMP/backup"
exec > >(tee "$TMP/run-check.log") 2>&1
echo "仓库（只读）：$REPO_SRC"
echo "临时目录：$TMP"
echo "DSH_HOME：$DSH_HOME"

# ── 0. 复制源到临时目录（node_modules 也复制，避免符号链接影响 React 解析） ─────────
section "0. 准备临时副本"
REPO="$TMP/repo"
mkdir -p "$REPO"
rsync -a --exclude node_modules --exclude .git "$REPO_SRC"/ "$REPO"/
while IFS= read -r d; do
  rel="${d#./}"
  mkdir -p "$REPO/$(dirname "$rel")"
  cp -a --reflink=auto "$REPO_SRC/$rel" "$REPO/$rel"
done < <(cd "$REPO_SRC" && find . -name node_modules -type d -prune)
if [ -f "$REPO/packages/dsh-harness/dist/client.js" ]; then
  echo "副本就绪：$(du -sh "$REPO" | cut -f1)"
else
  echo "副本就绪（dist 尚未构建）"
fi
CHECK_DIR="$REPO/docs/plan/checks/sh2/check"
PAGES="$REPO/modules/shell/src/client/cockpit/pages.ts"
cp "$PAGES" "$TMP/backup/pages.ts"
trap 'cp "$TMP/backup/pages.ts" "$PAGES" 2>/dev/null || true' EXIT

# ── 1. 清单与产物 ──────────────────────────────────────────────────────────────
section "1. manifest:check / build / dist 块 / lib 可加载"
if (cd "$REPO" && node tools/harness-manifest/generate.mjs --check) >"$TMP/logs/manifest-check.log" 2>&1; then
  pass "manifest:check"
  tail -1 "$TMP/logs/manifest-check.log"
else
  fail "manifest:check"
  cat "$TMP/logs/manifest-check.log"
fi

if (cd "$REPO" && rm -rf packages/dsh-harness/dist packages/dsh-harness/lib && node tools/harness-manifest/build.mjs) >"$TMP/logs/build.log" 2>&1; then
  pass "build"
  tail -1 "$TMP/logs/build.log"
else
  fail "build"
  tail -40 "$TMP/logs/build.log"
  echo "构建失败，后续探测无意义"; exit 1
fi
echo "dist 块：$(cd "$REPO" && ls packages/dsh-harness/dist/*.js | xargs -n1 basename | tr '\n' ' ')"
echo "lib 行入口：$(cd "$REPO" && ls packages/dsh-harness/lib/index.js packages/dsh-harness/lib/modules/*/*.js | xargs -n1 basename | tr '\n' ' ')"

page_count=$(node -e 'const fs=require("fs"),path=require("path");const dir=process.argv[1];let n=0;for(const d of fs.readdirSync(dir)){const f=path.join(dir,d,"module.json");if(fs.existsSync(f)){n+=JSON.parse(fs.readFileSync(f,"utf8")).pages.length}}process.stdout.write(String(n))' "$REPO/modules")
async_count=$(node -e 'const fs=require("fs");const t=fs.readFileSync(process.argv[1],"utf8");process.stdout.write(String([...t.matchAll(/require\.async\("\.\/client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js"\)/g)].length))' "$REPO/packages/dsh-harness/dist/client.js")
if [ "$page_count" = "$async_count" ] && [ "$page_count" -gt 0 ]; then
  pass "dist 入口的 require.async 计数（$async_count）= 页面数（$page_count）"
else
  fail "require.async 计数（$async_count）≠ 页面数（$page_count）"
fi
echo "entriesOfSlot 在 dist/client.js 里出现次数：$(grep -c 'entriesOfSlot' "$REPO/packages/dsh-harness/dist/client.js" || true)"
echo "页面专有标记 data-dsh-design-system 在入口里出现次数：$(grep -c 'data-dsh-design-system' "$REPO/packages/dsh-harness/dist/client.js" || true)"

if (cd "$REPO" && node -e 'const a=require("./packages/dsh-harness/lib/index.js");const s=require("./packages/dsh-harness/lib/modules/shell/shell.js");const m=require("./packages/dsh-harness/lib/modules/memory/memory.js");console.log(JSON.stringify({index:Object.keys(a).sort(),shell:Object.keys(s).sort(),memory:Object.keys(m).sort()}))') >"$TMP/logs/lib-load.log" 2>&1; then
  pass "lib/index.js 与两个模块行入口可 require"
  cat "$TMP/logs/lib-load.log"
else
  fail "lib 加载失败"
  cat "$TMP/logs/lib-load.log"
fi

# ── 2. sh 模块与 harness 测试 ──────────────────────────────────────────────────
section "2. mod-shell:33 / dsh-harness:16"
if (cd "$REPO" && node --test modules/shell/test) >"$TMP/logs/shell-test.log" 2>&1; then
  pass "modules/shell/test 全过"
else
  fail "modules/shell/test 有失败"
fi
grep -E '^ℹ (tests|pass|fail|skipped|todo) ' "$TMP/logs/shell-test.log" | tail -5

if (cd "$REPO" && node --test packages/dsh-harness/test tools/harness-manifest/test) >"$TMP/logs/harness-test.log" 2>&1; then
  pass "dsh-harness + harness-manifest 测试全过"
else
  fail "dsh-harness 测试有失败"
fi
grep -E '^ℹ (tests|pass|fail|skipped|todo) ' "$TMP/logs/harness-test.log" | tail -5

# ── 3. 八个旧包（902） ─────────────────────────────────────────────────────────
section "3. 八个旧包测试（旧包未被改坏）"
OLD8=(dsh-cockpit dsh-leftpanel dsh-design-system dsh-context-domains dsh-horon dsh-plugin-updater dsh-credentials-vaultwarden dsh-archify-projects)
old8_total=0
for p in "${OLD8[@]}"; do
  out="$TMP/logs/old8-$p.log"
  if (cd "$REPO" && NODE_ENV=test pnpm -s --dir "packages/$p" test) >"$out" 2>&1; then
    if grep -aqE 'Tests  [0-9]+ passed' "$out"; then
      n=$(grep -aE 'Tests  [0-9]+ passed' "$out" | tail -1 | sed -E 's/.*Tests  ([0-9]+) passed.*/\1/')
      okc=$(grep -aE 'Tests  [0-9]+ passed' "$out" | tail -1 | sed -E 's/.*passed \(([0-9]+)\).*/\1/')
    else
      n=$(grep -aE '^ℹ tests ' "$out" | tail -1 | awk '{print $3}')
      okc=$(grep -aE '^ℹ pass ' "$out" | tail -1 | awk '{print $3}')
    fi
    expected=$(node -e 'const b=require(process.argv[1]); const v=b.expectedPerPackage?.[process.argv[2]]; process.stdout.write(v===undefined?"":String(v))' "$REPO/tools/baseline/verify-baseline.json" "$p")
    if [ "$n" = "$expected" ] && [ "$okc" = "$expected" ]; then
      pass "旧包 $p：tests=$n pass=$okc（基线 $expected）"
    else
      fail "旧包 $p：tests=$n pass=$okc，基线 $expected"
    fi
  else
    fail "旧包 $p 测试失败（exit != 0）"
    tail -25 "$out"
    continue
  fi
  old8_total=$((old8_total + n))
  if grep -aqE '^ℹ (fail|skipped|todo) [1-9]' "$out"; then
    fail "旧包 $p 有 fail/skipped/todo"
  fi
done
if [ "$old8_total" -eq 902 ]; then
  pass "八个旧包合计 tests=$old8_total（902）"
else
  fail "八个旧包合计 tests=$old8_total（期望 902）"
fi

# ── 4. 选择器 / 新旧 DOM 对照 ───────────────────────────────────────────────────
section "4. 选择器与 DOM 对照（旧包 vs 新实现）"
if node "$CHECK_DIR/selectors-probe.mjs" "$REPO" >"$TMP/logs/selectors.log" 2>&1; then
  pass "选择器对照"
else
  fail "选择器对照"
fi
cat "$TMP/logs/selectors.log"

# ── 5. 清单驱动探针（独立 vm 桩） ───────────────────────────────────────────────
section "5. 注册表驱动探针（独立 vm 桩：order / 同 key / rootActive / 槽里多一条）"
if node "$CHECK_DIR/registry-probe.mjs" "$REPO" >"$TMP/logs/registry-probe.log" 2>&1; then
  pass "注册表驱动探针"
else
  fail "注册表驱动探针"
fi
cat "$TMP/logs/registry-probe.log"

# ── 6. 反向验证（自己重做，不用开发那三组） ─────────────────────────────────────
section "6. 反向验证（红 → 绿，独立两处：同 key 去重 / order 排序方向）"
reverse_run() {
  local label="$1" redlog="$2" greenlog="$3"
  (cd "$REPO" && node tools/harness-manifest/build.mjs) >"$TMP/logs/reverse-build-red-$label.log" 2>&1
  (cd "$REPO" && node --test modules/shell/test) >"$redlog" 2>&1
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    pass "反向[$label] 改坏后测试变红（exit=$rc）"
    grep -E '^✖ ' "$redlog" | head -6
  else
    fail "反向[$label] 改坏后测试仍然绿（假测试）"
  fi
  cp "$TMP/backup/pages.ts" "$PAGES"
  (cd "$REPO" && node tools/harness-manifest/build.mjs) >"$TMP/logs/reverse-build-green-$label.log" 2>&1
  (cd "$REPO" && node --test modules/shell/test) >"$greenlog" 2>&1
  rc=$?
  if [ "$rc" -eq 0 ]; then
    pass "反向[$label] 还原后变绿"
  else
    fail "反向[$label] 还原后仍红"
    tail -20 "$greenlog"
  fi
}

# R-A：去掉「同 key 只留第一条」
python3 - "$PAGES" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
old = "      if (key === '' || seen.has(key)) continue\n"
new = "      if (key === '') continue\n"
assert old in s, 'pattern not found (dedupe)'
open(p, 'w', encoding='utf-8').write(s.replace(old, new, 1))
PY
reverse_run "同key去重" "$TMP/logs/reverse-dedupe-red.log" "$TMP/logs/reverse-dedupe-green.log"

# R-B：把 order 排序方向改反
python3 - "$PAGES" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
old = "pages.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label) || a.key.localeCompare(b.key))"
new = "pages.sort((a, b) => b.order - a.order || a.label.localeCompare(b.label) || a.key.localeCompare(b.key))"
assert old in s, 'pattern not found (sort)'
open(p, 'w', encoding='utf-8').write(s.replace(old, new, 1))
PY
reverse_run "order方向" "$TMP/logs/reverse-order-red.log" "$TMP/logs/reverse-order-green.log"
cp "$TMP/backup/pages.ts" "$PAGES"
(cd "$REPO" && node tools/harness-manifest/build.mjs) >"$TMP/logs/reverse-final-build.log" 2>&1

# ── 7. install.ts 收集通道（在副本里加一个假模块） ───────────────────────────────
section "7. src/client/install.ts 收集通道（假模块自动进唯一入口）"
PROBE="$TMP/repo-probe"
mkdir -p "$PROBE"
rsync -a --exclude node_modules --exclude .git "$REPO"/ "$PROBE"/
ln -s "$REPO/node_modules" "$PROBE/node_modules"
mkdir -p "$PROBE/modules/zz-probe/src/host" "$PROBE/modules/zz-probe/src/client"
cat > "$PROBE/modules/zz-probe/module.json" <<'JSON'
{
  "$schema": "../../tools/harness-manifest/module.schema.json",
  "id": "zz-probe",
  "name": "ZZ Probe",
  "description": "检查用假模块：验证每个 src/client/install.ts 都被收进唯一入口。",
  "hostRows": [
    { "subpath": "zz-probe", "id": "harness-zz-probe", "entry": "src/host/index.ts", "config": {} }
  ],
  "pages": [],
  "client": { "inject": ["slots"] }
}
JSON
cat > "$PROBE/modules/zz-probe/src/host/index.ts" <<'TS'
export const name = 'dsh-harness/zz-probe'
export function apply(): void {}
TS
cat > "$PROBE/modules/zz-probe/src/client/install.ts" <<'TS'
export function install(): void {
  // 检查标记：只有这个 install.ts 被虚拟模块收进入口，产物里才可能出现这串文字。
  globalThis.__SH2_CHECK_INSTALL_MARKER__ = 'sh2-install-probe-2f1c'
}
TS
if (cd "$PROBE" && node tools/harness-manifest/generate.mjs && node tools/harness-manifest/build.mjs) >"$TMP/logs/install-channel.log" 2>&1; then
  marker=$(grep -c 'sh2-install-probe-2f1c' "$PROBE/packages/dsh-harness/dist/client.js" || true)
  rows=$(grep -c 'zz-probe' "$PROBE/packages/dsh-harness/src/generated/modules.ts" || true)
  async_probe=$(node -e 'const fs=require("fs");const t=fs.readFileSync(process.argv[1],"utf8");process.stdout.write(String([...t.matchAll(/require\.async\("\.\/client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js"\)/g)].length))' "$PROBE/packages/dsh-harness/dist/client.js")
  if [ "$marker" -ge 1 ] && [ "$rows" -ge 1 ] && [ "$async_probe" = "2" ]; then
    pass "假模块的 install.ts 自动收进入口（标记 $marker 次；清单 $rows 行；require.async 仍 $async_probe = 页面数 2）"
  else
    fail "假模块 install.ts 没被收录（marker=$marker rows=$rows async=$async_probe）"
  fi
  tail -1 "$TMP/logs/install-channel.log"
else
  fail "install.ts 收集通道构建失败"
  tail -30 "$TMP/logs/install-channel.log"
fi

# ── 8. 门禁：eslint / inventory / design / deps / contract ──────────────────────
section "8. 门禁（eslint modules / inventory:check / design lint / deps / contract-guard）"
if (cd "$REPO" && ./node_modules/.bin/eslint modules packages/dsh-harness) >"$TMP/logs/eslint.log" 2>&1; then
  pass "eslint modules packages/dsh-harness（exit 0）"
else
  fail "eslint"
  tail -20 "$TMP/logs/eslint.log"
fi
if (cd "$REPO" && node libs/dsh-api/scripts/inventory.mjs --check) >"$TMP/logs/inventory.log" 2>&1; then
  pass "inventory:check"
  tail -2 "$TMP/logs/inventory.log"
else
  fail "inventory:check"
  tail -20 "$TMP/logs/inventory.log"
fi
if (cd "$REPO" && node tools/design/cli.mjs lint --project modules/shell --json) >"$TMP/logs/design.log" 2>&1; then
  pass "design lint --project modules/shell"
  grep -E '"total"|"issues"' "$TMP/logs/design.log" | head -2
else
  fail "design lint"
  tail -20 "$TMP/logs/design.log"
fi
if (cd "$REPO" && timeout 240 ./node_modules/.bin/depcruise -C --config tools/depcruise.config.mjs packages apps modules libs) >"$TMP/logs/deps.log" 2>&1; then
  pass "dependency-cruiser（deps）0 违规"
  tail -2 "$TMP/logs/deps.log"
else
  fail "deps 有违规/超时"
  tail -20 "$TMP/logs/deps.log"
fi
if (cd "$REPO" && node tools/contract-guard/check.mjs) >"$TMP/logs/contract.log" 2>&1; then
  pass "contract-guard:verify"
  tail -2 "$TMP/logs/contract.log"
else
  fail "contract-guard"
  tail -20 "$TMP/logs/contract.log"
fi

# ── 9. 隔离 DSH（端口 13197） ────────────────────────────────────────
section "9. 隔离 DSH 实测（13197）：只装 dsh-harness / 只装旧 dsh-cockpit"
if node "$CHECK_DIR/isolated-probe.mjs" "$REPO" >"$TMP/logs/isolated.log" 2>&1; then
  pass "隔离 DSH 全部断言"
else
  fail "隔离 DSH 有断言失败"
fi
sed -n '1,200p' "$TMP/logs/isolated.log"

# ── 10. 地界 / 工作树 / 端口 / 进程 ────────────────────────────────────────────
section "10. 地界与残留"
old_changed=$(git -C "$REPO_SRC" diff --name-only e2dc11c..HEAD -- "${OLD8[@]/#/packages/}" 2>/dev/null || true)
if [ -z "$old_changed" ]; then
  pass "八个旧包在 SH2 提交范围（e2dc11c..HEAD）一行未改"
else
  fail "旧包被改了：$old_changed"
fi
if git -C "$REPO_SRC" diff --quiet e2dc11c..HEAD -- packages/dsh-cockpit; then
  pass "packages/dsh-cockpit/** git diff 为空"
else
  fail "packages/dsh-cockpit/** git diff 非空"
fi
status_count=$(git -C "$REPO_SRC" status --porcelain | wc -l | tr -d ' ')
if [ "$status_count" = "0" ]; then
  pass "工作树 $REPO_SRC 干净（git status --porcelain = 0）"
else
  fail "工作树不干净（$status_count 条）："
  git -C "$REPO_SRC" status --porcelain | head -10
fi
if ss -ltn 2>/dev/null | grep -q ':13197 '; then
  fail "端口 13197 仍被监听"
else
  pass "端口 13197 已释放"
fi
leftover=$(pgrep -af "dsh/lib/bin.js web" 2>/dev/null | grep -- "--port 13197" | grep -v 'pgrep' || true)
if [ -z "$leftover" ]; then
  pass "没有 13197 的 DSH 残留进程"
else
  fail "发现 13197 残留进程："
  echo "$leftover"
fi
echo "（本次检查未读写 ~/.dsh；DSH_HOME=$DSH_HOME；未访问 13080/3080，未 push）"

section "结果"
echo "失败数：$FAILURES"
if [ "$FAILURES" -ne 0 ]; then
  exit 1
fi
echo "SH2 检查：全部探测通过"
