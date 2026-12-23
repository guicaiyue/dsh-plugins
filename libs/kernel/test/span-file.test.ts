import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Attributes } from '@opentelemetry/api'
import type { ReadableSpan } from '@opentelemetry/sdk-trace'
import {
  DEFAULT_MAX_LINE_BYTES,
  EXPORT_RESULT_OK,
  FileSpanExporter,
  NoopSpanExporter,
  RotatingFileWriter,
  hrTimeToMicros,
  hrTimeToMs,
  hrTimeToNanos,
  jsonSafeAttributes,
  serializeSpanRecord,
  spanFileGroup,
  spanFileLabel,
  spanToRecord,
  type ExportResultLike,
} from '../src/span-file.ts'

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'kernel-span-file-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

interface FakeSpanOptions {
  readonly name?: string | undefined
  readonly start?: readonly [number, number] | undefined
  readonly duration?: readonly [number, number] | undefined
  readonly attributes?: Readonly<Record<string, unknown>> | undefined
  readonly status?: { readonly code: number; readonly message?: string | undefined } | undefined
  readonly events?: readonly { readonly name: string; readonly time: readonly [number, number]; readonly attributes?: Readonly<Record<string, unknown>> | undefined }[] | undefined
}

/** 造一个 ReadableSpan（时间用显式 HrTime，测试不依赖真实时钟）。 */
function fakeSpan(options: FakeSpanOptions = {}): ReadableSpan {
  const start = options.start ?? [1_700_000_000, 123_456_789]
  const duration = options.duration ?? [0, 789]
  const end: [number, number] = [start[0] + duration[0], start[1] + duration[1]]
  return {
    name: options.name ?? 'test span',
    kind: 0,
    spanContext: () => ({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), traceFlags: 1 }),
    parentSpanContext: { traceId: 'a'.repeat(32), spanId: 'c'.repeat(16), traceFlags: 1 },
    startTime: [start[0], start[1]],
    endTime: end,
    status: { code: options.status?.code ?? 0, message: options.status?.message ?? '' },
    attributes: (options.attributes ?? {}) as Attributes,
    links: [],
    events: (options.events ?? []).map((event) => ({
      name: event.name,
      time: [event.time[0], event.time[1]],
      attributes: (event.attributes ?? {}) as Attributes,
    })),
    duration: [duration[0], duration[1]],
    ended: true,
    resource: {} as ReadableSpan['resource'],
    instrumentationScope: { name: 'kernel-test', version: '1.0.0' },
    droppedAttributesCount: 0,
    droppedEventsCount: 0,
    droppedLinksCount: 0,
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

void test('hrTimeToNanos / hrTimeToMs / hrTimeToMicros：保留纳秒，不四舍五入到毫秒', () => {
  const time: [number, number] = [1_700_000_000, 123_456_789]
  // 精确纳秒：字符串十进制，不经过 1e18 级的浮点
  assert.equal(hrTimeToNanos(time), '1700000000123456789')
  // 毫秒是浮点，不是整数（V5 的导出器 Math.round(ns/1e6) 会把它变成 1700000000123）
  const ms = hrTimeToMs(time)
  assert.equal(Number.isInteger(ms), false)
  assert.equal(ms, 1_700_000_000_123.4568)
  assert.notEqual(ms, Math.round(ms))
  // 亚毫秒耗时不会被压成 0
  assert.equal(hrTimeToMs([0, 789]), 0.000789)
  assert.notEqual(hrTimeToMs([0, 789]), 0)
  // 微秒（整数）：1.5ms = 1500µs
  assert.equal(hrTimeToMicros([0, 1_500_000]), 1500)
  assert.equal(hrTimeToMicros([2, 0]), 2_000_000)
})

void test('spanToRecord：纳秒、浮点毫秒、微秒都在，状态/属性/事件齐', () => {
  const record = spanToRecord(
    fakeSpan({
      name: 'k5 span',
      attributes: { 'http.route': '/api/k5/ping', 'http.response.status_code': 200 },
      status: { code: 2, message: 'boom' },
      events: [{ name: 'exception', time: [1_700_000_000, 123_456_999] }],
    }),
    { source: 'kernel-test', ts: '2026-12-23T00:00:00.000Z', pid: 4242 },
  )
  assert.equal(record.name, 'k5 span')
  assert.equal(record.source, 'kernel-test')
  assert.equal(record.ts, '2026-12-23T00:00:00.000Z')
  assert.equal(record.pid, 4242)
  assert.equal(record.startTimeUnixNano, '1700000000123456789')
  assert.equal(record.endTimeUnixNano, '1700000000123457578')
  assert.equal(record.startTimeMs, 1_700_000_000_123.4568)
  assert.equal(record.durationMicros, 1) // 789ns 四舍五入到 1µs
  assert.equal(record.durationMs, 0.000789)
  assert.deepEqual(record.status, { code: 2, message: 'boom' })
  assert.equal(record.attributes['http.route'], '/api/k5/ping')
  assert.equal(record.events.length, 1)
  assert.equal(record.events[0]?.timeUnixNano, '1700000000123456999')
  assert.equal(record.parentSpanId, 'c'.repeat(16))
  assert.equal(record.scope, 'kernel-test')
})

void test('jsonSafeAttributes：bigint / 非有限数 / 数组 / undefined 都变成 JSON 安全值', () => {
  const safe = jsonSafeAttributes({
    big: 10n,
    nan: Number.NaN,
    inf: Infinity,
    list: [1, 'two', { deep: true }],
    nested: { a: { b: { c: { d: { e: 1 } } } } },
    skipped: undefined,
  } as Readonly<Record<string, unknown>>)
  assert.equal(safe.big, '10')
  assert.equal(safe.nan, 'NaN')
  assert.equal(safe.inf, 'Infinity')
  assert.deepEqual(safe.list, [1, 'two', { deep: true }])
  assert.deepEqual(safe.nested, { a: { b: { c: { d: '[depth-limit]' } } } })
  assert.equal('skipped' in safe, false)
})

void test('serializeSpanRecord：正常行就是一行 JSON；超长行把 attributes 换成省略标记，仍是合法 JSON', () => {
  const record = spanToRecord(fakeSpan({ attributes: { small: 'x' } }))
  const normal = serializeSpanRecord(record)
  assert.equal(normal.truncated, false)
  assert.equal(normal.text.endsWith('\n'), true)
  assert.equal(normal.text.split('\n').length, 2)
  assert.deepEqual(JSON.parse(normal.text).attributes, { small: 'x' })

  const big = spanToRecord(fakeSpan({ attributes: { blob: 'x'.repeat(4096) } }))
  const originalBytes = Buffer.byteLength(`${JSON.stringify(big)}\n`, 'utf8')
  const trimmed = serializeSpanRecord(big, 1024)
  assert.equal(trimmed.truncated, true)
  assert.ok(trimmed.bytes <= 1024, `瘦身后应不超上限，实际 ${String(trimmed.bytes)}`)
  assert.ok(trimmed.bytes < originalBytes, `瘦身后应比原来短：${String(trimmed.bytes)} ≮ ${String(originalBytes)}`)
  const parsed = JSON.parse(trimmed.text) as { attributes: Record<string, unknown> }
  assert.equal(parsed.attributes['harness.span.attributesOmitted'], true)
  assert.equal(typeof parsed.attributes['harness.span.originalBytes'], 'number')

  // 阈值小到连「只有 id 和时间戳」都放不下时：允许超出一行，但**必须是合法 JSON**（绝不写半行）。
  const tiny = serializeSpanRecord(big, 32)
  assert.equal(tiny.truncated, true)
  assert.doesNotThrow(() => JSON.parse(tiny.text))
  assert.ok(tiny.bytes > 32)
  assert.ok(DEFAULT_MAX_LINE_BYTES > 0)
})

void test('RotatingFileWriter：超过单文件上限就轮转，总量有界，每行都是完整 JSON', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, 'spans.jsonl')
    const writer = new RotatingFileWriter({ file, maxFileBytes: 400, maxRotatedFiles: 2 })
    const line = `${JSON.stringify({ i: 0, pad: 'x'.repeat(90) })}\n`
    const lines: string[] = []
    for (let index = 0; index < 40; index += 1) {
      lines.push(`${JSON.stringify({ i: index, pad: 'x'.repeat(90) })}\n`)
    }
    writer.appendLines(lines)
    const stats = writer.stats()
    assert.ok(stats.rotations > 0, '写了 40 行、单文件上限 400 字节，必须轮转过')
    assert.equal(spanFileGroup(file, 2).length, 3)
    assert.deepEqual(spanFileGroup(file, 2), [file, `${file}.1`, `${file}.2`])
    // 总量上界：maxFileBytes × (maxRotatedFiles + 1) + 最长的一行
    const bound = 400 * 3 + Buffer.byteLength(line, 'utf8')
    assert.ok(stats.totalBytes <= bound, `总量 ${String(stats.totalBytes)} 应 ≤ ${String(bound)}`)
    // 只保留 2 个旧文件：.3 不该存在
    await assert.rejects(stat(`${file}.3`))
    // 每一行都是完整 JSON（不写半行）
    let total = 0
    for (const path of spanFileGroup(file, 2)) {
      for (const text of await readLines(path)) {
        assert.doesNotThrow(() => JSON.parse(text), `${path} 里有坏行：${text.slice(0, 60)}`)
        total += 1
      }
      const size = await stat(path).then(
        (info) => info.size,
        () => 0,
      )
      assert.ok(size <= bound)
    }
    assert.ok(total >= 3, `轮转后仍应有内容，实际 ${String(total)} 行`)
  })
})

void test('RotatingFileWriter：maxRotatedFiles=0 时直接清空重写，不留旧文件', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, 'spans.jsonl')
    const writer = new RotatingFileWriter({ file, maxFileBytes: 100, maxRotatedFiles: 0 })
    writer.appendLines([`${'a'.repeat(80)}\n`, `${'b'.repeat(80)}\n`, `${'c'.repeat(80)}\n`])
    const stats = writer.stats()
    assert.equal(stats.maxRotatedFiles, 0)
    assert.ok(stats.rotations > 0)
    assert.deepEqual(stats.rotatedFiles, [])
    await assert.rejects(stat(`${file}.1`))
    assert.ok(stats.totalBytes <= 100 + 81)
  })
})

void test('FileSpanExporter：导出条数 = span 条数，shutdown 幂等，关掉之后导出报错', async () => {
  await withTempDir(async (dir) => {
    const file = join(dir, 'nested', 'spans.jsonl')
    const exporter = new FileSpanExporter({ file, source: 'kernel-test', maxFileBytes: 4096, maxRotatedFiles: 1 })
    const results: ExportResultLike[] = []
    exporter.export([fakeSpan({ name: 'a' }), fakeSpan({ name: 'b' })], (result) => results.push(result))
    assert.deepEqual(results.map((result) => result.code), [EXPORT_RESULT_OK])
    const lines = await readLines(file)
    assert.equal(lines.length, 2)
    assert.equal((JSON.parse(lines[0] ?? '{}') as { source: string }).source, 'kernel-test')
    assert.equal(exporter.stats().exportedSpans, 2)
    assert.equal(exporter.stats().closed, false)

    await exporter.shutdown()
    await exporter.shutdown() // 幂等
    assert.equal(exporter.stats().closed, true)

    const after: ExportResultLike[] = []
    exporter.export([fakeSpan()], (result) => after.push(result))
    assert.equal(after[0]?.code, 1)
    assert.match(after[0]?.error?.message ?? '', /already shut down/)
    assert.equal(exporter.stats().failedExports, 1)
  })
})

void test('NoopSpanExporter：什么都不写，kind 恒为 noop', async () => {
  await withTempDir(async (dir) => {
    const exporter = new NoopSpanExporter()
    let code = -1
    exporter.export([fakeSpan()], (result) => {
      code = result.code
    })
    assert.equal(code, EXPORT_RESULT_OK)
    await exporter.shutdown()
    assert.equal(exporter.stats().kind, 'noop')
    assert.equal(exporter.stats().exportedSpans, 1)
    assert.equal(exporter.stats().file, null)
    assert.deepEqual(await readLines(join(dir, 'spans.jsonl')), [])
  })
})

void test('spanFileLabel：诊断里只给文件名，不给绝对路径', () => {
  assert.equal(spanFileLabel('/home/somebody/.dsh/dsh-harness/spans.jsonl'), 'spans.jsonl')
})
