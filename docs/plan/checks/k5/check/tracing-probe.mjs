#!/usr/bin/env node
// K5 检查侧探测：不注册全局 / 有界队列计丢 / 租约与关闭 / 文件上限与时间戳。
// 只读工作树源码（动态 import），只写 /home/xirizhi/work/tmp/2026-12-23/chk-k5/ 下的临时目录。
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const K5 = '/home/xirizhi/work/worktrees/dsh-plugins/k5'
const SRC = `${K5}/libs/kernel/src/`
const tracing = await import(pathToFileURL(`${SRC}tracing.ts`).href)
const spanFile = await import(pathToFileURL(`${SRC}span-file.ts`).href)
const { trace } = await import(pathToFileURL(createRequire(`${SRC}tracing.ts`).resolve('@opentelemetry/api')).href)

const out = []
const say = (line = '') => {
  out.push(line)
  console.log(line)
}
const apiRegistry = () => globalThis[Symbol.for('opentelemetry.js.api.1')]
const regKeys = () => {
  const reg = apiRegistry()
  return reg === undefined ? '(未注册：undefined)' : JSON.stringify(Object.keys(reg))
}
const lines = async (file) => {
  try {
    const text = await readFile(file, 'utf8')
    return text.split('\n').filter((line) => line.trim() !== '')
  } catch {
    return []
  }
}
const mk = () => mkdtemp(join(tmpdir(), 'chk-k5-tracing-'))
const quiet = () => {}

// ── 1. 不注册全局 ────────────────────────────────────────────────────────────
say('===== 1. 不注册全局 =====')
say(`创建前 全局注册表: ${regKeys()}`)
say(`全局 provider: ${trace.getTracerProvider().constructor.name}`)
const dir1 = await mk()
const warnings1 = []
const svc1 = tracing.getTracerService({ dir: dir1, onWarning: (w) => warnings1.push(w) })
const t1 = svc1.tracer('chk')
const s1 = t1.startSpan('probe')
const globalSpan = trace.getTracer('chk-probe').startSpan('global-probe')
say(`我们 span isRecording=${String(s1.isRecording())}；从全局拿的 span isRecording=${String(globalSpan.isRecording())}`)
s1.end()
globalSpan.end()
await svc1.forceFlush()
say(`创建并使用 provider 之后 全局 provider: ${trace.getTracerProvider().constructor.name}`)
say(`创建并使用 provider 之后 全局注册表: ${regKeys()}`)
say(`stats.globalProvider=${svc1.stats().globalProvider} stats.globalSpanRecording=${String(svc1.stats().globalSpanRecording)}`)
const { TracerProvider } = await import(pathToFileURL(createRequire(`${SRC}tracing.ts`).resolve('@opentelemetry/sdk-trace')).href)
say(`SDK TracerProvider.prototype.register 存在？ ${String(typeof TracerProvider.prototype.register)}`)
say(`SDK TracerProvider.prototype 上的方法: ${Object.getOwnPropertyNames(TracerProvider.prototype).join(', ')}`)
await tracing.shutdownTracing()
say(`shutdown 后 全局 provider: ${trace.getTracerProvider().constructor.name} / 注册表: ${regKeys()}`)
await rm(dir1, { recursive: true, force: true })

// ── 2. 有界队列丢包计数 ──────────────────────────────────────────────────────
say('\n===== 2. 有界队列：丢包计数与告警 =====')
const dir2 = await mk()
const warnings2 = []
let exportCalls = 0
const slow = {
  kind: 'custom-slow',
  export(_spans, cb) {
    exportCalls += 1
    setTimeout(() => cb({ code: 0 }), 40)
  },
  shutdown: () => Promise.resolve(),
}
const svc2 = tracing.getTracerService({
  dir: dir2,
  exporter: slow,
  maxQueueSize: 4,
  maxExportBatchSize: 4,
  scheduledDelayMillis: 60_000,
  onWarning: (w) => warnings2.push(w),
})
const t2 = svc2.tracer('chk')
for (let i = 0; i < 100; i += 1) t2.startSpan(`burst-${i}`).end()
const st2 = svc2.stats()
say(`100 条 span / 队列 4 / 导出 40ms → dropped=${st2.droppedSpans} pending=${st2.pendingSpans} 告警=${JSON.stringify(warnings2.map((w) => ({ kind: w.kind, count: w.count })))}`)
say(`stats.warnings 可查：${JSON.stringify(st2.warnings.map((w) => w.kind))}`)
// 关掉之后还来的 span
const shut1 = svc2.shutdown()
say(`shutdown() 返回 Promise：${String(shut1 instanceof Promise)}；closed=${String(svc2.closed)}`)
await shut1
const shut2 = svc2.shutdown()
say(`shutdown 幂等（同一 Promise）：${String(shut1 === shut2)}`)
const t2after = svc2.tracer('chk-after')
t2after.startSpan('after-1').end()
t2after.startSpan('after-2').end()
const st2b = svc2.stats()
say(`关闭后再来 2 条 → droppedAfterShutdown=${st2b.droppedAfterShutdown} 告警 kinds=${JSON.stringify(st2b.warnings.map((w) => w.kind))}`)
say(`exported=${st2b.exportedSpans} + dropped=${st2b.droppedSpans} = ${st2b.exportedSpans + st2b.droppedSpans}（进来的 100）`)
await tracing.shutdownTracing()
await rm(dir2, { recursive: true, force: true })

// ── 3. 租约：一行释放不关共享 provider；全部释放才关 ────────────────────────
say('\n===== 3. acquireTracer 引用计数租约 =====')
const dir3 = await mk()
const a = tracing.acquireTracer({ dir: dir3, onWarning: quiet })
const b = tracing.acquireTracer({ dir: dir3, onWarning: quiet })
say(`两个租约同一个 service：${String(a.service === b.service)}；refs=${a.service.stats().refs}`)
const ta = a.service.tracer('chk')
await a.release()
say(`release(a) 之后 closed=${String(a.service.closed)}（应为 false）`)
ta.startSpan('after-a-release').end()
await a.service.forceFlush()
say(`另一个租约还能写 span：文件行数=${(await lines(a.service.file)).length}（应为 1）`)
await b.release()
say(`release(b) 之后 closed=${String(b.service.closed)}（应为 true）；refs=${b.service.stats().refs}`)
await b.release()
say(`重复 release 幂等：refs=${b.service.stats().refs}`)
// 关键探测：全部释放后，再 acquire 同一个文件会拿到什么？
const c = tracing.acquireTracer({ dir: dir3, onWarning: quiet })
say(`全部释放后再 acquire：同一实例=${String(c.service === a.service)}，closed=${String(c.service.closed)}（期望 false / 新实例）`)
const tc = c.service.tracer('chk')
tc.startSpan('after-full-release').end()
await c.service.forceFlush()
const stc = c.service.stats()
say(`新租约写 span → droppedAfterShutdown=${stc.droppedAfterShutdown}，文件行数=${(await lines(c.service.file)).length}`)
await c.release().catch(() => {})
await tracing.shutdownTracing()
await rm(dir3, { recursive: true, force: true })

// ── 4. shutdownTracing 被任意行误调 ─────────────────────────────────────────
say('\n===== 4. 任意一行调用 shutdownTracing() =====')
const dir4 = await mk()
const lease4 = tracing.acquireTracer({ dir: dir4, onWarning: quiet })
const t4 = lease4.service.tracer('chk')
await tracing.shutdownTracing() // 模拟「某一行自己的 cleanup 调了根行的关法」
say(`shutdownTracing 后 lease.service.closed=${String(lease4.service.closed)}（租约还握着，但已被关）`)
t4.startSpan('row-still-working').end()
const st4 = lease4.service.stats()
say(`那一行继续写 span → droppedAfterShutdown=${st4.droppedAfterShutdown}，文件行数=${(await lines(lease4.service.file)).length}`)
const fresh = tracing.getTracerService({ dir: dir4, onWarning: quiet })
say(`之后 getTracerService 拿到新实例：${String(fresh !== lease4.service)}（同一文件的单例被重建）`)
await tracing.shutdownTracing()
await rm(dir4, { recursive: true, force: true })

// ── 5. 文件上限 / 轮转 / 完整行 / 时间戳 ────────────────────────────────────
say('\n===== 5. span 文件上限、轮转、完整 JSON、纳秒时间戳 =====')
const dir5 = await mk()
const file5 = join(dir5, 'spans.jsonl')
const writer = new spanFile.RotatingFileWriter({ file: file5, maxFileBytes: 4096, maxRotatedFiles: 3 })
let totalIn = 0
for (let i = 0; i < 5000; i += 1) {
  const rec = spanFile.spanToRecord(
    {
      name: `synthetic-${i}`,
      kind: 0,
      spanContext: () => ({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1 }),
      parentSpanContext: undefined,
      startTime: [1_700_000_000, 123_456_789],
      endTime: [1_700_000_000, 123_456_999],
      duration: [0, 210],
      status: { code: 1, message: '' },
      attributes: { pad: 'x'.repeat(200) },
      links: [],
      events: [],
      ended: true,
      resource: {},
      instrumentationScope: { name: 'chk', version: '1' },
      droppedAttributesCount: 0,
      droppedEventsCount: 0,
      droppedLinksCount: 0,
    },
    { ts: '2026-12-23T00:00:00.000Z', pid: 1 },
  )
  const line = spanFile.serializeSpanRecord(rec, 1024)
  writer.appendLine(line.text)
  totalIn += line.bytes
}
const ws = writer.stats()
let total = 0
let malformed = 0
let lineCount = 0
for (const p of [file5, `${file5}.1`, `${file5}.2`, `${file5}.3`]) {
  const size = await stat(p).then((s) => s.size, () => 0)
  total += size
  for (const text of await lines(p)) {
    lineCount += 1
    try {
      JSON.parse(text)
    } catch {
      malformed += 1
    }
  }
}
say(`写入 5000 行、单文件上限 4096、保留 3 个 → rotations=${ws.rotations} 当前 bytes=${ws.bytes} 合计=${total} 上界=${4096 * 4 + 1024}`)
say(`总量有界：${String(total <= 4096 * 4 + 1024)}；落盘行数=${lineCount}；坏行=${malformed}`)
say(`.4 是否存在：${String(await stat(`${file5}.4`).then(() => true, () => false))}（应为 false）`)

// 真实 span 的时间戳与耗时
const dir6 = await mk()
const svc6 = tracing.getTracerService({ dir: dir6, onWarning: quiet })
const t6 = svc6.tracer('chk')
const wrapped = tracing.wrapFetchRoute(t6, { route: '/api/chk' }, async () => new Response('ok', { status: 200 }))
for (let i = 0; i < 5; i += 1) await wrapped(new Request('http://127.0.0.1/api/chk'))
await svc6.forceFlush()
const recs = (await lines(svc6.file)).map((l) => JSON.parse(l))
say(`真实 span startTimeUnixNano 样本：${recs.map((r) => r.startTimeUnixNano).join(', ')}`)
say(`真实 span durationMicros：${recs.map((r) => r.durationMicros).join(', ')}（是否全为 0：${String(recs.every((r) => r.durationMicros === 0))}）`)
await tracing.shutdownTracing()
await rm(dir6, { recursive: true, force: true })
await rm(dir5, { recursive: true, force: true })

say('\n===== 探测结束 =====')
