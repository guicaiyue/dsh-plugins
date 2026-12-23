#!/usr/bin/env bash
# SH3（外壳 · 左侧面板）检查子代理的「从零可重跑」探测。
#
#   bash docs/plan/checks/sh3/check/run-check.sh
#
# 只写两处：临时目录 /home/xirizhi/work/tmp/2026-12-23/chk-sh3/（开头删、结尾删）与
# 本目录下 check/logs/last-run.log（被 check/logs/.gitignore 忽略）。
# 不碰开发文件、不碰 ~/.dsh、不碰别人的工作树；端口只用 13198；不 push、不全局安装。
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKTREE="$(cd "$HERE/../../../../.." && pwd)"
TMP=/home/xirizhi/work/tmp/2026-12-23/chk-sh3
ISO="$TMP/iso"

# 无条件钉隔离：继承来的 DSH_HOME=/home/xirizhi/.dsh 绝不能被任何一步用到。
export DSH_HOME="$ISO/home"
case "$DSH_HOME" in
  "$TMP"/*) ;;
  *)
    echo "拒绝运行：DSH_HOME=[$DSH_HOME] 不在隔离临时目录 $TMP 下"
    exit 3
    ;;
esac
export SH3_WORKTREE="$WORKTREE"

cd "$WORKTREE" || exit 3
mkdir -p "$HERE/logs"
LOG="$HERE/logs/last-run.log"
: > "$LOG"
exec > >(tee -a "$LOG") 2>&1

rm -rf "$TMP"
mkdir -p "$TMP"

PASS=0
FAIL=0
ok() { PASS=$((PASS + 1)); printf 'PASS %s\n' "$*"; }
bad() { FAIL=$((FAIL + 1)); printf 'FAIL %s\n' "$*"; }
section() { printf '\n========== %s ==========\n' "$*"; }
strip_ansi() { sed -r 's/\x1B\[[0-9;]*[mK]//g'; }

echo "SH3 CHECK run-check · $(date -Is)"
echo "worktree=$WORKTREE"
echo "DSH_HOME=$DSH_HOME（隔离）"

# ──────────────────────────────────────────────────────────────────────────
section "A 现场与地界（旧包只读 / 工作树干净）"
echo "branch=$(git -C "$WORKTREE" rev-parse --abbrev-ref HEAD)  HEAD=$(git -C "$WORKTREE" log -1 --format='%h %s')"
old_vs_base=$(git -C "$WORKTREE" diff a0e1e2c HEAD -- packages/dsh-leftpanel | wc -l)
old_vs_wt=$(git -C "$WORKTREE" diff -- packages/dsh-leftpanel | wc -l)
if [ "$old_vs_base" -eq 0 ] && [ "$old_vs_wt" -eq 0 ]; then
  ok "旧包 packages/dsh-leftpanel 相对 a0e1e2c 与工作树都是 0 字节改动"
else
  bad "旧包被改了：a0e1e2c..HEAD=$old_vs_base 行，工作树=$old_vs_wt 行"
fi
other_changes=$(git -C "$WORKTREE" status --porcelain | grep -v 'docs/plan/checks/sh3/' | wc -l)
if [ "$other_changes" -eq 0 ]; then
  ok "除 docs/plan/checks/sh3/ 外工作树无改动（开发文件一个字节没动）"
else
  bad "工作树还有别的改动："
  git -C "$WORKTREE" status --porcelain | grep -v 'docs/plan/checks/sh3/'
fi
echo "提交范围（a0e1e2c..HEAD）："
git -C "$WORKTREE" diff --stat a0e1e2c HEAD | tail -3

# ──────────────────────────────────────────────────────────────────────────
section "B 正式 verify 与测试计数"
if pnpm -s nx run mod-shell:verify --skip-nx-cache > "$TMP/mod-shell-verify.log" 2>&1; then
  ok "mod-shell:verify --skip-nx-cache exit=0"
else
  bad "mod-shell:verify --skip-nx-cache 失败（见 $TMP/mod-shell-verify.log）"
  tail -20 "$TMP/mod-shell-verify.log"
fi
echo "node:test 汇总："
strip_ansi < "$TMP/mod-shell-verify.log" | grep -aE '^ℹ (tests|pass|fail|skipped|todo)' | tail -5
echo "逐文件（直接 node --test 各文件）："
for f in modules/shell/test/shell.*.test.mjs; do
  out=$(node --test "$f" 2>&1)
  printf '  %-36s %s\n' "$(basename "$f")" "$(printf '%s\n' "$out" | grep -aE '^ℹ (tests|pass|fail|skipped)' | tr '\n' ' ')"
done
echo "新测试数 = 现在 66 − 开工 15 = 51（宿主 15 + 浏览器 29 + 模块契约 7）"
echo "旧包测试："
old_out=$(cd "$WORKTREE/packages/dsh-leftpanel" && node --test "test/*.mjs" 2>&1)
printf '%s\n' "$old_out" | grep -aE '^ℹ (tests|pass|fail|skipped)'
if printf '%s\n' "$old_out" | grep -aq '^ℹ pass 69'; then
  ok "旧包 dsh-leftpanel 仍是 69/0/0"
else
  bad "旧包测试数不是 69"
fi
if pnpm -s nx run contract-guard:verify --skip-nx-cache > "$TMP/contract-guard.log" 2>&1; then
  ok "contract-guard:verify exit=0"
else
  bad "contract-guard:verify 失败"
fi
grep -aE '不可变|PASS|FAIL' "$TMP/contract-guard.log" | tail -3
echo "dsh-harness:verify（本工作树预期红：唯一失败是 dsh-api:verify 清单未重生成，BLOCKED §1）"
if pnpm -s nx run dsh-harness:verify --skip-nx-cache > "$TMP/dsh-harness-verify.log" 2>&1; then
  echo "  exit=0"
else
  echo "  exit=$?；失败任务："
  strip_ansi < "$TMP/dsh-harness-verify.log" | grep -aE 'Failed tasks|^- |dsh-api:verify' | sort -u | head -6
fi

# ──────────────────────────────────────────────────────────────────────────
section "C 数据兼容（开发脚本重跑 + 我自己的三份旧数据 + 旧/新 HTTP 对拍）"
dev_compat=$(node "$WORKTREE/docs/plan/worklog/sh3/data-compat.mjs" 2>&1)
if printf '%s\n' "$dev_compat" | grep -aq '6 checks passed'; then
  ok "开发 data-compat.mjs 重跑：6 checks passed"
else
  bad "开发 data-compat.mjs 重跑不是 6 checks passed"
fi
printf '%s\n' "$dev_compat" | grep -aE '^(PASS|FAIL)|checks passed' | tail -8
if node "$HERE/probes/data-compat-probe.mjs" > "$TMP/data-compat-probe.out" 2>&1; then
  ok "自有数据兼容探测 exit=0"
else
  bad "自有数据兼容探测失败"
fi
grep -aE '^(PASS|FAIL)|SUMMARY' "$TMP/data-compat-probe.out"
if node "$HERE/probes/host-parity-probe.mjs" > "$TMP/host-parity-probe.out" 2>&1; then
  ok "旧包/新宿主 HTTP 行为对拍 exit=0"
else
  bad "旧包/新宿主 HTTP 行为对拍失败"
fi
grep -aE '^(PASS|FAIL)|SUMMARY' "$TMP/host-parity-probe.out" | tail -12

# ──────────────────────────────────────────────────────────────────────────
section "D 冻结面（路由/文件/存储键/DOM 属性/slot/section/locale/CSS）"
if node "$HERE/probes/frozen-surface-probe.mjs" > "$TMP/frozen-surface-probe.out" 2>&1; then
  ok "冻结面探测 exit=0"
else
  bad "冻结面探测失败"
fi
cat "$TMP/frozen-surface-probe.out"
echo "—— 冻结面原始 grep（人工核对用）——"
for pattern in '/api/left-panel/state' "left-panel.json" "dsh-leftpanel:hidden" "dsh-leftpanel:collection" "sidebar.panellist" "settings.section" "leftPanel"; do
  printf '  grep %-28s 旧=%s 新=%s\n' "$pattern" \
    "$(grep -rF "$pattern" packages/dsh-leftpanel/index.js packages/dsh-leftpanel/client/client.js | wc -l)" \
    "$(grep -rF "$pattern" modules/shell/src | wc -l)"
done

# ──────────────────────────────────────────────────────────────────────────
section "E 测试真假 / 文件行数 / 入口挂载"
if grep -rnE '\b(skip|todo|only)\s*\(' modules/shell/test; then
  bad "测试里出现 skip/todo/only"
else
  ok "新增测试无 skip / todo / only"
fi
if grep -rn '|| true' modules/shell/src modules/shell/test; then
  bad "src/test 里出现 || true（吞错）"
else
  ok "src 与 test 里没有 || true"
fi
echo "断言数（assert.*）：$(grep -rc 'assert\.' modules/shell/test/*.mjs | tr '\n' ' ')"
echo "其中 assert.ok：$(grep -rc 'assert\.ok(' modules/shell/test/*.mjs | tr '\n' ' ')"
over=$(find modules/shell/src -name '*.ts*' -exec wc -l {} + | awk '$2 ~ /\.tsx?$/ && $1 > 400' | wc -l)
max_lines=$(find modules/shell/src -name '*.ts*' -exec wc -l {} + | awk '$2 ~ /\.tsx?$/ {print $1, $2}' | sort -rn | head -1)
if [ "$over" -eq 0 ]; then
  ok "modules/shell/src 所有 .ts/.tsx ≤ 400 行（最大：$max_lines）"
else
  bad "有文件超过 400 行"
  find modules/shell/src -name '*.ts*' -exec wc -l {} + | awk '$2 ~ /\.tsx?$/ && $1 > 400'
fi
echo "文件数：$(find modules/shell/src/client/leftpanel -name '*.ts' | wc -l) 个（浏览器半边）"
if grep -q 'export function mountLeftpanel' modules/shell/src/client/leftpanel/mount.ts && grep -q 'mountLeftpanel' modules/shell/src/client/leftpanel/index.ts; then
  ok "mountLeftpanel 由 modules/shell/src/client/leftpanel/index.ts 导出（SH4 收口点）"
else
  bad "mountLeftpanel 入口不在"
fi
callers=$(grep -rln 'mountLeftpanel' modules/shell/src packages/dsh-harness/src | grep -v 'leftpanel/' | grep -v 'leftpanel.ts' | tr '\n' ' ')
echo "INFO mountLeftpanel 的非测试调用者：${callers:-（无 —— SH3 只提供挂载句柄，入口挂载归 SH4）}"
echo "基线测试文件改动：shell.host / shell.page / shell.module"
git -C "$WORKTREE" diff --stat a0e1e2c HEAD -- modules/shell/test/shell.host.test.mjs modules/shell/test/shell.page.test.mjs modules/shell/test/shell.module.test.mjs
echo "（shell.module.test.mjs 只把单行宿主期望改为两行并断言新行，见 CHECK.md §5；host/page 零改动）"
sentinel="$TMP/sentinel"
rm -rf "$sentinel"
mkdir -p "$sentinel"
DSH_HOME="$sentinel" node --test modules/shell/test > "$TMP/sentinel.log" 2>&1
sentinel_files=$(find "$sentinel" -mindepth 1 | wc -l)
if [ "$sentinel_files" -eq 0 ]; then
  ok "哨兵：给 mod-shell 测试一个空 DSH_HOME，跑完仍为空（测试不写继承的 DSH_HOME）"
else
  bad "哨兵目录被写了 $sentinel_files 项"
  find "$sentinel" -mindepth 1
fi
printf '%s\n' "$(grep -aE '^ℹ (tests|pass|fail)' "$TMP/sentinel.log" | tr '\n' ' ')"
if grep -rnE 'homedir\(\)|~/\.dsh|~/\.horon' modules/shell/test modules/shell/src; then
  bad "src/test 里出现用户主目录路径"
else
  ok "src/test 里没有 homedir() / ~/.dsh / ~/.horon"
fi

# ──────────────────────────────────────────────────────────────────────────
section "F 反向验证（自己重做四段，红 → 还原绿）"
RED="$TMP/red"
reset_red() {
  rm -rf "$RED"
  mkdir -p "$RED/modules"
  cp -a modules/shell "$RED/modules/shell"
  ln -sfn "$WORKTREE/node_modules" "$RED/node_modules"
}
red_tests() {
  node --test "$RED/modules/shell/test/shell.leftpanel-host.test.mjs" "$RED/modules/shell/test/shell.leftpanel-client.test.mjs" 2>&1
}
expect_red() {
  # $1 = 说明
  local out fails names
  out=$(red_tests)
  fails=$(printf '%s\n' "$out" | awk '/^ℹ fail /{print $3}' | head -1)
  [ -n "$fails" ] || fails=0
  names=$(printf '%s\n' "$out" | grep -E '^✖ ' | grep -v 'failing tests' | sort -u | head -5 | sed 's/^/    /')
  if [ "$fails" -gt 0 ]; then
    ok "$1 → 红（fail $fails）"
    printf '%s\n' "$names"
    printf '    %s\n' "$(printf '%s\n' "$out" | grep -aE '^ℹ (tests|pass|fail)' | tr '\n' ' ')"
  else
    bad "$1 → 期望红却绿"
    printf '%s\n' "$out" | tail -8
  fi
}
green_tests() {
  local out
  out=$(node --test modules/shell/test/shell.leftpanel-host.test.mjs modules/shell/test/shell.leftpanel-client.test.mjs 2>&1)
  if printf '%s\n' "$out" | grep -aq '^ℹ fail 0' && printf '%s\n' "$out" | grep -aq '^ℹ pass 44'; then
    ok "还原后绿（tests 44 / pass 44 / fail 0）"
  else
    bad "还原后不是 44/44/0"
    printf '%s\n' "$out" | tail -8
  fi
}

# F1: bug ① 还原成旧行为（只在 enabled === true 分支里 unmount）
reset_red
python3 - "$RED" <<'PY'
import sys
from pathlib import Path
p = Path(sys.argv[1]) / 'modules/shell/src/client/leftpanel/collection.ts'
s = p.read_text()
old = """    let folded = false
    if (deps.getCollection().enabled === true) {
      try {
        folded = mount()
      } catch {
        folded = false
      }
    }
    if (!folded) {
      try {
        unmount()
      } catch {
        // 行从来没挂上就没有要清的。
      }
    }
"""
new = """    let folded = false
    if (deps.getCollection().enabled === true) {
      try {
        folded = mount()
      } catch {
        folded = false
      }
      if (!folded) {
        try {
          unmount()
        } catch {
          // 行从来没挂上就没有要清的。
        }
      }
    }
"""
assert old in s
p.write_text(s.replace(old, new))
PY
expect_red "F1 把 bug ① 修复还原成旧 paint()（关集合模式不清 DOM）"

# F2: bug ② 还原成「先读快照，再把两半一起写回」
reset_red
python3 - "$RED" <<'PY'
import sys
from pathlib import Path
p = Path(sys.argv[1]) / 'modules/shell/src/host/leftpanel-state.ts'
s = p.read_text()
old = """      // 只把真的带了的半区放进补丁：`undefined` = 别动它。
      const source = payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
      const patch: LeftpanelPatch = {
        ...(source.hidden === undefined ? {} : { hidden: source.hidden }),
        ...(source.collection === undefined ? {} : { collection: source.collection }),
      }
      writeNodeJson(response, 200, await store.patch(patch))
"""
new = """      const source = payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
      const current = await store.read()
      writeNodeJson(response, 200, await store.patch({
        hidden: source.hidden === undefined ? current.hidden : source.hidden,
        collection: source.collection === undefined ? current.collection : source.collection,
      }))
"""
assert old in s
p.write_text(s.replace(old, new))
PY
expect_red "F2 把 bug ② 修复还原成旧 handler（先读快照再整份写回）"
if SH3_WORKTREE="$RED" node "$HERE/probes/concurrent-post-probe.mjs" > "$TMP/own-concurrent-red.out" 2>&1; then
  bad "F2 我自己的并发探测在旧写法下居然绿"
else
  ok "F2 我自己的真实 HTTP 并发探测在旧写法下红（$(grep -a '^SUMMARY' "$TMP/own-concurrent-red.out")）"
fi
grep -aE '^FAIL|^SUMMARY' "$TMP/own-concurrent-red.out" | head -3 | sed 's/^/     /'

# F3: 去掉 normalizeHidden 的 trim/去空/长度上限/空白检查/去重
reset_red
python3 - "$RED" <<'PY'
import sys
from pathlib import Path
p = Path(sys.argv[1]) / 'modules/shell/src/host/leftpanel-state.ts'
s = p.read_text()
old = """export function normalizeHidden(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const ids = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const id = entry.trim()
    if (id === '' || id.length > 120 || /\\s/.test(id)) continue
    ids.add(id)
  }
  return [...ids].sort()
}"""
new = """export function normalizeHidden(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const ids: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    ids.push(entry)
  }
  return ids.sort()
}"""
assert old in s
p.write_text(s.replace(old, new))
PY
expect_red "F3 去掉 normalizeHidden 的去重/去空/长度上限/空白检查"

# F4: 把 collection.enabled「只认字面 true」放宽成 Boolean(...)
reset_red
python3 - "$RED" <<'PY'
import sys
from pathlib import Path
p = Path(sys.argv[1]) / 'modules/shell/src/client/leftpanel/state.ts'
s = p.read_text()
old = "  const enabled = source.enabled === undefined ? COLLECTION_DEFAULT.enabled : source.enabled === true"
new = "  const enabled = source.enabled === undefined ? COLLECTION_DEFAULT.enabled : Boolean(source.enabled)"
assert old in s
p.write_text(s.replace(old, new))
PY
expect_red "F4 把 collection.enabled 的「只认字面 true」放宽成 Boolean(...)"
reset_red
rm -rf "$RED"
green_tests

# ──────────────────────────────────────────────────────────────────────────
section "G 隔离 DSH（端口 13198，隔离目录 $ISO/home）"
if node "$HERE/probes/isolated-13198.mjs" > "$TMP/isolated-13198.out" 2>&1; then
  ok "隔离 DSH 探测 exit=0"
else
  bad "隔离 DSH 探测失败"
fi
grep -aE '^(PASS|FAIL|INFO)|汇总|DSH 已停' "$TMP/isolated-13198.out"

# ──────────────────────────────────────────────────────────────────────────
section "H 清理与残留"
rm -rf "$TMP"
if [ -e "$TMP" ]; then
  bad "临时目录还在：$TMP"
else
  ok "临时目录已删：$TMP"
fi
echo "—— 我起的残留进程（13198 / chk-sh3 相关）：——"
leftover=$(pgrep -af 'chk-sh3|isolated-13198|port 13198' | grep -v 'pgrep' | grep -v 'run-check' || true)
if [ -z "$leftover" ]; then
  ok "没有我起的残留进程"
else
  bad "还有残留进程："
  printf '%s\n' "$leftover"
fi
echo "—— 端口 13198 / 13194：——"
if ss -ltnpH | grep -qE ':(13198|13194) '; then
  bad "13198/13194 还被占着"
  ss -ltnpH | grep -E ':(13198|13194) '
else
  ok "13198 / 13194 空"
fi

section "I 合入树对照（只读 git show / git diff，不写别人的工作树）"
merged_files=$(git -C "$WORKTREE" diff --stat wp/sh3 refactor/harness -- \
  modules/shell/src/client/leftpanel modules/shell/src/host/leftpanel-state.ts modules/shell/src/host/leftpanel.ts \
  modules/shell/test/shell.leftpanel-host.test.mjs modules/shell/test/shell.leftpanel-client.test.mjs \
  modules/shell/test/shell.leftpanel.module.test.mjs | wc -l)
if [ "$merged_files" -eq 0 ]; then
  ok "合入树 refactor/harness 的 SH3 源码/测试与 wp/sh3 逐字节一致"
else
  echo "INFO 合入树与 wp/sh3 的 SH3 文件差异（非零，可能有别的合入改动）："
  git -C "$WORKTREE" diff --stat wp/sh3 refactor/harness -- modules/shell/src/client/leftpanel modules/shell/src/host/leftpanel-state.ts modules/shell/src/host/leftpanel.ts modules/shell/test/shell.leftpanel-host.test.mjs modules/shell/test/shell.leftpanel-client.test.mjs modules/shell/test/shell.leftpanel.module.test.mjs
fi
echo "合入树 mod-shell 测试文件与条数（git show 计数）："
for f in $(git -C "$WORKTREE" ls-tree -r --name-only refactor/harness modules/shell/test | grep -E '\.test\.mjs$'); do
  printf '  %-44s %s\n' "$(basename "$f")" "$(git -C "$WORKTREE" show "refactor/harness:$f" | grep -c '^test(')"
done
merged_inventory=$(git -C "$WORKTREE" show refactor/harness:libs/dsh-api/api-inventory.json | grep -c 'leftpanel')
if [ "$merged_inventory" -gt 0 ]; then
  ok "合入树 libs/dsh-api/api-inventory.json 已包含 leftpanel 使用（$merged_inventory 处）→ BLOCKED §1 已由合入解决"
else
  bad "合入树 api-inventory 不含 leftpanel"
fi
merged_inject=$(git -C "$WORKTREE" show refactor/harness:modules/shell/module.json | tr -d ' \n' | grep -o '"inject":\[[^]]*\]' | head -1)
echo "合入树 modules/shell/module.json 的 client.inject：$merged_inject"
merged_callers=$(git -C "$WORKTREE" grep -n 'mountLeftpanel' refactor/harness -- modules/shell/src packages/dsh-harness/src | grep -v 'leftpanel/index.ts' | grep -v 'leftpanel/mount.ts' | wc -l)
if [ "$merged_callers" -eq 0 ]; then
  echo "GAP [合入树] 没有非测试代码调用 mountLeftpanel：装 dsh-harness 后左侧面板界面不会出现（SH4 收口；SH3 的隔离实测是注入挂载测的）"
else
  echo "INFO [合入树] mountLeftpanel 已有调用者："
  git -C "$WORKTREE" grep -n 'mountLeftpanel' refactor/harness -- modules/shell/src packages/dsh-harness/src | grep -v 'leftpanel/index.ts' | grep -v 'leftpanel/mount.ts'
fi
merged_installs=$(git -C "$WORKTREE" grep -n 'installCockpit\|mountLeftpanel' refactor/harness -- modules/shell/src/client/install.ts modules/shell/src/client/cockpit/install.ts | head -6)
echo "$merged_installs" | sed 's/^/  /'

section "SUMMARY"
echo "SELF-CHECK PASS=$PASS FAIL=$FAIL"
if [ "$FAIL" -eq 0 ]; then
  exit 0
fi
exit 1
