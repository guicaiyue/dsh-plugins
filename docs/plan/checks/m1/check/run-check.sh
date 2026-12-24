#!/usr/bin/env bash
# M1 检查包 · 独立复核脚本（可复跑）。
#
# 前置：干净克隆（目录名 dsh-plugins）在 chk-m1/dsh-plugins，checkout dfe7316；
#       只写 chk-m1 下；不提交、不碰主工作区 / ~/.dsh；端口 13284–13287。
# 用法：bash run-check.sh [dsh-plugins 目录]   （默认 <本脚本>/../dsh-plugins）
set -uo pipefail

CHK_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"   # chk-m1/out
CHECK_DIR="$CHK_ROOT/check"
EVID="$CHECK_DIR/evidence"
CLONE="${1:-$CHK_ROOT/../dsh-plugins}"
CLONE="$(cd "$CLONE" && pwd)"
ISO_ROOT="$CHK_ROOT/../iso"
OUT="$EVID/run-check.log"
mkdir -p "$EVID" "$ISO_ROOT"
: > "$OUT"
fail=0
say() { echo "$*" | tee -a "$OUT"; }
run() { local name="$1"; shift; echo "===== $*" | tee -a "$OUT"; "$@" >> "$OUT" 2>&1; local c=$?; echo "exit=$c" | tee -a "$OUT"; [ $c -eq 0 ] || fail=1; return 0; }
section() { echo "" | tee -a "$OUT"; echo "########## $* ##########" | tee -a "$OUT"; }

export NODE_ENV=test NX_DAEMON=false
# 任何 DSH 启动都经 tools/release/lib/drill.mjs 的 childEnv（assertIsolated 拒绝非隔离目录）
unset DSH_HOME || true

section "0 环境与克隆"
say "clone=$CLONE"
say "git HEAD=$(git -C "$CLONE" rev-parse --short HEAD)  status=$(git -C "$CLONE" status --porcelain | wc -l)"
say "node=$(node -v) pnpm=$(pnpm -v)"
for p in 13284 13285 13286 13287; do ss -ltn 2>/dev/null | grep -q ":$p " && say "端口 $p 已被占用（先清掉）" || true; done
run install pnpm -C "$CLONE" install --frozen-lockfile --prefer-offline

section "1 horon 资产（pack 需要；H1 引入，与 M1 语义无关）"
if [ ! -d "$CLONE/modules/memory/horon-src" ]; then
  node "$CLONE/tools/harness-manifest/assemble-horon.mjs" >> "$OUT" 2>&1 \
    || { say "assemble-horon 失败（本机 ~/work/upstream/horon 不在锁定 commit 99ae275e）→ 退回复制 h1 工作树已组装产物";
         H1=/home/xirizhi/work/worktrees/dsh-plugins/h1/modules/memory
         cp -a "$H1/horon-src" "$CLONE/modules/memory/" && mkdir -p "$CLONE/modules/memory/skills" \
           && cp -a "$H1/skills/horon-cli" "$H1/skills/horon-circuit" "$H1/skills/horon-plugin" "$CLONE/modules/memory/skills/"; }
fi
say "horon-src=$(ls "$CLONE/modules/memory/horon-src" 2>/dev/null | wc -l) 项 skills=$(ls "$CLONE/modules/memory/skills" 2>/dev/null | tr '\n' ' ')"

section "2 独立探测：别名表 vs 权威行 id、解析/合并/冲突/警告/toggle 目标"
run probe-legacy node "$CHECK_DIR/probe-legacy.mjs" "$CLONE"

section "3 模块验证（合并态）"
run verify pnpm -C "$CLONE" -s nx run mod-context-domains:verify --skip-nx-cache

section "4 反向验证（改坏映射 / 改坏冲突分支，测试必须红；跑完还原）"
{
  echo "===== 反向 1：清空 LEGACY_ROW_ALIASES"
  cp "$CLONE/modules/context-domains/src/host/legacy.ts" /tmp/chkm1-legacy.bak
  python3 - "$CLONE" <<'PY'
import sys
p=sys.argv[1]+'/modules/context-domains/src/host/legacy.ts'
s=open(p).read()
old="export const LEGACY_ROW_ALIASES: Readonly<Record<string, string>> = {\n  'dsh-cockpit': 'harness-shell',"
assert old in s
s=s.replace(old,"export const LEGACY_ROW_ALIASES: Readonly<Record<string, string>> = {\n  // REVERSE-PROBE\n}\nconst LEGACY_ROW_ALIASES_ORIGINAL: Readonly<Record<string, string>> = {\n  'dsh-cockpit': 'harness-shell',")
open(p,'w').write(s)
PY
  node --test "$CLONE/modules/context-domains/test/legacy-migration.test.mjs" 2>&1 | grep -E "ℹ (tests|pass|fail)|^✖ " | head -14
  cp /tmp/chkm1-legacy.bak "$CLONE/modules/context-domains/src/host/legacy.ts"
  echo "===== 反向 2：只关设计系统时改成迁 harness-shell（顺手关驾驶舱）"
  python3 - "$CLONE" <<'PY'
import sys
p=sys.argv[1]+'/modules/context-domains/src/host/legacy.ts'
s=open(p).read()
old="if (!shellHandled && design !== undefined && cockpit === undefined) keepDesignSystemOnly(design, draft)"
assert old in s
s=s.replace(old,"if (!shellHandled && design !== undefined && cockpit === undefined) migrateCockpitOnly(design, draft, options, existing) // REVERSE-PROBE")
open(p,'w').write(s)
PY
  node --test "$CLONE/modules/context-domains/test/legacy-migration.test.mjs" 2>&1 | grep -E "ℹ (tests|pass|fail)|^✖ " | head -14
  cp /tmp/chkm1-legacy.bak "$CLONE/modules/context-domains/src/host/legacy.ts"
  rm -f /tmp/chkm1-legacy.bak
  echo "还原后 git status: $(git -C "$CLONE" status --porcelain | wc -l)"
} >> "$OUT" 2>&1

section "5 门禁（合并态）"
run manifest-check pnpm -C "$CLONE" -s nx run dsh-harness:manifest:check --skip-nx-cache
run inventory-check pnpm -C "$CLONE" -s nx run dsh-api:inventory:check --skip-nx-cache
run contract-guard pnpm -C "$CLONE" -s nx run contract-guard:verify --skip-nx-cache
run deps pnpm -C "$CLONE" -s nx run workspace-tools:deps --skip-nx-cache
run design-lint node "$CLONE/tools/design/cli.mjs" lint --all --fail
run design-baseline node "$CLONE/tools/design/cli.mjs" baseline --check
run design-tokens node "$CLONE/tools/design/tokens.mjs" audit
{
  echo "===== eslint modules（含一条故意违规的探针，必须报错；跑完删掉）"
  printf "import { something } from '@xirizhi/dsh-mobile-plugin'\nexport const probe = something\n" > "$CLONE/modules/context-domains/src/host/__probe-lint.ts"
  ( cd "$CLONE" && pnpm exec eslint modules 2>&1 | tail -6 )
  rm -f "$CLONE/modules/context-domains/src/host/__probe-lint.ts"
  echo "探针删掉后："
  ( cd "$CLONE" && pnpm exec eslint modules 2>&1 | tail -3; echo "exit=$?" )
} >> "$OUT" 2>&1
run agent-verify pnpm -C "$CLONE" -s agent:verify

section "6 --old-ref：非法 ref / 缺包 ref / 默认值 / 还有没有用 main"
{
  for REF in deadbeef nosuchref; do
    echo "===== --old-ref $REF"
    ( cd "$CLONE" && MIGRATION_DRILL_ISO_ROOT="$ISO_ROOT/probe-ref" MIGRATION_DRILL_PORT=13286 \
      timeout 300 node tools/release/check-migration.mjs --old-ref "$REF" 2>&1 | tail -3; echo "exit=${PIPESTATUS[0]}" )
  done
  echo "===== --old-ref 合成提交（有 packages/dsh-cockpit、缺 packages/dsh-horon）"
  SYNTH=$( cd "$CLONE" && GIT_INDEX_FILE=/tmp/chkm1-idx.$$ git read-tree 63ba330 \
    && GIT_INDEX_FILE=/tmp/chkm1-idx.$$ git rm -r --cached -q packages/dsh-horon \
    && TREE=$(GIT_INDEX_FILE=/tmp/chkm1-idx.$$ git write-tree) \
    && echo "probe: 缺 packages/dsh-horon" | git commit-tree "$TREE" -p 63ba330 )
  rm -f /tmp/chkm1-idx.*
  echo "SYNTH=$SYNTH"
  ( cd "$CLONE" && MIGRATION_DRILL_ISO_ROOT="$ISO_ROOT/probe-ref" MIGRATION_DRILL_PORT=13286 \
    timeout 300 node tools/release/check-migration.mjs --old-ref "$SYNTH" 2>&1 | tail -4; echo "exit=${PIPESTATUS[0]}" )
  rm -rf "$ISO_ROOT/probe-ref"
  echo "===== --help"
  ( cd "$CLONE" && node tools/release/check-migration.mjs --help )
  echo "===== 默认 old-ref"
  grep -n "MIGRATION_OLD_REF ?? " "$CLONE/tools/release/check-migration.mjs"
  echo "===== 脚本里所有 git archive（应只吃 OLD_REF）"
  grep -n "git archive\|archive \"" "$CLONE/tools/release/check-migration.mjs"
} >> "$OUT" 2>&1

section "7 迁移演练（固定旧基线 63ba330，隔离 home，端口 13284）"
run drill env MIGRATION_DRILL_ISO_ROOT="$ISO_ROOT/migration" MIGRATION_DRILL_PORT=13284 MIGRATION_OLD_REF=63ba330 \
  node "$CLONE/tools/release/check-migration.mjs" --keep-iso
say "演练结果：$(grep -E '^结果：' "$OUT" | tail -1)"
rm -rf "$ISO_ROOT/migration"

section "8 独立实测（新装配内，端口 13285 / 13287）"
run probe-live node "$CHECK_DIR/probe-live.mjs" "$CLONE"
run probe-live2 node "$CHECK_DIR/probe-live2.mjs" "$CLONE"

section "9 残留核对"
{
  echo "git status: $(git -C "$CLONE" status --porcelain | wc -l)"
  echo "ss 13284-13287 / 13080："
  ss -ltnp 2>/dev/null | grep -E ':(13284|13285|13286|13287|13080) ' || echo "  （没有监听）"
  echo "我的 dsh 进程（应为空）："
  pgrep -af "check-migration|probe-live|probe-legacy|dsh web" | grep -v "grep" || echo "  （无）"
  echo "prune 合成提交对象：$(cd "$CLONE" && git prune --expire=now 2>&1 | tail -1; echo done)"
  echo "iso 目录："
  ls -1 "$ISO_ROOT" 2>/dev/null || echo "  （已清空）"
} >> "$OUT" 2>&1
rm -rf "$ISO_ROOT"/probe-live "$ISO_ROOT"/probe-live2
rm -rf "$ISO_ROOT"

say ""
say "RUN-CHECK 完成：fail=$fail（0=全部通过；本脚本只贴 exit，断言红是反向验证的预期）"
exit $fail
