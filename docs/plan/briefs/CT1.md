# CT1 · 环境调控 · 宿主

工作树 `~/work/worktrees/dsh-plugins/ct1`，分支 `wp/ct1`，基于 `refactor/harness`。先读 `M2-RULES.md`。要起 DSH 时端口 **13204**、隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-ct1/home`，脚本开头无条件 export 并拒绝非隔离。

## 为什么干

`packages/dsh-context-domains`（1839 行 `client.js` + `lib/*.js` 12 个文件）是 M2 最大的一块。CT1 只做**宿主侧**：把 `index.js` + `lib/**` 的行为搬进新模块 `modules/context-domains`（TypeScript + `libs/kernel`）；页面（1839 行）留到 CT2；删旧包在 CT3。

## 先读

- `packages/dsh-context-domains/{AGENTS.md,README.md}`（行为契约与四条硬约束，以它们为准）、`index.js`、`lib/*.js`、`test/*.js`（14 个文件，约 69 条 test()）
- `modules/shell/`（SH1–SH4 的新模块写法：`module.json`、`src/host/*.ts`、`test/*.mjs`、`project.json` 的 `verify`、`lint:design`）
- `libs/kernel`（`createHttpGate`/`atomic-json`/`data-dir`/`locale`/`package-files` 等）
- `tools/generators`：用 `pnpm -s nx g tools:add-module <id>` 建模块（生成的项目带 `verify` 与 `lint:design`；生成后跑 `manifest:write`、`inventory --write`）

## 做什么

1. **建模块**：`modules/context-domains`（id `context-domains`），`module.json` 的 `hostRows` 一行（`subpath: context` 或 `context-domains`、`id: harness-context`，名字统一 `dsh-harness/<subpath>`）；本轮 `pages` 留空（页面 CT2 加）。
2. **搬宿主**：`compaction`（压缩阈值计数器）、`catalog`、`config`、`http`、`paths`、`plugins`（`pluginManager.setPluginEnabled`）、`preset-hide`（agent scope 同名 `modelInvocable:false` stub）、`projects`、`runtime`、`skills`（用户 skill 目录搬运：关=搬 disabled 目录、开=搬回）、`store`、`version`——全部改成 TypeScript，按职责拆（单文件 ≤ 400 行），可用 `libs/kernel` 的用上。
3. **冻结面**（一条都不许变，逐条在 RESULT 里列证据）：
   - 路由路径、方法、鉴权级别（哪些匿名、哪些 required）、请求/响应形状与错误码；
   - 落盘文件与格式（`$DSH_HOME` 下的文件、skill 目录搬迁路径与命名）；
   - 浏览器存储键、locale 命名空间与 key、对外标识（`tools/contract-guard/identifiers.json` 里 context-domains 的条目，只改 `source.file:line` 时写 BLOCKED 不自己改）；
   - `AGENTS.md` 里的四条硬约束（不加工具拦截、不把「域」加回来、样式走设计系统等）。
4. **测试**：`packages/dsh-context-domains/test/*.js` 里**宿主侧**的用例逐条搬到 `modules/context-domains/test/`（`node --test` `.mjs`，断言强度只能升；旧包不动仍 83 条全过）。`mod-<id>:verify` 的测试数要涨。
5. **隔离 DSH 实测**：只装 `dsh-harness`（**不要**同时装旧 `dsh-context-domains`，同名路由会撞）；核对宿主能力（阈值计数、skill 目录搬运、插件启停、预设软隐藏、会话预设、catalog 路由）关键几条走通，控制台 0 error，`$DSH_HOME` 落盘位置正确。
6. **反向验证**：改坏一条冻结的响应字段或存储键 → 对应测试必须红；还原绿。另把鉴权级别从 required 改成匿名 → 鉴权测试红。

## 地界

只许改：`modules/context-domains/**`、`packages/dsh-harness/{cordis.patch.yml,package.json,src/generated/modules.ts}`（由 `manifest:write` 生成）、`libs/dsh-api/{api-inventory.json,dsh-api.md}`（`inventory.mjs --write` 生成）、`docs/plan/worklog/ct1/**`、`pnpm-lock.yaml`（只有确实加依赖才动）。`packages/dsh-context-domains/**` 只读；`tools/**`、`libs/kernel/**`、`libs/ui/**`、`packages/dsh-harness/test/*`、`tools/harness-manifest/test/*` 只读（要动写 BLOCKED）。

## 验收

1. `pnpm -s nx run mod-context-domains:verify --skip-nx-cache` 退出码 0（名称以生成器为准），测试数 > 0、0 失败 0 跳过。
2. 旧包 verify 仍 83/0/0；其余四旧包 360/34/110/217 不变；`pnpm -s nx run dsh-harness:verify --skip-nx-cache` 退出码 0（30 条；若因加了模块行/页面变化需要改 `kernel.test`/`bundle.test` 期望，写 BLOCKED，别改）。
3. `manifest:check`、`dsh-harness:build`、`node libs/dsh-api/scripts/inventory.mjs --check`、`pnpm exec eslint modules`、`pnpm -s nx run workspace-tools:deps` 全 exit 0；设计三件绿。
4. `pnpm agent:verify` 退出码 0（9 包 1035；新模块不在基线，主会话合并后加进 `tools/baseline/record.mjs` 重录）。
5. 隔离 DSH 实测与端口 13204 释放；反向验证红→绿两段。

最后一条消息按 `M2-RULES.md`「交付」那一节写；工作记录放 `docs/plan/worklog/ct1/`。