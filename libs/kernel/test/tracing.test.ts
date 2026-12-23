import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { trace } from '@opentelemetry/api'
import {
  DEFAULT_SPAN_FILE,
  acquireTracer,
  getTracerService,
  shutdownTracing,
  tracingServiceCount,
  wrapFetchRoute,
  wrapNodeRoute,
  wrapTool,
  type TracerExporter,
  type TracerService,
  type TracingOptions,
  type TracingWarning,
} from '../src/tracing.ts'
import type { NodeResponseLike } from '../src/http-types.ts'
import type { SpanRecord } from '../src/span-file.ts'
import { createTracingSelfCheck } from '../src/diagnostics.ts'

async function withService(
  options: TracingOptions,
  run: (service: TracerService, dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'kernel-tracing-'))
  const service = getTracerService({ dir, onWarning: () => {}, ...options })
  try {
    await run(service, dir)
  } finally {
    // 容器级单例：每个用例自己关一遍，别把 provider 留给下一个用例。
    await shutdownTracing()
    await rm(dir, { recursive: true, force: true })
  }
}

async function readLines(file: string): Promise<string[]> {
  try {
    const text = await readFile(file, 'utf8')
    return text.split('\n').filter((line) => line.trim() !== '')
  } catch {
    return []
  }
}

async function readRecords(file: string): Promise<SpanRecord[]> {
  return (await readLines(file)).map((line) => JSON.parse(line) as SpanRecord)
}

const fetchRequest = (path: string, method = 'GET'): Request => new Request(`http://127.0.0.1${path}`, { method })

interface FakeNodeResponse extends NodeResponseLike {
  statusCode: number
}

function fakeNodeResponse(): FakeNodeResponse {
  const response: FakeNodeResponse = {
    statusCode: 200,
    writeHead(status: number): void {
      response.statusCode = status
    },
    end(): void {
      /* 什么都不做 */
    },
  }
  return response
}

void test('容器级单例：同一个 span 文件只有一个 provider，重复取是同一个实例', async () => {
  await withService({}, async (service, dir) => {
    const again = getTracerService({ dir })
    assert.equal(again, service)
    assert.equal(tracingServiceCount(), 1)
    assert.equal(service.file, join(dir, DEFAULT_SPAN_FILE))
    assert.equal(service.enabled, true)
    assert.equal(service.closed, false)
  })
})

void test('wrapFetchRoute：3 次请求 → 文件里 3 条 span，路由名/方法/状态码都在', async () => {
  await withService({}, async (service) => {
    const tracer = service.tracer('kernel-test')
    const handler = wrapFetchRoute(tracer, { route: '/api/k5/ping', module: 'k5' }, async () => new Response('ok', { status: 200 }))
    for (let index = 0; index < 3; index += 1) {
      const response = await handler(fetchRequest('/api/k5/ping'))
      assert.equal(response.status, 200)
    }
    await service.forceFlush()
    const records = await readRecords(service.file)
    assert.equal(records.length, 3)
    for (const record of records) {
      assert.equal(record.attributes['http.route'], '/api/k5/ping')
      assert.equal(record.attributes['http.request.method'], 'GET')
      assert.equal(record.attributes['http.response.status_code'], 200)
      assert.equal(record.attributes['harness.module'], 'k5')
      assert.equal(record.status.code, 1) // OK
      assert.equal(record.name, 'http /api/k5/ping')
      // 时间戳：纳秒精确值 + 毫秒浮点 + 整数微秒，三者必须自洽
      // （「不四舍五入到毫秒」的格式化证明在 span-file.test.ts 里用彩色纳秒的人造 span 做，
      //   这里只验真实 span 的落盘形状：SDK 的起止时间本来就是毫秒输入，别在这里装作有亚毫秒）
      assert.match(record.startTimeUnixNano, /^\d{19}$/)
      assert.match(record.endTimeUnixNano, /^\d{19}$/)
      assert.equal(Number.isInteger(record.durationMicros), true)
      const nanosSpan = BigInt(record.endTimeUnixNano) - BigInt(record.startTimeUnixNano)
      assert.ok(Math.abs(Number(nanosSpan) - record.durationMicros * 1000) <= 1000)
      assert.ok(Math.abs(record.durationMs - record.durationMicros / 1000) < 0.001)
    }
    assert.equal(service.stats().exportedSpans, 3)
    assert.equal(service.stats().droppedSpans, 0)
  })
})

void test('wrapFetchRoute：抛错 → span 状态 ERROR + exception 事件，异常照旧抛出', async () => {
  await withService({}, async (service) => {
    const tracer = service.tracer('kernel-test')
    const handler = wrapFetchRoute(tracer, { route: '/api/k5/boom' }, async () => {
      throw new Error('boom from route')
    })
    await assert.rejects(async () => handler(fetchRequest('/api/k5/boom')), /boom from route/)
    await service.forceFlush()
    const records = await readRecords(service.file)
    assert.equal(records.length, 1)
    const record = records[0]
    assert.equal(record?.status.code, 2) // ERROR
    assert.equal(record?.status.message, 'boom from route')
    assert.equal(record?.attributes['http.response.status_code'], 500)
    assert.equal(record?.events.length, 1)
    assert.equal(record?.events[0]?.name, 'exception')
    assert.equal(record?.events[0]?.attributes['exception.message'], 'boom from route')
  })
})

void test('wrapNodeRoute：node 风格路由，状态码从响应对象读；抛错 → ERROR 且异常照旧抛出', async () => {
  await withService({}, async (service) => {
    const tracer = service.tracer('kernel-test')
    const ok = wrapNodeRoute(tracer, { route: '/api/k5/node' }, async (_req, res) => {
      res.writeHead?.(201)
      res.end('ok')
    })
    await ok({ method: 'POST', url: '/api/k5/node' }, fakeNodeResponse())
    const boom = wrapNodeRoute(tracer, { route: '/api/k5/node-boom' }, async () => {
      throw new Error('node route failed')
    })
    await assert.rejects(async () => {
      await boom({ method: 'GET', url: '/api/k5/node-boom' }, fakeNodeResponse())
    }, /node route failed/)
    await service.forceFlush()
    const records = await readRecords(service.file)
    assert.equal(records.length, 2)
    assert.equal(records[0]?.attributes['http.request.method'], 'POST')
    assert.equal(records[0]?.attributes['http.response.status_code'], 201)
    assert.equal(records[0]?.status.code, 1)
    assert.equal(records[1]?.status.code, 2)
    assert.equal(records[1]?.attributes['http.response.status_code'], 500)
  })
})

void test('wrapTool：成功记 harness.tool.ok=true，失败记 false + 错误文本并照旧抛出', async () => {
  await withService({}, async (service) => {
    const tracer = service.tracer('kernel-test')
    const doubled = wrapTool(tracer, { route: 'double' }, async (value: number) => value * 2)
    assert.equal(await doubled(21), 42)
    const failing = wrapTool(tracer, { route: 'explode' }, async () => {
      throw new Error('tool exploded')
    })
    await assert.rejects(async () => failing(), /tool exploded/)
    await service.forceFlush()
    const records = await readRecords(service.file)
    assert.equal(records.length, 2)
    assert.equal(records[0]?.name, 'tool double')
    assert.equal(records[0]?.attributes['harness.tool.name'], 'double')
    assert.equal(records[0]?.attributes['harness.tool.ok'], true)
    assert.equal(records[0]?.status.code, 1)
    assert.equal(records[1]?.attributes['harness.tool.ok'], false)
    assert.equal(records[1]?.attributes['harness.tool.error'], 'tool exploded')
    assert.equal(records[1]?.status.code, 2)
  })
})

void test('队列满不静默丢：队列 1 时同步打 50 条 span → droppedSpans > 0 且告警可查', async () => {
  const forwarded: TracingWarning[] = []
  await withService(
    {
      maxQueueSize: 1,
      maxExportBatchSize: 1,
      scheduledDelayMillis: 60_000,
      onWarning: (warning) => forwarded.push(warning),
    },
    async (service) => {
      const tracer = service.tracer('kernel-test')
      for (let index = 0; index < 50; index += 1) {
        const span = tracer.startSpan(`burst ${String(index)}`)
        span.end()
      }
      const stats = service.stats()
      assert.ok(stats.droppedSpans > 0, `队列只有 1 格，50 条 span 必然丢，实际丢了 ${String(stats.droppedSpans)} 条`)
      assert.ok(
        stats.warnings.some((warning) => warning.kind === 'queue-full'),
        '丢 span 必须留告警，不能像 SDK 默认那样只调 no-op 的 diag',
      )
      assert.ok(forwarded.some((warning) => warning.kind === 'queue-full'), '告警要真的推到告警通道')
      assert.match(
        forwarded.find((warning) => warning.kind === 'queue-full')?.message ?? '',
        /队列已满（maxQueueSize=1）/u,
      )
      // 没丢完：flush 之后仍然有 span 落盘（证明不是整条链路坏了）
      await service.forceFlush()
      assert.ok(service.stats().exportedSpans > 0)
      assert.ok((await readLines(service.file)).length > 0)
    },
  )
})

void test('队列满不静默丢（慢导出器版）：队列 4、每次导出 40ms，100 个 span → 丢 96 条且计数+告警都在', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kernel-tracing-slow-'))
  const warnings: TracingWarning[] = []
  let exportCalls = 0
  const slowExporter: TracerExporter = {
    kind: 'custom',
    export(_spans, resultCallback) {
      exportCalls += 1
      setTimeout(() => resultCallback({ code: 0 }), 40)
    },
    shutdown: () => Promise.resolve(),
  }
  const service = getTracerService({
    dir,
    exporter: slowExporter,
    maxQueueSize: 4,
    maxExportBatchSize: 4,
    scheduledDelayMillis: 60_000,
    onWarning: (warning) => warnings.push(warning),
  })
  try {
    const tracer = service.tracer('kernel-test')
    for (let index = 0; index < 100; index += 1) tracer.startSpan(`slow ${String(index)}`).end()
    const stats = service.stats()
    assert.equal(stats.exporterKind, 'custom')
    assert.equal(stats.droppedSpans, 96, '队列只有 4 格、导出又慢，应当只留下 4 条、丢 96 条')
    assert.equal(stats.pendingSpans, 4)
    assert.ok(
      warnings.some((warning) => warning.kind === 'queue-full' && warning.count === 1),
      '丢 span 的那一刻就要有告警（第一条 drop 就报）',
    )
    await service.forceFlush()
    const after = service.stats()
    assert.equal(after.exportedSpans, 4)
    assert.equal(after.pendingSpans, 0)
    assert.equal(after.exportedSpans + after.droppedSpans, 100, '导出 + 丢弃 = 进来的总数，一条不莫名消失')
    assert.ok(exportCalls >= 1)
    // 导出器只有一种（注入的这个），没有网络导出器参与
    assert.equal(after.exporterKind, 'custom')
  } finally {
    await shutdownTracing()
    await rm(dir, { recursive: true, force: true })
  }
})

void test('关闭之后再来 span：计数 + 告警，不静默', async () => {
  await withService({ onWarning: () => {} }, async (service) => {
    const tracer = service.tracer('kernel-test')
    await service.shutdown()
    assert.equal(service.closed, true)
    // 共享 provider 被关掉后，别处还在用它：span 不会落盘，但必须留痕（V5 检查侧探测戊+ 的坑）。
    const tracerAfter = service.tracer('kernel-test-after')
    tracerAfter.startSpan('after shutdown 1').end()
    tracerAfter.startSpan('after shutdown 2').end()
    const stats = service.stats()
    assert.equal(stats.closed, true)
    assert.equal(stats.droppedAfterShutdown, 2)
    assert.ok(stats.warnings.some((warning) => warning.kind === 'after-shutdown'))
    assert.deepEqual(await readLines(service.file), [])
    assert.equal(typeof tracer.startSpan, 'function')
  })
})

void test('shutdown 必须 await：定时导出被压住时，await 之后队列里的 span 才落盘', async () => {
  await withService({ scheduledDelayMillis: 60_000 }, async (service) => {
    const tracer = service.tracer('kernel-test')
    for (let index = 0; index < 3; index += 1) tracer.startSpan(`queued ${String(index)}`).end()
    // 还没到定时导出，也没到单批条数：文件里应当什么都没有
    assert.equal((await readLines(service.file)).length, 0)
    assert.equal(service.stats().pendingSpans, 3)
    await service.shutdown()
    const records = await readRecords(service.file)
    assert.equal(records.length, 3)
    assert.equal(service.stats().pendingSpans, 0)
  })
})

void test('不注册全局：全局 provider 仍是 ProxyTracerProvider，全局 span 不录制', async () => {
  await withService({}, async (service) => {
    const tracer = service.tracer('kernel-test')
    tracer.startSpan('not global').end()
    await service.forceFlush()

    const globalProvider = trace.getTracerProvider()
    assert.equal(globalProvider.constructor.name, 'ProxyTracerProvider')
    const globalSpan = trace.getTracer('kernel-probe').startSpan('probe')
    assert.equal(globalSpan.isRecording(), false)
    globalSpan.end()

    const stats = service.stats()
    assert.equal(stats.globalProvider, 'ProxyTracerProvider')
    assert.equal(stats.globalSpanRecording, false)
    assert.equal(stats.exportedSpans, 1)
  })
})

void test('租约全部释放后再 acquire：拿到的是新 provider，span 照常落盘（F1）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kernel-tracing-reacquire-'))
  try {
    const first = acquireTracer({ dir, onWarning: () => {} })
    await first.release()
    assert.equal(first.service.closed, true, '最后一个租约释放后 provider 应当关掉')
    assert.equal(tracingServiceCount(), 0, '关闭时要把单例从表里删掉，别留一个死实例')

    const second = acquireTracer({ dir, onWarning: () => {} })
    assert.notEqual(second.service, first.service, '再 acquire 必须是新 provider，不能拿到已关闭的那个')
    assert.equal(second.service.closed, false)
    const tracer = second.service.tracer('kernel-test')
    tracer.startSpan('after re-acquire').end()
    await second.service.forceFlush()
    const records = (await readLines(second.service.file)).map((line) => JSON.parse(line) as SpanRecord)
    assert.deepEqual(records.map((record) => record.name), ['after re-acquire'], 'span 必须真的落盘')
    assert.equal(second.service.stats().droppedAfterShutdown, 0, '不该出现「关闭后丢弃」')
    assert.equal(second.service.stats().droppedSpans, 0)
    await second.release()
  } finally {
    await shutdownTracing()
    await rm(dir, { recursive: true, force: true })
  }
})

void test('shutdownTracing 有闸：有活跃租约时拒绝关闭、provider 不动（F4）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kernel-tracing-gate-'))
  const warnings: TracingWarning[] = []
  try {
    const lease = acquireTracer({ dir, onWarning: (warning) => warnings.push(warning) })
    const refused = await shutdownTracing()
    assert.equal(refused, false, '租约还握着，shutdownTracing() 必须拒绝')
    assert.equal(lease.service.closed, false, 'provider 不许被关')
    assert.ok(
      warnings.some((warning) => warning.kind === 'shutdown-refused'),
      `要有 shutdown-refused 告警，实际 ${JSON.stringify(warnings.map((warning) => warning.kind))}`,
    )
    assert.ok(lease.service.stats().refusedShutdowns >= 1)

    // 拒绝之后，租约照常能写 span 并落盘
    const tracer = lease.service.tracer('kernel-test')
    tracer.startSpan('still alive').end()
    await lease.service.forceFlush()
    assert.equal((await readLines(lease.service.file)).length, 1)
    assert.equal(lease.service.stats().droppedAfterShutdown, 0)

    // 直接调 service.shutdown() 也一样被拒
    assert.equal(await lease.service.shutdown(), false)
    assert.equal(lease.service.closed, false)

    // 租约全释放之后才真的关得掉
    await lease.release()
    assert.equal(await shutdownTracing(), true)
  } finally {
    await shutdownTracing()
    await rm(dir, { recursive: true, force: true })
  }
})

void test('写盘失败不静默：导出失败要计数 + 告警，且不把没写出去的算成导出成功（F2）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kernel-tracing-writefail-'))
  const warnings: TracingWarning[] = []
  try {
    // 把 span 文件的位置做成一个**目录**：appendFileSync 会 EISDIR（EACCES/ENOSPC 同理）。
    await mkdir(join(dir, DEFAULT_SPAN_FILE), { recursive: true })
    const service = getTracerService({ dir, onWarning: (warning) => warnings.push(warning), scheduledDelayMillis: 60_000 })
    service.tracer('kernel-test').startSpan('will fail').end()
    await service.forceFlush()
    const stats = service.stats()
    assert.equal(stats.exportedSpans, 0, '没落盘就不能算导出成功')
    assert.ok(stats.exportErrors >= 1, `exportErrors=${String(stats.exportErrors)}`)
    assert.ok(stats.failedLines >= 1, `failedLines=${String(stats.failedLines)}`)
    assert.ok(warnings.some((warning) => warning.kind === 'export-failed'), '写盘失败必须告警')
    assert.ok(stats.warnings.some((warning) => warning.kind === 'export-failed'))
    const check = await createTracingSelfCheck(service)()
    assert.equal(check.items.find((entry) => entry.name === 'tracer-no-write-failures')?.ok, false)
    await service.shutdown()
  } finally {
    await shutdownTracing()
    await rm(dir, { recursive: true, force: true })
  }
})

void test('fileName 只许单个安全路径段：`..` / `.` / 绝对路径 / 斜杠 / 控制字符一律拒绝（F11）', () => {
  const bad = ['..', '.', '/etc/passwd', 'a/b', 'a\\b', '', '   ', ' spans.jsonl', 'spans.jsonl ', 'spans\u0000.jsonl', 'a:b']
  for (const name of bad) {
    assert.throws(
      () => getTracerService({ dir: '/tmp/kernel-tracing-never-created', fileName: name }),
      TypeError,
      `fileName=${JSON.stringify(name)} 应当被拒绝`,
    )
  }
  // 正常名字照旧可用（放在临时目录里，用完关掉）
  assert.equal(typeof getTracerService({ dir: '/tmp/kernel-tracing-never-created', fileName: 'spans.jsonl' }).tracer, 'function')
  return shutdownTracing().then(() => undefined)
})

void test('租约：两行共用时 release 一个不关，release 到底才关（任何一行都不许关共享 provider）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kernel-tracing-lease-'))
  try {
    const first = acquireTracer({ dir, onWarning: () => {} })
    const second = acquireTracer({ dir, onWarning: () => {} })
    assert.equal(first.service, second.service)
    assert.equal(first.service.stats().refs, 2)

    const tracer = first.service.tracer('kernel-test')
    await first.release()
    assert.equal(first.service.closed, false, '还剩一个租约，共享 provider 不许被关掉')
    tracer.startSpan('still recording').end()
    await first.service.forceFlush()
    assert.equal((await readLines(first.service.file)).length, 1)

    await second.release()
    assert.equal(second.service.closed, true)
    // release 幂等：再调一次不该出错，也不该把引用计数弄成负数
    await second.release()
    assert.equal(second.service.stats().refs, 0)
  } finally {
    await shutdownTracing()
    await rm(dir, { recursive: true, force: true })
  }
})

void test('enabled: false：不建文件导出器、不写文件，span 也不记录', async () => {
  await withService({ enabled: false }, async (service) => {
    const tracer = service.tracer('kernel-test')
    const span = tracer.startSpan('disabled span')
    assert.equal(span.isRecording(), false)
    span.end()
    await service.forceFlush()
    const stats = service.stats()
    assert.equal(stats.enabled, false)
    assert.equal(stats.exporterKind, 'noop')
    assert.equal(stats.exportedSpans, 0)
    assert.deepEqual(await readLines(service.file), [])
  })
})

void test('span 文件超过上限会轮转，总量不会无限涨', async () => {
  await withService(
    { maxFileBytes: 2048, maxRotatedFiles: 2, maxExportBatchSize: 512, maxQueueSize: 4096 },
    async (service) => {
      const tracer = service.tracer('kernel-test')
      for (let index = 0; index < 200; index += 1) {
        const span = tracer.startSpan(`rotate ${String(index)}`, {
          attributes: { pad: 'x'.repeat(120) },
        })
        span.end()
      }
      await service.forceFlush()
      const stats = service.stats()
      assert.ok(stats.linesWritten >= 200, `应当写满 200 行，实际 ${String(stats.linesWritten)}`)
      assert.ok(stats.rotations > 0, '写满 2 KiB 后必须轮转')
      assert.ok(stats.bytes <= 2048, `当前文件 ${String(stats.bytes)} 字节超单文件上限 2048`)
      // 上界：maxFileBytes × (保留文件数 + 当前文件) + 最长的一行
      let totalBytes = 0
      let totalLines = 0
      for (const path of [service.file, `${service.file}.1`, `${service.file}.2`]) {
        totalBytes += await stat(path).then(
          (info) => info.size,
          () => 0,
        )
        totalLines += (await readLines(path)).length
      }
      assert.ok(totalBytes <= 2048 * 3 + 4096, `三份文件合计 ${String(totalBytes)} 字节，超过上界`)
      // 有上限就必然会丢旧数据——但这正是上限的意义：行数远小于写入的 200 行，且永不无界增长
      assert.ok(totalLines > 0 && totalLines < 200, `轮转后应只留下有限行数，实际 ${String(totalLines)} 行`)
      assert.equal(await readLines(`${service.file}.3`).then((lines) => lines.length, () => 0), 0)
      // 最新的 span 一定还在当前文件里
      const current = await readRecords(service.file)
      assert.equal(current.at(-1)?.name, 'rotate 199')
    },
  )
})
