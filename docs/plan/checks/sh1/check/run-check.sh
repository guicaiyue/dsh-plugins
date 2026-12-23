#!/usr/bin/env bash
# SH1（外壳 · 设计系统）检查复跑脚本。
#
# 用法：
#   bash docs/plan/checks/sh1/check/run-check.sh
#   KEEP=1 bash ...        # 保留副本/隔离 DSH 目录（默认只删 copy/installed/iso，留 logs 与 artifacts）
#   SKIP_DSH=1 bash ...    # 只跑静态 + 门禁 + 反向验证，不起 DSH（省端口与 ~30 秒）
#
# 安全约束（本脚本自己守着）：
#   - 工作树 /home/xirizhi/work/worktrees/dsh-plugins/sh1 只读；改坏文件的反向验证全部在 $CHK/copy 副本里做。
#   - 起 DSH 只用端口 13192、DSH_HOME=$CHK/iso/home、HOME=$CHK/iso/home-user，并核对 DSH 进程
#     /proc/<pid>/environ 里确实是隔离目录；端口被占就直接退出，不抢别人的。
#   - 不读写 ~/.dsh、不碰 13080/:3080、不 push、不全局安装；停进程只按 ps 里的精确 cmdline 找自己的。
#   - 结束（含出错）时停掉自己起的 DSH；KEEP=0 时删掉 copy/installed/iso。
set -uo pipefail

WORKTREE=${WORKTREE:-/home/xirizhi/work/worktrees/dsh-plugins/sh1}
CHK=${CHK:-/home/xirizhi/work/tmp/2026-12-23/chk-sh1}
CHECK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DSH_BIN=${DSH_BIN:-/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js}
PORT=13192
HOST=127.0.0.1
ISO_HOME="$CHK/iso/home"
ISO_USER_HOME="$CHK/iso/home-user"
COPY="$CHK/copy"
BACKUP="$CHK/backup"
LOG="$CHK/logs"
ART="$CHK/artifacts"
KEEP=${KEEP:-0}
SKIP_DSH=${SKIP_DSH:-0}
BASE_COMMIT=f843ff6

export CHK_WORKTREE="$WORKTREE"
export NX_DAEMON=false
unset FORCE_COLOR || true
export NO_COLOR=1
export CI=1
case "${TMPDIR:-}" in
  "$HOME"/*) export TMPDIR=/tmp ;;
esac

FAIL=0
LAST_LOG=""
DSH_URL=""
pass() { printf 'PASS  %s\n' "$*"; }
fail() { printf 'FAIL  %s\n' "$*"; FAIL=$((FAIL + 1)); }
strip_ansi() { sed -e $'s/\x1b\\[[0-9;]*m//g'; }

# run_expect <name> <expect-exit> <cmd...>
run_expect() {
  local name="$1" expect="$2"; shift 2
  local logfile="$LOG/$(printf '%s' "$name" | tr -c 'A-Za-z0-9._-' '_').log"
  "$@" >"$logfile" 2>&1
  local st=$?
  if [ "$st" -eq "$expect" ]; then
    pass "$name — exit=$st（期望 $expect）"
  else
    fail "$name — exit=$st（期望 $expect）"
    strip_ansi <"$logfile" | tail -25 | sed 's/^/      /'
  fi
  LAST_LOG="$logfile"
}

# grep_log <name> <regex>
grep_log() {
  local name="$1" pattern="$2"
  if strip_ansi <"$LAST_LOG" | grep -qE -- "$pattern"; then
    pass "$name（输出含 /$pattern/）"
  else
    fail "$name（输出不含 /$pattern/）"
    strip_ansi <"$LAST_LOG" | tail -15 | sed 's/^/      /'
  fi
}

# assert_json <name> <file> <js expr over d>
assert_json() {
  local name="$1" file="$2" expr="$3"
  if node -e "const d=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); if(!($expr)) process.exit(1)" "$file" 2>/dev/null; then
    pass "$name"
  else
    fail "$name"
    head -c 400 "$file" 2>/dev/null | sed 's/^/      /'
  fi
}

# ── 隔离 DSH 的启停（只认 --port 13192） ────────────────────────────────────────
assert_isolated() {
  [ "$ISO_HOME" = "$CHK/iso/home" ] || { echo "refuse: ISO_HOME=[$ISO_HOME] 不是隔离目录" >&2; exit 9; }
  [ "$ISO_HOME" != "/home/xirizhi/.dsh" ] || { echo 'refuse: 不许用 ~/.dsh' >&2; exit 9; }
}

start_dsh() { # <log prefix> [patch file]
  local log="$LOG/$1.log"
  : >"$log"
  local patch_args=()
  if [ -n "${2:-}" ]; then patch_args=(--patch "$2"); fi
  env DSH_HOME="$ISO_HOME" HOME="$ISO_USER_HOME" setsid node "$DSH_BIN" web "${patch_args[@]}" \
    --no-open --host "$HOST" --port "$PORT" --trusted-host "$HOST:$PORT" >>"$log" 2>&1 &
  local pid=$!
  echo "$pid" >"$CHK/dsh.pid"
  DSH_URL=""
  local i
  for i in $(seq 1 60); do
    DSH_URL=$(grep -o "http://$HOST:$PORT/?token=[A-Za-z0-9_-]*" "$log" 2>/dev/null | head -1)
    [ -n "$DSH_URL" ] && break
    sleep 1
  done
  if [ -z "$DSH_URL" ]; then
    echo "  DSH 没在 60s 内打印带 token 的地址；日志末尾：" >&2
    tail -20 "$log" | sed 's/^/      /' >&2
    return 1
  fi
  local proc_home
  proc_home=$(tr '\0' '\n' <"/proc/$pid/environ" 2>/dev/null | sed -n 's/^DSH_HOME=//p')
  if [ "$proc_home" != "$ISO_HOME" ]; then
    echo "  DSH 进程自己的 DSH_HOME=[$proc_home]，不是隔离目录" >&2
    return 1
  fi
  pass "DSH 已启动（$HOST:$PORT，/proc/$pid/environ 的 DSH_HOME 已核对）"
  return 0
}

stop_dsh() {
  local pids pid pgid i
  pids=$(ps -eo pid=,cmd= | awk '/dsh\/lib\/bin\.js web/ && /--port 13192/ && !/awk/ {print $1}')
  for pid in $pids; do
    pgid=$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' ')
    if [ -n "$pgid" ]; then kill -TERM -"$pgid" 2>/dev/null || true; fi
  done
  for i in $(seq 1 50); do
    ss -ltnp 2>/dev/null | grep -q ":$PORT " || return 0
    sleep 0.2
  done
  echo "  stop_dsh: 端口 $PORT 仍被占用" >&2
  return 1
}

cleanup() {
  stop_dsh >/dev/null 2>&1 || true
  if [ "$KEEP" = "0" ]; then
    rm -rf "$CHK/iso" "$CHK/installed" "$CHK/copy" "$CHK/backup"
  fi
}
trap cleanup EXIT INT TERM

echo "== SH1 检查复跑 =="
echo "工作树：$WORKTREE"
echo "临时根：$CHK（先删掉重来）"
[ -f "$DSH_BIN" ] || { echo "找不到 DSH_BIN：$DSH_BIN" >&2; exit 9; }
case "$CHK" in
  /home/xirizhi/work/tmp/2026-12-23/chk-sh1*) ;;
  *) echo "refuse: CHK=[$CHK] 不在 /home/xirizhi/work/tmp/2026-12-23/chk-sh1 下；这个脚本会 rm -rf \$CHK" >&2; exit 9 ;;
esac
[ -x /usr/bin/google-chrome-stable ] || { echo "找不到 /usr/bin/google-chrome-stable（DSH 页面探测要它）" >&2; exit 9; }

rm -rf "$CHK"
mkdir -p "$LOG" "$ART" "$BACKUP" "$COPY"

# ── 1. 地界 + 搬迁保真 + 静态一致性 ───────────────────────────────────────────
echo
echo "== 1. 地界 / 搬迁保真 / 静态一致性 =="
cd "$WORKTREE" || exit 9

run_expect "git status 干净（除本检查目录 docs/plan/checks/sh1）" 0 bash -c \
  'test -z "$(git status --porcelain -- . ":(exclude)docs/plan/checks/sh1")"'
run_expect "旧包 / 锁文件 / 工具 / 基线与测试断言都未被 SH1 改" 0 bash -c \
  'test -z "$(git diff --stat '"$BASE_COMMIT"'..69536a8 -- packages/dsh-design-system pnpm-lock.yaml tools/generators tools/baseline packages/dsh-harness/test/kernel.test.mjs tools/harness-manifest/test/bundle.test.mjs tools/design design tools/contract-guard packages/dsh-harness/tests/pages/baseline.json)"'
run_expect "cordis.patch.yml 与 package.json 未被 SH1 改（shell 行 id/name 没变）" 0 bash -c \
  'test -z "$(git diff --stat '"$BASE_COMMIT"'..69536a8 -- packages/dsh-harness/cordis.patch.yml packages/dsh-harness/package.json)"'
run_expect "三个提交都在 HEAD 祖先里（149b125 / dbcfa02 / 69536a8）" 0 bash -c \
  'git merge-base --is-ancestor 149b125 HEAD && git merge-base --is-ancestor dbcfa02 HEAD && git merge-base --is-ancestor 69536a8 HEAD'
run_expect "搬迁保真（旧包生成物 ≡ libs/ui 生成物）" 0 node "$CHECK_DIR/compare-fidelity.mjs"
run_expect "静态一致性（module.json / baseline / identifiers / 装配 / schema）" 0 node "$CHECK_DIR/consistency.mjs"

# ── 2. 工作树门禁（只读） ─────────────────────────────────────────────────────
echo
echo "== 2. 工作树门禁 =="
run_expect "ui:verify（13 条）" 0 pnpm -s nx run ui:verify --skip-nx-cache
grep_log "ui:verify tests 13" 'tests 13'
grep_log "ui:verify fail 0" 'fail 0'
grep_log "ui:verify skipped 0" 'skipped 0'

run_expect "mod-shell:verify（15 条）" 0 pnpm -s nx run mod-shell:verify --skip-nx-cache
grep_log "mod-shell tests 15" 'tests 15'
grep_log "mod-shell fail 0" 'fail 0'

run_expect "dsh-harness:manifest:check" 0 pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache
grep_log "manifest:check ok" 'harness-manifest:check ok'

run_expect "dsh-harness:build" 0 pnpm -s nx run dsh-harness:build --skip-nx-cache
grep_log "build 产物说明含块名" 'client\.DesignSystemPage\.js'
grep_log "build 报 require.async 2 处" 'require\.async 2 处'
run_expect "dist 块 / require.async / shell.js 可加载" 0 node "$CHECK_DIR/artifacts-check.mjs"

run_expect "eslint modules libs/ui" 0 pnpm exec eslint modules libs/ui
run_expect "workspace-tools:boundaries" 0 pnpm -s nx run workspace-tools:boundaries --skip-nx-cache
run_expect "workspace-tools:deps" 0 pnpm -s nx run workspace-tools:deps --skip-nx-cache
grep_log "deps 无违规" 'no dependency violations found'

run_expect "tokens audit（绿）" 0 node tools/design/tokens.mjs audit
grep_log "tokens audit 通过" 'Token 审计通过'

run_expect "lint:design（wp/sh1 上因 legacy entry.tsx 为红）" 1 pnpm -s run lint:design
grep_log "lint:design 违规在 entry.tsx" 'packages/dsh-harness/src/client/entry\.tsx'
grep_log "lint:design 较基线新增 2 条" '较基线新增 2 条'
if strip_ansi <"$LAST_LOG" | grep -qE '"(libs/ui|modules)/'; then
  fail "lint:design 出现 libs/ui 或 modules 文件违规（SH1 引入）"
else
  pass "lint:design 没有 libs/ui 或 modules 文件违规"
fi

run_expect "baseline --check（wp/sh1 上因 legacy entry.tsx 为红）" 1 node tools/design/cli.mjs baseline --check
grep_log "baseline 增量 = entry.tsx 的 2 条" 'packages/dsh-harness no-inline-style-literal: 0 → 2'

run_expect "dsh-design-system:verify（旧包 14 条，未动）" 0 pnpm -s nx run dsh-design-system:verify --skip-nx-cache
grep_log "旧设计包 tests 14" 'tests 14'

run_expect "dsh-harness:verify（wp/sh1 上 14/15 + inventory 漂移；集成分支已修）" 1 pnpm -s nx run dsh-harness:verify --skip-nx-cache
grep_log "dsh-harness:verify 红在 bundle 断言" '每个页面各占一个按需块'
grep_log "dsh-api 接口清单行号漂移" 'inventory:check FAILED'

# ── 3. 反向验证（全部在副本里） ───────────────────────────────────────────────
echo
echo "== 3. 反向验证（副本 $COPY） =="
echo "  建副本（不含 node_modules，软链回工作树）…"
tar -C "$WORKTREE" --exclude=.git --exclude=.nx --exclude=node_modules -cf - . | tar -C "$COPY" -xf - || { echo "建副本失败" >&2; exit 9; }
ln -s "$WORKTREE/node_modules" "$COPY/node_modules"
cd "$COPY" || exit 9

# 3.1 改坏一个设计令牌（不重生成）
cp libs/ui/design/designs/stone.json "$BACKUP/stone.json"
python3 - <<'PY'
p='libs/ui/design/designs/stone.json'
s=open(p).read(); s=s.replace('"bg": "#fcfcfb"','"bg": "#fcfcfc"',1); open(p,'w').write(s)
PY
run_expect "反向 A1：改坏 stone.token（不重生成）→ build --check 红" 1 node libs/ui/scripts/build.mjs --check
run_expect "反向 A2：改坏 token → data.test 红" 1 node --test libs/ui/test/data.test.ts
grep_log "反向 A2 失败 4 条" 'fail 4'
cp "$BACKUP/stone.json" libs/ui/design/designs/stone.json
run_expect "反向 A3：还原 → build --check 绿" 0 node libs/ui/scripts/build.mjs --check
run_expect "反向 A4：还原 → data.test 绿" 0 node --test libs/ui/test/data.test.ts
grep_log "反向 A4 7/7" 'tests 7'

# 3.2 改坏页面 key（不重生成）
cp modules/shell/module.json "$BACKUP/module.json"
python3 - <<'PY'
p='modules/shell/module.json'
s=open(p).read(); s=s.replace('"key": "design-system"','"key": "design-system-broken"',1); open(p,'w').write(s)
PY
run_expect "反向 B1：改坏页面 key（不重生成）→ manifest:check 红" 1 node tools/harness-manifest/generate.mjs --check
run_expect "反向 B2：改坏页面 key → mod-shell 测试红" 1 node --test modules/shell/test
grep_log "反向 B2 失败 2 条" 'fail 2'
cp "$BACKUP/module.json" modules/shell/module.json
run_expect "反向 B3：还原 → manifest:check 绿" 0 node tools/harness-manifest/generate.mjs --check
run_expect "反向 B4：还原 → mod-shell 测试绿（15）" 0 node --test modules/shell/test
grep_log "反向 B4 15 条" 'tests 15'

# 3.3 改坏 dist 块 → 证明页面测试跑的是构建产物，不是源码
cp packages/dsh-harness/dist/client.DesignSystemPage.js "$BACKUP/client.DesignSystemPage.js"
python3 - <<'PY'
p='packages/dsh-harness/dist/client.DesignSystemPage.js'
s=open(p).read(); s=s.replace('data-harness-page": "shell:design-system"','data-harness-page": "shell:broken"',1); open(p,'w').write(s)
PY
run_expect "反向 C1：改坏 dist 块 → 页面测试红（证明跑产物）" 1 node --test modules/shell/test/shell.page.test.mjs
grep_log "反向 C1 失败 1 条" 'fail 1'
cp "$BACKUP/client.DesignSystemPage.js" packages/dsh-harness/dist/client.DesignSystemPage.js
run_expect "反向 C2：还原 → 页面测试绿（6）" 0 node --test modules/shell/test/shell.page.test.mjs
grep_log "反向 C2 6 条" 'tests 6'

# 3.4 设计检查的扫描面：--all 不覆盖 modules/ 与 libs/ui
run_expect "设计检查 --project modules/shell" 0 node tools/design/cli.mjs lint --project modules/shell --json
assert_json "设计检查 --project 扫到 DesignSystemPage.tsx 且 0 违规" "$LAST_LOG" \
  'd.files.includes("modules/shell/src/client/DesignSystemPage.tsx") && d.total === 0'
run_expect "设计检查 --all（实际门禁的扫描面）" 0 node tools/design/cli.mjs lint --all --json
assert_json "lint --all 的文件列表不含 modules/ 与 libs/" "$LAST_LOG" \
  'd.files.every(f => !f.startsWith("modules/") && !f.startsWith("libs/"))'
cp modules/shell/src/client/DesignSystemPage.tsx "$BACKUP/DesignSystemPage.tsx"
python3 - <<'PY'
p='modules/shell/src/client/DesignSystemPage.tsx'
s=open(p).read(); s=s.replace('<div className="dsg-body">','<div className="dsg-body" style={{ padding: 24 }}>',1); open(p,'w').write(s)
PY
run_expect "注入行内样式后 --project modules/shell" 0 node tools/design/cli.mjs lint --project modules/shell --json
assert_json "注入的违规被 --project 抓到" "$LAST_LOG" 'd.total === 1 && Object.keys(d.byRule).includes("no-inline-style-literal")'
run_expect "注入行内样式后 lint --all" 0 node tools/design/cli.mjs lint --all --json
assert_json "lint --all 仍抓不到 modules/shell 的违规（total 仍 2）" "$LAST_LOG" \
  'd.total === 2 && d.files.every(f => !f.startsWith("modules/") && !f.startsWith("libs/"))'
cp "$BACKUP/DesignSystemPage.tsx" modules/shell/src/client/DesignSystemPage.tsx

# 3.5 tokens audit 读的是旧包 design/，不是 libs/ui/design
cp libs/ui/design/designs/stone.json "$BACKUP/stone-contrast.json"
python3 - <<'PY'
import json
p='libs/ui/design/designs/stone.json'
d=json.load(open(p))
d['palette']['light']['text']=d['palette']['light']['bg']  # 对比度 1:1
json.dump(d, open(p,'w'), ensure_ascii=False, indent=2)
PY
run_expect "改坏 libs/ui 对比度后重新生成" 0 node libs/ui/scripts/build.mjs
run_expect "tokens audit 仍绿（它读旧包 design/）" 0 node tools/design/tokens.mjs audit
run_expect "ui 数据测试仍绿（只比对，不审对比度）" 0 node --test libs/ui/test/data.test.ts
cp "$BACKUP/stone-contrast.json" libs/ui/design/designs/stone.json
run_expect "还原 + 重建" 0 node libs/ui/scripts/build.mjs
run_expect "还原后 build --check 绿" 0 node libs/ui/scripts/build.mjs --check

# 3.6 模拟 M3 发布包：只装 files 里的东西，skill 还注册得出来吗
rm -rf "$CHK/installed/dsh-harness"
mkdir -p "$CHK/installed/dsh-harness"
cp -a packages/dsh-harness/lib packages/dsh-harness/dist packages/dsh-harness/package.json packages/dsh-harness/cordis.patch.yml packages/dsh-harness/README.md "$CHK/installed/dsh-harness/"
run_expect "发布包布局下 dsh-design skill 注册检查" 0 node "$CHECK_DIR/installed-skill-check.mjs" "$CHK/installed/dsh-harness"

# ── 4. 隔离 DSH 实测（端口 13192） ────────────────────────────────────────────
echo
echo "== 4. 隔离 DSH 实测（$HOST:$PORT，DSH_HOME=$ISO_HOME） =="
if [ "$SKIP_DSH" = "1" ]; then
  echo "SKIP_DSH=1：跳过 DSH 实测"
else
  assert_isolated
  if ss -ltnp 2>/dev/null | grep -q ":$PORT "; then
    fail "端口 $PORT 已被占用，拒绝启动（先清掉占用进程）"
  else
    mkdir -p "$ISO_HOME" "$ISO_USER_HOME"
    run_expect "安装 dsh-cockpit 到隔离 profile" 0 env DSH_HOME="$ISO_HOME" HOME="$ISO_USER_HOME" \
      node "$DSH_BIN" plugin --profile web add "$WORKTREE/packages/dsh-cockpit"
    run_expect "安装 dsh-harness 到隔离 profile" 0 env DSH_HOME="$ISO_HOME" HOME="$ISO_USER_HOME" \
      node "$DSH_BIN" plugin --profile web add "$WORKTREE/packages/dsh-harness"
    assert_json "profile bundles 含 dsh-cockpit + dsh-harness" "$ISO_HOME/profiles/web/package.json" \
      'd.dsh.profile.bundles.includes("dsh-cockpit") && d.dsh.profile.bundles.includes("dsh-harness")'

    if start_dsh "dsh-main" ""; then
      run_expect "注册表：两行都在，activeModules=[memory,shell]" 0 node "$CHECK_DIR/registry-check.mjs" on
      run_expect "驾驶舱「设计系统」页渲染 + 切三套设计（18 条）" 0 node "$CHECK_DIR/dsh-design-page.mjs" "$DSH_URL" "$ART"
      grep_log "设计系统页 18/18" 'SUMMARY pass=18 fail=0'
      run_expect "模块页面的宿主包装 data-plugin=dsh-harness（3 条）" 0 node "$CHECK_DIR/dsh-wrapper.mjs" "$DSH_URL"
      grep_log "宿主包装 3/3" 'SUMMARY pass=3 fail=0'
      stop_dsh && pass "DSH 停止，端口释放" || fail "DSH 停止后端口仍被占用"
    else
      fail "DSH 启动（无 patch）"
      stop_dsh >/dev/null 2>&1 || true
    fi

    cat >"$CHK/disable-shell.yml" <<'YML'
# 检查用叠加层：关掉外壳模块的宿主行 harness-shell，看浏览器端页面是否随之消失。
- id: harness-shell
  disabled: true
YML
    if start_dsh "dsh-shell-off" "$CHK/disable-shell.yml"; then
      run_expect "注册表：关掉 harness-shell → activeModules 只剩 memory" 0 node "$CHECK_DIR/registry-check.mjs" off
      run_expect "关掉 shell 行后设计系统页消失、Memory 照常（6 条）" 0 node "$CHECK_DIR/dsh-shell-disabled.mjs" "$DSH_URL" "$ART"
      grep_log "关掉 shell 行 6/6" 'SUMMARY pass=6 fail=0'
      stop_dsh && pass "DSH 停止，端口释放" || fail "DSH 停止后端口仍被占用"
    else
      fail "DSH 启动（--patch 关掉 harness-shell）"
      stop_dsh >/dev/null 2>&1 || true
    fi

    # 冲突场景：旧包 dsh-design-system 与 dsh-harness 同时装（同一个 design-system key 两处登记）
    run_expect "安装旧包 dsh-design-system 到隔离 profile" 0 env DSH_HOME="$ISO_HOME" HOME="$ISO_USER_HOME" \
      node "$DSH_BIN" plugin --profile web add "$WORKTREE/packages/dsh-design-system"
    if start_dsh "dsh-conflict" ""; then
      run_expect "两处登记 design-system 的实测现象（6 条）" 0 node "$CHECK_DIR/dsh-conflict.mjs" "$DSH_URL" "$ART"
      grep_log "冲突场景 6/6" 'SUMMARY pass=6 fail=0'
      stop_dsh && pass "DSH 停止，端口释放" || fail "DSH 停止后端口仍被占用"
    else
      fail "DSH 启动（冲突场景）"
      stop_dsh >/dev/null 2>&1 || true
    fi
    run_expect "移除旧包 dsh-design-system" 0 env DSH_HOME="$ISO_HOME" HOME="$ISO_USER_HOME" \
      node "$DSH_BIN" plugin --profile web remove dsh-design-system
  fi
fi

echo
echo "== 汇总 =="
if [ "$FAIL" -eq 0 ]; then
  echo "全部探测符合预期（FAIL=0）"
else
  echo "有 $FAIL 条探测不符合预期"
fi
echo "日志：$LOG"
echo "截图/JSON：$ART"
exit $([ "$FAIL" -eq 0 ] && echo 0 || echo 1)
