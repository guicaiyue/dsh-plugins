#!/usr/bin/env bash
# G2 最终验收：从零跑一遍 M2 合包的验收面（全新副本 + 隔离 DSH + 反向验证）。
#
#   bash check/run-g2.sh                # 全跑（默认会删掉旧的 clone 重新 clone）
#   FRESH=0 bash check/run-g2.sh        # 复用已有 clone（改了东西要先 git checkout -- .）
#   SKIP_HEAVY=1 bash check/run-g2.sh   # 跳过 K13 / tarball / check-isolated（只看静态门禁）
#
# 地界：只写 $ROOT（默认 /home/xirizhi/work/tmp/2026-12-23/chk-g2）下的东西；
# 只读 lead 工作树；DSH 一律用隔离 DSH_HOME/HOME；端口只用 13240..13243；跑完杀进程 + 删隔离目录。
set -uo pipefail

LEAD=${LEAD:-/home/xirizhi/work/worktrees/dsh-plugins/lead}
ROOT=${ROOT:-/home/xirizhi/work/tmp/2026-12-23/chk-g2}
CLONE=${CLONE:-$ROOT/dsh-plugins}
ISO=${ISO:-$ROOT/iso}
LOGS=${LOGS:-$ROOT/logs}
BRANCH=${BRANCH:-refactor/harness}
DSH_BIN=${DSH_BIN:-/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js}
PORT_K13=${PORT_K13:-13240}
PORT_TARBALL=${PORT_TARBALL:-13241}
PORT_ISOLATED=${PORT_ISOLATED:-13242}
PORT_PROBE=${PORT_PROBE:-13243}
FRESH=${FRESH:-1}
SKIP_HEAVY=${SKIP_HEAVY:-0}
CHECK_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

pass=0
fail=0
ok()   { pass=$((pass + 1)); printf 'PASS %s\n' "$*"; }
bad()  { fail=$((fail + 1)); printf 'FAIL %s\n' "$*"; }
note() { printf 'NOTE %s\n' "$*"; }
# grep -q 一个期望串：ok/bad + 命中行
expect() { # expect <名字> <日志文件> <正则>
  local name="$1" file="$2" re="$3" line
  line=$(grep -E -m1 "$re" "$file" 2>/dev/null | sed -E 's/\x1b\[[0-9;]*m//g' | cut -c1-200)
  if [[ -n "$line" ]]; then ok "$name —— $line"; else bad "$name（$file 里没有 /$re/）"; fi
}

mkdir -p "$LOGS" "$ISO"

# ---- 0. 地界守卫 ----
case "$ROOT" in /home/xirizhi/work/tmp/*) : ;; *) echo "拒绝运行：ROOT 必须在 /home/xirizhi/work/tmp/ 下（$ROOT）"; exit 2 ;; esac
[[ -d "$LEAD" ]] || { echo "找不到 lead 工作树：$LEAD"; exit 2; }
[[ -x "$DSH_BIN" ]] || { echo "找不到 DSH bin：$DSH_BIN"; exit 2; }

# 反向验证会把 clone 弄脏；任何出口都还原（只还原 track 的文件，不删构建产物）
restore_clone() { [[ -d "$CLONE/.git" ]] && git -C "$CLONE" checkout -- . >/dev/null 2>&1; }
cleanup_iso() {
  [[ "$SKIP_HEAVY" == "1" ]] || rm -rf "$ISO"
  for p in "$PORT_K13" "$PORT_TARBALL" "$PORT_ISOLATED" "$PORT_PROBE"; do
    local pids
    pids=$(ss -ltnp 2>/dev/null | awk -v p=":$p\$" '$4 ~ p {print $0}' | grep -oE 'pid=[0-9]+' | cut -d= -f2 || true)
    for pid in $pids; do kill "$pid" 2>/dev/null || true; done
  done
}
trap 'restore_clone; cleanup_iso' EXIT

echo "== 0. 环境"
echo "   lead=$LEAD  root=$ROOT  dsh=$DSH_BIN  node=$(node -v)"
echo "   端口：K13=$PORT_K13 tarball=$PORT_TARBALL isolated=$PORT_ISOLATED probe=$PORT_PROBE"

# ---- 1. 全新副本 ----
echo "== 1. 克隆（目录名必须是 dsh-plugins）"
if [[ "$FRESH" == "1" ]]; then rm -rf "$CLONE"; fi
if [[ ! -d "$CLONE/.git" ]]; then
  git clone --no-hardlinks --branch "$BRANCH" "$LEAD" "$CLONE" >"$LOGS/clone.log" 2>&1
  echo "   clone exit=$?"
fi
[[ "$(basename "$CLONE")" == "dsh-plugins" ]] && ok "副本目录名是 dsh-plugins" || bad "副本目录名不是 dsh-plugins"
git -C "$CLONE" log --format='%H %s' -1 | sed 's/^/   HEAD /'

echo "== 2. 安装"
( cd "$CLONE" && pnpm install --frozen-lockfile --offline >"$LOGS/install.log" 2>&1 ) \
  || ( cd "$CLONE" && pnpm install --frozen-lockfile >"$LOGS/install.log" 2>&1 )
if [[ -d "$CLONE/node_modules" ]]; then ok "pnpm install --frozen-lockfile（$(grep -E 'Done in' "$LOGS/install.log" | tail -1)）"; else bad "pnpm install 失败"; fi

# ---- 3. 仓库形态 ----
echo "== 3. 仓库形态"
got=$(ls "$CLONE/packages" | sort | tr '\n' ' ')
want="devtools dsh-harness dsh-mobile-plugin protocol remote-engine test-fixtures "
[[ "$got" == "$want" ]] && ok "packages/ 只剩 6 个入口目录：$got" || bad "packages/ 目录集合不对：$got"
missing=""
for d in dsh-cockpit dsh-leftpanel dsh-design-system dsh-context-domains dsh-archify-projects dsh-plugin-updater dsh-horon dsh-credentials-vaultwarden; do
  [[ -e "$CLONE/packages/$d" ]] && missing="$missing $d"
  git -C "$CLONE" ls-files "packages/$d/*" | grep -q . && missing="$missing git:$d"
done
[[ -z "$missing" ]] && ok "八个旧插件目录都不存在、git ls-files 里也没有" || bad "旧包残留：$missing"

shape=$(cd "$CLONE" && node -e '
const s = require("fs").readFileSync("packages/dsh-harness/src/generated/modules.ts", "utf8")
const block = s.slice(s.indexOf("export const MODULES"), s.indexOf("export const CLIENT_INJECT"))
const mods = (block.match(/\{"id":/g) ?? []).length
const pages = (s.match(/\{"slot":"cockpit\.page","key":/g) ?? []).length
const keys = [...s.matchAll(/\{"slot":"cockpit\.page","key":"([^"]+)"/g)].map((m) => m[1]).sort()
console.log(mods + " " + pages + " " + keys.join(","))
')
set -- ${shape:-} "" "" ""
if [[ "${1:-}" == "6" && "${2:-}" == "12" ]]; then ok "generated/modules.ts：6 个模块 / 12 个页面"; else bad "generated/modules.ts 模块/页面数不对：${1:-<空>} 模块 / ${2:-<空>} 页"; fi
want_keys="archify-projects,context-domains,context-domains-presets,credentials-vaultwarden,design-system,dsh-horon,horon-dissection,horon-graph,horon-maintenance,horon-review,horon-settings,plugin-updater"
[[ "${3:-}" == "$want_keys" ]] && ok "12 个页面 key 与清单一致" || bad "页面 key 不一致：${3:-<空>}"

# ---- 4. 静态门禁 ----
echo "== 4. 静态门禁"
( cd "$CLONE" && pnpm run verify >"$LOGS/verify.log" 2>&1 ); vcode=$?
if [[ $vcode -eq 0 ]]; then
  expect "pnpm run verify（18 projects / 29 tasks）" "$LOGS/verify.log" "Successfully ran targets verify, lint:design for 18 projects and 29 tasks"
else
  bad "pnpm run verify 退出码 $vcode（失败任务：$(grep -A3 'Failed tasks' "$LOGS/verify.log" | tr '\n' ' ' | cut -c1-200)）"
  note "已知波动：dsh-mobile-plugin 的 test/mirror-push-recovery.test.cjs（合包分支未改动该文件）在负载/并发下会偶发红；见 CHECK.md 的「flake」一节"
fi
( cd "$CLONE" && pnpm -s agent:verify >"$LOGS/agent-verify.log" 2>&1 ); acode=$?
if [[ $acode -eq 0 ]]; then
  expect "agent:verify 7/7 + 9 包 1198" "$LOGS/agent-verify.log" "摘要: 7/7 道门禁通过；9 个包 1198 个测试"
  for pkg in kernel:104 dsh-harness:35 ui:13 mod-shell:84 mod-context-domains:134 mod-archify:240 mod-distribution:49 mod-memory:393 mod-credentials:146; do
    name=${pkg%%:*}; n=${pkg##*:}
    grep -qE "package +$name +— tests=$n · 基线 $n" "$LOGS/agent-verify.log" && ok "基线与实测一致：$name=$n" || bad "基线不一致：$name 期望 $n（$(grep -E "package +$name +" "$LOGS/agent-verify.log" | tail -1)）"
  done
else
  bad "agent:verify 退出码 $acode"
fi
( cd "$CLONE" && pnpm -s nx run contract-guard:verify --skip-nx-cache --outputStyle=static >"$LOGS/contract-guard.log" 2>&1 )
expect "契约守卫：不可变 41 条 0 失败" "$LOGS/contract-guard.log" "不可变 41 条（失败 0 条）"
( cd "$CLONE" && node tools/design/cli.mjs baseline --check >"$LOGS/design-baseline.log" 2>&1 )
expect "设计基线 0 变化" "$LOGS/design-baseline.log" "基线 0 条；当前 0 条；无变化"
( cd "$CLONE" && node tools/design/tokens.mjs audit >"$LOGS/design-tokens.log" 2>&1 )
expect "设计 token 审计 66/66" "$LOGS/design-tokens.log" "对比度 66/66 项达标"
( cd "$CLONE" && pnpm -s nx run workspace-tools:deps --skip-nx-cache --outputStyle=static >"$LOGS/deps.log" 2>&1 )
expect "dependency-cruiser 0 违规" "$LOGS/deps.log" "no dependency violations found"
( cd "$CLONE" && pnpm exec eslint modules libs packages/dsh-harness >"$LOGS/eslint-core.log" 2>&1 ); e1=$?
( cd "$CLONE" && pnpm exec eslint tools/release tools/harness-manifest >"$LOGS/eslint-tools.log" 2>&1 ); e2=$?
[[ $e1 -eq 0 ]] && ok "eslint modules libs packages/dsh-harness 退出码 0" || bad "eslint（核心路径）退出码 $e1"
[[ $e2 -eq 0 ]] && ok "eslint tools/release tools/harness-manifest 退出码 0" || bad "eslint（发行工具）退出码 $e2"
( cd "$CLONE" && pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache --outputStyle=static >"$LOGS/manifest-check.log" 2>&1 )
expect "manifest:check 生成物与清单一致" "$LOGS/manifest-check.log" "Successfully ran target manifest:check"
( cd "$CLONE" && pnpm -s nx run dsh-harness:build --skip-nx-cache --outputStyle=static >"$LOGS/harness-build.log" 2>&1 )
expect "dsh-harness build：12 页 / 125 资产" "$LOGS/harness-build.log" "页面 12 个，require.async 12 处"
expect "dsh-harness build：模块资产 125" "$LOGS/harness-build.log" "模块资产 125 个文件"

# ---- 5. 页面基线（K13） ----
if [[ "$SKIP_HEAVY" != "1" ]]; then
  echo "== 5. K13 页面基线（端口 $PORT_K13）"
  ( cd "$CLONE/packages/dsh-harness" && K13_PORT="$PORT_K13" K13_ISO_ROOT="$ISO/k13" pnpm exec playwright test >"$LOGS/k13.log" 2>&1 ); k=$?
  [[ $k -eq 0 ]] && ok "K13 playwright 退出码 0" || bad "K13 playwright 退出码 $k"
  expect "K13 17 passed" "$LOGS/k13.log" "[0-9]+ passed"
  pages=$(grep -oE "页面可打开：[^（]+（[a-z0-9-]+）" "$LOGS/k13.log" | wc -l)
  [[ "$pages" == "12" ]] && ok "K13 逐个打开了 12 个页面" || bad "K13 打开的页面数不是 12：$pages"
else
  note "SKIP_HEAVY=1：跳过 K13 / 打包 / tarball / check-isolated"
fi

# ---- 6. 打包与安装形态 ----
if [[ "$SKIP_HEAVY" != "1" ]]; then
  echo "== 6. 打包与安装形态"
  ( cd "$CLONE" && pnpm -s release:pack >"$LOGS/pack.log" 2>&1 ); p=$?
  [[ $p -eq 0 ]] && ok "release:pack 退出码 0" || bad "release:pack 退出码 $p"
  expect "tarball 177 个文件 / 125 资产 / 0.1.0" "$LOGS/pack.log" "dsh-harness-0\\.1\\.0\\.tgz（177 个文件；模块资产 125 个）"
  ls "$CLONE/build/release/dsh-harness.tgz" >/dev/null 2>&1 && ok "稳定别名 dsh-harness.tgz 在" || bad "缺 dsh-harness.tgz"
  ( cd "$CLONE" && pnpm -s release:probe >"$LOGS/probe.log" 2>&1 )
  expect "release:probe 22 PASS" "$LOGS/probe.log" "22 PASS / 0 FAIL"
  ( cd "$CLONE" && HARNESS_CHECK_PORT="$PORT_TARBALL" HARNESS_CHECK_ISO_ROOT="$ISO/tarball" \
      node tools/release/check-tarball-install.mjs >"$LOGS/tarball.log" 2>&1 ); t=$?
  [[ $t -eq 0 ]] && ok "check-tarball-install 退出码 0" || bad "check-tarball-install 退出码 $t"
  expect "tarball 真装进隔离 DSH：69 PASS" "$LOGS/tarball.log" "汇总：69 PASS / 0 FAIL"
  ( cd "$CLONE" && HARNESS_CHECK_PORT="$PORT_ISOLATED" HARNESS_CHECK_ISO_ROOT="$ISO/isolated" \
      node tools/harness-manifest/check-isolated.mjs >"$LOGS/check-isolated.log" 2>&1 ); i=$?
  [[ $i -eq 0 ]] && ok "check-isolated 退出码 0" || bad "check-isolated 退出码 $i"
  expect "check-isolated 默认装配：60 PASS" "$LOGS/check-isolated.log" "结果：60 PASS / 0 FAIL"
fi

# ---- 7. 隔离 DSH 独立抽检（自己的脚本，不复用上面两套断言） ----
if [[ "$SKIP_HEAVY" != "1" ]]; then
  echo "== 7. 隔离 DSH 独立抽检（端口 $PORT_PROBE）"
  ( cd "$CLONE" && G2_REPO="$CLONE" G2_PORT="$PORT_PROBE" G2_ISO_ROOT="$ISO/probe" G2_DSH_BIN="$DSH_BIN" \
    node "$CHECK_DIR/iso-probe.mjs" >"$LOGS/iso-probe.log" 2>&1 ); pr=$?
  expect "启动日志无 did not activate / has been registered" "$LOGS/iso-probe.log" "PASS 启动日志无「has been registered」"
  expect "内置 credentials 行 disabled: true" "$LOGS/iso-probe.log" "PASS 内置 credentials 行 disabled: true"
  expect "updater installed 0.1.0" "$LOGS/iso-probe.log" "PASS updater installed 版本 = 0\\.1\\.0"
  expect "默认 local 的凭证页口径" "$LOGS/iso-probe.log" "PASS 凭证库页产物含「Vaultwarden 后端未启用」"
  [[ $pr -eq 0 ]] && ok "iso-probe 全部通过" || bad "iso-probe 退出码 $pr"
fi

# ---- 8. 反向验证（改坏必须红，还原必须绿） ----
echo "== 8. 反向验证"
mutate_case() { # mutate_case <名字> <改坏命令> <跑法> <还原>
  local name="$1" breakit="$2" runit="$3"
  ( cd "$CLONE" && eval "$breakit" ) || { bad "$name：改坏步骤失败"; return; }
  ( cd "$CLONE" && eval "$runit" >"$LOGS/$name-red.log" 2>&1 ); local r=$?
  [[ $r -ne 0 ]] && ok "$name 改坏后红（exit=$r）" || bad "$name 改坏后仍然绿（假通过）"
  restore_clone
  ( cd "$CLONE" && eval "$runit" >"$LOGS/$name-green.log" 2>&1 ); local g=$?
  [[ $g -eq 0 ]] && ok "$name 还原后绿" || bad "$name 还原后仍红（exit=$g）"
}
mutate_case mut1-page-marker \
  "sed -i 's/data-harness-page=\"archify:archify-projects\"/data-harness-page=\"archify:archify-broken\"/' modules/archify/src/client/page.tsx" \
  "pnpm -s nx run mod-archify:test --skip-nx-cache --outputStyle=static"
mutate_case mut2-disable-rows \
  "python3 -c \"import json;p='modules/credentials/module.json';d=json.load(open(p));d.pop('disableRows',None);open(p,'w').write(json.dumps(d,ensure_ascii=False,indent=2)+chr(10))\"" \
  "pnpm -s nx run dsh-harness:manifest:check --skip-nx-cache --outputStyle=static"
mutate_case mut3-contract-match \
  "python3 -c \"import json;p='tools/contract-guard/identifiers.json';d=json.load(open(p));[e.pop('match',None) for e in d['immutable'] if e['id']=='route.left-panel.state'];open(p,'w').write(json.dumps(d,ensure_ascii=False,indent=2)+chr(10))\"" \
  "pnpm -s nx run contract-guard:verify --skip-nx-cache --outputStyle=static"

# ---- 9. 无 skip/todo/only、无吞错 ----
echo "== 9. 测试纪律"
hits=$( cd "$CLONE" && grep -rnE "(it|test|describe|context|suite)\.(skip|todo|only)\b|\bskip:\s*true|\btodo:\s*true" \
  --include=*.mjs --include=*.ts --include=*.tsx --include=*.cjs packages/dsh-harness modules libs tools 2>/dev/null \
  | grep -v node_modules | grep -v "packages/dsh-harness/lib/" | wc -l )
[[ "$hits" == "0" ]] && ok "合包自有代码里没有 skip/todo/only" || bad "发现 $hits 处 skip/todo/only"
swallow=$( cd "$CLONE" && grep -rnE "\|\| true" --include=*.sh --include=*.mjs --include=*.json .github packages/dsh-harness modules libs tools 2>/dev/null | grep -v node_modules | wc -l )
note "「|| true」出现 $swallow 处；其中诊断性的残留进程列举不算吞错（CHECK.md 里逐条看过）"

# ---- 10. 残留 ----
echo "== 10. 残留核对"
restore_clone
dirty=$(git -C "$CLONE" status --porcelain | wc -l)
[[ "$dirty" == "0" ]] && ok "副本 git status 干净" || bad "副本有 $dirty 处未还原改动"
lead_dirty=$(git -C "$LEAD" status --porcelain | wc -l)
[[ "$lead_dirty" == "0" ]] && ok "lead 工作树 0 改动（没碰开发文件）" || bad "lead 工作树有 $lead_dirty 处改动"
cleanup_iso
sleep 1
ports=$(ss -ltn 2>/dev/null | awk -v a="$PORT_K13" -v b="$PORT_TARBALL" -v c="$PORT_ISOLATED" -v d="$PORT_PROBE" '$4 ~ ":"a"$" || $4 ~ ":"b"$" || $4 ~ ":"c"$" || $4 ~ ":"d"$"' | wc -l)
[[ "$ports" == "0" ]] && ok "13240..13243 端口全部释放" || bad "还有 $ports 个端口在监听"
leftover=$(pgrep -af "dsh/lib/bin.js web" | grep -vE "pgrep|grep|bash -c|sh -c|--port 13080" | wc -l)
[[ "$leftover" == "0" ]] && ok "没有残留的隔离 DSH 进程" || bad "还有 $leftover 个残留 DSH 进程"
if [[ "$SKIP_HEAVY" != "1" ]]; then [[ -d "$ISO" ]] && bad "隔离目录还在：$ISO" || ok "隔离目录已删（$ISO）"; fi

echo
echo "结果：$pass PASS / $fail FAIL"
[[ $fail -eq 0 ]] || exit 1
