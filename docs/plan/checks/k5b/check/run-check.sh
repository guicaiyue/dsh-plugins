#!/usr/bin/env bash
# K5b 独立复跑脚本（检查子代理用）。
#
#   bash /home/xirizhi/work/tmp/2026-12-23/chk-k5b/out/check/run-check.sh
#
# 地界：
#   - 只写 /home/xirizhi/work/tmp/2026-12-23/chk-k5b/（克隆、iso、out）。
#   - 不提交、不 push、不打标签、不碰主工作区 /home/xirizhi/Projects/dsh-plugins、
#     不碰用户 ~/.dsh（DSH_HOME 在开头就钉到 chk-k5b/iso/runner-home，脚本拒绝非隔离值）。
#   - 端口只用 13288（link）与 13290（tarball），脚本结束前核对已释放。
#   - 依赖已在线下装好（pnpm install --frozen-lockfile --offline）；从零重建时脚本会补做。
#
# 结构：
#   0. 克隆 / 依赖 / 坐标核对与 Horon 源码组装
#   1. 九个包 verify（1295 条）
#   2. 其余确定性门禁（boundaries/deps/selftest/dsh-compat/contract-guard/manifest/inventory/build/tools/agent/设计三件）
#   3. agent:verify（7/7 + 基线 1295）
#   4. check-isolated：源码 link（81 PASS）+ 发布态 tarball（90 PASS）
#   5. 匿名脱敏独立 grep（响应原文）
#   6. 工具：真实宿主里 ctx.inject(['tools']) 是否触发注册（临时给安装产物加一行日志）
#   7. 六模块自检：行关掉 → skipped（真实隔离 DSH）
#   8. 反向红→绿：改坏模块自检；把 detail 塞回匿名摘要
#   9. span：路由覆盖、字段、不记参数值、轮转上限；check-no-global-tracer 豁免只挡构建产物
#  10. 整仓 pnpm run verify（只容忍未改的 dsh-mobile-plugin 计时 flake；单跑该文件须绿）
#  11. 残留：端口 / 进程 / iso / git status
set -uo pipefail

WS=/home/xirizhi/work/tmp/2026-12-23/chk-k5b
CLONE="$WS/dsh-plugins"
OUT="$WS/out/check"
EVID="$OUT/evidence"
ISO_LINK="$WS/iso/link"
ISO_TB="$WS/iso/tb"
RUNNER_HOME="$WS/iso/runner-home"
HORON_REPO=/home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo
HEAD=908497139883e51a76e43c29ec286a6b9db4760e
PORT_LINK=13288
PORT_TB=13290
DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js

# 隔离检查：DSH_HOME 无条件钉在 chk-k5b 下，拒绝 ~/.dsh。
export DSH_HOME="$RUNNER_HOME"
export NX_DAEMON=false
export NX_SKIP_NX_CACHE=true
case "$DSH_HOME" in
  /home/xirizhi/work/tmp/2026-12-23/chk-k5b/*) ;;
  *) echo "REFUSE: DSH_HOME 非隔离：$DSH_HOME"; exit 2 ;;
esac
mkdir -p "$RUNNER_HOME" "$EVID"
cd "$CLONE" || { echo "REFUSE: 克隆不存在：$CLONE"; exit 2; }

FAIL=0
pass() { echo "  PASS $*"; }
fail() { echo "  FAIL $*"; FAIL=$((FAIL+1)); }
note() { echo "  NOTE $*"; }

# ── 0. 克隆 / 依赖 / 坐标 ───────────────────────────────────────────────────
echo "== 0. 克隆、依赖、坐标、Horon 源码"
if [ ! -d "$CLONE/.git" ]; then
  git clone -q --no-hardlinks /home/xirizhi/work/worktrees/dsh-plugins/lead "$CLONE"
  git -C "$CLONE" checkout -q "$HEAD"
  (cd "$CLONE" && pnpm install --frozen-lockfile --offline >/dev/null 2>&1)
fi
got=$(git -C "$CLONE" rev-parse HEAD)
[ "$got" = "$HEAD" ] && pass "clone HEAD = $HEAD" || fail "clone HEAD = $got（期望 $HEAD）"
[ -d "$CLONE/packages/dsh-harness/src" ] || fail "克隆不完整"

if [ ! -f "$CLONE/modules/memory/horon-src/frontend/cli.py" ]; then
  node "$CLONE/tools/harness-manifest/assemble-horon.mjs" --repo "$HORON_REPO" > "$EVID/assemble-horon.log" 2>&1 \
    && pass "assemble-horon（锁定 99ae275e）" || fail "assemble-horon 失败（见 assemble-horon.log）"
else
  pass "horon-src 已组装（frontend/cli.py 在）"
fi

# ── 1. 九个包 verify ────────────────────────────────────────────────────────
echo "== 1. 九个包 verify（期望 1295）"
pnpm -s nx run-many -t verify -p kernel,dsh-harness,ui,mod-shell,mod-context-domains,mod-archify,mod-distribution,mod-memory,mod-credentials \
  --skip-nx-cache --outputStyle=static > "$EVID/nx-verify-9.log" 2>&1
verify_exit=$?
counts=$(sed -E 's/\x1b\[[0-9;]*m//g' "$EVID/nx-verify-9.log" | grep -aE '^ℹ tests ' | grep -oE '[0-9]+' | awk '{s+=$1} END {print s+0}')
vitest=$(sed -E 's/\x1b\[[0-9;]*m//g' "$EVID/nx-verify-9.log" | grep -aE 'Tests  [0-9]+ passed' | grep -oE '[0-9]+ passed' | grep -oE '[0-9]+' | head -1)
total=$((counts + ${vitest:-0}))
[ "$verify_exit" -eq 0 ] && pass "nx run-many verify exit=0" || fail "nx run-many verify exit=$verify_exit"
[ "$total" = "1295" ] && pass "九个包合计 $total 条（node --test $counts + archify vitest ${vitest:-0}）" || fail "九个包合计 $total（node --test $counts + vitest ${vitest:-0}），期望 1295"

# ── 2. 其余确定性门禁 ───────────────────────────────────────────────────────
echo "== 2. 其余门禁"
: > "$EVID/gates-rest.log"
for t in workspace-tools:boundaries workspace-tools:deps workspace-tools:selftest workspace-tools:dsh-compat \
         contract-guard:verify dsh-harness:manifest:check dsh-api:inventory:check dsh-harness:build tools:test agent:test; do
  pnpm -s nx run "$t" --skip-nx-cache --outputStyle=static >> "$EVID/gates-rest.log" 2>&1
  code=$?
  [ "$code" -eq 0 ] && pass "$t" || fail "$t exit=$code"
done
pnpm -s nx run-many -t lint:design --skip-nx-cache --outputStyle=static >> "$EVID/gates-rest.log" 2>&1 \
  && pass "lint:design" || fail "lint:design"
node tools/design/cli.mjs baseline --check >> "$EVID/gates-rest.log" 2>&1 \
  && pass "design baseline --check" || fail "design baseline --check"
node tools/design/tokens.mjs audit >> "$EVID/gates-rest.log" 2>&1 \
  && pass "design tokens audit" || fail "design tokens audit"
# contract-guard 必须 41/0
grep -aq "不可变 41 条（失败 0 条）" "$EVID/gates-rest.log" && pass "contract-guard 41/0" || fail "contract-guard 不是 41/0"
# eslint 0 error（边界门禁里跑的是全仓 eslint）
grep -aq "✖ 11 problems (0 errors, 11 warnings)" "$EVID/gates-rest.log" && pass "eslint 0 error / 11 既有 warning" || note "eslint 末尾统计与期望文本不同，见 gates-rest.log"

# ── 3. agent:verify ─────────────────────────────────────────────────────────
echo "== 3. agent:verify"
pnpm run agent:verify > "$EVID/agent-verify.log" 2>&1
code=$?
[ "$code" -eq 0 ] && pass "agent:verify exit=0" || fail "agent:verify exit=$code"
grep -aq "7/7 道门禁通过；9 个包 1295 个测试" "$EVID/agent-verify.log" && pass "7/7 门禁、1295 测试（fail=0, skipped=0）" || fail "agent:verify 数字不符（见 agent-verify.log）"

# ── 4. check-isolated：link + tarball ────────────────────────────────────────
echo "== 4. check-isolated（13288 link / 13290 tarball）"
rm -rf "$ISO_LINK"; mkdir -p "$ISO_LINK"
HARNESS_CHECK_ISO_ROOT="$ISO_LINK" HARNESS_CHECK_PORT=$PORT_LINK \
  node tools/harness-manifest/check-isolated.mjs > "$EVID/check-isolated-link.log" 2>&1
code=$?
grep -aq "结果：81 PASS / 0 FAIL" "$EVID/check-isolated-link.log" && pass "link 模式 81/0" || fail "link 模式不是 81/0（exit=$code）"
grep -aq "13288 端口已释放：true" "$EVID/check-isolated-link.log" && pass "link 端口已释放" || fail "link 端口未释放"

node tools/release/pack.mjs > "$EVID/pack.log" 2>&1
tgz="$CLONE/build/release/dsh-harness-0.1.0.tgz"
if [ -f "$tgz" ] && grep -aq "254 个文件；模块资产 186 个" "$EVID/pack.log"; then
  pass "pack: 254 文件 / 186 资产"
else
  fail "pack 产物或资产数字不符"
fi
rm -rf "$ISO_TB"; mkdir -p "$ISO_TB"
HARNESS_CHECK_TARBALL="$tgz" HARNESS_CHECK_ISO_ROOT="$ISO_TB" HARNESS_CHECK_PORT=$PORT_TB \
  node tools/harness-manifest/check-isolated.mjs > "$EVID/check-isolated-tarball.log" 2>&1
code=$?
grep -aq "结果：90 PASS / 0 FAIL" "$EVID/check-isolated-tarball.log" && pass "tarball 模式 90/0" || fail "tarball 模式不是 90/0（exit=$code）"
grep -aq "13290 端口已释放：true" "$EVID/check-isolated-tarball.log" && pass "tarball 端口已释放" || fail "tarball 端口未释放"

# ── 5. 匿名脱敏独立 grep（响应原文） ────────────────────────────────────────
echo "== 5. 匿名脱敏（直接 grep 隔离 DSH 的响应原文）"
mkdir -p "$EVID/iso-link" "$EVID/iso-tb"
node - "$EVID/iso-link/diagnostics-anon.json" "$ISO_LINK/evidence/diagnostics-anon.json" <<'NODE'
const fs = require('node:fs')
const [evidencePath, livePath] = process.argv.slice(2)
const raw = fs.readFileSync(livePath, 'utf8')
fs.writeFileSync(evidencePath, raw)
const body = JSON.parse(raw)
const value = body.value
const mods = value.selfChecks.modules
const ids = mods.map((m) => m.id)
const leaks = ['/home/', 'DSH_HOME', 'node_modules', 'at Object.', 'Error:', 'absoluteFile', '"detail"', 'chk-k5b', 'iso/link', 'horon.db']
const found = leaks.filter((needle) => raw.includes(needle))
const allItems = mods.flatMap((m) => m.items ?? [])
const itemKeys = Array.from(new Set(allItems.flatMap((i) => Object.keys(i)))).sort()
const skipped = mods.flatMap((m) => (m.items ?? []).filter((i) => i.skipped === true).map((i) => `${m.id}:${i.name}`))
const bad = []
if (!body.ok || value.ok !== true) bad.push('value.ok')
if (typeof value.generatedAt !== 'string' || !Number.isFinite(Date.parse(value.generatedAt))) bad.push('generatedAt')
if (value.selfChecks.moduleCount !== mods.length) bad.push('moduleCount')
for (const id of ['kernel', 'tracing', 'archify', 'context-domains', 'credentials', 'distribution', 'memory', 'shell']) {
  if (!ids.includes(id)) bad.push(`missing:${id}`)
}
const baseKeys = itemKeys.filter((key) => key !== 'skipped')
if (baseKeys.join(',') !== 'name,ok') bad.push(`itemKeys:${itemKeys.join(',')}`)
if (skipped.length > 0 && itemKeys.join(',') !== 'name,ok,skipped') bad.push(`skipped-item-keys:${itemKeys.join(',')}`)
if (found.length > 0) bad.push(`leaks:${found.join(',')}`)
if ('absoluteFile' in (value.tracing ?? {})) bad.push('absoluteFile')
if (Array.isArray(value.spans?.spans)) bad.push('span-records')
if (skipped.length > 0) bad.push(`skipped:${skipped.join(',')}（全开时六模块应全是真自检）`)
console.log(`  RESPONSE ${raw.length} bytes; ids=${ids.join(',')}; itemKeys=${itemKeys.join(',')}; skipped=${skipped.length}`)
console.log(bad.length === 0 ? '  PASS 匿名摘要：8 项、只有 name/ok(+skipped)、无路径/环境变量/堆栈/detail/span 记录' : `  FAIL 匿名摘要：${bad.join('; ')}`)
process.exitCode = bad.length === 0 ? 0 : 1
NODE
[ $? -eq 0 ] && pass "匿名摘要 grep" || fail "匿名摘要 grep"

# ── 6. 工具：真实宿主里的注册路径 ──────────────────────────────────────────
echo "== 6. harness_diagnostics：真实 DSH 里 ctx.inject(['tools']) 是否触发注册"
installed="$ISO_LINK/home/profiles/web/node_modules/dsh-harness/lib/index.js"
if [ -f "$installed" ]; then
  cp "$installed" "$EVID/installed-lib-index.js.bak"
  python3 - "$installed" <<'PY'
import sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
old = '\t\t\tconst install = () => tools.register(definition);'
new = '\t\t\tconst install = () => { const r = tools.register(definition); console.log("K5B-PROBE-TOOL-REGISTERED", definition.name, typeof r); return r; };'
assert s.count(old) == 1, s.count(old)
open(p, 'w', encoding='utf-8').write(s.replace(old, new))
PY
  # probe-shell-off.mjs 会重启隔离 DSH（13289）并抓 boot log；这里只需要 boot log 里的注册日志。
  node "$OUT/probe-shell-off.mjs" > "$EVID/probe-shell-off.log" 2>&1
  code=$?
  grep -aq "K5B-PROBE-TOOL-REGISTERED harness_diagnostics function" "$EVID/boot-shell-off.log" \
    && pass "真实宿主里 tools.register 被调用并返回 disposer（日志标记）" \
    || fail "真实宿主里未见工具注册标记（见 boot-shell-off.log）"
  grep -aq "shell_skipped=true other_modules_real=true" "$EVID/probe-shell-off.log" \
    && pass "关掉 harness-shell 行后 shell 自检 = skipped，其它模块真自检，响应 200 且无泄漏" \
    || fail "关行 skipped 探测失败（见 probe-shell-off.log）"
  cp "$EVID/installed-lib-index.js.bak" "$installed"
else
  fail "找不到安装后的 dsh-harness/lib/index.js"
fi

# ── 7. span 覆盖 / 字段 / 不记参数值 ────────────────────────────────────────
echo "== 7. span 覆盖、字段、不记参数值、轮转上限"
cp "$ISO_LINK/evidence/harness-spans.jsonl" "$EVID/iso-link/harness-spans.jsonl"
cp "$ISO_TB/evidence/harness-spans.jsonl" "$EVID/iso-tb/harness-spans.jsonl"
node - "$EVID/iso-link/harness-spans.jsonl" <<'NODE'
const fs = require('node:fs')
const rows = fs.readFileSync(process.argv[2], 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))
const routes = new Set(rows.map((r) => r.attributes?.['http.route']))
const required = ['/api/harness/registry', '/api/harness/diagnostics', '/dsh-horon/_dsh/*', '/dsh-horon/api/*', '/context-domains/api/*']
const missing = required.filter((r) => !routes.has(r))
const raw = fs.readFileSync(process.argv[2], 'utf8')
const leaks = ['spanTail', 'query', 'body', 'password', 'token', 'secret', '/home/', 'DSH_HOME', 'node_modules'].filter((n) => raw.includes(n))
const reg = rows.find((r) => r.attributes?.['http.route'] === '/api/harness/registry')
const bad = []
if (missing.length) bad.push(`missing-routes:${missing.join(',')}`)
if (leaks.length) bad.push(`leaks:${leaks.join(',')}`)
if (!(reg?.attributes?.['http.request.method'] === 'GET' && reg?.attributes?.['http.response.status_code'] === 200 && reg?.source === 'kernel')) bad.push('registry-fields')
if (!rows.every((r) => typeof r.startTimeUnixNano === 'string' && typeof r.durationMicros === 'number')) bad.push('time-fields')
console.log(`  spans=${rows.length}; routes=${[...routes].join(',')}`)
console.log(bad.length === 0 ? '  PASS span：5 类路由都在、字段正确、不记参数值/路径' : `  FAIL span：${bad.join('; ')}`)
process.exitCode = bad.length === 0 ? 0 : 1
NODE
[ $? -eq 0 ] && pass "span 覆盖/字段/不记参数值" || fail "span 断言"
grep -aq "DEFAULT_MAX_FILE_BYTES = 4 \* 1024 \* 1024" libs/kernel/src/span-file.ts \
  && grep -aq "DEFAULT_MAX_ROTATED_FILES = 3" libs/kernel/src/span-file.ts \
  && pass "span 轮转：4 MiB + 3 个轮转文件（源码常量）" || fail "span 轮转常量不符"
grep -aq "registerGlobal" packages/dsh-harness/lib/chunks/tracing-*.js \
  && pass "构建产物里确有第三方 registerGlobal（豁免有据）" || fail "构建产物里没有 registerGlobal，豁免理由不成立"

# ── 8. 反向红→绿 ───────────────────────────────────────────────────────────
echo "== 8. 反向红→绿"
# 8a. 改坏模块自检
cp modules/shell/src/host/harness-self-check.ts "$EVID/shell-self-check.ts.bak"
python3 - <<'PY'
p = 'modules/shell/src/host/harness-self-check.ts'
s = open(p, encoding='utf-8').read()
old = "  if (row.active === true) {\n    return okItem(ROOT_ROW_ITEM, `根行 ${id} ACTIVE`)\n  }"
new = "  if (row.active === true) {\n    return failItem(ROOT_ROW_ITEM, `K5B-REVERSE-PROBE 故意改成失败：根行 ${id} ACTIVE`)\n  }"
assert s.count(old) == 1
open(p, 'w', encoding='utf-8').write(s.replace(old, new))
PY
node --test modules/shell/test/harness-self-check.test.mjs > "$EVID/reverse-shell-selfcheck-red.log" 2>&1
grep -aq "ℹ fail 4" "$EVID/reverse-shell-selfcheck-red.log" && pass "改坏 shell root-row → 4/8 红" || fail "改坏后测试没红"
cp "$EVID/shell-self-check.ts.bak" modules/shell/src/host/harness-self-check.ts
node --test modules/shell/test/harness-self-check.test.mjs > "$EVID/reverse-shell-selfcheck-green.log" 2>&1
grep -aq "ℹ fail 0" "$EVID/reverse-shell-selfcheck-green.log" && pass "还原 → 8/8 绿" || fail "还原后没绿"

# 8b. 把 detail 塞回匿名摘要
cp libs/kernel/src/diagnostics.ts "$EVID/diagnostics.ts.bak"
python3 - <<'PY'
p = 'libs/kernel/src/diagnostics.ts'
s = open(p, encoding='utf-8').read()
old = """              items: module.items.map((entry) => ({
                name: entry.name,
                ok: entry.ok,
                ...(entry.skipped === true ? { skipped: true } : {}),
              })),"""
new = """              items: module.items.map((entry) => ({
                name: entry.name,
                ok: entry.ok,
                detail: entry.detail,
                ...(entry.skipped === true ? { skipped: true } : {}),
              })),"""
assert s.count(old) == 1
open(p, 'w', encoding='utf-8').write(s.replace(old, new))
PY
pnpm -s nx run dsh-harness:build --skip-nx-cache --outputStyle=static > "$EVID/redaction-reverse-build-red.log" 2>&1
node --test packages/dsh-harness/test/diagnostics.test.mjs > "$EVID/redaction-reverse-red.log" 2>&1
grep -aq "ℹ fail 4" "$EVID/redaction-reverse-red.log" && pass "匿名摘要塞 detail → 4/7 红" || fail "塞 detail 后没红"
cp "$EVID/diagnostics.ts.bak" libs/kernel/src/diagnostics.ts
pnpm -s nx run dsh-harness:build --skip-nx-cache --outputStyle=static > "$EVID/redaction-reverse-build-green.log" 2>&1
node --test packages/dsh-harness/test/diagnostics.test.mjs > "$EVID/redaction-reverse-green.log" 2>&1
grep -aq "ℹ fail 0" "$EVID/redaction-reverse-green.log" && pass "还原重建 → 7/7 绿" || fail "还原后没绿"
git checkout -- modules/shell/src/host/harness-self-check.ts libs/kernel/src/diagnostics.ts

# 8c. check-no-global-tracer 豁免只挡构建产物
printf 'trace.setGlobalTracerProvider(provider)\n' > packages/dsh-harness/lib/violation-probe.js
node libs/kernel/scripts/check-no-global-tracer.mjs >/dev/null 2>&1
[ $? -eq 0 ] && pass "lib/ 里的违规被豁免（构建产物）" || fail "lib/ 豁免失效"
printf 'trace.setGlobalTracerProvider(x)\n' > packages/dsh-harness/src/violation-probe.ts
node libs/kernel/scripts/check-no-global-tracer.mjs > "$EVID/guard-src-violation.log" 2>&1
[ $? -eq 1 ] && pass "src/ 里的违规照样红（豁免没盖住源码）" || fail "src/ 违规没被抓住"
rm -f packages/dsh-harness/lib/violation-probe.js packages/dsh-harness/src/violation-probe.ts
node libs/kernel/scripts/check-no-global-tracer.mjs >/dev/null 2>&1 && pass "清掉违规后 guard 绿" || fail "清掉违规后 guard 仍红"

# ── 9. 整仓 pnpm run verify（只容忍 mobile 计时 flake） ─────────────────────
echo "== 9. pnpm run verify（整仓；唯一容忍 dsh-mobile-plugin 计时 flake）"
pnpm run verify > "$EVID/full-verify.log" 2>&1
code=$?
failed_tasks=$(sed -E 's/\x1b\[[0-9;]*m//g' "$EVID/full-verify.log" | grep -A12 'Failed tasks:' | grep -E '^ *- ' | sed -E 's/^ *- //' | paste -sd, -)
if [ "$code" -eq 0 ]; then
  pass "整仓 verify 全绿"
elif [ "$failed_tasks" = "dsh-mobile-plugin:verify" ]; then
  note "整仓 verify 仅 dsh-mobile-plugin:verify 红（未改包、计时 flake；单文件复跑见下）"
  node --test packages/dsh-mobile-plugin/test/feedback-watch.test.cjs > "$EVID/mobile-feedback-watch-alone.log" 2>&1
  grep -aq "ℹ fail 0" "$EVID/mobile-feedback-watch-alone.log" && pass "单跑 feedback-watch 6/6 绿（确认 flake）" || fail "单跑 feedback-watch 仍红"
else
  fail "整仓 verify 失败任务：${failed_tasks:-未知}（见 full-verify.log）"
fi
git diff --stat 02c4879..60be2b0 -- packages/dsh-mobile-plugin apps tailcat-host >/dev/null
[ -z "$(git diff --name-only 02c4879..60be2b0 -- packages/dsh-mobile-plugin apps tailcat-host)" ] && pass "K5b 未改 mobile/apps/tailcat-host" || fail "K5b 改了 mobile/apps"

# ── 10. 残留 ───────────────────────────────────────────────────────────────
echo "== 10. 残留"
for p in $PORT_LINK $PORT_TB 13289 13291; do
  if ss -ltn 2>/dev/null | grep -q ":$p "; then fail "端口 $p 仍在监听"; else pass "端口 $p 已释放"; fi
done
pgrep -af "dsh/lib/bin.js web" | grep -E "port (13288|13289|13290|13291)" >/dev/null 2>&1 \
  && fail "仍有隔离 DSH 进程" || pass "无 13288-13291 的 DSH 进程"
rm -rf "$ISO_LINK" "$ISO_TB" "$RUNNER_HOME"
pass "iso 目录已清（link/tb/runner-home）"
status=$(git -C "$CLONE" status --porcelain | wc -l)
[ "$status" -eq 0 ] && pass "克隆 git status 干净（构建产物均被忽略）" || fail "克隆有 $status 项未清理"
[ "$(git -C "$CLONE" rev-parse HEAD)" = "$HEAD" ] && pass "未提交、HEAD 未变" || fail "HEAD 变了"
git -C "$CLONE" tag --points-at HEAD | grep -q . && fail "HEAD 被打标签" || pass "HEAD 无标签"
git -C "$CLONE" log --oneline "$HEAD"..HEAD 2>/dev/null | grep -q . && fail "HEAD 之后又有提交" || pass "HEAD 之后没有新提交"

echo
echo "== 结果：$((FAIL)) 项失败（其余 PASS/NOTE 见上）"
[ "$FAIL" -eq 0 ] && echo "K5b 独立复跑通过" || echo "K5b 独立复跑有失败项"
exit "$([ "$FAIL" -eq 0 ] && echo 0 || echo 1)"
