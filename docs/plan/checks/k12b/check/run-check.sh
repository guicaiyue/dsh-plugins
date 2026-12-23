#!/usr/bin/env bash
# K12b 检查脚本：从零重跑对 wp/k12b（98396c2）的全部探测。
#
# 约束：
# - 只读工作树；不修改任何开发产物。反向验证在 $TMP 下的包副本里做。
# - 所有临时产物落在 $TMP（默认 /home/xirizhi/work/tmp/2026-12-23/chk-k12b），退出时清掉。
# - 不启动 DSH、不访问 127.0.0.1:13080 / :3080、不 push、不全局安装。
# - 本脚本自身不读写 ~/.dsh / ~/.horon 的内容；只做元数据快照 + strace 路径检查。
set -uo pipefail

WORKTREE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_COMMIT="98396c2"
TMP_ROOT="${CHK_TMP_ROOT:-/home/xirizhi/work/tmp/2026-12-23/chk-k12b}"
mkdir -p "$TMP_ROOT"
RUN="$(mktemp -d "$TMP_ROOT/run.XXXXXX")"
cleanup() { rm -rf "$RUN"; }
trap cleanup EXIT

CD="$WORKTREE/packages/dsh-context-domains"
PU="$WORKTREE/packages/dsh-plugin-updater"
NEW_CD=(test/_http-harness.js test/http-catalog.test.js test/http-endpoints.test.js test/http-skill-read.test.js test/plugin-match.test.js test/skill-group-toggle.test.js test/store-version.test.js)
NEW_CD_TESTS=(test/http-catalog.test.js test/http-endpoints.test.js test/http-skill-read.test.js test/plugin-match.test.js test/skill-group-toggle.test.js test/store-version.test.js)
OLD_CD_TESTS=(test/compaction.test.js test/http-auth.test.js test/plugins.test.js test/preset-hide.test.js test/skill-level.test.js test/skills.test.js test/store.test.js)
NEW_PU=(test/release-parse.test.mjs test/state-http.test.mjs test/update-actions.test.mjs)
OLD_PU_TESTS=(test/client-selfcheck.test.mjs test/pack.test.mjs test/updater.test.mjs)

section() { printf '\n===== %s =====\n' "$1"; }
strip_ansi() { sed -E 's/\x1B\[[0-9;]*[mK]//g'; }
counts() { strip_ansi | grep -aE '^ℹ (tests|pass|fail|skipped|todo) ' | tr '\n' ' '; echo; }

section "0. 工作树与提交"
cd "$WORKTREE"
echo "branch=$(git branch --show-current) HEAD=$(git rev-parse --short HEAD)"
echo "status_porcelain(全部)=$(git status --porcelain | wc -l) status_porcelain(排除我的 check/ 与 CHECK.md)=$(git status --porcelain -- ':!check' ':!CHECK.md' | wc -l)"
echo "target commit: $(git log -1 --format='%h %s' "$TARGET_COMMIT")"
echo "commit 新增/修改文件:"
git show --name-status --format='' "$TARGET_COMMIT"
BASE="$(git rev-parse "$TARGET_COMMIT^")"
echo "旧测试文件被修改/删除（应为空）:"
git diff --diff-filter=MD --name-only "$BASE" "$TARGET_COMMIT" -- packages/dsh-context-domains/test packages/dsh-plugin-updater/test
echo "package.json 改动（应为空）:"
git diff --name-only "$BASE" "$TARGET_COMMIT" -- packages/dsh-context-domains/package.json packages/dsh-plugin-updater/package.json

section "1. 基线（只跑开工时已有的旧测试文件）"
( cd "$CD" && node --test "${OLD_CD_TESTS[@]}" 2>&1 | counts | sed 's/^/context-domains old-only: /' )
( cd "$PU" && node --test "${OLD_PU_TESTS[@]}" 2>&1 | counts | sed 's/^/plugin-updater old-only: /' )

section "2. 新测试文件里的 top-level test 数（应 = 83-39 / 34-14）"
( cd "$CD" && grep -cE '^test\(' "${NEW_CD_TESTS[@]}" )
( cd "$PU" && grep -cE '^test\(' "${NEW_PU[@]}" )
sum_col() { awk '{s+=$1} END {print s+0}'; }
echo "新增合计: context-domains=$(cd "$CD" && grep -hcE '^test\(' "${NEW_CD_TESTS[@]}" | sum_col) plugin-updater=$(cd "$PU" && grep -hcE '^test\(' "${NEW_PU[@]}" | sum_col)"

section "3. skip/todo/only/宽松断言（新测试文件中应无命中）"
if grep -nE '\.skip|\.todo|\.only|assert\.ok\(' \
  "$CD"/test/{http-catalog,http-endpoints,http-skill-read,plugin-match,skill-group-toggle,store-version}.test.js \
  "$PU"/test/{release-parse,state-http,update-actions}.test.mjs; then
  echo "FOUND (需人工判断)"
else
  echo "none"
fi
echo "package scripts:"
node -e "for (const p of ['dsh-context-domains','dsh-plugin-updater']) { const c=require('$WORKTREE/packages/'+p+'/package.json'); console.log(p, JSON.stringify(c.scripts)) }"

section "4. /context-domains/api 12 条接口覆盖（新测试 URL 中出现的精确路由）"
node - "$CD" <<'NODE'
const fs = require('node:fs')
const path = require('node:path')
const cd = process.argv[2]
const http = fs.readFileSync(path.join(cd, 'lib/http.js'), 'utf8')
const handlers = [...http.matchAll(/'(GET|POST) (\/[^']*)'/g)].map((m) => `${m[1]} ${m[2]}`)
const tests = [
  'http-catalog.test.js', 'http-endpoints.test.js', 'http-skill-read.test.js',
  'plugin-match.test.js', 'skill-group-toggle.test.js', 'store-version.test.js',
].map((f) => fs.readFileSync(path.join(cd, 'test', f), 'utf8')).join('\n')
const used = new Set([...tests.matchAll(/\/context-domains\/api(\/[A-Za-z0-9/_-]*)/g)].map((m) => m[1]))
let missing = 0
for (const key of handlers) {
  const route = key.split(' ')[1]
  const ok = used.has(route)
  if (!ok) missing += 1
  console.log(`${ok ? 'OK  ' : 'MISS'} ${key}`)
}
console.log(`handlers=${handlers.length} covered=${handlers.length - missing} missing=${missing}`)
NODE

section "5. 验收 1：两个包 verify（--skip-nx-cache，0 失败 0 跳过）"
( cd "$WORKTREE" && pnpm -s nx run dsh-context-domains:verify --skip-nx-cache > "$RUN/verify-cd.log" 2>&1 ); rc_cd=$?
echo "context-domains verify exit=$rc_cd"
strip_ansi < "$RUN/verify-cd.log" | grep -aE '语法检查通过|^ℹ (tests|pass|fail|skipped|todo) ' | tr '\n' ' '; echo
( cd "$WORKTREE" && pnpm -s nx run dsh-plugin-updater:verify --skip-nx-cache > "$RUN/verify-pu.log" 2>&1 ); rc_pu=$?
echo "plugin-updater verify exit=$rc_pu"
strip_ansi < "$RUN/verify-pu.log" | grep -aE '语法检查通过|^ℹ (tests|pass|fail|skipped|todo) ' | tr '\n' ' '; echo

section "6. 验收 3：run-many verify"
( cd "$WORKTREE" && pnpm -s nx run-many -t verify -p dsh-context-domains,dsh-plugin-updater --outputStyle=static --skip-nx-cache > "$RUN/run-many.log" 2>&1 ); rc_many=$?
echo "run-many exit=$rc_many"
tail -5 "$RUN/run-many.log"

section "7. 反向验证（在副本里改坏被测逻辑；红 → 还原绿）"
mkdir -p "$RUN/copy"
cp -a "$CD" "$RUN/copy/cd-base"
cp -a "$PU" "$RUN/copy/pu-base"

break_and_test() { # name, base, patch-node-script, test-glob, expected-fail-min
  local name="$1" base="$2" patch="$3" glob="$4" expect="$5"
  local dir="$RUN/copy/${name}-run"
  rm -rf "$dir"; cp -a "$RUN/copy/$base" "$dir"
  ( cd "$dir" && node -e "$patch" ) || { echo "$name: PATCH FAILED"; return 1; }
  ( cd "$dir" && node --test "$glob" > "$RUN/$name.log" 2>&1 ); local rc=$?
  local summary; summary="$(grep -aE '^ℹ (tests|pass|fail|skipped|todo) ' "$RUN/$name.log" | tr '\n' ' ')"
  local failed; failed="$(grep -ac '^✖' "$RUN/$name.log" || true)"
  echo "$name: exit=$rc $summary"
  grep -a '^✖' "$RUN/$name.log" | sort -u | head -6 | sed 's/^/    /'
  if [ "$rc" -eq 0 ]; then echo "    !! 改坏后测试仍然全绿（假检查）"; return 1; fi
  if [ "$failed" -lt "$expect" ]; then echo "    !! 失败条数少于预期"; return 1; fi
  rm -rf "$dir"
}

# 7a context-domains：GET /catalog 的「待重启」判定（http.js）
break_and_test cd-break1 cd-base '
const fs=require("fs"); const f="lib/http.js"; let s=fs.readFileSync(f,"utf8");
const before="if (info?.enabled === true) return { ...row, pending: true }";
if(!s.includes(before)) throw new Error("pattern not found");
fs.writeFileSync(f, s.replace(before, "if (info?.enabled === true) return { ...row, pending: false }"));
console.log("patched: catalog pending true -> false");
' "test/**/*.test.*" 1

# 7b context-domains：技能预设保留名单判定（preset-hide.js planPresetTargets）
break_and_test cd-break2 cd-base '
const fs=require("fs"); const f="lib/preset-hide.js"; let s=fs.readFileSync(f,"utf8");
const before="    if (keep.has(name)) continue\n";
if(!s.includes(before)) throw new Error("pattern not found");
fs.writeFileSync(f, s.replace(before, ""));
console.log("patched: removed keep guard in planPresetTargets");
' "test/**/*.test.*" 1

# 7c plugin-updater：「不更新自己」规则（config.js DEFAULT_MANAGED 塞入本插件）
break_and_test pu-break3 pu-base '
const fs=require("fs"); const f="lib/config.js"; let s=fs.readFileSync(f,"utf8");
const before="export const DEFAULT_MANAGED = Object.freeze([\n";
if(!s.includes(before)) throw new Error("pattern not found");
fs.writeFileSync(f, s.replace(before, before+"  Object.freeze({ dir: \x27dsh-plugin-updater\x27, name: \x27@xirizhi/dsh-plugin-updater\x27, pack: \x27dsh-plugin-updater\x27 }),\n"));
console.log("patched: added self entry to DEFAULT_MANAGED");
' "test/*.mjs" 1

# 7d plugin-updater：同版本平局优先版本化 tag（releases.js betterCandidate）
break_and_test pu-break4 pu-base '
const fs=require("fs"); const f="lib/releases.js"; let s=fs.readFileSync(f,"utf8");
const before="  if (next.versionedTag && !current.versionedTag) return next\n";
if(!s.includes(before)) throw new Error("pattern not found");
fs.writeFileSync(f, s.replace(before, "  if (false) return next\n"));
console.log("patched: removed versioned-tag tie-break");
' "test/*.mjs" 1

echo "--- 还原（副本原始状态）应全绿 ---"
( cd "$RUN/copy/cd-base" && node --test "test/**/*.test.*" 2>&1 | counts | sed 's/^/context-domains pristine: /' )
( cd "$RUN/copy/pu-base" && node --test "test/*.mjs" 2>&1 | counts | sed 's/^/plugin-updater pristine: /' )

section "8. 用户目录隔离（strace 文件系统调用 + 元数据；不读内容）"
home_meta() {
  for p in "$HOME/.dsh/context-domains" "$HOME/.dsh/skills" "$HOME/.agents" "$HOME/.horon"; do
    if [ -e "$p" ]; then
      echo "$p files=$(find "$p" -type f 2>/dev/null | wc -l) newest=$(find "$p" -type f -printf '%T@\n' 2>/dev/null | sort -n | tail -1)"
    else echo "$p absent"; fi
  done
  stat -c 'state.json mtime=%Y size=%s' "$HOME/.dsh/context-domains/state.json" 2>/dev/null || echo "state.json absent"
}
echo "DSH_HOME=${DSH_HOME:-<unset>} HOME=$HOME"
home_meta > "$RUN/home-before.txt"
if command -v strace >/dev/null 2>&1; then
  ( cd "$CD" && strace -f -e trace=%file -o "$RUN/trace-cd.log" node --test "test/**/*.test.*" >/dev/null 2>&1 ); echo "traced context-domains exit=$?"
  ( cd "$PU" && strace -f -e trace=%file -o "$RUN/trace-pu.log" node --test "test/*.mjs" >/dev/null 2>&1 ); echo "traced plugin-updater exit=$?"
  hits="$(grep -hE "$(printf '%s' "$HOME" | sed 's/[.[\*^$()+?{|]/\\&/g')/\.(dsh|horon|agents)" "$RUN/trace-cd.log" "$RUN/trace-pu.log" | wc -l)"
  echo "strace 中指向 \$HOME/.dsh|.horon|.agents 的调用数: ${hits:-0}"
  if [ "${hits:-0}" != "0" ]; then grep -nE "$HOME/\.(dsh|horon|agents)" "$RUN/trace-cd.log" "$RUN/trace-pu.log" | head -10; fi
else
  echo "strace 不可用：跳过 syscall 检查"
fi
home_meta > "$RUN/home-after.txt"
echo "--- 元数据 before/after diff（~/.horon 的 horon.db 由 Horon 服务写入；~/.dsh 会话日志由宿主 harness 写入）---"
diff "$RUN/home-before.txt" "$RUN/home-after.txt" || true

section "9. 残留进程与工作树状态"
echo "node --test 进程: $(pgrep -af '[n]ode --test' || echo none)"
echo "本脚本起的临时目录: $RUN（trap 退出时删除）"
cd "$WORKTREE"
echo "git status --porcelain(排除我的 check/ 与 CHECK.md): $(git status --porcelain -- ':!check' ':!CHECK.md' | wc -l) 行"

section "10. 结论汇总"
echo "verify: context-domains exit=$rc_cd, plugin-updater exit=$rc_pu, run-many exit=$rc_many"
echo "旧测试基线: context-domains 39 / plugin-updater 14（见第 1 节）"
echo "新增测试: context-domains 44 / plugin-updater 20（见第 2 节）"
