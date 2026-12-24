#!/usr/bin/env bash
# N1 验收 5：用本机复现 verify.yml / release.yml 的关键步骤（GitHub runner 无法真跑）。
# 用法（在干净副本里跑）：ISO_NPM_GLOBAL=<隔离 npm prefix> bash docs/plan/worklog/n1/ci-simulate.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
ISO_NPM_GLOBAL="${ISO_NPM_GLOBAL:?需要 ISO_NPM_GLOBAL（隔离 npm --prefix 的根，含 bin/dsh）}"
DFROM_VERIFY="$(sed -n "s/^ *node-version: '\(.*\)'$/\1/p" "$ROOT/.github/workflows/verify.yml")"
DFROM_RELEASE="$(sed -n "s/^ *node-version: '\(.*\)'$/\1/p" "$ROOT/.github/workflows/release.yml")"
NVMRC="$(tr -d '[:space:]' < "$ROOT/.nvmrc")"
NODE_V="$(node -v)"
PNODE_V="$(pnpm exec node -v)"

echo "== 1. Node 版本（.nvmrc / 两个 workflow / node -v / pnpm exec node -v）"
echo ".nvmrc=$NVMRC verify.yml=$DFROM_VERIFY release.yml=$DFROM_RELEASE node -v=$NODE_V pnpm-exec-node=$PNODE_V"
test "$NVMRC" = "26.15.1"
test "$DFROM_VERIFY" = "26.15.1"
test "$DFROM_RELEASE" = "26.15.1"
test "$NODE_V" = "v26.15.1"
test "$PNODE_V" = "v26.15.1"

echo "== 2. workflow 里的 DSH 安装与 DSH_BIN 导出（与文件逐字核对）"
grep -q 'npm i -g @deepseek-ai/dsh@0.3.0-rc.1' "$ROOT/.github/workflows/verify.yml"
grep -q 'npm i -g @deepseek-ai/dsh@0.3.0-rc.1' "$ROOT/.github/workflows/release.yml"
grep -q 'DSH_BIN="$(command -v dsh)"' "$ROOT/.github/workflows/verify.yml"
grep -q 'DSH_BIN="$(command -v dsh)"' "$ROOT/.github/workflows/release.yml"
grep -q 'GITHUB_ENV' "$ROOT/.github/workflows/verify.yml"
grep -q 'GITHUB_ENV' "$ROOT/.github/workflows/release.yml"
echo "两个 workflow 都是 npm i -g @deepseek-ai/dsh@0.3.0-rc.1 + DSH_BIN=\$(command -v dsh) → \$GITHUB_ENV"

echo "== 3. 模拟 runner：隔离 npm prefix 里的锁定 DSH（等价于 CI 的 npm i -g）"
export PATH="$ISO_NPM_GLOBAL/bin:$PATH"
DSH_BIN="$(command -v dsh)"
export DSH_BIN
echo "DSH_BIN=$DSH_BIN -> $(readlink -f "$DSH_BIN")"
node -e "const p=require(process.argv[1]+'/package.json');console.log('DSH 版本', p.version); if(p.version!=='0.3.0-rc.1') process.exit(1)" \
  "$(npm root -g --prefix "$ISO_NPM_GLOBAL" 2>/dev/null || echo "$ISO_NPM_GLOBAL/lib/node_modules")/@deepseek-ai/dsh"

echo "== 4. 凭证自检用导出的 DSH_BIN 跑（缺依赖会明确失败的同一用例）"
node --test "$ROOT/modules/credentials/test/credentials.self-check.test.mjs" 2>&1 | grep -aE "^(ℹ (tests|pass|fail|skipped)|✔|✖)"

echo "== 5. workflow 的核心步骤：pnpm run verify（LANG=C.UTF-8，与 G3 复核环境一致）"
export LANG=C.UTF-8 LC_ALL=C.UTF-8 NODE_ENV=test NX_DAEMON=false
pnpm run verify
