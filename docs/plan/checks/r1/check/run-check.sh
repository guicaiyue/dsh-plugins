#!/usr/bin/env bash
# R1 检查的全部探测（从零可重跑）。
#
# 坐标固定按任务书：端口 13236、隔离根 <chk-r1>/work/iso、DSH_HOME/HOME 都在隔离根下。
# 开发文件只读：打包产物写 packages/dsh-harness/{lib,dist} 与 build/release（都被 .gitignore 忽略），
# 反向验证只改解包到临时目录的 tarball 副本。
set -euo pipefail

CHECK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WT="$(cd "$CHECK_DIR/../../../../.." && pwd)"
BASE="${CHK_BASE:-/home/xirizhi/work/tmp/2026-12-23/chk-r1}"
WORK="$BASE/work"
ISO_ROOT="$WORK/iso"
PORT="${CHK_PORT:-13236}"
DSH_BIN="${DSH_BIN:-/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js}"

case "$BASE" in
  /home/xirizhi/work/tmp/2026-12-23/chk-r1*) ;;
  *) echo "REFUSE: CHK_BASE 必须在 /home/xirizhi/work/tmp/2026-12-23/chk-r1 下：$BASE"; exit 2 ;;
esac
case "$ISO_ROOT" in
  /home/xirizhi/work/tmp/2026-12-23/chk-r1*) ;;
  *) echo "REFUSE: 隔离根不在 chk-r1 下：$ISO_ROOT"; exit 2 ;;
esac
[ -f "$WT/packages/dsh-harness/package.json" ] || { echo "REFUSE: 找不到工作树 $WT"; exit 2; }
[ -f "$DSH_BIN" ] || { echo "REFUSE: 找不到 DSH bin.js：$DSH_BIN"; exit 2; }
if (ss -ltn 2>/dev/null | grep -q ":$PORT "); then
  echo "REFUSE: 端口 $PORT 已被占用"; exit 2
fi

rm -rf "$WORK"
mkdir -p "$WORK"
pass() { echo "== PASS $*"; }
fail() { echo "== FAIL $*"; exit 1; }
run_to() { # run_to <log> <command...>
  local log="$1"; shift
  if ! "$@" >"$log" 2>&1; then
    echo "== FAIL 命令退出非 0：$*（日志尾巴如下）"
    tail -40 "$log"
    exit 1
  fi
}

cd "$WT"
TGZ="$WT/build/release/dsh-harness-0.1.0.tgz"

echo "########## 0. 环境与地界 ##########"
DIRTY="$(git -C "$WT" status --porcelain | grep -v 'docs/plan/checks/r1' | wc -l || true)"
[ "$DIRTY" = "0" ] || fail "工作树有非检查目录的改动：$(git -C "$WT" status --porcelain | head)"
pass "工作树干净（忽略本检查目录）"
echo "HEAD=$(git -C "$WT" rev-parse --short HEAD)  branch=$(git -C "$WT" branch --show-current)"

echo "########## 1. release:pack / tarball 内容 ##########"
run_to "$WORK/pack.log" pnpm -s release:pack
grep -q 'release:pack ok: 0.1.0' "$WORK/pack.log" || fail "pack 版本不是 0.1.0"
grep -q '181 个文件' "$WORK/pack.log" || fail "tarball 不是 181 个文件"
grep -q '模块资产 129 个' "$WORK/pack.log" || fail "资产不是 129 个"
[ -f "$TGZ" ] || fail "缺 $TGZ"
cmp -s "$TGZ" "$WT/build/release/dsh-harness.tgz" || fail "稳定别名与版本化 tarball 不是同一文件"
mkdir -p "$WORK/tgz"
tar -xzf "$TGZ" -C "$WORK/tgz"
PKG="$WORK/tgz/package"
TOTAL="$(find "$PKG" -type f | wc -l)"
ASSETS="$(find "$PKG/lib/modules" -path '*/assets/*' -type f | wc -l)"
[ "$TOTAL" = "181" ] || fail "解包后文件数 $TOTAL != 181"
[ "$ASSETS" = "129" ] || fail "解包后资产数 $ASSETS != 129"
{ [ ! -d "$PKG/modules" ] && [ ! -d "$PKG/src" ]; } || fail "tarball 夹带源码目录"
node -e "const p=require('$PKG/package.json'); if (p.name!=='dsh-harness'||p.version!=='0.1.0') process.exit(1); if (JSON.stringify(p.files)!==JSON.stringify(['lib','dist','cordis.patch.yml','README.md'])) process.exit(2)" \
  || fail "tarball 内 package.json 的 name/version/files 不对"
for rel in \
  lib/modules/memory/assets/console_api.py \
  lib/modules/memory/assets/graph.py \
  lib/modules/memory/assets/horon.lock.json \
  lib/modules/memory/assets/requirements.lock.txt \
  lib/modules/memory/assets/env.example \
  lib/modules/memory/assets/tag_plugins/记忆入库.py \
  lib/modules/memory/assets/horon-project/SKILL.md \
  lib/modules/memory/assets/web/index.html \
  lib/modules/memory/assets/locale/zh.json \
  lib/modules/archify/assets/skills/archify/SKILL.md \
  lib/modules/shell/assets/skills/dsh-design/SKILL.md; do
  [ -f "$PKG/$rel" ] || fail "tarball 缺 $rel"
done
pass "tarball 181 文件 / 129 资产 / 0.1.0 / 清单资产齐全 / 无源码树"

echo "########## 2. npm 安装布局探针（正反） ##########"
run_to "$WORK/probe.log" pnpm -s release:probe
grep -q '结果：23 PASS / 0 FAIL' "$WORK/probe.log" || fail "npm 布局探针不是 23/0"
pass "npm 布局探针 23 PASS / 0 FAIL"
node "$CHECK_DIR/reverse.mjs" --tgz "$TGZ" --work "$WORK/reverse" --probe "$WT/tools/release/npm-layout-probe.mjs"
pass "独立反向 A/B/C 红 + 还原 23 PASS 绿"

echo "########## 3. 安装形态独立探针（从 tarball 解到独立 node_modules） ##########"
INST="$WORK/installed/node_modules/dsh-harness"
mkdir -p "$WORK/installed/node_modules"
tar -xzf "$TGZ" -C "$WORK/installed"
mv "$WORK/installed/package" "$INST"
env -u DSH_HOME -u DSH_PROFILE_DIR HOME="$WORK/fakehome" node "$CHECK_DIR/installed-probe.mjs" "$INST" > "$WORK/installed-probe.log" 2>&1 \
  || { tail -40 "$WORK/installed-probe.log"; fail "安装形态探针非 0"; }
grep -q '结果：19 PASS / 0 FAIL' "$WORK/installed-probe.log" || fail "安装形态探针不是 19/0"
pass "安装形态：19 PASS / 0 FAIL（无源码树回落；context 最近 package.json=0.1.0；无 package.json 仍可加载）"

echo "########## 4. 新增 7 条测试真假 ##########"
run_test() { # run_test <file> <want-pass>
  local file="$1" want="$2"
  local log="$WORK/test-$(basename "$file").log"
  node --test "$file" >"$log" 2>&1 || { tail -30 "$log"; fail "测试失败：$file"; }
  grep -q "pass $want" "$log" || { tail -30 "$log"; fail "$file 通过数不是 $want"; }
  grep -q 'skipped 0' "$log" || fail "$file 有 skipped"
  grep -q 'todo 0' "$log" || fail "$file 有 todo"
}
run_test modules/memory/test/paths.test.mjs 2
run_test modules/archify/test/archify-skill.test.mjs 2
run_test modules/shell/test/shell.host.test.mjs 4
node --test tools/harness-manifest/test > "$WORK/test-harness-manifest.log" 2>&1 \
  || { tail -30 "$WORK/test-harness-manifest.log"; fail "harness-manifest 测试失败"; }
grep -q 'pass 13' "$WORK/test-harness-manifest.log" || fail "harness-manifest 通过数不是 13"
grep -q 'skipped 0' "$WORK/test-harness-manifest.log" || fail "harness-manifest 有 skipped"
pass "新增 7 条测试实跑通过（2+2+2+1），无 skip/todo；shell 4 条不变"

echo "########## 5. 发版标签边界 ##########"
check_tag() { # check_tag <want-exit> <tag>
  local want="$1" tag="$2" code=0
  node tools/release/check-tag.mjs "$tag" > "$WORK/tag.log" 2>&1 || code=$?
  [ "$code" = "$want" ] || { cat "$WORK/tag.log"; fail "check-tag [$tag] exit=$code，期望 $want"; }
}
check_tag 0 dsh-harness-v0.1.0
check_tag 1 dsh-harness-v0.2.0
check_tag 1 dsh-horizon-v0.1.0
check_tag 1 dsh-harness-latest
check_tag 1 dsh-mobile-plugin-v0.1.0
check_tag 1 DSH-HARNESS-v0.1.0
check_tag 1 dsh-harness-v0.1.0-rc.1
check_tag 1 dsh-harness-v0.1.0+build
check_tag 1 dsh-harness-v0.1.0.
check_tag 0 dsh-harness-v0.1.0
pass "标签校验：只绿 dsh-harness-v0.1.0；版本不一致/别包/大写/后缀/latest 全红"

echo "########## 6. release.yml 与 distribution 对拍 ##########"
node "$CHECK_DIR/release-yaml.mjs"
node "$CHECK_DIR/updater-sim.mjs"
pass "YAML 可解析（12 步、只 dsh-harness-v*、无 npm/市场/-latest）且 updater 解析一致"

echo "########## 7. 不装 dsh-harness（只 base）→ 内置 credentials 行恢复启用 ##########"
mkdir -p "$WORK/base/home" "$WORK/base/user-home"
env -u DSH_PROFILE_DIR -u DSH_SESSION_ID DSH_HOME="$WORK/base/home" HOME="$WORK/base/user-home" \
  "$DSH_BIN" --profile web --dump-config > "$WORK/base-dump.txt" 2> "$WORK/base-dump.err" \
  || { tail -30 "$WORK/base-dump.err"; fail "base-only dump-config 失败"; }
awk '/^- id: credentials$/{f=1} f{print; n++} n==4{exit}' "$WORK/base-dump.txt" > "$WORK/base-cred.txt"
grep -q "name: '@deepseek-ai/dsh-credentials-local'" "$WORK/base-cred.txt" || fail "base 里没有内置 credentials 行"
if grep -q 'disabled: true' "$WORK/base-cred.txt"; then fail "未装 dsh-harness 时内置 credentials 行仍被停用"; fi
if grep -q "^- id: harness-credentials$" "$WORK/base-dump.txt"; then fail "base 里出现了 harness-credentials 行"; fi
pass "base-only：内置 credentials 行未停用、无 harness 行（回退行为与文案一致）"

echo "########## 8. tarball 真装隔离 DSH（13236 / iso） ##########"
if ! env HARNESS_CHECK_PORT="$PORT" HARNESS_CHECK_ISO_ROOT="$ISO_ROOT" \
  node tools/release/check-tarball-install.mjs --tgz "$TGZ" --keep-iso > "$WORK/tarball-install.log" 2>&1; then
  tail -60 "$WORK/tarball-install.log"
  fail "tarball 安装验收非 0"
fi
grep -q '结果：59 PASS / 0 FAIL' "$WORK/tarball-install.log" || { tail -40 "$WORK/tarball-install.log"; fail "tarball 安装不是 59/0"; }
pass "tarball 装进全新隔离 profile：59 PASS / 0 FAIL（8 行 ACTIVE、6 模块、12 标签、health/updater 0.1.0、关 shell 反向）"
env CHK_BASE="$BASE" CHK_ISO_ROOT="$ISO_ROOT" CHK_PORT="$PORT" node "$CHECK_DIR/all-pages.mjs" > "$WORK/all-pages.log" 2>&1 \
  || { tail -60 "$WORK/all-pages.log"; fail "12 页逐个打开探测失败"; }
grep -q '结果：22 PASS / 0 FAIL' "$WORK/all-pages.log" || { tail -40 "$WORK/all-pages.log"; fail "12 页探测不是 22/0"; }
pass "补充探测：tarball 安装形态下 12 页逐个打开（22 PASS / 0 FAIL，块全部按需加载，console 仅 4 条白名单）"
rm -rf "$ISO_ROOT"

echo "########## 9. 全量 pnpm run verify（在名为 dsh-plugins 的副本里；worktree 名 r1 会让 devtools 断言预存红） ##########"
mkdir -p "$WORK/ci"
cp -a "$WT" "$WORK/ci/dsh-plugins"
rm -rf "$WORK/ci/dsh-plugins/.nx"
if ! (cd "$WORK/ci/dsh-plugins" && env NX_DAEMON=false DSH_HOME="$WORK/ci-home" NODE_ENV=test pnpm run verify > "$WORK/full-verify.log" 2>&1); then
  tail -60 "$WORK/full-verify.log"
  fail "全量 pnpm run verify 失败（副本根名 dsh-plugins）"
fi
grep -q 'Successfully ran targets verify, lint:design for 18 projects' "$WORK/full-verify.log" || fail "全量 verify 没有 18 projects 成功行"
pass "全量 pnpm run verify：18 projects + 29 tasks 全绿（副本根名 dsh-plugins）"
rm -rf "$WORK/ci"

echo "########## 10. agent:verify / eslint 口径 ##########"
run_to "$WORK/agent-verify.log" pnpm -s agent:verify
grep -q 'agent:verify → OK' "$WORK/agent-verify.log" || fail "agent:verify 不是 OK"
grep -q '7/7 道门禁通过' "$WORK/agent-verify.log" || fail "agent:verify 不是 7/7"
grep -q '9 个包 1186 个测试' "$WORK/agent-verify.log" || fail "agent:verify 不是 1186 测试"
run_to "$WORK/eslint-narrow.log" pnpm exec eslint modules libs packages/dsh-harness
if pnpm exec eslint modules libs packages/dsh-harness tools > "$WORK/eslint-tools.log" 2>&1; then
  fail "eslint ... tools 意外变绿（预存的 selftest 坏夹具应让它红）"
fi
grep -q 'tools/selftest/fixtures/eslint/floating.ts' "$WORK/eslint-tools.log" || fail "eslint tools 红不是因为 selftest 坏夹具"
grep -q '3 problems' "$WORK/eslint-tools.log" || fail "eslint tools 不是 3 条坏夹具错误"
if grep -E '^/.*(modules|libs|packages/dsh-harness)/.*error' "$WORK/eslint-tools.log" >/dev/null; then
  fail "eslint tools 还命中了非坏夹具文件"
fi
pass "agent:verify 7/7、9 包 1186；eslint 不含 tools 绿，含 tools 仅 3 条 K1 故意坏夹具（预存，非 R1）"

echo "########## 11. 收尾 ##########"
DIRTY="$(git -C "$WT" status --porcelain | grep -v 'docs/plan/checks/r1' | wc -l || true)"
[ "$DIRTY" = "0" ] || fail "收尾工作树有非检查目录改动"
if ss -ltn 2>/dev/null | grep -q ":$PORT "; then fail "端口 $PORT 仍被占用"; fi
if pgrep -af 'dsh/lib/bin.js web' | grep "port $PORT" | grep -v pgrep >/dev/null; then fail "仍有 $PORT 的 DSH 进程"; fi
if ls -d /tmp/dsh-harness-npm-layout-* >/dev/null 2>&1; then fail "有 npm-layout 临时目录残留"; fi
rm -rf "$ISO_ROOT" "$WORK"
rm -rf "$BASE"
pass "端口 $PORT 已释放；无残留 DSH；无 /tmp 探针目录；隔离目录与工作临时目录已清理"

echo
echo "ALL CHECK PROBES PASSED"
