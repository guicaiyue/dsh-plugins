/**
 * span 落盘：把 SDK 的 `ReadableSpan` 变成一行稳定 JSON，写进一个**带大小上限与
 * 轮转**的文件（M0 的 V5 验证 + 检查侧补做的两条都指向这里）：
 *
 * - V5 的导出器只有 `appendFileSync`，**没有上限、没有轮转**：实测 492.8 字节/条，
 *   10 万条 ≈ 47 MiB、100 万条 ≈ 470 MiB，跨重启只追加不截断（检查侧探测丁）。
 * - V5 的导出器把纳秒 `HrTime` 四舍五入到毫秒（`Math.round(ns / 1e6)`），5000 条 span
 *   的 `durationMs` 全是 0 / 0.001（检查侧探测 7 的旁注），所以这里**保留纳秒**：
 *   `startTimeUnixNano` / `endTimeUnixNano` 用十进制字符串存精确值，毫秒值是**浮点**
 *   （`sec * 1000 + ns / 1e6`，不做 `Math.round`），另外给一个整数微秒 `durationMicros`。
 *
 * 轮转规则（`spans.jsonl` + `spans.jsonl.1` … `spans.jsonl.<maxRotatedFiles>`）：
 * 每次追加一行前，若「当前文件大小 + 这一行」超过 `maxFileBytes` 且当前文件非空，
 * 就先轮转（删掉最老的、其余整体后移一位、当前文件 → `.1`、新建空文件），再写。
 * 总量上界 = `maxFileBytes * (maxRotatedFiles + 1)` + 最长的那一行（单行超上限时允许
 * 超出一行，绝不写半行 JSON）。`maxRotatedFiles: 0` 表示不保留旧文件（直接清空重写）。
 */
import type { Attributes, HrTime } from '@opentelemetry/api'
import type { ReadableSpan } from '@opentelemetry/sdk-trace'
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { basename, dirname } from 'node:path'

/** 默认单个 span 文件上限：4 MiB（按 V5 实测 493 字节/条 ≈ 8500 条）。 */
export const DEFAULT_MAX_FILE_BYTES = 4 * 1024 * 1024
/** 默认保留的轮转文件数（连同当前文件，总量上界 = 4 × 4 MiB）。 */
export const DEFAULT_MAX_ROTATED_FILES = 3
/** 默认单行上限：文件上限的 1/8（超了就把 attributes 换成省略标记，仍是一行合法 JSON）。 */
export const DEFAULT_MAX_LINE_BYTES = DEFAULT_MAX_FILE_BYTES / 8

/** `HrTime`（`[秒, 纳秒]`）→ 精确纳秒（十进制字符串，避免 1e18 级浮点丢精度）。 */
export function hrTimeToNanos(time: HrTime): string {
  const seconds = Number(time[0] ?? 0)
  const nanos = Number(time[1] ?? 0)
  return (BigInt(Math.trunc(seconds)) * 1_000_000_000n + BigInt(Math.trunc(nanos))).toString()
}

/**
 * `HrTime` → 毫秒**浮点**（`sec * 1000 + ns / 1e6`）。
 *
 * 刻意不用 `Math.round(ns / 1e6)`：那样所有亚毫秒耗时都会变成 0，检查侧已经实测过
 * 「5000 条 span 的 durationMs 全是 0」这个坑。
 */
export function hrTimeToMs(time: HrTime): number {
  const seconds = Number(time[0] ?? 0)
  const nanos = Number(time[1] ?? 0)
  return seconds * 1_000 + nanos / 1_000_000
}

/** 两个 `HrTime` 之差（整数微秒，四舍五入到微秒；不会退化成毫秒精度）。 */
export function hrTimeToMicros(duration: HrTime): number {
  const seconds = Number(duration[0] ?? 0)
  const nanos = Number(duration[1] ?? 0)
  return Math.round(seconds * 1_000_000 + nanos / 1_000)
}

export interface SpanStatusRecord {
  readonly code: number
  readonly message: string
}

export interface SpanEventRecord {
  readonly name: string
  /** 事件时刻（精确纳秒十进制字符串）。 */
  readonly timeUnixNano: string
  readonly attributes: Record<string, unknown>
}

/** 一行 span JSON 的固定形状（字段顺序稳定，便于 `jq` 与逐行 diff）。 */
export interface SpanRecord {
  /** 落盘时刻（ISO 8601，便于判断「这条是什么时候写出去的」）。 */
  readonly ts: string
  readonly name: string
  /** 记录来源（插件/模块 id；内核自己的 span 是 `kernel`）。 */
  readonly source: string
  readonly traceId: string
  readonly spanId: string
  readonly parentSpanId: string | null
  readonly scope: string
  readonly scopeVersion: string | null
  readonly kind: number
  readonly startTimeUnixNano: string
  readonly endTimeUnixNano: string
  readonly startTimeMs: number
  readonly endTimeMs: number
  readonly durationMs: number
  readonly durationMicros: number
  readonly status: SpanStatusRecord
  readonly attributes: Record<string, unknown>
  readonly events: readonly SpanEventRecord[]
  readonly pid: number
}

const MAX_JSON_DEPTH = 4

/** 把任意属性值转成 JSON 可表示的东西（不丢 key、不抛错、不出现 `undefined`）。 */
function jsonSafeValue(value: unknown, depth: number): unknown {
  if (value === null) return null
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value
    case 'number':
      return Number.isFinite(value) ? value : String(value)
    case 'bigint':
      return value.toString()
    case 'undefined':
      return null
    default:
      break
  }
  if (depth >= MAX_JSON_DEPTH) return '[depth-limit]'
  if (Array.isArray(value)) return value.map((entry) => jsonSafeValue(entry, depth + 1))
  try {
    const plain = value as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(plain)) out[key] = jsonSafeValue(entry, depth + 1)
    return out
  } catch {
    return '[unreadable]'
  }
}

/** 属性表 → 纯 JSON 对象。 */
export function jsonSafeAttributes(attributes: Attributes | Readonly<Record<string, unknown>> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (attributes === undefined || attributes === null) return out
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined) continue
    out[key] = jsonSafeValue(value, 0)
  }
  return out
}

export interface SpanRecordOptions {
  /** 记录来源标记（`source` 字段）；默认 `kernel`。 */
  readonly source?: string | undefined
  /** 测试用：固定落盘时刻。 */
  readonly ts?: string | undefined
  /** 测试用：固定 pid。 */
  readonly pid?: number | undefined
}

/** `ReadableSpan` → 一行记录（纯函数，测试直接喂人造 `ReadableSpan`）。 */
export function spanToRecord(span: ReadableSpan, options: SpanRecordOptions = {}): SpanRecord {
  const context = typeof span.spanContext === 'function' ? span.spanContext() : undefined
  const parent = span.parentSpanContext
  const startNs = hrTimeToNanos(span.startTime)
  const endNs = hrTimeToNanos(span.endTime)
  const startTimeMs = hrTimeToMs(span.startTime)
  const endTimeMs = hrTimeToMs(span.endTime)
  return {
    ts: options.ts ?? new Date().toISOString(),
    name: String(span.name ?? ''),
    source: options.source ?? 'kernel',
    traceId: context?.traceId ?? '',
    spanId: context?.spanId ?? '',
    parentSpanId: parent?.spanId ?? null,
    scope: String(span.instrumentationScope?.name ?? ''),
    scopeVersion: span.instrumentationScope?.version ?? null,
    kind: Number(span.kind ?? 0),
    startTimeUnixNano: startNs,
    endTimeUnixNano: endNs,
    startTimeMs,
    endTimeMs,
    // 耗时从 `duration` 这个 HrTime 直接算（不拿两个 1.7e12 级的浮点毫秒相减：
    // 那样 1e12 量级的浮点尾数只有约 0.00024ms 精度，789ns 会被算成 0.000732ms）。
    durationMs: hrTimeToMs(span.duration),
    durationMicros: hrTimeToMicros(span.duration),
    status: {
      code: Number(span.status?.code ?? 0),
      message: String(span.status?.message ?? ''),
    },
    attributes: jsonSafeAttributes(span.attributes),
    events: (span.events ?? []).map((event) => ({
      name: String(event.name ?? ''),
      timeUnixNano: hrTimeToNanos(event.time),
      attributes: jsonSafeAttributes(event.attributes),
    })),
    pid: options.pid ?? process.pid,
  }
}

export interface SerializedSpanLine {
  readonly text: string
  readonly bytes: number
  /** 单行超 `maxLineBytes`：attributes 被换成省略标记。 */
  readonly truncated: boolean
}

/**
 * 一条记录 → 一行 JSON（带行尾换行）。
 *
 * 超长时不截断 JSON 文本（那样会写出坏行），而是按两步瘦身再序列化：
 * 先省 `attributes`，还超就再省 `events`。两步之后仍然超（记录本身就有几百字节）就
 * 接受超出一行——文件级的「单行可超上限一行」保证了总量仍然有界。
 */
export function serializeSpanRecord(record: SpanRecord, maxLineBytes = DEFAULT_MAX_LINE_BYTES): SerializedSpanLine {
  let text = `${JSON.stringify(record)}\n`
  let truncated = false
  if (maxLineBytes > 0 && Buffer.byteLength(text, 'utf8') > maxLineBytes) {
    truncated = true
    const originalBytes = Buffer.byteLength(text, 'utf8')
    const slimAttributes: SpanRecord = {
      ...record,
      attributes: { 'harness.span.attributesOmitted': true, 'harness.span.originalBytes': originalBytes },
    }
    text = `${JSON.stringify(slimAttributes)}\n`
    if (Buffer.byteLength(text, 'utf8') > maxLineBytes && record.events.length > 0) {
      const slimEvents: SpanRecord = {
        ...slimAttributes,
        attributes: { ...slimAttributes.attributes, 'harness.span.eventsOmitted': record.events.length },
        events: [],
      }
      text = `${JSON.stringify(slimEvents)}\n`
    }
  }
  return { text, bytes: Buffer.byteLength(text, 'utf8'), truncated }
}

export interface RotationOptions {
  /** 当前文件（例如 `$DSH_HOME/dsh-harness/spans.jsonl`）。 */
  readonly file: string
  /** 单文件上限（字节）；`0` / 负数表示不限制（仅测试用）。 */
  readonly maxFileBytes?: number | undefined
  /** 保留几个旧文件；`0` 表示不保留（直接清空重写）。 */
  readonly maxRotatedFiles?: number | undefined
}

export interface RotationStats {
  readonly file: string
  readonly bytes: number
  readonly rotations: number
  readonly lines: number
  /** 写盘失败的行数（`EACCES` / `ENOSPC`…）。 */
  readonly failedLines: number
  readonly maxFileBytes: number
  readonly maxRotatedFiles: number
  /** 现有轮转文件（`.1` … `.N`，只算真的存在的）。 */
  readonly rotatedFiles: readonly string[]
  /** 现有全部文件（当前 + 轮转）的总字节数。 */
  readonly totalBytes: number
}

/**
 * 带大小上限与轮转的追加写入器。
 *
 * 全部用同步 fs：导出器回调是同步路径，同步写让「写完就能读到」对测试和诊断都成立
 * （与 V5 的 `appendFileSync` 一致，只多了上限与轮转）。
 */
export class RotatingFileWriter {
  readonly file: string
  readonly maxFileBytes: number
  readonly maxRotatedFiles: number
  private bytes: number
  private rotations = 0
  private lines = 0
  private failedLines = 0

  constructor(options: RotationOptions) {
    if (typeof options.file !== 'string' || options.file.trim() === '') {
      throw new TypeError('kernel: rotation file must be a non-empty string')
    }
    this.file = options.file
    this.maxFileBytes = Math.max(0, Math.trunc(options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES))
    this.maxRotatedFiles = Math.max(0, Math.trunc(options.maxRotatedFiles ?? DEFAULT_MAX_ROTATED_FILES))
    mkdirSync(dirname(this.file), { recursive: true })
    this.bytes = this.measure()
  }

  private measure(): number {
    try {
      return statSync(this.file).size
    } catch {
      return 0
    }
  }

  /** 轮转文件的完整路径（`.i`），从新到旧。 */
  rotatedPaths(): string[] {
    const paths: string[] = []
    for (let index = 1; index <= this.maxRotatedFiles; index += 1) {
      paths.push(`${this.file}.${index}`)
    }
    return paths
  }

  private rotate(): void {
    if (this.maxRotatedFiles === 0) {
      try {
        unlinkSync(this.file)
      } catch {
        /* 文件本来就不存在 */
      }
    } else {
      const oldest = `${this.file}.${this.maxRotatedFiles}`
      if (existsSync(oldest)) {
        try {
          unlinkSync(oldest)
        } catch {
          /* 删不掉就继续，下一次轮转再试 */
        }
      }
      for (let index = this.maxRotatedFiles - 1; index >= 1; index -= 1) {
        const from = `${this.file}.${index}`
        const to = `${this.file}.${index + 1}`
        if (!existsSync(from)) continue
        try {
          renameSync(from, to)
        } catch {
          /* 同上 */
        }
      }
      if (existsSync(this.file)) {
        try {
          renameSync(this.file, `${this.file}.1`)
        } catch {
          /* 同上 */
        }
      }
    }
    this.bytes = 0
    this.rotations += 1
  }

  /**
   * 追加一行；必要时先轮转。
   *
   * 写盘失败**不吞**：`ok: false` + `error` 带原文（`EACCES` / `ENOSPC` / `EISDIR`…），
   * 由导出器转成「导出失败」的计数与告警。第一版只记 `failedLines` 却没有出口，
   * 于是「写失败」被算成「导出成功」——独立检查 F2 就是这么抓到的。
   */
  appendLine(text: string): { rotated: boolean; bytes: number; ok: boolean; error?: Error | undefined } {
    const size = Buffer.byteLength(text, 'utf8')
    const rotated = this.maxFileBytes > 0 && this.bytes > 0 && this.bytes + size > this.maxFileBytes
    if (rotated) this.rotate()
    try {
      appendFileSync(this.file, text, 'utf8')
      this.bytes += size
      this.lines += 1
      return { rotated, bytes: size, ok: true }
    } catch (error) {
      this.failedLines += 1
      return { rotated, bytes: size, ok: false, error: error instanceof Error ? error : new Error(String(error)) }
    }
  }

  /** 一次追加多行（逐行判上限，绝不写半行）。返回轮转次数与写失败的行数。 */
  appendLines(lines: readonly string[]): { rotations: number; failed: number; error?: Error | undefined } {
    let rotations = 0
    let failed = 0
    let firstError: Error | undefined
    for (const line of lines) {
      const result = this.appendLine(line)
      if (result.rotated) rotations += 1
      if (!result.ok) {
        failed += 1
        firstError ??= result.error
      }
    }
    return { rotations, failed, ...(firstError === undefined ? {} : { error: firstError }) }
  }

  stats(): RotationStats {
    const rotatedFiles = this.rotatedPaths().filter((path) => existsSync(path))
    let totalBytes = this.bytes
    for (const path of rotatedFiles) {
      try {
        totalBytes += statSync(path).size
      } catch {
        /* 刚被删掉 */
      }
    }
    return {
      file: this.file,
      bytes: this.bytes,
      rotations: this.rotations,
      lines: this.lines,
      failedLines: this.failedLines,
      maxFileBytes: this.maxFileBytes,
      maxRotatedFiles: this.maxRotatedFiles,
      rotatedFiles,
      totalBytes,
    }
  }

  get failed(): number {
    return this.failedLines
  }
}

/** 导出结果码（与 `ExportResultCode` 同值：0 = 成功、1 = 失败）。 */
export const EXPORT_RESULT_OK = 0
export const EXPORT_RESULT_FAILED = 1

export interface ExportResultLike {
  readonly code: number
  readonly error?: Error | undefined
}

export interface FileSpanExporterOptions extends RotationOptions {
  /** `source` 字段（默认 `kernel`）。 */
  readonly source?: string | undefined
  /** 单行上限；默认 `DEFAULT_MAX_LINE_BYTES`。 */
  readonly maxLineBytes?: number | undefined
  /** 写失败的告警通道（默认丢弃，由上层 `tracing.ts` 注入 stderr 写手）。 */
  readonly onWarning?: ((message: string) => void) | undefined
}

export interface FileExporterStats {
  readonly kind: 'file'
  readonly file: string
  readonly exportedSpans: number
  readonly failedExports: number
  /** 写盘失败的行数（`EACCES` / `ENOSPC` 之类；0 才是正常）。 */
  readonly failedLines: number
  readonly truncatedLines: number
  readonly rotations: number
  readonly bytes: number
  readonly closed: boolean
}

/**
 * 只写本机文件的 span 导出器（**没有任何网络导出器**：自检里 `kind` 恒为 `'file'`）。
 *
 * `export()` 同步写完再回调；`shutdown()` 幂等、**必须 await**（V5 实测：不 await 会
 * 丢最后一批 span）。
 */
export class FileSpanExporter {
  readonly kind = 'file' as const
  readonly writer: RotatingFileWriter
  private readonly source: string
  private readonly maxLineBytes: number
  private readonly onWarning: ((message: string) => void) | undefined
  private exported = 0
  private failedExports = 0
  private truncatedLines = 0
  private closed = false

  constructor(options: FileSpanExporterOptions) {
    this.writer = new RotatingFileWriter(options)
    this.source = options.source ?? 'kernel'
    this.maxLineBytes = options.maxLineBytes ?? DEFAULT_MAX_LINE_BYTES
    this.onWarning = options.onWarning
  }

  get file(): string {
    return this.writer.file
  }

  export(spans: readonly ReadableSpan[], resultCallback: (result: ExportResultLike) => void): void {
    if (this.closed) {
      this.failedExports += 1
      resultCallback({ code: EXPORT_RESULT_FAILED, error: new Error('kernel: span exporter already shut down') })
      return
    }
    try {
      const lines: string[] = []
      for (const span of spans) {
        const record = spanToRecord(span, { source: this.source })
        const line = serializeSpanRecord(record, this.maxLineBytes)
        if (line.truncated) this.truncatedLines += 1
        lines.push(line.text)
      }
      const written = this.writer.appendLines(lines)
      if (written.failed > 0) {
        // 有行没写出去：整体按失败算（绝不把没落盘的 span 记成「导出成功」）。
        this.failedExports += 1
        const detail = written.error instanceof Error ? written.error.message : 'unknown'
        this.onWarning?.(`span 写盘失败：${String(written.failed)}/${String(spans.length)} 行没写出去（${detail}）；文件 ${this.writer.file}`)
        resultCallback({
          code: EXPORT_RESULT_FAILED,
          error: written.error ?? new Error(`kernel: ${String(written.failed)} span lines were not written`),
        })
        return
      }
      this.exported += spans.length
      resultCallback({ code: EXPORT_RESULT_OK })
    } catch (error) {
      this.failedExports += 1
      this.onWarning?.(`span export failed: ${error instanceof Error ? error.message : String(error)}`)
      resultCallback({ code: EXPORT_RESULT_FAILED, error: error instanceof Error ? error : new Error(String(error)) })
    }
  }

  forceFlush(): Promise<void> {
    return Promise.resolve()
  }

  /** 幂等；返回的 Promise 必须被 await（否则退出时最后一批 span 会丢）。 */
  shutdown(): Promise<void> {
    this.closed = true
    return Promise.resolve()
  }

  stats(): FileExporterStats {
    const rotation = this.writer.stats()
    return {
      kind: this.kind,
      file: this.writer.file,
      exportedSpans: this.exported,
      failedExports: this.failedExports,
      failedLines: rotation.failedLines,
      truncatedLines: this.truncatedLines,
      rotations: rotation.rotations,
      bytes: rotation.bytes,
      closed: this.closed,
    }
  }
}

export interface NoopExporterStats {
  readonly kind: 'noop'
  readonly file: null
  readonly exportedSpans: number
  readonly failedExports: number
  readonly failedLines: number
  readonly truncatedLines: number
  readonly rotations: number
  readonly bytes: number
  readonly closed: boolean
}

/** 什么都不写的导出器（反向验证 / 明确关掉落盘时用）。 */
export class NoopSpanExporter {
  readonly kind = 'noop' as const
  private exported = 0
  private closed = false

  export(spans: readonly ReadableSpan[], resultCallback: (result: ExportResultLike) => void): void {
    if (this.closed) {
      resultCallback({ code: EXPORT_RESULT_FAILED, error: new Error('kernel: span exporter already shut down') })
      return
    }
    this.exported += spans.length
    resultCallback({ code: EXPORT_RESULT_OK })
  }

  forceFlush(): Promise<void> {
    return Promise.resolve()
  }

  shutdown(): Promise<void> {
    this.closed = true
    return Promise.resolve()
  }

  stats(): NoopExporterStats {
    return {
      kind: this.kind,
      file: null,
      exportedSpans: this.exported,
      failedExports: 0,
      failedLines: 0,
      truncatedLines: 0,
      rotations: 0,
      bytes: 0,
      closed: this.closed,
    }
  }
}

/** span 文件在诊断里的短名（匿名路由不暴露绝对路径）。 */
export function spanFileLabel(file: string): string {
  return basename(file) === '' ? file : basename(file)
}

/** 供诊断用的目录名（不含用户主目录）。 */
export function spanDirLabel(file: string): string {
  return basename(dirname(file))
}

/** 轮转文件同组路径（当前 + `.1` …）。 */
export function spanFileGroup(file: string, maxRotatedFiles: number): string[] {
  const group = [file]
  for (let index = 1; index <= maxRotatedFiles; index += 1) group.push(`${file}.${index}`)
  return group
}
