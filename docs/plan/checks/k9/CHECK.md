**要加限定条件**：K9 的核心验收在当前仓库上成立（`dsh-compat` 0、`deps` 0、selftest 5/5、八包 verify 902/0），但存在 7 处「规则漏网 / 缓存吞违规 / 门禁范围与声明不一致」的缺口，逐条列在下面（F1–F7）。没有发现假检查、没有发现 `|| true`、没有发现测试被放松。

检查对象：`wp/k9` 工作树 `/home/xirizhi/work/worktrees/dsh-plugins/k9`，开发提交 `0b678ed`（父提交 `4482d4e` 作为「旧脚本行为」对照）。
复跑脚本：`docs/plan/checks/k9/check/run-check.sh`（全部探测在 `/home/xirizhi/work/tmp/2026-12-23/chk-k9` 的 `git archive HEAD` 副本里做，结束自动删除）。
我用的副本一律是 `./node_modules/.bin/{ast-grep,depcruise}`，没有在副本里跑 `pnpm`（避免 BLOCKED.md 第 3 条记录的 `pnpm exec` 顺着软链重装、写到工作树 node_modules）。

## 1. 读脚本找假检查

- `tools/check-dsh-compat.mjs`：没有 `|| true`、没有只看文件存在/只看退出码的断言。ast-grep 退出码只把 `0/1` 当正常（`1` = 有 error 命中），其余（实测坏规则 `8`、ruleDirs 不存在 `6`）都 `fail()`；stdout 为空且退出码非 0 也 `fail()`。守卫不是白名单：守卫命中必须来自同一文件、同一 `metadata.guard`，且守卫规则是真实 AST 匹配（`typeof ... === 'function'`），注释/字符串里的「守卫」不再放行（比旧脚本更严）。engines 检查逐范围用 `semver` 真判定，不是硬编码包列表。**判断：不是假检查。**
- `tools/selftest/run.mjs` 第 3 组：真调 `ast-grep scan -c tools/rules/sgconfig.yml`，对坏样例断言 4 个真实 ruleId + severity、对注释/字符串样例断言 0 命中、对守卫样例断言 1 info + 1 call。**判断：真实行为测试**；但它只用 `.ts` fixture，只覆盖 `-ts` 规则（见 F6）。
- `tools/depcruise.config.mjs`：规则是 dependency-cruiser 真实 forbidden 规则；`modules/*` 规则按仓库根现读目录生成；唯一的抑制是 `no-circular` 的 `from.pathNot`。实测在 `packages/ apps/ modules/ libs/` 造越界都报（探测 4），不是空配置。
- `tools/project.json` 的 `deps` 目标：命令按存在的目录拼 `dirs`，缺目录跳过是设计；但它的 `inputs` 漏了 `modules/**`、`libs/**`，导致 Nx 缓存会吞掉这两个目录的违规（F3，实测）。`dsh-compat` 的 inputs 也漏了 archify 构建产物 `lib/**`（它在扫描范围里、但被 `workspaceBoundaries` 排除），属于同类小风险。
- `packages/dsh-archify-projects/.dependency-cruiser.mjs`：纯 `export { default }` 转出公共配置；实测包内基线 34 modules/88 deps 0 违规，副本里 `src/client` 引 `src/host` 立即 `client-not-to-host`（探测 5），配置确实生效。
- `tools/selftest` 其他 4 组没有改动；本轮只审 K9 改动。

## 2. 对照 K9 任务书验收

| 验收 | 开发证据够不够 | 我的复核 |
| --- | --- | --- |
| 1. `dsh-compat` 退出码 0；规则对现有八包无报错 | 够 | 我重跑：`DSH compatibility check ok: 13 packages accept 0.3.0-rc.1, 0.3.0-rc.3, 0.3.0-rc.4; 566 source files scanned by ast-grep, 0 unguarded removed-API calls`，exit 0。原始 `ast-grep scan` 为 3 error（被守卫）+ 3 info（守卫）。但「四条规则全覆盖」有 F1 漏报、F7 的 `.mts/.cts` 门禁不扫。 |
| 2. 误报修掉：注释/字符串不报，真实调用报 | 够 | 自己造了注释、块注释、单双引号/模板字符串、JSX 属性、`type`/`interface`、对象方法定义、`.d.ts`、`tests/`/`skills/`/`mock/`/`docs/`：新规则 raw 0 命中、脚本 exit 0；旧脚本同一批报 33 行（见探测 2）。真实调用（8 种扩展名 × 4 API = 32 命中）全部报。 |
| 3. 边界规则覆盖新目录 | 基本够 | 副本里 `modules/` 跨模块、`modules/` client→host、`libs/` client 引 node 内置、`packages/`/`apps/` 的各层越界共 13 条都报（探测 4）。**但**正常缓存模式下 `modules/**`、`libs/**` 的改动不使 `deps` 缓存失效，会拿到旧的绿色（F3，探测 7b）。 |
| 4. 八包 verify exit 0（≥902）；selftest 5/5 | 主会话已重跑；我未重复整套八包 | 我复核了：`dsh-cockpit:verify`（15 测试）和 `dsh-archify-projects:verify`（217 测试）都 exit 0；副本 selftest 5/5；`dsh-archify-projects:deps:check` exit 0。**但** archify 的 verify 不跑 `workspace-tools:deps`（F4）。 |
| 5. 贴 `workspace-tools:deps` 输出与耗时 | 够 | 我重跑 `pnpm -s nx run workspace-tools:deps --skip-nx-cache`：`✔ no dependency violations found (1441 modules, 5905 dependencies cruised)`，NX duration 2.1s（real 2.5s）。 |

## 3. 重点探测逐条结论

### 探测 1：规则有没有漏网（四 API × 扩展名 + 守卫语义）

**结论：四种 API 在 `.js/.mjs/.cjs/.jsx/.ts/.tsx` 上都按真实调用命中，`.jsx` 由 `-js` 规则覆盖；但 `x?.requestRejection()` / `x?.definitions()` 这种「可选链接收者」新规则漏报（旧脚本会报）——F1；`.mts/.cts` 规则能命中但门禁脚本不扫——F7。**

```
===== 1a. 四条旧 API × 八种扩展名 =====
ast-grep raw exit=1
calls.cjs   ["...find-dom-node-js","...tools-definitions-js","...react-dom-render-js","...request-rejection-js"]
calls.jsx   ["...find-dom-node-js","...request-rejection-js","...react-dom-render-js","...tools-definitions-js"]
calls.mjs   [...4 条...]   calls.js   [...4 条...]
calls.ts    [...4 条 -ts...]   calls.tsx [...4 条 -tsx...]
calls.mts   [...4 条 -ts...]   calls.cts [...4 条 -ts...]
total 32
compat script exit=1（.js/.mjs/.cjs/.jsx/.ts/.tsx 都报；.mts/.cts 未被 walker 传入）

===== 1b. 仅 .mts/.cts =====
ast-grep raw: ['dsh-compat/tools-definitions-ts @y.cts','dsh-compat/request-rejection-ts @x.mts']
check-dsh-compat: 548 source files scanned ... exit=0   ← 门禁没扫到

===== 1c. 可选链接收者（js/mjs/cjs/jsx/ts/tsx/mts 各一份） =====
ast-grep raw: matches: 0 []
新脚本: 554 source files scanned ... exit=0
旧脚本: exit=1，报出 form.cjs/.js/.jsx/.mjs/.ts/.tsx 共 12 行（requestRejection 与 definitions 各 2 条/文件）
```

守卫语义（旧 vs 新，文件级）：

```
01-call-only: old=FAIL new=FAIL
02-guard-standard: old=PASS new=PASS
03-guard-optional-chain: old=PASS new=PASS
04-guard-double-quote: old=PASS new=PASS
05-guard-bracket: old=FAIL new=FAIL
06-guard-in-comment: old=PASS new=FAIL  <-- DIFF
07-guard-in-string: old=PASS new=FAIL  <-- DIFF
08-toolsdef-guard-getall: old=PASS new=PASS
09-toolsdef-guard-x-getall: old=PASS new=PASS
10-toolsdef-guard-toolsgetall-property: old=PASS new=PASS
11-rr-with-getall-guard: old=FAIL new=FAIL
12-reactdom-with-guard: old=FAIL new=FAIL
13-finddomnode-with-guard: old=FAIL new=FAIL
14-guard-other-file: old=FAIL new=FAIL
```

结论：守卫仍是「文件 + 守卫种类」粒度，和旧脚本一致；别的文件里的守卫不会误放行（14 两边都 FAIL）；新实现只会更严——把守卫写在注释/字符串里的旧脚本会误放行（06/07 旧 PASS），新实现不再放行。没有把范围做宽。

### 探测 2：误报

**结论：注释、块注释、单/双引号与模板字符串、JSX 属性值/文本子节点、类型声明（type/interface/declare）、对象方法定义、`.d.ts`、`tests/`、`skills/`、`mock/`、`docs/` 全部 0 命中；旧脚本同一批文件报 33 行。**

```
===== 2. 误报 =====
ast-grep raw exit=0
raw matches: []
新脚本: DSH compatibility check ok: 13 packages accept ...; 551 source files scanned by ast-grep, 0 unguarded removed-API calls; new exit=0
旧脚本（对照）: old 命中行数: 33
```

### 探测 3：循环依赖豁免是否过宽

**结论：豁免对基线循环生效、且仍会报「device-ota → other → device-ota」三文件环（这一点符合探测要求）；但豁免正则实际会放过任意路径末尾 `lib/shell/device-ota.js` / `manager.js` 的成对环，不限于 mobile-plugin 的这两个文件——F5，和 BLOCKED.md「恰好这两个文件」的说法不符。**

```
===== 3. no-circular 豁免范围 =====
--- mobile-plugin：豁免配置
✔ no dependency violations found (754 modules, 3581 dependencies cruised)   exit=0
--- mobile-plugin：严格配置（把 from.pathNot 去掉的对照）
error no-circular: packages/dsh-mobile-plugin/lib/shell/device-ota.js → manager.js → device-ota.js
x 1 dependency violations                                             exit=1
--- device-ota -> k9-other -> device-ota 的环（豁免配置）
error no-circular: packages/dsh-mobile-plugin/lib/shell/k9-other.js → device-ota.js → k9-other.js
x 1 dependency violations                                             exit=1
--- libs/k9-ota/lib/shell/device-ota.js + manager.js（另一个包里的同名文件）
✔ no dependency violations found (2 modules, 2 dependencies cruised)   exit=0   ← 被豁免
--- 对照：libs/k9-ctrl/lib/shell/foo.js <-> bar.js
error no-circular: .../bar.js → .../foo.js → .../bar.js
x 1 dependency violations                                             exit=1
```

### 探测 4：规则覆盖新目录（packages/ apps/ modules/ libs/）

**结论：覆盖成立。** 跨模块 import（modules）、client↔host（packages/apps/modules）、shared 依赖 host、浏览器引 node 内置（packages/libs/apps）、libs 下的循环依赖都报；同模块内 import（`./self.js`）不被跨模块规则误报。

```
===== 4. 边界规则覆盖 packages / apps / modules / libs =====
error shared-stays-pure: packages/k9probe-pkg/src/shared/s.js → .../src/host/h.js
error module-no-cross-import-k9probe-a: modules/k9probe-a/index.js → modules/k9probe-b/index.js
error host-not-to-client: packages/k9probe-pkg/src/host/y.js → .../src/client/x.js
error host-not-to-client: apps/k9probe-app/src/host/srv.js → .../src/client/page.js
error client-not-to-host: packages/k9probe-pkg/src/client/x.js → .../src/host/y.js
error client-not-to-host: modules/k9probe-a/src/client/page.js → .../src/host/core.js
error client-no-node-builtin: packages/k9probe-pkg/src/client/node.js → path
error client-no-node-builtin: libs/k9probe-browser/client/page.js → fs
error client-no-node-builtin: apps/k9probe-app/src/client/page.js → path
x 13 dependency violations (13 errors, 0 warnings). 1456 modules, 5920 dependencies cruised.   exit=13
```

### 探测 5：archify 包内 `deps:check` 是否真走公共配置

**结论：是。** `.dependency-cruiser.mjs` 转出公共配置；包内基线 0 违规（34 modules/88 deps）；副本里 `src/client` 引 `src/host` 与 `node:fs` 会红；`pnpm -s nx run dsh-archify-projects:deps:check` exit 0 且报出模块统计（1.6s）。

```
===== 5 =====
--- 基线（lib src）
✔ no dependency violations found (34 modules, 88 dependencies cruised)   exit=0
--- 副本：src/client 引 src/host 与 node:fs
error client-not-to-host: src/client/k9probe-client.js → src/host/k9probe-host.js
error client-no-node-builtin: src/client/k9probe-node.js → fs
x 2 dependency violations (2 errors, 0 warnings). 38 modules, 90 dependencies cruised.  exit=2
--- nx run dsh-archify-projects:deps:check --skip-nx-cache
✔ no dependency violations found (34 modules, 88 dependencies cruised)
NX Successfully ran target deps:check for project dsh-archify-projects and 1 task it depends on
Run duration: 1.6s   exit=0
```

**但**同一个 archify 配置里 `client-no-node-builtin` 的正则从旧 archify 配置的 `^(node:|fs|path|os|child_process|crypto|url)` 收紧成了 `^(node:|fs$|path$|os$|child_process$|crypto$|url$)`，实测漏掉 `fs/promises`（含 `node:fs/promises`，dependency-cruiser 会把 `node:` 归一掉）与 `path/posix`——F2（旧配置能报 4 条，新配置只报 `fs` 一条）：

```
===== 5b =====
--- 新（公共）配置
error client-no-node-builtin: src/client/k9-fs.mjs → fs
x 1 dependency violations    exit=1
--- 旧 archify 配置（K9 之前）
error client-no-node-builtin: src/client/k9-pathposix.mjs → path/posix
error client-no-node-builtin: src/client/k9-nodefsp.mjs → fs/promises
error client-no-node-builtin: src/client/k9-fsp.mjs → fs/promises
error client-no-node-builtin: src/client/k9-fs.mjs → fs
x 4 dependency violations    exit=4
（两边都没报 bare 'http'——这是旧配置就有的窄名单，不是 K9 引入）
```

### 探测 6：selftest 第 3 组反向验证

**结论：删掉 `-ts` 规则会让 selftest 红（通过）；但删掉全部 JS/TSX 规则 + `guard-tools-get-all-ts.yml` 仍 5/5（F6）——第 3 组只覆盖 `-ts` 规则。**

```
===== 6 =====
--- 基线: selftest 全部通过：5/5 组   exit=0
--- 删 request-rejection-ts.yml 后: [FAIL] 3. ast-grep（真实 DSH 兼容规则，tools/rules/）; selftest 失败 1/5 组: 3.; exit=1
--- 删掉全部 JS/TSX API 规则 + guard-tools-get-all-ts 后: selftest 全部通过：5/5 组; exit=0
```

### 探测 7：`nx.json` 与 `tools/project.json` 的 verify/`deps`

**结论：`workspace-tools:deps` 和 `dsh-compat` 都还在 `verify.dependsOn`；但只对 7 个包生效。`dsh-archify-projects` 的 `project.json` 自己写了 `verify.dependsOn`，Nx 没有把 targetDefaults 合并进去（`nx show project` 的解析结果无 `workspace-tools:deps`），所以跑 `dsh-archify-projects:verify` 不会跑全仓 deps（只跑它自己的 `deps:check`，34 modules）——F4。`dsh-cockpit:verify` 实测会跑 `workspace-tools:deps`。**

```
===== 7 =====
cockpit verify.dependsOn:
["workspace-tools:boundaries","workspace-tools:dsh-compat","workspace-tools:deps","workspace-tools:mobile-runtime","workspace-tools:selftest"]
archify verify.dependsOn:
["build","artifact:check","typecheck","lint","format:check","deps:check","test","workspace-tools:boundaries","workspace-tools:dsh-compat","workspace-tools:mobile-runtime","workspace-tools:selftest"]

--- dsh-cockpit:verify 实际任务
NX Running target verify for project dsh-cockpit and 5 tasks it depends on:
> nx run workspace-tools:deps
workspace-tools: ✔ no dependency violations found (1441 modules, 5905 dependencies cruised)
> nx run workspace-tools:dsh-compat
workspace-tools: DSH compatibility check ok: ... 566 source files ... 0 unguarded
NX Successfully ran target verify for project dsh-cockpit and 5 tasks it depends on  exit=0

--- dsh-archify-projects:verify 实际任务（无 workspace-tools:deps）
NX Running target verify for project dsh-archify-projects and 11 tasks it depends on:
> nx run dsh-archify-projects:build
> nx run workspace-tools:boundaries
> nx run dsh-archify-projects:lint
> nx run dsh-archify-projects:typecheck
> nx run workspace-tools:selftest
> nx run dsh-archify-projects:test
dsh-archify-projects: ✔ no dependency violations found (34 modules, 88 dependencies cruised)
> nx run workspace-tools:dsh-compat
> nx run workspace-tools:mobile-runtime
NX Successfully ran target verify for project dsh-archify-projects and 11 tasks it depends on  exit=0
```

另一个问题是 `tools/project.json` 的 `deps.inputs`（F3）。在副本里把命令换成 `./node_modules/.bin/depcruise`（避免副本 pnpm）后：

```
===== 7b =====
--- 干净基线（写入缓存）: ✔ no dependency violations found (1443 modules, 5908 dependencies cruised)  exit=0
--- 加 modules/ 跨模块违规后，不 skip 缓存:
> nx run workspace-tools:deps  [existing outputs match the cache, left as is]
✔ no dependency violations found (1443 modules, 5908 dependencies cruised)
Nx read the output from the cache ... exit=0            ← 违规被缓存吞掉
--- 同上 --skip-nx-cache:
error module-no-cross-import-k9c-a: modules/k9c-a/index.js → modules/k9c-b/index.js
x 1 dependency violations ... exit=1
--- 加 libs/ 浏览器引 node 内置后，不 skip 缓存:
> nx run workspace-tools:deps  [existing outputs match the cache, left as is] ... exit=0
--- 同上 --skip-nx-cache:
error client-no-node-builtin: libs/k9c-lib/client/page.js → fs ... exit=1
```

### 探测 8：engines 检查没被弄坏

**结论：没坏。** 副本里把 `dsh-cockpit` 的 `engines.dsh` 改成不兼容范围/无上界，新脚本都失败，且和旧脚本输出一致；`engines.node` 拒绝 26.13.1 也会失败。

```
===== 8 =====
--- 不兼容范围（新）:
DSH compatibility check failed:
  - dsh-cockpit: engines.dsh ">=0.3.0-rc.1 <0.3.0-rc.2" does not accept DSH 0.3.0-rc.3
  - dsh-cockpit: engines.dsh ">=0.3.0-rc.1 <0.3.0-rc.2" does not accept DSH 0.3.0-rc.4
new exit=1
--- 同上（旧）: 同两行; old exit=1
--- 无上界（>=0.3.0-rc.1，新）:
  - dsh-cockpit: engines.dsh ">=0.3.0-rc.1" is unbounded into 0.4.0; pin a tested upper bound   new exit=1
--- 手动另测 engines.node=">=24.22.3 <26.0.0":
  - dsh-cockpit: engines.node ">=24.22.3 <26.0.0" does not accept Node 26.13.1   exit=1
```

## 4. 发现的问题（F1–F7）

**F1（中）· 可选链接收者调用漏报（相对旧脚本是回归）**
`connection?.requestRejection('x')`、`connection?.requestRejection?.('x')`、`tools?.definitions()` 不被任何 error 规则命中（raw 0 条、门禁 exit 0），旧脚本会报。根因：error 规则只有 `$OBJ.requestRejection(...)` / `$OBJ.requestRejection?.(...)`、`$OBJ.definitions?.(...)`，没有 `$OBJ?.method(...)`；而守卫规则里反而写了 `$X?.requestRejection`。当前仓库没有这种调用（grep 仅 3 处守卫 + 非可选接收者的调用），所以现有门禁仍是绿的，但下一模块这么写就漏。TS/JS/TSX 全部 3 套规则都缺。
建议：给 4 条 API 规则（request-rejection / tools-definitions 至少；find-dom-node、react-dom 也可一并）补 `$OBJ?.…` 形状，并给 selftest fixture 加一条可选链调用。

**F2（中）· `client-no-node-builtin` 收紧后漏 `fs/promises`、`path/posix`（相对旧 archify 配置是回归）**
新规则 `^(node:|fs$|path$|os$|child_process$|crypto$|url$)` 对子路径不匹配；dependency-cruiser 把 `node:fs/promises` 归一成 `fs/promises`，所以连 `node:fs/promises` 也漏。旧规则 `^(node:|fs|path|...)` 能报（4 条 vs 1 条）。浏览器层引 `fs/promises` 是现实场景。
建议：改成 `^(node:)?(fs|path|os|child_process|crypto|url)(/|$)`（或保留前缀匹配并单独处理 `node:` 归一），并加 fixture。

**F3（中）· `deps` 的 Nx `inputs` 漏了 `modules/**`、`libs/**`，缓存会吞掉新目录的违规**
`tools/project.json` 的 `deps.inputs` 只有 `workspaceBoundaries`、`tools/depcruise.config.mjs`、`apps/**/*`（+ exclusions）；`workspaceBoundaries` 只含 `packages/**` 等。实测加 `modules/` 跨模块违规或 `libs/` 浏览器引 node 内置后，正常 `nx run workspace-tools:deps` 100% 缓存命中、`exit 0`，只有 `--skip-nx-cache` 才红。验收 3 的「新目录」在缓存/CI 常态下不可靠。
建议：`deps.inputs` 增加 `{workspaceRoot}/modules/**/*.{js,mjs,cjs,jsx,ts,tsx}`、`{workspaceRoot}/libs/**/*.{js,mjs,cjs,jsx,ts,tsx}`（与 `boundaries` 对齐）；顺手给 `dsh-compat.inputs` 补 archify `lib/**`，避免它扫的构建产物不在哈希里。

**F4（中）· `dsh-archify-projects:verify` 不跑 `workspace-tools:deps`，与「八个包 verify 都会跑」的说法不符**
Nx 对项目级 `verify.dependsOn` 做了覆盖而不是与 targetDefaults 合并；`nx show project dsh-archify-projects` 的解析结果里没有 `workspace-tools:deps`，实际 verify 只跑 11 个任务，depcruise 只跑了包内 `deps:check`（34 modules）。其余 7 个包走 targetDefaults，正常。注意：archify 的 `project.json` 不在 K9 地界，开发改不到；RESULT.md 的说法应改，并把这个缺口留给后续工作包。
建议：后续把 archify 的 `verify.dependsOn` 加上 `workspace-tools:deps`，或删掉项目级列表改由 targetDefaults 提供。

**F5（低-中）· `no-circular` 豁免比声明的宽：对任意 `.../lib/shell/device-ota.js|manager.js` 生效**
`from.pathNot: '(^|/)(packages/dsh-mobile-plugin/)?lib/shell/(device-ota|manager)\\.js$'` 没有锚定包根；实测新建 `libs/k9-ota/lib/shell/device-ota.js` ↔ `manager.js` 的环被静默豁免（exit 0），而 `libs/k9-ctrl/lib/shell/foo.js` ↔ `bar.js` 正常报错。BLOCKED.md 写「恰好这两个文件 / 其余任何循环仍然报错」不准确。三文件环仍报（好）。
建议：改成 `^(packages/dsh-mobile-plugin/)?lib/shell/(device-ota|manager)\\.js$`（全仓跑法锚在根、archify 包内跑法仍可匹配 `lib/shell/...` 不影响），修掉 mobile-plugin 循环后删除该豁免。

**F6（低）· selftest 第 3 组只覆盖 `-ts` 规则**
删掉全部 JS/TSX 8 条 API 规则和 `guard-tools-get-all-ts.yml` 后 selftest 仍 5/5；只有删 TS 规则才会红。K9 的要求「自检改成测真实规则」字面满足，但 JS/TSX 规则没有反向验证保护。
建议：fixture 增加 `bad.js`（或 `.jsx`）与 `bad.tsx` 各一份，断言对应的 `-js`/`-tsx` 规则 ID；再断言 `guard-tools-get-all` 守卫。

**F7（低）· `.mts/.cts` 规则支持但门禁不扫，README 与实现不一致**
`rules/README.md` 说 `-ts` 覆盖 `.ts/.mts/.cts`，规则也确实命中 `.mts/.cts`；但 `check-dsh-compat.mjs` 的 `SOURCE_EXTENSIONS` 仍是旧集合（`.js/.mjs/.cjs/.jsx/.ts/.tsx`），`.mts/.cts` 里的真实调用门禁 exit 0。当前仓库无这类文件，属潜在缺口（旧脚本也同样不扫）。
建议：把 `.mts`、`.cts`（如需要还有 `.mtsx`）加入 `SOURCE_EXTENSIONS`，或在 README/规则注释里写明门禁当前只扫六种扩展名。

**其他观察（不算 K9 缺陷）**：`check-dsh-compat.mjs` 只扫 `packages/`（BLOCKED 已写），`apps/ modules/ libs/` 不在此门禁范围；`client-no-node-builtin` 的 builtin 名单本就不含 `http`/`net`/`stream` 等（旧配置就这样）；循环依赖的真实源码修复仍在 mobile-plugin，属后续工作包。

## 5. 试过但没问题的点（避免只记坏消息）

- 四条 API 在 `.js/.mjs/.cjs/.jsx/.ts/.tsx` 每种扩展名各 4 条命中，共 32 条；`.jsx` 确实由 `-js` 规则解析。
- 守卫是文件级、按守卫种类放行；别的文件里的守卫不放行；注释/字符串里的守卫不再误放行（比旧脚本更严）。
- 注释、块注释、字符串、模板字符串、JSX 属性/文本、类型声明、对象方法定义、`.d.ts`、`tests/`、`skills/`、`mock/`、`docs/` 共 0 误报（旧脚本 33 条误报）。
- 循环豁免对三文件环仍报；mobile-plugin 基线循环在豁免下绿、严格配置下红。
- 新目录 `packages/ apps/ modules/ libs/` 的跨模块、client/host、shared、node 内置、libs 循环都报。
- archify 包内 `deps:check` 走公共配置且副本里能红；nx 目标 exit 0 并有模块统计。
- 删 `-ts` 规则 selftest 红；坏规则 YAML（ast-grep exit 8）和坏 `ruleDirs`（exit 6）都会让门禁失败，不会静默通过。
- engines.dsh 不兼容范围/无上界、engines.node 不兼容 Node 26 都会失败，新旧输出一致。
- 原始 `ast-grep scan` 在仓库上是 3 条被守卫的 error + 3 条 info 守卫，与 RESULT.md 描述一致（入口仍是 wrapper，不是裸 scan）。
- 工作树在这轮跑完后 `git status --porcelain | wc -l` 为 0（除本检查新增文件）；archify `lib/`、`dist/`、`coverage/` 内容与运行前逐字节一致。

## 6. 给主会话的建议（每条一句）

1. 先修 F3：给 `workspace-tools:deps` 的 inputs 补 `modules/**`、`libs/**`，否则「新目录违规」在缓存模式下会假绿。
2. 修 F1：给 ast-grep 错误规则补 `$OBJ?.…` 可选链接收者形状，并加自检样例，别让可选链调用漏过。
3. 修 F2：`client-no-node-builtin` 改回能匹配 `fs/promises`、`path/posix`（及归一后的 `node:` 子路径）的正则。
4. 记 F4 为后续项：`dsh-archify-projects:verify` 目前不跑全仓 `workspace-tools:deps`，RESULT/BLOCKED 的「八包都跑」说法要改。
5. 修 F5：把 `no-circular` 的 `pathNot` 锚定到根（`^(packages/dsh-mobile-plugin/)?lib/shell/...`），别放过其它包的同名文件。
6. 修 F6：selftest 第 3 组补 JS/TSX fixture，保证删 JS/TSX 规则也会红。
7. 修 F7：门禁 `SOURCE_EXTENSIONS` 补 `.mts/.cts`，或把 README 的扩展名说法改准。
8. 保留现有守卫语义（文件级 + 守卫种类）与坏配置 fail-closed 行为，这两点实测没问题。
9. 后续修 mobile-plugin 存量循环后记得删掉 `no-circular` 豁免并复跑 `workspace-tools:deps`。

## 7. 清理

- 本轮没有启动 DSH、没有起常驻服务；Playwright 只在副本 selftest 里开了无头 Chrome 并已关闭；临时目录 `chk-k9` 由 `run-check.sh` 的 trap 删除。
- 工作树里只新增/修改 `docs/plan/checks/k9/` 下文件；开发文件一个字节未改；`git status` 在提交后应为 0。
