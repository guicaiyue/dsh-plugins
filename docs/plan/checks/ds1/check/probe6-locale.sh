#!/usr/bin/env bash
# DS1 检查 · 探测 6：验证「保留 ctx.locale.register 会让共享块把 K6 产物测试弄红」这个理由
# 在副本里真加一份 modules/distribution/src/client/install.ts（注册 pluginUpdater 文案），
# 重建产物并跑 harness 测试，看**具体哪个测试**红、红在哪；再试「文案表内联副本」是否绿。
# 只读被检查工作树。
set -uo pipefail
REPO=${DS1_REPO:-/home/xirizhi/work/worktrees/dsh-plugins/ds1}
TMP=${CHK_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-ds1}
COPY="$TMP/copy-locale"
OUT="$TMP/probe6-locale.txt"
: > "$OUT"
say() { echo "$@" | tee -a "$OUT"; }

rm -rf "$COPY"; mkdir -p "$COPY"
git -C "$REPO" archive HEAD | tar -x -C "$COPY"
ln -s "$REPO/node_modules" "$COPY/node_modules"
cd "$COPY"
node tools/harness-manifest/build.mjs >/dev/null 2>&1 || { echo "构建失败"; exit 1; }

run_harness_tests() {
  local label="$1"
  local slug="$2"
  local runfile="$TMP/probe6-run-$slug.txt"
  ( cd "$COPY" && node --test tools/harness-manifest/test packages/dsh-harness/test 2>&1 ) > "$runfile"
  local code=$?
  say "== $label"
  say "   summary: $(grep -E '^ℹ (tests|pass|fail|skipped) ' "$runfile" | tr '\n' ' ')"
  say "   exit=$code"
  say "   failing:"
  grep -E '✖' "$runfile" | grep -v 'failing tests' | sed 's/^/     /' | sort -u | head -20 | tee -a "$OUT"
  grep -E 'unexpected require|Error: ' "$runfile" | head -5 | sed 's/^/     > /' | tee -a "$OUT"
  return $code
}

say "== 0. 基线（没加 install.ts）"
if ! run_harness_tests "基线 harness 测试" baseline; then say "!! 基线就红"; exit 1; fi
say "   dist 文件: $(ls "$COPY/packages/dsh-harness/dist" | tr '\n' ' ')"

# ── 实验 A：install.ts 引 shared/messages.ts（与页面块共享） ──────────────────
mkdir -p modules/distribution/src/client
cat > modules/distribution/src/client/install.ts <<'TS'
import { UPDATER_MESSAGES, flatDictionaries } from '../shared/messages.ts'

export function install(ctx: { locale?: { register?: (namespace: string, dictionaries: unknown) => unknown } }): void {
  const locale = ctx.locale
  if (locale !== undefined && typeof locale.register === 'function') {
    try {
      locale.register('pluginUpdater', flatDictionaries(UPDATER_MESSAGES))
    } catch {
      // 注册失败不该影响入口。
    }
  }
}
TS
python3 - modules/distribution/module.json <<'PY'
import json, sys
p = sys.argv[1]
j = json.load(open(p))
j['client']['inject'] = ['locale']
json.dump(j, open(p, 'w'), ensure_ascii=False, indent=2)
open(p, 'a').write('\n')
PY
# 生成物（modules.ts 的 CLIENT_INJECT）也要跟着清单走
node tools/harness-manifest/generate.mjs >/dev/null 2>&1
node tools/harness-manifest/build.mjs > "$TMP/probe6-build-a.txt" 2>&1
say "== A. 加 install.ts（引 shared/messages.ts）+ client.inject=['locale']"
say "   build exit=$?；dist 文件: $(ls packages/dsh-harness/dist | tr '\n' ' ')"
if grep -q 'client.messages.js' "$TMP/probe6-build-a.txt"; then
  say "   build 输出提到 client.messages.js"
else
  say "   build 输出未提 client.messages.js（看 dist 列表）"
fi
run_harness_tests "A: harness 测试（install.ts 引共享文案）" a || true
say "   --- 只跑 K6 产物测试（tools/harness-manifest/test）"
( cd "$COPY" && node --test tools/harness-manifest/test 2>&1 ) > "$TMP/probe6-bundle-a.txt"
say "   bundle.test exit=$?；$(grep -E '^ℹ (tests|pass|fail) ' "$TMP/probe6-bundle-a.txt" | tr '\n' ' ')"
grep -E '^✖ ' "$TMP/probe6-bundle-a.txt" | sed 's/^/     /' | sort -u | head
say "   --- 只跑入口行为测试（packages/dsh-harness/test）"
( cd "$COPY" && node --test packages/dsh-harness/test 2>&1 ) > "$TMP/probe6-entry-a.txt"
say "   entry/kernel.test exit=$?；$(grep -E '^ℹ (tests|pass|fail) ' "$TMP/probe6-entry-a.txt" | tr '\n' ' ')"
grep -E '^✖ |unexpected require' "$TMP/probe6-entry-a.txt" | sed 's/^/     /' | sort -u | head -6

# ── 实验 A2：共享块版本在真 DSH 里能不能加载（隔离 DSH，端口 13210） ─────────
say "== A2. 共享块版本进隔离 DSH（看 DSH 模块表是否真只认入口块+页面块）"
if [ -f "$TMP/iso-evidence.txt" ]; then cp "$TMP/iso-evidence.txt" "$TMP/iso-evidence-baseline.tmp"; fi
DS1_REPO="$COPY" node "$REPO/docs/plan/checks/ds1/check/probe5-dsh.mjs" > "$TMP/probe6-dsh-shared.log" 2>&1
DSH_CODE=$?
say "   probe5(共享块) exit=$DSH_CODE"
grep -E '共享|console error|页面标题|受管行 data-status|隔离 DSH 实测|清理后端口' "$TMP/probe6-dsh-shared.log" | sed 's/^/   /' | head -12 | tee -a "$OUT"
if [ -f "$TMP/iso-evidence.txt" ]; then cp "$TMP/iso-evidence.txt" "$TMP/iso-evidence-sharedchunk.txt"; fi
if [ -f "$TMP/iso-evidence-baseline.tmp" ]; then cp "$TMP/iso-evidence-baseline.tmp" "$TMP/iso-evidence.txt"; fi

# ── 实验 B：install.ts 用内联副本（不引 shared/messages.ts，不产生共享块） ────
python3 - modules/distribution/src/client/install.ts <<'PY'
import sys
p = sys.argv[1]
src = open(p).read()
old = "import { UPDATER_MESSAGES, flatDictionaries } from '../shared/messages.ts'\n"
new = """// 实验 B：不引 shared/messages.ts，改成内联一份同样的字典（两份真源，只为看共享块是否消失）
const zh: Record<string, string> = { title: '插件更新' }
const en: Record<string, string> = { title: 'Plugin updates' }
"""
src = src.replace(old, new, 1).replace("flatDictionaries(UPDATER_MESSAGES)", "{ zh, en }")
open(p, 'w').write(src)
PY
node tools/harness-manifest/build.mjs > "$TMP/probe6-build-b.txt" 2>&1
say "== B. install.ts 改成内联字典（不引 shared/messages.ts）"
say "   build exit=$?；dist 文件: $(ls packages/dsh-harness/dist | tr '\n' ' ')"
run_harness_tests "B: harness 测试（install.ts 内联文案）" b || true

# ── 实验 C：还原（删 install.ts，module.json 的 inject 改回 []） ──────────────
rm -f modules/distribution/src/client/install.ts
python3 - modules/distribution/module.json <<'PY'
import json, sys
p = sys.argv[1]
j = json.load(open(p))
j['client']['inject'] = []
json.dump(j, open(p, 'w'), ensure_ascii=False, indent=2)
open(p, 'a').write('\n')
PY
node tools/harness-manifest/generate.mjs >/dev/null 2>&1
node tools/harness-manifest/build.mjs >/dev/null 2>&1
say "== C. 还原后"
run_harness_tests "C: 还原后 harness 测试" c || true

echo
echo "probe6 完成，输出在 $OUT"
