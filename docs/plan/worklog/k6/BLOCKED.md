# K6 · BLOCKED

以下两件都在 K6 地界之外（根 `pnpm-lock.yaml` 归 K1；`libs/dsh-api` 不在 K6 允许改的路径里），
没有动手，只留证据与建议。没有阻塞 K6 自己的验收（`dsh-harness:build/verify`、boundaries、
dsh-compat、八包 verify、agent:verify 都绿）。

## 1. 新包加 `devDependencies` 需要改根锁文件（归 K1）

`pnpm-workspace.yaml` 已含 `packages/*`、`modules/*`，但 `pnpm-lock.yaml` 没有新包的 importer
条目。实测（临时给 `packages/dsh-harness/package.json` 加 `devDependencies.tsdown` 再跑）：

```
$ pnpm install --frozen-lockfile --offline
Scope: all 18 workspace projects
Error: ERR_PNPM_PACKAGE_MANAGER_NO_IMPORTER
  × installing dependencies
  ╰─▶ Cannot install with "frozen-lockfile" because pnpm-lock.yaml has no
      `importers["packages/dsh-harness"]` entry. Regenerate the lockfile with
      `pnpm install --lockfile-only`.
```

当前处理：`packages/dsh-harness/package.json` **不写** `dependencies`/`devDependencies`；
`modules/shell`、`modules/memory` 只有 `project.json`（无 `package.json`）。这样
`pnpm install --frozen-lockfile --offline` 仍通过（已验证）。
构建/类型检查用的 `tsdown`、`typescript`、`react`、`@types/react`、`playwright`、`rolldown`
都从仓库根 hoisted `node_modules` 解析（根/archify 的 devDependencies 已装），所以现在能跑。

建议（合入后由 K1 或主会话做）：给 `packages/dsh-harness` 补 `devDependencies`
（至少 `tsdown ^0.23.5`、`typescript ^6.0.3`、`react 19.3.0`、`@types/react ^19.3.0`、
`playwright 1.66.1`；若要类型化 DSH 接口再加 `@dsh-harness/dsh-api: workspace:*`）。
**注意运行时不能用 `workspace:*`**：要是把 `@dsh-harness/dsh-api` 放进 `dependencies`，
必须走「发布独立 npm 包或构建时内联」的路子，不要放运行时 `dependencies`（边界规则也会拒绝）。
然后 `pnpm install` 把 importer 写进 `pnpm-lock.yaml`。

## 2. `dsh-api` 接口清单过期，且扫描了 `packages/dsh-harness/lib` 构建产物

K6 新增源码用到 4 个 DSH 接口（都是真实用到，不能删）：

| kind | name | 位置 |
| --- | --- | --- |
| service | `loader`（`ctx.get('loader')`） | `packages/dsh-harness/src/kernel.ts:107` |
| inject | `webServer` | `packages/dsh-harness/src/index.ts:19` |
| inject | `webServer` | `modules/memory/src/host/index.ts:10` |
| inject | `webServer` | `modules/shell/src/host/index.ts:10` |

`node libs/dsh-api/scripts/inventory.mjs --check` 现在失败：

```
inventory:check: libs/dsh-api/api-inventory.json: 与源码生成结果不一致，第 31 行
    - 期望:   "total": 110,
    + 实际:   "total": 102,
inventory:check: libs/dsh-api/dsh-api.md: 与源码生成结果不一致，第 12 行
    - 期望: - 条目总数：**110**（service 13 · inject 39 · event 12 · slot 36 · page 10）
    + 实际: - 条目总数：**102**（service 11 · inject 33 · event 12 · slot 36 · page 10）
inventory:check FAILED
```

其中 **多出来的 6 条里有 4 条来自 `packages/dsh-harness/lib/**` 构建产物**（`lib/index.js:102`
的 `loader`/`lib/index.js:192` 的 `webServer`、`lib/modules/*/*.js` 各一条 `webServer`）。
`EXCLUDED_PATH_NOTES` 目前只排除了 `packages/dsh-archify-projects/lib`（理由写的是「其它包的 `lib/`
是手写宿主源码，照扫」），但 `packages/dsh-harness/lib` 是 tsdown 产物且已在包内 `.gitignore`；
不排除的话清单会在「build 过 / 没 build 过」之间漂移：带 lib 时 110 条，不带 lib 时 106 条。

我按「在副本里给脚本加一条排除」的方式算出应得清单（没改工作树的 `libs/dsh-api`）：
把工作树的 `libs/dsh-api` 拷到 `/home/xirizhi/work/tmp/2026-12-23/k6-inv-check/`，
`packages`/`modules` 软链过去，脚本里加 `'packages/dsh-harness/lib'` 排除后 `--json`：

```
total old/new: 102 106  counts: {"service":12,"inject":36,"event":12,"slot":36,"page":10}
 ADDED service loader packages/dsh-harness/src/kernel.ts:107
 ADDED inject webServer modules/memory/src/host/index.ts:10
 ADDED inject webServer modules/shell/src/host/index.ts:10
 ADDED inject webServer packages/dsh-harness/src/index.ts:19
```

建议（在 `libs/dsh-api`, 归 K3/主会话）：
1. `libs/dsh-api/scripts/inventory.mjs` 的 `EXCLUDED_PATH_NOTES` 加
   `'packages/dsh-harness/lib': 'tsdown/rolldown 宿主构建产物（gitignored）'`。
2. 跑 `node libs/dsh-api/scripts/inventory.mjs --write`，清单应变为 **106 条**
   （service 12 · inject 36 · event 12 · slot 36 · page 10）。
3. 重跑 `pnpm -s nx run dsh-api:verify` → 0。

按 K6 任务书验收（boundaries / dsh-compat / 八包 verify）不受此影响；`pnpm agent:verify` 也不含
`dsh-api:verify`（基线八包范围），所以现在是绿的。但根 `pnpm run verify` 会因 `dsh-api:verify` 红。

## 3. 非阻塞提醒

- K13 的任务书说它先建了 `packages/dsh-harness/package.json`（最小，含 `test:pages`）与
  `tests/pages/`；K6 的 `package.json` 是完整版，合入 K13 时需合并（K13 自己也写了
  「K6 合入时合并」）。`packages/dsh-harness/tests/pages/**` 不在 K6 的验收范围，未创建。
- 隔离 DSH 验证需要先有 `packages/dsh-harness/lib`、`dist`（构建产物 gitignored）；
  没 build 就 `plugin add` 会缺 `./client` 而启动失败。验证脚本与 `dsh-harness:verify` 都会先 build。
