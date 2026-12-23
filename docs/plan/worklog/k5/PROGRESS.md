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
| 8 | 单测：`test/span-file.test.ts`(9) / `tracing.test.ts`(12) / `self-check.test.ts`(9) / `diagnostics.test.ts`(7) / `no-global-tracer.test.ts`(5) → kernel 测试 51 → **93** | 完成 |
| 9 | CI 门禁 `libs/kernel/scripts/check-no-global-tracer.mjs`（禁 `setGlobalTracerProvider` / `provider.register(` / `registerGlobal`；注释行不算；自带好/坏样例），挂进 `kernel:verify`，另开 `kernel:guard` target | 完成 |
| 10 | 端到端：`libs/kernel/test/e2e/plugin/`（最小 DSH 插件，直接 import 工作树内核 `.ts`）+ `run-dsh.mjs`（隔离 `DSH_HOME`、端口 13188、20 条断言）→ `kernel:e2e` target | 完成（20/20） |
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
