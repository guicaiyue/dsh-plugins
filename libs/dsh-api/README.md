# libs/dsh-api —— DSH 接口的类型入口

合包后每个模块都要调 DSH 的服务、事件和插槽。这个库把「我们到底用了 DSH 的哪些接口」
收成一份可被 `tsc` 检查的契约：**只放类型与清单，不放运行时代码**。

- 包名：`@dsh-harness/dsh-api`（`private`，Nx 项目名 `dsh-api`，tag `type:shared`）
- 源码：`src/`（TypeScript，只写 `export type`）
- 清单：`api-inventory.json`（机器可读）与 `dsh-api.md`（人读），**由脚本生成，不要手改**

## 入口（`exports`）

| 入口 | 文件 | 面 |
| --- | --- | --- |
| `@dsh-harness/dsh-api` | `src/index.ts` | 公共面：`Context` / `Service`、清单类型 |
| `@dsh-harness/dsh-api/host` | `src/host.ts` | 宿主端：credentials、home-paths、launch-environment、tools |
| `@dsh-harness/dsh-api/browser` | `src/browser.ts` | 浏览器端：插槽（ui-slots）、文案（client-locale）、主题（ui-theme）、store（client-store） |
| `@dsh-harness/dsh-api/inventory` | `src/inventory.ts` | `api-inventory.json` 的机器可读形状 |
| `@dsh-harness/dsh-api/api-inventory.json` | `api-inventory.json` | 接口清单（JSON） |

用法（只取类型）：

```ts
import type { Context } from '@dsh-harness/dsh-api/host'
import type { SlotMap } from '@dsh-harness/dsh-api/browser'
import type { DshApiInventory, DshApiUse } from '@dsh-harness/dsh-api/inventory'
```

运行时实现由 DSH 宿主提供，所以：

- `@deepseek-ai/*` 全部在 **`devDependencies`**，不写进 `dependencies` / `peerDependencies`，
  推不进插件产物，也不会在安装时被拉去当第二份 DSH 跑。
- 本库没有任何运行时代码；运行时请直接用 DSH 宿主给的服务。

消费者（`modules/*`、`libs/*`）把 `@dsh-harness/dsh-api` 写在 **`devDependencies`**
（`workspace:*` 即可，类型擦除后不留运行时依赖），不要写进 `dependencies` / `peerDependencies`：
本包是 `private` 的仓库内类型入口，不是发布到 npm 的运行时包。

### 声明合并仍在源模块上做

`SlotMap` / `SlotFactoryMap` / `LocaleNamespaceMap` 这些表是声明合并的目标；在本库的再导出上
`declare module` 不会合并回原表。要扩展时仍写：

```ts
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'cockpit.page': { ... }
  }
}
```

## 版本钉（与 DSH 0.4.0-rc.1 对齐）

`libs/dsh-api/package.json` 的 `devDependencies` 共 **18 个，全部以 `@deepseek-ai/` 开头、
全部钉死无 `^`/`~`**：`@deepseek-ai/cordis` 用 `4.3.0`（DSH 0.4.0-rc.1 依赖闭包里的 `~4.3.0`），
`@deepseek-ai/schemastery` 用 `3.21.0`（`~3.21.0`），其余 `@deepseek-ai/dsh-*` 用 `0.4.0-rc.1`。
完整清单见 `dsh-api.md` 最后一节。

升级 DSH 时：改这里的钉版 → `pnpm install` → `pnpm -s nx run dsh-api:typecheck`。
被删或改名的接口会在 `src/host.ts` / `src/browser.ts` 的再导出上直接编译失败，然后才轮到
引用它的模块失败——这就是这一包存在的意义。

运行时仍要兼容 0.3.0-rc.1：类型钉版只影响 `tsc`。0.4 删掉的接口（如 `Workspace.path`、
`Workspace.status()`）在模块里用本地的 `*Like` 窄接口 + 能力探测同时表达两种宿主形状，
不删 0.3 分支，也不用 `any` / `@ts-ignore` 压掉。

### 为什么钉了 `@deepseek-ai/dsh-attachment`

它不是八个包直接 import 的包，而是 `@deepseek-ai/dsh-llm@0.4.0-rc.1` 的 `.d.ts` 里间接 import
的类型依赖（`dsh-llm` 没把它声明成 dependency，靠 hoist 兜底）。早期根 `node_modules` 里
曾有 mobile 旧线占着 `@deepseek-ai/dsh-attachment@0.1.1-rc.2`（M4 已随 mobile 移出），
`tsc --traceResolution` 会解析到那里。所以在 `devDependencies` 里直接钉 `0.4.0-rc.1`，让类型解析
落到 0.4 线，不依赖 hoist（`libs/dsh-api/node_modules` 优先于根）。实测 `tsc --traceResolution` 解析结果为
`libs/dsh-api/node_modules/@deepseek-ai/dsh-attachment/lib/types/index.d.ts ... @0.4.0-rc.1`；
证据见 `docs/plan/worklog/k3/BLOCKED.md`。

### 为什么没有 `@deepseek-ai/dsh-invariants`

任务书点名要钉它，但 registry 上没有 `0.4.0-rc.1`：`npm view @deepseek-ai/dsh-invariants versions`
最高只到 `0.2.0-rc.2`，dist-tags 是 `latest=0.0.1-rc.1` / `next=0.2.0-rc.2`；DSH 0.4.0-rc.1
依赖闭包里也没有它（`@deepseek-ai/dsh@0.4.0-rc.1` 的 `dependencies` 里没有）。仓库里当时的唯一引用是
`packages/dsh-mobile-plugin/package.json` 的 devDependencies `0.1.1-rc.2`（旧线；M4 已随 mobile
移出，现在仓库里没有引用）。所以不钉；以后 DSH 真的需要它时再加。证据留在
`docs/plan/worklog/k3/BLOCKED.md`。

## 接口清单

`scripts/inventory.mjs` 用 TypeScript 编译器 API 解析源码（**不是正则**），所以注释、字符串里
的 `ctx.get('…')` / `slots.register(...)` 不会误报，跨行的注册对象也能读到。参数是简单常量
（如 `const SLOT = 'sidebar.panellist'`、`PANEL_ID`）时按同文件 `const` 解析。

```sh
node libs/dsh-api/scripts/inventory.mjs --write   # 重新生成 api-inventory.json + dsh-api.md
node libs/dsh-api/scripts/inventory.mjs --check   # 校验：语义变化退出 1；纯行号漂移放行并提示（只支持默认扫描根）
node libs/dsh-api/scripts/inventory.mjs --check --strict-lines  # 行号漂移也算红（发布 / 锁行号用）
node libs/dsh-api/scripts/inventory.mjs --json    # 只把机器可读清单打到 stdout（可配 --roots）
node libs/dsh-api/scripts/inventory.mjs --roots packages,modules,libs   # 自定义扫描根（配 --json / --write）
node libs/dsh-api/scripts/inventory.mjs --root <dir>   # 对另一个 checkout 根校验/写入（自测用）
```

Nx 目标：`pnpm -s nx run dsh-api:inventory:check`、`pnpm -s nx run dsh-api:inventory:write`、
`pnpm -s nx run dsh-api:typecheck`、`pnpm -s nx run dsh-api:test`、
`pnpm -s nx run dsh-api:verify`（清单校验 + 自测 + typecheck）。

### 行号漂移 vs 语义漂移（`--check` 的判定）

`--check` 先比**语义投影**（去掉行号后的清单），再决定是「仅行号漂移」还是「语义变化」：

| 情况 | 判据 | 结果 |
| --- | --- | --- |
| 仅行号漂移 | 忽略 `line` 字段与 `dsh-api.md` 里的 `:line` 后完全一致（插注释 / 空行） | **exit 0**，打印一行 `inventory:check: line-drift: N 处（api-inventory.json X 处、dsh-api.md Y 处），--write 可刷新`；`--write` 刷新行号 |
| 行号漂移 + `--strict-lines` | 同上，但显式要求锁行号 | **exit 1**（发布 / 锁行号模式） |
| 语义变化 | 语义投影不同：新增 / 删除 / 改名 / 换文件 / 计数或元数据变化 | **exit 1**，逐条点名（`新增: service "x"（file:line）`、`改名: … → …`、`换文件: …`、`删除: …`、`计数: uses 71 → 72 …`） |
| 行号以外的 md 手改 | JSON 语义一致，但 md 去掉行号后仍不同 | **exit 1**，指出 md 第几行语义不一致 |

行号仍然保留在清单里（静态跳转有用）；`--write` 对同一输入幂等。自测在
`libs/dsh-api/test/inventory.test.mjs`（临时根跑真 CLI：行号漂移绿 + 提示、`--strict-lines` 红、
新增/改名/换文件/删除红、`--write` 幂等、md 手改红）。

`--check` **只支持默认扫描根**（`packages,modules,libs`）：清单里的 `roots` / `skippedRoots` 随清单
固化，换根重算不是「校验」而是「另一份清单」，所以会明确报错退出 1（不是静默漂移）。要看其它根用
`--json`；确实要换根请 `--write` 后把新清单单独提交。

### 扫描范围

- 扫描根默认 `packages`、`modules`、`libs`（不存在的根跳过；`--roots` 可改）。M2 把模块搬进
  `packages/dsh-harness`、`modules/*`、`libs/*` 后，同一个脚本自然覆盖，不用改代码。
- 排除：
  - `packages/dsh-harness/{lib,dist}`：装配包的 tsdown 构建产物（源码在 `src/` 与 `modules/`，照扫）。
  - `test/`、`tests/`、`scripts/`、`skills/`、`locale/`、`design/`、`docs/`、`node_modules`、
    `dist`、`coverage`、`.nx`、`.git`，以及 `*.test.*`、`*.spec.*`、`*.d.ts`：不是插件运行时
    接口使用。
- `libs/dsh-api` 自己也在扫描根里，但它的 `scripts/` 被排除、`src/` 只有类型再导出，不会产生条目。

### 清单里的五种 kind

| kind | 来源 | 例子 |
| --- | --- | --- |
| `service` | `ctx.get('…')`（含 `ctx.get?.('…')`）与服务 helper `serviceOf(ctx, '…')` | `ctx.get('llm')`、`serviceOf(ctx, 'workspaceRegistry')` |
| `inject` | `ctx.inject(['…'])`、`inject: ['…']`、`export const inject = ['…']` | `ctx.inject(['webServer', 'connection'], …)` |
| `event` | `ctx.on('…')`，以及注入回调里子 ctx 的 `.on` / `.once` | `ctx.on('agent/created', …)`、`scope.on('credentials/reference-updated', …)` |
| `slot` | `ctx.slots.inject / register / subscribe / entriesOfSlot` | `ctx.slots.inject('cockpit.page', …)` |
| `page` | 注册进 `cockpit.page` 的 `key` | `{ name: 'cockpit.page', key: 'design-system' }` |

每条记 `kind`、`name`、`file`（相对仓库根）、`line`（1 起）；实参是同文件常量时再记 `via`
（常量名，如 `SLOT` / `PAGE_SLOT` / `PANEL_ID`，此时 `name` 是解析后的值、`line` 那行显示的是常量名）。
同一接口多处出现分别记，不合并。

**口径**：`api-inventory.json` 把两种计数分开——

- `uses`：使用处数（`uses.total` = `entries.length`），同一个名字出现多次就记多条；
- `names`：去重后名字数（按 kind 分别去重，`names.total` 是各 kind 之和；同名跨 kind 各算一次）。

一次**显式的** `cockpit.page` 页面注册会产生 3 条使用（`slots.inject('cockpit.page')` +
`slots.register({ name: 'cockpit.page', key })` 的 2 条 slot + 1 条 page）。ME2 起页面登记在装配包
入口按 `module.json` 清单遍历（`packages/dsh-harness/src/client/entry/`，没有字面量 key 的注册），
所以本仓库的 `page` 计数是 0；页面 key 的真源在各模块 `module.json` 的 `pages`（对外契约见
`tools/contract-guard/identifiers.json` 的 `cockpit.page.*`）。要回答「我们依赖多少个 DSH 接口」看 `names`，
不要拿 `uses` 当接口数。

### 服务 helper 与注入子 ctx 的识别

- **服务 helper**：扫描器会找出「函数体里用参数查 `ctx.get(param)`」的函数（当前是
  `modules/archify/src/host/context.ts` 的 `serviceOf`），在调用处按字面量记 `service`。
  `serviceOf` 同时作为约定名兜底（helper 定义在扫描范围外也能识别）。
- **注入子 ctx**：`ctx.inject([...], (scope) => …)` 的回调参数名会被收集，`scope.on('…')` /
  `scope.once('…')` 算 DSH 事件；`ctx` / `scope` / `scoped` / `context` / `*Ctx` 也是上下文接收者。
  子进程、流、`process` 等非 ctx 接收者（`child.on('data')`、`process.on('SIGTERM')`）不算。
  注释和字符串里的伪调用仍然不算（AST 证据）。

### 怎么手工核实一条 `service`

源码里读服务有三种写法：`ctx.get('…')`、可选调用 `ctx.get?.('…')` / `ctx?.get?.('…')`、以及
helper `serviceOf(ctx, '…')`。当前 26 处 service 里 3 处是字面 `ctx.get('…')`
（`configEditor`、`credentials`、`llm`）、8 处是可选调用（`agentPresets`、`agents`、
`pluginManager`、`skills`）、15 处是 `serviceOf`（`workspaceRegistry`、`sessionController`、
`sessionProjections`、`agentDefaultModel`、`agents`、`agentPresets`、`connection`）。
所以只 grep `ctx.get('…')` 会漏掉另两种，核实一条 service 请用：

```sh
grep -rnE "ctx\??\.get\??\.?\('agentPresets'\)" packages   # ctx.get / ctx.get?. / ctx?.get?.
grep -rnE "serviceOf(<[^>]*>)?\([^)]*'workspaceRegistry'" packages   # helper 调用（含泛型实参）
grep -n "agentPresets" modules/context-domains/src/host/catalog.ts  # 或按清单里的 file:line 直接看
```

## 校验

```sh
pnpm -s nx run dsh-api:typecheck        # tsc -p libs/dsh-api/tsconfig.json（tsconfig.harness.json 的严格设置）
pnpm -s nx run dsh-api:verify           # inventory:check + 自测 + typecheck
```

`tsconfig.json` 继承根 `tsconfig.harness.json`（`strict` + `noUncheckedIndexedAccess` +
`exactOptionalPropertyTypes` + `verbatimModuleSyntax` + `isolatedModules` + `noEmit`），没有放宽。
