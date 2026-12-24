#!/usr/bin/env bash
# M3 R2+R3 检查子代理 · 从零重跑全部探测（在 r2 工作树上只读；所有写落在 chk-r2 下）。
# 用法：bash /home/xirizhi/work/tmp/2026-12-23/chk-r2/out/check/run-check.sh
# 预计 ~35 分钟（迁移演练 ~11m + 发布演练 ~10m + K13 两遍 ~4.5m + check-isolated ~4m + 其余 ~5m）。
set -u

CHK=/home/xirizhi/work/tmp/2026-12-23/chk-r2
OUT="$CHK/out/check"
EV="$OUT/evidence"
WT=/home/xirizhi/work/worktrees/dsh-plugins/r2
ISO_BASE="$CHK/iso"
DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js
COPY="$CHK/copy"

# 无条件钉住隔离目录；不是隔离目录就拒绝运行（绝不是 ~/.dsh / 用户的 HOME）。
export DSH_HOME="$ISO_BASE/dsh-home"
export HOME="$ISO_BASE/home"
case "$DSH_HOME" in /home/xirizhi/work/tmp/*) ;; *) echo "REFUSE: DSH_HOME 不是隔离目录：$DSH_HOME"; exit 1;; esac
case "$HOME" in /home/xirizhi/work/tmp/*) ;; *) echo "REFUSE: HOME 不是隔离目录：$HOME"; exit 1;; esac

mkdir -p "$ISO_BASE" "$EV"
: > "$EV/run-check-steps.log"
step() { echo "===== $* =====" | tee -a "$EV/run-check-steps.log"; }
note() { echo "$*" | tee -a "$EV/run-check-steps.log"; }

# 从零开始：删掉上一次的临时目录（保留 evidence）。
rm -rf "$ISO_BASE" "$COPY"
mkdir -p "$ISO_BASE"

EXIT_CODES=()
run_step() {
  local name="$1"; shift
  step "$name"
  local t0=$SECONDS
  "$@"
  local rc=$?
  EXIT_CODES+=("$name=$rc")
  echo "EXIT[$name]=$rc ($((SECONDS-t0))s)" | tee -a "$EV/run-check-steps.log"
  return 0
}

cleanup_iso() {
  rm -rf "$ISO_BASE" "$COPY"
}
trap 'cleanup_iso' EXIT

cd "$WT" || exit 1

# 1) 迁移演练（官方脚本，独立复跑；--keep-iso 便于下面两条独立探测）
run_step migration env \
  MIGRATION_DRILL_ISO_ROOT="$ISO_BASE/migration" MIGRATION_DRILL_PORT=13250 \
  node tools/release/check-migration.mjs --keep-iso > "$EV/migration.log" 2>&1

# 2) 独立反向：不复用 --reverse <key>；自己挪走 left-panel.json，HTTP 读 D1/D2/D3/D5
if [ -d "$ISO_BASE/migration/home" ]; then
  run_step independent-reverse env \
    DSH_HOME="$ISO_BASE/migration/home" HOME="$ISO_BASE/migration/home-user" \
    node "$OUT/reverse-d1.mjs" "$ISO_BASE/migration" > "$EV/independent-reverse.log" 2>&1
  # 3) 回退演练：remove dsh-harness → 装回旧八包 → 旧补丁 → 旧 DSH 起来、10 页、旧数据可读
  cp -a "$ISO_BASE/migration" "$ISO_BASE/rollback"
  run_step rollback env \
    DSH_HOME="$ISO_BASE/rollback/home" HOME="$ISO_BASE/rollback/home-user" \
    node "$OUT/rollback.mjs" "$ISO_BASE/rollback" > "$EV/rollback.log" 2>&1
else
  note "SKIP independent-reverse / rollback：迁移演练没有保留隔离目录（见 migration.log）"
fi

# 4) 发布演练（官方脚本，独立复跑；桩只在 127.0.0.1；走真实 dsh plugin add <url> + K13_PACKAGE_SOURCE=<url>）
run_step release-drill env \
  RELEASE_DRILL_ISO_ROOT="$ISO_BASE/release-drill" \
  RELEASE_DRILL_PORT_A1=13251 RELEASE_DRILL_PORT_A2=13252 RELEASE_DRILL_PORT_B=13253 \
  node tools/release/check-release-drill.mjs --keep-iso > "$EV/release-drill.log" 2>&1

# 5) K13 默认（17 passed；默认行为不变）
run_step k13-default bash -c "cd '$WT/packages/dsh-harness' && DSH_HOME='$ISO_BASE/k13-default/home' HOME='$ISO_BASE/k13-default/home-user' K13_ISO_ROOT='$ISO_BASE/k13-default' K13_PORT=13254 K13_DSH_BIN='$DSH_BIN' pnpm exec playwright test > '$EV/k13-default.log' 2>&1"

# 6) K13 用 K13_PACKAGE_SOURCE=<tarball>（tarball 分支；URL 分支由 release-drill 演练 A 覆盖）
if [ -f "$WT/build/release/dsh-harness-0.1.0.tgz" ]; then
  run_step k13-tarball bash -c "cd '$WT/packages/dsh-harness' && DSH_HOME='$ISO_BASE/k13-tarball/home' HOME='$ISO_BASE/k13-tarball/home-user' K13_ISO_ROOT='$ISO_BASE/k13-tarball' K13_PORT=13254 K13_DSH_BIN='$DSH_BIN' K13_PACKAGE_SOURCE='$WT/build/release/dsh-harness-0.1.0.tgz' pnpm exec playwright test > '$EV/k13-tarball-source.log' 2>&1"
else
  note "SKIP k13-tarball：没有 $WT/build/release/dsh-harness-0.1.0.tgz"
fi

# 7) check-isolated 60 PASS（端口 13255）
run_step check-isolated env \
  DSH_HOME="$ISO_BASE/iso-check/home" HOME="$ISO_BASE/iso-check/home-user" \
  HARNESS_CHECK_PORT=13255 HARNESS_CHECK_ISO_ROOT="$ISO_BASE/iso-check" \
  node tools/harness-manifest/check-isolated.mjs > "$EV/check-isolated.log" 2>&1

# 8) K13_PACKAGE_SOURCE 解析/校验（默认空、URL、非法路径拒绝）
run_step package-source-parse bash -c "cd '$WT/packages/dsh-harness' && DSH_HOME='$ISO_BASE/k13-default/home' HOME='$ISO_BASE/k13-default/home-user' node --input-type=module -e '
import { packageSource } from \"./tests/pages/start-dsh.mjs\"
const rows = []
for (const c of [{}, {K13_PACKAGE_SOURCE:\"\"}, {K13_PACKAGE_SOURCE:\"   \"}, {K13_PACKAGE_SOURCE:\"http://127.0.0.1:1/x.tgz\"}]) rows.push([JSON.stringify(c), JSON.stringify(packageSource(c))])
for (const c of [{K13_PACKAGE_SOURCE:\"relative.tgz\"}, {K13_PACKAGE_SOURCE:\"/tmp/does-not-exist-xyz.tgz\"}]) { try { packageSource(c); rows.push([JSON.stringify(c), \"NO THROW (BAD)\"]) } catch (e) { rows.push([JSON.stringify(c), \"throws: \"+e.message]) } }
for (const r of rows) console.log(r[0], \"=>\", r[1])
' > '$EV/package-source-parse.log' 2>&1"

# 9) mod-archify 时间敏感/偶发红：连续 3 次 fresh（--skip-nx-cache）
: > "$EV/archify-3x.log"
run_step archify-3x bash -c "cd '$WT' && export DSH_HOME='$ISO_BASE/gates-dsh-home' HOME='$ISO_BASE/gates-home' && for i in 1 2 3; do echo \"===== archify run \$i =====\" >> '$EV/archify-3x.log'; NX_SKIP_NX_CACHE=true pnpm -s nx run mod-archify:test --skip-nx-cache >> '$EV/archify-3x.log' 2>&1; echo \"RUN\$i EXIT=\$?\" >> '$EV/archify-3x.log'; done"

# 10) installFailureOf：副本里换回 9d790ad^ 的 updater.ts → 回归测试红；换回 HEAD → 绿；再数全套 50
run_step installFailureOf-reverse bash -c "
  set -u
  mkdir -p '$COPY' && rm -rf '$COPY'/* && (cd '$WT' && git archive HEAD | tar -x -C '$COPY') && ln -sfn '$WT/node_modules' '$COPY/node_modules'
  cd '$COPY'
  git -C '$WT' show 9d790ad^:modules/distribution/src/host/updater.ts > modules/distribution/src/host/updater.ts
  echo '=== REVERSE (9d790ad^ updater.ts) ==='
  node --test --test-name-pattern='installBundle 把拒绝折成结果' modules/distribution/test 2>&1 | grep -E '^ℹ (tests|pass|fail)|✖|✔ (updatePackage|modules|test)' 
  echo '=== GREEN (HEAD updater.ts) ==='
  git -C '$WT' show HEAD:modules/distribution/src/host/updater.ts > modules/distribution/src/host/updater.ts
  node --test --test-name-pattern='installBundle 把拒绝折成结果' modules/distribution/test 2>&1 | grep -E '^ℹ (tests|pass|fail)|✖|✔ (updatePackage|modules|test)'
  echo '=== worktree full distribution suite ==='
  cd '$WT' && node --test modules/distribution/test 2>&1 | grep -E '^ℹ (tests|pass|fail|skipped|todo)|✖'
  echo '=== skip/todo scan ==='
  grep -rnE '\\b(skip|todo|only)\\(' modules/distribution/test modules/distribution/src || echo 'no skip/todo/only'
" > "$EV/installFailureOf-reverse.log" 2>&1

# 11) 门禁（manifest:check / build / inventory / eslint / deps / 设计三件 / contract-guard 41-0 / tools:test / agent:verify 7-7 1199）
run_step gates bash "$OUT/gates.sh" > "$EV/gates-run.stdout" 2>&1

# 12) 全项目 verify 的观察（非基线 9 包；工作树目录名是 r2 时 devtools 用例红——预存问题，记进 CHECK）
run_step all-projects-verify env NODE_ENV=test NX_SKIP_NX_CACHE=true \
  pnpm -s nx run-many -t verify > "$EV/all-projects-verify.log" 2>&1

# ── 残留核对：端口 / 进程 / 临时目录 ──────────────────────────────────────────────────
step "residue"
RESIDUE_LOG="$EV/residue.log"
: > "$RESIDUE_LOG"
{
  echo "-- listeners on 13250..13255 --"
  for p in 13250 13251 13252 13253 13254 13255; do
    line=$(ss -ltnp 2>/dev/null | awk -v port=":$p" '$4 ~ port"$" {print}')
    echo "port $p: ${line:-free}"
    if [ -n "$line" ]; then
      pid=$(echo "$line" | sed -n 's/.*pid=\([0-9]*\).*/\1/p')
      if [ -n "$pid" ]; then
        cmd=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || echo '')
        case "$cmd" in
          *"$p"*"dsh"*|*"dsh"*"$p"*) echo "  killing our leftover pid=$pid ($cmd)"; kill -TERM "$pid" 2>/dev/null ;;
          *) echo "  NOT killing unknown listener pid=$pid ($cmd)" ;;
        esac
      fi
    fi
  done
  echo "-- our scripts/mock/dsh processes (chk-r2 in cmdline) --"
  pgrep -af "chk-r2" | grep -v "run-check.sh" | grep -v "pgrep" || echo "none"
  echo "-- mock-vaultwarden processes --"
  pgrep -af "mock-vaultwarden" || echo "none"
  echo "-- dsh web on drill ports --"
  pgrep -af "dsh/lib/bin.js web" | grep -E ":(1325[0-5])" || echo "none"
} | tee -a "$RESIDUE_LOG" >> "$EV/run-check-steps.log"
sleep 1
{
  echo "-- after cleanup of iso dirs --"
  ls -d "$ISO_BASE" 2>/dev/null || echo "iso dir removed"
  ls -d "$COPY" 2>/dev/null || echo "copy dir removed"
  echo "-- final listeners 13250..13255 --"
  for p in 13250 13251 13252 13253 13254 13255; do
    ss -ltnp 2>/dev/null | awk -v port=":$p" '$4 ~ port"$" {print "port '$p': "$0}'
  done
  echo "done"
} >> "$RESIDUE_LOG"

# 清理已留到最后（residue 先看再删）
cleanup_iso
trap - EXIT

# ── 汇总（解析每条日志的关键结果）────────────────────────────────────────────────────
step "SUMMARY"
{
  echo "-- step exit codes --"
  printf '%s\n' "${EXIT_CODES[@]}"
  echo "-- migration --"; tail -4 "$EV/migration.log"
  echo "-- independent-reverse --"; tail -4 "$EV/independent-reverse.log"
  echo "-- rollback --"; tail -3 "$EV/rollback.log"
  echo "-- release-drill --"; tail -4 "$EV/release-drill.log"
  echo "-- k13-default --"; grep -aE "passed|failed" "$EV/k13-default.log" | tail -2
  echo "-- k13-tarball --"; grep -aE "passed|failed" "$EV/k13-tarball-source.log" | tail -2
  echo "-- check-isolated --"; tail -3 "$EV/check-isolated.log"
  echo "-- package-source-parse --"; cat "$EV/package-source-parse.log"
  echo "-- archify-3x --"; grep -aE "RUN[0-9] EXIT|Tests  |failed" "$EV/archify-3x.log"
  echo "-- installFailureOf-reverse --"; cat "$EV/installFailureOf-reverse.log"
  echo "-- gates --"; grep -aE "^EXIT\[|摘要|package  |基线" "$EV/gates.log" | tail -25
  echo "-- all-projects-verify (非基线观察) --"; grep -aE "devtools|✖ 从 packages|Successfully ran|EXIT" "$EV/all-projects-verify.log" | tail -6
} | tee "$EV/run-check-summary.log" >> "$EV/run-check-steps.log"

echo "RUN-CHECK DONE（详细见 $EV/run-check-steps.log 与各日志）"
