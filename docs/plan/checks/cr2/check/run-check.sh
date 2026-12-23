#!/usr/bin/env bash
# CR2 检查子代理 · 从零重跑全部探测。
#
# 约定（M1-CHECK / 主会话要求）：
#   - 只写 /home/xirizhi/work/tmp/2026-12-23/chk-cr2/ 与工作树 docs/plan/checks/cr2/**；
#     工作树里被检查的开发文件一个字节都不改（构建产物 lib/dist 是 .gitignore 的，会被重新生成）。
#   - 启动 DSH 一律在端口 13231；DSH_HOME/HOME 无条件钉到 chk-cr2 隔离目录并拒绝非隔离。
#   - 不读写 ~/.dsh / ~/.horon；不碰 dsh-dev；不访问 13080/:3080；不 push / 不全局安装。
#   - 只杀自己起的进程（按 PID/进程组）；结束前清理临时目录（默认），CHK_KEEP=1 可保留。
#
# 跑法：bash docs/plan/checks/cr2/check/run-check.sh
set -euo pipefail

WORKTREE=/home/xirizhi/work/worktrees/dsh-plugins/cr2
CHECK_DIR="$WORKTREE/docs/plan/checks/cr2/check"
TMP=/home/xirizhi/work/tmp/2026-12-23/chk-cr2
ISO_ROOT="$TMP/iso"
PORT=13231
DSH_BIN=/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js
MERGED_REF=${CHK_MERGED_REF:-refactor/harness}
OLD_REV=${CHK_OLD_REV:-2e08b36}

# ── 隔离（无条件 export + 拒绝非隔离）────────────────────────────────────────
export DSH_HOME="$ISO_ROOT/home"
export HOME="$ISO_ROOT/user-home"
case "$DSH_HOME" in
  /home/xirizhi/work/tmp/2026-12-23/chk-cr2/*) ;;
  *) echo "REFUSE: DSH_HOME=$DSH_HOME 不是 chk-cr2 隔离目录" >&2; exit 2 ;;
esac
case "$HOME" in
  /home/xirizhi/work/tmp/2026-12-23/chk-cr2/*) ;;
  *) echo "REFUSE: HOME=$HOME 不是 chk-cr2 隔离目录" >&2; exit 2 ;;
esac
[ "$DSH_HOME" != "/home/xirizhi/.dsh" ] || { echo "REFUSE: 不许用 ~/.dsh" >&2; exit 2; }
[ "$HOME" != "/home/xirizhi" ] || { echo "REFUSE: 不许用真实 HOME" >&2; exit 2; }
chk_port_free() {
  if ss -ltn 2>/dev/null | grep -q "127.0.0.1:$PORT "; then
    echo "REFUSE: 端口 $PORT 被占用（不是本脚本起的进程，不杀）" >&2
    ss -ltnp 2>/dev/null | grep ":$PORT " >&2 || true
    exit 2
  fi
}
chk_port_free

# 从零：清掉自己的临时目录。
chk_cleanup() {
  if [ "${CHK_KEEP:-0}" = "1" ]; then
    echo "== 保留临时目录（CHK_KEEP=1）：$TMP"
    return
  fi
  rm -rf "$TMP"
  echo "== 已删除临时目录：$TMP"
}
trap chk_cleanup EXIT

rm -rf "$TMP"
mkdir -p "$TMP/logs" "$ISO_ROOT/home" "$ISO_ROOT/user-home"

echo "== 0. 隔离与坐标"
echo "   WORKTREE=$WORKTREE"
echo "   TMP=$TMP"
echo "   DSH_HOME=$DSH_HOME"
echo "   HOME=$HOME"
echo "   端口=$PORT；DSH_BIN=$DSH_BIN（存在：$([ -f "$DSH_BIN" ] && echo yes || echo NO)）"
echo "   merged ref=$MERGED_REF（$(git -C "$WORKTREE" rev-parse --short "$MERGED_REF")）；旧 rev=$OLD_REV（$(git -C "$WORKTREE" rev-parse --short "$OLD_REV")）"

echo
echo "== 1. 静态对照：页面搬运保真 / 契约 / 旧包清场 / 文案与 CSS"
node "$CHECK_DIR/compare-page.mjs" "$WORKTREE"
node "$CHECK_DIR/static-checks.mjs" "$WORKTREE"

echo
echo "== 2. 重新构建工作树 dsh-harness（.gitignore 的 lib/dist），再跑 143 条 credentials 测试与 manifest 测试"
(cd "$WORKTREE" && node tools/harness-manifest/build.mjs > "$TMP/logs/worktree-build.log" 2>&1)
tail -1 "$TMP/logs/worktree-build.log"
(cd "$WORKTREE" && node --test modules/credentials/test > "$TMP/logs/credentials-tests.log" 2>&1)
grep -E "^ℹ (tests|pass|fail|skipped|todo)" "$TMP/logs/credentials-tests.log"
(cd "$WORKTREE" && node --test tools/harness-manifest/test > "$TMP/logs/manifest-tests.log" 2>&1)
grep -E "^ℹ (tests|pass|fail|skipped|todo)" "$TMP/logs/manifest-tests.log"
if grep -rnE "\.(skip|todo|only)\b|test\.only\(" "$WORKTREE/modules/credentials/test" "$WORKTREE/tools/harness-manifest/test" "$WORKTREE/packages/dsh-harness/tests/pages" >/dev/null 2>&1; then
  echo "FAIL: 测试里出现 skip/todo/only" >&2; exit 1
fi
echo "PASS: credentials/manifest 测试里没有 skip/todo/only"

echo
echo "== 3. 抽出合入后的树（$MERGED_REF）到临时目录、链 node_modules、构建"
mkdir -p "$TMP/merged"
git -C "$WORKTREE" archive "$MERGED_REF" | tar -x -C "$TMP/merged"
ln -s "$WORKTREE/node_modules" "$TMP/merged/node_modules"
(cd "$TMP/merged" && node tools/harness-manifest/build.mjs > "$TMP/logs/merged-build.log" 2>&1)
tail -1 "$TMP/logs/merged-build.log"
(cd "$TMP/merged" && node tools/harness-manifest/generate.mjs --check > "$TMP/logs/merged-manifest-check.log" 2>&1)
tail -1 "$TMP/logs/merged-manifest-check.log"
(cd "$TMP/merged" && node --test modules/memory/test/pages-contract.test.mjs > "$TMP/logs/merged-pages-contract.log" 2>&1)
grep -E "^ℹ (tests|pass|fail)" "$TMP/logs/merged-pages-contract.log"
grep -q "十二个驾驶舱页的顺序" "$TMP/logs/merged-pages-contract.log" && echo "PASS: 12 页顺序断言在合并树里跑过（含 credentials 在 horon-maintenance 前）"

echo
echo "== 4. 反向 A：页面 order 30→29 不重生成（期望 manifest:check 红、client-selfcheck 红）"
rm -rf "$TMP/rev-order"
cp -a "$TMP/merged" "$TMP/rev-order"
node -e "const fs=require('fs');const p='$TMP/rev-order/modules/credentials/module.json';const d=JSON.parse(fs.readFileSync(p));d.pages[0].order=29;fs.writeFileSync(p,JSON.stringify(d,null,2)+'\n')"
if (cd "$TMP/rev-order" && node tools/harness-manifest/generate.mjs --check > "$TMP/logs/rev-order-manifest.log" 2>&1); then
  echo "FAIL: order 改了不重生成，manifest:check 竟然通过" >&2; exit 1
else
  echo "EXPECTED_RED manifest:check exit=$?"; tail -2 "$TMP/logs/rev-order-manifest.log"
fi
if node --test "$TMP/rev-order/modules/credentials/test/credentials.client-selfcheck.test.mjs" > "$TMP/logs/rev-order-test.log" 2>&1; then
  echo "FAIL: order 改了，client-selfcheck 竟然通过" >&2; exit 1
else
  echo "EXPECTED_RED client-selfcheck exit=$?"; grep -E "^ℹ (tests|pass|fail)" "$TMP/logs/rev-order-test.log"
fi

echo
echo "== 5. 反向 B：改坏客户端 state API 路径并重建（期望源码检查 + 页面行为测试红）"
rm -rf "$TMP/rev-api"
cp -a "$TMP/merged" "$TMP/rev-api"
node -e "const fs=require('fs');const p='$TMP/rev-api/modules/credentials/src/client/api.ts';const s=fs.readFileSync(p,'utf8');fs.writeFileSync(p,s.replace(\"state: '/api/credentials-vaultwarden/state'\",\"state: '/api/credentials-vaultwarden/stateBROKEN'\"))"
(cd "$TMP/rev-api" && node tools/harness-manifest/build.mjs > "$TMP/logs/rev-api-build.log" 2>&1)
if node --test "$TMP/rev-api/modules/credentials/test/credentials.client-selfcheck.test.mjs" > "$TMP/logs/rev-api-test.log" 2>&1; then
  echo "FAIL: 改坏 state API 路径，client-selfcheck 竟然通过" >&2; exit 1
else
  echo "EXPECTED_RED client-selfcheck exit=$?"; grep -E "^ℹ (tests|pass|fail)" "$TMP/logs/rev-api-test.log"
fi

echo
echo "== 6. 反向 C：去掉 module.json 的 disableRows → 重新生成 → 构建 → 起隔离 DSH（期望复现冲突）"
rm -rf "$TMP/rev-nodisable"
cp -a "$TMP/merged" "$TMP/rev-nodisable"
node -e "const fs=require('fs');const p='$TMP/rev-nodisable/modules/credentials/module.json';const d=JSON.parse(fs.readFileSync(p));delete d.disableRows;fs.writeFileSync(p,JSON.stringify(d,null,2)+'\n')"
(cd "$TMP/rev-nodisable" && node tools/harness-manifest/generate.mjs > "$TMP/logs/rev-nodisable-generate.log" 2>&1)
(cd "$TMP/rev-nodisable" && node tools/harness-manifest/generate.mjs --check > "$TMP/logs/rev-nodisable-check.log" 2>&1)
echo "注意：去掉 disableRows 并重新生成后，manifest:check 仍通过（快速门禁抓不到）：$(tail -1 "$TMP/logs/rev-nodisable-check.log")"
if grep -q "disabled: true" "$TMP/rev-nodisable/packages/dsh-harness/cordis.patch.yml"; then
  echo "FAIL: 去掉 disableRows 后 patch 里仍有 disabled: true" >&2; exit 1
fi
(cd "$TMP/rev-nodisable" && node tools/harness-manifest/build.mjs > "$TMP/logs/rev-nodisable-build.log" 2>&1)
node "$CHECK_DIR/probe-dsh.mjs" --harness "$TMP/rev-nodisable/packages/dsh-harness" --iso-root "$TMP/probe-conflict" --port "$PORT" --mode default --expect-conflict
node --test "$TMP/rev-nodisable/modules/credentials/test" > "$TMP/logs/rev-nodisable-tests.log" 2>&1
echo "注意：去掉 disableRows 后 143 条 credentials 单元测试仍全绿：$(grep -E '^ℹ (tests|pass|fail)' "$TMP/logs/rev-nodisable-tests.log" | tr '\n' ' ')"

echo
echo "== 6b. 回退口径核对：不装 dsh-harness（即卸载/移除整个 bundle）时 base 的 credentials 行是否恢复"
chk_port_free
(
  ISOB="$TMP/bundle-removed"
  rm -rf "$ISOB"
  mkdir -p "$ISOB/home" "$ISOB/user-home"
  export DSH_HOME="$ISOB/home" HOME="$ISOB/user-home"
  node "$DSH_BIN" --profile web --dump-config > "$ISOB/dump.txt" 2>&1
  echo "   --dump-config 的 credentials 行："
  grep -n -A2 "^- id: credentials$" "$ISOB/dump.txt" | head -4
  if grep -A2 "^- id: credentials$" "$ISOB/dump.txt" | grep -q "disabled: true"; then
    echo "FAIL: 没装 dsh-harness 时内置 credentials 行仍是 disabled" >&2; exit 1
  fi
  echo "   PASS: 不装 bundle 时内置 credentials 行启用（没有 disabled: true）"
  node "$DSH_BIN" web --no-open --host 127.0.0.1 --port "$PORT" --trusted-host "127.0.0.1:$PORT" > "$ISOB/web.log" 2>&1 &
  WEB_PID=$!
  URL=""
  for i in $(seq 1 200); do
    URL=$(grep -o 'dsh web: http://127\.0\.0\.1:[0-9]*/?token=[A-Za-z0-9_-]*' "$ISOB/web.log" | head -1 | sed 's/^dsh web: //' || true)
    [ -n "$URL" ] && break
    kill -0 "$WEB_PID" 2>/dev/null || break
    sleep 0.2
  done
  if [ -n "$URL" ]; then echo "   PASS: 不装 bundle 时 DSH web 仍打印带 token 地址（内置 credentials 可用）"; else echo "FAIL: 不装 bundle 时 DSH 没打印 token" >&2; tail -20 "$ISOB/web.log" >&2; kill -KILL "$WEB_PID" 2>/dev/null || true; exit 1; fi
  kill -TERM "$WEB_PID" 2>/dev/null || true
  sleep 1
  kill -KILL "$WEB_PID" 2>/dev/null || true
  for i in $(seq 1 50); do ss -ltn 2>/dev/null | grep -q "127.0.0.1:$PORT " || break; sleep 0.1; done
  ss -ltn 2>/dev/null | grep -q "127.0.0.1:$PORT " && { echo "FAIL: 端口 $PORT 未释放" >&2; exit 1; }
  echo "   端口 $PORT 已释放"
)

echo
echo "== 7. 默认装配探针：只装 dsh-harness、无用户层补丁（端口 $PORT）"
chk_port_free
node "$CHECK_DIR/probe-dsh.mjs" --harness "$TMP/merged/packages/dsh-harness" --iso-root "$TMP/probe-default" --port "$PORT" --mode default

echo
echo "== 8. 假 Vaultwarden 探针：用户层补丁 backend: vaultwarden + 三字段（写/读走通，端口 $PORT）"
chk_port_free
CHK_WORKTREE="$TMP/merged" node "$CHECK_DIR/probe-dsh.mjs" --harness "$TMP/merged/packages/dsh-harness" --iso-root "$TMP/probe-vw" --port "$PORT" --mode vaultwarden

echo
echo "== 9. check-isolated.mjs（合并树，只看 50 条断言；端口 $PORT）"
chk_port_free
(cd "$TMP/merged" && HARNESS_CHECK_PORT="$PORT" HARNESS_CHECK_ISO_ROOT="$TMP/iso-check" DSH_HOME="$TMP/iso-check/home" HOME="$TMP/iso-check/user-home" node tools/harness-manifest/check-isolated.mjs > "$TMP/logs/check-isolated.log" 2>&1)
grep -E "结果：|隔离 DSH 验证通过|PASS 启动日志|PASS 内置 credentials|PASS 8 个行都 present|PASS activeModules|PASS 驾驶舱出现" "$TMP/logs/check-isolated.log" | tail -12
grep -q "结果：50 PASS / 0 FAIL" "$TMP/logs/check-isolated.log"

echo
echo "== 10. K13（合并树，端口 $PORT，17 条）"
chk_port_free
(cd "$TMP/merged/packages/dsh-harness" && K13_PORT="$PORT" K13_ISO_ROOT="$TMP/iso-k13" K13_DSH_BIN="$DSH_BIN" DSH_HOME="$TMP/iso-k13/home" HOME="$TMP/iso-k13/user-home" pnpm exec playwright test > "$TMP/logs/k13.log" 2>&1)
grep -E "passed \(|failed|页面「凭证库」|默认装配自洽|清理：DSH" "$TMP/logs/k13.log" | tail -10

echo
echo "== 11. 收尾核对"
chk_port_free
echo "   13231 端口：空闲"
echo "   pgrep 自己的 DSH/mock（按 chk-cr2 路径过滤；其它 agent 的进程不列）："
pgrep -af "$TMP|mock-vaultwarden.mjs --mock-module $TMP" 2>/dev/null | grep -v "pgrep" || echo "   无"
echo "   git 工作树（排除 docs/plan/checks/cr2 与 gitignored 构建产物）："
git -C "$WORKTREE" status --porcelain -- . ':(exclude)docs/plan/checks/cr2' | head -20
if [ -n "$(git -C "$WORKTREE" status --porcelain -- . ':(exclude)docs/plan/checks/cr2')" ]; then
  echo "FAIL: 开发文件有改动" >&2; exit 1
fi

echo
echo "== 全部探测完成（$0）"
