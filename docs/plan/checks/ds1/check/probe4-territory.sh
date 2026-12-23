#!/usr/bin/env bash
# DS1 检查 · 探测 4：地界、旧包未动、契约守卫与冻结面
set -uo pipefail
REPO=${DS1_REPO:-/home/xirizhi/work/worktrees/dsh-plugins/ds1}
BASE=${DS1_BASE:-858f5a2}
fail=0
ok() { echo "PASS  $*"; }
bad() { echo "FAIL  $*"; fail=1; }

echo "== 1. 旧包 packages/dsh-plugin-updater 一行未改"
if [ -z "$(git -C "$REPO" diff "$BASE"..HEAD -- packages/dsh-plugin-updater)" ]; then
  ok "git diff $BASE..HEAD -- packages/dsh-plugin-updater 为空；树对象 $(git -C "$REPO" rev-parse HEAD:packages/dsh-plugin-updater)"
else
  bad "旧包被改了"
  git -C "$REPO" diff --stat "$BASE"..HEAD -- packages/dsh-plugin-updater
fi

echo "== 2. 改动路径是否都在 DS1 地界内"
CHANGED=$(git -C "$REPO" diff --name-only "$BASE"..HEAD)
OUTSIDE=$(printf '%s\n' "$CHANGED" | grep -vE '^(modules/distribution/|packages/dsh-harness/(cordis\.patch\.yml|package\.json|src/generated/modules\.ts|test/entry\.test\.mjs)|libs/dsh-api/(api-inventory\.json|dsh-api\.md)|docs/plan/worklog/ds1/|pnpm-lock\.yaml$)' || true)
echo "   改动文件数：$(printf '%s\n' "$CHANGED" | grep -c .)"
if [ -z "$OUTSIDE" ]; then
  ok "全部改动都在 DS1 任务书列出的路径内（含 BLOCKED 报备的 entry.test.mjs）"
else
  bad "地界外改动：$OUTSIDE"
fi
for p in tools/contract-guard tools/baseline tools/harness-manifest libs/kernel libs/ui modules/shell modules/memory packages/dsh-plugin-updater; do
  if [ -z "$(git -C "$REPO" diff --name-only "$BASE"..HEAD -- "$p")" ]; then ok "只读区未改：$p"; else bad "只读区被改：$p"; fi
done

echo "== 3. 契约守卫：41 条不可变标识"
OUT=$(cd "$REPO" && node tools/contract-guard/check.mjs 2>&1); code=$?
OKCOUNT=$(printf '%s\n' "$OUT" | grep -c '^OK ')
if [ $code -eq 0 ] && [ "$OKCOUNT" = "41" ]; then
  ok "contract-guard check exit=0，OK 41 条（$(printf '%s\n' "$OUT" | head -1)）"
else
  bad "contract-guard check exit=$code OK=$OKCOUNT"
  printf '%s\n' "$OUT" | tail -10
fi
echo "   plugin-updater 相关条目（source 仍指向旧包，旧包未删所以仍通过）："
grep -n '"id": "\(route\.plugin-updater\.state\|cockpit\.page\.plugin-updater\|tool\.plugin_updater\|package\.dsh-plugin-updater\)"' -A 8 "$REPO/tools/contract-guard/identifiers.json" | grep -E '"id"|"file"|"line"' | sed 's/^/     /'
if grep -q '/api/plugin-updater/update' "$REPO/tools/contract-guard/identifiers.json"; then
  echo "   新路由 /api/plugin-updater/update 在契约清单里"
else
  echo "   新路由 /api/plugin-updater/update 不在契约清单（新增对外面，未进冻结组）"
fi
if grep -rq '/api/plugin-updater/update' "$REPO/libs/dsh-api/api-inventory.json" "$REPO/libs/dsh-api/dsh-api.md"; then
  echo "   新路由出现在 dsh-api 清单里"
else
  echo "   dsh-api 清单只统计 ctx.inject/service/event/slot/page，不含 HTTP 路由（新路由未进清单，属预期）"
fi

echo "== 4. 清单与构建"
OUT=$(cd "$REPO" && node tools/harness-manifest/generate.mjs --check 2>&1); code=$?
if [ $code -eq 0 ]; then ok "manifest:check exit=0"; else bad "manifest:check exit=$code"; printf '%s\n' "$OUT" | tail -5; fi
OUT=$(cd "$REPO" && node tools/harness-manifest/build.mjs 2>&1); code=$?
if [ $code -eq 0 ]; then ok "dsh-harness build exit=0：$(printf '%s\n' "$OUT" | tail -1)"; else bad "dsh-harness build exit=$code"; fi

echo "== 5. 类型检查与测试（模块 47 / 旧包 34）"
OUT=$(cd "$REPO" && node tools/harness-manifest/typecheck.mjs 2>&1); code=$?
if [ $code -eq 0 ]; then ok "harness typecheck exit=0"; else bad "harness typecheck exit=$code"; printf '%s\n' "$OUT" | tail -8; fi
OUT=$(cd "$REPO" && node --test modules/distribution/test 2>&1); code=$?
SUM=$(printf '%s\n' "$OUT" | grep -E '^ℹ (tests|pass|fail|skipped|todo) ' | tr '\n' ' ')
if [ $code -eq 0 ]; then ok "mod-distribution:test $SUM"; else bad "mod-distribution:test exit=$code $SUM"; fi
OUT=$(cd "$REPO" && node --test packages/dsh-plugin-updater/test 2>&1); code=$?
SUM=$(printf '%s\n' "$OUT" | grep -E '^ℹ (tests|pass|fail|skipped|todo) ' | tr '\n' ' ')
if [ $code -eq 0 ]; then ok "dsh-plugin-updater:test $SUM"; else bad "dsh-plugin-updater:test exit=$code $SUM"; fi

echo "== 6. 测试里没有 skip/todo/only"
if grep -rnE "\b(test|it)\.(skip|todo|only)|\bdescribe\.(skip|only)|skipIf|todo *:" "$REPO/modules/distribution/test" "$REPO/packages/dsh-plugin-updater/test" | grep -q .; then
  bad "发现 skip/todo/only"
else
  ok "两个测试目录都没有 skip/todo/only"
fi

echo "== 7. entry.test.mjs 的同步改动（相对基线）"
git -C "$REPO" diff "$BASE"..HEAD -- packages/dsh-harness/test/entry.test.mjs | grep -E '^[+-][^+-]' | sed 's/^/     /'

echo "== 7b. 其它门禁（eslint / 设计三件 / deps / boundaries / 契约报告同步）"
run_gate() {
  local label="$1"; shift
  local out code
  out=$(cd "$REPO" && "$@" 2>&1); code=$?
  if [ $code -eq 0 ]; then ok "$label exit=0"; else bad "$label exit=$code"; printf '%s\n' "$out" | tail -5; fi
}
run_gate "eslint modules" pnpm exec eslint modules --ext .ts,.tsx
run_gate "设计 lint" node tools/design/cli.mjs lint --all --fail
run_gate "设计 baseline --check" node tools/design/cli.mjs baseline --check
run_gate "设计 tokens audit" node tools/design/tokens.mjs audit
run_gate "contract-guard report --check" node tools/contract-guard/report.mjs --check
run_gate "workspace-tools:deps" pnpm -s nx run workspace-tools:deps --skip-nx-cache
run_gate "workspace-tools:boundaries" pnpm -s nx run workspace-tools:boundaries --skip-nx-cache
if grep -rn "DSH_HOME\|~/\?\.dsh\|homedir(" "$REPO/modules/distribution/test" "$REPO/packages/dsh-plugin-updater/test" | grep -q .; then
  bad "测试里出现 DSH_HOME / ~/.dsh / homedir 引用"
else
  ok "两个测试目录都不引用 DSH_HOME / ~/.dsh / homedir（测试只写系统 tmpdir）"
fi

echo "== 8. 基线文件（wp/ds1 未改 tools/baseline；合入后由主会话加 mod-distribution）"
if [ -z "$(git -C "$REPO" diff --name-only "$BASE"..HEAD -- tools/baseline)" ]; then
  ok "wp/ds1 没动 tools/baseline（按 M2 规矩归主会话）"
fi
echo "   refactor/harness(00fc823) 里的基线：$(git -C "$REPO" show 00fc823:tools/baseline/verify-baseline.json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const pk=j.packages||j;console.log(JSON.stringify(pk).slice(0,300))})' 2>/dev/null)"

echo
echo "probe4: $([ $fail -eq 0 ] && echo 'ALL PASS' || echo 'FAILED')"
exit $fail
