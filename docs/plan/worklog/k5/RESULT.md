# K5 · RESULT（埋点与自检，OpenTelemetry）

## 一句话

在 `libs/kernel` 上加完了任务书要的五件事：容器级单例 tracer + **带大小上限与轮转**的文件导出器、
路由与工具的自动埋点、每个模块一个 `selfCheck()`（kernel 汇总成匿名诊断路由 + 给模型的诊断工具）、
一条 CI 门禁（源码里出现「注册全局 tracer」就红）。
V5 的六条硬要求全部照做：不注册全局 / 容器级单例由根行关 / `shutdown()` 必须 await /
队列满不静默丢（**自己的背包计数 + 告警**，不走默认 no-op 的 diag）/ 文件有上限与轮转 /
时间戳不四舍五入到毫秒。
`kernel:verify` 94 条测试全绿（原 51 条一条没少），`kernel:e2e` 在真实隔离 DSH 里 20/20。
八包 verify 仍 902/0/0，selftest 5/5，dsh-compat / deps / boundaries / agent:verify 全 0。
代码提交 `ae3d519`（工作树 `wp/k5`，基线 `43c4239`）。

## 文件清单

```
libs/kernel/
  src/
    span-file.ts     span → 一行 JSON（纳秒时间戳）+ 单文件上限 + 轮转 + 单行瘦身
                     + FileSpanExporter / NoopSpanExporter
    tracing.ts       容器级单例 TracerProvider（不注册全局）+ 自建有界批处理（丢包计数/告警）
                     + wrapFetchRoute / wrapNodeRoute / wrapTool + acquireTracer 租约 + shutdownTracing
    self-check.ts    selfCheck() 形状、注册表（抛错/超时 fail-soft、空自检不算过、注销幂等）
    diagnostics.ts   readSpanTail + createTracingSelfCheck(9 条) + 匿名诊断路由 + harness_diagnostics 工具
    index.ts / host.ts / browser.ts   三个入口（browser 只加自检类型，仍不含 node 内置模块）
  scripts/
    check-no-global-tracer.mjs   CI 门禁（setGlobalTracerProvider / provider.register( / registerGlobal）
  test/
    span-file.test.ts(9) / tracing.test.ts(13) / self-check.test.ts(9) / diagnostics.test.ts(7)
    no-global-tracer.test.ts(5)                       ← 门禁自己的红/绿用例
    fixtures/no-global-tracer/{good,bad}/…            ← 门禁的好样例与三种坏样例
    e2e/plugin/{package.json,cordis.patch.yml,index.js}  ← 最小 DSH 插件（直接 import 工作树内核 .ts）
    e2e/run-dsh.mjs                                  ← 隔离 DSH 端到端验证（20 条断言）
  package.json       + @opentelemetry/api@1.9.1 + @opentelemetry/sdk-trace@2.11.0
  project.json       + guard / e2e target；verify 里串上门禁
  README.md          新增 §7 span 落盘 / §8 埋点 / §9 自检与诊断 + 依赖为什么钉死
pnpm-lock.yaml       新增 libs/kernel importer（+ pnpm 自动补的 packages/dsh-harness 空 importer，见 BLOCKED）
docs/plan/worklog/k5/{PROGRESS,BLOCKED,RESULT}.md
```

## 验收逐项（命令 + 输出）

### 1. `pnpm -s nx run kernel:verify` 退出码 0，测试数 > 0、0 失败 0 跳过

```
$ cd /home/xirizhi/work/worktrees/dsh-plugins/k5
$ pnpm -s nx run kernel:verify --skip-nx-cache
> tsc -p libs/kernel/tsconfig.json && node libs/kernel/scripts/check-no-global-tracer.mjs && node --test libs/kernel/test/*.test.ts
check-no-global-tracer: OK（扫了 1525 个源文件，0 处禁词：不注册全局 tracer）
ℹ tests 94
ℹ suites 0
ℹ pass 94
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
 NX   Successfully ran target verify for project kernel and 5 tasks it depends on
$ echo $?
0
```

测试数 **51 → 94**（原有 51 条一条没删、没 skip、没放宽）。分文件：

```
$ node --test libs/kernel/test/*.test.ts
ℹ tests 94   ℹ pass 94   ℹ fail 0   ℹ skipped 0
```

### 2. 真起 DSH 的验证（隔离 DSH，端口 13188）

照 M0 的 V5 做法：隔离 `DSH_HOME`、`dsh plugin --profile web add <最小插件>`、起 `web`、用入口 URL
换 cookie、再打路由。插件 `libs/kernel/test/e2e/plugin/index.js` **直接 import 工作树的
内核 `.ts`**（`new URL('../../../src/tracing.ts', import.meta.url)`），所以验的是内核本体不是副本。

```
$ pnpm -s nx run kernel:e2e --skip-nx-cache
  装插件：/home/xirizhi/work/worktrees/dsh-plugins/k5/libs/kernel/test/e2e/plugin
PASS [0a] DSH 进程自己的 DSH_HOME 是隔离目录（读 /proc/<pid>/environ）
PASS [1a] 不带 cookie 也能读到诊断入口（auth: anonymous，浏览器可读）
PASS [1b] 埋点路由不带 cookie 是 401（connection 通道本来就在 owner 闸后）
PASS [2a] ping ×3 都是 200
PASS [2b] span 文件里有 3 条 http /api/k5/ping，路由名/方法/状态码/耗时都在
PASS [3a] boom 路由回 500（异常被路由层 catch 住，没穿透框架）
PASS [3b] boom 之后 DSH 还活着（再打 ping 得 200）
PASS [3c] boom 的 span 状态是 ERROR(2) 且带 exception 事件与 500 属性
PASS [4a] 工具调用成功与失败都被包住（返回值 42 / failed=true）
PASS [4b] span 文件里 tool double（ok=true）与 tool explode（ok=false）各一条
PASS [5a] mode 报表里全局 provider 是 ProxyTracerProvider、全局 span 不录制
PASS [5b] 导出器只有文件一种，没有丢 span、没有导出失败、还没轮转过
PASS [6a] 诊断快照 ok=true，kernel 自检里有 tracer-not-global 且通过
PASS [7a] 采样窗口与请求真的重叠（抓到了 ESTAB 连接，证明采样器没失灵）
PASS [7b] 请求期间 DSH 进程没有任何非回环 TCP/UDP 对端
PASS [7c] 依赖树里只有 api/sdk-trace 这一类，没有任何 otlp / exporter 导出器包
PASS [7d] 内核与插件源码都不引用网络模块（node:http/https/net/tls/dgram）
PASS [8a] 停 DSH 后 span 条数不减少（shutdown 把队列刷干净了）
PASS [8b] 插件停用日志里有 shutdownTracing 的结果行（导出器已关）
PASS [8c] 端口 13188 已释放（ss -ltnp 里没有它）
PASS=20  FAIL=0
ss -ltnp | grep 13188：(空)
结论：全部通过（真实 DSH 进程里 kernel 埋点按预期工作，且没有注册全局、没有对外连接）
$ echo $?
0
```

关键几行的实际数值（同一次运行的 `PASS` 明细行原文，节选）：

```
PASS [0a] … /home/xirizhi/work/tmp/2026-12-23/iso-k5/home
PASS [2b] 3 条 · 状态码 200 · durationMicros=371 · startNs=1798012311800000000
PASS [3c] status={"code":2,"message":"k5: injected failure (boom route)"} · exception 事件 1 条
PASS [5a] globalProvider=ProxyTracerProvider · globalSpanRecording=false
PASS [5b] exporterKind=file · dropped=0 · exportErrors=0 · file=/home/xirizhi/work/tmp/2026-12-23/iso-k5/home/dsh-harness/spans.jsonl
PASS [6a] ok=true · modules=kernel,k5-e2e · spans.lines=7
PASS [7a] 采样 51 条，ESTAB 34 条
PASS [7b] 非回环对端 0 个
PASS [7c] @opentelemetry 包：api core resources sdk-trace semantic-conventions · 带 otlp/exporter 的 0 个
PASS [8a] 7 → 57 条（多出来的就是停用前还在队列里的），无坏行
PASS [8b] [k5] shutdownTracing done: exported=57 dropped=0
```

即任务书那三条：**请求路由 3 次 → 文件里 3 条 span**；**抛错路由 → span 状态 ERROR**；
**全程无对外网络连接**（`ss -tanup` 采样与 50 次 ping 重叠、自检抓到 34 条 ESTAB 证明采样器没失灵、
非回环对端 0 个；依赖树里没有 otlp/exporter；内核与插件源码都不引网络模块）；
**`trace.getTracerProvider()` 仍是 `ProxyTracerProvider`**、从全局拿的 span `isRecording() === false`。

### 3. 队列满不静默丢（队列设很小 + 导出器变慢）

两条测试，都是「丢了一条就 +1 计数 + 一条告警」：

```
$ node --test libs/kernel/test/tracing.test.ts
✔ 队列满不静默丢：队列 1 时同步打 50 条 span → droppedSpans > 0 且告警可查
✔ 队列满不静默丢（慢导出器版）：队列 4、每次导出 40ms，100 个 span → 丢 96 条且计数+告警都在
```

慢导出器版断言的是确定值：注入一个 `export()` 用 `setTimeout(…, 40)` 才回调的导出器
（`TracingOptions.exporter` 就是为这种验证留的口子），`maxQueueSize: 4` / `maxExportBatchSize: 4`，
同步打 100 条 span →

- `droppedSpans === 96`、`pendingSpans === 4`；
- `warnings` 里 `kind: 'queue-full'`、`count: 1`（第一条 drop 就报，不是攒着不说）；
- `forceFlush()` 之后 `exportedSpans === 4`，且 `exportedSpans + droppedSpans === 100`（一条不莫名消失）。

为什么不用 SDK 的 `BatchSpanProcessor` + `diag.setLogger`：**读源码 + 实测**发现队列满时它只调
`api_1.diag.warn('Dropped N spans because maxQueueSize reached')`，而 `diag` 默认是 no-op；
`diag.setLogger` 的实现本身是 `registerGlobal('diag', …)`——为了看丢包去写全局注册表，
和「不注册全局」这条硬规矩冲突。所以自建 `BoundedSpanProcessor`：计数在自己手里，
告警走可注入的 `onWarning`（默认 stderr），`stats().droppedSpans` 随时可查。
关掉之后再来的 span 另记 `droppedAfterShutdown` 并告警（V5 检查侧探测戊+ 那个「静默消失」的坑）。

### 4. 文件有上限（写超过上限后旧文件被轮转/截断，总量不无限涨）

```
$ node --test libs/kernel/test/span-file.test.ts
✔ RotatingFileWriter：超过单文件上限就轮转，总量有界，每行都是完整 JSON
✔ RotatingFileWriter：maxRotatedFiles=0 时直接清空重写，不留旧文件
✔ FileSpanExporter：导出条数 = span 条数，shutdown 幂等，关掉之后导出报错
✔ hrTimeToNanos / hrTimeToMs / hrTimeToMicros：保留纳秒，不四舍五入到毫秒
$ node --test libs/kernel/test/tracing.test.ts
✔ span 文件超过上限会轮转，总量不会无限涨
```

断言（`span-file.test.ts`）：`maxFileBytes: 400`、`maxRotatedFiles: 2`、写 40 行 →
`rotations > 0`；只留 `spans.jsonl` + `.1` + `.2`（`.3` 不存在）；总量 `≤ maxFileBytes × 3 + 最长一行`；
每一行都能 `JSON.parse`（不写半行）；`.1`/`.2` 之后继续写，总量仍在上界内。
`tracing.test.ts` 那条走真实 span：200 条 → `linesWritten ≥ 200`、`rotations > 0`、
当前文件 `≤ 2048` 字节、三份文件合计 `≤ 2048×3+4096`、最新的 span 一定在当前文件里。

时间戳那条是任务书点名的「别四舍五入到毫秒」：`hrTimeToMs([1700000000, 123456789])`
= `1700000000123.4568`（`Number.isInteger` 为 false，与 `Math.round` 的值不同）；
`spanToRecord` 的 `durationMs` = `0.000789`（不是 0）、`durationMicros` = 1、`startTimeUnixNano` = `'1700000000123456789'`。

### 5. 反向验证：把路由包装里的 span 结束去掉 → 测试必须红；还原 → 绿

```
##### 红：去掉 wrapFetchRoute 里的 span.end() #####
$ python …（只删掉 wrapFetchRoute 的 finally 里那一行 span.end()）
$ pnpm -s nx run kernel:verify --skip-nx-cache
✖ collectDiagnostics：自检 + tracer 现状 + span 尾巴，路径默认脱敏
✖ createDiagnosticsRoute：匿名 GET 返回 {ok,value}，不含绝对路径；非 GET 405；node 入口同源
✖ createDiagnosticsTool：给模型的诊断工具，返回摘要 + 绝对路径，可限制 span 条数
✖ wrapFetchRoute：3 次请求 → 文件里 3 条 span，路由名/方法/状态码都在
✖ wrapFetchRoute：抛错 → span 状态 ERROR + exception 事件，异常照旧抛出
ℹ tests 94
ℹ pass 89
ℹ fail 5
ℹ skipped 0
$ echo $?
1

##### 绿：还原之后 #####
$ cp /tmp/k5-tracing-final.bak libs/kernel/src/tracing.ts
$ pnpm -s nx run kernel:verify --skip-nx-cache
check-no-global-tracer: OK（扫了 1525 个源文件，0 处禁词：不注册全局 tracer）
ℹ tests 94
ℹ pass 94
ℹ fail 0
ℹ skipped 0
 NX   Successfully ran target verify for project kernel and 5 tasks it depends on
$ echo $?
0
```

另一条门禁也有自己的红：`no-global-tracer.test.ts` 的坏样例
（`trace.setGlobalTracerProvider(...)` / `provider.register()` / `registerGlobal(...)`，含 `.mjs`）
必须被门禁抓出来（退出码 1）、好样例必须过（退出码 0）、本仓库必须干净（退出码 0）：

```
$ node --test libs/kernel/test/no-global-tracer.test.ts
✔ check-no-global-tracer：好样例（自建 provider、不注册全局）通过
✔ check-no-global-tracer：坏样例三种写法都被抓出来（含 .mjs）
✔ check-no-global-tracer：注释里提到禁词不算违规（管的是代码）
✔ check-no-global-tracer：本仓库现在是干净的（CI 门禁本身就是这条断言）
✔ check-no-global-tracer：用法错误退出码 2，不静默当通过
```

### 6. 现有八个包 verify 退出码 0（≥ 902）；`workspace-tools:selftest` 5/5

```
$ pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects --outputStyle=static --skip-nx-cache
 NX   Successfully ran target verify for 8 projects and 12 tasks they depend on
$ echo $?
0

$ pnpm -s nx run workspace-tools:selftest --outputStyle=static --skip-nx-cache
selftest 全部通过：5/5 组
 NX   Successfully ran target selftest for project workspace-tools
$ echo $?
0

$ pnpm -s run agent:verify
  gate         workspace-tools:mobile-runtime  — exit=0 · 0.3s
  gate         contract-guard:verify  — exit=0 · 0.9s
  gate         nx-verify  — exit=0 · 8 个包 · 902 tests / 0 fail / 0 skip / 0 todo / 0 cancelled · 28.8s
  package      dsh-archify-projects  — tests=217 · 基线 217
  …（八个包的测试数全部与基线一致）
  baseline     tools/baseline/verify-baseline.json  — 每个包的测试数都与基线一致
$ echo $?
0
```

顺带跑过的其它门禁（都退出码 0）：

```
$ pnpm -s nx run workspace-tools:boundaries   → 0 errors（11 个存量为 warning，与基线一致）
$ pnpm -s nx run workspace-tools:dsh-compat   → Successfully ran target dsh-compat
$ pnpm -s nx run workspace-tools:deps         → Successfully ran target deps
$ pnpm exec eslint libs/kernel                → 0
```

（`boundaries` 一开始是红的：门禁的坏样例被我 `exclude` 出了 `tsconfig.json`，typescript-eslint 的
project service 找不到它们 → `Parsing error … was not found by the project service`。
改成**不排除**（坏样例本身是合法 TS，只是调了禁词）后 0 error。见 PROGRESS §途中卡过的事 2。）

### 7. 结束前杀掉 DSH 进程，`ss -ltnp | grep 13188` 为空

```
$ ss -ltnp | grep 13188 || echo '13188: 空'
13188: 空
```

`run-dsh.mjs` 自带这一步：结束时 SIGTERM 整个进程组、等退出、再核端口（`[8c]` 就是这条），
失败时以清理错误计入 `FAIL`。隔离目录 `/home/xirizhi/work/tmp/2026-12-23/iso-k5/{home,home-user}`
默认删除（`out/` 里留日志，便于复看；`--keep` 才全留）。

## 与任务书 / V5 不一致或需要知道的地方

1. **SDK 的 `BatchSpanProcessor` 我没用**，换成自建的 `BoundedSpanProcessor`（理由见验收 3）。
   `scheduledDelayMillis` / `maxExportBatchSize` / `maxQueueSize` 的语义照 SDK 抄，默认值
   （1000 / 64 / 2048）也照 V5 检查侧建议的量级。V5 那条「2.x 的 `BatchSpanProcessor` 构造签名是
   `(options)`」的坑因此不再适用，但**写在 README 里了**，免得以后谁换回去踩。
2. **单元测试覆盖不到的「导出器很慢」场景**：内置导出器是同步写文件，造不出「导出很慢」，
   所以 `TracingOptions.exporter` 留了一个注入口（**只给测试/验证用**，注释与 README 都写清楚了）。
3. **`durationMs` 精度**：一开始用 `endTimeMs - startTimeMs`（两个 1e12 量级浮点毫秒相减），
   789ns 会算成 0.000732ms；改成从 `span.duration` 这个 `HrTime` 直接算。
   另注：真实 span 的起止时间来自 `Date.now()`（毫秒输入），所以**亚毫秒只能靠 `duration` 那条路**；
   「不四舍五入到毫秒」的证据是用人造 `ReadableSpan`（纳秒彩数）做的确定性测试。
4. **自检 detail 里不要写绝对路径**：匿名诊断路由会把 `selfCheck` 的 `detail` 原样带出去。
   内核自己的 9 条只写文件名；第一版 fixture 写了绝对路径，被 e2e 的 `[1a]` 抓出来了。
5. **`packages/dsh-harness: {}` 那一节 lock 变更**不是我加的包，是 pnpm 给已存在但缺 importer 的包
   补的（见 `BLOCKED.md` §1）。
6. **端口 13188 一度被 K13 的返修试验占着**（见 `BLOCKED.md` §2）——不是 K5 的阻塞，报给主会话后已解决。

## 提交与工作树状态

```
$ git log --oneline -1
ae3d519 feat(K5): libs/kernel 埋点与自检（OpenTelemetry，不注册全局）

$ git status --porcelain | wc -l
0
```

改动全部落在 `libs/kernel/**`（含 `package.json` / `project.json` / `tsconfig.json` / `README.md`）、
`pnpm-lock.yaml`、`docs/plan/worklog/k5/**`；根 `package.json`、`nx.json`、`tsconfig.*`、
`eslint.config.mjs`、`tools/**` 一个字没动。

## 复跑

```sh
cd /home/xirizhi/work/worktrees/dsh-plugins/k5
pnpm install --frozen-lockfile
pnpm -s nx run kernel:verify          # 94 条 + 门禁
pnpm -s nx run kernel:e2e             # 真起隔离 DSH（端口 13188，约 20 秒）
pnpm -s nx run workspace-tools:selftest
pnpm -s nx run-many -t verify -p dsh-cockpit,dsh-leftpanel,dsh-design-system,dsh-context-domains,dsh-horon,dsh-plugin-updater,dsh-credentials-vaultwarden,dsh-archify-projects
pnpm -s run agent:verify
```
