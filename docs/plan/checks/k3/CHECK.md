# K3 检查报告（libs/dsh-api：类型入口与接口清单）

**总判断：要加限定条件。**

类型入口本身站得住：`tsconfig` 严格项全部继承、`src/` 只有类型再导出（编译产物只有 `export {};`）、没有 `any`/`@ts-ignore`、依赖全在 `devDependencies` 且版本与 lockfile/实际安装一致、反向验证（换一个 DSH 0.3 不存在的服务名 `sessionArchiver`）红→绿可复现。**要加限定条件的是接口清单的完整性和口径**：

1. **清单漏了真实的 DSH 服务与事件**：`dsh-archify-projects/src/host` 用 `serviceOf(ctx, '<name>')`（内部是 `ctx.get(name)` + `ctx[name]`）读服务，**15 处 / 7 个名字**全部没进清单（`workspaceRegistry`、`sessionController`、`sessionProjections`、`agentDefaultModel` 这 4 个名字在清单 `service` 里完全没有；`agents` 5 处、`agentPresets` 2 处、`connection` 1 处也没记）；`dsh-horon/index.js:1206` 的 `scope.on('credentials/reference-updated', …)`（别名接收者）这 1 个真实事件也没进清单。清单只认字面 `ctx` 接收者，`--check` 对这些形态会**假绿**（实测加探针仍 exit 0）。
2. **`102` 是「使用处数」不是「接口数」，且 page 注册被三处计数**：10 个 page key 各自对应 2 处 `cockpit.page` slot（inject + register）+ 1 条 page，共 30 条；slot 36 里有 22 条是 `cockpit.page`（20 来自这 10 个页面注册，另 2 条是 cockpit 自己 entriesOfSlot/subscribe）。名字去重后是 service 7 / inject 12 / event 8 / slot 7 / page 10。报告说「102 条」时需带这个口径。
3. **`--check` 只能对默认 roots 用**：`--check --roots packages,no-such-root` 会因清单里记录着默认 roots 而退出 1（不是崩溃）；`--json --roots packages,no-such-root` 正常跳过不存在的根（exit 0，`skippedRoots:["no-such-root"]`）。任务书「`--roots packages,no-such-root` 跳过不存在根不报错」只在 `--json`/`--write` 下成立。
4. **任务书验收 3 的字面 grep 只能核实 3/11 条 service**：11 处 service 里 3 处是 `ctx.get('…')`（`configEditor`、`credentials`、`llm`），8 处是 `ctx.get?.('…')` / `ctx?.get?.('…')`。开发在 `BLOCKED.md §4` 与 README 已说明并给出带 `\??` 的核实命令，这是源码事实不是造假；但照任务书字面命令做只能命中 3 条。
5. **类型入口的纯度边界**：`tsconfig.base.json` 自带 `skipLibCheck:true`（K3 未加也未关），DSH 自己 `.d.ts` 内部的类型漂移不会被这层抓到（抓到的是再导出符号缺失 TS2305、Context 成员缺失 TS2339）；另外根 `node_modules` 里有 mobile 旧线包，`dsh-llm@0.3.0-rc.1` 的 `.d.ts` 里 import 的 `@deepseek-ai/dsh-attachment` 解析到 root 的 `0.1.1-rc.2`（DSH 该包未声明它，靠 hoist 兜底，被 skipLibCheck 掩盖）。直连的 17 个钉版解析正确。
6. **接进后续验证的结论**：`dsh-api` 已在 Nx 的 `verify` 项目集合里，根 `pnpm run verify` 与 CI（main/manual `run-many -t verify`、PR `affected -t verify`）都会跑到；改 `packages/*` 或 `libs/dsh-api` 时 `affected` 也包含 `dsh-api`。唯一缺口：当前 `modules/` 下没有 Nx 项目，**只改 `modules/` 时 `nx affected` 输出为空**，PR 的 affected CI 不跑 `dsh-api:verify`，要等合入 main 的 `run-many` 才跑。仓库里没有 `agent:verify` 或 `tools/agent/**`；接线完全靠 Nx 自动发现。
7. **小口径不一致**：`PROGRESS.md:16/49`、`BLOCKED.md` 写「16 个 `@deepseek-ai/*` + `schemastery`」，`RESULT.md:249` 写「17 个 `@deepseek-ai/*`」；实际 17 个 `devDependencies` 全部以 `@deepseek-ai/` 开头（`schemastery` 也在内），是同一份 17 项。

检查对象：`/home/xirizhi/work/worktrees/dsh-plugins/k3`（分支 `wp/k3`，开发提交 `55cab5d` + `1aece59`）。本检查子代理没有参与 K3 开发；没有修改任何开发文件（`git status --porcelain -- . ':(exclude)docs/plan/checks/k3'` 为空）。所有命令都在临时副本 `/home/xirizhi/work/tmp/2026-12-23/chk-k3` 里跑；没有启动 DSH、没有访问 127.0.0.1:13080/:3080、没有读 `~/.dsh`、没有 `git push`。完整可复现脚本：`check/run-check.sh`；最后一次运行输出：`check/last-run.txt`（`PASS=69 FAIL=0 INFO=9`，exit 0）。主会话已重跑的 `dsh-api:typecheck`、`inventory.mjs --check/--json`、`dsh-api:verify`、`eslint libs`、八包 verify 902/0/0，本报告不重复贴；本报告补的是主会话没说的探测。

---

## 一、读脚本找假检查

| 脚本/配置 | 实际做法 | 判断 |
| --- | --- | --- |
| `libs/dsh-api/scripts/inventory.mjs`（539 行） | 用 `typescript` 编译器 API `createSourceFile` + AST 遍历，不用正则；`--check` 把**从源码重新生成**的 JSON/MD 与磁盘文件**逐字节**比较，不一致打印第一处 diff 并 `process.exit(1)`；`--write` 重写两个文件；`--json` 只打 stdout；`--roots` 可配。 | 不是假检查：注释/字符串里的伪调用不会误报（实测绿）、源码增删会红（实测 +7/-1 均红）、手改 md/json 会红。**但它的「期望值」来自它自己**：`--check` 只能发现「源码变了没重新生成」，发现不了「生成器本来就没扫到某类写法」——第 4 节就是这种假绿。没有 `\|\| true`、没有 skip/todo。 |
| `libs/dsh-api/project.json` | `typecheck`（`tsc -p libs/dsh-api/tsconfig.json`）、`inventory:check`、`inventory:write`（`cache:false`）、`verify`（`inventory --check && tsc`）；inputs 显式含 `packages/modules/libs` 源码 glob、`tsconfig.harness.json`、`tsconfig.base.json`；排除 mobile/archify-lib。 | 目标是真的；`inventory:check`/`verify` 的 inputs 让源码变化能使缓存失效；`verify` 是 `&&` 串联不是 `;`。 |
| `libs/dsh-api/package.json` scripts | `inventory` = `--write`；`inventory:check` = `--check`；`typecheck` = `tsc -p tsconfig.json`；`verify` = `inventory:check && typecheck`。 | 与 Nx 目标命令一致，没有隐藏开关。 |
| `tsconfig.json` | extends `../../tsconfig.harness.json`；只加 `rootDir: src`、`types: []`、`include: ["src/**/*.ts"]`。 | 有效配置里 `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`verbatimModuleSyntax`、`isolatedModules`、`noEmit` 全为 true（`tsc --showConfig` 实测），没有放宽。`skipLibCheck:true` 来自 `tsconfig.base.json`，不是 K3 加的。 |
| `src/*.ts` | 4 个文件：`index.ts`/`host.ts`/`browser.ts` 全是 `export type`；`inventory.ts` 只有 `type`/`interface`。 | 无运行时代码：`noEmit=false` 发烟编译后 4 份 `.js` 去掉注释只剩 `export {};`；`grep '@ts-ignore\|@ts-expect-error\|@ts-nocheck\|\bany\b'` 无命中。 |
| `README.md` / `BLOCKED.md` | 声明了扫描范围、排除理由、`via` 字段、`dsh-invariants` 缺失、`ctx.get?.` grep 形式。 | 与实测一致（除第 1 节限定的完整性）。 |

**没有发现**：`|| true`、吞失败、写死期望计数、只 grep 文本不看行为、skip/todo、放宽断言。唯一「弱」的地方是生成式检查的固有循环性（源码 → 脚本 → 清单，脚本没认出的写法两端一致），已列为限定条件 1。

---

## 二、对照 `K3.md` 验收

### 验收 1：`dsh-api:typecheck` 退出 0；清单脚本能生成/校验

- `node node_modules/typescript/bin/tsc -p libs/dsh-api/tsconfig.json` → exit 0（副本，与 `project.json` 的 `typecheck` 命令逐字相同）。
- `node libs/dsh-api/scripts/inventory.mjs --check` → `dsh-api inventory: 102 entries (service 11, inject 33, event 12, slot 36, page 10); roots=packages,modules,libs` / `inventory:check ok`，exit 0。
- `--write` → exit 0，紧接 `--check` exit 0；`--json` 顶层 `total=102`、`entries.length=102`、`sum(counts)=102`、`counts={service:11,inject:33,event:12,slot:36,page:10}`。
- `--roots packages,no-such-root --json` → exit 0，`skippedRoots:["no-such-root"]`；`--check --roots packages,no-such-root` → exit 1（roots 元数据差异，见限定条件 3）。
- 结论：**证据够**，补了限定条件 3。

### 验收 2：反向验证（不存在接口名 → typecheck 红；还原绿）

我自己换了一个 DSH 0.3 里不存在的服务名（不是开发的 `apiProxy`）：`sessionArchiver`。先确认上游 DSH 0.3 树里 0 处：

```
$ grep -rlE 'sessionArchiver' /home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai --include='*.ts' --include='*.d.ts'
（无输出，0 处）
```

副本里 `libs/dsh-api/src/zz-reverse-probe.ts`：

```ts
import type { Context } from './host.js'
export function probe(ctx: Context): unknown { return ctx.sessionArchiver }
```

```
$ tsc -p libs/dsh-api/tsconfig.json
libs/dsh-api/src/zz-reverse-probe.ts(5,14): error TS2339: Property 'sessionArchiver' does not exist on type 'Context'.
exit=2
```

第二种红（从入口要一个不存在的类型名）：

```
libs/dsh-api/src/zz-reverse-probe.ts(1,15): error TS2305: Module '"./browser.js"' has no exported member 'SessionArchiverService'.
exit=2
```

删掉探针后 `tsc` exit 0。结论：**红绿都成立**，类型入口确实会因 DSH 接口消失而编译失败。

### 验收 3：清单真实（抽查 + 条数）

- 全部 102 条逐条核对：每条 `file:line` 那一行都含 `name`（或 `via` 的常量名）——**0 例外**（`probe-inventory`：`file:line 不含 name/via 的条目数 = 0`）。
- 抽 10 条（5 种 kind 各 2 条）按 `file:line` 打印，全部命中，见下（原始行）：

| kind | name | file:line | 该行 |
| --- | --- | --- | --- |
| service | `skills` | `packages/dsh-context-domains/lib/catalog.js:12` | `const skills = ctx.get?.('skills')` |
| service | `agents` | `packages/dsh-context-domains/lib/preset-hide.js:204` | `const service = ctx.get?.('agents')` |
| inject | `webServer` | `packages/dsh-archify-projects/src/host/index.ts:62` | `ctx.inject(['webServer'], (scoped) => {` |
| inject | `remote.pluginManager` | `packages/dsh-plugin-updater/client/client.js:721` | `ctx.inject(['remote.pluginManager'], (scope) => {` |
| event | `agent/pre-step` | `packages/dsh-horon/harness.js:467` | `ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {` |
| event | `connection/reset` | `packages/dsh-plugin-updater/client/client.js:698` | `ctx.on('connection/reset', notify),` |
| slot | `conversation.hero.options` | `packages/dsh-context-domains/client.js:1790` | `ctx.slots.inject('conversation.hero.options', () =>` |
| slot | `settings.section` | `packages/dsh-leftpanel/client/client.js:1559` | `ctx.slots.inject('settings.section', () => ctx.slots.register({` |
| page | `horon-graph` | `packages/dsh-horon/client.js:3132` | `key: 'horon-graph',` |
| page | `context-domains` | `packages/dsh-context-domains/client.js:1817` | `key: 'context-domains',` |

- `via` 共 7 条，全部能 grep 到，且常量在同文件定义成该值：`PAGE_SLOT='cockpit.page'`（cockpit/client.js:27）、`SLOT='sidebar.panellist'`（leftpanel/client/client.js:51）、`PANEL_ID='archify-projects'`（entry.tsx:17）/`'credentials-vaultwarden'`（client.js:22）/`'dsh-horon'`（client.js:22）。
- 条数一致：脚本输出 / JSON `total` / `entries.length` / `sum(counts)` / `dsh-api.md` 概览全部 102（11/33/12/36/10）。
- 5 个服务名的 grep 核实（任务书要的 5 条）：`skills`（catalog.js:12、http.js:481、preset-hide.js:134）、`agents`（preset-hide.js:204、projects.js:35）、`llm`（compaction.js:64）、`configEditor`（horon/index.js:259）、`pluginManager`（plugins.js:57、71）。注意其中只有 `llm`/`configEditor` 是字面 `ctx.get('…')`，其余是 `ctx.get?.('…')`（见限定条件 4）。
- 结论：**已收录的 102 条都真实**；但「清单完整」不成立（第 4 节）。

### 验收 4：八包 verify ≥902 / boundaries 0

主会话已重跑确认 902/0/0 与 `workspace-tools:boundaries` exit 0；本检查不重复。我额外确认了 K3 新增项目不会破坏这套验证：`nx show projects --with-target verify` 包含 `dsh-api`（见第 6 节）。

---

## 三、类型入口有没有放水（探测 1）

- **extends 与严格项**：`tsc --showConfig` 实测（节选）：

```
"strict": true, "skipLibCheck": true, "noUncheckedIndexedAccess": true,
"exactOptionalPropertyTypes": true, "verbatimModuleSyntax": true,
"isolatedModules": true, "noEmit": true, "rootDir": "./src", "types": [],
"files": ["./src/browser.ts","./src/host.ts","./src/index.ts","./src/inventory.ts"]
```

没有关闭任何严格项。`skipLibCheck:true` 来自 `tsconfig.base.json`（K1 的基线），不是 K3 加的。
- **只有类型再导出**：`noEmit=false` 编译产物 4 份 `.js` 去掉注释后均只有 `export {};`；`src` 中没有 `any`、`@ts-ignore`、`@ts-expect-error`、`@ts-nocheck`、`declare`、运行期 `export const/function/class`（只有注释里出现「declare module」「export const inject」字样）。`inventory.ts` 只有类型声明。
- **`types: []` 有没有丢类型环境**：`src` 只做类型再导出，不用 Node/DOM 全局；实测：
  - 当前 `types: []` 下，探针 `const buf: Buffer` → `TS2591 Cannot find name 'Buffer'`（exit 2）；
  - 去掉 `types: []` 后同一探针仍 exit 2（本机 `@types/node` 26.6.12 存在，但 TS 6 不会自动注入）；
  - 显式 `types: ["node"]` 才 exit 0。
  所以 `types: []` 在当前 `src` 上没有弄丢任何东西；它挡住的是未来的 Node 全局依赖（符合「纯类型入口」）。它不是 `dsh-api` 类型解析失败的原因。
- **反向验证**：见验收 2（`sessionArchiver` 红/绿）。
- **消费者探针**：在副本里用 `tsconfig.harness.json` 的严格设置，从 `.`、`/host`、`/browser`、`/inventory` 四个入口取 `Context`、`Service`、`CredentialRef`、`ToolDefinition`、`SlotMap`、`LocaleId`、`ThemePreference`、`StoreDecl`、`DshApiInventory`、`DshApiKind`、`DshApiUse` → `tsc` exit 0（`exports` 的 `types` 条件与 `moduleResolution: Bundler` 可用）。
- **结论**：类型入口没有放水；限定见「总判断」第 5 条（`skipLibCheck` 与根 hoist 的旧包）。

---

## 四、清单对不对（探测 2）

- **抽样**：10 条（2 条/kind）见验收 3 表；全部 `file:line` 对得上；全部 102 条行内容 0 例外。
- **`inject` 33 条的构成**：`ctx.inject([...])` 调用 **15 条** + 插件/客户端模块 `inject` 数组声明 **18 条**（来自 9 个声明点）：
  - 服务端 `export const inject`：`packages/dsh-context-domains/index.js:15`（`['webServer','connection']`，2 条）；
  - 客户端模块 `inject: [...]`：archify entry.tsx:20（2）、cockpit client.js:230（2）、vaultwarden client.js:1734（2）、design-system src/client.js:265（2）、horon client.js:3109（2）、leftpanel client.js:365（2）、plugin-updater client.js:672（3：slots/locale/remote）、context-domains client.js:1786（1：slots）。
  - 空数组 `export const inject = []`（plugin-updater/index.js:20、leftpanel/index.js:33）不产生条目，正确。
  - 扫描范围内**没有** `inject: { required: [...] }` 或 `ctx.inject({...})` 对象形式；`ctx.inject` 全是数组字面量（唯一的 `ctx.inject(names, …)` 在已排除的 mobile-plugin/lib/client.js:469）。所以 33 条算对了。
- **`slot` 36 与 `page` 10 是否重复计数**：**名字层面不重复**（slot 只有 7 个名字：cockpit.page 22 处、sidebar.panellist 4、conversation.hero.options 2、conversation.session.header.utilities 2、main 2、settings.general.item 2、settings.section 2；page 10 个 key 只出现在 page kind）。**但同一处页面注册被计 3 次**：每个 page key 都有 1 处 `slots.inject('cockpit.page')` + 1 处 `slots.register({ name:'cockpit.page', key })`（2 条 slot）+ 1 条 page；10 个 page 共 30 条。`slot` 的 22 条 cockpit.page = 20 条来自这 10 个注册 + 2 条 cockpit 自己（`entriesOfSlot` client.js:111、`subscribe` client.js:264）。所以「102 条」是使用处数，不是 102 个不同接口（去重名字：7/12/8/7/10）。
- **`via` 是否每条都能 grep**：7 条全部能；见验收 3。
- **清单里 `dsh-api` 自己**：`libs/dsh-api` 在扫描根里，但 `scripts/` 被排除、`src/` 只有类型再导出，不产生条目（实测 0 条）。
- **结论**：已收录条目真实、分类与计数自洽；口径需按上面解释（限定条件 2）。

---

## 五、漏项（探测 3，自己 grep）

### 5.1 漏了 15 处 service（7 个名字）——`serviceOf(ctx, '<name>')`

`packages/dsh-archify-projects/src/host/context.ts:270-285` 有一个 helper：

```ts
export function serviceOf<T>(ctx: HostContext, name: string): T | undefined {
  try {
    const viaGet = ctx.get(name)      // 动态参数，扫描器不解析
    ...
  } catch { ... }
  try {
    const direct = (ctx as unknown as Record<string, unknown>)[name]
    ...
```

它的调用点全部传字符串字面量，`grep` 得到 **15 处 / 7 个名字**（`probe-missing` 实测）：

```
connection           packages/dsh-archify-projects/src/host/http.ts:144
sessionController    packages/dsh-archify-projects/src/host/index.ts:45
agents               packages/dsh-archify-projects/src/host/index.ts:45
sessionController    packages/dsh-archify-projects/src/host/models.ts:34
sessionController    packages/dsh-archify-projects/src/host/runner.ts:314
agents               packages/dsh-archify-projects/src/host/runner.ts:336
agents               packages/dsh-archify-projects/src/host/runner.ts:382
agentPresets         packages/dsh-archify-projects/src/host/runner.ts:383
agents               packages/dsh-archify-projects/src/host/runner.ts:818
sessionProjections   packages/dsh-archify-projects/src/host/runner.ts:979
sessionProjections   packages/dsh-archify-projects/src/host/runner.ts:1006
agents               packages/dsh-archify-projects/src/host/runner.ts:1207
agentPresets         packages/dsh-archify-projects/src/host/runner.ts:1208
agentDefaultModel    packages/dsh-archify-projects/src/host/runner.ts:1237
workspaceRegistry    packages/dsh-archify-projects/src/host/workspace.ts:34
```

- 这 15 处在清单 `service` 里**一条都没有**（`probe-missing`：15/15 未被记录）。
- 其中 4 个名字在清单 `service` 里完全没有：`workspaceRegistry`、`sessionController`、`sessionProjections`、`agentDefaultModel`；`connection` 只出现在 `inject`、不在 `service`；`agents` 清单 2 处（另 5 处没记）、`agentPresets` 清单 1 处（另 2 处没记）。
- 这些不是注释里的字样：`serviceOf` 真的执行 `ctx.get(name)` 和 `ctx[name]`，`runner.ts` 用它创建子代理会话、读默认模型、读投影；DSH 升级删掉这些服务时，清单不会提示。

### 5.2 漏了 1 处 event——`scope.on('credentials/reference-updated', …)`

`packages/dsh-horon/index.js:1204-1207`：

```js
ctx.inject(['credentials'], (scope) => {
  const refresh = () => refreshModelCredentials(scope.credentials)
  scope.on('credentials/reference-updated', refresh)
  refresh()
})
```

- 接收者是 `scope`（inject 出来的子 ctx），不是字面 `ctx`，清单的 `isCtxReceiver` 只认 `ctx` / `.ctx`，所以漏掉。
- 该事件在 DSH 0.3 真实存在：`/home/xirizhi/work/upstream/dsh/node_modules/@deepseek-ai/dsh-credentials/src/types.ts:88` 声明 `'credentials/reference-updated'(ref: CredentialRef): void`；清单 `event` 里没有它（`probe-missing` 实测）。

### 5.3 扫描器盲区实测（为什么 `--check` 发现不了）

副本里加一个文件：

```js
export function wire(ctx, scope, name) {
  ctx.get(name)
  scope.on('ghost/alias-event', () => {})
  serviceOf(ctx, 'ghostHelperService')
}
```

`node libs/dsh-api/scripts/inventory.mjs --check` → **exit 0（绿）**，三条都没进清单。对照：同文件 `const SERVICE = 'ghostConstService'; ctx.get(SERVICE)` 会被解析（`--check` 红，total 103 / service 12）。所以盲区是「动态参数 / 别名接收者 / helper 包装」，不是「同文件常量」。

### 5.4 没有漏的形态

- 对象形式 `inject: { … }` / `ctx.inject({ … })`：扫描范围（含 mobile 在内）都没有。
- `ctx.get` / `ctx.on` / `ctx.slots.*` 的字面写法：清单覆盖完整（`probe-inventory` + AST 扫描核对；其余 `.get/.on` 命中是 `query.get`、`headers.get`、`child.on`、`ws.on` 等非 DSH 调用）。
- `slots.inject/register/subscribe/entriesOfSlot`：8 个包的运行时源码里全部命中（`register` 的 `name` 全是字面量或同文件常量）。
- 其他 `@deepseek-ai/*` 包引用（`import`/`require`/`dsh.client.inject`/tsdown externals）与 17 个钉版的对照：8 个包源码实际 import 的 DSH 包是 `cordis`、`dsh-credentials`、`dsh-home-paths`、`dsh-launch-environment`、`schemastery`，全在钉版里；`dsh-client-*`/`dsh-api-remotes` 来自 `dsh.client.inject` 或 tsdown externals；没有发现「用了但没钉」的包。`dsh-invariants` 在 DSH 0.3 上游树里确实不存在，`@deepseek-ai/dsh` 的 `dependencies` 里也没有（与 `BLOCKED.md §1` 一致）。

---

## 六、清单会不会假通过（探测 4）

| 探测（副本里做） | 期望 | 实测 |
| --- | --- | --- |
| 加 5 种 kind 探针（service/inject/event/slot/page + `export const inject`） | `--check` 红 | exit 1；期望 `total 109`（service 12 / inject 35 / event 13 / slot 38 / page 11） |
| 去掉已有 `ctx.get('llm')`（`compaction.js:64`） | 红 | exit 1；期望 `total 101`（service 10） |
| 注释 + 字符串里写 `ctx.get('ghostInComment')` / `ctx.on('ghost/comment-event')` / `ctx.slots.inject('ghost.slotInString')` | 绿（AST 不当证据） | exit 0 |
| `modules/zz-probe/index.js` 加 `ctx.get('ghostFromModules')` | 红 | exit 1（modules 根被扫） |
| `libs/zz-probe/index.js` 加 `ctx.slots.inject('ghost.from.libs')` | 红 | exit 1（libs 根被扫，slot 37） |
| 手改 `dsh-api.md` 加一行 | 红 | exit 1；`dsh-api.md: 与源码生成结果不一致，第 138 行` |
| 手改 `api-inventory.json` 把 `total` 改 101 | 红 | exit 1；diff 显示 101/102 |
| `--json --roots packages,no-such-root` | exit 0 且跳过 | exit 0；`skippedRoots:["no-such-root"]`，total 102 |
| `--check --roots packages,no-such-root` | —— | **exit 1**（roots 元数据差异；不是崩溃） |
| 加探针 → `--write` → `--check` | 一致绿 | `--write` exit 0，`--check` exit 0；JSON 里有 `ghostWriteService`；还原后基线绿 |
| 排除目录（mobile / archify-lib / design-system client）里加调用 | 绿 | exit 0（按文档排除；不会误伤） |
| 去掉 mobile 排除后重算（核开发说的数字） | 158 / 56 / 30 文件 | 实测 `totalWithMobile=158 mobileEntries=56 byKind={"service":38,"inject":7,"event":5,"slot":6} files=30` |

结论：**`--check` 对「源码 ↔ 清单」的漂移是真守卫**；但它对「生成器没覆盖的写法」是假绿（第 5 节），且 `--check` 只能按默认 roots 校验。

---

## 七、依赖钉死（探测 5）

- `libs/dsh-api/package.json`：没有 `dependencies`、没有 `peerDependencies`、`private: true`；`devDependencies` 17 个，全部 `@deepseek-ai/*`：
  - `@deepseek-ai/cordis: 4.2.0`
  - `@deepseek-ai/schemastery: 3.20.0`
  - 其余 15 个 `@deepseek-ai/dsh-*: 0.3.0-rc.1`（`dsh-api-remotes`、`dsh-client-locale`、`dsh-client-store`、`dsh-client-ui-dockkit`、`dsh-client-ui-layout`、`dsh-client-ui-plugin-manager`、`dsh-client-ui-primitives`、`dsh-client-ui-settings`、`dsh-client-ui-sidebar`、`dsh-client-ui-slots`、`dsh-client-ui-theme`、`dsh-credentials`、`dsh-home-paths`、`dsh-launch-environment`、`dsh-tools`），全部无 `^`/`~`。
- `pnpm-lock.yaml` 的 `libs/dsh-api` importer 有 17 条，`specifier` 与解析版本均等于钉版（带 peer 后缀的版本去掉括号后一致，例如 `dsh-tools` → `0.3.0-rc.1`、`dsh-api-remotes` → `0.3.0-rc.1`）；`pnpm install --frozen-lockfile --lockfile-only --offline --ignore-scripts` exit 0，副本 lockfile 与工作树 `cmp` 一致（未改动）。
- 实际安装（`libs/dsh-api/node_modules` 优先，其次 root）：17 个全部解析到钉版（`cordis@4.2.0`、`schemastery@3.20.0`、其余 `0.3.0-rc.1`）；`dsh-client-*` 在 root、`cordis`/`dsh-credentials`/`dsh-home-paths`/`dsh-tools` 在 `libs/dsh-api/node_modules`。
- 环境事实（不是 K3 缺陷，但影响「类型 oracle」的纯度）：
  - root `node_modules` 有 mobile 旧线包：`cordis@4.0.4`、`dsh-credentials@0.1.1-rc.2`、`dsh-tools@0.1.1-rc.2`、`dsh-home-paths@0.3.0-rc.4`、`schemastery@3.20.1`；
  - `tsc --traceResolution`：直连 `cordis` 解析 `libs/dsh-api/node_modules/@deepseek-ai/cordis@4.2.0`；`dsh-client-ui-slots/locale/theme/store` 的嵌套 `cordis` 也是 4.2.0；但 `dsh-llm@0.3.0-rc.1` 的 `.d.ts` 里 `@deepseek-ai/dsh-attachment` 解析到 root 的 `0.1.1-rc.2`（DSH 的 `dsh-llm` 没声明它，靠 hoist 兜底；`skipLibCheck` 让它不报错）。
  - `@deepseek-ai/dsh-invariants` 不在 DSH 0.3 上游树、不在 `@deepseek-ai/dsh` 的 dependencies；未钉有依据。
- 没有重跑 `npm view`（registry 可达性）：本次核对的是 `package.json` / lockfile / 实际安装三处一致；未重新访问 npm registry。

---

## 八、会不会被后续破坏（探测 6）

- `nx show projects --with-target verify` → 列表包含 `dsh-api`；`--with-target typecheck`、`--with-target inventory:check` 也包含 `dsh-api`。
- 根 `package.json` 的 `scripts.verify` = `NODE_ENV=test nx run-many -t verify lint:design && …`，`run-many -t verify` 会覆盖 `dsh-api`。
- `.github/workflows/verify.yml` 同时有 `pnpm nx run-many -t verify pack-check`（main/manual）和 `pnpm nx affected -t verify pack-check`（PR）。
- **affected 实测**（临时 git 副本）：改 `packages/dsh-cockpit/client.js` → `show projects --affected` 输出 `dsh-cockpit / dsh-api / workspace-tools`（`dsh-api` 被带进，因为 `verify` inputs 显式含 `packages/**/*`）；改 `libs/dsh-api/scripts/inventory.mjs` → `dsh-api / workspace-tools`；**改 `modules/README.md` → 输出为空**（当前 `modules/` 下没有 Nx 项目），PR 的 affected CI 不会跑 `dsh-api:verify`，合入 main 的 run-many 才跑。
- `tools/agent/**` 不存在，全仓没有 `agent:verify`；接线完全靠 Nx 自动发现，没有显式的「verify 必须包含 dsh-api」断言。
- 结论：**不是「单跑才过」**；已接入根 verify 与 CI。缺口只有 `modules/` 无项目时的 PR affected（当前 `modules/` 只有 README，尚无实际源码）。

---

## 九、其他核对

- `RESULT.md` 的「逐条核对 0 例外」：复核为 0 例外（102 条）。
- `RESULT.md` 的「11 处 service 里 3 处字面、8 处可选」：复核 3/8 正确。
- `RESULT.md` / `BLOCKED.md` 的「mobile 56 条、总数 158、30 文件」：复核一致（service 38 / inject 7 / event 5 / slot 6）。
- `via` 7 条：复核一致。
- 小口径不一致：`PROGRESS.md:16/49`、`BLOCKED.md` 写「16 个 `@deepseek-ai/*` + `schemastery`」，`RESULT.md:249` 写「17 个 `@deepseek-ai/*`」；实际 17 个全部是 `@deepseek-ai/*`（含 `schemastery`）。
- 未发现 K3 改动越界：`git show --numstat 55cab5d` 只动 `libs/dsh-api/**` 与 `pnpm-lock.yaml`（461 行全增、0 删）；`1aece59` 只动 `docs/plan/worklog/k3/*`。

---

## 给主会话的建议

1. 把 `serviceOf(ctx, '<name>')` 的 15 处（7 个名字）与 `scope.on('credentials/reference-updated')` 补进清单或让扫描器支持「同文件 helper + 注入回调别名」，否则 M2 搬 `dsh-archify-projects` / `dsh-horon` 时这份清单会在 DSH 升级时漏报。
2. 给清单加一条独立的「漏项哨兵」：至少扫描 `serviceOf(ctx, '…')` 与 inject 回调里的 `scope.on('…')`（或把 `isCtxReceiver` 放宽到注入回调参数名），并让 `--check` 对这种形态也能红。
3. 在报告与后续任务书里把 `102` 写成「102 处使用（去重名字 7/12/8/7/10）」；不要把 102 当接口数，也不要再把 page 注册算成 1 条。
4. 如果希望 `--check` 支持 `--roots`，让它只比较 `entries`/`counts` 而忽略 `roots`/`skippedRoots`；否则在 README 写明 `--check` 只能按默认 roots 用。
5. 在 M2 把 `modules/` 建成 Nx 项目之前，PR 的 affected CI 不会因 `modules/` 改动触发 `dsh-api:verify`；建议给 `dsh-api` 加一条显式 affected 守卫（或在 `workspace-tools` 里断言 verify 项目集合含 `dsh-api`）。
6. 接受 `skipLibCheck:true` 是基线的既成事实，但不要把它当「DSH 0.3 类型 oracle」的保证；若要把类型入口当升级闸门，后续工作包可考虑在 `dsh-api` 单独 `skipLibCheck:false` 试跑（当前会暴露根 hoist 的 `dsh-attachment` 旧版问题，需先清理 mobile 旧线或改隔离 linker）。
7. 修正 worklog 的 devDependencies 口径（统一写「17 个 `@deepseek-ai/*`（含 `schemastery`）」）。
8. 保留 `--check` 的严格字节比较与 `--write` 流程，但后续任何清单类工作包都要像本次一样用独立 probe 验证「生成器认不出的写法」，不能只信 `--check` 绿。

---

## 复现

```sh
cd /home/xirizhi/work/worktrees/dsh-plugins/k3
bash docs/plan/checks/k3/check/run-check.sh    # 最后一次输出见 check/last-run.txt
```

- 脚本只读工作树，所有改文件的探测都在 `/home/xirizhi/work/tmp/2026-12-23/chk-k3/run` 的副本里做；结束时清掉副本与 `aff` 临时 git 副本。
- 最后一次运行：`PASS=69 FAIL=0 INFO=9`，exit 0（完整输出 `check/last-run.txt`）。
- 本检查新增：`docs/plan/checks/k3/CHECK.md`、`docs/plan/checks/k3/check/run-check.sh`、`check/probe-inventory.mjs`、`check/probe-missing.mjs`、`check/probe-deps.mjs`、`check/last-run.txt`；没有改开发文件。
