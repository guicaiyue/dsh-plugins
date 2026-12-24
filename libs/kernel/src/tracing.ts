/**
 * 埋点：容器级单例 tracer provider + 只写本机文件的导出器 + 自动埋点包装。
 *
 * 这些规矩不是我发明的，是 M0 的 V5 验证 + 检查侧补做实测出来的（`spikes/v5/RESULT.md`、
 * `spikes/v5/CHECK.md`），照抄：
 *
 * 1. **不注册全局**：不调 `setGlobalTracerProvider` / `provider.register()` / `registerGlobal`。
 *    两份 `@opentelemetry/api` 副本共享同一个全局注册表（实测），一旦注册全局，
 *    DSH 自带的那份也会把全局 provider 换成我们这份。这条由
 *    `scripts/check-no-global-tracer.mjs` 在 CI 里守。
 * 2. **容器级单例**：同一个 span 文件只有一个 provider，由根行 `shutdownTracing()` 统一
 *    关闭；任何一行自己的 cleanup 都**不许**关共享 provider（检查侧探测戊+ 实测：
 *    停一行会把共享 provider 关掉，另一行照旧 200 但 span 静默消失）。要按行用就用
 *    `acquireTracer()` 的租约，引用计数到 0 才真的关。
 * 3. **shutdown 必须 await**：DSH 热改 profile 补丁约 2.1 s 就生效、会调 cleanup；不 await
 *    会丢最后一批 span（V5 实测）。
 * 4. **队列满不许静默丢**：V5 用的是 SDK 的 `BatchSpanProcessor`，队列顶满时它只调
 *    `diag.warn(...)`，而 diag 默认是 no-op——实测 100 个并发只落 24 条、日志 0 行提示。
 *    所以这里用**自己的**有界批处理（`BoundedSpanProcessor`）：丢一条就 +1，并往告警
 *    通道写一行结构化告警（默认 stderr），`stats().droppedSpans` 永远可查。
 * 5. **文件有上限、有轮转**：见 `span-file.ts`。
 * 6. **时间戳不四舍五入到毫秒**：见 `span-file.ts` 的 `hrTimeToMs` / `hrTimeToNanos`。
 */
import { SpanStatusCode, trace, type Context, type HrTime, type Span, type Tracer } from '@opentelemetry/api'
import type { ReadableSpan, SpanProcessor } from '@opentelemetry/sdk-trace'
import { TracerProvider } from '@opentelemetry/sdk-trace'
import { isAbsolute, join } from 'node:path'
import { resolvePackageDataDir, type PackageDataOptions } from './data-dir.ts'
import {
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_LINE_BYTES,
  DEFAULT_MAX_ROTATED_FILES,
  EXPORT_RESULT_OK,
  FileSpanExporter,
  NoopSpanExporter,
  spanFileLabel,
  type ExportResultLike,
} from './span-file.ts'
import { messageOf, type FetchRouteHandler, type NodeRequestLike, type NodeResponseLike, type NodeRouteHandler } from './http-types.ts'

/** 默认 span 文件名：`$DSH_HOME/<包数据目录>/spans.jsonl`。 */
export const DEFAULT_SPAN_FILE = 'spans.jsonl'
/** 默认 scope 名。 */
export const DEFAULT_TRACER_SCOPE = 'dsh-harness'
/** HTTP 属性名（语义约定期望名字，与 V5 一致）。 */
export const ATTR_HTTP_ROUTE = 'http.route'
export const ATTR_HTTP_METHOD = 'http.request.method'
export const ATTR_HTTP_STATUS = 'http.response.status_code'
export const ATTR_TOOL_NAME = 'harness.tool.name'
export const ATTR_TOOL_OK = 'harness.tool.ok'
export const ATTR_TOOL_ERROR = 'harness.tool.error'
export const ATTR_MODULE = 'harness.module'

/** 告警级别（只有 warn 一种：丢 span / 写盘失败 / 关掉之后还来 span）。 */
export interface TracingWarning {
  readonly message: string
  readonly at: string
  readonly kind: 'queue-full' | 'after-shutdown' | 'export-failed' | 'shutdown-refused' | 'generic'
  readonly count: number
}

export interface TracingOptions extends PackageDataOptions {
  /** 记录来源（`source` 字段，通常写模块 id；内核自己用 `kernel`）。 */
  readonly source?: string | undefined
  readonly tracerScope?: string | undefined
  readonly tracerVersion?: string | undefined
  /** 直接指定数据目录（测试用）；缺省走 `resolvePackageDataDir()`。 */
  readonly dir?: string | undefined
  /** span 文件名；默认 `spans.jsonl`。 */
  readonly fileName?: string | undefined
  /** 关掉落盘（provider 仍然不注册全局，但 span 不记录、文件不写）。 */
  readonly enabled?: boolean | undefined
  /** 单文件上限（字节）。 */
  readonly maxFileBytes?: number | undefined
  /** 保留的轮转文件数。 */
  readonly maxRotatedFiles?: number | undefined
  /** 单行上限（字节）。 */
  readonly maxLineBytes?: number | undefined
  /** 队列上限（超过就丢，并计数 + 告警）。 */
  readonly maxQueueSize?: number | undefined
  /** 单批导出条数。 */
  readonly maxExportBatchSize?: number | undefined
  /** 定时导出间隔（毫秒）。 */
  readonly scheduledDelayMillis?: number | undefined
  /** 单批导出超时（毫秒）。 */
  readonly exportTimeoutMillis?: number | undefined
  /** 告警通道；默认写 stderr。传 `undefined` 用默认，传函数替换。 */
  readonly onWarning?: ((warning: TracingWarning) => void) | undefined
  /**
   * 换掉内置的文件导出器（**只给测试/验证用**）。
   * 给的时候 `enabled` / 文件上限 / 轮转这些选项都不再起作用。
   */
  readonly exporter?: TracerExporter | undefined
}

export interface TracingStats {
  readonly enabled: boolean
  readonly closed: boolean
  readonly file: string
  readonly fileLabel: string
  readonly exporterKind: 'file' | 'noop' | 'custom'
  readonly exportedSpans: number
  readonly droppedSpans: number
  readonly droppedAfterShutdown: number
  readonly exportErrors: number
  /** 写盘失败的行数（`EACCES`/`ENOSPC`…；0 才是正常）。 */
  readonly failedLines: number
  readonly pendingSpans: number
  readonly linesWritten: number
  readonly rotations: number
  readonly bytes: number
  readonly maxFileBytes: number
  readonly maxRotatedFiles: number
  readonly maxQueueSize: number
  readonly maxExportBatchSize: number
  readonly scheduledDelayMillis: number
  /** 运行时读到的全局 provider 构造名（不注册全局的证据：应始终是 `ProxyTracerProvider`）。 */
  readonly globalProvider: string
  /** 从全局拿的 tracer 起 span 是否录制（应为 `false`）。 */
  readonly globalSpanRecording: boolean
  readonly warnings: readonly TracingWarning[]
  readonly refs: number
  /** 因为还有活跃租约而被拒绝的关闭次数（`shutdownTracing()` / `service.shutdown()`）。 */
  readonly refusedShutdowns: number
}

/**
 * 导出器的最小接口。内置两个（`FileSpanExporter` / `NoopSpanExporter`）；
 * 也可以从外面注入一个（**只给测试/验证用**：例如「导出器很慢」这种场景，
 * 光靠内置的同步文件导出器造不出来）。
 */
export interface TracerExporter {
  readonly kind: string
  export(spans: readonly ReadableSpan[], resultCallback: (result: ExportResultLike) => void): void
  shutdown(): Promise<void>
  forceFlush?(): Promise<void>
  /** 文件导出器才有的计数（轮转次数、当前字节数、写失败行数等）；没有就返回 undefined。 */
  stats?(): {
    readonly rotations?: number | undefined
    readonly bytes?: number | undefined
    readonly truncatedLines?: number | undefined
    readonly failedLines?: number | undefined
  }
}

/** 一个容器级 tracer 服务的公开面。 */
export interface TracerService {
  readonly file: string
  readonly enabled: boolean
  readonly source: string
  /** 取一个 scope 的 tracer；服务关闭后返回不录制的 tracer（不会抛错）。 */
  tracer(scope?: string, version?: string): Tracer
  stats(): TracingStats
  /** 把队列里的 span 全部写出（await）。 */
  forceFlush(): Promise<void>
  /**
   * 幂等；**必须 await**。有活跃租约时**拒绝关闭**并返回 `false`（发 `shutdown-refused` 告警，
   * provider 不动）；没有租约时关掉并返回 `true`。行里请用 `acquireTracer().release()`。
   */
  shutdown(): Promise<boolean>
  readonly closed: boolean
}

export interface SpanOptions {
  /** span 名；缺省按路由/工具名生成。 */
  readonly name?: string | undefined
  /** 路由名（`http.route`）；工具包装时写工具名。 */
  readonly route?: string | undefined
  readonly method?: string | undefined
  /** 归属模块 id（`harness.module`）。 */
  readonly module?: string | undefined
  readonly attributes?: Readonly<Record<string, string | number | boolean>> | undefined
}

const DEFAULT_MAX_QUEUE_SIZE = 2048
const DEFAULT_MAX_EXPORT_BATCH_SIZE = 64
const DEFAULT_SCHEDULED_DELAY_MILLIS = 1000
const DEFAULT_EXPORT_TIMEOUT_MILLIS = 5000
const MAX_KEPT_WARNINGS = 32

function nowIso(): string {
  return new Date().toISOString()
}

function constructorName(value: unknown): string {
  try {
    if (value === null || value === undefined) return String(value)
    const ctor = (value as { constructor?: { name?: unknown } }).constructor
    return typeof ctor?.name === 'string' ? ctor.name : typeof value
  } catch {
    return 'unreadable'
  }
}

/**
 * 有界批处理：队列满**丢并计数 + 告警**（不依赖 `diag`，因为 diag 默认是 no-op，
 * 而 `diag.setLogger` 自己会往全局注册表里写东西——见文件头第 1、4 条）。
 */
class BoundedSpanProcessor implements SpanProcessor {
  private readonly exporter: TracerExporter
  private readonly maxQueueSizeValue: number
  private readonly maxExportBatchSize: number
  private readonly scheduledDelayMillis: number
  private readonly exportTimeoutMillis: number
  private readonly warn: (warning: TracingWarning) => void
  private buffer: ReadableSpan[] = []
  private timer: ReturnType<typeof setTimeout> | undefined
  private chain: Promise<void> = Promise.resolve()
  private closed = false
  private shutdownPromise: Promise<void> | undefined
  private exported = 0
  private dropped = 0
  private droppedAfterShutdown = 0
  private exportErrors = 0
  private droppedSinceWarn = 0

  constructor(options: {
    exporter: TracerExporter
    maxQueueSize: number
    maxExportBatchSize: number
    scheduledDelayMillis: number
    exportTimeoutMillis: number
    warn: (warning: TracingWarning) => void
  }) {
    this.exporter = options.exporter
    this.maxQueueSizeValue = options.maxQueueSize
    this.maxExportBatchSize = options.maxExportBatchSize
    this.scheduledDelayMillis = options.scheduledDelayMillis
    this.exportTimeoutMillis = options.exportTimeoutMillis
    this.warn = options.warn
  }

  onStart(_span: Span, _parentContext: Context): void {
    /* 不需要在 span 开始时做事 */
  }

  onEnd(span: ReadableSpan): void {
    if (this.closed) {
      this.droppedAfterShutdown += 1
      if (this.droppedAfterShutdown === 1) {
        this.warn({
          message: `tracer 已关闭，之后的 span 会被丢弃（第一条来自 ${String(span.name ?? '')}）`,
          at: nowIso(),
          kind: 'after-shutdown',
          count: this.droppedAfterShutdown,
        })
      }
      return
    }
    if (this.buffer.length >= this.maxQueueSizeValue) {
      this.dropped += 1
      this.droppedSinceWarn += 1
      if (this.droppedSinceWarn === 1) this.warnQueueFull()
      return
    }
    this.buffer.push(span)
    if (this.buffer.length >= this.maxExportBatchSize) {
      this.flushChain().catch(() => {
        /* doFlush 内部已经把失败记进 exportErrors 并告警 */
      })
      return
    }
    this.schedule()
  }

  private warnQueueFull(): void {
    this.warn({
      message: `span 队列已满（maxQueueSize=${String(this.maxQueueSizeValue)}），开始丢 span；累计丢弃 ${String(this.dropped)} 条`,
      at: nowIso(),
      kind: 'queue-full',
      count: this.dropped,
    })
  }

  private schedule(): void {
    if (this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.flushChain().catch(() => {})
    }, Math.max(1, this.scheduledDelayMillis))
    // 不拖住进程退出：真正的「退出前刷干净」靠 shutdown() 的 await。
    this.timer.unref?.()
  }

  private clearTimer(): void {
    if (this.timer === undefined) return
    clearTimeout(this.timer)
    this.timer = undefined
  }

  private flushChain(): Promise<void> {
    const next = this.chain.then(() => this.doFlush())
    this.chain = next.catch(() => {})
    return next
  }

  private async doFlush(): Promise<void> {
    this.clearTimer()
    while (this.buffer.length > 0) {
      const batch = this.buffer.splice(0, this.maxExportBatchSize)
      await this.exportBatch(batch)
    }
    if (this.droppedSinceWarn > 0) {
      this.warnQueueFull()
      this.droppedSinceWarn = 0
    }
  }

  private exportBatch(batch: readonly ReadableSpan[]): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false
      let timeout: ReturnType<typeof setTimeout> | undefined
      const finish = (result: ExportResultLike): void => {
        if (settled) return
        settled = true
        if (timeout !== undefined) clearTimeout(timeout)
        if (result.code === EXPORT_RESULT_OK) {
          this.exported += batch.length
        } else {
          this.exportErrors += 1
          this.warn({
            message: `导出 span 失败：${result.error === undefined ? 'unknown' : result.error.message}`,
            at: nowIso(),
            kind: 'export-failed',
            count: this.exportErrors,
          })
        }
        resolve()
      }
      if (this.exportTimeoutMillis > 0) {
        timeout = setTimeout(() => {
          finish({ code: 1, error: new Error(`导出超时（${String(this.exportTimeoutMillis)}ms）`) })
        }, this.exportTimeoutMillis)
        timeout.unref?.()
      }
      try {
        this.exporter.export(batch, finish)
      } catch (error) {
        finish({ code: 1, error: error instanceof Error ? error : new Error(String(error)) })
      }
    })
  }

  forceFlush(): Promise<void> {
    if (this.shutdownPromise !== undefined) return this.shutdownPromise
    return this.flushChain()
  }

  shutdown(): Promise<void> {
    if (this.shutdownPromise !== undefined) return this.shutdownPromise
    this.closed = true
    this.clearTimer()
    this.shutdownPromise = this.chain
      .then(() => this.doFlush())
      .then(() => this.exporter.shutdown())
      .catch((error: unknown) => {
        this.warn({
          message: `关闭 tracer 时出错：${messageOf(error)}`,
          at: nowIso(),
          kind: 'generic',
          count: this.exportErrors,
        })
      })
    this.chain = this.shutdownPromise
    return this.shutdownPromise
  }

  counters(): { exported: number; dropped: number; droppedAfterShutdown: number; exportErrors: number; pending: number } {
    return {
      exported: this.exported,
      dropped: this.dropped,
      droppedAfterShutdown: this.droppedAfterShutdown,
      exportErrors: this.exportErrors,
      pending: this.buffer.length,
    }
  }
}

function defaultWarn(warning: TracingWarning): void {
  try {
    process.stderr.write(
      `[dsh-harness:tracing] ${warning.kind}: ${warning.message}（累计 ${String(warning.count)}，${warning.at}）\n`,
    )
  } catch {
    /* stderr 坏了也不能影响宿主 */
  }
}

interface ServiceState {
  readonly service: TracerService
  refs: number
}

const services = new Map<string, ServiceState>()

function makeWarningSink(options: TracingOptions, sink: TracingWarning[]): (warning: TracingWarning) => void {
  const forward = options.onWarning ?? defaultWarn
  return (warning: TracingWarning): void => {
    sink.push(warning)
    while (sink.length > MAX_KEPT_WARNINGS) sink.shift()
    try {
      forward(warning)
    } catch {
      /* 告警通道自己抛错也不能影响宿主 */
    }
  }
}

/**
 * span 文件名必须是**单个安全路径段**：不许 `..` / `.`、绝对路径、路径分隔符、NUL、
 * 控制字符，也不许首尾空白。第一版只拒了 `/` `\` NUL，于是 `fileName: '..'` 被接受、
 * 解析到了 `$DSH_HOME` 的父目录（独立检查 F11）——这里改成与 `data-dir.ts` 同一套严格口径。
 */
function resolveFileName(options: TracingOptions): string {
  const raw = options.fileName ?? DEFAULT_SPAN_FILE
  if (typeof raw !== 'string') throw new TypeError('kernel: span file name must be a string')
  const name = raw.trim()
  if (name === '') throw new TypeError('kernel: span file name must be a non-empty string')
  if (name !== raw) throw new TypeError(`kernel: span file name must not have leading/trailing whitespace, got "${raw}"`)
  if (name === '.' || name === '..') throw new TypeError(`kernel: span file name must not be "." or "..", got "${name}"`)
  if (name.includes('/') || name.includes('\\')) {
    throw new TypeError(`kernel: span file name must be a single path segment, got "${name}"`)
  }
  if (name.includes('\0') || /[\u0000-\u001f\u007f]/u.test(name)) {
    throw new TypeError(`kernel: span file name must not contain control characters, got ${JSON.stringify(name)}`)
  }
  if (isAbsolute(name) || /^[A-Za-z]:/u.test(name)) {
    throw new TypeError(`kernel: span file name must not be an absolute path, got "${name}"`)
  }
  return name
}

/** 解析 `$DSH_HOME/<包数据目录>/<span 文件名>`。 */
function resolveSpanFile(options: TracingOptions): string {
  const fileName = resolveFileName(options)
  const dir =
    options.dir ??
    resolvePackageDataDir({
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.home === undefined ? {} : { home: options.home }),
      ...(options.packageDir === undefined ? {} : { packageDir: options.packageDir }),
    })
  return join(dir, fileName)
}

function createService(options: TracingOptions): ServiceState {
  const file = resolveSpanFile(options)
  const warnings: TracingWarning[] = []
  const warn = makeWarningSink(options, warnings)
  const enabled = options.enabled !== false
  const maxQueueSize = Math.max(1, Math.trunc(options.maxQueueSize ?? DEFAULT_MAX_QUEUE_SIZE))
  const maxExportBatchSize = Math.min(maxQueueSize, Math.max(1, Math.trunc(options.maxExportBatchSize ?? DEFAULT_MAX_EXPORT_BATCH_SIZE)))
  const scheduledDelayMillis = Math.max(1, Math.trunc(options.scheduledDelayMillis ?? DEFAULT_SCHEDULED_DELAY_MILLIS))
  const exportTimeoutMillis = Math.max(0, Math.trunc(options.exportTimeoutMillis ?? DEFAULT_EXPORT_TIMEOUT_MILLIS))
  const source = options.source ?? 'kernel'
  const scope = options.tracerScope ?? DEFAULT_TRACER_SCOPE
  const version = options.tracerVersion

  const useBuiltinExporter = options.exporter === undefined
  const fileExporter = useBuiltinExporter && enabled
    ? new FileSpanExporter({
        file,
        maxFileBytes: options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
        maxRotatedFiles: options.maxRotatedFiles ?? DEFAULT_MAX_ROTATED_FILES,
        maxLineBytes: options.maxLineBytes ?? DEFAULT_MAX_LINE_BYTES,
        source,
        onWarning: (message: string) => {
          warn({ message, at: nowIso(), kind: 'export-failed', count: 1 })
        },
      })
    : useBuiltinExporter
      ? new NoopSpanExporter()
      : new NoopSpanExporter()
  const exporter: TracerExporter = options.exporter ?? fileExporter

  const processor = new BoundedSpanProcessor({
    exporter,
    maxQueueSize,
    maxExportBatchSize,
    scheduledDelayMillis,
    exportTimeoutMillis,
    warn,
  })

  // 容器级 provider：只挂我们自己的有界批处理，**不注册成全局**。
  const provider = new TracerProvider({ spanProcessors: [processor] })
  let shutdownPromise: Promise<boolean> | undefined
  let refusedShutdowns = 0

  const service: TracerService = {
    file,
    enabled,
    source,
    tracer: (scopeName?: string, scopeVersion?: string): Tracer =>
      enabled ? provider.getTracer(scopeName ?? scope, scopeVersion ?? version) : trace.getTracer(scopeName ?? scope, scopeVersion ?? version),
    stats: (): TracingStats => {
      const counters = processor.counters()
      const exporterStats = exporter.stats?.() ?? {}
      const globalProvider = trace.getTracerProvider()
      let globalSpanRecording = false
      try {
        const probe = globalProvider.getTracer('dsh-harness-probe').startSpan('probe')
        globalSpanRecording = probe.isRecording()
        probe.end()
      } catch {
        globalSpanRecording = false
      }
      return {
        enabled,
        closed: shutdownPromise !== undefined,
        file,
        fileLabel: spanFileLabel(file),
        exporterKind: exporter.kind === 'file' ? 'file' : exporter.kind === 'noop' ? 'noop' : 'custom',
        exportedSpans: counters.exported,
        droppedSpans: counters.dropped,
        droppedAfterShutdown: counters.droppedAfterShutdown,
        exportErrors: counters.exportErrors,
        pendingSpans: counters.pending,
        linesWritten: useBuiltinExporter && fileExporter instanceof FileSpanExporter ? fileExporter.writer.stats().lines : 0,
        failedLines: exporterStats.failedLines ?? 0,
        rotations: exporterStats.rotations ?? 0,
        bytes: exporterStats.bytes ?? 0,
        maxFileBytes: options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
        maxRotatedFiles: options.maxRotatedFiles ?? DEFAULT_MAX_ROTATED_FILES,
        maxQueueSize,
        maxExportBatchSize,
        scheduledDelayMillis,
        globalProvider: constructorName(globalProvider),
        globalSpanRecording,
        warnings: warnings.slice(),
        refs: services.get(file)?.refs ?? 0,
        refusedShutdowns,
      }
    },
    forceFlush: (): Promise<void> => processor.forceFlush(),
    shutdown: (): Promise<boolean> => {
      if (shutdownPromise !== undefined) return shutdownPromise
      // 闸（F4）：还有租约没释放就拒绝关闭，**不动 provider**，别的行照常写 span。
      const current = services.get(file)
      if (current !== undefined && current.service === service && current.refs > 0) {
        refusedShutdowns += 1
        warn({
          message: `还有 ${String(current.refs)} 个租约没释放，拒绝关闭共享 provider（行里请用 acquireTracer().release()，别直接调 shutdown）`,
          at: nowIso(),
          kind: 'shutdown-refused',
          count: refusedShutdowns,
        })
        return Promise.resolve(false)
      }
      // 关闭时把单例从表里删掉（F1）：不然租约释放到 0 之后表里留下一个已关闭的实例，
      // 再 acquireTracer() 拿到它，span 只会 +1 droppedAfterShutdown、一条都不落盘。
      if (current !== undefined && current.service === service) services.delete(file)
      shutdownPromise = processor.shutdown().then(() => true)
      return shutdownPromise
    },
    get closed(): boolean {
      return shutdownPromise !== undefined
    },
  }

  return { service, refs: 0 }
}

/**
 * 取容器级单例 tracer 服务（同一个 span 文件只有一个 provider）。
 *
 * 第一次调用的配置生效；之后的调用返回同一个实例（V5 检查侧探测戊证明「两行共用一个
 * provider」本身没问题，问题只在于谁有权关它）。
 */
export function getTracerService(options: TracingOptions = {}): TracerService {
  const file = resolveSpanFile(options)
  const existing = services.get(file)
  if (existing !== undefined) {
    // 表里那个已经关了（例如租约刚释放到 0）：重建，别把死实例递出去（F1）。
    if (!existing.service.closed) return existing.service
    services.delete(file)
  }
  const state = createService(options)
  services.set(file, state)
  return state.service
}

/**
 * 按引用计数租用一个 tracer 服务：多行共用时只有最后一行的 `release()` 会真的关掉
 * provider（任何一行自己的 cleanup 都不许关共享 provider）。
 */
export interface TracerLease {
  readonly service: TracerService
  /** 幂等；引用计数到 0 时 await 关闭 provider。 */
  release(): Promise<void>
}

export function acquireTracer(options: TracingOptions = {}): TracerLease {
  const service = getTracerService(options)
  const state = services.get(service.file)
  /* istanbul ignore next -- getTracerService 必然登记了 state */
  if (state === undefined) throw new Error('kernel: tracer service registry is inconsistent')
  state.refs += 1
  let released = false
  return {
    service,
    release: async (): Promise<void> => {
      if (released) return
      released = true
      state.refs = Math.max(0, state.refs - 1)
      if (state.refs === 0) {
        // 先清表再关（F1）：这样下一个 acquireTracer()/getTracerService() 会新建 provider，
        // 而不是拿到这个已经关掉的实例。
        if (services.get(service.file) === state) services.delete(service.file)
        await service.shutdown()
      }
    },
  }
}

/**
 * 关掉全部容器级 tracer（**根行** / 测试调；**必须 await**）。
 *
 * 闸（F4）：只要有任何一个服务还握着活跃租约，就**拒绝关闭**——返回 `false`、发一条
 * `shutdown-refused` 告警、provider 一动不动（另一行照常写 span）。这是「只有根行能关」
 * 从注释约定变成代码约束：行里请用 `acquireTracer().release()`，别直接调这里。
 *
 * 关完把单例表清空，之后 `getTracerService()` 会重新建一个新的 provider（便于测试复用）。
 */
export async function shutdownTracing(): Promise<boolean> {
  const states = Array.from(services.values())
  const leased = states.filter((state) => state.refs > 0)
  if (leased.length > 0) {
    // 每个被拒绝的服务各发一条 `shutdown-refused` 告警（走它自己的告警通道），provider 一动不动。
    for (const state of leased) void state.service.shutdown()
    return false
  }
  services.clear()
  const errors: string[] = []
  for (const state of states) {
    try {
      await state.service.shutdown()
    } catch (error) {
      errors.push(messageOf(error))
    }
  }
  if (errors.length > 0) {
    throw new Error(`kernel: shutdownTracing failed: ${errors.join('; ')}`)
  }
  return true
}

/** 当前登记的服务数（测试/自检用）。 */
export function tracingServiceCount(): number {
  return services.size
}

function routeAttributes(options: SpanOptions, method: string): Record<string, string | number | boolean> {
  const attributes: Record<string, string | number | boolean> = {}
  if (options.route !== undefined) attributes[ATTR_HTTP_ROUTE] = options.route
  attributes[ATTR_HTTP_METHOD] = method
  if (options.module !== undefined) attributes[ATTR_MODULE] = options.module
  for (const [key, value] of Object.entries(options.attributes ?? {})) attributes[key] = value
  return attributes
}

function recordFailure(span: Span, error: unknown, statusAttribute?: string): void {
  const message = messageOf(error)
  span.recordException(error instanceof Error ? error : new Error(message))
  if (statusAttribute !== undefined) span.setAttribute(statusAttribute, 500)
  span.setStatus({ code: SpanStatusCode.ERROR, message })
}

/**
 * 包一层 Fetch 风格路由（`ctx.connection.fetch.register` 的 `fetch`）：
 * 记路由名、方法、状态码；抛错时记 exception + `setStatus(ERROR)` 再**原样抛出**
 * （V5 的教训：别赌框架兜底，路由自己要决定怎么回）。
 *
 * 注意 `finally { span.end() }` 是必须的：去掉它，span 永远不会 `onEnd`，文件里一条都没有
 * （`kernel:verify` 的反向验证就是删这一行）。
 */
export function wrapFetchRoute(
  tracer: Tracer,
  options: SpanOptions,
  handler: FetchRouteHandler,
): FetchRouteHandler {
  const name = options.name ?? `http ${options.route ?? 'route'}`
  return async (request: Request): Promise<Response> => {
    const method = String(request.method ?? options.method ?? 'GET').toUpperCase()
    const span = tracer.startSpan(name, { attributes: routeAttributes(options, method) })
    try {
      const response = await handler(request)
      const status = Number(response.status)
      span.setAttribute(ATTR_HTTP_STATUS, status)
      span.setStatus({ code: status >= 500 ? SpanStatusCode.ERROR : SpanStatusCode.OK })
      return response
    } catch (error) {
      recordFailure(span, error, ATTR_HTTP_STATUS)
      throw error
    } finally {
      span.end()
    }
  }
}

/** 从 node 响应对象上读状态码（`writeHead` / `statusCode` 两种写法都覆盖）。 */
function nodeStatusOf(response: NodeResponseLike): number | undefined {
  const status = response.statusCode
  return typeof status === 'number' ? status : undefined
}

/**
 * 模块行取根行 tracer（`ctx.get('harness').tracer`）：给该模块一个 scope 的 tracer。
 *
 * 根行还没 apply（或那一行被关掉）时返回 `undefined`——**埋点缺了不许让路由挂掉**，
 * 所以调用方一律按「没有 tracer 就跑裸 handler」处理（见 `lazyNodeRoute`）。
 */
export function moduleTracer(ctx: unknown, moduleId: string): Tracer | undefined {
  let harness: unknown
  try {
    harness = (ctx as { get?: (name: string) => unknown } | undefined)?.get?.('harness')
  } catch {
    return undefined
  }
  const service = (harness as { tracer?: TracerService | undefined } | undefined)?.tracer
  if (service === undefined || typeof service.tracer !== 'function') return undefined
  try {
    return service.tracer(moduleId)
  } catch {
    return undefined
  }
}

/**
 * 包一层「tracer 在请求时才解析」的 node 风格路由。
 *
 * 为什么不用 `wrapNodeRoute` 直接包：模块行的 apply 可能早于根行提供 `harness`
 * （loader 并发装行），apply 时拿不到 tracer 不代表之后也拿不到。这里每次请求现读，
 * 拿不到就裸跑 handler——埋点只记账，不影响功能。
 */
export function lazyNodeRoute(
  resolveTracer: () => Tracer | undefined,
  options: SpanOptions,
  handler: NodeRouteHandler,
): NodeRouteHandler {
  return async (req: NodeRequestLike, res: NodeResponseLike, peer?: unknown): Promise<void> => {
    let tracer: Tracer | undefined
    try {
      tracer = resolveTracer()
    } catch {
      tracer = undefined
    }
    if (tracer === undefined) {
      await handler(req, res, peer)
      return
    }
    await wrapNodeRoute(tracer, options, handler)(req, res, peer)
  }
}

/**
 * 包一层 node 风格路由（`ctx.webServer.register` 的 `(req, res, peer)`）：
 * 与 Fetch 版同一套属性/错误语义，状态码从响应对象上读。
 */
export function wrapNodeRoute(tracer: Tracer, options: SpanOptions, handler: NodeRouteHandler): NodeRouteHandler {
  const name = options.name ?? `http ${options.route ?? 'route'}`
  return async (req: NodeRequestLike, res: NodeResponseLike, peer?: unknown): Promise<void> => {
    const method = String(req.method ?? options.method ?? 'GET').toUpperCase()
    const span = tracer.startSpan(name, { attributes: routeAttributes(options, method) })
    try {
      await handler(req, res, peer)
      const status = nodeStatusOf(res)
      if (status !== undefined) {
        span.setAttribute(ATTR_HTTP_STATUS, status)
        span.setStatus({ code: status >= 500 ? SpanStatusCode.ERROR : SpanStatusCode.OK })
      } else {
        span.setStatus({ code: SpanStatusCode.OK })
      }
    } catch (error) {
      recordFailure(span, error, ATTR_HTTP_STATUS)
      throw error
    } finally {
      span.end()
    }
  }
}

/**
 * 包一层工具调用：记工具名与成功/失败（`harness.tool.ok` + 状态码），失败照样抛出。
 */
export function wrapTool<Args extends readonly unknown[], Result>(
  tracer: Tracer,
  options: SpanOptions,
  handler: (...args: Args) => Result | Promise<Result>,
): (...args: Args) => Promise<Result> {
  const toolName = options.route ?? 'tool'
  const name = options.name ?? `tool ${toolName}`
  return async (...args: Args): Promise<Result> => {
    const span = tracer.startSpan(name, {
      attributes: {
        [ATTR_TOOL_NAME]: toolName,
        ...(options.module === undefined ? {} : { [ATTR_MODULE]: options.module }),
        ...(options.attributes ?? {}),
      },
    })
    try {
      const result = await handler(...args)
      span.setAttribute(ATTR_TOOL_OK, true)
      span.setStatus({ code: SpanStatusCode.OK })
      return result
    } catch (error) {
      span.setAttribute(ATTR_TOOL_OK, false)
      span.setAttribute(ATTR_TOOL_ERROR, messageOf(error))
      span.setStatus({ code: SpanStatusCode.ERROR, message: messageOf(error) })
      span.recordException(error instanceof Error ? error : new Error(messageOf(error)))
      throw error
    } finally {
      span.end()
    }
  }
}

/** 供测试/诊断用：一个固定时刻的 `HrTime`（纳秒部分保留精度）。 */
export function hrTimeOf(ms: number): HrTime {
  const seconds = Math.floor(ms / 1000)
  const nanos = Math.round((ms - seconds * 1000) * 1_000_000)
  return [seconds, nanos]
}
