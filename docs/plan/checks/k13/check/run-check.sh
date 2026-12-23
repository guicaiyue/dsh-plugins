#!/usr/bin/env bash
# K13 检查复现脚本（检查子代理 k13-check 的全部探测，从零可重跑）。
#
# 做法：在 /home/xirizhi/work/tmp/2026-12-23/chk-k13 下搭一份 K13 测试的**仿真副本**：
#   - 复制 packages/dsh-harness/tests/pages 与 package.json；
#   - 其余七个包 symlink 回只读工作树，archify 复制一份（它需要构建产物）；
#   - 只改副本 start-dsh.mjs 的两个常量：ISO_ROOT → chk-k13/iso，PORT → 13197（不动工作树一个字节）。
# 然后依次跑：静态核对 → 绿跑 → 3 条反向验证（开发没做过的破坏方式）→ 2 条「应该绿」的缺口探测
# → 还原后带敌意 DSH_HOME 再绿跑 → 核对 ~/.dsh、端口、进程、工作树。
#
# 只读被检查的工作树；只写 chk-k13/ 与本脚本所在目录。运行约 6 分钟。
set -uo pipefail

WT=/home/xirizhi/work/worktrees/dsh-plugins/k13
CHK=/home/xirizhi/work/tmp/2026-12-23/chk-k13
PW="$WT/node_modules/.bin/playwright"
DSH_HOME_AMBIENT="${DSH_HOME:-<unset>}"

# 规则要求：无条件把 DSH_HOME 钉到隔离目录（继承来的 ~/.dsh 不许用）。
# 真正生效的拒绝在 start-dsh.mjs 的 assertIsolatedHome()：它让子进程回报自己读到的值。
export DSH_HOME="$CHK/home"
echo "环境：ambient DSH_HOME=${DSH_HOME_AMBIENT} → 本脚本 export DSH_HOME=${DSH_HOME}"

if [ ! -x "$PW" ]; then echo "找不到 playwright：$PW"; exit 2; fi

pass=0
fail=0
ok() { printf 'PASS  %s\n' "$*"; pass=$((pass + 1)); }
bad() { printf 'FAIL  %s\n' "$*"; fail=$((fail + 1)); }
check_contains() { # file needle label
  if grep -aqF -- "$2" "$1"; then ok "$3"; else bad "$3（日志里没有：$2）"; fi
}
check_absent() { # file needle label
  if grep -aqF -- "$2" "$1"; then bad "$3（日志里意外出现：$2）"; else ok "$3"; fi
}

run_pw() { # logname [playwright args...] ; 可用 OVERRIDE=<pkg=dir> 传包覆盖
  local name="$1"; shift
  local log="$CHK/logs/$name.log"
  ( cd "$CHK/sim/packages/dsh-harness" && K13_PACKAGE_OVERRIDE="${OVERRIDE:-}" timeout 600 "$PW" test "$@" ) >"$log" 2>&1
  local rc=$?
  echo "================ $name (exit=$rc) ================"
  grep -aE '使用包覆盖|隔离 DSH 已启动|DSH_HOME=|✓|✘|passed|failed|合计：|清理：|缺失页面|多出标签|不在驾驶舱标签里|不在白名单里的控制台 error|failed responses=|已清掉 Playwright' "$log" \
    | cut -c1-240 | head -24
  echo
  return $rc
}

make_design_system_copy() { # name
  rm -rf "$CHK/reverse/$1"
  cp -a "$WT/packages/dsh-design-system" "$CHK/reverse/$1"
  rm -rf "$CHK/reverse/$1/node_modules"
}

# ── 0. 重建仿真副本 ──────────────────────────────────────────────────────────
rm -rf "$CHK"
mkdir -p "$CHK/sim/packages/dsh-harness/tests" "$CHK/iso" "$CHK/reverse" "$CHK/logs"
cp -a "$WT/packages/dsh-harness/tests/pages" "$CHK/sim/packages/dsh-harness/tests/pages"
cp -a "$WT/packages/dsh-harness/package.json" "$CHK/sim/packages/dsh-harness/package.json"
for p in dsh-cockpit dsh-leftpanel dsh-design-system dsh-context-domains dsh-horon dsh-plugin-updater dsh-credentials-vaultwarden; do
  ln -s "$WT/packages/$p" "$CHK/sim/packages/$p"
done
cp -a "$WT/packages/dsh-archify-projects" "$CHK/sim/packages/dsh-archify-projects"
rm -rf "$CHK/sim/packages/dsh-archify-projects/node_modules"
ln -s "$WT/node_modules" "$CHK/sim/node_modules"
node -e '
const fs = require("fs"); const f = process.argv[1];
let s = fs.readFileSync(f, "utf8");
s = s.replace("export const ISO_ROOT = \x27/home/xirizhi/work/tmp/2026-12-23/iso-k13\x27", "export const ISO_ROOT = \x27/home/xirizhi/work/tmp/2026-12-23/chk-k13/iso\x27");
s = s.replace("export const PORT = 13187", "export const PORT = 13197");
fs.writeFileSync(f, s);
' "$CHK/sim/packages/dsh-harness/tests/pages/start-dsh.mjs"
echo "--- 副本 vs 原件的唯一差异（应只有 ISO_ROOT 与 PORT 两行）---"
diff "$WT/packages/dsh-harness/tests/pages/start-dsh.mjs" "$CHK/sim/packages/dsh-harness/tests/pages/start-dsh.mjs" || true
echo

# ── 1. 静态核对：baseline vs identifiers / catalog source 行 / 有无 skip ───────
cat > "$CHK/compare.mjs" <<'EOF'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const WT = process.argv[2]
const read = (p) => readFileSync(path.join(WT, p), 'utf8')
const baseline = JSON.parse(read('packages/dsh-harness/tests/pages/baseline.json'))
const ids = JSON.parse(read('tools/contract-guard/identifiers.json'))
const cp = ids.immutable.filter((x) => x.kind === 'cockpit-page-key')
const bkeys = baseline.cockpit.pages.map((p) => p.key)
const values = cp.map((x) => x.value)
const sameSet = bkeys.length === values.length && new Set(bkeys).size === bkeys.length && bkeys.every((k) => values.includes(k))
console.log(`baseline pages=${bkeys.length}  identifiers cockpit-page-key=${cp.length}  同集合=${sameSet}`)
console.log(`baseline keys（运行期顺序）=${JSON.stringify(bkeys)}`)
console.log(`identifiers values（清单顺序）=${JSON.stringify(values)}`)
console.log(`baseline labels=${JSON.stringify(baseline.cockpit.pages.map((p) => p.label))}`)
console.log(`identifiers 条目里是否有 label/order 字段=${JSON.stringify(cp.some((x) => 'label' in x || 'order' in x))}`)
const cat = await import(pathToFileURL(path.join(WT, 'packages/dsh-harness/tests/pages/page-catalog.mjs')).href)
let badSource = 0
for (const entry of cat.PAGE_CATALOG) {
  const [file, line] = entry.source.split(':')
  const text = read(file).split('\n')[Number(line) - 1] ?? ''
  if (!text.includes('cockpit.page')) {
    badSource += 1
    console.log(`source 行不是 cockpit.page 登记：${entry.key} ${entry.source} -> ${text.trim()}`)
  }
}
console.log(`catalog 10 条 source 行都是 cockpit.page 登记行=${badSource === 0}`)
const orderMismatch = cat.PAGE_CATALOG.filter((p, i) => baseline.cockpit.pages[i]?.key !== p.key).map((p) => p.key)
console.log(`catalog 顺序与 baseline 顺序一致=${orderMismatch.length === 0}`)
if (!sameSet || badSource !== 0 || orderMismatch.length !== 0 || bkeys.length !== 10) process.exit(1)
EOF
echo "== 静态核对 =="
if node "$CHK/compare.mjs" "$WT"; then
  ok "baseline 10 key 与 identifiers.json 的 10 条 cockpit.page.* 同集合；catalog 10 条 source 行都是真实登记行；顺序与 catalog 一致"
else
  bad "baseline / identifiers / catalog 静态核对不通过"
fi
if grep -qE '\.skip|\.only|test\.todo|fixme|\|\| true' "$WT/packages/dsh-harness/tests/pages/"*.mjs; then
  bad "测试里出现 skip/only/todo/fixme/|| true"
else
  ok "测试里没有 skip/only/todo/fixme/|| true"
fi
echo "测试声明处（test(）=$(grep -cE '^test\(|^  test\(' "$WT/packages/dsh-harness/tests/pages/pages.spec.mjs")，expect 调用=$(grep -c 'expect(' "$WT/packages/dsh-harness/tests/pages/pages.spec.mjs")（3 处声明 → 12 条测试）"
echo "绝对路径引用（tests/pages 内）："
grep -rnoE '/home/xirizhi/[A-Za-z0-9_./-]+|/usr/bin/[A-Za-z0-9_.-]+' "$WT/packages/dsh-harness/tests/pages" | sort -u | cut -c1-160 || true
if grep -rq '/home/xirizhi/Projects' "$WT/packages/dsh-harness/tests/pages"; then
  bad "tests/pages 里引用了主工作区 /home/xirizhi/Projects"
else
  ok "tests/pages 里没有引用主工作区路径"
fi
echo

# ── 2. 绿跑（复现验收 1）─────────────────────────────────────────────────────
echo "== 绿跑 1 =="
run_pw green1; rc=$?
[ $rc -eq 0 ] && ok "绿跑 1 退出码 0" || bad "绿跑 1 退出码 $rc"
check_contains "$CHK/logs/green1.log" "12 passed" "绿跑 1：12 passed"
check_contains "$CHK/logs/green1.log" "合计：控制台 error 0；未捕获异常 0；失败请求 0（白名单命中 4 条）" "绿跑 1：控制台 0 error / 0 未捕获异常 / 0 失败请求（白名单命中 4 条）"
check_contains "$CHK/logs/green1.log" "DSH 进程 /proc environ 已核对" "绿跑 1：DSH 进程 /proc environ 里 DSH_HOME 是隔离目录"
check_contains "$CHK/logs/green1.log" "清理：DSH 与假 Vaultwarden 已停止；端口 13197 空闲" "绿跑 1：清理并确认端口 13197 空闲"

# ── 3. 反向验证（换开发没做过的三种破坏）────────────────────────────────────
echo "== 反向 P1：页面挂载时打一条非资源类 console.error =="
make_design_system_copy p1-console
node -e '
const fs = require("fs"); const f = process.argv[1]; let s = fs.readFileSync(f, "utf8");
const needle = "    function DesignPage(props) {\n";
if (!s.includes(needle)) throw new Error("needle not found");
s = s.replace(needle, needle + "      console.error(\"K13-CHK 注入：设计系统页面挂载时的控制台错误\")\n");
fs.writeFileSync(f, s);
' "$CHK/reverse/p1-console/client/client.js"
diff "$WT/packages/dsh-design-system/client/client.js" "$CHK/reverse/p1-console/client/client.js" | head -4 || true
OVERRIDE="dsh-design-system=$CHK/reverse/p1-console" run_pw p1-red -g "页面可打开：设计系统"; rc=$?
[ $rc -ne 0 ] && ok "P1 退出码非 0（$rc）" || bad "P1 应该红，实际退出码 0"
check_contains "$CHK/logs/p1-red.log" "页面「设计系统」（design-system）检查失败" "P1：失败信息点名「设计系统」（design-system）"
check_contains "$CHK/logs/p1-red.log" "有不在白名单里的控制台 error" "P1：按「不在白名单里的控制台 error」判红"
check_contains "$CHK/logs/p1-red.log" "K13-CHK 注入：设计系统页面挂载时的控制台错误" "P1：日志里能看到注入的 console.error 原文"

echo "== 反向 P2：两条非白名单失败请求（未知端点 404 + 白名单同路径但 POST/404）=="
make_design_system_copy p2-http
node -e '
const fs = require("fs"); const f = process.argv[1]; let s = fs.readFileSync(f, "utf8");
const needle = "    function DesignPage(props) {\n";
if (!s.includes(needle)) throw new Error("needle not found");
s = s.replace(needle, needle + "      fetch(\"/dsh-horon/_dsh/chk-unknown-endpoint\").catch(() => {})\n      fetch(\"/dsh-horon/_dsh/graph\", { method: \"POST\" }).catch(() => {})\n");
fs.writeFileSync(f, s);
' "$CHK/reverse/p2-http/client/client.js"
diff "$WT/packages/dsh-design-system/client/client.js" "$CHK/reverse/p2-http/client/client.js" | head -5 || true
OVERRIDE="dsh-design-system=$CHK/reverse/p2-http" run_pw p2-red -g "页面可打开：设计系统"; rc=$?
[ $rc -ne 0 ] && ok "P2 退出码非 0（$rc）" || bad "P2 应该红，实际退出码 0"
check_contains "$CHK/logs/p2-red.log" "页面「设计系统」（design-system）检查失败" "P2：失败信息点名「设计系统」（design-system）"
check_contains "$CHK/logs/p2-red.log" "/dsh-horon/_dsh/chk-unknown-endpoint" "P2：未知端点 404 未被放行（路径与白名单不同）"
check_contains "$CHK/logs/p2-red.log" '"method":"POST"' "P2：白名单同路径的 POST/404 未被放行（状态码不同）"
check_contains "$CHK/logs/p2-red.log" "有不在白名单里的控制台 error" "P2：按「不在白名单里的控制台 error」判红"

echo "== 反向 P3：把「设计系统」在驾驶舱里的标签名改掉 =="
make_design_system_copy p3-label
node -e '
const fs = require("fs"); const f = process.argv[1]; let s = fs.readFileSync(f, "utf8");
const needle = "      nav: \x27设计系统\x27,";
if (!s.includes(needle)) throw new Error("needle not found");
s = s.replace(needle, "      nav: \x27设计系统（CHK 改名）\x27,");
fs.writeFileSync(f, s);
' "$CHK/reverse/p3-label/client/client.js"
diff "$WT/packages/dsh-design-system/client/client.js" "$CHK/reverse/p3-label/client/client.js" | head -4 || true
OVERRIDE="dsh-design-system=$CHK/reverse/p3-label" run_pw p3-red -g "驾驶舱标签与 baseline 一致|页面可打开：设计系统"; rc=$?
[ $rc -ne 0 ] && ok "P3 退出码非 0（$rc）" || bad "P3 应该红，实际退出码 0"
check_contains "$CHK/logs/p3-red.log" "缺失页面：设计系统（design-system）" "P3：标签不一致报「缺失页面：设计系统（design-system）」"
check_contains "$CHK/logs/p3-red.log" "多出标签：设计系统（CHK 改名）" "P3：标签不一致报「多出标签：设计系统（CHK 改名）」"
check_contains "$CHK/logs/p3-red.log" "不在驾驶舱标签里" "P3：该页测试点名页面并报不在标签里"

# ── 4. 两个「应该绿」的缺口探测 ───────────────────────────────────────────────
echo "== 缺口 P4：只改运行期 cockpit key（标签/选择器/插件不变）=="
make_design_system_copy p4-key
node -e '
const fs = require("fs"); const f = process.argv[1]; let s = fs.readFileSync(f, "utf8");
const needle = "{ name: \x27cockpit.page\x27, key: \x27design-system\x27, order: 5,";
if (!s.includes(needle)) throw new Error("needle not found");
s = s.replace(needle, "{ name: \x27cockpit.page\x27, key: \x27design-system-CHK\x27, order: 5,");
fs.writeFileSync(f, s);
' "$CHK/reverse/p4-key/client/client.js"
diff "$WT/packages/dsh-design-system/client/client.js" "$CHK/reverse/p4-key/client/client.js" | head -4 || true
OVERRIDE="dsh-design-system=$CHK/reverse/p4-key" run_pw p4-key -g "驾驶舱标签与 baseline 一致|页面可打开：设计系统"; rc=$?
[ $rc -eq 0 ] && ok "P4（缺口）：运行期 key 改名后测试仍绿 —— baseline 的 key 没有和运行时对照" || bad "P4 意外变红（$rc）：那说明 key 有被校验"

echo "== 缺口 Q：改 baseline 的机器字段（recordedAt/dshHome）+ 改 catalog 的标签/白名单默认值 =="
P="$CHK/sim/packages/dsh-harness/tests/pages"
cp "$P/baseline.json" "$CHK/baseline.orig.json"
cp "$P/page-catalog.mjs" "$CHK/page-catalog.orig.mjs"
node -e '
const fs = require("fs");
const bp = process.argv[1]; const cp = process.argv[2];
const b = JSON.parse(fs.readFileSync(bp, "utf8"));
b.recordedAt = "1970-01-01T00:00:00.000Z";
b.dshHome = "/nonexistent/chk-k13-machine";
fs.writeFileSync(bp, JSON.stringify(b, null, 2) + "\n");
let c = fs.readFileSync(cp, "utf8");
c = c.replace("label: \x27设计系统\x27,", "label: \x27设计系统（catalog 漂移）\x27,");
c = c.replace("export const DEFAULT_ALLOWED_FAILURES = [", "export const DEFAULT_ALLOWED_FAILURES = [\n  // CHK: 默认白名单被清空，模拟 catalog 漂移\n];\nconst __CHK_DEAD_DEFAULTS = [");
fs.writeFileSync(cp, c);
' "$P/baseline.json" "$P/page-catalog.mjs"
diff "$CHK/baseline.orig.json" "$P/baseline.json" | head -8 || true
diff "$CHK/page-catalog.orig.mjs" "$P/page-catalog.mjs" | head -12 || true
run_pw q-drift -g "驾驶舱标签与 baseline 一致|页面可打开：设计系统|页面可打开：Horon 图谱"; rc=$?
cp "$CHK/baseline.orig.json" "$P/baseline.json"
cp "$CHK/page-catalog.orig.mjs" "$P/page-catalog.mjs"
[ $rc -eq 0 ] && ok "Q（缺口）：baseline 机器字段与 catalog 默认白名单/标签被改后测试仍绿 —— 两份来源漂移不报警" || bad "Q 意外变红（$rc）"
check_contains "$CHK/logs/q-drift.log" "白名单命中 2 条" "Q：白名单实际取自 baseline.allowedFailures（catalog 默认值被清空仍放行 Horon 图谱 2 条）"

# ── 5. 还原后绿跑（带敌意 DSH_HOME）＋ 环境核对 ──────────────────────────────
echo "== 还原后绿跑 2（ambient DSH_HOME=/tmp/chk-k13-not-isolated）=="
find /home/xirizhi/.dsh -type f -printf '%p\n' 2>/dev/null | sort > "$CHK/dsh-home-before.txt"
DSH_HOME=/tmp/chk-k13-not-isolated run_pw final-green; rc=$?
find /home/xirizhi/.dsh -type f -printf '%p\n' 2>/dev/null | sort > "$CHK/dsh-home-after.txt"
[ $rc -eq 0 ] && ok "还原后绿跑退出码 0" || bad "还原后绿跑退出码 $rc"
check_contains "$CHK/logs/final-green.log" "12 passed" "还原后绿跑：12 passed"
check_contains "$CHK/logs/final-green.log" "合计：控制台 error 0；未捕获异常 0；失败请求 0（白名单命中 4 条）" "还原后绿跑：控制台 0 error / 0 未捕获异常 / 0 失败请求"
check_contains "$CHK/logs/final-green.log" "DSH_HOME=/home/xirizhi/work/tmp/2026-12-23/chk-k13/iso/home（DSH 进程 /proc environ 已核对）" "还原后绿跑：ambient DSH_HOME 是敌意值，DSH 进程实际仍是隔离目录"
check_contains "$CHK/logs/final-green.log" "清理：DSH 与假 Vaultwarden 已停止；端口 13197 空闲" "还原后绿跑：清理并确认端口 13197 空闲"

comm -13 "$CHK/dsh-home-before.txt" "$CHK/dsh-home-after.txt" > "$CHK/dsh-home-new.txt"
NEW=$(wc -l < "$CHK/dsh-home-new.txt")
if grep -qE 'chk-k13|iso-k13|dsh-harness' "$CHK/dsh-home-new.txt"; then
  bad "~/.dsh 在本次运行期间出现了可疑新文件：$(grep -E 'chk-k13|iso-k13|dsh-harness' "$CHK/dsh-home-new.txt" | head -5)"
else
  ok "~/.dsh 无本次测试相关新增（运行期间新增文件数 $NEW，均不含 chk-k13/iso-k13/dsh-harness；可能有其它会话并发写）"
fi
if [ -s "$CHK/dsh-home-new.txt" ]; then echo "  运行期间 ~/.dsh 新增（名字）："; head -10 "$CHK/dsh-home-new.txt"; fi

echo "== 收尾核对 =="
if ss -ltnp 2>/dev/null | grep -qE ':(13197)\b'; then bad "端口 13197 仍被占用"; else ok "ss -ltnp | grep 13197 为空"; fi
if pgrep -af 'dsh.*--port 13197' >/dev/null 2>&1; then bad "还有 --port 13197 的 DSH 进程：$(pgrep -af 'dsh.*--port 13197')"; else ok "没有 --port 13197 的 DSH 进程残留"; fi
if pgrep -af 'mock-vaultwarden.mjs' >/dev/null 2>&1; then bad "还有 mock-vaultwarden 进程残留"; else ok "没有 mock-vaultwarden 进程残留"; fi
ISO_LEFT=$(find "$CHK/iso" -mindepth 1 2>/dev/null | head -5)
if [ -z "$ISO_LEFT" ]; then ok "隔离目录 iso/ 已清空（home/home-user/stage/certs/artifacts 都删了）"; else bad "隔离目录还有残留：$ISO_LEFT"; fi
echo "--- 仿真包目录里的 Playwright 默认输出（每次跑完都会留下，见 CHECK.md 发现 5）---"
ls -la "$CHK/sim/packages/dsh-harness/test-results" 2>/dev/null || echo "(无)"
echo "--- 工作树：git diff --name-only（应为空 = 开发文件一个字节没改）---"
git -C "$WT" diff --name-only
if [ -z "$(git -C "$WT" diff --name-only)" ]; then ok "被检查的工作树没有已跟踪文件被改动"; else bad "工作树有已跟踪文件被改动"; fi
echo "--- 工作树：git status --porcelain ---"
git -C "$WT" status --porcelain
echo

echo "======== 汇总：PASS=$pass FAIL=$fail ========"
[ "$fail" -eq 0 ] || exit 1
