#!/usr/bin/env bash
# chk-f 复核复跑脚本（F1a/F1b/F2 合并态）。从零可跑：删掉 chk-f/iso 后也能重跑。
# 坐标：端口 13330/13331（check-runtime，白名单内；任务书给的 13350/13351 被脚本白名单拒绝，见 evidence）、
#       13352（K13）、13353（check-isolated）、13350（F2 503 探针）。隔离根全部在 chk-f/iso 下。
set -uo pipefail
BASE=${CHK_F_BASE:-/home/xirizhi/work/tmp/2026-12-23/chk-f}
REPO=$BASE/dsh-plugins
EV=$BASE/out/check/evidence
HORON_REPO=${CHK_F_HORON_REPO:-/home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo}
F1A_VENV_SRC=${CHK_F_F1A_VENV:-/home/xirizhi/work/tmp/2026-12-23/iso-f1a/repro/venv}
PIN=3955928
mkdir -p "$EV" "$BASE/iso"
cd "$BASE" || exit 1

echo "== 0. 克隆与依赖 =="
if [ ! -d "$REPO/.git" ]; then
  git clone --quiet --branch refactor/harness --single-branch /home/xirizhi/Projects/dsh-plugins "$REPO"
fi
(cd "$REPO" && git checkout --quiet "$PIN" && git log --oneline -1 | tee "$EV/clone-head.txt")
if [ ! -d "$REPO/node_modules" ]; then
  (cd "$REPO" && pnpm install --frozen-lockfile --offline > "$EV/pnpm-install.log" 2>&1) || { echo "install 失败"; exit 1; }
fi
(cd "$REPO" && node tools/harness-manifest/assemble-horon.mjs --repo "$HORON_REPO" 2>&1 | tee "$EV/assemble-horon.log")

echo "== 1. 边界快照（前） =="
{ echo "== snapshot $(date -Is) =="; find /home/xirizhi/.dsh /home/xirizhi/.horon -maxdepth 3 -printf '%T@ %s %p\n' 2>/dev/null | sort -k3 | sha256sum; find /home/xirizhi/.dsh /home/xirizhi/.horon -maxdepth 3 2>/dev/null | wc -l; } | tee "$EV/home-snapshot-before.txt"
(cd /home/xirizhi/Projects/dsh-plugins && git rev-parse HEAD && git status --short | sha256sum) | tee "$EV/main-ws-before.txt"

echo "== 2. F1a：真实上游 + 代理矩阵探针 =="
mkdir -p "$BASE/iso/repro"
if [ ! -d "$BASE/iso/repro/venv" ]; then cp -a "$F1A_VENV_SRC" "$BASE/iso/repro/venv" || { echo "F1a venv 复制失败：$F1A_VENV_SRC"; exit 1; }; fi
CHK_F_REPO=$REPO CHK_F_HORON_REPO=$HORON_REPO CHK_F_PY=$BASE/iso/repro/venv/bin/python \
  CHK_F_ISO=$BASE/iso/probe-f1a CHK_F_EVIDENCE=$EV \
  node "$BASE/out/check/probe-f1a.mjs" 2>&1 | grep -aE "^(PASS|FAIL|==)" | tee "$EV/f1a-probe.log"

echo "== 3. F1a：check-runtime（白名单端口；先记录 13350 被拒） =="
(cd "$REPO" && RUNTIME_DRILL_ISO_ROOT=$BASE/iso/runtime RUNTIME_DRILL_K13_ISO_ROOT=$BASE/iso/k13 \
  node tools/release/check-runtime.mjs --port 13350 --k13-port 13351 2>&1 | tee "$EV/check-runtime-port13350-rejected.log")
(cd "$REPO" && RUNTIME_DRILL_ISO_ROOT=$BASE/iso/runtime RUNTIME_DRILL_K13_ISO_ROOT=$BASE/iso/k13 \
  node tools/release/check-runtime.mjs --port 13330 --k13-port 13331 > "$EV/check-runtime.log" 2>&1; echo "EXIT=$?" >> "$EV/check-runtime.log")
tail -4 "$EV/check-runtime.log"

echo "== 4. F1a：mod-memory:verify（422） =="
(cd "$REPO" && pnpm -s nx run mod-memory:verify --skip-nx-cache 2>&1 | grep -aE "^ℹ (tests|pass|fail)|Successfully ran|error TS" | tail -5; \
  node --test modules/memory/test 2>&1 | grep -aE "^ℹ (tests|pass|fail)" ) | tee "$EV/mod-memory-verify.log"

echo "== 5. F1b：结构与单测 =="
{
  echo "-- 唯一实现定义 --"
  (cd "$REPO" && grep -rnE "export (async )?function (readActiveModules|readRowActive|readRootActive|readModules|activePagesOf|fetchRegistryPayload)\b" libs/kernel/src packages/dsh-harness/src modules/shell/src)
  echo "-- 消费者 import --"
  (cd "$REPO" && grep -rn "from '@dsh-harness/kernel/browser'" packages/dsh-harness/src/client/entry modules/shell/src/client/cockpit)
  echo "-- 旧手写 active===true（除共享内核与宿主自检） --"
  (cd "$REPO" && grep -rn "active === true" packages/dsh-harness/src modules/shell/src libs/kernel/src | grep -v "harness-self-check" || true)
} | tee "$EV/f1b-structure.log"
(cd "$REPO" && {
  echo "=== kernel ==="; node --test libs/kernel/test/*.test.ts 2>&1 | grep -aE "^ℹ (tests|pass|fail)"
  echo "=== harness ==="; node --test tools/harness-manifest/test packages/dsh-harness/test 2>&1 | grep -aE "^ℹ (tests|pass|fail)"
  echo "=== shell ==="; node --test modules/shell/test 2>&1 | grep -aE "^ℹ (tests|pass|fail)"
  echo "=== credentials ==="; node --test modules/credentials/test 2>&1 | grep -aE "^ℹ (tests|pass|fail)"
}) | tee "$EV/package-tests.log"
CHK_F_REPO=$REPO node "$BASE/out/check/probe-dedupe.mjs" 2>&1 | tee "$EV/f1b-dedupe.log"

echo "== 6. F1b：反向红→绿 =="
{
  cd "$REPO"
  cp libs/kernel/src/registry-payload.ts "$BASE/iso/registry-payload.bak"
  python3 - <<'PY'
p='libs/kernel/src/registry-payload.ts'
s=open(p).read()
i=s.index('  const hasRawState =')
j=s.index("  return isRowActive({ disabled, fiber, options: candidate.options as LoaderRow['options'] })\n")+len("  return isRowActive({ disabled, fiber, options: candidate.options as LoaderRow['options'] })\n")
s=s[:i]+"  return candidate.active === true\n"+s[j:]
open(p,'w').write(s)
PY
  echo "== 反向 1：readRowActive -> active===true =="
  node --test libs/kernel/test/registry-payload.test.ts 2>&1 | grep -aE "^ℹ (tests|pass|fail)|^✖" | head -4
  node --test modules/shell/test 2>&1 | grep -aE "^ℹ (tests|pass|fail)" | head -3
  cp "$BASE/iso/registry-payload.bak" libs/kernel/src/registry-payload.ts
  echo "-- 还原 --"; node --test libs/kernel/test/registry-payload.test.ts 2>&1 | grep -aE "^ℹ (tests|pass|fail)"
  echo "== 反向 2：PAGE_REPLACES_SLOT_PRIORITY -1 -> 0 =="
  sed -i 's/export const PAGE_REPLACES_SLOT_PRIORITY = -1/export const PAGE_REPLACES_SLOT_PRIORITY = 0/' packages/dsh-harness/src/client/entry/apply.ts
  pnpm -s nx run dsh-harness:build --skip-nx-cache >/dev/null 2>&1
  node --test packages/dsh-harness/test/entry.test.mjs 2>&1 | grep -aE "^ℹ (tests|pass|fail)" | head -3
  node --test modules/shell/test/shell.cockpit.test.mjs 2>&1 | grep -aE "^ℹ (tests|pass|fail)" | head -3
  git checkout -- packages/dsh-harness/src/client/entry/apply.ts
  pnpm -s nx run dsh-harness:build --skip-nx-cache >/dev/null 2>&1
  echo "-- 还原 --"
  node --test packages/dsh-harness/test/entry.test.mjs 2>&1 | grep -aE "^ℹ (tests|pass|fail)"
  node --test modules/shell/test/shell.cockpit.test.mjs 2>&1 | grep -aE "^ℹ (tests|pass|fail)"
} 2>&1 | tee "$EV/f1b-reverse.log"
(cd "$REPO" && git checkout -- libs/kernel/src/registry-payload.ts packages/dsh-harness/src/client/entry/apply.ts 2>/dev/null || true)

echo "== 7. F2：结构 grep + 契约 =="
(cd "$REPO" && {
  echo "-- Object.assign(VaultSession.prototype --"; grep -rn "Object.assign(VaultSession.prototype" modules/credentials/src || echo "(none)"
  echo "-- this: any / : any in session*.ts --"; grep -rnE "this: any|declare [A-Za-z_\$]+: any|: any\b" modules/credentials/src/host/lib/session*.ts || echo "(none)"
  echo "-- any count per session file --"; grep -c "\bany\b" modules/credentials/src/host/lib/session*.ts
  echo "-- session-state.ts --"; ls modules/credentials/src/host/lib/session-state.ts 2>&1 || true
  echo "-- class --"; grep -n "class VaultSession" modules/credentials/src/host/lib/session.ts
  echo "-- identifiers vs 99e287f --"
  diff <(git grep -h -o -E "'/api/credentials-vaultwarden[^']*'|credentials-vaultwarden|\.credentials\.yaml|state\.json|VAULTWARDEN_[A-Z_]+" 99e287f -- modules/credentials/src | sort -u) \
       <(git grep -h -o -E "'/api/credentials-vaultwarden[^']*'|credentials-vaultwarden|\.credentials\.yaml|state\.json|VAULTWARDEN_[A-Z_]+" HEAD -- modules/credentials/src | sort -u) && echo "IDENTIFIERS IDENTICAL"
}) | tee "$EV/f2-structure.log"
(cd "$REPO" && node tools/contract-guard/check.mjs 2>&1 | tail -3) | tee "$EV/contract-guard.log"
(cd "$REPO" && node --test modules/credentials/test/session-contract.test.mjs modules/credentials/test/session.test.mjs modules/credentials/test/session-shape.test.mjs modules/credentials/test/conflict.test.mjs modules/credentials/test/migration.test.mjs modules/credentials/test/legacy.test.mjs modules/credentials/test/credentials.facade.test.mjs modules/credentials/test/mapping.test.mjs modules/credentials/test/provider.test.mjs modules/credentials/test/page-api.test.mjs 2>&1 | grep -aE "^ℹ (tests|pass|fail)") | tee "$EV/f2-tests.log"

echo "== 8. 隔离 DSH：K13（13352）/ check-isolated（13353）/ F2 503（13350） =="
(cd "$REPO/packages/dsh-harness" && K13_PORT=13352 K13_ISO_ROOT=$BASE/iso/k13-link pnpm exec playwright test > "$EV/k13.log" 2>&1; echo "EXIT=$?" >> "$EV/k13.log")
grep -aE "passed|failed|EXIT" "$EV/k13.log" | tail -3
(cd "$REPO" && HARNESS_CHECK_PORT=13353 HARNESS_CHECK_ISO_ROOT=$BASE/iso/check node tools/harness-manifest/check-isolated.mjs > "$EV/check-isolated.log" 2>&1; echo "EXIT=$?" >> "$EV/check-isolated.log")
grep -aE "结果：|隔离 DSH 验证通过|EXIT" "$EV/check-isolated.log" | tail -3
CHK_F_REPO=$REPO CHK_F_F2_ISO=$BASE/iso/k13-503 CHK_F_F2_PORT=13350 node "$BASE/out/check/probe-f2-503.mjs" > "$EV/f2-503-probe.log" 2>&1; echo "EXIT=$?" >> "$EV/f2-503-probe.log"
tail -3 "$EV/f2-503-probe.log"

echo "== 9. 门禁 =="
(cd "$REPO" && {
  echo "=== eslint ==="; pnpm exec eslint modules libs packages/dsh-harness; echo "eslint EXIT=$?"
  echo "=== design lint ==="; node tools/design/cli.mjs lint --all --fail 2>&1 | tail -2
  echo "=== design baseline ==="; node tools/design/cli.mjs baseline --check 2>&1 | tail -2
  echo "=== tokens ==="; node tools/design/tokens.mjs audit 2>&1 | tail -2
  echo "=== manifest:check ==="; pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache 2>&1 | tail -2
  echo "=== inventory:check ==="; node libs/dsh-api/scripts/inventory.mjs --check 2>&1 | tail -2
  echo "=== deps ==="; pnpm -s nx run workspace-tools:deps --skip-nx-cache 2>&1 | grep -aE "violations|Successfully"
}) | tee "$EV/gates-light.log"
(cd "$REPO" && pnpm run agent:verify > "$EV/agent-verify.log" 2>&1; echo "EXIT=$?" >> "$EV/agent-verify.log")
tail -20 "$EV/agent-verify.log"

echo "== 10. 边界快照（后）与清理 =="
{ echo "== snapshot $(date -Is) =="; find /home/xirizhi/.dsh /home/xirizhi/.horon -maxdepth 3 -printf '%T@ %s %p\n' 2>/dev/null | sort -k3 | sha256sum; find /home/xirizhi/.dsh /home/xirizhi/.horon -maxdepth 3 2>/dev/null | wc -l; } | tee "$EV/home-snapshot-after.txt"
(cd /home/xirizhi/Projects/dsh-plugins && git rev-parse HEAD && git status --short | sha256sum) | tee "$EV/main-ws-after.txt"
rm -rf "$BASE/iso"
ss -ltn | grep -E ':(1335[0-3]|1333[0-3]) ' || echo "no chk-f ports listening"
pgrep -af "chk-f|k13-503|playwright" | grep -v pgrep || echo "no chk-f processes"
echo "== done =="
