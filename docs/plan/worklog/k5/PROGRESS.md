# K5b 进度（已完成）

> **状态：已完成并提交**（commit `60be2b0`，`git status --porcelain` = 0）。
> 全部验收实跑数字与命令见同目录 `RESULT.md`；/tmp ENOSPC 那段经过见 `BLOCKED.md`。
> 下面「已落盘的改动」保留为当时记录，最终以 `RESULT.md` 为准。

## 已落盘的改动

### 共享内核（只加不改；kernel 104 条既有测试在改动后仍 104/104 通过，已实测）

- `libs/kernel/src/self-check.ts`：`SelfCheckItem.skipped`、`skipItem()`、`resultOk()`（skipped 不算过也不算失败；空条目仍失败）、`normalizeItem` 透传 skipped、`run()` 的 failures 不列 skipped、**新增** `registerHarnessSelfCheck(ctx, contributor)`（直接登记 / `ctx.inject(['harness'])` 等 / 拿不到服务静默跳过）。
- `libs/kernel/src/diagnostics.ts`：`AnonymousDiagnosticsItem`、`AnonymousDiagnosticsModule.items?`、`toAnonymousSummary(snapshot, { itemNames })`、`DiagnosticsRouteOptions.itemNames`（默认 false，既有行为不变）。
- `libs/kernel/src/tracing.ts`：**新增** `moduleTracer(ctx, moduleId)`、`lazyNodeRoute(resolveTracer, options, handler)`。
- `libs/kernel/test/harness-wiring.test.ts`（新，5 条，已实测 5/5）。
- `libs/kernel/README.md` §9.1。

### 装配包（根行接线）

- `packages/dsh-harness/src/index.ts`：`acquireTracer({ source:'kernel', packageDir:'harness-spans', fileName:'spans.jsonl' })` + 租约（`ctx.effect` 里 release）；注册 `/api/harness/registry`（包 span）、`/api/harness/diagnostics`（`createDiagnosticsRoute({ selfChecks: kernel.selfChecks, tracing, itemNames: true })`，包 span）；`ctx.inject(['tools'], …)` 注册 `harness_diagnostics` 工具（`createDiagnosticsTool` + `wrapTool`）。
- `packages/dsh-harness/src/kernel.ts`：`createKernel(ctx, { tracer })`；kernel 暴露 `tracer`、`selfChecks`、`registerSelfCheck`；内核自检贡献者 `kernel`（loader / root-row / modules）与 `tracing`（`createTracingSelfCheck`，无 tracer 时 skipped）；`selfCheck()` 保留原三形状（兼容面）。
- `packages/dsh-harness/src/self-checks.ts`（新）：六模块 skipped 占位 + 固定排序。
- `packages/dsh-harness/test/kernel.test.mjs`：`routes.length` 1→2 + 断言诊断路由匿名；**文件顶部把 `DSH_HOME` 钉到 `os.tmpdir()` 临时目录**（否则根行 apply 会把 span 写进用户 `~/.dsh`）。
- `packages/dsh-harness/test/diagnostics.test.mjs`（新，7 条，已实测 7/7）。
- `packages/dsh-harness/tsconfig.json`：`types: ["node"]` + `allowImportingTsExtensions: true`（必要的最小越界改动，见 BLOCKED）。
- `packages/dsh-harness/README.md`：新增「诊断面：自检、匿名路由、owner 工具、本地 span」一节。

### 模块（span 包裹 + 自检）

- `modules/memory/src/host/index.ts`：`/dsh-horon/api/*` 用 `lazyNodeRoute(moduleTracer(ctx,'memory'))` 包 span；`apply` 里登记自检（子代理写 `self-check.ts` + 测试）。
- `modules/context-domains/src/host/http/router.ts`：`/context-domains/api/*` 用 `lazyNodeRoute(moduleTracer(ctx,'context-domains'))` 包 span。
- 六个模块的自检文件与测试：见 `git status`（子代理产出，**尚未跑门禁**）。

### 工具与文档

- `tools/harness-manifest/check-isolated.mjs`：新增「2b. 诊断面」段（匿名 200 / 脱敏 / 六模块真自检 / 每项只有 name+ok / 无绝对路径 / span 文件非空且字段正确 / memory 与 context-domains 路由 span / 安装包含 `harness_diagnostics`）。
- `tools/harness-manifest/README.md`：补诊断面断言说明 + K5b 坐标示例（13273 + iso-k5b）。

## 恢复后要做的（按顺序）——**已全部做完，见 RESULT.md**

1. `pnpm install --frozen-lockfile --offline`（已装过，可跳）
2. `NX_DAEMON=false pnpm -s nx run kernel:verify`（应为 109 条）
3. `dsh-harness:build` → `dsh-harness:typecheck` → `dsh-harness:test`（应为 35 + 新 7 = 42 条量级，如实报）
4. 六个 `mod-*:verify`（子代理改动的文件要现跑；基线：memory 397、archify node 10 + vitest 230、distribution 50、shell 85，其余以实跑为准）
5. `node libs/dsh-api/scripts/inventory.mjs --write` 并看 diff（根行新增 `ctx.inject?.(['tools'], …)`、kernel 新增 `get?.('harness')` 可能进清单）→ `inventory:check`
6. `manifest:check`、`eslint`、`deps`、`contract-guard:verify`（应 41/0）、设计三件
7. `HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-k5b HARNESS_CHECK_PORT=13273 node tools/harness-manifest/check-isolated.mjs`（源码 link + `HARNESS_CHECK_TARBALL=<tgz>` 两种）
8. 反向红→绿（三组，做完还原）：
   - 删/改坏某个模块自检（例如 memory 的 `check` 改成 `failItem`，或把 `apply` 里的登记删掉）→ 诊断摘要/测试红；
   - 把匿名响应塞回绝对路径（临时在 `toAnonymousSummary` 的 tracing 段加 `absoluteFile: snapshot.tracing?.absoluteFile`）→ `diagnostics.test.mjs` 脱敏断言红；
   - 把 `wrapNodeRoute` 的 `finally { span.end() }` 去掉 → span 测试红（既有 kernel 反向样例，可复用）。
9. `pnpm run agent:verify`（数字如实报，基线待主会话重录）
10. 提交（`wp/k5b`），写 `RESULT.md`，`git status --porcelain | wc -l`、`ss -ltnp` 端口、进程清理。
