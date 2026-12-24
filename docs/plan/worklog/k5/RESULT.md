# K5b RESULT · 六模块自检、诊断路由、诊断工具与本地 span 接线

分支 `wp/k5b`（基于 lead 的 `dfe7316`），工作树 `/home/xirizhi/work/worktrees/dsh-plugins/k5b`。
日期 2026-12-24。中文汇报，数字均为本机实跑。

## 交付摘要

| 面 | 结果 |
| --- | --- |
| 匿名诊断路由 | `GET /api/harness/diagnostics` 200（`auth: 'anonymous'`），**脱敏摘要**：`ok` / `generatedAt` / 模块数 / 每模块 `{id,name,ok}` + **检查项名与 ok（+ skipped）** / tracer 计数 / span 文件行数；**无**绝对路径、环境变量、堆栈、`detail`、span 记录、数据内容 |
| owner 诊断工具 | `harness_diagnostics`（`ctx.inject(['tools'])` → `ctx.tools.register`），参数只有 `spanTail`；返回 JSON 文本：`ok` / `summary` / 完整 `snapshot`（每项 `detail`、失败原因、最后 N 条 span、**span 文件绝对路径**） |
| 六模块自检 | 六个模块各 2～3 条真实检查，`id` 与模块 id 一致；行未启用/服务缺失 → `skipped`（不是 ok、不算失败） |
| 本地 span | `$DSH_HOME/harness-spans/spans.jsonl`（kernel 文件导出器，4 MiB/文件 + 3 个轮转）；覆盖 `/api/harness/registry`、`/api/harness/diagnostics`、`harness_diagnostics` 工具、`/dsh-horon/_dsh/*`、`/dsh-horon/api/*`、`/context-domains/api/*`；**不记参数值** |
| 装配 | 根行 `src/index.ts` 租一份容器级 tracer（`ctx.effect` 里 `release`）；`createKernel(ctx, { tracer })` 暴露 `tracer` / `selfChecks` / `registerSelfCheck`；`selfCheck()` 原三形状保留 |

### 共享内核（`libs/kernel/**`，**只加不改**）

- `src/self-check.ts`：`SelfCheckItem.skipped?`、`skipItem()`、`resultOk()`（skipped 不算过也不算失败；空条目仍失败）、`normalizeItem` 透传 skipped、`run()` 的 `failures` 不列 skipped；新增 `registerHarnessSelfCheck(ctx, contributor)`（服务已就绪→立刻登记并返回注销函数；未就绪→`ctx.inject(['harness'], …)` 等；拿不到服务→静默跳过不抛错）。
- `src/diagnostics.ts`：`AnonymousDiagnosticsItem`、`AnonymousDiagnosticsModule.items?`、`toAnonymousSummary(snapshot, { itemNames })`、`DiagnosticsRouteOptions.itemNames`（默认 `false`，既有行为不变）。
- `src/tracing.ts`：新增 `moduleTracer(ctx, moduleId)`、`lazyNodeRoute(resolveTracer, options, handler)`（模块行 apply 可能早于根行提供 `harness`，tracer 每次请求现读；拿不到就裸跑 handler）。
- `scripts/check-no-global-tracer.mjs`：豁免**构建产物** `packages/dsh-harness/lib/`（tsdown 内联的 `@opentelemetry/sdk-trace` 里的 `registerGlobal()` 是第三方代码；源码目录照扫）。**这是为了让 `kernel:verify` 的 guard 不误报 bundling 后的 SDK**，理由写在脚本注释里；没有放宽任何源码规则。
- `test/harness-wiring.test.ts`（新，5 条）：skipped 语义、`registerHarnessSelfCheck` 三条路径、匿名 `itemNames`、`moduleTracer`/`lazyNodeRoute`、`wrapNodeRoute` 未受影响。

### 装配包（`packages/dsh-harness`）

- `src/index.ts`：`acquireTracer({ source:'kernel', packageDir:'harness-spans', fileName:'spans.jsonl' })`；注册 registry 路由（包 span）、diagnostics 路由（`createDiagnosticsRoute({ selfChecks, tracing, itemNames: true })`，包 span）、`harness_diagnostics` 工具（`createDiagnosticsTool` + `wrapTool`）。
- `src/kernel.ts`：`createKernel(ctx, { tracer })`；内核自检贡献者 `kernel`（loader / root-row / modules）与 `tracing`（`createTracingSelfCheck`，无 tracer 时 skipped）。
- `src/self-checks.ts`（新）：六模块 `skipped` 占位 + 固定排序（内核在前，模块按清单顺序）。
- `test/diagnostics.test.mjs`（新，7 条）：匿名 200 + 脱敏 + 六模块项 + 真自检替换占位 + 工具注册与返回 + span 字段/不记参数值 + 关行 skipped。
- `test/kernel.test.mjs`：`routes.length` 1→2（多出诊断路由）并断言它 `auth: 'anonymous'`；文件顶部把 `DSH_HOME` 钉到 `os.tmpdir()`（否则根行 apply 会把 span 写进用户 `~/.dsh`）。
- `tsconfig.json`：`types: ["node"]` + `allowImportingTsExtensions: true`（**地界外的最小必要改动**：不加的话根行一 import `@dsh-harness/kernel`，`dsh-harness:typecheck` 就因 kernel 里的 `process`/定时器 `unref`/`.ts` 相对 import 而红；与 `modules/*/tsconfig.json` 同配置）。
- `README.md`：新增「诊断面：自检、匿名路由、owner 工具、本地 span」一节。

### 模块自检（六模块）

| 模块 | 贡献者 id/name | 检查项（name → ok 条件） | skipped 条件 |
| --- | --- | --- | --- |
| memory | `memory` / `Memory` | `bundled-source`（Horon 源码可解析，`localSettings().sourceAvailable`）· `local-runtime`（uv venv `managedReady` 或配置 python 存在）· `local-db`（`<dataDir>/horon.db` 存在且 16 字节探针可读） | 源码缺失时 `local-runtime`/`local-db` |
| credentials | `credentials` / `Credentials` | `row`（loader 行 `harness-credentials` ACTIVE，或 harness 注册表 `moduleId=credentials` active）· `backend`（`local`/`vaultwarden` 合法值）· `backend-ready`（门面 `backendError` 空、`unsupportedMethods` 空；原因经 `sanitizeReason` 脱敏） | 拿不到 loader/harness（`row`）、没注入门面状态（`backend-ready`） |
| context-domains | `context-domains` / `ContextDomains` | `state-file`（数据目录可写 + 临时探针写删；`state.json` 可读/坏 JSON 判失败）· `catalog`（`readSkillCatalog` 可读） | `state-file` 无可用 dataDir、`catalog` 的 skills 服务不可见 |
| archify | `archify` / `Archify` | `data-dir`（目录可写，探针写删）· `project-ledger`（`projects.json` 可读；不存在算 ok） | 配置无可用 dataDir |
| distribution | `distribution` / `Distribution` | `managed`（受管条目恰 1 条 = `dsh-harness`）· `api-base`（`apiBase` 主机名，只写 host，不含 token/完整 URL） | 无 |
| shell | `shell` / `Shell` | `root-row`（`harness-shell` 行 ACTIVE）· `cockpit-pages`（驾驶舱页面注册数 > 0） | 拿不到 harness 行列表/模块清单 |

接线：各模块 `apply()` 里 `ctx.effect(() => registerHarnessSelfCheck(ctx, …), '<行名>: self-check')`；模块自检文件 `modules/<id>/src/host/{self-check,harness-self-check}.ts`，单测 `modules/<id>/test/{self-check,harness-self-check}.test.mjs`。
**关键教训**：`context-domains` 的 `apply` 不能改成 `async` 再在 `await` 后挂 effect —— cordis 会把 apply 的返回值当 effect 收集，`await` 后的 `ctx.effect` 让整行 `FAILED`（`TypeError: Invalid effect`，实测 boot 日志）。现在 `apply` 保持原样同步返回 `createRuntime(...)` 的 Promise，effect 同步挂。

### 模块 span 包裹

- `modules/memory/src/host/index.ts`：`/dsh-horon/_dsh/*`（`handleApi`）与 `/dsh-horon/api/*`（`handleConsole`，审核/解剖/图谱页数据）各包一条 `lazyNodeRoute(moduleTracer(ctx,'memory'))`。
- `modules/context-domains/src/host/http/router.ts`：`/context-domains/api/*` 的 `dispatch` 用 `lazyNodeRoute(moduleTracer(ctx,'context-domains'))` 包（鉴权闸 `createGuardedRoutes` 仍在外层，`auth: 'required'` 未变）。

### 工具与文档

- `tools/harness-manifest/check-isolated.mjs`：新增「2b. 诊断面」段（匿名 200 / 生成时间与模块计数 / 六模块 + kernel + tracing / 每项只有 name+ok / 无绝对路径·环境变量·堆栈 / 匿名 tracing·spans 段无 absoluteFile 与记录 / span 文件非空 / 根行两条路由 span 字段正确 / memory 与 context-domains 路由 span / span 属性无隔离根 / 安装包含 `harness_diagnostics`）；并把页面期望排序次键从 `label` 改成 `key`（`compareKey`，与 `pages.ts` 的 `comparePages` 同口径，N1 指出的 C locale 假红）。
- `tools/harness-manifest/README.md`：补诊断面断言说明 + K5b 坐标示例（13273 + iso-k5b）。
- `libs/dsh-api/api-inventory.json` / `dsh-api.md`：`--write` 重录（71 uses / 37 names；新增 `harness` service 使用与 `tools` inject）。

## 验收实跑（全部本机实测）

### 1. 各包 verify（`NX_DAEMON=false pnpm -s nx run <proj>:verify --skip-nx-cache --outputStyle=static`）

| 项目 | exit | 测试数（改动前 → 后） |
| --- | --- | --- |
| `kernel:verify` | 0 | 104 → **109**（+5） |
| `dsh-harness:build` / `typecheck` / `test` | 0 | 35 → **42**（+7） |
| `mod-memory:verify` | 0 | 393 → **410**（+17） |
| `mod-credentials:verify` | 0 | 146 → **158**（+12） |
| `mod-context-domains:verify` | 0 | 134 → **164**（+30） |
| `mod-archify:verify` | 0 | 240 → **248**（node 10→18，vitest 230 不变） |
| `mod-distribution:verify` | 0 | 50 → **58**（+8） |
| `mod-shell:verify` | 0 | 84 → **93**（+9） |

### 2. 其余门禁

- `contract-guard:verify`：`不可变 41 条（失败 0 条），允许变更 11 条，随 M4 搬走 8 条`，**PASS**（41/0）。
- `dsh-harness:manifest:check`：exit 0。`dsh-api:inventory:check`：`inventory:check ok`。`dsh-api:verify`：exit 0。
- `workspace-tools:deps`、`workspace-tools:selftest`、`workspace-tools:dsh-compat`、`workspace-tools:boundaries`（eslint 0 error / 11 既有 warning）、`agent:selftest`：exit 0。
- 设计三件：`nx run-many -t lint:design` exit 0；`tools/design/cli.mjs baseline --check` →「基线 0 条；当前 0 条；无变化」；`tokens.mjs audit` →「对比度 66/66 项达标 / Token 审计通过」。
- `pnpm run agent:verify`：**OK** — 7/7 道门禁通过；**9 个包 1295 个测试（fail=0, skipped=0）**。基线文件记的是 1199（lead 说当前合并态基线 1224；本工作树 `tools/baseline/verify-baseline.json` 记 1199，**基线 JSON 待主会话重录**）。数字只涨：dsh-harness 35→42、kernel 104→109、mod-archify 240→248、mod-context-domains 134→164、mod-credentials 146→158、mod-distribution 50→58、mod-memory 393→410、mod-shell 84→93、ui 13→13。
- **`pnpm run verify`（整仓）**：42 个任务成功，**2 个失败与本次改动无关**：
  - `devtools:verify`：`✖ 从 packages/devtools/src 仍能向上找到仓库根与关键目录（双根）` —— `root=/home/xirizhi/work/worktrees/dsh-plugins/k5b`，既有断言要求检出目录名以 `dsh-plugins` 结尾（`packages/dsh-harness/README.md` 已记载的 pre-existing 路径断言），工作树名 `k5b` 必然红；
  - `dsh-mobile-plugin:verify`：第一次 `session/stream cache-review-live` 失败、第二次 `watchFeedback：默认两秒一问…` 失败 —— 两个不同的计时/流测试各挂一次（flaky），该包本次未改、也不在 9 个核心包里。

### 3. 隔离 DSH（`check-isolated`，端口 13273 / 13275，隔离根 `iso-k5b` / `iso-k5b-tb`）

- 源码 link 模式：`HARNESS_CHECK_ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/iso-k5b HARNESS_CHECK_PORT=13273 node tools/harness-manifest/check-isolated.mjs` → **`结果：81 PASS / 0 FAIL`**，exit 0。
- 发布态 tarball 模式（`node tools/release/pack.mjs` → `build/release/dsh-harness-0.1.0.tgz`，254 文件 / 186 资产；先 `assemble-horon.mjs --repo /home/xirizhi/work/tmp/2026-12-23/iso-h1/horon-repo` 备 horon-src）：
  `HARNESS_CHECK_TARBALL=.../dsh-harness-0.1.0.tgz HARNESS_CHECK_ISO_ROOT=.../iso-k5b-tb HARNESS_CHECK_PORT=13275 node tools/harness-manifest/check-isolated.mjs` → **`结果：90 PASS / 0 FAIL`**，exit 0。
- 2b 段实得（两份日志一致）：匿名诊断 200；`selfChecks.moduleCount=8`，id 顺序 `kernel, tracing, archify, context-domains, credentials, distribution, memory, shell`；每模块条目名：`kernel:loader,root-row,modules` / `tracing:tracer-enabled,…,tracer-file-exporter-only`（10 条）/ `archify:data-dir,project-ledger` / `context-domains:state-file,catalog` / `credentials:row,backend,backend-ready` / `distribution:managed,api-base` / `memory:bundled-source,local-runtime,local-db` / `shell:root-row,cockpit-pages`；匿名文本里没有隔离根 / `/home/` / `DSH_HOME` / `node_modules` / 堆栈；span 文件在调用后非空（link 模式首跑读到 7～10 行，含 `/api/harness/registry`、`/api/harness/diagnostics`、`/dsh-horon/_dsh/*`、`/dsh-horon/api/*`、`/context-domains/api/*`），`registry` span 属性 `http.route=/api/harness/registry`、`http.request.method=GET`、`http.response.status_code=200`、`source=kernel`；安装包 `lib/index.js` 里含 `harness_diagnostics`。
- 工具无法从外部（无模型）触发：**用假 ctx 的 `packages/dsh-harness/test/diagnostics.test.mjs` 证明注册与返回**（注册出 `name=harness_diagnostics`、参数只有 `spanTail`、`additionalProperties=false`；`execute({spanTail:5})` 返回 JSON 文本，`snapshot.tracing.absoluteFile` 就是 span 文件绝对路径，`snapshot.spans.lines>=1`），check-isolated 另做「安装包根行入口里注册了该工具」的静态断言。

### 4. 反向红→绿（每组都做了还原并复跑绿）

1. **改坏模块自检**：`modules/shell/src/host/harness-self-check.ts` 的 `root-row` 改成 `failItem` → `node --test modules/shell/test/harness-self-check.test.mjs` = **8 tests / 4 pass / 4 fail**（4 条 ✖ 含「正常：假 harness 有 rows 与 pages → 两条都 ok」）→ 还原 → **8/8 pass**。
2. **删掉登记接线**：`modules/shell/src/host/index.ts` 的 `ctx.effect(registerSelfCheck, 'harness-shell: self-check')` 去掉 → 同套件 **6 pass / 2 fail**（✖「假 harness 登记：apply 后 captured.id === shell…」等）→ 还原 → **8/8 pass**。
3. **匿名响应塞回绝对路径**：`libs/kernel/src/diagnostics.ts` 里把 `createDiagnosticsRoute` 的 `includeAbsolutePath` 改 `true` 并在 `toAnonymousSummary` 的 tracing 段塞 `absoluteFile` → 重建后 `node --test packages/dsh-harness/test/diagnostics.test.mjs` = **7 tests / 6 pass / 1 fail**（✖「匿名诊断路由：只给脱敏摘要——没有绝对路径 / 环境变量 / 堆栈 / span 记录 / 数据内容」）→ 还原重建 → **7/7 pass**。
4. **span 不落盘**：`packages/dsh-harness/src/index.ts` 的 `acquireTracer` 加 `enabled: false` → 重建后 `diagnostics.test.mjs` = **7 tests / 2 pass / 5 fail**（含 ✖「harness_diagnostics 工具…」与 ✖「span 落 $DSH_HOME/harness-spans/spans.jsonl…」）→ 还原重建 → **7/7 pass**。

### 5. 改了哪些既有测试（都是 M2 新测试，不是冻结的 902 条旧包行为测试）

| 文件 | 改了什么 | 为什么 |
| --- | --- | --- |
| `packages/dsh-harness/test/kernel.test.mjs` | `routes.length` 1→2 + 断言诊断路由匿名；顶部钉 `DSH_HOME` 到临时目录 | 根行多注册一条诊断路由；根行 apply 现在会租 tracer |
| `modules/context-domains/test/context-domains.host.test.mjs` | effects labels 数组（自检 effect 排第一）+ disposer 下标顺移 | 新增自检 effect（同步挂，见上面 cordis 教训） |
| `modules/credentials/test/credentials.facade.test.mjs` | `disposers.length` 2→3 + 第三条 label | 新增自检 effect |
| `modules/distribution/test/distribution.host.test.mjs` | `inject` 调用列表多 `['harness']` | 新增自检登记 |
| `modules/shell/test/shell.host.test.mjs` | effects 1→2、`injectCalls` 多 `['harness']` | 新增自检 effect / inject |

未放宽任何断言、未 skip/todo、未改阈值或验收脚本（`check-isolated` 只**新增**断言 + 修排序次键）。

## 环境与清理

- `/tmp` 曾在 17:45–18:05 被并行工作占满（ENOSPC，bash/glob 全挂），18:05 后恢复（16G 空闲）。期间只做写文件的活，恢复后补跑全部门禁；详见 `BLOCKED.md`。
- 隔离目录：`/home/xirizhi/work/tmp/2026-12-23/iso-k5b`、`iso-k5b-tb`（收尾时已删，见下）。未碰用户 DSH（13080）、未碰 `~/.dsh`、未 push、未打标签、未改主工作区。
- 端口 13273 / 13275 由 check-isolated 自己起停并核对残留；收尾时再查一次（见下）。

## 未跑 / 留给后续

- `tools/baseline/verify-baseline.json` 重录归主会话（`node tools/baseline/record.mjs`）：本次 1295 vs 基线文件 1199。
- 整仓 `pnpm run verify` 的两条红（`devtools:verify` 目录名、`dsh-mobile-plugin:verify` flaky）与本次改动无关，见上；未处理（不在 K5b 地界）。
- `harness_diagnostics` 工具没有通过模型/HTTP 从外部真实调用（DSH 无此 HTTP 面）；已用假 ctx 测试 + 安装包静态断言覆盖，真实模型调用留待人工或后续端到端。
