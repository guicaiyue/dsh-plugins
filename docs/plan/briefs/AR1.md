# AR1 · 架构建模

工作树 `~/work/worktrees/dsh-plugins/ar1`，分支 `wp/ar1`，基于 `refactor/harness`。先读 `M2-RULES.md`。要起 DSH 时端口 **13207**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-ar1/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

`packages/dsh-archify-projects`（架构建模，217 条测试）已经是 TypeScript，只差搬进模块并删掉两个没用到的依赖。搬完它就成为 M2 的第六个模块，旧包留到收尾删。

## 现状（先读）

- `packages/dsh-archify-projects/`：`src/{host,client,shared}`、`lib/`（构建产物）、`tests/{unit,integration,component,contract,support}`（**跑 vitest**，`pnpm test:unit`/`test:integration` 之类）、`scripts/`、`locale/`、`skills/`、`package.json`（`build` = `tsdown && tsc -p tsconfig.host.json`）、`project.json`、`cordis.patch.yml`。
- 页面 key `archify-projects`，标签「架构建模」，order 照 `packages/dsh-harness/tests/pages/baseline.json` 那一页。路由前缀 `ROUTE_PREFIX`（`src/host/routes.ts`）与对外标识看 `tools/contract-guard/identifiers.json`。
- 装配与模块写法参考 `modules/shell/`、`modules/context-domains/`（后者由 CT1 在另一工作树搬，不要依赖它的产出，只看 `modules/shell/` 与 `modules/memory/` 的现成写法）。
- 旧包**本轮不删**，它现有的 217 条测试要继续过。

## 做什么

1. **建模块**：`modules/archify`（id `archify`；用 `pnpm -s nx g tools:add-module archify` 起手，再加页面，页面 key `archify-projects`、标签「架构建模」、order 照 baseline）。
2. **搬**：`src/host/**` 进模块宿主行（`hostRows` 一行）、`src/client/**` 进模块浏览器代码、`src/shared/**` 按用途归到 `src/client`/`src/host` 或共享目录；并入 `libs/kernel`（鉴权闸、数据目录、原子写、文案）与 `libs/ui` 能共用的部分。**构建与测试链要在新体系下跑通**：`dsh-harness:build` 会把模块宿主入口打进 `lib/harness`、浏览器入口打进 `dist/`（按需块）；模块的测试用 `node --test`（`modules/*/test/*.mjs`）或 vitest——二选一，写进 RESULT，并确保 `mod-archify:verify` 能跑到全部搬来的用例。
   - 如果既有测试是 vitest 且改写成本太高，允许在 `modules/archify` 里保留 vitest 配置（只为本模块），但 `verify` 必须把这个测试跑到、0 失败 0 跳过、测试数不少于旧包 217（或逐条说明哪些是旧包测试脚手架的重复用例被合并）。
3. **冻结面**：路由、数据文件与格式（`$DSH_HOME` 下 archify 的数据目录/文件）、浏览器存储键、locale key、对外标识（`identifiers.json` 里 archify 的条目只改 source 时写 BLOCKED）、页面 key/标签/order。
4. **删两个没用到的依赖**：到 `package.json` 与源码里找出那两个没被用到的依赖并删掉（写清是哪两个、依据是什么：grep 引用为零 / 只在旧构建脚本里出现）。若删完发现其实有用，写进 RESULT 说明并保留。
5. **隔离 DSH 实测**：只装 `dsh-harness`，确认「架构建模」页能开（来自模块清单、懒加载块）、数据目录在隔离 `$DSH_HOME`、控制台 0 error。不要同时装旧 `dsh-archify-projects`。
6. **反向验证**：改坏数据文件路径或一个路由 → 对应测试红；还原绿。

## 地界

只许改：`modules/archify/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`（生成物）、`libs/dsh-api/{api-inventory.json,dsh-api.md}`（`inventory --write`）、`docs/plan/worklog/ar1/**`、`pnpm-lock.yaml`（确需加依赖/工作区包才动）。`packages/dsh-archify-projects/**` 只读；`tools/**`、`libs/kernel/**`、`libs/ui/**`、`packages/dsh-harness/test/*`、`tools/harness-manifest/test/*` 只读（要动写 BLOCKED）。

## 验收

1. `pnpm -s nx run mod-archify:verify --skip-nx-cache` 退出码 0，测试数 ≥ 217（或逐条说明合并）、0 失败 0 跳过。
2. 旧包 `dsh-archify-projects:verify` 仍 217/0/0；其余四旧包 83/360/34/110 不变；`dsh-harness:verify` 30 条 exit 0（要改期望写 BLOCKED）。
3. `manifest:check`、`dsh-harness:build`、`inventory:check`、`eslint modules`、`deps`、设计三件、`contract-guard:verify` 全 exit 0。
4. `pnpm agent:verify` exit 0（9 包 1035；新模块由主会话合并后加进基线）。
5. 隔离 DSH 实测；端口 13207 释放；反向验证红→绿两段。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/ar1/`。
