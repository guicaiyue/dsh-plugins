#!/usr/bin/env bash
# K2 检查复现脚本（从零可重跑）
#
# 作用：重跑 K2 检查里的全部探测，输出可直接与 docs/plan/checks/k2/CHECK.md 对照。
#
# 用法：bash docs/plan/checks/k2/check/run-check.sh
#
# 边界：
#   - 不修改被检查工作树里的任何受版本控制的文件（只读）。
#   - 所有写操作落在 $TMP（默认 /home/xirizhi/work/tmp/2026-12-23/chk-k2），
#     以及反向验证需要在 node_modules 里临时建的工作区软链（脚本结束会删）。
#   - 不启动 DSH、不占端口、不碰 ~/.dsh、不 push。
set -u

WT="${K2_WORKTREE:-/home/xirizhi/work/worktrees/dsh-plugins/k2}"
TMP="${K2_CHECK_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-k2}"
CACHE="$TMP/nxcache"
PROBE="$TMP/probe"
BASE="$TMP/base"

export NX_DAEMON=false
export NX_CACHE_DIRECTORY="$CACHE"
export DSH_HOME="$TMP/dsh-home-unused"   # 本检查不启动 DSH；显式隔离，防止误用 ~/.dsh

say() { printf '\n=== %s ===\n' "$*"; }
strip_ansi() { sed 's/\x1b\[[0-9;]*m//g'; }

# --- 清理钩子：反向验证会在 node_modules 里建软链，必须删干净 -------------------
# 只删脚本自己建的链接，别动别人留下的东西。
cleanup_links() {
  rm -f "$WT/node_modules/@dsh-harness/lib-b" \
        "$WT/node_modules/@dsh-harness/lib-a" \
        "$WT/node_modules/@dsh-harness/mod-control" \
        "$WT/node_modules/@dsh-harness/mod-memory" 2>/dev/null
  rmdir "$WT/node_modules/@dsh-harness" 2>/dev/null
}
trap cleanup_links EXIT

# --- 0. 临时目录重建（"先删掉自己的临时目录也能跑"） ---------------------------
rm -rf "$TMP"
mkdir -p "$TMP"
cd "$WT" || exit 1

say "0. 环境"
echo "worktree=$WT branch=$(git rev-parse --abbrev-ref HEAD) head=$(git rev-parse --short HEAD)"
echo "node=$(node -v) pnpm=$(pnpm -v)"
echo "git status --porcelain 行数: $(git status --porcelain | wc -l)"

# --- 1. 提交范围 ---------------------------------------------------------------
say "1. K2 提交改了什么"
git show --stat --oneline b97dfd6 | sed -n '1,3p;/files changed/p'
git diff --stat 3803a3f b97dfd6 -- pnpm-lock.yaml nx.json package.json tsconfig.base.json eslint.config.mjs
echo "（上面为空 = 根配置与锁文件未动）"

# --- 2. 删干净没有：plugins.json / ProfileBootstrap / runPluginBootstrap / --plugins
say "2. 删干净没有（grep 全仓，排除 node_modules/.nx/.git/docs）"
echo "--- 2.1 apps/mobile/runtime/plugins.json 是否存在 ---"
test -e apps/mobile/runtime/plugins.json && echo "PRESENT（不合格）" || echo "ABSENT（合格）"

echo "--- 2.2 plugins.json 在代码/配置里的命中 ---"
grep -rn --include=*.js --include=*.mjs --include=*.cjs --include=*.jsx --include=*.ts --include=*.tsx \
     --include=*.kt --include=*.gradle --include=*.kts --include=*.json --include=*.yml --include=*.yaml \
     --include=*.sh -e "plugins\.json" . \
     --exclude-dir=node_modules --exclude-dir=.nx --exclude-dir=.git --exclude-dir=docs || echo "(无命中)"

echo "--- 2.3 已删符号（应为空） ---"
for pat in ProfileBootstrap runPluginBootstrap bootstrapLog checkPluginsManifest validatePlugins \
           DEFAULT_PLUGINS_PATH REPO_SLUG_RE stageRuntimePluginsAsset generatedRuntimeAssetsDir \
           plugins-bootstrap; do
  out=$(grep -rn -e "$pat" . --exclude-dir=node_modules --exclude-dir=.nx --exclude-dir=.git --exclude-dir=docs 2>/dev/null)
  printf '%-26s %s\n' "$pat" "$([ -z "$out" ] && echo "(无命中)" || echo "$out" | head -3)"
done

echo "--- 2.4 --plugins 参数在代码里的命中（应为空） ---"
grep -rn --include=*.mjs --include=*.js --include=*.cjs --include=*.ts --include=*.kt --include=*.gradle \
     -e "--plugins" . --exclude-dir=node_modules --exclude-dir=.nx --exclude-dir=.git --exclude-dir=docs || echo "(无命中)"

echo "--- 2.5 runtime/plugins.json 路径（含 docs，预期只剩文档） ---"
grep -rn -e "runtime/plugins\.json" . --exclude-dir=node_modules --exclude-dir=.nx --exclude-dir=.git | head -10

echo "--- 2.6 DshRuntimeManager 仍被谁引用（应只剩正常调用点） ---"
grep -rn -e "DshRuntimeManager" apps/mobile/android --include=*.kt | wc -l

echo "--- 2.7 DshRuntimeManager.kt 未用导入（预存，非 K2 引入） ---"
grep -n "InputStreamReader" apps/mobile/android/app/src/main/java/com/dsh/mobile/runtime/DshRuntimeManager.kt
echo "  3803a3f 版本:"; git show 3803a3f:apps/mobile/android/app/src/main/java/com/dsh/mobile/runtime/DshRuntimeManager.kt | grep -n "InputStreamReader"

# --- 3. boundaries 现状与 warning ---------------------------------------------
say "3. workspace-tools:boundaries（工作树）"
pnpm -s nx run workspace-tools:boundaries --skip-nx-cache > "$TMP/boundaries-now.log" 2>&1
echo "EXIT=$?"
strip_ansi < "$TMP/boundaries-now.log" | grep -E "problems|protocol check" 
echo "--- warning 明细（文件:行） ---"
strip_ansi < "$TMP/boundaries-now.log" | grep -B1 "warning" | grep -E "^/|warning" | sed "s#$WT/##" | head -30

# --- 4. 基线对比（改动前的 boundaries 配置 → 10 warning） ----------------------
say "4. 基线对比（副本里换回 3803a3f 的 boundaries/types/project.json）"
rm -rf "$BASE"; mkdir -p "$BASE"
(cd "$WT" && tar -cf - --exclude=node_modules --exclude=.nx --exclude=.git --exclude=docs .) | (cd "$BASE" && tar -xf -)
ln -s "$WT/node_modules" "$BASE/node_modules"
for f in tools/eslint.boundaries.config.mjs tools/eslint.types.config.mjs tools/project.json; do
  git show "3803a3f:$f" > "$BASE/$f"
done
(cd "$BASE" && NX_CACHE_DIRECTORY="$TMP/nxcache-base" pnpm -s nx run workspace-tools:boundaries --skip-nx-cache) \
  > "$TMP/boundaries-base.log" 2>&1
echo "EXIT=$?"
strip_ansi < "$TMP/boundaries-base.log" | grep -E "problems"
echo "（基线 10 warnings / 现在 11 warnings → 新增 1 条，来源见第 3 节 warning 明细里的 lib/mobile/git.js）"

# --- 5. 副本准备（后续违例探测都在副本里做） ----------------------------------
say "5. 探测副本"
rm -rf "$PROBE"; mkdir -p "$PROBE"
(cd "$WT" && tar -cf - --exclude=node_modules --exclude=.nx --exclude=.git --exclude=docs .) | (cd "$PROBE" && tar -xf -)
ln -s "$WT/node_modules" "$PROBE/node_modules"

probe_run() {
  local log="$TMP/probe-run.log"
  (cd "$PROBE" && NX_CACHE_DIRECTORY="$TMP/nxcache-probe" \
     pnpm -s nx run workspace-tools:boundaries --skip-nx-cache > "$log" 2>&1)
  local rc=$?
  strip_ansi < "$log" | grep -E "  error " | head -5
  strip_ansi < "$log" | grep -E "problems" | tail -1
  strip_ansi < "$log" | grep -E "Successfully ran target boundaries|Failed tasks" | head -1
  echo "EXIT=$rc"
}
mkproj() { # $1=相对目录 $2=项目名 $3=tag
  mkdir -p "$PROBE/$1"
  printf '{ "name": "%s", "sourceRoot": "%s", "projectType": "library", "tags": ["%s"] }\n' "$2" "$1" "$3" > "$PROBE/$1/project.json"
  printf '{ "name": "%s", "version": "0.0.0", "type": "module", "main": "index.js" }\n' "$2" > "$PROBE/$1/package.json"
}

say "6. 违例矩阵（副本；每条造一个违例 → 跑 boundaries → 删）"

echo "### 6.1 type:module --相对路径--> type:module（K2 验收 2 的形态，应红）"
mkproj modules/control mod-control type:module
mkproj modules/memory mod-memory type:module
echo "import '../memory/index.js'" > "$PROBE/modules/control/index.js"
echo "export const x = 1" > "$PROBE/modules/memory/index.js"
probe_run
rm -rf "$PROBE/modules/control" "$PROBE/modules/memory"

echo "### 6.2 type:module --包名--> type:module（可解析，应红）"
mkproj modules/control @dsh-harness/mod-control type:module
mkproj modules/memory @dsh-harness/mod-memory type:module
mkdir -p "$WT/node_modules/@dsh-harness"
ln -sfn ../../modules/memory "$WT/node_modules/@dsh-harness/mod-memory"
echo "import '@dsh-harness/mod-memory'" > "$PROBE/modules/control/index.js"
echo "export const x = 1" > "$PROBE/modules/memory/index.js"
probe_run
rm -rf "$PROBE/modules/control" "$PROBE/modules/memory" "$WT/node_modules/@dsh-harness/mod-memory"

echo "### 6.3 type:shared --包名--> type:module（应红）"
mkproj modules/memory @dsh-harness/mod-memory type:module
mkproj libs/shared-x @dsh-harness/lib-shared-x type:shared
ln -sfn ../../modules/memory "$WT/node_modules/@dsh-harness/mod-memory"
echo "export const x = 1" > "$PROBE/modules/memory/index.js"
echo "import '@dsh-harness/mod-memory'" > "$PROBE/libs/shared-x/index.js"
probe_run
rm -rf "$PROBE/modules/memory" "$PROBE/libs/shared-x" "$WT/node_modules/@dsh-harness/mod-memory"

echo "### 6.4 type:app --包名--> type:module（应红）"
mkproj modules/memory @dsh-harness/mod-memory type:module
mkproj packages/dsh-harness dsh-harness type:app
ln -sfn ../../modules/memory "$WT/node_modules/@dsh-harness/mod-memory"
echo "export const x = 1" > "$PROBE/modules/memory/index.js"
echo "import '@dsh-harness/mod-memory'" > "$PROBE/packages/dsh-harness/index.js"
probe_run
rm -rf "$PROBE/modules/memory" "$PROBE/packages/dsh-harness" "$WT/node_modules/@dsh-harness/mod-memory"
# Nx 会为它发现的工作区项目在 node_modules 里建链接；夹具删掉后这条链接就是悬空的，
# 顺手清掉（只清悬空的，别动真链接）。
if [ -L "$WT/node_modules/dsh-harness" ] && [ ! -e "$WT/node_modules/dsh-harness" ]; then
  rm -f "$WT/node_modules/dsh-harness"
  echo "（清掉 Nx 为临时夹具建的悬空软链 node_modules/dsh-harness）"
fi

echo "### 6.5 type:module --包名--> type:shared（应绿）"
mkproj modules/control @dsh-harness/mod-control type:module
echo "import '@dsh-mobile/devtools'" > "$PROBE/modules/control/index.js"
probe_run
rm -rf "$PROBE/modules/control"

echo "### 6.6 type:module --包名--> 旧插件包 dsh-cockpit（不报错：见 CHECK 限定条件 2）"
mkproj modules/control @dsh-harness/mod-control type:module
echo "import 'dsh-cockpit'" > "$PROBE/modules/control/index.js"
probe_run
rm -rf "$PROBE/modules/control"

echo "### 6.7 type:module --相对路径--> 旧插件包（应红）"
mkproj modules/control @dsh-harness/mod-control type:module
echo "import '../../packages/dsh-cockpit/index.js'" > "$PROBE/modules/control/index.js"
probe_run
rm -rf "$PROBE/modules/control"

echo "### 6.8 旧宿主代码 lib/ 进检查（K2 验收 3：packages/dsh-leftpanel/lib/ 相对路径跨包 import 应红）"
mkdir -p "$PROBE/packages/dsh-leftpanel/lib"
echo "import '../../dsh-cockpit/index.js'" > "$PROBE/packages/dsh-leftpanel/lib/bad-cross.js"
echo "（注意：必须用相对路径。写 import 'dsh-cockpit' 包名不报错——见 6.6 与 CHECK 限定条件 2）"
probe_run
rm -rf "$PROBE/packages/dsh-leftpanel/lib"

echo "### 6.9 干净副本（应绿）"
probe_run

# --- 7. allow 是否精确/必要 ---------------------------------------------------
say "7. allow 两条放行是否必要且精确（副本）"
cp "$PROBE/tools/eslint.boundaries.config.mjs" "$TMP/boundaries-config.orig.mjs"
python3 - "$PROBE/tools/eslint.boundaries.config.mjs" <<'PY'
import re, sys
p = sys.argv[1]
s = open(p).read()
s2 = re.sub(r"allow: \[[^\]]*\]", "allow: []", s, count=1, flags=re.S)
assert s2 != s, "allow block not replaced"
open(p, 'w').write(s2)
PY
echo "--- allow 清空后（预期恰好 2 个 error，指向 scripts/lib 两个兼容入口） ---"
probe_run
cp "$TMP/boundaries-config.orig.mjs" "$PROBE/tools/eslint.boundaries.config.mjs"

echo "--- allow 是按 import 串放行的（新文件写同一串也被放行） ---"
echo "export { } from '../../../devtools/src/repo-root.mjs'" > "$PROBE/packages/dsh-mobile-plugin/scripts/lib/extra.mjs"
probe_run
rm -f "$PROBE/packages/dsh-mobile-plugin/scripts/lib/extra.mjs"
echo "--- 新文件写另一个 devtools 文件（应红） ---"
echo "export { } from '../../../devtools/src/other-thing.mjs'" > "$PROBE/packages/dsh-mobile-plugin/scripts/lib/extra.mjs"
probe_run
rm -f "$PROBE/packages/dsh-mobile-plugin/scripts/lib/extra.mjs"

# --- 8. 缓存失效：只改 project.json 的 tag ------------------------------------
say "8. nx 缓存：只改 libs/*/project.json 的 tag 会不会让 boundaries 失效"
CACHE8="$TMP/nxcache-cachetest"; rm -rf "$CACHE8"
mkproj libs/a @dsh-harness/lib-a type:shared
mkproj libs/b @dsh-harness/lib-b type:shared
echo "export const y = 2" > "$PROBE/libs/b/index.js"
echo "import '@dsh-harness/lib-b'" > "$PROBE/libs/a/index.js"
ln -sfn ../../libs/b "$WT/node_modules/@dsh-harness/lib-b"
cache_run() {
  (cd "$PROBE" && NX_CACHE_DIRECTORY="$CACHE8" pnpm -s nx run workspace-tools:boundaries $1 2>&1) \
    | strip_ansi | grep -E "  error |problems|Successfully ran|read the output from the cache|Failed tasks"
}
echo "--- 8.1 shared->shared（应绿，写入缓存） ---"; cache_run --skip-nx-cache
echo "--- 8.2 再跑一次（应命中缓存） ---";              cache_run ""
echo "--- 8.3 只把 libs/b 的 tag 改成 type:plugin（应红，但看是否命中旧缓存） ---"
printf '{ "name": "@dsh-harness/lib-b", "sourceRoot": "libs/b", "projectType": "library", "tags": ["type:plugin"] }\n' > "$PROBE/libs/b/project.json"
cache_run ""
echo "--- 8.4 同一棵树 --skip-nx-cache（真实结果） ---"; cache_run --skip-nx-cache
rm -rf "$PROBE/libs/a" "$PROBE/libs/b" "$WT/node_modules/@dsh-harness/lib-b"

# --- 9. 手机 runtime 相关 -----------------------------------------------------
say "9. mobile 测试 / mobile-runtime / verify-runtime --help"
echo "--- 9.1 测试数：3803a3f vs 现在 ---"
echo -n "test() 个数 3803a3f="; git show 3803a3f:tools/mobile/test/check-mobile-runtime.test.mjs | grep -c "^test("
echo -n "test() 个数 现在   ="; grep -c "^test(" tools/mobile/test/check-mobile-runtime.test.mjs
echo "--- 9.2 删掉的两条用例 ---"
git diff 3803a3f b97dfd6 -- tools/mobile/test/check-mobile-runtime.test.mjs | grep -E "^-test\("
echo "--- 9.3 实跑 ---"
node tools/mobile/test/check-mobile-runtime.test.mjs 2>&1 | grep -E "^ℹ (tests|pass|fail|skipped)"
echo "--- 9.4 mobile-runtime ---"
pnpm -s nx run workspace-tools:mobile-runtime --skip-nx-cache 2>&1 | grep -E "mobile-runtime ok" 
echo "--- 9.5 verify-runtime --help（不应出现 --plugins） ---"
node apps/mobile/runtime/verify-runtime.mjs --help 2>&1 | grep -c -- "--plugins"
node apps/mobile/runtime/verify-runtime.mjs --help 2>&1 | head -3

# --- 10. 八包 verify ----------------------------------------------------------
say "10. 八包 verify（902/0/0 基线复核）"
pnpm -s nx run-many -t verify \
  -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects \
  --outputStyle=static > "$TMP/verify-all.log" 2>&1
echo "EXIT=$?"
tr -d '\000' < "$TMP/verify-all.log" | strip_ansi \
  | grep -aE "Tests |ℹ tests|behaviour tests ok|Successfully ran target verify" | tail -15

# --- 11. 工作区与锁文件 -------------------------------------------------------
say "11. pnpm-workspace / 锁文件稳定性"
grep -A5 "^packages:" pnpm-workspace.yaml
echo "--- 锁文件是否被 K2 改过 ---"
git diff --stat 3803a3f b97dfd6 -- pnpm-lock.yaml; echo "（空 = 未改）"
echo "--- 锁文件里有没有 modules/libs 的 importer ---"
grep -nE "^  (modules|libs)/" pnpm-lock.yaml | head; echo "（空 = 没有）"
echo "--- pnpm install --frozen-lockfile --offline ---"
B=$(sha256sum pnpm-lock.yaml | cut -d' ' -f1)
pnpm install --frozen-lockfile --offline --ignore-scripts 2>&1 | grep -E "Scope|Lockfile|Done in|ERR" | head -5
A=$(sha256sum pnpm-lock.yaml | cut -d' ' -f1)
[ "$B" = "$A" ] && echo "LOCKFILE UNCHANGED" || echo "LOCKFILE CHANGED（不合格）"
echo "git status --porcelain 行数: $(git status --porcelain | wc -l)"

# --- 12. 收尾 -----------------------------------------------------------------
say "12. 残留检查"
cleanup_links
echo "node_modules 里 K2 反向验证可能留下的悬空软链（gitignored，不在提交里）:"
left=0
for p in node_modules/dsh-harness node_modules/@dsh-harness/mod-memory; do
  if [ -L "$p" ]; then left=1; test -e "$p" && echo "  $p -> OK" || echo "  $p -> DANGLING"; fi
done
[ "$left" = 0 ] && echo "  （无残留）"
echo "本次检查起的进程: 无（全部是前台同步命令，未启动常驻进程）"
echo "临时目录: $TMP（可整体删除）"
echo "DONE"
