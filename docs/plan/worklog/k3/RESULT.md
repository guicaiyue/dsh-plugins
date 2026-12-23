# K3 · RESULT

## 一句话

建了 `libs/dsh-api`（`@dsh-harness/dsh-api`，private，Nx 项目 `dsh-api`，tag `type:shared`）：
`src/` 只做类型再导出（`. / ./host / ./browser / ./inventory`），`devDependencies` 钉 16 个 `@deepseek-ai/*`
+ `schemastery`（cordis 4.2.0，其余 dsh-* 0.3.0-rc.1；`dsh-invariants` 0.3.0-rc.1 不存在、不装，见 `BLOCKED.md` §1）；
`scripts/inventory.mjs` 用 TypeScript 编译器 API 从 `packages/` `modules/` `libs/` 生成/校验接口清单
（102 条：service 11 / inject 33 / event 12 / slot 36 / page 10）。八包 verify 仍 **902 / 0 / 0**，
boundaries 0 errors，selftest 5/5，`eslint libs` 0。提交 `55cab5d`（代码 + 锁文件）+ 本工作记录提交。

## 验收逐项

### 1. `pnpm -s nx run dsh-api:typecheck` 退出码 0；清单脚本能生成/校验

```
$ cd /home/xirizhi/work/worktrees/dsh-plugins/k3
$ pnpm -s nx run dsh-api:typecheck --skip-nx-cache

> nx run dsh-api:typecheck

> tsc -p libs/dsh-api/tsconfig.json

 NX   Successfully ran target typecheck for project dsh-api
exit=0
```

`tsconfig.json` extends 根 `tsconfig.harness.json`（`strict` + `noUncheckedIndexedAccess` +
`exactOptionalPropertyTypes` + `verbatimModuleSyntax` + `isolatedModules` + `noEmit`），只加
`rootDir: src`、`types: []`，没有放宽任何一项。

```
$ node libs/dsh-api/scripts/inventory.mjs --write
dsh-api inventory: 102 entries (service 11, inject 33, event 12, slot 36, page 10); roots=packages,modules,libs
inventory:write ok: libs/dsh-api/api-inventory.json, libs/dsh-api/dsh-api.md
exit=0

$ node libs/dsh-api/scripts/inventory.mjs --check
dsh-api inventory: 102 entries (service 11, inject 33, event 12, slot 36, page 10); roots=packages,modules,libs
inventory:check ok
exit=0

$ pnpm -s nx run dsh-api:inventory:check --skip-nx-cache
 NX   Successfully ran target inventory:check for project dsh-api
exit=0

$ pnpm -s nx run dsh-api:verify --skip-nx-cache
> node libs/dsh-api/scripts/inventory.mjs --check && tsc -p libs/dsh-api/tsconfig.json
dsh-api inventory: 102 entries (service 11, inject 33, event 12, slot 36, page 10); roots=packages,modules,libs
inventory:check ok
 NX   Successfully ran target verify for project dsh-api and 4 tasks it depends on
exit=0
```

### 2. 反向验证（临时副本）：调用 DSH 0.3 已删/不存在的接口名，typecheck 必须失败；还原绿

副本：`/home/xirizhi/work/tmp/2026-12-23/k3-reverse`（tar 复制工作树；`node_modules` 与
`libs/dsh-api/node_modules` 软链回工作树）。副本里 `tsc -p libs/dsh-api/tsconfig.json` 与
`dsh-api:typecheck` 目标的命令逐字相同。原始日志 `/tmp/k3-reverse-final.log`。

```
=== 0) 干净副本 dsh-api:typecheck
exit=0
=== 1) 红：调用 DSH 0.3 已删的 apiProxy（DSH 0.2 服务）
libs/dsh-api/src/reverse-probe.ts(6,14): error TS2339: Property 'apiProxy' does not exist on type 'Context'.
exit=2
=== 2) 红：从类型入口要一个 DSH 0.3 不存在的类型名 ApiProxyService
libs/dsh-api/src/reverse-probe.ts(2,15): error TS2305: Module '"./host.js"' has no exported member 'ApiProxyService'.
exit=2
=== 3) 还原绿
exit=0
```

探针文件（临时，已删）：

```ts
// 1) 调用已删服务：DSH 0.2 的 apiProxy 在 0.3 已删除
//    （见 packages/dsh-mobile-plugin/lib/impl.js:200「0.2.0 删掉了 `apiProxy` 服务」）
import type { Context } from './host.js'
export function probeRemovedService(ctx: Context): unknown {
  return ctx.apiProxy
}

// 2) 从类型入口要一个不存在的类型名
import type { ApiProxyService } from './host.js'
export type Removed = ApiProxyService
```

同时验了清单脚本的「源码变了能提示差异」（在副本的 `modules/` 根下新建
`modules/probe/index.js`，写 `ctx.get('ghostService')` / `ctx.on('ghost/event')` /
`ctx.slots.inject('ghost.slot')`）：

```
=== 4) 红：modules/ 根下新增 DSH 接口使用，清单 --check 失败
inventory:check: libs/dsh-api/api-inventory.json: 与源码生成结果不一致，第 31 行
    - 期望:   "total": 105,
    + 实际:   "total": 102,
    源码变了就重跑 `node libs/dsh-api/scripts/inventory.mjs --write`。
inventory:check: libs/dsh-api/dsh-api.md: 与源码生成结果不一致，第 12 行
    - 期望: - 条目总数：**105**（service 12 · inject 33 · event 13 · slot 37 · page 10）
    + 实际: - 条目总数：**102**（service 11 · inject 33 · event 12 · slot 36 · page 10）
inventory:check FAILED
exit=1
=== 5) 清单 --json 能看到 modules/ 新条目（并验证 --roots 可配置）
{ "roots": ["packages","modules","libs"], "skippedRoots": [], "total": 105,
  "counts": {"service":12,"inject":33,"event":13,"slot":37,"page":10},
  "ghost": [
    {"kind":"service","name":"ghostService","file":"modules/probe/index.js","line":3},
    {"kind":"event","name":"ghost/event","file":"modules/probe/index.js","line":4},
    {"kind":"slot","name":"ghost.slot","file":"modules/probe/index.js","line":5} ] }
=== 6) 还原绿
dsh-api inventory: 102 entries (service 11, inject 33, event 12, slot 36, page 10); roots=packages,modules,libs
inventory:check ok
exit=0
=== 7) --roots packages,no-such-root：不存在的根跳过
{"roots":["packages","no-such-root"],"skippedRoots":["no-such-root"],"total":102}
```

### 3. 清单真实：随机挑 5 条服务名用 grep 核实；清单条数与脚本统计一致

挑的 5 条（`service`，来自 `api-inventory.json`）：`agentPresets`、`configEditor`、`credentials`、
`llm`、`pluginManager`。源码读服务有两种写法（`ctx.get('…')` 与 `ctx.get?.('…')`），用能同时匹配的
grep 在现有包源码里核实（`grep -v packages/dsh-mobile-plugin/` 与清单范围一致）：

```
$ for name in agentPresets configEditor credentials llm pluginManager; do
    grep -rnE "ctx\??\.get\??\.?\('$name'\)" packages \
      --include=*.js --include=*.mjs --include=*.cjs --include=*.ts --include=*.tsx \
      | grep -v node_modules | grep -v "packages/dsh-mobile-plugin/"; done
--- agentPresets
packages/dsh-context-domains/lib/catalog.js:57:  const presets = ctx.get?.('agentPresets')
--- configEditor
packages/dsh-horon/index.js:259:  const editor = ctx.get('configEditor')
--- credentials
packages/dsh-horon/index.js:1210:    refreshModelCredentials(ctx.get('credentials'))
--- llm
packages/dsh-context-domains/lib/compaction.js:64:      return ctx.get('llm')
--- pluginManager
packages/dsh-context-domains/lib/plugins.js:57:  const manager = ctx.get?.('pluginManager')
packages/dsh-context-domains/lib/plugins.js:71:  const manager = ctx.get?.('pluginManager')
```

清单里这 5 个的条目（`kind/name/file/line`）：

```
agentPresets   [{"kind":"service","name":"agentPresets","file":"packages/dsh-context-domains/lib/catalog.js","line":57}]
configEditor   [{"kind":"service","name":"configEditor","file":"packages/dsh-horon/index.js","line":259}]
credentials    [{"kind":"service","name":"credentials","file":"packages/dsh-horon/index.js","line":1210}]
llm            [{"kind":"service","name":"llm","file":"packages/dsh-context-domains/lib/compaction.js","line":64}]
pluginManager  [{"kind":"service","name":"pluginManager","file":"packages/dsh-context-domains/lib/plugins.js","line":57},
                {"kind":"service","name":"pluginManager","file":"packages/dsh-context-domains/lib/plugins.js","line":71}]
```

**关于 grep 形式的说明（重要，见 `BLOCKED.md` §4）**：11 处 service 里只有 3 处写成
`ctx.get('…')`（`configEditor`、`credentials`、`llm`），其余 8 处是 `ctx.get?.('…')` / `ctx?.get?.('…')`
（`agentPresets`、`agents`、`pluginManager`、`skills`）。按字面 `grep -rn "ctx.get('agentPresets')"` 查不到，
是因为源码用了可选调用，不是清单造假；清单脚本两种写法都收。

**条数一致**（脚本输出 / JSON / md 三处同数）：

```
$ node -e "const inv=require('./libs/dsh-api/api-inventory.json');
  const sum=Object.values(inv.counts).reduce((a,b)=>a+b,0);
  console.log('entries.length =', inv.entries.length, '| total =', inv.total, '| sum(counts) =', sum,
    '| counts =', JSON.stringify(inv.counts));"
entries.length = 102 | total = 102 | sum(counts) = 102 | counts = {"service":11,"inject":33,"event":12,"slot":36,"page":10}
```

`dsh-api.md` 第 12 行：`- 条目总数：**102**（service 11 · inject 33 · event 12 · slot 36 · page 10）`；
脚本输出：`dsh-api inventory: 102 entries (service 11, inject 33, event 12, slot 36, page 10)`。

**全量逐条核对**（不只 5 条）：每条 `file:line` 那一行都含 `name`，或（实参是常量时）含 `via` 的常量名：

```
$ node -e "...读取每条 entry 的 file:line，检查该行是否含 name 或 via..."
entries: 102 with via: 7 line-not-containing: 0
```

### 4. 现有八个包 verify 退出码 0（数字 ≥ 902）；`workspace-tools:boundaries` 退出码 0

```
$ NODE_ENV=test pnpm -s nx run-many -t verify \
    -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects \
    --outputStyle=static
      Tests  217 passed (217)          # dsh-archify-projects
ℹ tests 15   ℹ pass 15   ℹ fail 0   ℹ skipped 0      # dsh-cockpit
ℹ tests 69   ℹ pass 69   ℹ fail 0   ℹ skipped 0      # dsh-leftpanel
ℹ tests 14   ℹ pass 14   ℹ fail 0   ℹ skipped 0      # dsh-design-system
ℹ tests 34   ℹ pass 34   ℹ fail 0   ℹ skipped 0      # dsh-plugin-updater
ℹ tests 83   ℹ pass 83   ℹ fail 0   ℹ skipped 0      # dsh-context-domains
ℹ tests 360  ℹ pass 360  ℹ fail 0   ℹ skipped 0      # dsh-horon
behaviour tests ok: tests 360, fail 0, skipped 0
ℹ tests 110  ℹ pass 110  ℹ fail 0   ℹ skipped 0      # dsh-credentials-vaultwarden
 NX   Successfully ran target verify for 8 projects and 11 tasks they depend on
exit=0
```

合计 **902 通过 / 0 失败 / 0 跳过**（217+15+69+14+34+83+360+110），与开工基线 902 一致；没有测试被跳过、
删除或改松。

```
$ pnpm -s nx run workspace-tools:boundaries --skip-nx-cache
> node tools/check-workspace-protocol.mjs && eslint --no-error-on-unmatched-pattern packages apps modules libs
workspace protocol check ok: 13 packages
...
✖ 11 problems (0 errors, 11 warnings)
 NX   Successfully ran target boundaries for project workspace-tools
exit=0
```

11 条 warning 与 K2 基线相同（全在 `apps/*` 与 `packages/dsh-mobile-plugin` 的预存
`eslint-disable` 指令上），`libs/dsh-api` 没有新增 warning。

### 5. 附加（不是验收硬项，但一并跑了）

```
$ pnpm -s nx run workspace-tools:selftest --skip-nx-cache
[PASS] 1. tsconfig 预设（tsconfig.harness.json）
[PASS] 2. 类型感知 ESLint（经根 eslint.config.mjs 接线）
[PASS] 3. ast-grep（no-console-log 规则）
[PASS] 4. Playwright（无头 Chrome 打开本地 file:// 页面）
[PASS] 5. ts-morph（读取仓库真实源文件的函数符号）
selftest 全部通过：5/5 组
exit=0

$ pnpm exec eslint libs
exit=0
```

**消费者探针**（模拟 K4 从四个入口取类型，用 `tsconfig.harness.json` 的严格设置；在副本里）：

```ts
import type { Context } from '@dsh-harness/dsh-api'
import type { Context as HostContext } from '@dsh-harness/dsh-api/host'
import type { SlotMap, LocaleId } from '@dsh-harness/dsh-api/browser'
import type { DshApiInventory, DshApiKind } from '@dsh-harness/dsh-api/inventory'
export type Probe = { ctx: Context; host: HostContext; slotMap: SlotMap; locale: LocaleId;
  inventory: DshApiInventory; kind: DshApiKind }
```

```
$ tsc -p modules/probe-consumer/tsconfig.json
exit=0
```

## 其他说明

- **依赖只有 devDependencies**：`libs/dsh-api/package.json` 没有 `dependencies` / `peerDependencies`；
  17 个 `@deepseek-ai/*` 全在 `devDependencies`（钉死版本，无 `^` / `~`）。`pnpm-lock.yaml` 只增 461 行、0 删除。
- **`libs/dsh-api` 没有运行时代码**：`src/` 全是 `export type`；唯一的脚本是清单生成器（清单要求由脚本生成）。
- **清单范围**：默认扫 `packages`、`modules`、`libs`（不存在的根跳过，`--roots` 可改）；排除
  `packages/dsh-mobile-plugin`（lead 指定，M4 搬走；若纳入会多 56 条，见 `BLOCKED.md` §3）、
  `packages/dsh-archify-projects/lib`（tsdown 产物）、`packages/dsh-design-system/client`（`scripts/build.mjs`
  从 `src/client.js` 生成的单文件产物），以及 test/scripts/skills/locale/design/docs 等。排除项都写进
  `api-inventory.json` 的 `excluded` 与 `dsh-api.md` 的「范围」。
- **`via` 字段**：7 条的实参是同文件常量（`SLOT` / `PAGE_SLOT` / `PANEL_ID`），条目多记可选 `via`
  （见 `BLOCKED.md` §5）；其余字段仍是任务书要求的 `kind` / `name` / `file` / `line`。
- **没改地界外文件**：只动了 `libs/dsh-api/**`、`pnpm-lock.yaml`（安装产生）、`docs/plan/worklog/k3/**`；
  根 `package.json` 没改（不需要），`nx.json` / `tsconfig*.json` / `eslint*` / `tools/**` / 八个包都没动。
- `dsh-invariants` 与 `schemastery` 的处理见 `BLOCKED.md` §1、§2。

## 交付

- 提交：`55cab5d feat(K3): libs/dsh-api —— DSH 接口的类型入口与可校验的接口清单`（`libs/dsh-api/**` + `pnpm-lock.yaml`）；
  随后一笔只加 `docs/plan/worklog/k3/{PROGRESS,BLOCKED,RESULT}.md`。
- 工作树干净：提交后 `git status --porcelain | wc -l` → `0`。
- 没有起常驻进程：没启动 DSH，没起服务；临时副本 `/home/xirizhi/work/tmp/2026-12-23/k3-reverse` 的探针
  文件已删（保留副本本体与 `node_modules` 软链，未提交）。
