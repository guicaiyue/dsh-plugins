# libs/kernel —— dsh-harness 共享内核

六个模块并进 `dsh-harness` 之后会各写一遍的东西，收在这里：模块注册表、数据目录、
原子 JSON 写、HTTP 鉴权闸、共享文案、包内文件定位、span 落盘、埋点、自检与诊断。
**模块只调它，不各写各的。**

- 包名：`@dsh-harness/kernel`（`private`，Nx 项目名 `kernel`，tag `type:shared`）
- 源码：`src/*.ts`（TypeScript，Node 26 直接跑 `.ts`，无需构建）
- 测试：`test/*.test.ts`（`node --test`；条数以 `pnpm -s nx run kernel:verify` 输出为准）+
  `test/e2e/`（真起 DSH 的端到端验证）
- 依赖：只有 `@opentelemetry/api@1.9.1` 与 `@opentelemetry/sdk-trace@2.11.0`（与根 devDependencies 同版本，
  见「依赖为什么钉死」）；其余零依赖。

## 入口

| 入口 | 文件 | 内容 |
| --- | --- | --- |
| `@dsh-harness/kernel` | `src/index.ts` | 全部（宿主侧用） |
| `@dsh-harness/kernel/host` | `src/host.ts` | 宿主侧：注册表 + 数据目录 + 原子写 + 鉴权闸 + 文案 + 包内文件 |
| `@dsh-harness/kernel/browser` | `src/browser.ts` | 浏览器安全子集：注册表 + 文案 + 自检类型（不引 node 内置模块） |

## 九个共享件

### 1. 模块注册表（`registry.ts`）

模块声明 `{ id, name, rows, pages }`：

- `rows`：这个模块拥有的 DSH Loader 行（`id` 或 `name` 任一匹配；`rows[0]` 约定为根行）。
- `pages`：它注册进 `cockpit.page` 的页面 key。

```ts
const registry = createModuleRegistry([
  { id: 'cockpit', name: '驾驶舱', rows: ['harness-cockpit'], pages: ['cockpit'] },
  { id: 'updater', name: '插件更新', rows: ['harness-updater'], pages: ['plugin-updater'] },
])

// 宿主侧：loader 由调用方传进来（内核不直接写 ctx.get('loader')，见「为什么」）
const snapshot = getActiveModules(ctx.get('loader'), registry)
```

`getActiveModules(loader, registry)` 读 `ctx.get('loader').entries()` 的 `disabled` 与
`fiber.state`（M0 V1 结论：`fiber.state === 2` 即 `ACTIVE`；`disabled` 是带 getter 的布尔）：

- 一个模块**至少一行** ACTIVE 就算活跃（子行单独关掉不影响模块存在，V1 已证）。
- 视图带 `rows`（每行 `present / disabled / fiberState / active`）、`activeRows`、
  `rootRow` / `rootActive`：V1 证明**根行是浏览器侧的总开关**，浏览器可据此决定展示。
  **M2 消费方必须看 `rootActive`**：模块只要有一行 ACTIVE 就仍在 `modules` 里，
  根行关掉不会让模块从 `modules` 消失，只是 `rootActive: false`（`active: true`）。
- 没有 loader（headless / 启动早期）或 `loader.entries()` 抛错 → `loaderAvailable: false`，
  全部模块进 `inactive`，不抛错。**注意**：`loader.entries()` 抛错会被吞成
  `loaderAvailable: false`，路由仍回 `200`（`{ ok: true, value: { loaderAvailable: false, … } }`）；
  「不吞」只对 `getLoader`（→ `500 modules-failed`）与 `readJsonFile`（→ `JsonFileError`）成立。
  消费方要区分「loader 不可用」与「没有模块」：看 `loaderAvailable`。

**浏览器读列表的匿名路由**：`createModulesRoute({ registry, getLoader })` 返回
`{ kind: 'exact', path: '/api/harness/modules', auth: 'anonymous', handler, fetch }`：
`GET` → `{ ok: true, value: ActiveModulesSnapshot }`（`200`，`no-store`）；非 `GET` → `405`；
`getLoader` 抛错 → `500 { ok: false, error: { code: 'modules-failed', message } }`。
`auth: 'anonymous'` 写死——V1 证明浏览器读列表必须显式匿名（默认 `required` 浏览器拿不到）；
这条路由只暴露模块 id/name/pages 与行开关状态，是内核唯一明确标了匿名的路由。
（`loader.entries()` 抛错不在这里的 500 里：它被吞成 `loaderAvailable: false` + `200`，见上。）

### 2. 数据目录（`data-dir.ts`）

```ts
resolveDshHome({ env, home })                 // $DSH_HOME 非空用它；空/空白/未设置 → <home>/.dsh
resolvePackageDataDir({ env, home, packageDir }) // $DSH_HOME/<包数据目录>，默认 dsh-harness
resolveModuleDataDir('cockpit', { env, home })   // $DSH_HOME/dsh-harness/modules/cockpit
```

- `DSH_HOME` 为空字符串回落 `~/.dsh`；`~` 取 `os.homedir()`，**不硬编码** `~/.dsh`。
- `DSH_HOME=~/foo` 会展开 `~`。
- `packageDir` 与 `moduleId` 必须是单段安全名字（拒绝 `/`、`..`、绝对路径），模块数据互相隔离。
- 只算字符串，不建目录、不碰真实目录。

### 3. 原子 JSON 写（`atomic-json.ts`）

```ts
await writeJsonFile(file, value)            // 临时文件 + fsync + rename；权限 0600；默认 2 空格 + 换行
await writeJsonFile(file, value, { spacing: 0, trailingNewline: false })
await writeTextAtomic(file, text)
const doc = await readJsonFile(file)        // 缺失 / 不可读 / JSON 损坏 → JsonFileError（code + file + cause）
```

- 同目录唯一临时文件（`open(..., 'wx', 0o600)`）→ 写 → `fsync` → `rename`；失败清理临时文件，
  **旧文件原样保留**。
- 并发写同一文件不会出现半截内容（每个写者各用各的临时文件，`rename` 原子）。
- 读失败不吞：`JsonFileError.code` 是 `'not-found' | 'unreadable' | 'invalid-json'`，
  `file` 是路径，`cause` 保留原始错误（`ENOENT` / `SyntaxError` 等）。
- `beforeRename` 钩子用于故障注入测试（模拟「写一半失败」）。

### 4. HTTP 鉴权闸（`http-auth.ts` + `http-types.ts`）

现状（照 `modules/distribution`、`modules/shell` 注册路由的写法）：

- DSH 0.3 的 `ctx.webServer.register` 派发前按 `route.auth`（默认 `required`）准入，
  handler 第三参拿到准入后的 peer；匿名路由必须显式 `auth: 'anonymous'`（V1 结论）。
- DSH 0.2 靠 `ctx.connection.requestRejection(req)`：`undefined` 放行，返回状态码拒绝。
- `ctx.connection.fetch.register` 的路由已在 Connection 鉴权栅栏里，没有匿名口子。

内核统一包装，**默认拒绝**（fail-closed）：

```ts
const { gate, routes } = createGuardedRoutes([
  { path: '/api/harness/state', handler: handleState },                       // 默认 required
  { path: '/api/harness/modules', auth: 'anonymous', handler: modules.handler },
], {
  verify: createBearerVerifier(token),                                       // 可选：显式凭据（token 非空）
  requestRejection: (req) => ctx.connection?.requestRejection?.(req),         // 可选：DSH 0.2
})

for (const route of routes) ctx.effect(() => ctx.webServer.register(route))
```

放行条件（按顺序，命中即止）：

1. 路径在匿名白名单里（只有明确列出的才匿名；精确匹配，`/*` 表示前缀；**大小写敏感**，
   `/api/PUBLIC/x` 不命中 `/api/public/*`）；
2. DSH 0.3 的准入 peer 存在；
3. `admission.rejection` 未设置、且 DSH 0.2 的 `requestRejection(req)` 返回 `undefined`；
4. 显式 `verify(request)` 返回 `true`。

其余一律 `401`（0.2 明确拒绝时回它给的状态码；`requestRejection` 抛错 → `503`）。
既没有 peer、也没有 `requestRejection`、也没有 `verify` 时也是 `401`，不静默放行。
响应体是 `unauthorized` / `forbidden` / `authentication unavailable`，带 `cache-control: no-store`。

三条约定（不是闸在验凭据，但宿主必须知道）：

- **peer 约定**：handler 第三参只要 `!== undefined` 就视为「DSH 已准入」，`null` / `false` / `0` /
  `''` 也算已准入（只有 `undefined` 算未准入；测试钉住了 falsy 值的行为）。依据 DSH 0.3
  `dsh-host-webserver`：`required` 策略在 peer 为 undefined 时自己就回 `503`，`anonymous`
  给的是不带 peer 的 allow，所以 HTTP 侧伪造不出非 undefined 的 peer。
- **`requestRejection` 只为 DSH 0.2 保留**：0.3 上 `connection.requestRejection` 已移除、
  WebServer 已完成准入，传了是死代码；且它排在 `verify` 之前——0.3 上误传一个恒放行的实现
  会短路 `verify`（有测试钉住这个顺序）。0.3 宿主不要传它。
- 匿名白名单匹配**大小写敏感**（见放行条件 1）。

`wrapNode(path, handler)` 包 node 风格 handler（`(req, res, peer)`）；
`wrapFetch(path, handler, admission?)` 包 Fetch 风格 handler（`(request) => Response`）。
`createBearerVerifier(token)` 做常量时间比较的 `Authorization: Bearer <token>` 校验。

### 5. 共享文案（`locale.ts`）

- `KERNEL_MESSAGES`：中英两语（DSH 内置 locale id 是 `zh` / `en`），覆盖现有 10 个
  `cockpit.page` 页面的标题（`page.<key>.title`）与常用操作词（`common.*`）。
- `createTranslator({ locale, catalog })`：`t(key, { locale, params })`；未知 key 返回 key 本身，
  不抛错；空译文回落到另一语言；`{name}` 占位符插值；`normalizeLocale('zh-CN') → 'zh'`。
- `mergeCatalogs(KERNEL_MESSAGES, 模块自己的表)`：后者覆盖前者、不改原表，按需扩展。

### 6. 包内文件定位（`package-files.ts`）

```ts
resolvePackageFile('skills/demo.md', { moduleUrl: import.meta.url })  // 调用方自己的包根
resolvePackageFile('package.json')                                    // 缺省是内核包根
```

`packageRootOf(moduleUrl)` 从模块 URL 所在目录向上找最近的 `package.json`；不依赖 cwd。
绝对路径、`..` 越界、空串、NUL、非 `file:` URL 一律拒绝。

### 7. span 落盘（`span-file.ts`）

```ts
const record = spanToRecord(readableSpan, { source: 'cockpit' })   // ReadableSpan → 一行记录
const line = serializeSpanRecord(record)                           // 一行 JSON（带换行）
const writer = new RotatingFileWriter({ file, maxFileBytes: 4 << 20, maxRotatedFiles: 3 })
const exporter = new FileSpanExporter({ file })                    // kind: 'file'（只有文件，没有网络）
```

- **时间戳不四舍五入到毫秒**：`hrTimeToNanos()` 给精确纳秒的十进制**字符串**
  （`startTimeUnixNano` / `endTimeUnixNano`），`hrTimeToMs()` 给**浮点**毫秒
  （`sec * 1000 + ns / 1e6`，没有 `Math.round`），另外给整数微秒 `durationMicros`。
  `durationMs` / `durationMicros` 从 `span.duration` 这个 `HrTime` 直接算——**不要**拿
  `startTimeMs` 与 `endTimeMs` 两个 1e12 量级的浮点毫秒相减（那样 1e12 的尾数只有约
  0.00024ms 精度，789ns 会被算成 0.000732ms，这条是实测出来的）。
- **有上限、有轮转**：`spans.jsonl` + `spans.jsonl.1` … `spans.jsonl.<maxRotatedFiles>`。
  每次追加一行前，若「当前大小 + 这一行 > `maxFileBytes`」且当前文件非空，就先轮转
  （删最老的、其余后移、当前 → `.1`、新建空文件）。总量上界 =
  `maxFileBytes × (maxRotatedFiles + 1)` + 最长的一行（单行超上限时允许超出一行，
  **绝不写半行 JSON**）。`maxRotatedFiles: 0` 表示不留旧文件（直接清空重写）。
- **单行瘦身**：一行超过 `maxLineBytes`（默认 4 MiB / 8）时先省 `attributes`、再省
  `events`（记 `harness.span.attributesOmitted` / `harness.span.originalBytes`），
  而不是截断 JSON 文本。
- `FileSpanExporter.shutdown()` 幂等、**必须 await**（V5 实测：不 await 会丢最后一批）；
  关掉之后再 `export()` 会明确失败（`code: 1`），不静默成功。

### 8. 埋点（`tracing.ts`）

```ts
const service = getTracerService({ source: 'cockpit' })          // 容器级单例（key = span 文件）
const tracer = service.tracer('cockpit')
const route = wrapFetchRoute(tracer, { route: '/api/…', module: 'cockpit' }, handler)
const tool = wrapTool(tracer, { route: 'some_tool' }, async (input) => …)

// 根行停用（**必须 await**）：
await shutdownTracing()
```

- 默认落盘 `$DSH_HOME/dsh-harness/spans.jsonl`（`resolvePackageDataDir()`）。
- **不注册全局**：不调 `setGlobalTracerProvider` / `provider.register()` / `registerGlobal` /
  `context.setGlobalContextManager` / `context.setGlobalPropagator` / `diag.setLogger`。
  V5 实测两份 `@opentelemetry/api` 副本共享 `globalThis[Symbol.for('opentelemetry.js.api.1')]`，
  注册一次两边都看得见。门禁：`scripts/check-no-global-tracer.mjs`（F3 起在 `workspace-tools:tracer`
  里跑，根 `pnpm verify` 与 `agent:verify` 都调它；输入仍是全仓，`kernel:verify` 只留本包 tsc+测试）——
  **TypeScript AST 规则**，不是逐行字面匹配：别名 `p.register()`、跨行 `provider\n.register(`、
  方括号 `provider['register']()`、`diag.setLogger(...)`（内部就是 `registerGlobal('diag', …)`）、
  `context.setGlobalContextManager(...)` 都抓；注释与字符串里提到禁词**不报**。
  它抓的是「调用点形状」，跨文件类型别名 / `provider[name]()` 这种动态属性访问抓不到（靠 review）。
  `.register(` 只在**接收者像 provider** 时报（`provider` / `tracerProvider` / `this.provider` /
  本文件里由 `new …Provider(...)` 赋值的别名）——仓库里 `.register(` 的合法用法很多
  （`ctx.webServer.register`、`slots.register`、`conn.fetch.register`…），不能一刀切。
- **容器级单例 + 租约**：`getTracerService()` 同一文件只有一个 provider；多行共用请用
  `acquireTracer()`，`release()` 引用计数到 0 才关（V5 检查侧探测戊+：一行自己的 cleanup
  调 `provider.shutdown()` 会让别的行 span **静默消失**）。
  关闭时**会把单例从表里删掉**：全部租约释放之后再 `acquireTracer()` 拿到的是**新** provider
  （否则会拿到已关闭实例，span 只记 `droppedAfterShutdown`、一条都不落盘——独立检查 F1）。
- **关闭有闸**：`shutdownTracing()` / `service.shutdown()` 在有活跃租约时**拒绝关闭**并返回
  `false` + 发 `shutdown-refused` 告警，provider 一动不动（独立检查 F4 之前这里是「注释约定」，
  任意一行调一下就关掉共享 provider）。只有租约全释放（或从没被租用）才真的关。
- **队列满不静默丢**：用自建的 `BoundedSpanProcessor`（不是 SDK 的 `BatchSpanProcessor`，
  它队列顶满只调 `diag.warn`，而 diag 默认 no-op；`diag.setLogger` 自己又会写全局注册表）。
  丢一条就 `droppedSpans + 1`，并往告警通道写一行（默认 stderr，可用 `onWarning` 替换）；
  关掉之后还来的 span 记 `droppedAfterShutdown` 并告警。
- **写盘失败也不静默**：`RotatingFileWriter.appendLine` 不再吞异常，导出器把「有行没写出去」
  算成**导出失败**（`exportErrors`/`failedLines` + `export-failed` 告警，`exportedSpans` 不加）——
  独立检查 F2 之前是「`exportedSpans` 照常 +1、`exportErrors` 与告警都是 0」。
- **`fileName` 只许单个安全路径段**：`..` / `.` / 绝对路径 / 斜杠 / 控制字符 / 首尾空白一律
  `TypeError`（独立检查 F11 之前 `fileName: '..'` 会把 span 写到 `$DSH_HOME` 的父目录）。
- 包装语义：路由 span 记 `http.route` / `http.request.method` /
  `http.response.status_code`（≥500 记 ERROR）、`harness.module`；工具 span 记
  `harness.tool.name` / `harness.tool.ok` / `harness.tool.error`。抛错一律
  `recordException` + `setStatus(ERROR)` 后**原样抛出**（路由自己决定怎么回，别赌框架兜底）。

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `fileName` | `spans.jsonl` | 单段文件名 |
| `enabled` | `true` | 关掉后不记录、不写文件（`exporterKind: 'noop'`） |
| `maxFileBytes` | 4 MiB | 单文件上限 |
| `maxRotatedFiles` | 3 | 保留几个旧文件 |
| `maxLineBytes` | 512 KiB | 单行瘦身阈值 |
| `maxQueueSize` | 2048 | 队列上限（超过就丢并计数） |
| `maxExportBatchSize` | 64 | 单批条数 |
| `scheduledDelayMillis` | 1000 | 定时导出间隔 |
| `exportTimeoutMillis` | 5000 | 单批导出超时 |
| `onWarning` | 写 stderr | 告警通道 |
| `exporter` | 内置文件导出器 | **只给测试/验证用**：换掉内置导出器（例如造一个「导出很慢」的导出器来验证队列满的行为）；给了它就不再构造 `FileSpanExporter`，也不碰数据目录 |

`service.stats()` 给出：`exportedSpans / droppedSpans / droppedAfterShutdown / exportErrors /
failedLines / pendingSpans / rotations / bytes / maxFileBytes / maxRotatedFiles / globalProvider /
globalSpanRecording / warnings / refs / refusedShutdowns`——诊断与自检都读它。`exportedSpans` 由处理器自己数
（`exportedSpans + droppedSpans + pendingSpans` 等于进来的 span 数），不依赖导出器的内部计数器。

### 9. 自检与诊断（`self-check.ts` + `diagnostics.ts`）

每个模块一个自检，形状是任务书定死的 `{ ok, items: [{ name, ok, detail }] }`：

```ts
const registry = createSelfCheckRegistry([
  { id: 'kernel', name: '内核', check: createTracingSelfCheck(service) },
  { id: 'cockpit', name: '驾驶舱', check: () => selfCheckOf([item('route', ok, detail)]) },
])
const unregister = registry.register({ id: 'updater', check })   // 交给 ctx.effect，行停掉就注销
const report = await registry.run()                              // { ok, generatedAt, modules, failures }
```

- 自检抛错 / 卡住（默认 2000ms 超时）只影响它自己那个模块：记 `ok: false` + `error` 文本，
  其它模块照常汇总。**空 items 不算通过**（`ok` 必为 `false`，`failures` 里会有一条说明）。
- kernel 自己的自检 `createTracingSelfCheck(service)` 有 9 条：`tracer-enabled`、
  `tracer-not-global`、`tracer-not-closed`、`tracer-no-dropped-spans`、
  `tracer-no-dropped-after-shutdown`、`tracer-no-export-errors`、`tracer-queue-headroom`、
  `tracer-file-bounded`、`tracer-file-exporter-only`。
- **匿名诊断入口**（kernel 汇总）：`createDiagnosticsRoute({ selfChecks, tracing })` →
  `GET /api/harness/diagnostics`，`auth: 'anonymous'`（浏览器可读，与模块列表路由同理），
  返回 `{ ok: true, value: AnonymousDiagnosticsSummary }`——**只给计数、文件名与每模块
  `{ id, name, ok, itemCount, hasError }`**（`toAnonymousSummary()` 裁出来的）。
  **不给** selfCheck 的 `detail` 原文、**不给** span 记录（attributes / status.message /
  exception 文本）、不给告警原文、不给路由名、不给绝对路径。理由：匿名口不带凭据就能读，
  而 span 属性与 detail 里可能是用户输入（工具参数、异常文本）——独立检查 F3 之前这里
  返回的是完整快照（最后 20 条 span + detail 原文），和文档写的「只有计数与文件名」不符。
  **匿名口只报「有没有问题」，不报「内容是什么」。**
- **给模型的诊断工具**：`createDiagnosticsTool({ selfChecks, tracing })` →
  `{ name: 'harness_diagnostics', description, parameters, execute }`（宿主用
  `ctx.tool(...)` 之类注册）；拿到的是**完整快照**：selfCheck 条目与 detail、最后 N 条 span
  （含 attributes）、告警原文、`absoluteFile`。`spanTail` 负数按 0 处理（schema 写了 minimum 0，
  运行时也兜住）。
- `readSpanTail(file, maxLines)` 读 span 文件尾部，给出 `lines / malformed / spans / routes /
  statusCodes / lastError`，诊断与 e2e 都用它。

#### 9.1 模块接线用的四个只加不改的面（K5b）

根行（`packages/dsh-harness`）用下面这些把模块接进诊断面；都是**新增**，不改既有 API 行为：

- **`skipItem(name, detail)` + `SelfCheckItem.skipped`**：这一项「这次不适用」（行没启用 /
  模块没接线），既不算过也不算失败。`selfCheckOf` 的 `ok` = 至少一条条目且**所有非 skipped
  条目**都 ok（空条目仍算失败；全 skipped 算通过）。`registry.run()` 的 `failures` 不列
  skipped 条目。
- **`registerHarnessSelfCheck(ctx, contributor)`**：模块行把自己的自检登记进根行 `harness`
  服务（`ctx.get('harness').registerSelfCheck`）。服务已就绪就立刻登记并返回注销函数；
  还没就绪就 `ctx.inject(['harness'], …)` 等；拿不到服务（测试桩 / 老宿主）静默跳过、
  **不抛错**（自检登记失败不许把模块本身带崩）。
- **匿名摘要的 `itemNames`**：`toAnonymousSummary(snapshot, { itemNames: true })` 与
  `createDiagnosticsRoute({ …, itemNames: true })` 让匿名响应带上每模块的
  **检查项名 + ok（+ skipped）**——名字是代码常量，不是运行数据；`detail` 永远不进匿名响应。
  默认 `false`（只给计数），既有行为不变。
- **`moduleTracer(ctx, moduleId)` + `lazyNodeRoute(resolveTracer, options, handler)`**：模块行
  从根行取 tracer，**每次请求现读**（模块行 apply 可能早于根行提供 `harness`）。拿不到
  tracer 就裸跑 handler——埋点只记账，不影响功能。

## 为什么内核不直接写 `ctx.get('loader')`、也不依赖 `libs/dsh-api`

1. `libs/dsh-api` 的接口清单由 `scripts/inventory.mjs` 扫 `libs/**` 生成，而清单文件
   `libs/dsh-api/api-inventory.json` 不在 K4 地界（只许改 `libs/kernel/**`）。内核里出现
   `ctx.get('loader')` 会让 `dsh-api:inventory:check` 变红；所以 loader 由宿主模块传进来
   （宿主写 `ctx.get('loader')`，M2 的模块源码自然进清单）。
2. 给 `libs/kernel/package.json` 加 `@dsh-harness/dsh-api: workspace:*` 会要求改
   `pnpm-lock.yaml`（K4 禁止；实测 `pnpm install --frozen-lockfile` 报
   `no importers["libs/kernel"] entry`）。内核的公开类型是结构化的，宿主可直接传 DSH 对象。

## 验证

```sh
pnpm -s nx run kernel:verify          # 只跑本包：tsc && node --test libs/kernel/test/*.test.ts（inputs = 本包 + tsconfig）
pnpm -s nx run kernel:typecheck
pnpm -s nx run kernel:test
pnpm -s nx run workspace-tools:tracer # 全仓「不许注册全局 tracer」门禁（根 verify / agent:verify 里跑；输入仍是全仓）
pnpm -s nx run kernel:e2e             # 真起隔离 DSH（端口 13188）跑端到端验证，约 20 秒
pnpm exec eslint libs                 # 类型感知规则（no-floating-promises 等）
pnpm -s nx run workspace-tools:boundaries
pnpm -s nx run workspace-tools:dsh-compat
pnpm -s nx run workspace-tools:deps
```

**`kernel:e2e` 是手动门禁，不在 `verify` / 根 `verify` / `agent:verify` 里**（独立检查 F7）：
它要真起一个 DSH 进程，需要本机 DSH 安装（`/home/xirizhi/work/upstream/dsh/…/dsh/lib/bin.js`）
与一个监听端口，CI 上没有这两样。所以验收 2（真起 DSH）的那 23 条断言只能手动跑——
**改到 `tracing.ts` / `span-file.ts` / `diagnostics.ts` 的埋点与诊断路径时请手动跑一次**
`pnpm -s nx run kernel:e2e`（约 20 秒），别只跑 `kernel:verify`。

三个东西都可以用环境变量覆盖（默认值就是上面那个）：
`K5_DSH_BIN`（DSH 的 `bin.js`）、`K5_E2E_PORT`（默认 `13188`）、
`K5_E2E_ISO_ROOT`（默认 `/home/xirizhi/work/tmp/2026-12-23/iso-k5`）。
脚本自己无条件把 `DSH_HOME` 钉到 `<ISO_ROOT>/home`（并让子进程回报它实际拿到的值）、
端口被占就拒绝运行（exit 3）、结束前杀进程并核对端口已释放。

### 依赖为什么钉死 `@opentelemetry/api@1.9.1`

DSH 0.3.0-rc.1 自带的就是 `@opentelemetry/api@1.9.1` + `sdk-trace@2.11.0`。V5 实测：
两份 `api` 是**两个模块实例**但共享同一个全局注册表，且 `registerGlobal` 要求版本**严格相等**
——版本不同时后来者静默失败（返回 `false`）。我们不注册全局，所以本来不受影响；但一旦有人
以后想复用宿主那份全局，版本漂移就会变成一个「什么都没发生」的坑，所以这里钉死同版本。

`tsconfig.json` 继承根 `tsconfig.harness.json`（`strict` + `noUncheckedIndexedAccess` +
`exactOptionalPropertyTypes` + `verbatimModuleSyntax` + `isolatedModules` + `noEmit`），
只加 `rootDir: "."`、`types: ["node"]`、`allowImportingTsExtensions: true`，没有放宽。
