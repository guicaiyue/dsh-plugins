import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DIAGNOSTICS_ROUTE_PATH,
  DIAGNOSTICS_TOOL_NAME,
  collectDiagnostics,
  createDiagnosticsRoute,
  createDiagnosticsTool,
  createTracingSelfCheck,
  readSpanTail,
} from '../src/diagnostics.ts'
import { createSelfCheckRegistry, okItem, selfCheckOf } from '../src/self-check.ts'
import { getTracerService, shutdownTracing, wrapFetchRoute, type TracerService } from '../src/tracing.ts'

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'kernel-diagnostics-'))
  try {
    await run(dir)
  } finally {
    await shutdownTracing()
    await rm(dir, { recursive: true, force: true })
  }
}

async function withService(run: (service: TracerService, dir: string) => Promise<void>): Promise<void> {
  await withTempDir(async (dir) => {
    const service = getTracerService({ dir, onWarning: () => {} })
    await run(service, dir)
  })
}

const fetchRequest = (path: string, method = 'GET'): Request => new Request(`http://127.0.0.1${path}`, { method })

interface NodeResponseRecorder {
  statusCode: number
  body: string
  headers: Record<string, string>
  headersSent: boolean
  writeHead(status: number, headers?: Record<string, string>): void
  end(body?: string): void
}

function nodeResponse(): NodeResponseRecorder {
  const response: NodeResponseRecorder = {
    statusCode: 0,
    body: '',
    headers: {},
    headersSent: false,
    writeHead(status: number, headers?: Record<string, string>): void {
      response.statusCode = status
      response.headers = { ...(headers ?? {}) }
      response.headersSent = true
    },
    end(body?: string): void {
      response.body = body ?? ''
    },
  }
  return response
}

void test('readSpanTail：缺文件 → present=false；坏行计入 malformed；只取尾部 N 条', async () => {
  await withTempDir(async (dir) => {
    const missing = await readSpanTail(join(dir, 'nope.jsonl'), 5)
    assert.equal(missing.present, false)
    assert.equal(missing.lines, 0)
    assert.equal(missing.fileLabel, 'nope.jsonl')

    const file = join(dir, 'spans.jsonl')
    const lines = [
      JSON.stringify({ name: 'a', attributes: { 'http.route': '/a', 'http.response.status_code': 200 }, status: { code: 1 } }),
      'not json at all',
      JSON.stringify({ name: 'b', attributes: { 'http.route': '/b', 'http.response.status_code': 500 }, status: { code: 2, message: 'boom' } }),
    ]
    await writeFile(file, `${lines.join('\n')}\n`, 'utf8')
    const tail = await readSpanTail(file, 10)
    assert.equal(tail.present, true)
    assert.equal(tail.lines, 3)
    assert.equal(tail.malformed, 1)
    assert.equal(tail.spans.length, 2)
    assert.deepEqual(tail.routes, { '/a': 1, '/b': 1 })
    assert.deepEqual(tail.statusCodes, { '200': 1, '500': 1 })
    assert.deepEqual(tail.lastError, { name: 'b', message: 'boom' })

    const onlyLast = await readSpanTail(file, 2)
    assert.deepEqual(onlyLast.spans.map((span) => span.name), ['b'])
    assert.equal(onlyLast.malformed, 1)
    assert.equal(onlyLast.lines, 3)
    const veryLast = await readSpanTail(file, 1)
    assert.deepEqual(veryLast.spans.map((span) => span.name), ['b'])
  })
})

void test('createTracingSelfCheck：正常服务全绿；关掉/丢 span 之后变红', async () => {
  await withTempDir(async (dir) => {
    const service = getTracerService({ dir, onWarning: () => {} })
    const check = createTracingSelfCheck(service)
    const green = await check()
    assert.equal(green.ok, true, JSON.stringify(green.items.filter((entry) => !entry.ok)))
    assert.deepEqual(green.items.map((entry) => entry.name), [
      'tracer-enabled',
      'tracer-not-global',
      'tracer-not-closed',
      'tracer-no-dropped-spans',
      'tracer-no-dropped-after-shutdown',
      'tracer-no-export-errors',
      'tracer-queue-headroom',
      'tracer-file-bounded',
      'tracer-file-exporter-only',
    ])
    assert.equal(green.items.find((entry) => entry.name === 'tracer-not-global')?.ok, true)
    assert.match(green.items.find((entry) => entry.name === 'tracer-not-global')?.detail ?? '', /ProxyTracerProvider/u)

    await service.shutdown()
    const afterShutdown = await check()
    assert.equal(afterShutdown.ok, false)
    assert.equal(afterShutdown.items.find((entry) => entry.name === 'tracer-not-closed')?.ok, false)
  })
})

void test('createTracingSelfCheck：丢过 span 就是红的（丢包计数会进自检）', async () => {
  await withTempDir(async (dir) => {
    const service = getTracerService({ dir, onWarning: () => {}, maxQueueSize: 1, maxExportBatchSize: 1, scheduledDelayMillis: 60_000 })
    const tracer = service.tracer('kernel-test')
    for (let index = 0; index < 5; index += 1) tracer.startSpan(`drop ${String(index)}`).end()
    const result = await createTracingSelfCheck(service)()
    assert.equal(result.ok, false)
    const dropped = result.items.find((entry) => entry.name === 'tracer-no-dropped-spans')
    assert.equal(dropped?.ok, false)
    assert.match(dropped?.detail ?? '', /丢了 \d+ 条 span/u)
    await service.shutdown()
  })
})

void test('collectDiagnostics：自检 + tracer 现状 + span 尾巴，路径默认脱敏', async () => {
  await withService(async (service, dir) => {
    const tracer = service.tracer('kernel-test')
    const ping = wrapFetchRoute(tracer, { route: '/api/k5/ping' }, async () => new Response('ok', { status: 200 }))
    const boom = wrapFetchRoute(tracer, { route: '/api/k5/boom' }, async () => {
      throw new Error('injected failure')
    })
    await ping(fetchRequest('/api/k5/ping'))
    await Promise.resolve(boom(fetchRequest('/api/k5/boom'))).catch(() => undefined)
    await service.forceFlush()

    const registry = createSelfCheckRegistry([
      { id: 'kernel', name: '内核', check: createTracingSelfCheck(service) },
    ])
    const snapshot = await collectDiagnostics({ selfChecks: registry, tracing: service })
    assert.equal(snapshot.ok, true, JSON.stringify(snapshot.selfChecks.failures))
    assert.equal(snapshot.tracing?.exportedSpans, 2)
    assert.equal(snapshot.tracing?.droppedSpans, 0)
    assert.equal(snapshot.tracing?.globalSpanRecording, false)
    assert.equal(snapshot.tracing?.fileLabel, 'spans.jsonl')
    assert.equal(snapshot.tracing?.absoluteFile, undefined, '默认不带绝对路径')
    assert.equal(snapshot.spans?.lines, 2)
    assert.deepEqual(snapshot.spans?.routes, { '/api/k5/ping': 1, '/api/k5/boom': 1 })
    assert.deepEqual(snapshot.spans?.statusCodes, { '200': 1, '500': 1 })
    assert.match(snapshot.spans?.lastError?.message ?? '', /injected failure/)
    // 脱敏：整份快照里不得出现临时目录的绝对路径
    assert.equal(JSON.stringify(snapshot).includes(dir), false)

    const withPath = await collectDiagnostics({ selfChecks: registry, tracing: service, includeAbsolutePath: true })
    assert.equal(withPath.tracing?.absoluteFile, service.file)
  })
})

void test('createDiagnosticsRoute：匿名 GET 返回 {ok,value}，不含绝对路径；非 GET 405；node 入口同源', async () => {
  await withService(async (service, dir) => {
    const tracer = service.tracer('kernel-test')
    await wrapFetchRoute(tracer, { route: '/api/k5/ping' }, async () => new Response('ok', { status: 200 }))(fetchRequest('/api/k5/ping'))
    await service.forceFlush()

    const registry = createSelfCheckRegistry([{ id: 'kernel', check: createSelfCheckTracing(service) }])
    const route = createDiagnosticsRoute({ selfChecks: registry, tracing: service })
    assert.equal(route.path, DIAGNOSTICS_ROUTE_PATH)
    assert.equal(route.auth, 'anonymous')
    assert.equal(route.kind, 'exact')

    const response = await route.fetch(fetchRequest(DIAGNOSTICS_ROUTE_PATH))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.text()
    assert.equal(body.includes(dir), false, '匿名路由不许暴露绝对路径')
    const payload = JSON.parse(body) as { ok: boolean; value: { ok: boolean; tracing: { fileLabel: string }; spans: { lines: number } } }
    assert.equal(payload.ok, true)
    assert.equal(payload.value.ok, true)
    assert.equal(payload.value.tracing.fileLabel, 'spans.jsonl')
    assert.equal(payload.value.spans.lines, 1)

    const notAllowed = await route.fetch(fetchRequest(DIAGNOSTICS_ROUTE_PATH, 'POST'))
    assert.equal(notAllowed.status, 405)

    const res = nodeResponse()
    await route.handler({ method: 'GET', url: DIAGNOSTICS_ROUTE_PATH }, res)
    assert.equal(res.statusCode, 200)
    assert.equal(JSON.parse(res.body).value.tracing.fileLabel, 'spans.jsonl')

    const resBad = nodeResponse()
    await route.handler({ method: 'DELETE', url: DIAGNOSTICS_ROUTE_PATH }, resBad)
    assert.equal(resBad.statusCode, 405)
  })
})

function createSelfCheckTracing(service: TracerService): () => ReturnType<typeof selfCheckOf> {
  const check = createTracingSelfCheck(service)
  return () => check() as ReturnType<typeof selfCheckOf>
}

void test('createDiagnosticsTool：给模型的诊断工具，返回摘要 + 绝对路径，可限制 span 条数', async () => {
  await withService(async (service) => {
    const tracer = service.tracer('kernel-test')
    for (let index = 0; index < 3; index += 1) {
      const handler = wrapFetchRoute(tracer, { route: `/api/k5/${String(index)}` }, async () => new Response('ok', { status: 200 }))
      await handler(fetchRequest(`/api/k5/${String(index)}`))
    }
    await service.forceFlush()

    const registry = createSelfCheckRegistry([
      { id: 'kernel', name: '内核', check: () => selfCheckOf([okItem('ok', 'fine')]) },
    ])
    const tool = createDiagnosticsTool({ selfChecks: registry, tracing: service })
    assert.equal(tool.name, DIAGNOSTICS_TOOL_NAME)
    assert.equal(tool.parameters.type, 'object')
    assert.equal(tool.parameters.additionalProperties, false)

    const result = await tool.execute()
    assert.equal(result.ok, true)
    assert.match(result.summary, /自检通过/u)
    assert.match(result.summary, /spans\.jsonl/u)
    assert.equal(result.snapshot.tracing?.absoluteFile, service.file)
    assert.equal(result.snapshot.spans?.lines, 3)
    assert.equal(result.snapshot.spans?.spans.length, 3)

    const limited = await tool.execute({ spanTail: 1 })
    assert.equal(limited.snapshot.spans?.spans.length, 1)
    assert.equal(limited.snapshot.spans?.lines, 3)
  })
})

void test('collectDiagnostics：自检红的时候整体 ok 是 false，失败条目照列', async () => {
  await withTempDir(async (dir) => {
    const registry = createSelfCheckRegistry([
      { id: 'broken', check: () => selfCheckOf([{ name: 'x', ok: false, detail: '坏了' }]) },
    ])
    const snapshot = await collectDiagnostics({ selfChecks: registry })
    assert.equal(snapshot.ok, false)
    assert.equal(snapshot.tracing, undefined)
    assert.equal(snapshot.spans, undefined)
    assert.deepEqual(snapshot.selfChecks.failures, [{ module: 'broken', name: 'x', detail: '坏了' }])
    assert.equal(JSON.stringify(snapshot).includes(dir), false)
  })
})
