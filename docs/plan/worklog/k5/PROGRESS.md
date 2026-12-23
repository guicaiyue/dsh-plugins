# K5 · PROGRESS（埋点与自检，OpenTelemetry）

工作树 `/home/xirizhi/work/worktrees/dsh-plugins/k5`，分支 `wp/k5`（基线 `43c4239`）。
断了先看这里；细节与证据在 `RESULT.md`。

## 进度

| # | 步骤 | 状态 |
| --- | --- | --- |
| 0 | 读 `M1-RULES.md` / `K5.md` / `libs/kernel/*` / M0 V5 spike（`RESULT.md` + `CHECK.md` + `plugin/index.js` + `run-check.sh`）/ K13 `start-dsh.mjs` | 完成 |
| 1 | `pnpm install --frozen-lockfile`（工作树本来没有 `node_modules`） | 完成 |
| 2 | 读 otel 源码定性：`BatchSpanProcessor`（2.x `(options)` 签名）丢 span 只走 `diag.warn`，而 `diag.setLogger` 自己就是 `registerGlobal('diag', …)` | 完成（决定了「自建有界队列 + 自己计数」而不是接 diag） |
| 3 | `libs/kernel/src/span-file.ts`：纳秒时间戳 + 单文件上限 + 轮转 + 单行瘦身 + `FileSpanExporter` / `NoopSpanExporter` | 完成 |
| 4 | `libs/kernel/src/tracing.ts`：容器级单例 provider + 自建有界批处理（丢包计数/告警）+ `wrapFetchRoute` / `wrapNodeRoute` / `wrapTool` + `acquireTracer` 租约 + `shutdownTracing` | 完成 |
| 5 | `libs/kernel/src/self-check.ts`：`selfCheck()` 形状、注册表（超时/抛错 fail-soft、空自检不算过） | 完成 |
| 6 | `libs/kernel/src/diagnostics.ts`：`readSpanTail` + `createTracingSelfCheck`（9 条）+ 匿名诊断路由 + `harness_diagnostics` 工具 | 完成 |
| 7 | 三个入口（`index.ts` / `host.ts` / `browser.ts`）导出；`libs/kernel/package.json` 加 `@opentelemetry/api@1.9.1` + `@opentelemetry/sdk-trace@2.11.0`；`pnpm install` 更新锁文件 | 完成 |
| 8 | 单测：`test/span-file.test.ts`(9) / `tracing.test.ts`(13) / `self-check.test.ts`(9) / `diagnostics.test.ts`(7) / `no-global-tracer.test.ts`(5) → kernel 测试 51 → **94** | 完成 |
| 9 | CI 门禁 `libs/kernel/scripts/check-no-global-tracer.mjs`（禁 `setGlobalTracerProvider` / `provider.register(` / `registerGlobal`；自带好/坏样例），挂进 `kernel:verify`，另开 `kernel:guard` target。**第二轮改成 TypeScript AST 规则**（见下） | 完成 |
| 10 | 端到端：`libs/kernel/test/e2e/plugin/`（最小 DSH 插件，直接 import 工作树内核 `.ts`）+ `run-dsh.mjs`（隔离 `DSH_HOME`、端口 13188）→ `kernel:e2e` target。**第二轮补到 23 条断言**（含 F3 的匿名/owner 对照） | 完成（23/23） |
| 11 | 反向验证：去掉 `wrapFetchRoute` 的 `span.end()` → `kernel:verify` 红（93 条里 5 条失败、退出码 1）；还原 → 绿 | 完成 |
| 12 | 基线回归：八包 verify / selftest / dsh-compat / deps / agent:verify | 完成 |
| 13 | 工作记录 + 提交 | 完成 |

## 途中卡过的事（都已解决，记下来免得下次再踩）

1. **端口 13188 被别的包占了**：15:48 起 K13 的返修试验在 13188 上起了一个 DSH
   （`iso-k13-alt/home`）。按地界我没去杀它，先做了 README/记录，报给主会话后由主会话协调，
   之后重跑 e2e 一次通过。见 `BLOCKED.md`。
2. **`kernel:verify` 一开始红在 `workspace-tools:boundaries`**：门禁用例的 `bad/*.ts` 是故意写坏的，
   我把它们从 `libs/kernel/tsconfig.json` 的 `include` 里排除后，typescript-eslint 的 project service
   找不到它们 → `Parsing error … was not found by the project service`。改法：**不排除**，
   让坏样例也能通过 tsc（它们本身是合法 TS，只是调了禁词）→ boundaries 0 error。
3. **单测里的类型错**（tsc 只看 `node --test` 不会暴露）：`assert.rejects(() => handler(...))` 里
   handler 的返回类型是 `Response | Promise<Response>`（不是 `Promise`），要包一层 `async`；
   `createTracingSelfCheck(...)()` 的返回是 `SelfCheckResult | Promise<…>`，要 `await`。
4. **`durationMs` 精度**：一开始用 `endTimeMs - startTimeMs`（两个 1e12 量级浮点毫秒相减），
   789ns 被算成 0.000732ms。改成从 `span.duration` 这个 `HrTime` 直接算。
5. **e2e 里「span 还没落盘」的假红**：定时导出是 1s，断言要读文件之前得先 `forceFlush`
   （控制口 `/api/k5/mode` 就干这个，它自己不记 span）；另外停用日志要在 `SIGTERM` **之后**取。
6. **匿名诊断路由泄漏绝对路径**：第一版 fixture 的 `selfCheck` detail 里写了 `span 文件 <绝对路径>`，
   被 `[1a]` 抓出来（匿名路由原样带出去）。内核侧没问题，但这条提醒要写进 README：
   **自检 detail 不要写绝对路径**。

## 第二轮：独立检查退回后的返修（F1–F7）

合并 `refactor/harness`（含 K4 返修与基线 1014）之后，按 `docs/plan/checks/k5/CHECK.md` 的问题清单逐条修：

| 编号 | 改了什么 | 状态 |
| --- | --- | --- |
| F1 | `release()` 释放到 0 时**先从单例表删除**再关；`service.shutdown()` 关闭时也清表；`getTracerService()` 发现实例已 `closed` 就重建（三道保险）。补测试：acquire→release→acquire→写 span 必须落盘 | 修完 |
| F4 | `shutdownTracing()` / `service.shutdown()` 加闸：有活跃租约时返回 `false` + `shutdown-refused` 告警、provider 一动不动；`TracerService.shutdown()` 返回值改成 `Promise<boolean>` | 修完 |
| F3 | 匿名诊断路由改走 `toAnonymousSummary()`：**只给计数、文件名与每模块 `{id,name,ok,itemCount,hasError}`**；selfCheck detail、span 记录、告警原文、路由名一律不出去；完整内容只走 `harness_diagnostics` 工具（`collectDiagnostics()` 不变） | 修完 |
| F2 | `RotatingFileWriter.appendLine` 的写失败不再被吞（返回 `ok/error`）；导出器把「有行没写出去」算成导出失败（`exportErrors`/`failedLines` + `export-failed` 告警，`exportedSpans` 不加）；自检加 `tracer-no-write-failures` | 修完 |
| F5 | 门禁重写成 TypeScript AST 规则：覆盖 `setGlobalTracerProvider` / `registerGlobal` / `setGlobalContextManager` / `setGlobalPropagator` / `diag.setLogger` / provider 味接收者上的 `.register(`（别名、跨行、方括号都算），注释与字符串不报；坏样例补 5 个、好样例补「字符串里全是禁词」那个；`libs/kernel` 加 `typescript` devDependency | 修完 |
| F7 | e2e 的 DSH 路径 / 端口 / 隔离目录改成 `K5_DSH_BIN` / `K5_E2E_PORT` / `K5_E2E_ISO_ROOT` 可覆盖（默认值不变）；README 写明它是**手动门禁**、为什么不在 verify | 修完 |
| F9 | `readSpanTail()` 的负 `maxLines` 按 0 处理；工具输入的 `spanTail` 也 `Math.max(0, …)` | 修完 |
| F10 | 自检超时的定时器不再 `unref()`（纯脚本里 Node 会以 13 退出、拿不到超时结果）；补一条子进程回归测试 | 修完 |
| F11 | `fileName` 严格校验（`..` / `.` / 绝对路径 / 斜杠 / 控制字符 / 首尾空白一律 `TypeError`）；注入自定义导出器时不再构造 `FileSpanExporter`（不碰数据目录） | 修完 |
| F6 | 本文件 / RESULT 里的测试数写错（12/93 → 13/94） | 已改 |
| F8 | 真实 span 的 `startTime` 毫秒精度来自 SDK（`Date.now()`）——已在第一轮 RESULT 如实写，不改代码 | 保持 |
| F12 | 共享 service 配置「第一次调用生效」已在 README 写明，不改代码 | 保持 |

第二轮跑过的命令（全部退出码 0，红→绿演示除外）：

```
pnpm install --frozen-lockfile
pnpm -s nx run kernel:verify --skip-nx-cache      → 104 tests / 0 fail / 0 skip，门禁 OK
pnpm -s nx run kernel:e2e --skip-nx-cache         → PASS=23 FAIL=0
pnpm exec eslint libs                             → 0
pnpm -s nx run workspace-tools:boundaries          → 0 errors
pnpm -s run agent:verify                          → 见 RESULT 第二轮
pnpm -s nx run-many -t verify -p <八个旧包>         → 0
pnpm -s nx run workspace-tools:{dsh-compat,deps,selftest} → 0 / 0 / 5-5
```
