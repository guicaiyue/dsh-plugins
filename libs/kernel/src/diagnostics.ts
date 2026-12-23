/**
 * 诊断入口：把「各模块自检」+「tracer 现状」+「span 文件里最后几条」汇总成一个结构化结果，
 * 给三种消费者用：
 *
 * 1. **宿主路由** `GET /api/harness/diagnostics`（`auth: 'anonymous'`，浏览器可读）：
 *    只报计数与短名，**不暴露绝对路径**（同 `registry.ts` 的模块列表路由一个道理）；
 * 2. **给模型用的 DSH 工具** `harness_diagnostics`（`createDiagnosticsTool`）：可选返回
 *    绝对路径与最近几条 span，方便直接定位文件；
 * 3. 命令行 / 测试：`collectDiagnostics()` 直接拿快照。
 *
 * 诊断最怕「一坏全瞎」，所以这里处处 fail-soft：span 文件读不到、自检抛错都变成
 * 快照里的 `ok: false` + 文本，不抛给调用方。
 */
import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { spanDirLabel, spanFileLabel, type SpanRecord } from './span-file.ts'
import type { TracerService, TracingStats } from './tracing.ts'
import { jsonResponse, messageOf, writeNodeJson, type FetchRouteHandler, type NodeRequestLike, type NodeResponseLike } from './http-types.ts'
import { item, selfCheckOf, type SelfCheck, type SelfCheckItem, type SelfCheckRegistry, type SelfCheckReport } from './self-check.ts'

/** 诊断入口的默认路径（浏览器 `GET` 它）。 */
export const DIAGNOSTICS_ROUTE_PATH = '/api/harness/diagnostics'
/** 诊断工具名（给模型用）。 */
export const DIAGNOSTICS_TOOL_NAME = 'harness_diagnostics'

export interface SpanTail {
  readonly fileLabel: string
  readonly dirLabel: string
  /** 文件是否存在。 */
  readonly present: boolean
  /** 文件字节数。 */
  readonly bytes: number
  /** 非空行数。 */
  readonly lines: number
  /** 解析失败的行数。 */
  readonly malformed: number
  /** 末尾 N 条（按文件顺序）。 */
  readonly spans: readonly SpanRecord[]
  /** 末尾 N 条里按 `http.route` 的计数。 */
  readonly routes: Readonly<Record<string, number>>
  /** 末尾 N 条里按 `http.response.status_code` 的计数。 */
  readonly statusCodes: Readonly<Record<string, number>>
  /** 末尾 N 条里状态码非 0/1（ERROR）的最后一条的 { name, message }。 */
  readonly lastError: { readonly name: string; readonly message: string } | undefined
}

const EMPTY_TAIL: Omit<SpanTail, 'fileLabel' | 'dirLabel'> = {
  present: false,
  bytes: 0,
  lines: 0,
  malformed: 0,
  spans: [],
  routes: {},
  statusCodes: {},
  lastError: undefined,
}

/** 读 span 文件末尾的若干条（整文件读进来再取尾部：文件本身有上限，不会太大）。 */
export async function readSpanTail(file: string, maxLines = 20): Promise<SpanTail> {
  const fileLabel = spanFileLabel(file)
  const dirLabel = spanDirLabel(file)
  if (!existsSync(file)) return { fileLabel, dirLabel, ...EMPTY_TAIL }
  let bytes = 0
  try {
    bytes = statSync(file).size
  } catch {
    bytes = 0
  }
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    return { fileLabel, dirLabel, ...EMPTY_TAIL, bytes, lastError: { name: 'read-failed', message: messageOf(error) } }
  }
  const allLines = text.split('\n').filter((line) => line.trim() !== '')
  const tailLines = maxLines > 0 ? allLines.slice(Math.max(0, allLines.length - maxLines)) : allLines
  const spans: SpanRecord[] = []
  let malformed = 0
  for (const line of tailLines) {
    try {
      spans.push(JSON.parse(line) as SpanRecord)
    } catch {
      malformed += 1
    }
  }
  const routes: Record<string, number> = {}
  const statusCodes: Record<string, number> = {}
  let lastError: { name: string; message: string } | undefined
  for (const span of spans) {
    const route = span.attributes?.['http.route']
    if (typeof route === 'string') routes[route] = (routes[route] ?? 0) + 1
    const status = span.attributes?.['http.response.status_code']
    if (typeof status === 'number') statusCodes[String(status)] = (statusCodes[String(status)] ?? 0) + 1
    if (span.status?.code === 2) {
      lastError = { name: String(span.name ?? ''), message: String(span.status.message ?? '') }
    }
  }
  return {
    fileLabel,
    dirLabel,
    present: true,
    bytes,
    lines: allLines.length,
    malformed,
    spans,
    routes,
    statusCodes,
    lastError,
  }
}

/**
 * kernel 自己的自检：tracer 是否在正常状态。这是「每个模块一个 selfCheck」的样板，
 * 各模块在 M2 按同一形状登记自己的自检。
 */
export function createTracingSelfCheck(service: TracerService): SelfCheck {
  return (): { ok: boolean; items: readonly SelfCheckItem[] } => {
    const stats: TracingStats = service.stats()
    return selfCheckOf([
      item('tracer-enabled', stats.enabled, stats.enabled ? `已开启，落盘 ${stats.fileLabel}` : '埋点被显式关掉（enabled: false）'),
      item('tracer-not-global', stats.globalSpanRecording === false, `全局 provider=${stats.globalProvider}，从全局拿的 span 录制=${String(stats.globalSpanRecording)}（必须为 false）`),
      item('tracer-not-closed', stats.closed === false, stats.closed ? 'tracer 已关闭，之后的 span 会被丢弃' : 'tracer 在运行'),
      item('tracer-no-dropped-spans', stats.droppedSpans === 0, stats.droppedSpans === 0 ? '队列没丢过 span' : `队列满丢了 ${String(stats.droppedSpans)} 条 span（maxQueueSize=${String(stats.maxQueueSize)}）`),
      item('tracer-no-dropped-after-shutdown', stats.droppedAfterShutdown === 0, stats.droppedAfterShutdown === 0 ? '关闭后没有 span 进来' : `关闭之后又来了 ${String(stats.droppedAfterShutdown)} 条 span（有人在共享 provider 关掉后还在用它）`),
      item('tracer-no-export-errors', stats.exportErrors === 0, stats.exportErrors === 0 ? '导出没有失败' : `导出失败 ${String(stats.exportErrors)} 次`),
      item('tracer-queue-headroom', stats.pendingSpans < stats.maxQueueSize, `队列 ${String(stats.pendingSpans)}/${String(stats.maxQueueSize)}，单批 ${String(stats.maxExportBatchSize)}`),
      item('tracer-file-bounded', stats.maxFileBytes > 0 && stats.maxRotatedFiles >= 0, `单文件上限 ${String(stats.maxFileBytes)} 字节，保留 ${String(stats.maxRotatedFiles)} 个轮转文件`),
      item('tracer-file-exporter-only', stats.exporterKind === 'file' || stats.enabled === false, `导出器=${stats.exporterKind}（没有网络导出器）`),
    ])
  }
}

export interface DiagnosticsSnapshot {
  readonly ok: boolean
  readonly generatedAt: string
  readonly selfChecks: SelfCheckReport
  readonly tracing:
    | {
        readonly enabled: boolean
        readonly closed: boolean
        readonly exporterKind: 'file' | 'noop' | 'custom'
        readonly fileLabel: string
        readonly dirLabel: string
        readonly absoluteFile?: string | undefined
        readonly exportedSpans: number
        readonly droppedSpans: number
        readonly droppedAfterShutdown: number
        readonly exportErrors: number
        readonly pendingSpans: number
        readonly rotations: number
        readonly bytes: number
        readonly maxFileBytes: number
        readonly maxRotatedFiles: number
        readonly globalProvider: string
        readonly globalSpanRecording: boolean
        readonly warnings: readonly { readonly message: string; readonly at: string; readonly kind: string }[]
      }
    | undefined
  readonly spans: SpanTail | undefined
}

export interface DiagnosticsOptions {
  readonly selfChecks: SelfCheckRegistry
  readonly tracing?: TracerService | undefined
  /** 末尾读几条 span（默认 20；`0` 表示读全部）。 */
  readonly spanTailLines?: number | undefined
  /** 单个自检超时（毫秒，默认 2000）。 */
  readonly timeoutMillis?: number | undefined
}

function summarizeTracing(service: TracerService, includeAbsolutePath: boolean): NonNullable<DiagnosticsSnapshot['tracing']> {
  const stats = service.stats()
  return {
    enabled: stats.enabled,
    closed: stats.closed,
    exporterKind: stats.exporterKind,
    fileLabel: stats.fileLabel,
    dirLabel: spanDirLabel(stats.file),
    ...(includeAbsolutePath ? { absoluteFile: stats.file } : {}),
    exportedSpans: stats.exportedSpans,
    droppedSpans: stats.droppedSpans,
    droppedAfterShutdown: stats.droppedAfterShutdown,
    exportErrors: stats.exportErrors,
    pendingSpans: stats.pendingSpans,
    rotations: stats.rotations,
    bytes: stats.bytes,
    maxFileBytes: stats.maxFileBytes,
    maxRotatedFiles: stats.maxRotatedFiles,
    globalProvider: stats.globalProvider,
    globalSpanRecording: stats.globalSpanRecording,
    warnings: stats.warnings.map((warning) => ({ message: warning.message, at: warning.at, kind: warning.kind })),
  }
}

/** 汇总一次诊断快照（不抛错：任何一段失败都变成 `ok: false` + 文本）。 */
export async function collectDiagnostics(options: DiagnosticsOptions & { readonly includeAbsolutePath?: boolean | undefined }): Promise<DiagnosticsSnapshot> {
  const includeAbsolutePath = options.includeAbsolutePath === true
  const selfChecks = await options.selfChecks.run(
    options.timeoutMillis === undefined ? {} : { timeoutMillis: options.timeoutMillis },
  )
  const tracing = options.tracing === undefined ? undefined : summarizeTracing(options.tracing, includeAbsolutePath)
  let spans: SpanTail | undefined
  if (options.tracing !== undefined && options.tracing.enabled) {
    spans = await readSpanTail(options.tracing.file, options.spanTailLines ?? 20)
  }
  const ok = selfChecks.ok && (tracing === undefined || (tracing.closed === false && tracing.droppedSpans === 0 && tracing.exportErrors === 0))
  return { ok, generatedAt: new Date().toISOString(), selfChecks, tracing, spans }
}

export interface DiagnosticsRouteOptions extends DiagnosticsOptions {
  readonly path?: string | undefined
}

/**
 * 一条匿名路由（浏览器可读）：`GET` → `{ ok: true, value: DiagnosticsSnapshot }`。
 *
 * `auth` 写死 `'anonymous'`：诊断入口要能被浏览器页面直接打开（与模块列表路由同理），
 * 所以快照里**只有计数与文件名**，绝对路径一律不出去（`includeAbsolutePath` 固定 false）。
 */
export interface DiagnosticsRoute {
  readonly kind: 'exact'
  readonly path: string
  readonly auth: 'anonymous'
  readonly handler: (req: NodeRequestLike, res: NodeResponseLike) => Promise<void>
  readonly fetch: FetchRouteHandler
}

export function createDiagnosticsRoute(options: DiagnosticsRouteOptions): DiagnosticsRoute {
  const path = options.path ?? DIAGNOSTICS_ROUTE_PATH
  const respond = async (): Promise<Response> => {
    try {
      const value = await collectDiagnostics({ ...options, includeAbsolutePath: false })
      return jsonResponse({ ok: true, value }, 200)
    } catch (error) {
      return jsonResponse({ ok: false, error: { code: 'diagnostics-failed', message: messageOf(error) } }, 500)
    }
  }
  return {
    kind: 'exact',
    path,
    auth: 'anonymous',
    fetch: async (request: Request): Promise<Response> => {
      if (String(request.method ?? 'GET').toUpperCase() !== 'GET') {
        return jsonResponse({ ok: false, error: { code: 'method-not-allowed', message: 'GET only' } }, 405)
      }
      return respond()
    },
    handler: async (req: NodeRequestLike, res: NodeResponseLike): Promise<void> => {
      const method = String(req?.method ?? 'GET').toUpperCase()
      if (method !== 'GET') {
        writeNodeJson(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'GET only' } })
        return
      }
      const response = await respond()
      const body = await response.text()
      if (res.headersSent === true) return
      const headers: Record<string, string> = {}
      response.headers.forEach((value, key) => {
        headers[key] = value
      })
      if (typeof res.writeHead === 'function') res.writeHead(response.status, headers)
      else {
        res.statusCode = response.status
        if (typeof res.setHeader === 'function') {
          for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
        }
      }
      res.end(body)
    },
  }
}

/** 给模型用的诊断工具形状（宿主用 `ctx.tool(...)` 之类注册；内核只给纯对象）。 */
export interface DiagnosticsTool {
  readonly name: string
  readonly description: string
  readonly parameters: {
    readonly type: 'object'
    readonly properties: Readonly<Record<string, unknown>>
    readonly additionalProperties: false
  }
  execute(input?: Readonly<Record<string, unknown>> | undefined): Promise<{
    readonly ok: boolean
    readonly summary: string
    readonly snapshot: DiagnosticsSnapshot
  }>
}

function readNumber(input: Readonly<Record<string, unknown>> | undefined, key: string): number | undefined {
  const raw = input?.[key]
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
  return Math.trunc(raw)
}

/**
 * 诊断工具：读 span 文件 + 各模块自检，返回结构化快照与一行摘要。
 *
 * 与匿名路由的差别只有一条：**这里给绝对路径**（工具是 owner 侧的能力，模型要靠它找文件）。
 */
export function createDiagnosticsTool(options: DiagnosticsOptions): DiagnosticsTool {
  return {
    name: DIAGNOSTICS_TOOL_NAME,
    description:
      '读 dsh-harness 的埋点与自检：tracer 现状（丢包计数、队列、文件轮转）、span 文件最后几条、各模块 selfCheck 结果。只读本机文件，不发网络请求。',
    parameters: {
      type: 'object',
      properties: {
        spanTail: {
          type: 'integer',
          description: '读 span 文件末尾几条（默认 20，0 表示全部）',
          minimum: 0,
        },
      },
      additionalProperties: false,
    },
    execute: async (input) => {
      const spanTail = readNumber(input, 'spanTail')
      const snapshot = await collectDiagnostics({
        ...options,
        ...(spanTail === undefined ? {} : { spanTailLines: spanTail }),
        includeAbsolutePath: true,
      })
      const tracing = snapshot.tracing
      const spans = snapshot.spans
      const summary = [
        snapshot.ok ? '自检通过' : `自检有 ${String(snapshot.selfChecks.failures.length)} 条失败`,
        tracing === undefined
          ? '没有 tracer'
          : `span 文件 ${tracing.fileLabel}（${String(spans?.lines ?? 0)} 行、丢 ${String(tracing.droppedSpans)} 条、轮转 ${String(tracing.rotations)} 次）`,
      ].join('；')
      return { ok: snapshot.ok, summary, snapshot }
    },
  }
}
