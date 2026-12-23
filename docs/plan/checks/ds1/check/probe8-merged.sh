#!/usr/bin/env bash
# DS1 检查 · 探测 8：合入后的 refactor/harness（00fc823）能不能跑绿
# 主会话说合入时 entry.test.mjs 取 CT1 版并手工合入 DS1 的两处改动；在干净副本里重跑相关测试。
set -uo pipefail
REPO=${DS1_REPO:-/home/xirizhi/work/worktrees/dsh-plugins/ds1}
TMP=${CHK_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-ds1}
COPY="$TMP/copy-merged"
MERGED=${DS1_MERGED:-00fc823}
fail=0

rm -rf "$COPY"; mkdir -p "$COPY"
git -C "$REPO" archive "$MERGED" | tar -x -C "$COPY"
ln -s "$REPO/node_modules" "$COPY/node_modules"
cd "$COPY"
node tools/harness-manifest/build.mjs >/dev/null 2>&1 || { echo "FAIL 合并态构建失败"; exit 1; }
echo "PASS 合并态构建（$MERGED）"

run_suite() {
  local label="$1"; shift
  ( cd "$COPY" && node --test "$@" 2>&1 ) > "$TMP/probe8-run.txt"
  local code=$?
  local sum
  sum=$(grep -E '^ℹ (tests|pass|fail|skipped|todo) ' "$TMP/probe8-run.txt" | tr '\n' ' ')
  if [ $code -eq 0 ]; then echo "PASS $label：$sum"; else echo "FAIL $label：exit=$code $sum"; grep -E '^✖ ' "$TMP/probe8-run.txt" | sort -u | head -10; fail=1; fi
}
run_suite "dsh-harness:test（tools/harness-manifest/test + packages/dsh-harness/test）" tools/harness-manifest/test packages/dsh-harness/test
run_suite "mod-distribution:test" modules/distribution/test
run_suite "dsh-plugin-updater:test" packages/dsh-plugin-updater/test

echo "== 合并态 entry.test.mjs 是否同时带 CT1 与 DS1 的改动"
if grep -q "ALL_PAGES.filter((page) => page.moduleId !== 'shell')" packages/dsh-harness/test/entry.test.mjs \
   && grep -q "a.order - b.order || a.label.localeCompare(b.label) || a.key.localeCompare(b.key)" packages/dsh-harness/test/entry.test.mjs \
   && grep -q "const withPages = ALL_MODULES.filter" packages/dsh-harness/test/entry.test.mjs; then
  echo "PASS 三处都在（DS1 的 ALL_PAGES.filter、order→label→key 排序；CT1 的 withPages）"
else
  echo "FAIL 合并态 entry.test.mjs 少了某处改动"; fail=1
fi

echo "== 合并态基线里 mod-distribution"
node -e '
const fs=require("fs");
const j=JSON.parse(fs.readFileSync("tools/baseline/verify-baseline.json","utf8"));
const arr=j.packages??j;
const row=arr.find(p=>p.name==="mod-distribution");
console.log(`   mod-distribution=${row?.tests} 包数=${arr.length} 总数=${arr.reduce((a,p)=>a+p.tests,0)}`);
if(row?.tests!==47||arr.length!==12||arr.reduce((a,p)=>a+p.tests,0)!==1409) process.exit(1);
' || fail=1

echo
echo "probe8: $([ $fail -eq 0 ] && echo 'ALL PASS' || echo 'FAILED')"
exit $fail
