#!/usr/bin/env bash
# K10 检查：从零重跑全部探测。
# 只读工作树；需要改动的地方全部在临时副本里做，结束时删除临时目录。
# 用法：bash check/run-check.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
TMP="${CHK_K10_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-k10/run}"

echo "== worktree: $ROOT"
echo "== temp copy: $TMP"
rm -rf "$TMP"
mkdir -p "$TMP/copy/tools" "$TMP/copy/docs"
cp -a "$ROOT/packages" "$TMP/copy/packages"
cp -a "$ROOT/tools/contract-guard" "$TMP/copy/tools/contract-guard"
cp -a "$ROOT/docs/contracts" "$TMP/copy/docs/contracts"
trap 'rm -rf "$TMP"' EXIT

echo
echo '### 0. 基线：check.mjs / report.mjs --check / nx verify（工作树，只读）'
( cd "$ROOT" && node tools/contract-guard/check.mjs )
( cd "$ROOT" && node tools/contract-guard/report.mjs --check )
( cd "$ROOT" && pnpm -s nx run contract-guard:verify )

echo
echo '### 1. 逐条核对声明源码行（48/48）'
node "$HERE/verify-sources.mjs" "$ROOT"

echo
echo '### 2. 数字口径与报告条数'
node "$HERE/probe-counts.mjs" "$ROOT"

echo
echo '### 3. 漏项搜索（源码全量扫，含移动插件分组）'
node "$HERE/probe-gaps.mjs" "$ROOT"

echo
echo '### 4. 反向验证 / 分类 / 守卫强度（副本）'
node "$HERE/probe-copy.mjs" "$TMP/copy" "$ROOT"

echo
echo '### 5. 扫描根 modules/libs（副本）'
node "$HERE/probe-scanroots.mjs" "$TMP/copy"

echo
echo '### 6. 报告一致性（副本）'
node "$HERE/probe-report.mjs" "$TMP/copy" "$ROOT"

echo
echo 'ALL K10 PROBES DONE'
