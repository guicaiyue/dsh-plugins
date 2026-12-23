**要加限定条件**：K5 的七条验收我独立重跑全部成立（`kernel:verify` 94/0/0 + 门禁 1525 文件 0 禁词；e2e 在我自己的 13200/隔离目录上 20 PASS；队列丢包计数与告警、文件总量有界、自检 fail-soft、两条换断点反向验证红→绿、八包 verify / eslint / inventory 仍过），但产物有 **2 处真实缺陷**、**2 处与文档不符或未设防的事实**，外加若干低危小项，需要主会话决定是否返修或写进规矩：

- **F1（真缺陷，中）** `acquireTracer()` 租约全部 `release()` 后 provider 被关，但单例仍留在表里；再 `acquireTracer()` 拿到的是**已关闭**的 service，之后的 span 不落盘（只记 `droppedAfterShutdown` + 一条告警，调用方无异常）。
- **F2（真缺陷，低-中）** span **写盘失败**（EACCES/ENOSPC）被 `RotatingFileWriter.appendLine` 吞掉：`exportedSpans` 照常 +1、`exportErrors`/告警都是 0，`writer.failed` 没有任何出口（`TracingStats` 里看不到）——与「丢包不静默」的口径不一致。
- **F3（文档不符 / 匿名暴露面，中）** 匿名 `GET /api/harness/diagnostics` 实际返回**最后 20 条完整 span 记录**（attributes、status.message、exception 文本）与各模块 selfCheck 的 `detail` 原文；README §9 / `diagnostics.ts` 头注释 / RESULT 说「只有计数与文件名」。绝对路径确实不出现（kernel 自己的字段都脱敏），但任意工具参数/异常文本会匿名出去。
- **F4（未设防，中）** `shutdownTracing()` 是公开导出、没有任何闸；任意一行在 cleanup 里调它就会关掉共享 provider，另一行（即便持有租约）之后的 span 静默丢失（实测 `droppedAfterShutdown=1`、文件 0 行）。「只有根行能调」只是注释约定。

检查对象：`wp/k5` 工作树 `/home/xirizhi/work/worktrees/dsh-plugins/k5`，开发提交 `ae3d519`（文档 `d26951d`，基线 `43c4239`）。
复跑脚本：`docs/plan/checks/k5/check/run-check.sh`（探测脚本在同目录，原始输出在 `check/logs/`；全部临时文件在 `/home/xirizhi/work/tmp/2026-12-23/chk-k5`，结束清掉）。
我没有改开发文件一个字节；要改着试的都在 `chk-k5/verify-copy/`（`cp -a libs/kernel` 的副本，`node_modules` 软链到工作树）里做。检查期间工作树里只多了本检查自己的 `docs/plan/checks/k5/**`；提交后 `git status --porcelain` 为 0。

---

## 1. 读脚本找假检查

- `libs/kernel/scripts/check-no-global-tracer.mjs`：**不是假检查**。真遍历目录、逐行匹配三个禁词，命中退出 1、用法错误退出 2（不是 0）；没有 `|| true`、没有只看文件存在。注释行（`//` `*` `/*` `#` 开头）跳过。它是**纯文本逐行**扫描，所以有 F5 的两类漏检和一类误报（下面实测）。
- `libs/kernel/test/no-global-tracer.test.ts`：5 条都 `spawnSync` 真跑脚本，断言退出码 + stderr 里的 `file:line`；「本仓库干净」这条也是真跑全仓扫描，不是 `assert.ok(true)`。
- `libs/kernel/test/e2e/run-dsh.mjs`：**不是假检查**。真 `dsh plugin add` + 真起 `dsh web` + 真发 HTTP 请求 + 真读 span 文件 + 真 `ss` 采样；每条断言失败计入 `FAIL` 并让退出码变 1；清理失败也计 `FAIL`。只有 `sampler.kill`/`process.kill` 的「already gone」被吞（合理）。两处偏弱但不放水：
  - `[7d]` 只扫 3 个硬编码文件（`tracing.ts`、`span-file.ts`、插件 `index.js`），描述写的是「内核与插件源码」——我另扫了 `libs/kernel/src` 全部文件，确实没有任何 `node:http/https/net/tls/dgram` 引用（见 §3.8），结论成立但检查面比描述窄。
  - `[5b]` 断言 `rotations === 0` 依赖「这时候还没写满 4 MiB」，是时序脆弱不是假断言。
- 单测 43 条：**没有** `skip`/`todo`/`only`，没有 `assert.ok(true)`/`assert.ok(1)`，没有 `|| true`（`grep` 命中 0，见 `check/run-check.sh` 第 12 步）。绝大多数调真实函数并断言返回值/文件内容/退出码；只有 `okItem/failItem/item`、`spanFileLabel` 这类纯构造器/纯函数断言偏常量，但那是被测 API 本身。
- `libs/kernel/project.json`：`verify` 是 `tsc && check-no-global-tracer && node --test test/*.test.ts`，三段用 `&&` 串，门禁非 0 会让 verify 非 0（副本实测见 §3.6）。`e2e` 是单独 target，`cache: false`，**不在 verify 里**（F7）。

## 2. 对照 K5 任务书验收

| 验收 | 开发证据够不够 | 我的复核 |
| --- | --- | --- |
| 1. `kernel:verify` 退出码 0，测试 > 0、0 失败 0 跳过 | 够 | 我重跑：`check-no-global-tracer: OK（扫了 1525 个源文件，0 处禁词）`（本检查新增 3 个 `.mjs` 探测脚本后是 1528）、`tests 94 / pass 94 / fail 0 / skipped 0`、exit 0。 |
| 2. 真起 DSH：3 次路由 3 条 span；抛错路由 ERROR；无对外连接；全局仍是空实现 | 够，但我用自己的端口/隔离目录复跑 | 13200 上 20 PASS / 0 FAIL（§3.5）。全局 `ProxyTracerProvider`、`isRecording=false`、全局注册表 symbol 始终 `undefined`（§3.1）。 |
| 3. 队列满不静默丢（计数或诊断） | 够 | 复跑：队列 4 / 导出 40ms / 100 条 → `dropped=96`、`warnings=[queue-full(count=1)]`、`exported+dropped=100`；关闭后 2 条 → `droppedAfterShutdown=2` 且有 `after-shutdown` 告警（§3.2）。 |
| 4. 文件有上限，写超后轮转/截断、总量不无限涨 | 够 | 5000 行 / 上限 4096 / 保留 3：`rotations=833`，四份文件合计 13460 ≤ 上界 17408，0 坏行；真实 provider 3000 条 span / 2048 字节：磁盘 5157 ≤ 8192（§3.3）。 |
| 5. 反向验证：去掉路由包装里的 span 结束 → 测试红；还原绿 | 够（删 finally 的做法） | 我**换了断点**重做两条：dropped 计数不增 → 3 条红；不轮转 → 3 条红；都还原到 20/20、22/22 绿（§3.7）。 |
| 6. 八包 verify 0（≥902）；selftest 5/5 | 主会话已重跑；我复跑八包 | 八包 verify exit 0（§3.8）；`workspace-tools:selftest` 未重复（主会话与开发都跑过，与 K5 改动无交集）。 |
| 7. 结束前杀 DSH，`ss -ltnp \| grep 13188` 为空 | 够 | 我的 e2e 跑完 `ss -ltnp \| grep 13200` 为空、无 `chk-k5` 进程；脚本自带的 `[8c]` 也验端口（§3.5）。 |

## 3. 重点探测逐条结论

### 3.1 「不注册全局」是否真成立 —— 成立

读 `tracing.ts`：provider 是 `new TracerProvider({ spanProcessors: [processor] })`（`tracing.ts:455`），全文件没有 `setGlobalTracerProvider` / `provider.register(` / `registerGlobal` / `diag.setLogger` / `context.setGlobalContextManager`；`tracer()` 走 `provider.getTracer()`（实例方法，不碰全局）。SDK 侧：`@opentelemetry/sdk-trace@2.11.0` 的 `TracerProvider` 构造函数只装配 `MultiSpanProcessor`/sampler/resource，**没有**任何 `registerGlobal`；而且 2.11 的 `TracerProvider.prototype` 上根本没有 `register` 方法（`constructor, getTracer, forceFlush, shutdown`），所以「构造了 provider 就偷偷注册」这条路径在装的两个包上不存在（`sdk-trace/build/src` 里 grep `registerGlobal(`/`setGlobalTracerProvider(` 为空；只有 `@opentelemetry/api` 自己定义这些函数）。

实测（`check/logs/tracing-probe.log`）：

```
创建前 全局注册表: (未注册：undefined)
全局 provider: ProxyTracerProvider
我们 span isRecording=true；从全局拿的 span isRecording=false
创建并使用 provider 之后 全局 provider: ProxyTracerProvider
创建并使用 provider 之后 全局注册表: (未注册：undefined)
SDK TracerProvider.prototype.register 存在？ undefined
shutdown 后 全局 provider: ProxyTracerProvider / 注册表: (未注册：undefined)
```

e2e 里同样：`globalProvider=ProxyTracerProvider · globalSpanRecording=false`（`[5a]`）。**结论：不注册全局成立。**

### 3.2 有界队列丢包、shutdown、租约 —— 计数/告警/幂等都成立，但租约有一个真缺陷（F1），shutdownTracing 无闸（F4）

`BoundedSpanProcessor` 没有用 SDK 的 `BatchSpanProcessor`，不碰 `diag`（`diag.setLogger` 会 `registerGlobal('diag', …)`，与第 1 条冲突），丢一条就 `dropped += 1` 并在第一条 drop 时告警；`stats().droppedSpans` 与 `warnings` 都可查（不是 0 提示）。`shutdown()` 返回同一个 Promise（幂等）、`await` 之后队列刷完、关闭后再来的 span 记 `droppedAfterShutdown` 并告警。租约的基本语义也对：两个租约 → 释放一个不关、另一个还能写；释放到 0 才关；重复 `release()` 幂等。

```
===== 2. 有界队列：丢包计数与告警 =====
100 条 span / 队列 4 / 导出 40ms → dropped=96 pending=4 告警=[{"kind":"queue-full","count":1}]
shutdown() 返回 Promise：true；closed=true
shutdown 幂等（同一 Promise）：true
关闭后再来 2 条 → droppedAfterShutdown=2 告警 kinds=["queue-full","queue-full","after-shutdown"]
exported=4 + dropped=96 = 100（进来的 100）

===== 3. acquireTracer 引用计数租约 =====
两个租约同一个 service：true；refs=2
release(a) 之后 closed=false（应为 false）
另一个租约还能写 span：文件行数=1（应为 1）
release(b) 之后 closed=true（应为 true）；refs=0
重复 release 幂等：refs=0
全部释放后再 acquire：同一实例=true，closed=true（期望 false / 新实例）
新租约写 span → droppedAfterShutdown=1，文件行数=1
```

**F1 复现**就在最后两行：`release()` 把 `refs` 减到 0 后只调 `service.shutdown()`（`tracing.ts:549-554`），**没有把 state 从 `services` 表里删掉**；`getTracerService()`（`tracing.ts:521-528`）看到表里有就直接返回这个已关闭实例。之后 `acquireTracer()` 拿到死 service，`tracer.startSpan().end()` 不落盘、不抛错，只把 `droppedAfterShutdown` +1、发一条 `after-shutdown` 告警。这正好命中开发自己写的前提（DSH 热改 profile 约 2.1s 生效、会调 cleanup）：全部行停掉后 provider 被关，新行再起来就写不进 span。`shutdownTracing()` 有清表（`tracing.ts:563-566`）所以测试/根行路径没问题，租约路径漏了。现有测试只验「释放一个不关、释放到底才关」，没验「释放到底后再 acquire」。

**F4 复现**（同一份日志）：

```
===== 4. 任意一行调用 shutdownTracing() =====
shutdownTracing 后 lease.service.closed=true（租约还握着，但已被关）
那一行继续写 span → droppedAfterShutdown=1，文件行数=0
之后 getTracerService 拿到新实例：true（同一文件的单例被重建）
```

`shutdownTracing()` 从 `index.ts` 公开导出（`tracing.ts:563`），没有 refs 检查、没有根行令牌；`TracerService.shutdown` 也是公开方法。README 和注释写「只有根行/测试可以调」，但代码不设防——某一行按「我自己 cleanup」的直觉调它，另一行（即便持有租约）的 span 就静默丢了。这是 V5 检查侧探测戊+ 那个坑换了个入口。

### 3.3 文件上限 / 轮转 / 完整 JSON / 时间戳 —— 成立

- 上限与轮转：`appendLine` 在「当前大小 + 本行 > maxFileBytes 且当前文件非空」时先轮转（删最老、后移、当前→`.1`），单行超上限时允许超一行但绝不写半行；`maxRotatedFiles=0` 直接清空。实测 5000 行 / 4096 字节 / 保留 3：`rotations=833`、当前 1346 字节、四份合计 13460 ≤ 上界 17408、`.4` 不存在、落盘 20 行全部可 `JSON.parse`（0 坏行）；走真实 provider 的 3000 条 span / 2048 字节：`exported=3000 dropped=0 rotations=999`、磁盘 5157 ≤ 8192。
- 时间戳：`startTimeUnixNano` 是 `HrTime` 的精确十进制字符串（`hrTimeToNanos` 用 BigInt），`hrTimeToMs` 是浮点不做 `Math.round`；人造 789ns span：`durationMs=0.000789`、`durationMicros=1`、`startTimeUnixNano='1700000000123456789'`（span-file 测试实测）。**要说明的一点（不是缺陷）**：真实 span 的 `startTime` 来自 SDK 的 `Date.now()`（`sdk-trace/build/src/Span.js:50` + `millisToHrTime`），所以真机样本的纳秒尾数都是毫秒的整数倍（`1798013438402000000`、`1798013438403000000`…）；亚毫秒只在 `duration`/`durationMicros` 里（实测 `799, 52, 37, 42, 32`，非 0）。开发在 RESULT §「与任务书不一致」第 3 条已经如实写了这一点，内核没有把纳秒四舍五入掉，是 SDK 的起止时间本身只有毫秒输入。`endTimeUnixNano - startTimeUnixNano` 与 `durationMicros*1000` 自洽（tracing 测试断言）。

### 3.4 自检与诊断 —— fail-soft 成立；匿名路由的内容比文档说的多（F3）

- `selfCheck`：抛错 → 该模块 `ok:false, error:'自检抛错…'`；卡住 → 150ms 超时 `error:'kernel: 自检 hangs 超过 150ms 没有返回'`；空 items → `ok:false` + failure「自检没有给出任何条目」；形状不合法 → `error:'…must have an items array'`；坏条目被降级为失败条目；其它模块照常汇总。实测（`check/logs/diagnostics-probe.log`）：

```
耗时 151ms；整体 ok=false（应为 false）
  throws: ok=false error=自检抛错（check 侧注入） items=0
  hangs: ok=false error=kernel: 自检 hangs 超过 150ms 没有返回 items=0
  empty: ok=false error=- items=0
  badshape: ok=false error=kernel: selfCheck() result must have an items array items=0
  baditem: ok=false error=- items=2
  good: ok=true error=- items=1
```

- 一个边角（F10，低危）：`withTimeout` 的定时器 `timer.unref?.()`（`self-check.ts:117`）。在 DSH 的 HTTP 进程里事件循环有别的 handle，超时正常生效；但纯脚本里若只有一条卡住的自检、没有别的 handle，Node 会直接以退出码 13 结束（我第一版探测就撞到了，加了 keepAlive 才拿到上面的 151ms 结果）。不影响宿主内行为，记一笔。
- 路由 vs 工具的差别**只有** `absoluteFile` 一项，这点属实；但**两者都带 `spans.spans`（最后 20 条完整记录）和 selfCheck `detail` 原文**。实测把用户输入放进工具属性/异常文本，再匿名 `GET`：

```
route.auth=anonymous；状态码=200；body 字节=3623
body 里出现绝对路径 /tmp/chk-k5-diag-N07Gg0：false（开发者声称不暴露绝对路径）
body 里出现 span 属性里的秘密串 TOPSECRET-USER-INPUT-9f3a：true
value 的顶层键：ok, generatedAt, selfChecks, tracing, spans
value.spans 的键：fileLabel, dirLabel, present, bytes, lines, malformed, spans, routes, statusCodes, lastError
value.spans.spans 条数=2；第一条 name=tool search
第一条 span 的 attributes={"harness.tool.name":"search","harness.tool.args":"query=TOPSECRET-USER-INPUT-9f3a","harness.tool.ok":true}
value.spans.lastError={"name":"tool rename","message":"rename failed for TOPSECRET-USER-INPUT-9f3a"}
自检 detail 是否原样带出（含绝对路径）：true
工具路由差别：route 有 absoluteFile？false；tool 有 absoluteFile？true
```

  也就是说：**绝对路径**确实只给工具；但**任意属性值/异常文本/模块 detail** 都匿名出去了。kernel 自己的 9 条自检只写 `fileLabel`/`dirLabel`，e2e 的 `[1a]` 也只断言「不含隔离目录绝对路径」——所以开发没发现。README 第 235 行、`diagnostics.ts:6-9` 头注释、RESULT 都写「只报计数与短名」「快照里只有计数与文件名，没有绝对路径」，与实现不符。DSH 默认只绑回环，但本仓库有 tunnel/移动端，匿名口的暴露面值得写清或裁剪（例如匿名路由只给 `lines/routes/statusCodes/lastError`，`spans` 只给工具）。
- 工具输入/输出形状：`name='harness_diagnostics'`、`parameters={type:'object', properties:{spanTail:{type:'integer',minimum:0}}, additionalProperties:false}`；`execute()` 返回 `{ok, summary, snapshot}`，`spanTail:1` 只回 1 条、`lines` 仍是总数。错误路径：没有 try/catch（`collectDiagnostics` 内部 fail-soft，正常不抛）；`spanTail:-5` 被 `Math.trunc` 后当 `-5` 传给 `readSpanTail`，而 `readSpanTail` 的 `maxLines > 0 ? … : allLines` 把负数当「读全部」而不是钳到 0（F9，低危，schema 已写 minimum 0，运行时没校验）；`NaN` 被忽略回落默认 20。

### 3.5 e2e 自己重跑（13200 / chk-k5 隔离目录）—— 20 PASS / 0 FAIL

做法：把开发脚本**复制**到 `chk-k5/e2e/run-dsh.mjs`，只改 4 个常量（`WORKTREE_ROOT` 指回 k5 工作树、`PLUGIN_DIR` 指回工作树插件、`ISO_ROOT=/home/xirizhi/work/tmp/2026-12-23/chk-k5/iso`、`PORT=13200`），工作树文件没动。开头 `DSH_HOME` 由脚本钉到隔离目录。

```
PASS=20  FAIL=0
ss -ltnp | grep 13200：(空)
结论：全部通过（真实 DSH 进程里 kernel 埋点按预期工作，且没有注册全局、没有对外连接）
EXIT=0
```

关键行原文：`[0a]` DSH 进程 `/proc/<pid>/environ` 的 DSH_HOME 是隔离目录；`[1a]` 匿名诊断 200 且不含隔离目录绝对路径；`[2b]` 3 条、状态码 200、`durationMicros=324`、`startNs=1798013551594000000`；`[3c]` `status={"code":2,...}` + exception 1 条；`[5a]` `globalProvider=ProxyTracerProvider · globalSpanRecording=false`；`[7a]` 采样 51 条、ESTAB 34 条；`[7b]` 非回环对端 0；`[7c]` `@opentelemetry` 只有 api/core/resources/sdk-trace/semantic-conventions；`[8a]` 7 → 57 条无坏行；`[8b]` `[k5] shutdownTracing done: exported=57 dropped=0`；`[8c]` 端口空。

收尾核对（`check/run-check.sh` 第 13 步）：`ss -ltnp | grep 13200` 空；`pgrep -af 'bin\.js web .*--port 13200|run-dsh\.mjs'` 无；整轮 run-check（含 e2e）期间 `~/.dsh` 新增/修改 15 个文件——11 个是本检查会话自己的 session 存储（`sessions/…/session.v4.jsonl.zstd`、`storages/session_projcache/…`、`file-activity.json`，session id `70710e64-…` 就是本会话），另外 4 个是宿主 DSH 自己的状态文件（`storages/workspace.json`、`storages/aside_note.json`、`read-receipts.json`、`relay-device-credentials.json`）；**没有** `dsh-harness/` 或 `spans.jsonl`，也没有 profile 写入。e2e 的 DSH 进程用 `/proc/<pid>/environ` 证明 `DSH_HOME`/`HOME` 都是隔离目录（`[0a]`），且 `git status --porcelain` 里只有本检查自己新增的 `docs/plan/checks/k5/`（e2e 没改工作树）。

### 3.6 假检查与放宽 —— 门禁真会红；三种漏检写法（F5）

`kernel:verify` 链里 `check-no-global-tracer` 真会失败：在 `verify-copy`（`cp -a libs/kernel` + 两份 tsconfig + `node_modules` 软链，包结构与工作树一致）的 `libs/kernel/src/` 加一个合法 TS 文件调 `trace.setGlobalTracerProvider(provider)`：

```
tsc exit=0（坏样例是合法 TS）
注入后 guard exit=1（期望 1）
check-no-global-tracer: 失败——发现 1 处「注册全局 tracer」的写法
  libs/kernel/src/bad-global.ts:6  setGlobalTracerProvider
    注册全局 tracer provider（会让 DSH 自带那份也看见）
    trace.setGlobalTracerProvider(provider)
删掉后 guard exit=0（期望 0）
```

（verify 是 `tsc && guard && node --test`，guard 非 0 → verify 非 0。）门禁自己的好坏样例、`.mjs`、注释行跳过、`--root` 不存在退出 2 也都实测正常（`check/logs/guard-probe.log`）。

**F5（限制，非任务书违约）**：禁词是逐行字面匹配，所以这些等价写法抓不到（实测都 exit 0）：`const p = provider; p.register()`（别名）、`provider\n  .register()`（跨行）、`diag.setLogger(...)`（脚本头注释自己说它会 `registerGlobal('diag', …)`，却没进禁词表）、`context.setGlobalContextManager(...)`；反过来字符串字面量 `'setGlobalTracerProvider'` 会被误报（exit 1）。任务书只点名了三个禁词，所以这是「按字面完成」，但最容易手滑的 `diag.setLogger` 恰好没守——建议加进禁词表并在 README 写明「门禁只管字面，不是语义证明」。

### 3.7 反向验证（换断点重做）—— 红→绿

**A：让 `BoundedSpanProcessor` 的 dropped 计数不增**（`this.dropped += 1` → `+= 0`，副本里改）：

```
✖ createTracingSelfCheck：丢过 span 就是红的（丢包计数会进自检）
✖ 队列满不静默丢：队列 1 时同步打 50 条 span → droppedSpans > 0 且告警可查
✖ 队列满不静默丢（慢导出器版）：队列 4、每次导出 40ms，100 个 span → 丢 96 条且计数+告警都在
ℹ tests 20  ℹ pass 17  ℹ fail 3
--- 还原 ---
ℹ tests 20  ℹ pass 20  ℹ fail 0
```

**B：让 `RotatingFileWriter` 永不轮转**（`const rotated = …` → `false`）：

```
✖ RotatingFileWriter：超过单文件上限就轮转，总量有界，每行都是完整 JSON
✖ RotatingFileWriter：maxRotatedFiles=0 时直接清空重写，不留旧文件
✖ span 文件超过上限会轮转，总量不会无限涨
ℹ tests 22  ℹ pass 19  ℹ fail 3
--- 还原 ---
ℹ tests 22  ℹ pass 22  ℹ fail 0
```

两次都在 `chk-k5/verify-copy` 里改副本、还原用 `cp` 从工作树拷回，工作树没动。

### 3.8 回归与门禁范围 —— 51 条旧测试没动，94=51+43；e2e 没挂进任何总门禁（F7）

- 测试数逐文件：`atomic-json 9 / data-dir 5 / diagnostics 7 / http-auth 10 / http-types 5 / locale 6 / no-global-tracer 5 / package-files 6 / registry 10 / self-check 9 / span-file 9 / tracing 13` = **94**。K4 基线（`43c4239`）七个旧文件 `test()` 数 = 9+5+10+5+6+6+10 = **51**；`git diff --name-status 43c4239 ae3d519 -- libs/kernel/test` 里旧测试文件**没有任何 M/D**，全部是新增 `A`。新增 43 = 7+5+9+9+13。
- `pnpm -s nx run-many -t verify -p <八个旧包> --skip-nx-cache` → exit 0（38.2s）；`pnpm exec eslint libs` → exit 0；`pnpm -s nx run dsh-api:inventory:check --skip-nx-cache` → `inventory:check ok`（102 entries）。
- `libs/kernel/src` 全部文件的 `node:` 引用只有 `crypto/fs/fs/promises/os/path/url`（`grep -rn "from 'node:" libs/kernel/src/`），没有 `http/https/net/tls/dgram/dns`。
- `libs/kernel/src` 全部文件的 `node:` 引用只有 `crypto/fs/fs/promises/os/path/url`（`grep -rn "from 'node:" libs/kernel/src/`），没有 `http/https/net/tls/dgram/dns`。
- **F7**：`kernel:e2e` 不在 `kernel:verify`（`project.json` 里是独立 target，`cache:false`），也不在根 `pnpm verify`（`nx run-many -t verify` 只跑 verify target）或 `pnpm agent:verify`（scope = `tools/baseline/verify-baseline.json` 的 8 个包，kernel 不在其中；`nx show projects --with-target verify` 里却有 kernel，所以只有根 `pnpm verify` 会跑到 `kernel:verify`）。也就是说：**唯一证明验收 2 的 e2e 没有任何自动门禁在跑**，kernel 单测也不在 `agent:verify` 的默认范围。脚本还硬编码 `DSH_BIN=/home/xirizhi/work/upstream/dsh/...` 与固定端口，这是它没进 verify 的原因，但应在 README/任务书里写明，否则后面没人会跑它。

## 4. 问题清单

| 编号 | 严重度 | 位置 | 一句话 |
| --- | --- | --- | --- |
| F1 | 中（真缺陷） | `tracing.ts:521-528, 540-556` | 租约全部释放后 provider 已关但单例未清表；再 `acquireTracer()` 拿到已关闭实例，span 静默丢失（`droppedAfterShutdown` +1、文件不写） |
| F2 | 低-中（真缺陷） | `span-file.ts:324-336, 431-453`；`tracing.ts:464-500` | 写盘失败（EACCES/ENOSPC）被 `appendLine` 的 catch 吞掉：`exportedSpans` 照常 +1、`exportErrors=0`、告警 0；`writer.failed` 无出口 |
| F3 | 中（文档不符/暴露面） | `diagnostics.ts:59-110, 196-208, 228-237`；README:235 | 匿名诊断路由返回最后 20 条完整 span（attributes/status.message/exception）与 selfCheck detail 原文；文档称「只有计数与文件名」 |
| F4 | 中（未设防） | `tracing.ts:563-577`；`TracerService.shutdown` | `shutdownTracing()` 公开且无闸，任意一行可关共享 provider，别的行 span 静默丢 |
| F5 | 低（门禁限制） | `check-no-global-tracer.mjs:26-30, 129-135` | 逐行字面匹配：别名 `p.register()`、跨行 `provider\n.register(`、`diag.setLogger`、`context.setGlobalContextManager` 漏检；字符串字面量误报 |
| F6 | 低（文档） | `docs/plan/worklog/k5/PROGRESS.md` 第 8 步 | 写「tracing 12、总计 93」，实际 13 / 94（RESULT 与提交信息是 94） |
| F7 | 低（门禁范围） | `libs/kernel/project.json`；`tools/baseline/verify-baseline.json` | `kernel:e2e` 不在任何总门禁；`agent:verify` 默认范围不含 kernel；e2e 硬编码 DSH 路径/端口 |
| F8 | 信息 | `span-file.ts`；SDK `Span.js:50` | 真实 span 的 `startTime` 是毫秒精度（SDK 用 `Date.now()`），亚毫秒只在 duration；开发已在 RESULT 如实说明，不是内核 bug |
| F9 | 低 | `diagnostics.ts:289-293, 76` | `harness_diagnostics` 的 `spanTail:-5` 被当「读全部」而非钳到 0；schema 有 minimum 0 但运行时没校验 |
| F10 | 低 | `self-check.ts:111-129` | 超时定时器 `unref`：纯脚本里只有一条卡住的自检时 Node 以 13 退出，拿不到超时结果（宿主内无影响） |
| F11 | 低 | `tracing.ts:431-443` | 注入自定义 `exporter` 时仍会构造 `FileSpanExporter`（mkdir 真实数据目录）；`fileName: '..'` / `'.'` 被接受并解析到父目录/目录本身（`resolveFileName` 只拒 `/` `\` NUL） |
| F12 | 信息 | `tracing.ts:521-528` | 共享 service 配置「第一次调用生效」，后续调用传的 `enabled`/上限等被忽略（已文档化，但调用方不易察觉） |

## 5. 给主会话的建议（每条一句）

1. F1 应返修：`release()` 把 refs 减到 0 后先从 `services` 表删掉（或 `getTracerService` 发现 `closed` 就重建），并补一条「全部释放后再 acquire 还能写 span」的测试。
2. F2 应返修：`appendLine` 的写失败要进 `failedExports`/`exportErrors` 并发告警，别让 `exportedSpans` 把没写出去的算成成功。
3. F3 要么改文档（README/头注释/RESULT 说清匿名路由含最后 20 条 span 与 selfCheck detail），要么给匿名路由加裁剪（只留 counts/routes/statusCodes/lastError），别让「只有计数与文件名」成为错误契约。
4. F4 至少写进规矩并考虑加闸（例如 `shutdownTracing` 只在 `refs === 0` 时生效，或要求根行令牌），并在 README 明确「行只能用 `acquireTracer().release()`」。
5. 把 `diag.setLogger` / `context.setGlobalContextManager` 加进禁词表，并注明门禁是字面检查不是语义证明。
6. 决定 `kernel:e2e` 的归属：要么挂进 `agent:verify --all-projects` 或单独的 nightly/`verify:e2e`，要么在 README 写明「手动跑、需要本机 DSH 与固定端口」。
7. 后续模块接 `selfCheck` 时遵守「detail 不写绝对路径」（已由 e2e `[1a]` 守）；同时注意 F3 的匿名面。
8. 修 F1/F2 时把 `writer.failed`、`droppedAfterShutdown` 一并纳入 `TracingStats`/自检，别让「丢包不静默」只覆盖队列这一条路径。
