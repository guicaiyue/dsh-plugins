#!/usr/bin/env bash
# DS1 检查 · 一键重跑全部探测（从零可跑：先删掉自己的临时目录也能跑）
# 只读被检查工作树；所有临时文件在 /home/xirizhi/work/tmp/2026-12-23/chk-ds1/ 下；
# 隔离 DSH 用端口 13210 + 隔离目录 chk-ds1/iso*/home，脚本里无条件钉住 DSH_HOME。
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE" && git rev-parse --show-toplevel)
TMP=${CHK_TMP:-/home/xirizhi/work/tmp/2026-12-23/chk-ds1}
EVID="$HERE/evidence"
export DS1_REPO="$REPO" CHK_TMP="$TMP"
mkdir -p "$TMP" "$EVID"
LOG="$HERE/last-run.txt"
: > "$LOG"
say() { echo "$@" | tee -a "$LOG"; }

say "DS1 检查 · run-check.sh"
say "repo=$REPO  tmp=$TMP  $(date -Is)"
say ""

# 端口预检：13210 必须空着（不杀别人的进程）
if ss -ltnp 2>/dev/null | grep -q ':13210 '; then
  say "FAIL 端口 13210 已被占用，拒绝运行（不杀别人的进程）："
  ss -ltnp 2>/dev/null | grep ':13210 ' | tee -a "$LOG"
  exit 1
fi

fail=0
step() {
  local name="$1"; shift
  say "==================== $name"
  "$@" 2>&1 | tee -a "$LOG"
  local code=${PIPESTATUS[0]}
  say "---- $name exit=$code"
  [ $code -eq 0 ] || fail=1
}

step "probe1 只做自更新" node "$HERE/probe1-self-only.mjs"
step "probe2 假 Release（检查+更新，经真实 HTTP handler）" node "$HERE/probe2-fake-release.mjs"
step "probe3 反向验证（我自己重做的 4 组红→绿）" bash "$HERE/probe3-reverse.sh"
step "probe4 地界/旧包未动/契约守卫/清单/测试" bash "$HERE/probe4-territory.sh"
step "probe5 隔离 DSH（13210，只装 dsh-harness）" node "$HERE/probe5-dsh.mjs"
step "probe6 locale 注册与共享块实验" bash "$HERE/probe6-locale.sh"
step "probe7 真 DSH 更新动作（真 pluginManager.installBundle）" node "$HERE/probe7-real-update.mjs"
step "probe8 合并态（refactor/harness）复跑" bash "$HERE/probe8-merged.sh"

# 收集证据文件
for f in iso-evidence.txt iso-evidence-sharedchunk.txt real-update-evidence.txt probe6-locale.txt probe6-run-a.txt probe6-bundle-a.txt probe6-entry-a.txt probe3-run.txt; do
  [ -f "$TMP/$f" ] && cp "$TMP/$f" "$EVID/$f"
done

# 清理自己的临时目录与进程
say ""
say "==================== 清理"
rm -rf "$TMP"
say "已删除临时目录：$TMP"
sleep 1
LEFT_PORT=$(ss -ltnp 2>/dev/null | grep ':13210 ' || true)
say "端口 13210 监听：${LEFT_PORT:-空}"
[ -z "$LEFT_PORT" ] || fail=1
LEFT_PROC=$(pgrep -af 'chk-ds1/(iso|iso-real)|probe5-dsh|probe7-real-update' | grep -v 'pgrep\|run-check' || true)
say "残留进程：${LEFT_PROC:-无}"
[ -z "$LEFT_PROC" ] || fail=1

say ""
say "run-check 总结：$([ $fail -eq 0 ] && echo 'ALL PASS' || echo 'FAILED')"
exit $fail
