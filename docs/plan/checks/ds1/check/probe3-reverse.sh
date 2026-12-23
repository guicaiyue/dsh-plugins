#!/usr/bin/env bash
# DS1 检查 · 探测 3：测试真假与反向验证（我自己重做的 3 组，不复用开发的 A/B/C）
#   1. 在干净副本里跑模块 47 条 → 绿；
#   2. 改坏「草稿过滤」（releases.ts）→ 测试必须红；还原 → 绿；
#   3. 改坏「本地 link 安装不覆盖」（updater.ts）→ 必须红；还原 → 绿；
#   4. 改坏「旧 managed 非本包条目被忽略」（config.ts）→ 必须红；还原 → 绿。
# 只读被检查工作树（git archive 到临时目录改副本），不写开发文件。
set -uo pipefail
REPO=${DS1_REPO:-/home/xirizhi/work/worktrees/dsh-plugins/ds1}
TMP=${CHK_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-ds1}
COPY="$TMP/copy"
fail=0

echo "== 0. 干净副本（git archive HEAD）"
rm -rf "$COPY"
mkdir -p "$COPY"
git -C "$REPO" archive HEAD | tar -x -C "$COPY"
ln -s "$REPO/node_modules" "$COPY/node_modules"
node "$COPY/tools/harness-manifest/build.mjs" >/dev/null 2>&1 || { echo "构建失败"; exit 1; }

run_tests() {
  # 输出 tests/pass/fail 摘要 + 失败用例名
  ( cd "$COPY" && node --test modules/distribution/test 2>&1 ) > "$TMP/probe3-run.txt"
  local code=$?
  grep -E "^# (tests|pass|fail|skipped|todo)|^ℹ (tests|pass|fail|skipped|todo) " "$TMP/probe3-run.txt" | tr '\n' ' '
  echo "exit=$code"
  grep -E "^✖ " "$TMP/probe3-run.txt" | sed 's/^✖ /  红: /' | sort -u | head -12
  return $code
}

echo "-- 基线（未改）"
if ! run_tests; then echo "基线就红了"; exit 1; fi

mutate() {
  local file="$1" from="$2" to="$3" label="$4"
  python3 - "$COPY/$file" "$from" "$to" <<'PY'
import sys
path, old, new = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(path).read()
if old not in text:
    print("MUTATION-NOT-APPLIED"); sys.exit(3)
open(path, 'w').write(text.replace(old, new, 1))
PY
  local applied=$?
  if [ $applied -ne 0 ]; then echo "!! 变异没打上：$label"; fail=1; return; fi
  echo "-- 变异：$label"
  if run_tests; then
    echo "!! 改坏后测试仍然全绿（反向验证失败）"
    fail=1
  else
    echo "   红（预期）"
  fi
  # 还原
  git -C "$COPY" checkout -- "$file" 2>/dev/null || cp "$REPO/$file" "$COPY/$file"
  echo "-- 还原后"
  if run_tests; then :; else echo "!! 还原后没变绿"; fail=1; fi
}

mutate modules/distribution/src/shared/releases.ts \
  "  if (item.draft === true) return null
" "" \
  "删掉 latestFromRelease 的草稿过滤"

# 草稿过滤有两道（latestFromRelease + collectLatestReleases），单独删一道仍会被另一道拦住；
# 两道一起失效才算真改坏「跳过草稿」。
echo "-- 变异：两道草稿过滤一起失效（假 Release e2e 的「跳过草稿 0.3.0」）"
python3 - "$COPY/modules/distribution/src/shared/releases.ts" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
a = "  if (item.draft === true) return null\n"
b = "    if ((release as GitHubReleaseLike).draft === true) continue\n"
assert a in text and b in text, "mutation not applicable"
open(path, 'w').write(text.replace(a, "", 1).replace(b, "", 1))
PY
if run_tests; then echo "!! 两道草稿过滤都删了测试仍全绿"; fail=1; else echo "   红（预期）"; fi
git -C "$COPY" checkout -- modules/distribution/src/shared/releases.ts 2>/dev/null || cp "$REPO/modules/distribution/src/shared/releases.ts" "$COPY/modules/distribution/src/shared/releases.ts"
echo "-- 还原后"
if run_tests; then :; else echo "!! 还原后没变绿"; fail=1; fi

mutate modules/distribution/src/host/updater.ts \
  "    if (pkg.status === 'local') {
      throw new Error(\`\${entry.name} is installed from a local path; refusing to overwrite it\`)
    }
" "" \
  "删掉 updatePackage 的「本地 link 安装不覆盖」保护"

mutate modules/distribution/src/host/config.ts \
  "    if (!isSelfEntry(entry)) {
      // 迁移规则：旧 profile 里的兄弟插件条目一律忽略并 warn。
      warnings.push(\`managed entry \${name} ignored: distribution only updates \${SELF_ENTRY.name}\`)
      continue
    }
" "" \
  "删掉旧 managed 里非本包条目的忽略分支"

echo
echo "probe3: $([ $fail -eq 0 ] && echo 'ALL PASS' || echo 'FAILED')"
exit $fail
