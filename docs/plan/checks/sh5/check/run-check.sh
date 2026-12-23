#!/usr/bin/env bash
# SH5 检查：从零重跑全部探测。
#   - 只在 /home/xirizhi/work/tmp/2026-12-23/chk-sh5 下写；先删掉它也能跑。
#   - 工作树只读：改坏/还原都在副本 repo/ 里做（副本是 reflink 拷贝，自带独立 git 作还原点）。
#   - 隔离 DSH 端口 13205、DSH_HOME 钉在 chk-sh5/iso/home，拒绝非隔离目录。
#   - 结束前确认端口释放、进程无残留、删掉副本与隔离目录；完整输出写到本脚本旁的 last-run.txt。
# 用法：bash docs/plan/checks/sh5/check/run-check.sh
set -uo pipefail

WORKTREE="${SH5_CHECK_WORKTREE:-/home/xirizhi/work/worktrees/dsh-plugins/sh5}"
MERGED="${SH5_MERGED_WORKTREE:-/home/xirizhi/work/worktrees/dsh-plugins/lead}"
TEMP_ROOT="/home/xirizhi/work/tmp/2026-12-23/chk-sh5"
REPO="$TEMP_ROOT/repo"
ISO_ROOT="$TEMP_ROOT/iso"
CHECK_DIR="$WORKTREE/docs/plan/checks/sh5/check"
PORT=13205
export DSH_HOME="$ISO_ROOT/home"
export NX_DAEMON=false   # 副本与工作树会抢同一个 Nx daemon socket（实测报「different workspace」），一律不开 daemon

case "$DSH_HOME" in
  /home/xirizhi/work/tmp/2026-12-23/chk-sh5/*) ;;
  *) echo "REFUSE: DSH_HOME($DSH_HOME) 不是隔离目录"; exit 2 ;;
esac
[ "$DSH_HOME" = "/home/xirizhi/.dsh" ] && { echo "REFUSE: 不许用 ~/.dsh"; exit 2; }

mkdir -p "$CHECK_DIR"
exec > >(tee "$CHECK_DIR/last-run.txt") 2>&1

pass=0; fail=0; gap=0
ok()   { pass=$((pass + 1)); echo "PASS $1"; }
bad()  { fail=$((fail + 1)); echo "FAIL $1"; }
note() { gap=$((gap + 1)); echo "GAP  $1"; }
info() { echo "INFO $1"; }

# run_expect <期望退出码> <标签> -- <命令...>
run_expect() {
  local want="$1" label="$2"; shift 2
  [ "$1" = "--" ] && shift
  "$@" > "$TEMP_ROOT/out.tmp" 2>&1
  local got=$?
  if [ "$got" = "$want" ]; then
    ok "$label (exit $got)"
  else
    bad "$label (exit $got，期望 $want)"
    tail -12 "$TEMP_ROOT/out.tmp" | sed 's/^/     /'
  fi
}

echo "== 0. 准备副本（reflink 拷贝；独立 git 作还原点）"
rm -rf "$TEMP_ROOT"
mkdir -p "$TEMP_ROOT" "$ISO_ROOT"
cp -a --reflink=auto "$WORKTREE/." "$REPO/" || { echo "复制失败"; exit 3; }
rm -rf "$REPO/.git"
git -C "$REPO" init -q
git -C "$REPO" add -A
git -C "$REPO" -c user.email=check@chk-sh5 -c user.name=chk-sh5 commit -qm "check copy baseline"
[ "$(git -C "$REPO" status --porcelain | wc -l)" = "0" ] && ok "副本干净" || bad "副本不干净"
WT_DIRTY=$(git -C "$WORKTREE" status --porcelain | grep -v 'docs/plan/checks/sh5/' | wc -l)
if [ "$WT_DIRTY" = "0" ]; then ok "工作树除 docs/plan/checks/sh5/ 外干净"; else bad "工作树有其它改动（$WT_DIRTY 行）"; git -C "$WORKTREE" status --porcelain | grep -v 'docs/plan/checks/sh5/' | head -5 | sed 's/^/     /'; fi

echo
echo "== 1. 删干净了没（目录 / Nx 项目 / workspace / 现役依赖）"
for p in dsh-cockpit dsh-leftpanel dsh-design-system; do
  if [ -d "$WORKTREE/packages/$p" ]; then bad "packages/$p 仍存在"; else ok "packages/$p 不存在"; fi
done
# 副本的 node_modules 记录的是工作树路径，第一次 pnpm 命令会自己同步锁文件/依赖；
# 先做一次预热并把同步后的 pnpm-lock.yaml 提交进副本，后面 nx 输出才干净、还原点也一致。
( cd "$REPO" && pnpm exec playwright --version ) > "$TEMP_ROOT/warmup.txt" 2>&1 || true
if [ -n "$(git -C "$REPO" diff --name-only -- pnpm-lock.yaml)" ]; then
  git -C "$REPO" add pnpm-lock.yaml
  git -C "$REPO" -c user.email=check@chk-sh5 -c user.name=chk-sh5 commit -qm "copy: pnpm sync lockfile"
fi
info "ls packages/ = $(ls "$WORKTREE/packages" | tr '\n' ' ')"

( cd "$REPO" && pnpm -s nx show projects ) > "$TEMP_ROOT/projects.txt" 2>&1
if grep -qE '^(dsh-cockpit|dsh-leftpanel|dsh-design-system)$' "$TEMP_ROOT/projects.txt"; then
  bad "nx show projects 仍列旧包"; grep -E '^(dsh-cockpit|dsh-leftpanel|dsh-design-system)$' "$TEMP_ROOT/projects.txt" | sed 's/^/     /'
else
  ok "nx show projects 不含三个旧包（$(grep -cE '^[a-z][a-z0-9.-]*$' "$TEMP_ROOT/projects.txt") 个项目）"
fi
info "nx show projects = $(grep -E '^[a-z][a-z0-9.-]*$' "$TEMP_ROOT/projects.txt" | tr '\n' ' ')"

if grep -q 'dsh-cockpit\|dsh-leftpanel\|dsh-design-system' "$WORKTREE/pnpm-workspace.yaml"; then bad "pnpm-workspace.yaml 仍提旧包"; else ok "pnpm-workspace.yaml 不含旧包"; fi

if grep -rnE "(from|require\()\s*['\"](@xirizhi/dsh-leftpanel|dsh-cockpit|dsh-design-system)['\"]" \
  "$WORKTREE/packages" "$WORKTREE/modules" "$WORKTREE/libs" "$WORKTREE/tools" "$WORKTREE/apps" \
  --exclude-dir=node_modules --exclude-dir=dist 2>/dev/null | grep -q .; then
  bad "现役代码仍有 import/require 旧包"; grep -rnE "(from|require\()\s*['\"](@xirizhi/dsh-leftpanel|dsh-cockpit|dsh-design-system)['\"]" \
  "$WORKTREE/packages" "$WORKTREE/modules" "$WORKTREE/libs" "$WORKTREE/tools" "$WORKTREE/apps" \
  --exclude-dir=node_modules --exclude-dir=dist 2>/dev/null | head -5 | sed 's/^/     /'
else
  ok "现役代码没有 import/require 三个旧包"
fi
if grep -rn 'dsh-cockpit\|dsh-leftpanel\|dsh-design-system' --include=package.json "$WORKTREE/packages" "$WORKTREE/modules" "$WORKTREE/libs" "$WORKTREE/apps" 2>/dev/null | grep -q .; then
  bad "有 package.json 仍依赖/声明旧包"; grep -rn 'dsh-cockpit\|dsh-leftpanel\|dsh-design-system' --include=package.json "$WORKTREE/packages" "$WORKTREE/modules" "$WORKTREE/libs" "$WORKTREE/apps" 2>/dev/null | sed 's/^/     /'
else
  ok "没有 package.json 依赖旧包"
fi

dangling=0
for link in node_modules/dsh-cockpit node_modules/dsh-design-system node_modules/@xirizhi/dsh-leftpanel; do
  if [ -L "$WORKTREE/$link" ] && [ ! -e "$WORKTREE/$link" ]; then dangling=$((dangling + 1)); fi
done
if [ "$dangling" = "0" ]; then ok "node_modules 没有旧包的悬空软链"; else note "node_modules 有 $dangling 个指向已删包的悬空软链（本机安装残留，不入库；pnpm install 会清）"; fi

( cd "$WORKTREE" && grep -rn 'dsh-cockpit\|dsh-leftpanel\|dsh-design-system' --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.nx --exclude-dir=dist . ) > "$TEMP_ROOT/residue.txt" 2>/dev/null || true
R_TOTAL=$(wc -l < "$TEMP_ROOT/residue.txt")
R_PLAN=$(grep -c '^\./docs/plan/' "$TEMP_ROOT/residue.txt" || true)
R_WORKLOG=$(grep -c '^\./docs/plan/worklog/' "$TEMP_ROOT/residue.txt" || true)
R_CHECKS=$(grep -c '^\./docs/plan/checks/' "$TEMP_ROOT/residue.txt" || true)
R_FILES=$(grep -v '^\./docs/plan/' "$TEMP_ROOT/residue.txt" | cut -d: -f1 | sort -u | wc -l)
info "全仓旧包名命中 $R_TOTAL 行 / 非 docs-plan 文件 $R_FILES 个；其中 docs/plan $R_PLAN 行（worklog $R_WORKLOG、checks $R_CHECKS，属历史）"
info "非 docs/plan 里还提到旧包的文件（需逐条分类）："
grep -v '^\./docs/plan/' "$TEMP_ROOT/residue.txt" | cut -d: -f1 | sort -u | sed 's/^/     /'

echo
echo "== 2. 锁文件 / workspace importer"
for pkg in dsh-cockpit dsh-leftpanel dsh-design-system; do
  if grep -q "^  packages/$pkg:" "$WORKTREE/pnpm-lock.yaml"; then
    bad "pnpm-lock.yaml 仍留已删包 importer：$(grep -n "^  packages/$pkg:" "$WORKTREE/pnpm-lock.yaml" | tr '\n' ' ')"
  else
    ok "pnpm-lock.yaml 没有 packages/$pkg importer"
  fi
done
if grep -q '^  libs/ui:' "$WORKTREE/pnpm-lock.yaml"; then
  ok "pnpm-lock.yaml 有 libs/ui importer"
else
  bad "pnpm-lock.yaml 缺 libs/ui importer（libs/ui/package.json 已是 workspace 包，锁文件却不同步）"
fi
# 复现「pnpm 会自己改锁文件」——副本第一次 pnpm 命令的同步 diff（已提交为 HEAD）
if git -C "$REPO" rev-parse HEAD~1 >/dev/null 2>&1 && [ -n "$(git -C "$REPO" diff --name-only HEAD~1 HEAD -- pnpm-lock.yaml)" ]; then
  info "复现：副本里跑一次 pnpm 命令就把 pnpm-lock.yaml 同步成下面这样（$(git -C "$REPO" diff --numstat HEAD~1 HEAD -- pnpm-lock.yaml)）："
  git -C "$REPO" diff HEAD~1 HEAD -- pnpm-lock.yaml | grep -E '^[+-]  (libs/ui|packages/dsh-(cockpit|leftpanel|design-system))' | sed 's/^/     /'
else
  info "副本第一次 pnpm 命令没有改 pnpm-lock.yaml（行为可能依赖 node_modules 状态）"
fi

echo
echo "== 3. 契约守卫（值不变 / source 指新家 / 反向验证）"
run_expect 0 "contract-guard check.mjs：41 条 OK" -- bash -c "cd '$REPO' && node tools/contract-guard/check.mjs"
grep -q '不可变 41 条（失败 0 条）' "$TEMP_ROOT/out.tmp" && ok "输出含「不可变 41 条（失败 0 条）」" || bad "输出不是 41 条 OK"
grep -q 'contract-guard: PASS' "$TEMP_ROOT/out.tmp" && ok "输出含 contract-guard: PASS" || bad "输出不含 PASS"
run_expect 0 "contract-guard report --check（md 与 JSON 同步）" -- bash -c "cd '$REPO' && node tools/contract-guard/report.mjs --check"
run_expect 0 "contract-guard:verify（Nx target）" -- bash -c "cd '$REPO' && pnpm -s nx run contract-guard:verify --skip-nx-cache"

if python3 - "$WORKTREE" "$REPO" <<'PY'
import json, subprocess, sys, os, re
wt, repo = sys.argv[1], sys.argv[2]
old = json.loads(subprocess.run(['git', '-C', wt, 'show', '30565fd:tools/contract-guard/identifiers.json'], capture_output=True, text=True).stdout)
new = json.load(open(os.path.join(repo, 'tools/contract-guard/identifiers.json')))
def idx(d): return {e['id']: e for g in ('immutable', 'mutable', 'm4Relocate') for e in d.get(g, [])}
io, inn = idx(old), idx(new)
bad = 0
if set(io) != set(inn):
    print('     ID 集合变化', set(io) ^ set(inn)); bad += 1
for k in io:
    for f in ('value', 'match', 'kind', 'immutable', 'why'):
        if io[k].get(f) != inn[k].get(f):
            print(f'     {k}.{f} 变化: {io[k].get(f)!r} -> {inn[k].get(f)!r}'); bad += 1
moved = [k for k in io if io[k].get('source') != inn[k].get('source')]
print(f'     source 改新家的条目 = {len(moved)}')
if len(moved) != 17:
    print('     期望 17 条 source 变更'); bad += 1
mun = []
for g in ('immutable', 'mutable', 'm4Relocate'):
    for e in new.get(g, []):
        f, ln = e['source']['file'], e['source']['line']
        p = os.path.join(repo, f)
        if not os.path.exists(p):
            print(f'     MISSING FILE [{g}] {e["id"]} -> {f}:{ln}'); mun.append(e['id']); continue
        lines = open(p, encoding='utf-8').read().splitlines()
        if not (0 < ln <= len(lines)) or not re.search(e['match'], lines[ln - 1]):
            print(f'     LINE/MATCH [{g}] {e["id"]} -> {f}:{ln}')
            if g == 'immutable': bad += 1
            else: mun.append(f'{g}:{e["id"]}')
print(f'     mutable/m4 声明行不匹配 = {len([m for m in mun if m.startswith(("mutable:", "m4Relocate:"))])}（不参与失败判定）: {mun}')
print('     report_exit', 0 if bad == 0 else 1)
sys.exit(bad)
PY
then ok "identifiers.json：value/match/kind 逐条未变；17 条 source 改新家；41 条 immutable 声明行都存在且含字面量"
else bad "identifiers.json 对比不通过（见上）"
fi

# 反向验证（都在副本里改，改完 git checkout 还原）
git -C "$REPO" checkout -- tools/contract-guard/identifiers.json modules/shell/src/client/cockpit/constants.ts

python3 - "$REPO" <<'PY'
import json, sys, os
p = os.path.join(sys.argv[1], 'tools/contract-guard/identifiers.json')
d = json.load(open(p))
for e in d['immutable']:
    if e['id'] == 'storage.cockpit.active':
        e['value'] = 'dsh-cockpit:active-CHECK-VALUE'; break
json.dump(d, open(p, 'w'), ensure_ascii=False, indent=2)
PY
( cd "$REPO" && node tools/contract-guard/check.mjs ) > "$TEMP_ROOT/cg-b1.txt" 2>&1; c=$?
if [ "$c" = 0 ]; then
  note "反向(改 identifiers.json 的 value 一个字、source/match 不动) → check 仍 PASS：value 只是说明字段，不参与判定；lead 建议的「改 value 应红」不成立（要红得改 match 或源码/声明行）"
else
  bad "改 value 意外变红（exit $c）"
fi
git -C "$REPO" checkout -- tools/contract-guard/identifiers.json

python3 - "$REPO" <<'PY'
import json, sys, os
p = os.path.join(sys.argv[1], 'tools/contract-guard/identifiers.json')
d = json.load(open(p))
for e in d['immutable']:
    if e['id'] == 'storage.cockpit.active':
        e['match'] = "['\"]dsh-cockpit:active-CHECK-VALUE['\"]"; break
json.dump(d, open(p, 'w'), ensure_ascii=False, indent=2)
PY
( cd "$REPO" && node tools/contract-guard/check.mjs ) > "$TEMP_ROOT/cg-b2.txt" 2>&1; c=$?
if [ "$c" = 1 ] && grep -q 'FAIL storage.cockpit.active' "$TEMP_ROOT/cg-b2.txt"; then ok "反向(改 match 为不存在串) → check 红，点名 storage.cockpit.active"; else bad "改 match 未按预期变红（exit $c）"; tail -4 "$TEMP_ROOT/cg-b2.txt" | sed 's/^/     /'; fi
git -C "$REPO" checkout -- tools/contract-guard/identifiers.json

python3 - "$REPO" <<'PY'
import json, sys, os
p = os.path.join(sys.argv[1], 'tools/contract-guard/identifiers.json')
d = json.load(open(p))
for e in d['immutable']:
    if e['id'] == 'storage.cockpit.active':
        e['source']['file'] = 'modules/shell/src/client/cockpit/does-not-exist.ts'; break
json.dump(d, open(p, 'w'), ensure_ascii=False, indent=2)
PY
( cd "$REPO" && node tools/contract-guard/check.mjs ) > "$TEMP_ROOT/cg-b3.txt" 2>&1; c=$?
if [ "$c" = 1 ] && grep -q '声明源码文件不存在' "$TEMP_ROOT/cg-b3.txt"; then ok "反向(immutable source 指到不存在的文件) → check 红（check.mjs 对 immutable 不会漏）"; else bad "source 指向不存在文件未红（exit $c）"; tail -4 "$TEMP_ROOT/cg-b3.txt" | sed 's/^/     /'; fi
git -C "$REPO" checkout -- tools/contract-guard/identifiers.json

python3 - "$REPO" <<'PY'
import sys, os
p = os.path.join(sys.argv[1], 'modules/shell/src/client/cockpit/constants.ts')
s = open(p, encoding='utf-8').read()
old = "export const ACTIVE_KEY = 'dsh-cockpit:active'"
assert old in s
open(p, 'w', encoding='utf-8').write(s.replace(old, "export const ACTIVE_KEY = 'dsh-cockpit:active-CHECK'", 1))
PY
( cd "$REPO" && node tools/contract-guard/check.mjs ) > "$TEMP_ROOT/cg-b4.txt" 2>&1; c=$?
if [ "$c" = 1 ] && grep -q 'FROM\|声明行 modules/shell/src/client/cockpit/constants.ts:20 不含' "$TEMP_ROOT/cg-b4.txt"; then ok "反向(源码里把存储键常量改一个字) → check 红，点名声明行"; else bad "改源码常量未按预期变红（exit $c）"; tail -4 "$TEMP_ROOT/cg-b4.txt" | sed 's/^/     /'; fi
git -C "$REPO" checkout -- modules/shell/src/client/cockpit/constants.ts
run_expect 0 "还原后 contract-guard 绿" -- bash -c "cd '$REPO' && node tools/contract-guard/check.mjs"

echo
echo "== 4. 设计工具链（审计对象、搬文件、作者侧脚本）"
run_expect 0 "tokens audit 绿（66/66）" -- bash -c "cd '$REPO' && node tools/design/tokens.mjs audit"
grep -q '66/66 项达标' "$TEMP_ROOT/out.tmp" && ok "tokens audit 输出 66/66" || bad "tokens audit 不是 66/66"

cp "$REPO/libs/ui/design/designs/stone.json" "$TEMP_ROOT/stone.json.bak"
python3 - "$REPO" <<'PY'
import json, sys, os
p = os.path.join(sys.argv[1], 'libs/ui/design/designs/stone.json')
d = json.load(open(p)); d['palette']['light']['text'] = '#8a8a8a'
json.dump(d, open(p, 'w'), ensure_ascii=False, indent=2)
PY
( cd "$REPO" && node tools/design/tokens.mjs audit --json ) > "$TEMP_ROOT/tokens-red.json" 2>&1; c=$?
if [ "$c" = 1 ] && grep -q 'contrast-failure' "$TEMP_ROOT/tokens-red.json"; then ok "反向(改坏 libs/ui/design/designs/stone.json 的对比度) → tokens audit 红（exit 1，contrast-failure）"; else bad "改坏 libs/ui 对比度后 tokens audit 没红（exit $c）"; tail -6 "$TEMP_ROOT/tokens-red.json" | sed 's/^/     /'; fi
cp "$TEMP_ROOT/stone.json.bak" "$REPO/libs/ui/design/designs/stone.json"
run_expect 0 "还原 stone.json 后 tokens audit 绿" -- bash -c "cd '$REPO' && node tools/design/tokens.mjs audit"

run_expect 0 "design lint --all --fail" -- bash -c "cd '$REPO' && node tools/design/cli.mjs lint --all --fail"
run_expect 0 "design baseline --check" -- bash -c "cd '$REPO' && node tools/design/cli.mjs baseline --check"
run_expect 0 "design model --check" -- bash -c "cd '$REPO' && node tools/design/cli.mjs model --check"
run_expect 0 "node --test tools/design/test/*.mjs（104 条）" -- bash -c "cd '$REPO' && node --test tools/design/test/*.mjs"
grep -q 'ℹ tests 104' "$TEMP_ROOT/out.tmp" && ok "tools/design 测试数 = 104" || bad "tools/design 测试数不是 104"

moved="scripts/cli.mjs scripts/spec.mjs scripts/kit-types.mjs scripts/syntax-check.mjs design/tokens.css design/tokens.dtcg.json design/model.json design/kit.d.ts design/ui-spec.md"
diff_moved=0
for f in $moved; do
  if ! cmp -s <(git -C "$WORKTREE" show "30565fd:packages/dsh-design-system/$f") "$WORKTREE/libs/ui/$f"; then diff_moved=$((diff_moved + 1)); echo "     DIFF libs/ui/$f"; fi
done
while IFS= read -r f; do
  if ! cmp -s <(git -C "$WORKTREE" show "30565fd:packages/dsh-design-system/spec/$f") "$WORKTREE/libs/ui/spec/$f"; then diff_moved=$((diff_moved + 1)); echo "     DIFF libs/ui/spec/$f"; fi
done < <(cd "$WORKTREE/libs/ui/spec" && find presets starter -type f | sort)
if [ "$diff_moved" = 0 ]; then ok "搬到 libs/ui 的 9 个文件 + 7 个 spec 预设/起始文件与旧包逐字节相同"; else bad "有 $diff_moved 个搬来的文件与旧包不同"; fi

run_expect 0 "libs/ui/scripts/kit-types.mjs --check" -- bash -c "cd '$REPO' && node libs/ui/scripts/kit-types.mjs --check"
run_expect 0 "libs/ui/scripts/syntax-check.mjs" -- bash -c "cd '$REPO' && node libs/ui/scripts/syntax-check.mjs"
run_expect 0 "libs/ui/scripts/cli.mjs spec validate --root libs/ui" -- bash -c "cd '$REPO' && node libs/ui/scripts/cli.mjs spec validate --root libs/ui"
run_expect 0 "libs/ui/scripts/build.mjs --check" -- bash -c "cd '$REPO' && node libs/ui/scripts/build.mjs --check"

if grep -rn 'kit-types\|spec validate\|syntax-check' "$WORKTREE/libs/ui/package.json" "$WORKTREE/libs/ui/project.json" "$WORKTREE/package.json" "$WORKTREE/nx.json" "$WORKTREE/.github/workflows" 2>/dev/null | grep -q .; then
  info "作者侧脚本在门禁配置里出现：$(grep -rn 'kit-types\|spec validate\|syntax-check' "$WORKTREE/libs/ui/package.json" "$WORKTREE/libs/ui/project.json" "$WORKTREE/package.json" "$WORKTREE/nx.json" "$WORKTREE/.github/workflows" 2>/dev/null | head -3 | tr '\n' ' ')"
else
  note "旧 dsh-design-system verify 里的 3 条检查（scripts/syntax-check.mjs、kit-types --check、spec validate）删除后没接进任何门禁；spec.mjs（1550 行）现在没有测试也没有门禁（libs/ui/README 已说明「都不在 ui:verify 的门禁里」）"
fi
info "tools/design 里还提到旧包的行（人工看：均为注释/文档/存储键，无现役路径）："
grep -rn 'dsh-cockpit\|dsh-leftpanel\|dsh-design-system' "$WORKTREE/tools/design" | sed "s#$WORKTREE/#     #" | head -10
if ! grep -q 'modules/shell\|libs/ui\|dsh-harness' "$WORKTREE/tools/design/install-targets.mjs"; then
  note "tools/design/install-targets.mjs 的 PROJECTS 仍只有 5 个旧包，不含 libs/ui、modules/shell、dsh-harness（它不在任何门禁里，但拿 --check 当门禁会漏新项目）"
fi

echo
echo "== 5. 基线脚本与门禁"
if python3 - "$WORKTREE" <<'PY'
import re, sys, os
wt = sys.argv[1]
text = open(os.path.join(wt, 'tools/baseline/record.mjs'), encoding='utf-8').read()
m = re.search(r'const PACKAGES = \[(.*?)\]', text, re.S)
pkgs = re.findall(r"'([^']+)'", m.group(1)) if m else []
expected = ['dsh-context-domains', 'dsh-horon', 'dsh-plugin-updater', 'dsh-credentials-vaultwarden', 'dsh-archify-projects', 'kernel', 'dsh-harness', 'ui', 'mod-shell']
print('     record.mjs PACKAGES =', pkgs)
if pkgs != expected:
    print('     期望', expected); sys.exit(1)
e = re.search(r'const EXPECTED = \{(.*?)\}', text, re.S)
nums = [int(x) for x in re.findall(r':\s*(\d+)', e.group(1))] if e else []
print('     EXPECTED 各项之和 =', sum(nums), nums)
if sum(nums) != 1035:
    sys.exit(1)
sys.exit(0)
PY
then ok "record.mjs：PACKAGES 9 项与期望一致、EXPECTED 合计 1035"; else bad "record.mjs 与 9 包 1035 不一致"; fi

python3 - "$WORKTREE" <<'PY'
import json, sys, os
wt = sys.argv[1]
d = json.load(open(os.path.join(wt, 'tools/baseline/verify-baseline.json')))
names = [p['name'] for p in d['packages']]
old = [n for n in names if n in ('dsh-cockpit', 'dsh-leftpanel', 'dsh-design-system')]
print(f'     wp/sh5 的 verify-baseline.json：{len(names)} 个包，合计 {d["totals"]["tests"]}，旧包条目 {old}')
PY
if python3 -c "import json,sys; d=json.load(open('$WORKTREE/tools/baseline/verify-baseline.json')); sys.exit(0 if any(p['name'] in ('dsh-cockpit','dsh-leftpanel','dsh-design-system') for p in d['packages']) else 1)"; then
  note "wp/sh5 的 tools/baseline/verify-baseline.json 仍是 12 包 1133（含已删三包）；SH5 按规矩没重录，合入后才由主会话重录（见下面合入树检查）"
else
  ok "wp/sh5 的 verify-baseline.json 已不含旧包"
fi

if [ -f "$MERGED/tools/baseline/verify-baseline.json" ]; then
  if python3 - "$MERGED" <<'PY'
import json, sys, os
d = json.load(open(os.path.join(sys.argv[1], 'tools/baseline/verify-baseline.json')))
names = [p['name'] for p in d['packages']]
print(f'     合入树 verify-baseline.json：{len(names)} 个包 {names}，合计 {d["totals"]["tests"]}；recordedAt={d["recordedAt"]}')
sys.exit(0 if len(names) == 9 and d['totals']['tests'] == 1035 else 1)
PY
  then ok "合入树（lead）的 verify-baseline.json 已重录为 9 包 1035"; else note "合入树 verify-baseline.json 不是 9 包 1035（可能还没重录）"; fi
  info "合入树 verify-run.log 最后一行：$(grep -a -o 'Successfully ran target verify.*' "$MERGED/tools/baseline/verify-run.log" 2>/dev/null | tail -1)"
else
  info "找不到合入树 $MERGED（跳过 1035 核对）"
fi

if git -C "$WORKTREE" diff --name-only 30565fd..HEAD -- packages/dsh-context-domains packages/dsh-horon packages/dsh-plugin-updater packages/dsh-credentials-vaultwarden packages/dsh-archify-projects | grep -q .; then
  bad "五个旧包在 SH5 提交里有改动（应该零改动）"
else
  ok "五个旧包在 30565fd..HEAD 零改动（所以没有重跑它们的 verify）"
fi

run_expect 0 "tools:test（22 条）" -- bash -c "cd '$REPO' && pnpm -s nx run tools:test --skip-nx-cache --outputStyle=static"
grep -q 'tests 22' "$TEMP_ROOT/out.tmp" && ok "tools:test 测试数 = 22" || bad "tools:test 不是 22"

( cd "$REPO" && pnpm agent:verify --json ) > "$TEMP_ROOT/agent-verify.json" 2>/dev/null; code=$?
if python3 - "$TEMP_ROOT/agent-verify.json" "$code" <<'PY'
import json, sys
d = json.load(open(sys.argv[1])); code = int(sys.argv[2])
errs = d.get('errors', [])
names = sorted(e['message'].split(':')[0] for e in errs if e.get('code') == 'verify-target-missing')
print('     agent:verify exit =', code, '; summary =', d.get('summary'))
print('     errors =', [(e.get('code'), e.get('message')[:40]) for e in errs])
ok = (code == 1 and len(errs) == 3 and names == ['dsh-cockpit', 'dsh-design-system', 'dsh-leftpanel']
      and '6/7' in d.get('summary', '') and '1035' in d.get('summary', ''))
sys.exit(0 if ok else 1)
PY
then ok "wp/sh5 的 agent:verify 只红在 3 条 verify-target-missing（6/7 门禁过、9 包 1035 测试）；证实开发说法"; else bad "agent:verify 的失败原因与开发说的不一致（见上）"; fi

if grep -q '1133\|八个旧包' "$WORKTREE/tools/baseline/README.md"; then
  note "tools/baseline/README.md 仍是旧口径（「八个旧包」「1133」与含已删包的命令示例）；SH5 任务书与 BLOCKED 都没提它，主会话重录后也没改"
else
  ok "tools/baseline/README.md 已是 9 包 1035 口径"
fi

echo
echo "== 6. K13 页面测试（静态 + 反向红→绿）"
if python3 - "$WORKTREE" <<'PY'
import json, re, subprocess, sys, os
wt = sys.argv[1]
def show(path):
    return subprocess.run(['git', '-C', wt, 'show', '30565fd:' + path], capture_output=True, text=True).stdout
old = json.loads(show('packages/dsh-harness/tests/pages/baseline.json'))
new = json.load(open(os.path.join(wt, 'packages/dsh-harness/tests/pages/baseline.json')))
op, np_ = old['cockpit']['pages'], new['cockpit']['pages']
print('     旧基线页数', len(op), '新基线页数', len(np_))
bad = 0
if len(np_) != 10: print('     期望 10 页'); bad += 1
for o, n in zip(op, np_):
    for k in ('position', 'key', 'label', 'selector', 'declaredOrder'):
        if o.get(k) != n.get(k):
            print(f'     {n.get("key")} 的 {k} 变了: {o.get(k)!r} -> {n.get(k)!r}'); bad += 1
    if o.get('key') != 'design-system' and (o.get('plugin') != n.get('plugin') or o.get('source') != n.get('source')):
        print(f'     {o.get("key")} 的 plugin/source 变了'); bad += 1
ds = np_[0]
print('     design-system: plugin=', ds.get('plugin'), ' source=', ds.get('source'))
if ds.get('plugin') != 'dsh-harness' or ds.get('source') != 'modules/shell/module.json:22': bad += 1
if old.get('allowedFailures') != new.get('allowedFailures'):
    print('     allowedFailures 变了'); bad += 1
print('     allowedFailures =', [(a['method'], a['path'], a['status']) for a in new.get('allowedFailures', [])])
# page-catalog 与 baseline 的 plugin/source 同步
cat = open(os.path.join(wt, 'packages/dsh-harness/tests/pages/page-catalog.mjs'), encoding='utf-8').read()
m = re.search(r"key: 'design-system'[\s\S]{0,400}?(?:source: '([^']+)')", cat)
if not m or m.group(1) != 'modules/shell/module.json:22':
    print('     page-catalog 的 design-system source 不是 modules/shell/module.json:22'); bad += 1
# 装配清单
sd = open(os.path.join(wt, 'packages/dsh-harness/tests/pages/start-dsh.mjs'), encoding='utf-8').read()
m = re.search(r'export const PACKAGES = \[(.*?)\]', sd, re.S)
pkgs = re.findall(r"'([^']+)'", m.group(1)) if m else []
print('     start-dsh PACKAGES =', pkgs)
if pkgs != ['dsh-harness', 'dsh-context-domains', 'dsh-horon', 'dsh-plugin-updater', 'dsh-credentials-vaultwarden', 'dsh-archify-projects']: bad += 1
if 'harness-memory' not in sd or 'disabled: true' not in sd:
    print('     start-dsh 没有关 harness-memory'); bad += 1
mem = json.load(open(os.path.join(wt, 'modules/memory/module.json')))
mp = [p for p in mem.get('pages', []) if p.get('key') == 'harness-memory']
print('     memory 页 =', [(p['key'], p['label'], p['order']) for p in mp])
if not mp: bad += 1
rows = re.findall(r'"rowId":"([^"]+)"', open(os.path.join(wt, 'packages/dsh-harness/src/generated/modules.ts'), encoding='utf-8').read())
print('     生成表 rowId =', rows, '（+ 根行 dsh-harness = 4 行）')
sys.exit(bad)
PY
then ok "K13 静态：10 页 key/顺序/标签/选择器/白名单与删包前一致（只改 design-system 的 plugin/source）；PACKAGES = harness + 五旧包；memory 页靠用户层补丁关掉"
else bad "K13 静态核对不通过（见上）"; fi

info "K13 反向：只把 baseline.json 里 design-system 的 selector 改坏（副本）"
python3 - "$REPO" <<'PY'
import json, sys, os
p = os.path.join(sys.argv[1], 'packages/dsh-harness/tests/pages/baseline.json')
d = json.load(open(p)); d['cockpit']['pages'][0]['selector'] = '.dsg-root[data-dsh-design-system-CHECK]'
json.dump(d, open(p, 'w'), ensure_ascii=False, indent=2)
PY
( cd "$REPO/packages/dsh-harness" && K13_ISO_ROOT="$ISO_ROOT" K13_PORT="$PORT" pnpm exec playwright test ) > "$TEMP_ROOT/k13-red.log" 2>&1; code=$?
if [ "$code" != 0 ] && grep -q '3 failed' "$TEMP_ROOT/k13-red.log" && grep -q '页面可打开：设计系统' "$TEMP_ROOT/k13-red.log"; then
  ok "K13 红：改坏 baseline selector → exit $code；3 failed（页面目录不一致 / 设计系统页超时 / 汇总缺页）"
  grep -a -E '✘|failed|passed' "$TEMP_ROOT/k13-red.log" | tail -6 | sed 's/^/     /'
else
  bad "K13 改坏 selector 没有按预期红（exit $code）"; tail -10 "$TEMP_ROOT/k13-red.log" | sed 's/^/     /'
fi
git -C "$REPO" checkout -- packages/dsh-harness/tests/pages/baseline.json

( cd "$REPO/packages/dsh-harness" && K13_ISO_ROOT="$ISO_ROOT" K13_PORT="$PORT" pnpm exec playwright test ) > "$TEMP_ROOT/k13-green.log" 2>&1; code=$?
if [ "$code" = 0 ] && grep -q '13 passed' "$TEMP_ROOT/k13-green.log"; then
  ok "K13 绿：还原后 13 passed，exit 0"
else
  bad "K13 绿跑失败（exit $code）"; tail -15 "$TEMP_ROOT/k13-green.log" | sed 's/^/     /'
fi
grep -a -q '已装现役装配：dsh-harness, dsh-context-domains, dsh-horon, @xirizhi/dsh-plugin-updater, @xirizhi/dsh-credentials-vaultwarden, dsh-archify-projects' "$TEMP_ROOT/k13-green.log" \
  && ok "K13 实际装的是 dsh-harness + 五个旧包（不含三个旧外壳包）" || bad "K13 装包清单与期望不符"
grep -a -q '白名单命中 4 条' "$TEMP_ROOT/k13-green.log" && ok "K13 白名单命中 4 条（2 页 × 失败响应 + 资源 console error；条目仍是原来的 2 条）" || bad "K13 白名单命中数不是 4"
if ss -ltnp 2>/dev/null | grep -q ":$PORT "; then bad "K13 结束端口 $PORT 仍被监听"; else ok "K13 结束端口 $PORT 空闲"; fi

echo
echo "== 7. 遗留项逐条复现（改坏都在副本里）"
git -C "$REPO" checkout -- pnpm-lock.yaml

# 7.1 root model:design 指向已删目录
( cd "$REPO" && node tools/design/cli.mjs model --out packages/dsh-design-system/design/model.json ) > "$TEMP_ROOT/model-design.log" 2>&1; code=$?
if [ "$code" = 0 ] && [ -f "$REPO/packages/dsh-design-system/design/model.json" ]; then
  note "root package.json 的 model:design（--out packages/dsh-design-system/design/model.json）：实跑 exit 0，并把已删目录 packages/dsh-design-system/design/model.json 重建出来（BLOCKED 写「会写进不存在的路径/报错」不准确）。必须现在修（主会话，改 --out libs/ui/design/model.json 或删掉 --out）"
else
  info "root model:design 本次 exit $code（未重建目录）；见 BLOCKED §1"
fi
rm -rf "$REPO/packages/dsh-design-system"
git -C "$REPO" checkout -- pnpm-lock.yaml

# 7.2 nx.json lint:design inputs 指旧包 → 改设计源后命中旧缓存
( cd "$REPO" && pnpm -s nx reset >/dev/null 2>&1; pnpm -s nx run-many -t lint:design --outputStyle=static ) > "$TEMP_ROOT/lint-cold.log" 2>&1; code1=$?
python3 - "$REPO" <<'PY'
import json, sys, os
p = os.path.join(sys.argv[1], 'libs/ui/design/designs/stone.json')
d = json.load(open(p)); d['palette']['light']['text'] = '#8a8a8a'
json.dump(d, open(p, 'w'), ensure_ascii=False, indent=2)
PY
( cd "$REPO" && pnpm -s nx run-many -t lint:design --outputStyle=static ) > "$TEMP_ROOT/lint-warm.log" 2>&1; code2=$?
grep -a -q 'existing outputs match the cache' "$TEMP_ROOT/lint-warm.log" && warm=1 || warm=0
git -C "$REPO" checkout -- libs/ui/design/designs/stone.json pnpm-lock.yaml
if [ "$code1" = 0 ] && [ "$code2" = 0 ] && [ "$warm" = 1 ]; then
  note "nx.json 的 lint:design inputs 仍指 packages/dsh-design-system → 改 libs/ui/design/designs/stone.json 后跑 nx run-many -t lint:design：8/8 命中旧缓存（$(grep -a -c 'existing outputs match the cache' "$TEMP_ROOT/lint-warm.log") 个任务），只改 design 源时 lint:design 不重算。必须现在修（主会话改两行 inputs）"
else
  info "lint:design 缓存复现结果不符合预期（code1=$code1 code2=$code2 warm=$warm）"
fi

# 7.3 plugin-updater 受管清单
if grep -q "dir: 'dsh-leftpanel'\|dir: 'dsh-cockpit'\|dir: 'dsh-design-system'" "$WORKTREE/packages/dsh-plugin-updater/lib/config.js"; then
  note "packages/dsh-plugin-updater/lib/config.js 的 DEFAULT_MANAGED 仍列 3 个已删包（BLOCKED 已列）→ 交给 DS1：新模块 modules/distribution 的受管清单只留本包；旧包那 3 条死项随旧包删除处理"
else
  info "plugin-updater 的 DEFAULT_MANAGED 已不含已删包"
fi

# 7.4 horon sync-design-system
( cd "$REPO" && node packages/dsh-horon/scripts/sync-design-system.mjs --check ) > "$TEMP_ROOT/horon-sync.log" 2>&1; code=$?
if [ "$code" = 0 ] && grep -q 'skipping sync check' "$TEMP_ROOT/horon-sync.log"; then
  note "packages/dsh-horon/scripts/sync-design-system.mjs 的 SOURCE 仍指已删 dsh-design-system；--check 因源不存在打印「skipping sync check」并 exit 0（dsh-horon:verify 仍过，但副本不会再随 libs/ui 的设计更新）。交给 horon 模块工作包"
else
  info "horon sync-design-system --check exit $code：$(tail -1 "$TEMP_ROOT/horon-sync.log")"
fi

# 7.5 tools/harness-manifest/check-isolated.mjs 已坏
if grep -q "packages', 'dsh-cockpit'" "$WORKTREE/tools/harness-manifest/check-isolated.mjs" && grep -q "dsh-harness/memory', 'dsh-harness/shell" "$WORKTREE/tools/harness-manifest/check-isolated.mjs"; then
  note "tools/harness-manifest/check-isolated.mjs 已过时：仍 plugin add packages/dsh-cockpit（已删），并预期 --dump-config 只有 3 行（现在是 4 行：root/shell/leftpanel/memory）。它被 tools/harness-manifest/README 与 packages/dsh-harness/README 当作隔离验证命令；SH5 没列进 BLOCKED。建议主会话删掉或改指 K13"
else
  info "check-isolated.mjs 的旧包/行数检查没命中预期文本（可能已更新）"
fi

# 7.6 其它小残留
if grep -q 'dsh-design-system' "$WORKTREE/.github/CODEOWNERS"; then note ".github/CODEOWNERS 仍有 /packages/dsh-design-system/design/（已删路径）"; fi
if grep -q 'dsh-cockpit\|dsh-leftpanel\|dsh-design-system' "$WORKTREE/docs/dsh-0.3-compat.md"; then note "docs/dsh-0.3-compat.md 仍把三个已删包列在兼容表里（SH5 文档对齐没覆盖到；主会话标注历史或删行）"; fi
if grep -q "dsh-cockpit\|dsh-leftpanel\|dsh-design-system" "$WORKTREE/tools/eslint.boundaries.config.mjs"; then info "tools/eslint.boundaries.config.mjs 的 OLD_PLUGIN_PACKAGES 仍含三个已删包（作为「禁止 import」的名单仍有效，无害；可顺手删）"; fi
if grep -q 'packages/dsh-design-system' "$WORKTREE/libs/ui/scripts/build.mjs" "$WORKTREE/libs/ui/scripts/cli.mjs" "$WORKTREE/libs/ui/design/ui-spec.json" 2>/dev/null; then info "libs/ui 里还有旧路径字样（build.mjs/cli.mjs 注释、ui-spec.json 的 ignore）；均非现役行为"; fi
if grep -q 'dsh-cockpit\|dsh-leftpanel\|dsh-design-system' "$WORKTREE/.github/workflows/release.yml"; then info ".github/workflows/release.yml 仍以旧包名举例（纯注释/示例文字）"; fi

echo
echo "== 8. 收尾：端口 / 进程 / 工作树 / 临时目录"
# 只杀本脚本在副本路径下起的 Nx daemon（按绝对路径精确匹配，不按模糊名字）
for pid in $(pgrep -f "$REPO/node_modules/nx/dist/src/daemon" 2>/dev/null || true); do kill "$pid" 2>/dev/null || true; done
sleep 1
if ss -ltnp 2>/dev/null | grep -E ':(13205|13201|13203|13187|13189)\b' >/dev/null; then
  bad "有端口仍被监听：$(ss -ltnp 2>/dev/null | grep -E ':(13205|13201|13203|13187|13189)\b' | tr '\n' ' ')"
else
  ok "端口 13205 / 13201 / 13203 / 13187 / 13189 均空闲"
fi
leftover_procs=$(pgrep -af 'iso-sh5|chk-sh5|mock-vaultwarden' 2>/dev/null | grep -v 'run-check.sh' | grep -v 'pgrep -af' || true)
if [ -z "$leftover_procs" ]; then ok "没有本次检查起的残留进程（pgrep -af 无 iso-sh5 / chk-sh5 / mock-vaultwarden）"; else bad "有残留进程：$leftover_procs"; fi
TMP_DIRTY=$(git -C "$WORKTREE" status --porcelain | grep -v 'docs/plan/checks/sh5/' | wc -l)
if [ "$TMP_DIRTY" = "0" ]; then ok "工作树除 docs/plan/checks/sh5/ 外干净"; else bad "工作树有其它改动（$TMP_DIRTY 行）"; git -C "$WORKTREE" status --porcelain | grep -v 'docs/plan/checks/sh5/' | sed 's/^/     /'; fi

rm -rf "$TEMP_ROOT"
if [ ! -e "$TEMP_ROOT" ]; then ok "临时目录 $TEMP_ROOT 已删除"; else bad "临时目录没删掉"; fi

echo
echo "SUMMARY: $pass PASS / $fail FAIL / $gap GAP"
echo "（FAIL = 开发/主会话结论被推翻；GAP = 限定条件或遗留项，需要主会话处理或交给别的包）"
[ "$fail" = "0" ]
