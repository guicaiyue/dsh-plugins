#!/usr/bin/env bash
# H1 检查复跑脚本（chk-h1/out/check/run-check.sh）
#
# 用途：从零重跑 H1 检查的全部探测。工作根 /home/xirizhi/work/tmp/2026-12-23/chk-h1/，
# 只写这里；不提交、不 push、不打标签、不碰主工作区 /home/xirizhi/Projects/dsh-plugins、
# 不碰 ~/.dsh 与真实 ~/.horon。
#
# 隔离与端口：端口只用 13277–13280；起 DSH 的脚本（check-runtime / check-isolated / K13）
# 自己把 DSH_HOME 与 HOME 钉到 chk-h1/iso/... 并拒绝非隔离目录；本脚本开头再无条件 export 一次。
#
# 用法：
#   bash /home/xirizhi/work/tmp/2026-12-23/chk-h1/out/check/run-check.sh
#   SKIP_VERIFY=1 bash .../run-check.sh      # 跳过最慢的 `pnpm run verify`（可选）
#
# 状态：**已端到端跑过一遍**（2026-12-24 18:47–18:55，脚本 exit 0，全日志
#   evidence/25-run-check-full.log）。那次的结果：assemble ok / 错 commit 与脏工作区各 exit 1 /
#   pack 238 文件 186 资产 / probe 30 PASS / 反向 pack exit 1、build exit 0、probe exit 1 /
#   memory 397、manifest 14 / check-runtime 41 PASS / K13 默认 17 passed / check-isolated 75 PASS /
#   10 道门禁全 exit 0 / agent:verify 7 道门禁 9 包 1224 tests / `pnpm run verify` exit 0 /
#   mobile 单跑 exit 1（既有计时 flake，见 CHECK.md §7）。
# 跑之前先 `df -h /tmp`：/tmp 是 tmpfs（32G），K13 + uv 准备会吃内存/tmpfs，满了所有子进程工具都会
# 报 ENOSPC。另外有别的会话会在 `DSH_HOME=~/.dsh` 下跑 mobile 测试，本脚本开头把 DSH_HOME 钉在 iso。
set -uo pipefail

ROOT=/home/xirizhi/work/tmp/2026-12-23/chk-h1
REPO=$ROOT/dsh-plugins
EV=$ROOT/out/check/evidence
ISO=$ROOT/iso
HORON_PIN=/home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo   # 本机 pinned clone（HEAD=99ae275e）
PIN=99ae275e37b17977368e70a02809823c1fa4ca0e
BASE=dfe7316                                                    # 集成分支 refactor/harness HEAD（含 H1）
PORT_RUNTIME=13277
PORT_K13_TAR=13278
PORT_K13_DEF=13279
PORT_TARBALL=13280
LEAD_WT=/home/xirizhi/work/worktrees/dsh-plugins/lead

# ── 0. 隔离护栏（无条件钉住；拒绝把用户真实目录当隔离目录）──────────────────
export DSH_HOME="$ISO/home"
export HOME_ISO="$ISO/home-user"
case "$DSH_HOME" in
  "$ROOT"/iso/*) ;;
  *) echo "拒绝：DSH_HOME 不在 $ROOT/iso 下（$DSH_HOME）" >&2; exit 2 ;;
esac
export NX_DAEMON=false
mkdir -p "$EV" "$ISO"
log() { printf '\n=== %s ===\n' "$*"; }

# ── 1. 干净克隆 + 依赖（已存在就复用）──────────────────────────────────────
log "1. 干净克隆 $BASE + pnpm install"
if [ ! -d "$REPO/.git" ]; then
  git clone -q "$LEAD_WT" "$REPO" || exit 1
fi
git -C "$REPO" checkout -q "$BASE" || exit 1
git -C "$REPO" status --porcelain | head
[ -d "$REPO/node_modules" ] || (cd "$REPO" && pnpm install --frozen-lockfile --prefer-offline) || exit 1

cd "$REPO" || exit 1

# ── 2. assemble-horon（pinned clone）+ 内容/排除项 + 反向 ──────────────────
log "2. assemble-horon"
[ -d "$HORON_PIN/.git" ] || { echo "缺 pinned clone $HORON_PIN"; exit 1; }
[ "$(git -C "$HORON_PIN" rev-parse HEAD)" = "$PIN" ] || { echo "pinned clone 不是 $PIN"; exit 1; }
node tools/harness-manifest/assemble-horon.mjs --repo "$HORON_PIN" 2>&1 | tee "$EV/01-assemble.log"
find modules/memory/horon-src -type f | wc -l   # 期望 69
find modules/memory/skills -type f | wc -l      # 期望 3
for p in backend/harness/dsh-plugin backend/tag_plugins/记忆入库.py; do
  [ -e "modules/memory/horon-src/$p" ] && echo "FAIL 不该在包里：$p" || echo "ok 排除：$p"
done
for f in frontend/cli.py backend/llm.py run_gateway.py requirements.lock.txt LICENSE NOTICE \
         .agents/skills/horon-cli/SKILL.md .agents/skills/horon-circuit/SKILL.md .agents/skills/horon-plugin/SKILL.md; do
  [ -f "modules/memory/horon-src/$f" ] && echo "ok 关键文件 $f" || echo "FAIL 缺 $f"
done
git status --porcelain | head     # 期望空（两处是 .gitignore 生成物）

log "2b. 反向：错 commit / 脏工作区（都要 exit 1）"
node tools/harness-manifest/assemble-horon.mjs --repo "$HOME/work/upstream/horon" 2>&1 | tee "$EV/02-assemble-wrongcommit.log"
echo "wrong-commit exit=${PIPESTATUS[0]}"
rm -rf "$ISO/horon-dirty"; cp -a "$HORON_PIN" "$ISO/horon-dirty"
echo "# dirty" >> "$ISO/horon-dirty/README.md"
node tools/harness-manifest/assemble-horon.mjs --repo "$ISO/horon-dirty" 2>&1 | tee -a "$EV/02-assemble-wrongcommit.log"
echo "dirty exit=${PIPESTATUS[0]}"
rm -rf "$ISO/horon-dirty"
find modules/memory/horon-src -type f | wc -l   # 失败后仍应 69

# ── 3. release:pack + tarball 清单/关键文件/无旧控制台 ────────────────────
log "3. release:pack"
node tools/release/pack.mjs 2>&1 | tail -20 | tee "$EV/03-pack.log"
TGZ="$REPO/build/release/dsh-harness-0.1.0.tgz"
tar -tzf "$TGZ" > "$EV/04-tar-files.txt"
echo "tarball files=$(wc -l < "$EV/04-tar-files.txt")  期望 238"
echo "assets=$(grep -c 'package/lib/modules/.*/assets/' "$EV/04-tar-files.txt")  期望 186"
echo "web 残留=$(grep -c 'memory/assets/web' "$EV/04-tar-files.txt")  期望 0"
echo "dsh-plugin 残留=$(grep -c 'harness/dsh-plugin' "$EV/04-tar-files.txt")  期望 0"
for f in horon-src/frontend/cli.py horon-src/run_gateway.py horon-src/backend/llm.py \
         horon-src/requirements.lock.txt horon-src/LICENSE horon-src/NOTICE \
         horon-src/.agents/skills/horon-cli/SKILL.md skills/horon-cli/SKILL.md; do
  grep -qx "package/lib/modules/memory/assets/$f" "$EV/04-tar-files.txt" \
    && echo "ok tarball 有 $f" || echo "FAIL tarball 缺 $f"
done

log "3b. release:probe（期望 30 PASS / 0 FAIL）"
node tools/release/npm-layout-probe.mjs 2>&1 | tee "$EV/21-npm-layout-probe.log" | tail -3

# ── 4. 反向：挪走 horon-src/skills → pack 红 / build 绿 / probe 红 / 测试绿 ─
log "4. 反向：无 horon-src 时四条链路"
mv modules/memory/horon-src "$ISO/horon-src.bak"; mv modules/memory/skills "$ISO/skills.bak"
node tools/release/pack.mjs > "$EV/08-pack-reverse.log" 2>&1; echo "pack exit=$? 期望 1" | tee -a "$EV/08-pack-reverse.log"
node tools/harness-manifest/build.mjs > "$EV/09-build-without-horonsrc.log" 2>&1; echo "build exit=$? 期望 0" | tee -a "$EV/09-build-without-horonsrc.log"
node tools/release/npm-layout-probe.mjs > "$EV/10-probe-without-horonsrc.log" 2>&1; echo "probe exit=$? 期望 1" | tee -a "$EV/10-probe-without-horonsrc.log"
node --test modules/memory/test > "$EV/11-memory-tests-without-horonsrc.log" 2>&1; echo "memory tests exit=$? 期望 0" | tee -a "$EV/11-memory-tests-without-horonsrc.log"
node --test tools/harness-manifest/test > "$EV/12-manifest-tests-without-horonsrc.log" 2>&1; echo "manifest tests exit=$? 期望 0" | tee -a "$EV/12-manifest-tests-without-horonsrc.log"
mv "$ISO/horon-src.bak" modules/memory/horon-src; mv "$ISO/skills.bak" modules/memory/skills
# 必须重建：build 目标不把模块资产当输入，缓存/产物可能是 114 资产的旧版本
node tools/harness-manifest/build.mjs 2>&1 | tail -2 | tee "$EV/17-build-with-horonsrc.log"
node --test modules/memory/test > "$EV/15-memory-tests-with-horonsrc.log" 2>&1; echo "memory tests exit=$? 期望 0"
node --test tools/harness-manifest/test > "$EV/16b-manifest-tests-after-build.log" 2>&1; echo "manifest tests exit=$? 期望 0"
grep -aE "^ℹ (tests|pass|fail)" "$EV/15-memory-tests-with-horonsrc.log" "$EV/16b-manifest-tests-after-build.log"

# ── 5. 发布态真实运行验收（核心）：41 PASS / 0 FAIL ───────────────────────
# 原脚本把隔离根写死成 iso-h1/runtime、端口白名单写死 13264–13267；这里只改这几处常量跑副本。
log "5. check-runtime（隔离根/端口改成 chk-h1 与 13277–13280 的副本）"
sed -e "s#const DEFAULT_ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-h1/runtime'#const DEFAULT_ISO_ROOT = '$ISO/runtime'#" \
    -e "s#const K13_ISO_ROOT = '/home/xirizhi/work/tmp/2026-12-23/iso-h1/k13'#const K13_ISO_ROOT = '$ISO/k13'#" \
    -e "s#const args = { tgz: null, port: 13264, k13Port: 13265,#const args = { tgz: null, port: $PORT_RUNTIME, k13Port: $PORT_K13_TAR,#" \
    -e "s#if (!\[13264, 13265, 13266, 13267\].includes(args.port))#if (![13277, 13278, 13279, 13280].includes(args.port))#" \
    -e "s#if (!\[13264, 13265, 13266, 13267\].includes(args.k13Port))#if (![13277, 13278, 13279, 13280].includes(args.k13Port))#" \
    tools/release/check-runtime.mjs > tools/release/check-runtime-chk.mjs
diff tools/release/check-runtime.mjs tools/release/check-runtime-chk.mjs > "$EV/05-check-runtime-patch.diff"
node tools/release/check-runtime-chk.mjs --tgz "$TGZ" 2>&1 | tee "$EV/06-check-runtime.log" | tail -8
echo "check-runtime exit=${PIPESTATUS[0]}  期望 0（41 PASS / 0 FAIL，含 K13 tarball 17 passed）"

# ── 6. K13 默认模式（不设 K13_PACKAGE_SOURCE）→ 17 passed ─────────────────
log "6. K13 默认模式（源码构建）"
(cd packages/dsh-harness && K13_PORT=$PORT_K13_DEF K13_ISO_ROOT="$ISO/k13-default" \
   K13_CHROME=/usr/bin/google-chrome-stable ../../node_modules/.bin/playwright test) \
   > "$EV/13-k13-default.log" 2>&1
echo "K13 default exit=$?  期望 0（17 passed，白名单命中 0 条）"
tail -4 "$EV/13-k13-default.log"

# ── 7. check-isolated（tarball 模式）→ 75 PASS / 0 FAIL ────────────────────
log "7. check-tarball-install --skip-pack（内含 check-isolated）"
HARNESS_CHECK_PORT=$PORT_TARBALL HARNESS_CHECK_ISO_ROOT="$ISO/tarball" \
  node tools/release/check-tarball-install.mjs --skip-pack > "$EV/14-check-tarball-install.log" 2>&1
echo "check-tarball-install exit=$?  期望 0（75 PASS / 0 FAIL）"
tail -4 "$EV/14-check-tarball-install.log"

# ── 8. 门禁 ───────────────────────────────────────────────────────────────
log "8. 门禁（contract-guard / manifest:check / build / inventory / deps / eslint×2 / 设计三件）"
: > "$EV/19-gates.log"
gate() {   # gate <标签> <命令...>：跑一次、把退出码与尾部输出都记进 19-gates.log
  local label="$1"; shift
  "$@" >> "$EV/19-gates.log" 2>&1
  local rc=$?
  echo "### $label exit=$rc"
  tail -3 "$EV/19-gates.log" | sed 's/^/    /'
}
gate contract-guard          node tools/contract-guard/check.mjs
gate manifest:check          pnpm nx run dsh-harness:manifest:check
gate build                   pnpm nx run dsh-harness:build
gate inventory:check         pnpm nx run dsh-api:inventory:check
gate deps                    pnpm nx run workspace-tools:deps
gate eslint-modules          pnpm exec eslint modules libs packages/dsh-harness
gate eslint-tools            pnpm exec eslint tools/release tools/harness-manifest
gate design-baseline         node tools/design/cli.mjs baseline --check
gate design-tokens           node tools/design/tokens.mjs audit
gate design-lint             node tools/design/cli.mjs lint --all --fail

log "8b. pnpm run agent:verify（9 包；mod-memory 期望 397）"
pnpm run agent:verify 2>&1 | tee "$EV/18-agent-verify.log" | tail -14
echo "agent:verify exit=${PIPESTATUS[0]}  期望 0（7/7 门禁、9 包 1224 tests / 0 fail / 0 skip）"

if [ "${SKIP_VERIFY:-0}" != "1" ]; then
  log "8c. pnpm run verify（全仓；已知 dsh-mobile-plugin 计时用例会偶发红）"
  NODE_ENV=test pnpm run verify 2>&1 | tee "$EV/20-verify.log" | tail -12
  echo "verify exit=${PIPESTATUS[0]}"
  # 红了先单跑该文件确认是不是既有 flake（H1 未碰 mobile）
  node --test packages/dsh-mobile-plugin/test/mirror-push-recovery.test.cjs \
                 packages/dsh-mobile-plugin/test/mirror-tick-budget.test.cjs \
    > "$EV/22-mobile-solo.log" 2>&1
  echo "mobile solo exit=$?  期望 0"; grep -aE "^ℹ (tests|pass|fail)" "$EV/22-mobile-solo.log"
fi

# ── 9. 收尾 / 残留核对 ─────────────────────────────────────────────────────
log "9. 残留核对"
{
  echo "## 残留核对 $(date -Is)"
  echo "--- ss -ltnp 13277-13280 ---"; ss -ltnp 2>/dev/null | grep -E ':(13277|13278|13279|13280)\b' || echo "(空)"
  echo "--- ps 里带 13277-13280 的 DSH 进程 ---"
  ps -eo pid,args | grep -E 'dsh/lib/bin\.js web' | grep -E '13277|13278|13279|13280' | grep -v grep || echo "(空)"
  echo "--- ps 里带 chk-h1 的进程（排除本脚本自己）---"
  ps -eo pid,args | grep chk-h1 | grep -v 'grep' | grep -v "run-check.sh" | grep -v "$$" || echo "(空)"
  echo "--- 隔离目录 $ISO ---"; ls -la "$ISO" 2>/dev/null || echo "(无)"
  echo "--- 我的克隆 git 状态（只应有未跟踪的 check-runtime-chk.mjs）---"; git -C "$REPO" status --porcelain | head -5
  echo "--- 我的克隆有没有标签 ---"; git -C "$REPO" tag | head -3; echo "(以上为空=没打标签)"
  echo "--- 集成工作树 HEAD（复核没被我的操作改动）---"; git -C "$LEAD_WT" log --oneline -1
  echo "（检查者没有跑过任何 git commit/push/tag；以上只是复核。）"
} | tee "$EV/24-residue-after.log"
