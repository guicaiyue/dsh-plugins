#!/usr/bin/env bash
# CR1 检查：从零重跑全部探测（先删掉 chk-cr1 也能跑）。
#
# 规矩：本脚本只读开发工作树（不改一个字节）；所有临时产物写到隔离目录
# /home/xirizhi/work/tmp/2026-12-23/chk-cr1（可用 CHK_ROOT 覆盖，但必须在 /home/xirizhi/work/tmp 下）。
# DSH 用隔离 DSH_HOME/HOME + 端口 13225；结束前杀自己起的进程并删临时目录（KEEP=1 可保留证据）。
set -uo pipefail

CHECK_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$CHECK_DIR/../../../../.." && pwd)
CHK_ROOT=${CHK_ROOT:-/home/xirizhi/work/tmp/2026-12-23/chk-cr1}
case "$CHK_ROOT" in
  /home/xirizhi/work/tmp/*) ;;
  *) echo "REFUSE: CHK_ROOT 必须在 /home/xirizhi/work/tmp 下（实际 $CHK_ROOT）"; exit 2 ;;
esac
export DSH_HOME="$CHK_ROOT/iso/home"
export HOME="$CHK_ROOT/iso/user-home"
export CHK_ROOT CHK_REPO="$REPO" CHK_MUT="$CHK_ROOT/mut"
export DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js
umask 077

rm -rf "$CHK_ROOT"
mkdir -p "$CHK_ROOT/iso/home" "$CHK_ROOT/iso/user-home" "$CHK_ROOT/evidence" "$CHK_ROOT/pkg"
FAILED=0
GAPS=0
say() { printf '\n== %s\n' "$*"; }
ok() { printf '   PASS %s\n' "$*"; }
bad() { printf '   FAIL %s\n' "$*"; FAILED=$((FAILED + 1)); }
gap() { printf '   GAP  %s\n' "$*"; GAPS=$((GAPS + 1)); }
note() { printf '    .. %s\n' "$*"; }

# ── 0. 基线（只读开发工作树） ────────────────────────────────────────────────
say "0. 基线：模块测试 / 旧包测试 / 类型检查（只读，不改开发文件）"
node --test "$REPO/modules/credentials/test" > "$CHK_ROOT/evidence/mod-test.log.txt" 2>&1
MOD_EXIT=$?
MOD_COUNTS=$(grep -E '^ℹ (tests|pass|fail|skipped|todo)' "$CHK_ROOT/evidence/mod-test.log.txt" | tr '\n' ' ')
[ "$MOD_EXIT" -eq 0 ] && ok "mod-credentials 测试：$MOD_COUNTS" || bad "mod-credentials 测试 exit=$MOD_EXIT：$MOD_COUNTS"

(cd "$REPO/packages/dsh-credentials-vaultwarden" && node --test test > "$CHK_ROOT/evidence/old-test.log.txt" 2>&1)
OLD_EXIT=$?
OLD_COUNTS=$(grep -E '^ℹ (tests|pass|fail|skipped|todo)' "$CHK_ROOT/evidence/old-test.log.txt" | tr '\n' ' ')
[ "$OLD_EXIT" -eq 0 ] && ok "旧包 dsh-credentials-vaultwarden 测试：$OLD_COUNTS" || bad "旧包测试 exit=$OLD_EXIT：$OLD_COUNTS"

"$REPO/node_modules/.bin/tsc" -p "$REPO/modules/credentials/tsconfig.json" > "$CHK_ROOT/evidence/tsc.log.txt" 2>&1
TSC_EXIT=$?
[ "$TSC_EXIT" -eq 0 ] && ok "tsc -p modules/credentials/tsconfig.json exit=0" || bad "tsc exit=$TSC_EXIT（$(tail -3 "$CHK_ROOT/evidence/tsc.log.txt" | tr '\n' ' ')）"

say "0b. 门禁事实记录"
SELF_PKG=$(node -e "const {createRequire}=require('module'); const req=createRequire('$REPO/modules/credentials/test/credentials.self-check.test.mjs'); const p=req.resolve('@deepseek-ai/dsh-credentials/package.json'); console.log(p); console.log(require(p).version)" 2>/dev/null)
REPO_VERSION=$(printf '%s\n' "$SELF_PKG" | tail -1)
DSH_VERSION=$(node -e "console.log(require('/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-credentials/package.json').version)" 2>/dev/null)
note "自检读到的 @deepseek-ai/dsh-credentials：version=$REPO_VERSION（$REPO/node_modules）"
note "DSH 运行时自带的 @deepseek-ai/dsh-credentials：version=$DSH_VERSION"
[ "$REPO_VERSION" = "$DSH_VERSION" ] && ok "自检读的是 DSH 运行时那一份声明" || gap "自检读的不是 DSH 运行时那一份声明（$REPO_VERSION ≠ $DSH_VERSION）"
SESSION_LINES=$(wc -l < "$REPO/modules/credentials/src/host/lib/session.ts")
PROVIDER_LINES=$(wc -l < "$REPO/modules/credentials/src/host/lib/provider.ts")
note "session.ts 行数：$SESSION_LINES（CR1 任务书要求单文件 ≤ 400）"
note "provider.ts 行数：$PROVIDER_LINES（同上）"
([ "$SESSION_LINES" -le 400 ] && [ "$PROVIDER_LINES" -le 400 ]) && ok "宿主单文件都 ≤ 400 行" || gap "宿主单文件超过 400 行：session.ts=$SESSION_LINES provider.ts=$PROVIDER_LINES（任务书 CR1「单文件 ≤ 400 行」）"
ISO_ASSERT=$(grep -c 'did not activate' "$REPO/tools/harness-manifest/check-isolated.mjs")
note "check-isolated.mjs 是否断言启动日志无 did not activate：$ISO_ASSERT 处"
[ "$ISO_ASSERT" -gt 0 ] && ok "check-isolated 会检查启动日志里的 did not activate" || gap "check-isolated 不检查启动日志：默认装配的 credentials 服务冲突（did not activate）不会被这道门禁发现"
CG_OLD=$(grep -c 'dsh-credentials-vaultwarden/lib/' "$REPO/tools/contract-guard/identifiers.json")
note "契约守卫里仍指向旧包的 credentials 标识：$CG_OLD 行"
[ "$CG_OLD" -eq 0 ] && ok "契约守卫的 credentials 标识已迁到模块" || gap "契约守卫还有 $CG_OLD 行 credentials 标识 source 指旧包（CR2 删旧包前必须改到 modules/credentials/src/host/lib/{http,config}.ts）"

# ── 1. 构建一份 dsh-harness（在副本里构建，不写开发工作树） ──────────────────
say "1. 在 chk-cr1 副本里构建 dsh-harness（源 = 当前工作树）"
BR="$CHK_ROOT/buildroot"
mkdir -p "$BR/packages/dsh-harness"
cp -a "$REPO/tools" "$BR/tools"
cp -a "$REPO/modules" "$BR/modules"
cp -a "$REPO/libs" "$BR/libs"
cp -a "$REPO/package.json" "$REPO/tsconfig.base.json" "$REPO/tsconfig.harness.json" "$BR/" 2>/dev/null
cp -a "$REPO/pnpm-workspace.yaml" "$BR/" 2>/dev/null
tar -C "$REPO/packages/dsh-harness" --exclude=lib --exclude=dist --exclude=node_modules -cf - . | tar -C "$BR/packages/dsh-harness" -xf -
ln -sfn "$REPO/node_modules" "$BR/node_modules"
(cd "$BR" && node tools/harness-manifest/build.mjs > "$CHK_ROOT/evidence/build.log.txt" 2>&1)
BUILD_EXIT=$?
[ "$BUILD_EXIT" -eq 0 ] && ok "harness build exit=0：$(tail -1 "$CHK_ROOT/evidence/build.log.txt")" || bad "harness build exit=$BUILD_EXIT"
cp -a "$BR/packages/dsh-harness" "$CHK_ROOT/pkg/dsh-harness"
cp -a "$CHECK_DIR/probe" "$CHK_ROOT/probe"
ln -sfn "$REPO/node_modules" "$CHK_ROOT/node_modules"

# ── 2. 旧包 ↔ 新模块行为对拍 ─────────────────────────────────────────────────
say "2. 旧包 lib/*.js ↔ modules/credentials/src/host/lib/*.ts 逐项对拍"
node "$CHECK_DIR/diff-equiv.mjs" > "$CHK_ROOT/evidence/diff-equiv.out" 2>&1
DIFF_EXIT=$?
[ "$DIFF_EXIT" -eq 0 ] && ok "$(grep '^SUMMARY' "$CHK_ROOT/evidence/diff-equiv.out" | tail -1)" || bad "对拍有不一致（见 evidence/diff-equiv.out）"
grep '^SUMMARY' "$CHK_ROOT/evidence/diff-equiv.out" | sed 's/^/    .. /'

# ── 3. 反向验证（在副本里改坏，不碰开发源码） ─────────────────────────────────
say "3. 反向验证：副本里改坏门面/后端/自检，测试必须变红；还原后变绿"
mkdir -p "$CHK_ROOT/mut/modules" "$CHK_ROOT/mut/packages/dsh-harness/src/generated"
cp -a "$REPO/modules/credentials" "$CHK_ROOT/mut/modules/credentials"
cp -a "$REPO/packages/dsh-harness/cordis.patch.yml" "$CHK_ROOT/mut/packages/dsh-harness/cordis.patch.yml"
cp -a "$REPO/packages/dsh-harness/package.json" "$CHK_ROOT/mut/packages/dsh-harness/package.json"
cp -a "$REPO/packages/dsh-harness/src/generated/modules.ts" "$CHK_ROOT/mut/packages/dsh-harness/src/generated/modules.ts"
ln -sfn "$REPO/node_modules" "$CHK_ROOT/mut/node_modules"
node "$CHECK_DIR/reverse.mjs" > "$CHK_ROOT/evidence/reverse.out" 2>&1
REV_EXIT=$?
[ "$REV_EXIT" -eq 0 ] && ok "$(grep '^SUMMARY' "$CHK_ROOT/evidence/reverse.out" | tail -1)" || bad "反向验证失败（见 evidence/reverse.out）"
grep -E '^   (PASS|FAIL|GAP)|^    \.\.' "$CHK_ROOT/evidence/reverse.out" | sed 's/^/    /'

# ── 4. 隔离 DSH 实测（端口 13225） ───────────────────────────────────────────
say "4. 隔离 DSH 实测（端口 13225；DSH_HOME=$DSH_HOME）"
node "$CHECK_DIR/dsh-probe.mjs" > "$CHK_ROOT/evidence/dsh-probe.out" 2>&1
DSH_EXIT=$?
[ "$DSH_EXIT" -eq 0 ] && ok "$(grep '^SUMMARY' "$CHK_ROOT/evidence/dsh-probe.out" | tail -1)" || bad "隔离 DSH 实测失败（见 evidence/dsh-probe.out）"
grep -E '^   (PASS|FAIL|GAP)|^    \.\.' "$CHK_ROOT/evidence/dsh-probe.out" | sed 's/^/    /'
DSH_GAPS=$(grep -c '^   GAP' "$CHK_ROOT/evidence/dsh-probe.out" || true)
GAPS=$((GAPS + ${DSH_GAPS:-0}))

# ── 5. 收尾 ──────────────────────────────────────────────────────────────────
say "5. 收尾"
if ss -ltn 2>/dev/null | grep -q ':13225 '; then bad "端口 13225 仍被占用"; else ok "端口 13225 已释放"; fi
LEFTOVER=$(pgrep -af "dsh/lib/bin.js web" | grep "port 13225" | grep -v pgrep || true)
[ -z "$LEFTOVER" ] && ok "没有本次检查的残留 DSH 进程" || bad "残留进程：$LEFTOVER"
mkdir -p "$CHECK_DIR/evidence"
cp -a "$CHK_ROOT/evidence/." "$CHECK_DIR/evidence/" 2>/dev/null || true
if [ "${KEEP:-0}" = "1" ]; then
  note "KEEP=1：保留 $CHK_ROOT 供人工查看（证据已抄到 check/evidence/）"
else
  rm -rf "$CHK_ROOT"
  note "已删除临时目录 $CHK_ROOT（KEEP=1 可保留；证据已抄到 check/evidence/）"
fi

say "结果"
echo "CHECK: $FAILED 项失败 / $GAPS 项限定（GAP）"
if [ "$FAILED" -eq 0 ]; then
  echo "CHECK: 没有硬失败；GAP 见上（是真实缺陷或限定条件，不是检查脚本出错）"
  exit 0
fi
echo "CHECK: $FAILED 项失败（检查脚本自身或被测硬失败）"
exit 1
