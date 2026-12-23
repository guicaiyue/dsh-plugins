#!/usr/bin/env bash
# K9（wp/k9）检查复跑脚本：从零重跑 CHECK.md 里的全部探测。
#
# 用法：bash docs/plan/checks/k9/check/run-check.sh
# 约束：
#   - 默认工作树 = 本脚本所在工作树的根（.../worktrees/dsh-plugins/k9），拒绝在主工作区跑；
#   - 所有探针在临时目录 /home/xirizhi/work/tmp/2026-12-23/chk-k9 下的 git archive 副本里做；
#   - 副本里一律用 ./node_modules/.bin/{ast-grep,depcruise}，不用 pnpm（避免副本 pnpm 重新 install
#     写入软链指向的工作树 node_modules，见 K9 BLOCKED.md 第 3 条）；
#   - 结束（含出错）时删除临时目录；
#   - 只读工作树（nx 目标会写 .nx/cache 与构建产物，内容不变；git status 应保持 0）。
set -uo pipefail

WT="$(cd "$(dirname "$0")/../../../../.." && pwd)"
if [ "$WT" = "/home/xirizhi/Projects/dsh-plugins" ]; then
  echo "拒绝在主工作区运行：$WT" >&2
  exit 1
fi
TMP="/home/xirizhi/work/tmp/2026-12-23/chk-k9"
rm -rf "$TMP"
mkdir -p "$TMP"
cleanup() {
  rm -rf "$TMP"
}
trap cleanup EXIT

R="$TMP/probe-repo"
section() { printf '\n===== %s =====\n' "$1"; }

section "0. 环境与副本"
echo "worktree=$WT"
echo "branch=$(git -C "$WT" rev-parse --abbrev-ref HEAD)"
echo "head=$(git -C "$WT" rev-parse --short HEAD)"
mkdir -p "$R"
git -C "$WT" archive HEAD | tar -x -C "$R"
ln -s "$WT/node_modules" "$R/node_modules"
# 旧脚本（K9 父提交）用来对比守卫/漏报语义
git -C "$WT" show 4482d4e:tools/check-dsh-compat.mjs > "$R/tools/check-dsh-compat-old.mjs"

section "1a. 四条旧 API × 八种扩展名（.js/.mjs/.cjs/.jsx/.ts/.tsx/.mts/.cts）"
mkdir -p "$R/packages/k9-ext"
cat > "$R/packages/k9-ext/_body.js" <<'EOF'
const connection = { requestRejection(req) { return null } };
const tools = { definitions() { return [] } };
const ReactDOM = { render(a, b) {} };
const node = { findDOMNode() {} };
connection.requestRejection('req');
tools.definitions();
ReactDOM.render(node, node);
node.findDOMNode();
EOF
for ext in js mjs cjs jsx; do cp "$R/packages/k9-ext/_body.js" "$R/packages/k9-ext/calls.$ext"; done
cat > "$R/packages/k9-ext/_body.ts" <<'EOF'
declare const connection: { requestRejection(req: string): unknown };
declare const tools: { definitions(): unknown };
declare const ReactDOM: { render(node: unknown, container: unknown): void };
declare const node: { findDOMNode(): unknown };
connection.requestRejection('req');
tools.definitions();
ReactDOM.render(node, node);
node.findDOMNode();
EOF
for ext in ts tsx mts cts; do cp "$R/packages/k9-ext/_body.ts" "$R/packages/k9-ext/calls.$ext"; done
rm -f "$R/packages/k9-ext/_body.js" "$R/packages/k9-ext/_body.ts"
(
  cd "$R"
  ./node_modules/.bin/ast-grep scan -c tools/rules/sgconfig.yml --json=compact --include-metadata packages/k9-ext \
    > "$TMP/ext.json" 2>/dev/null
  echo "ast-grep raw exit=$?"
  node -e '
    const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const by = {};
    for (const x of m) { const f = x.file.replace(/.*k9-ext\//, ""); (by[f] ??= []).push(x.ruleId + ":" + x.severity); }
    for (const f of Object.keys(by).sort()) console.log(f, JSON.stringify(by[f]));
    console.log("total", m.length);
  ' "$TMP/ext.json"
  node tools/check-dsh-compat.mjs 2>&1 | grep -E 'k9-ext|compatibility check' ; echo "compat script exit=${PIPESTATUS[0]}"
)
rm -rf "$R/packages/k9-ext"

section "1b. 仅 .mts/.cts 调用：规则支持，但门禁脚本 walker 不扫（README 与实现不一致）"
mkdir -p "$R/packages/k9-mts"
cat > "$R/packages/k9-mts/x.mts" <<'EOF'
declare const connection: { requestRejection(req: string): unknown }
connection.requestRejection('req')
EOF
cat > "$R/packages/k9-mts/y.cts" <<'EOF'
declare const tools: { definitions(): unknown }
tools.definitions()
EOF
(
  cd "$R"
  echo '--- ast-grep raw'
  ./node_modules/.bin/ast-grep scan -c tools/rules/sgconfig.yml --json=compact --include-metadata packages/k9-mts 2>/dev/null | \
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const m=JSON.parse(s||"[]");console.log(m.map(x=>x.ruleId+" @"+x.file.replace(/.*k9-mts\//,"")))})'
  echo '--- check-dsh-compat'
  node tools/check-dsh-compat.mjs; echo "exit=$?"
)
rm -rf "$R/packages/k9-mts"

section "1c. 可选链接收者调用（x?.requestRejection() / x?.definitions()）：新规则漏报，旧脚本会报"
mkdir -p "$R/packages/k9-opt"
for ext in js mjs cjs jsx; do
  cat > "$R/packages/k9-opt/form.$ext" <<'EOF'
const connection = { requestRejection(x) { return null } }
const tools = { definitions() { return [] } }
connection?.requestRejection('x')
tools?.definitions()
EOF
done
for ext in ts tsx mts; do
  cat > "$R/packages/k9-opt/form.$ext" <<'EOF'
declare const connection: any
declare const tools: any
connection?.requestRejection('x')
tools?.definitions()
EOF
done
(
  cd "$R"
  echo '--- ast-grep raw（应 0 条 error）'
  ./node_modules/.bin/ast-grep scan -c tools/rules/sgconfig.yml --json=compact --include-metadata packages/k9-opt 2>/dev/null | \
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const m=JSON.parse(s||"[]");console.log("matches:", m.length, JSON.stringify(m.map(x=>x.ruleId)))})'
  echo '--- 新脚本'
  node tools/check-dsh-compat.mjs 2>&1 | grep -E 'k9-opt|compatibility check'; echo "new exit=${PIPESTATUS[0]}"
  echo '--- 旧脚本（应报）'
  node tools/check-dsh-compat-old.mjs 2>&1 | grep -E 'k9-opt'; echo "old exit=${PIPESTATUS[0]}"
)
rm -rf "$R/packages/k9-opt"

section "1d. 守卫语义矩阵（旧 vs 新，按文件级 feature-detect）"
cat > "$TMP/guard-cases.mjs" <<'EOF'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
const root = process.argv[2]
const target = `${root}/packages/k9-guard/sample.ts`
const other = `${root}/packages/k9-guard/other.ts`
const cases = [
  ['01-call-only', `connection.requestRejection('req')\n`],
  ['02-guard-standard', `declare const connection: any\nif (typeof connection.requestRejection === 'function') { connection.requestRejection('req') }\n`],
  ['03-guard-optional-chain', `declare const ctx: any\nif (typeof ctx.connection?.requestRejection === 'function') { ctx.connection.requestRejection('req') }\n`],
  ['04-guard-double-quote', `declare const connection: any\nif (typeof connection.requestRejection === "function") { connection.requestRejection('req') }\n`],
  ['05-guard-bracket', `declare const connection: any\nif (typeof connection['requestRejection'] === 'function') { connection.requestRejection('req') }\n`],
  ['06-guard-in-comment', `declare const connection: any\n// typeof connection.requestRejection === 'function'\nconnection.requestRejection('req')\n`],
  ['07-guard-in-string', `declare const connection: any\nconst s = "typeof connection.requestRejection === 'function'"\nconnection.requestRejection('req')\n`],
  ['08-toolsdef-guard-getall', `declare const tools: any\nif (typeof tools.getAll === 'function') { tools.definitions() }\n`],
  ['09-toolsdef-guard-x-getall', `declare const tools: any\nif (typeof x.getAll === 'function') { tools.definitions() }\n`],
  ['10-toolsdef-guard-toolsgetall-property', `declare const tools: any\ntools.getAll('x')\ntools.definitions()\n`],
  ['11-rr-with-getall-guard', `declare const tools: any\ndeclare const connection: any\ntools.getAll('x')\nconnection.requestRejection('req')\n`],
  ['12-reactdom-with-guard', `declare const ReactDOM: any\ndeclare const connection: any\nif (typeof connection.requestRejection === 'function') {}\nReactDOM.render(null, null)\n`],
  ['13-finddomnode-with-guard', `declare const node: any\ndeclare const connection: any\nif (typeof connection.requestRejection === 'function') {}\nnode.findDOMNode()\n`],
  ['14-guard-other-file', `connection.requestRejection('req')\n`],
]
const run = (script) => {
  const r = spawnSync('node', [script], { cwd: root, encoding: 'utf8' })
  return r.status
}
for (const [name, body] of cases) {
  fs.rmSync(other, { force: true })
  if (name === '14-guard-other-file') fs.writeFileSync(other, `declare const c: any\nif (typeof c.requestRejection === 'function') {}\n`)
  fs.writeFileSync(target, body)
  const oldS = run('tools/check-dsh-compat-old.mjs')
  const newS = run('tools/check-dsh-compat.mjs')
  console.log(`${name}: old=${oldS === 0 ? 'PASS' : 'FAIL'} new=${newS === 0 ? 'PASS' : 'FAIL'}${oldS !== newS ? '  <-- DIFF' : ''}`)
  fs.rmSync(other, { force: true })
}
EOF
mkdir -p "$R/packages/k9-guard"
node "$TMP/guard-cases.mjs" "$R"
rm -rf "$R/packages/k9-guard"

section "1e. 规则/配置坏掉时门禁不会静默通过"
(
  cd "$R"
  cp tools/rules/dsh-compat/request-rejection-ts.yml "$TMP/rr-ts.bak.yml"
  cat > tools/rules/dsh-compat/request-rejection-ts.yml <<'EOF'
id: dsh-compat/request-rejection-ts
language: TypeScript
severity: error
message: broken
rule:
  any:
    - pattern: [not a valid string
EOF
  echo '--- 坏规则：ast-grep 原始退出码 / 门禁退出码'
  ./node_modules/.bin/ast-grep scan -c tools/rules/sgconfig.yml packages >/dev/null 2>&1; echo "ast-grep exit=$?"
  node tools/check-dsh-compat.mjs 2>&1 | head -2; echo "compat exit=${PIPESTATUS[0]}"
  cp "$TMP/rr-ts.bak.yml" tools/rules/dsh-compat/request-rejection-ts.yml
  cp tools/rules/sgconfig.yml "$TMP/sgconfig.bak.yml"
  printf 'ruleDirs:\n  - does-not-exist\n' > tools/rules/sgconfig.yml
  echo '--- ruleDirs 指向不存在目录'
  node tools/check-dsh-compat.mjs 2>&1 | head -2; echo "compat exit=${PIPESTATUS[0]}"
  cp "$TMP/sgconfig.bak.yml" tools/rules/sgconfig.yml
)

section "2. 误报：注释/字符串/模板/JSX 属性/类型声明/.d.ts/tests/skills"
mkdir -p "$R/packages/k9-fp/tests" "$R/packages/k9-fp/skills/k9-fp" "$R/packages/k9-fp/mock" "$R/packages/k9-fp/docs"
cat > "$R/packages/k9-fp/fp.ts" <<'EOF'
// 注释：connection.requestRejection(req) / tools.definitions() / ReactDOM.render(a, b) / findDOMNode(n)
/* 块注释：connection.requestRejection('x'); tools.definitions(); ReactDOM.render(x, y); node.findDOMNode() */
const s1 = 'connection.requestRejection(req) tools.definitions() ReactDOM.render(a, b) findDOMNode(n)'
const s2 = "connection.requestRejection(req) tools.definitions() ReactDOM.render(a, b) findDOMNode(n)"
const s3 = `connection.requestRejection(req) tools.definitions() ReactDOM.render(a, b) findDOMNode(n)`
type Shape = {
  requestRejection(req: string): unknown
  definitions(): unknown
  render(node: unknown, container: unknown): void
  findDOMNode(): unknown
}
interface Other {
  requestRejection(req: string): unknown
  definitions(): unknown
}
declare const connection: Shape
declare const tools: { definitions(): unknown }
declare const ReactDOM: { render(node: unknown, container: unknown): void }
declare const node: Shape
export const obj = {
  requestRejection(req: string) { return req },
  definitions() { return [] },
  render() { return null },
  findDOMNode() { return null },
}
export type { Shape, Other }
EOF
cat > "$R/packages/k9-fp/fp.tsx" <<'EOF'
export function Panel() {
  const text = 'connection.requestRejection(req)'
  return (
    <div
      title="connection.requestRejection(req) tools.definitions() ReactDOM.render(a,b) findDOMNode(n)"
      data-x={'findDOMNode(node)'}
      aria-label={`ReactDOM.render(a, b)`}
    >
      connection.requestRejection(req) tools.definitions() findDOMNode(node)
    </div>
  )
}
EOF
cat > "$R/packages/k9-fp/fp.d.ts" <<'EOF'
export declare function findDOMNode(node: unknown): unknown
export declare const connection: { requestRejection(req: string): unknown }
export declare const tools: { definitions(): unknown }
export declare const ReactDOM: { render(node: unknown, container: unknown): void }
EOF
cat > "$R/packages/k9-fp/tests/real-call.ts" <<'EOF'
declare const connection: any
connection.requestRejection('req')
EOF
cat > "$R/packages/k9-fp/skills/k9-fp/sample.ts" <<'EOF'
declare const tools: any
tools.definitions()
EOF
cat > "$R/packages/k9-fp/mock/sample.ts" <<'EOF'
declare const ReactDOM: any
ReactDOM.render(null, null)
EOF
cat > "$R/packages/k9-fp/docs/sample.ts" <<'EOF'
declare const node: any
node.findDOMNode()
EOF
(
  cd "$R"
  echo '--- ast-grep raw'
  ./node_modules/.bin/ast-grep scan -c tools/rules/sgconfig.yml --json=compact --include-metadata packages/k9-fp \
    > "$TMP/fp.json" 2>/dev/null; echo "raw exit=$?"
  echo "raw matches: $(cat "$TMP/fp.json")"
  echo '--- 新脚本'
  node tools/check-dsh-compat.mjs; echo "new exit=$?"
  echo '--- 旧脚本（对照：会误报）'
  node tools/check-dsh-compat-old.mjs 2>&1 | grep -c 'k9-fp' | xargs echo 'old 命中行数:'
)
rm -rf "$R/packages/k9-fp"

section "3. no-circular 豁免范围（基线、严格对照、三文件环、跨包同名文件）"
(
  cd "$R"
  node -e '
    const fs = require("fs");
    let s = fs.readFileSync("tools/depcruise.config.mjs", "utf8");
    s = s.replace(/from:\s*\{\s*pathNot:\s*[\s\S]*?\},\s*\n\s*to:\s*\{\s*circular:\s*true\s*\},/, "from: {},\n      to: { circular: true },");
    fs.writeFileSync("tools/depcruise-noexempt.mjs", s);
  '
  echo '--- mobile-plugin：豁免配置'
  ./node_modules/.bin/depcruise -C --config tools/depcruise.config.mjs packages/dsh-mobile-plugin 2>&1 | tail -3; echo "exit=${PIPESTATUS[0]}"
  echo '--- mobile-plugin：严格配置（对照，存量循环会报）'
  ./node_modules/.bin/depcruise -C --config tools/depcruise-noexempt.mjs packages/dsh-mobile-plugin 2>&1 | tail -6; echo "exit=${PIPESTATUS[0]}"
  cp packages/dsh-mobile-plugin/lib/shell/device-ota.js "$TMP/device-ota.orig.js"
  cat > packages/dsh-mobile-plugin/lib/shell/k9-other.js <<'EOF'
import { snapshotGeneration } from './device-ota.js'
export function k9Other() { return snapshotGeneration }
EOF
  node -e '
    const fs = require("fs"); const f = "packages/dsh-mobile-plugin/lib/shell/device-ota.js";
    let s = fs.readFileSync(f, "utf8");
    s = s.replace("import { compareVersion, generationModulesError } from \x27./manager.js\x27",
      "import { compareVersion, generationModulesError } from \x27./manager.js\x27\nimport { k9Other } from \x27./k9-other.js\x27\nexport const k9CycleProbe = k9Other");
    fs.writeFileSync(f, s);
  '
  echo '--- device-ota -> k9-other -> device-ota 的环（豁免配置仍应报）'
  ./node_modules/.bin/depcruise -C --config tools/depcruise.config.mjs packages/dsh-mobile-plugin 2>&1 | tail -7; echo "exit=${PIPESTATUS[0]}"
  cp "$TMP/device-ota.orig.js" packages/dsh-mobile-plugin/lib/shell/device-ota.js
  rm -f packages/dsh-mobile-plugin/lib/shell/k9-other.js
  mkdir -p libs/k9-ota/lib/shell libs/k9-ctrl/lib/shell
  cat > libs/k9-ota/lib/shell/device-ota.js <<'EOF'
import { fromManager } from './manager.js'
export function fromDeviceOta() { return fromManager }
EOF
  cat > libs/k9-ota/lib/shell/manager.js <<'EOF'
import { fromDeviceOta } from './device-ota.js'
export function fromManager() { return fromDeviceOta }
EOF
  cat > libs/k9-ctrl/lib/shell/foo.js <<'EOF'
import { fromBar } from './bar.js'
export function fromFoo() { return fromBar }
EOF
  cat > libs/k9-ctrl/lib/shell/bar.js <<'EOF'
import { fromFoo } from './foo.js'
export function fromBar() { return fromFoo }
EOF
  echo '--- 其它包里的 lib/shell/device-ota.js+manager.js（豁免正则命中了非 mobile-plugin 的文件）'
  ./node_modules/.bin/depcruise -C --config tools/depcruise.config.mjs libs/k9-ota 2>&1 | tail -4; echo "exit=${PIPESTATUS[0]}"
  echo '--- 对照：libs/k9-ctrl 的 foo.js <-> bar.js'
  ./node_modules/.bin/depcruise -C --config tools/depcruise.config.mjs libs/k9-ctrl 2>&1 | tail -5; echo "exit=${PIPESTATUS[0]}"
)
rm -rf "$R/libs/k9-ota" "$R/libs/k9-ctrl"

section "4. 边界规则覆盖 packages / apps / modules / libs"
mkdir -p "$R/modules/k9probe-a/src/client" "$R/modules/k9probe-a/src/host" "$R/modules/k9probe-b" \
  "$R/libs/k9probe-browser/client" "$R/packages/k9probe-pkg/src/client" "$R/packages/k9probe-pkg/src/host" \
  "$R/packages/k9probe-pkg/src/shared" "$R/apps/k9probe-app/src/client" "$R/apps/k9probe-app/src/host"
printf 'export const self = 1\n' > "$R/modules/k9probe-a/self.js"
cat > "$R/modules/k9probe-a/index.js" <<'EOF'
import { b } from '../k9probe-b/index.js'
import { self } from './self.js'
export const a = b + self
EOF
printf 'export const b = 1\n' > "$R/modules/k9probe-b/index.js"
printf 'export const core = 1\n' > "$R/modules/k9probe-a/src/host/core.js"
cat > "$R/modules/k9probe-a/src/client/page.js" <<'EOF'
import { core } from '../host/core.js'
export const page = core
EOF
cat > "$R/libs/k9probe-browser/client/page.js" <<'EOF'
import fs from 'node:fs'
export const page = typeof fs
EOF
cat > "$R/packages/k9probe-pkg/src/client/x.js" <<'EOF'
import { y } from '../host/y.js'
export const x = y
EOF
cat > "$R/packages/k9probe-pkg/src/client/node.js" <<'EOF'
import path from 'node:path'
export const n = typeof path
EOF
cat > "$R/packages/k9probe-pkg/src/host/y.js" <<'EOF'
import { x } from '../client/x.js'
export const y = x
EOF
cat > "$R/packages/k9probe-pkg/src/host/h.js" <<'EOF'
import { x } from '../client/x.js'
export const h = x
EOF
cat > "$R/packages/k9probe-pkg/src/shared/s.js" <<'EOF'
import { h } from '../host/h.js'
export const s = h
EOF
cat > "$R/apps/k9probe-app/src/client/page.js" <<'EOF'
import path from 'node:path'
import { srv } from '../host/srv.js'
export const p = [typeof path, srv]
EOF
cat > "$R/apps/k9probe-app/src/host/srv.js" <<'EOF'
import { p } from '../client/page.js'
export const srv = p
EOF
(
  cd "$R"
  ./node_modules/.bin/depcruise -C --config tools/depcruise.config.mjs packages apps modules libs 2>&1 | \
    grep -E 'module-no-cross|client-not-to-host|host-not-to-client|shared-stays-pure|client-no-node-builtin|violations' ; echo "exit=${PIPESTATUS[0]}"
)
rm -rf "$R/modules/k9probe-a" "$R/modules/k9probe-b" "$R/libs/k9probe-browser" "$R/packages/k9probe-pkg" "$R/apps/k9probe-app"

section "5. archify 包内 deps:check 走公共配置（副本红/绿 + nx 目标）"
if [ -d "$WT/packages/dsh-archify-projects/lib" ]; then
  mkdir -p "$R/packages/dsh-archify-projects/lib"
  cp -a "$WT/packages/dsh-archify-projects/lib/." "$R/packages/dsh-archify-projects/lib/"
  ARCHIFY_PATHS="lib src"
else
  ARCHIFY_PATHS="src"
fi
(
  cd "$R/packages/dsh-archify-projects"
  echo "--- 基线（$ARCHIFY_PATHS）"
  ../../node_modules/.bin/depcruise -C --config .dependency-cruiser.mjs $ARCHIFY_PATHS 2>&1 | tail -3; echo "exit=${PIPESTATUS[0]}"
  printf 'export const h = 1\n' > src/host/k9probe-host.js
  printf "import { h } from '../host/k9probe-host.js'\nexport const c = h\n" > src/client/k9probe-client.js
  printf "import fs from 'node:fs'\nexport const n = typeof fs\n" > src/client/k9probe-node.js
  echo '--- 副本：src/client 引 src/host 与 node:fs'
  ../../node_modules/.bin/depcruise -C --config .dependency-cruiser.mjs $ARCHIFY_PATHS 2>&1 | tail -7; echo "exit=${PIPESTATUS[0]}"
  rm -f src/host/k9probe-host.js src/client/k9probe-client.js src/client/k9probe-node.js
)
(
  cd "$WT"
  echo '--- nx run dsh-archify-projects:deps:check'
  pnpm -s nx run dsh-archify-projects:deps:check --skip-nx-cache 2>&1 | tail -14; echo "exit=${PIPESTATUS[0]}"
)

section "5b. client-no-node-builtin：新正则收紧后漏 fs/promises、path/posix（与旧 archify 配置对照）"
git -C "$WT" show 4482d4e:packages/dsh-archify-projects/.dependency-cruiser.mjs > "$TMP/old-archify-config.mjs"
(
  cd "$R/packages/dsh-archify-projects"
  printf "import fs from 'fs'\nexport const a = typeof fs\n" > src/client/k9-fs.mjs
  printf "import fsp from 'fs/promises'\nexport const a = typeof fsp\n" > src/client/k9-fsp.mjs
  printf "import pp from 'path/posix'\nexport const a = typeof pp\n" > src/client/k9-pathposix.mjs
  printf "import http from 'http'\nexport const a = typeof http\n" > src/client/k9-http.mjs
  printf "import fsp from 'node:fs/promises'\nexport const a = typeof fsp\n" > src/client/k9-nodefsp.mjs
  echo '--- 新（公共）配置'
  ../../node_modules/.bin/depcruise -C --config .dependency-cruiser.mjs src 2>&1 | \
    grep -E 'client-no-node|violations|no dependency'; echo "exit=${PIPESTATUS[0]}"
  echo '--- 旧 archify 配置（K9 之前）'
  ../../node_modules/.bin/depcruise -C --config "$TMP/old-archify-config.mjs" src 2>&1 | \
    grep -E 'client-no-node|violations|no dependency'; echo "exit=${PIPESTATUS[0]}"
  rm -f src/client/k9-fs.mjs src/client/k9-fsp.mjs src/client/k9-pathposix.mjs src/client/k9-http.mjs src/client/k9-nodefsp.mjs
)

section "6. selftest 第 3 组反向验证"
(
  cd "$R"
  echo '--- 基线'
  node tools/selftest/run.mjs 2>&1 | tail -3; echo "exit=${PIPESTATUS[0]}"
  cp -a tools/rules/dsh-compat "$TMP/dsh-compat-rules.bak"
  rm tools/rules/dsh-compat/request-rejection-ts.yml
  echo '--- 删 request-rejection-ts.yml 后（应红）'
  node tools/selftest/run.mjs 2>&1 | grep -E 'FAIL|归|失败' ; echo "exit=${PIPESTATUS[0]}"
  cp -a "$TMP/dsh-compat-rules.bak/." tools/rules/dsh-compat/
  rm tools/rules/dsh-compat/request-rejection-js.yml \
     tools/rules/dsh-compat/tools-definitions-js.yml \
     tools/rules/dsh-compat/react-dom-render-js.yml \
     tools/rules/dsh-compat/find-dom-node-js.yml \
     tools/rules/dsh-compat/request-rejection-tsx.yml \
     tools/rules/dsh-compat/tools-definitions-tsx.yml \
     tools/rules/dsh-compat/react-dom-render-tsx.yml \
     tools/rules/dsh-compat/find-dom-node-tsx.yml \
     tools/rules/dsh-compat/guard-tools-get-all-ts.yml
  echo '--- 删掉全部 JS/TSX API 规则 + guard-tools-get-all-ts 后（仍绿：selftest 只覆盖 -ts 规则）'
  node tools/selftest/run.mjs 2>&1 | tail -3; echo "exit=${PIPESTATUS[0]}"
  cp -a "$TMP/dsh-compat-rules.bak/." tools/rules/dsh-compat/
)

section "7. verify 依赖图：cockpit 跑了 workspace-tools:deps；archify 的 project 级 verify 覆盖了 targetDefaults"
(
  cd "$WT"
  echo '--- nx show project dsh-cockpit（verify.dependsOn）'
  pnpm -s nx show project dsh-cockpit --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(JSON.stringify(j.targets.verify.dependsOn))})'
  echo '--- nx show project dsh-archify-projects（verify.dependsOn）'
  pnpm -s nx show project dsh-archify-projects --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(JSON.stringify(j.targets.verify.dependsOn))})'
  echo '--- dsh-cockpit:verify 实际任务（应出现 workspace-tools:deps）'
  pnpm -s nx run dsh-cockpit:verify --skip-nx-cache --outputStyle=stream 2>&1 | \
    grep -E 'Running target|nx run workspace-tools:(deps|dsh-compat)|no dependency violations|DSH compatibility check ok|Successfully ran'; echo "exit=${PIPESTATUS[0]}"
  echo '--- dsh-archify-projects:verify 实际任务（应无 workspace-tools:deps）'
  pnpm -s nx run dsh-archify-projects:verify --skip-nx-cache --outputStyle=stream 2>&1 | \
    grep -E 'Running target|nx run (workspace-tools:[a-z-]+|dsh-archify-projects:[a-z:-]+)|no dependency violations|DSH compatibility check ok|Successfully ran' ; echo "exit=${PIPESTATUS[0]}"
)

section "7b. Nx 缓存输入：加 modules/ 或 libs/ 违规后缓存仍命中"
R2="$TMP/cache-test"
mkdir -p "$R2"
git -C "$WT" archive HEAD | tar -x -C "$R2"
ln -s "$WT/node_modules" "$R2/node_modules"
(
  cd "$R2"
  node -e '
    const fs = require("fs"); const f = "tools/project.json"; const j = JSON.parse(fs.readFileSync(f, "utf8"));
    j.targets.deps.options.command = `dirs=""; for d in packages apps modules libs; do [ -d "$d" ] && dirs="$dirs $d"; done; ./node_modules/.bin/depcruise -C --config tools/depcruise.config.mjs $dirs`;
    fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
  '
  export NX_DAEMON=false
  echo '--- 干净基线（写入缓存）'
  ./node_modules/.bin/nx run workspace-tools:deps --outputStyle=stream 2>&1 | grep -E 'cache|violations|Successfully'; echo "exit=${PIPESTATUS[0]}"
  mkdir -p modules/k9c-a modules/k9c-b
  printf 'export const b = 1\n' > modules/k9c-b/index.js
  printf "import { b } from '../k9c-b/index.js'\nexport const a = b\n" > modules/k9c-a/index.js
  echo '--- 加 modules/ 跨模块违规后，不 skip 缓存'
  ./node_modules/.bin/nx run workspace-tools:deps --outputStyle=stream 2>&1 | grep -E 'cache|violations|Successfully|module-no-cross'; echo "exit=${PIPESTATUS[0]}"
  rm -rf .nx
  echo '--- 同上，--skip-nx-cache（才红）'
  ./node_modules/.bin/nx run workspace-tools:deps --skip-nx-cache --outputStyle=stream 2>&1 | grep -E 'violations|module-no-cross'; echo "exit=${PIPESTATUS[0]}"
  rm -rf modules/k9c-a modules/k9c-b .nx
  echo '--- 干净基线重新写缓存'
  ./node_modules/.bin/nx run workspace-tools:deps --outputStyle=stream 2>&1 | grep -E 'cache|violations|Successfully'; echo "exit=${PIPESTATUS[0]}"
  mkdir -p libs/k9c-lib/client
  printf "import fs from 'node:fs'\nexport const x = typeof fs\n" > libs/k9c-lib/client/page.js
  echo '--- 加 libs/ 浏览器引 node 内置后，不 skip 缓存'
  ./node_modules/.bin/nx run workspace-tools:deps --outputStyle=stream 2>&1 | grep -E 'cache|violations|Successfully|client-no-node'; echo "exit=${PIPESTATUS[0]}"
  echo '--- 同上，--skip-nx-cache（才红）'
  ./node_modules/.bin/nx run workspace-tools:deps --skip-nx-cache --outputStyle=stream 2>&1 | grep -E 'violations|client-no-node'; echo "exit=${PIPESTATUS[0]}"
)

section "8. engines.dsh 检查仍生效"
(
  cd "$R"
  cp packages/dsh-cockpit/package.json "$TMP/cockpit-package.json.bak"
  node -e '
    const fs = require("fs"); const f = "packages/dsh-cockpit/package.json"; const p = JSON.parse(fs.readFileSync(f, "utf8"));
    p.engines.dsh = ">=0.3.0-rc.1 <0.3.0-rc.2"; fs.writeFileSync(f, JSON.stringify(p, null, 2) + "\n");
  '
  echo '--- 不兼容范围（新脚本）'
  node tools/check-dsh-compat.mjs; echo "new exit=$?"
  echo '--- 同上（旧脚本对照）'
  node tools/check-dsh-compat-old.mjs; echo "old exit=$?"
  node -e '
    const fs = require("fs"); const f = "packages/dsh-cockpit/package.json"; const p = JSON.parse(fs.readFileSync(f, "utf8"));
    p.engines.dsh = ">=0.3.0-rc.1"; fs.writeFileSync(f, JSON.stringify(p, null, 2) + "\n");
  '
  echo '--- 无上界（>=0.3.0-rc.1，新脚本）'
  node tools/check-dsh-compat.mjs; echo "new exit=$?"
  cp "$TMP/cockpit-package.json.bak" packages/dsh-cockpit/package.json
)

section "9. 工作树最终门禁与状态"
(
  cd "$WT"
  echo '--- check-dsh-compat'
  node tools/check-dsh-compat.mjs; echo "exit=$?"
  echo '--- deps（直接 depcruise）'
  ./node_modules/.bin/depcruise -C --config tools/depcruise.config.mjs packages apps modules libs 2>&1 | tail -3; echo "exit=${PIPESTATUS[0]}"
  echo '--- 仓库原始 ast-grep 扫描（3 条被守卫的 error + 3 条 info 守卫）'
  ./node_modules/.bin/ast-grep scan -c tools/rules/sgconfig.yml --json=compact --include-metadata packages \
    > "$TMP/raw-repo.json" 2>/dev/null; echo "raw exit=$?"
  node -e '
    const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const c = {}; for (const x of m) c[x.severity] = (c[x.severity] ?? 0) + 1;
    console.log("severity counts", c);
    for (const x of m) console.log(x.severity, x.ruleId, x.file.replace(process.argv[2] + "/", ""), "line", x.range.start.line + 1);
  ' "$TMP/raw-repo.json" "$WT"
  echo '--- git status 行数'
  git status --porcelain | wc -l
)

echo
echo "run-check.sh done."
