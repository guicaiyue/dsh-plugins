/**
 * K5 端到端验证插件：**在真实 DSH 进程里**用 `libs/kernel` 的埋点跑一圈。
 *
 * 它不是产品代码，只是 `pnpm -s nx run kernel:e2e` 的被测对象：
 * 直接 import 工作树里的内核源码（`../../../src/*.ts`，Node 26 原生跑 .ts），所以验证的
 * 就是内核本体，不是复制品。
 *
 * 注册的东西：
 *   GET /api/k5/ping   —— 走 `wrapFetchRoute` 的普通路由（200）
 *   GET /api/k5/boom   —— 走 `wrapFetchRoute` 但内部抛错（HTTP 500，span 记 ERROR）
 *   GET /api/k5/tool   —— 走 `wrapTool` 的工具调用（一次成功、一次失败）
 *   GET /api/k5/secret —— 走 `wrapTool` 的工具调用，属性里带一个秘密串（验 F3：匿名诊断不许带出去）
 *   GET /api/k5/mode   —— 控制口：flush + 报表（**不记 span**，免得污染计数）
 *   GET /api/k5/diagnostics-full —— owner 侧完整诊断（selfCheck detail + 最后几条 span），
 *                                   与匿名路由对照：匿名只报「有没有问题」，工具才报「内容是什么」
 *   GET /api/harness/diagnostics —— 内核的诊断入口，注册在 `webServer` 上且 `auth: anonymous`
 *                                   （证明「浏览器可读」：不带 cookie 也能拿到 JSON）
 *
 * 全部行为由环境变量控制，不改 profile 里的 YAML：
 *   K5_BATCH_MS   定时导出间隔（默认 1000）
 *   K5_QUEUE_SIZE 队列上限（默认内核默认值）
 */
import { trace } from '@opentelemetry/api'

/** 内核源码目录（相对本文件，不写死绝对路径）。 */
const KERNEL_SRC = new URL('../../../src/', import.meta.url)

// 内核是本仓库的 .ts 源码：Node 26 直接跑（类型剥离），这里必须动态 import。
const tracing = await import(new URL('tracing.ts', KERNEL_SRC).href)
const diagnostics = await import(new URL('diagnostics.ts', KERNEL_SRC).href)
const selfCheck = await import(new URL('self-check.ts', KERNEL_SRC).href)

export const name = 'k5-tracer-fixture'
export const inject = []

const TAG = '[k5]'
const ENV = process.env
const BATCH_MS = Number(ENV.K5_BATCH_MS ?? 1000)

const ROUTE_PING = '/api/k5/ping'
const ROUTE_BOOM = '/api/k5/boom'
const ROUTE_TOOL = '/api/k5/tool'
const ROUTE_SECRET = '/api/k5/secret'
const ROUTE_DIAGNOSTICS_FULL = '/api/k5/diagnostics-full'
const ROUTE_MODE = '/api/k5/mode'
const SECRET = ENV.K5_SECRET ?? 'TOPSECRET-K5-9f3a'

function log(line) {
  try {
    process.stderr.write(`${TAG} ${line}\n`)
  } catch {
    /* stderr 坏了也不能影响宿主 */
  }
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function ctorName(value) {
  try {
    return value === null || value === undefined ? String(value) : (value.constructor?.name ?? typeof value)
  } catch {
    return 'unreadable'
  }
}

/** @param {import('@deepseek-ai/cordis').Context} ctx */
export function apply(ctx) {
  const service = tracing.getTracerService({
    source: 'k5-e2e',
    scheduledDelayMillis: BATCH_MS,
    onWarning: (warning) => log(`warning ${warning.kind}: ${warning.message}`),
  })
  const tracer = service.tracer('k5-e2e')

  const registry = selfCheck.createSelfCheckRegistry([
    { id: 'kernel', name: '内核', check: diagnostics.createTracingSelfCheck(service) },
    {
      id: 'k5-e2e',
      name: 'K5 验证插件',
      check: () =>
        selfCheck.selfCheckOf([
          // 自检 detail 会进匿名诊断路由，所以只写文件名、不写绝对路径。
          selfCheck.item('tracer-singleton', typeof service.file === 'string', `span 文件 ${service.file.split('/').pop()}`),
          selfCheck.item('global-untouched', trace.getTracerProvider().constructor.name === 'ProxyTracerProvider', `全局 provider=${ctorName(trace.getTracerProvider())}`),
        ]),
    },
  ])

  // 三条埋点路由 + 一条控制口：都走 connection.fetch（八个旧插件用的就是这条通道）。
  const pingFetch = tracing.wrapFetchRoute(tracer, { route: ROUTE_PING, module: 'k5-e2e' }, async () =>
    json({ ok: true, route: ROUTE_PING, at: new Date().toISOString() }),
  )

  const boomFetch = tracing.wrapFetchRoute(tracer, { route: ROUTE_BOOM, module: 'k5-e2e' }, async () => {
    throw new Error('k5: injected failure (boom route)')
  })

  const double = tracing.wrapTool(tracer, { route: 'double', module: 'k5-e2e' }, async (value) => value * 2)
  const explode = tracing.wrapTool(tracer, { route: 'explode', module: 'k5-e2e' }, async () => {
    throw new Error('k5: injected failure (tool)')
  })

  // 秘密串进 span 属性：用来验证「匿名诊断路由不会把 span 内容带出去」（独立检查 F3）。
  const secretTool = tracing.wrapTool(
    tracer,
    { route: 'search', module: 'k5-e2e', attributes: { 'harness.tool.args': `query=${SECRET}` } },
    async () => ({ hits: 0 }),
  )
  const secretFetch = async () => {
    await secretTool()
    return json({ ok: true, secretEcho: false })
  }

  const toolFetch = async () => {
    const result = { doubled: null, failed: false }
    try {
      result.doubled = await double(21)
    } catch {
      result.doubled = null
    }
    try {
      await explode()
    } catch {
      result.failed = true
    }
    return json({ ok: true, ...result })
  }

  // 控制口：不记 span（否则 e2e 的「几次请求就几条 span」会被自己的探针污染）。
  const modeFetch = async () => {
    await service.forceFlush()
    const stats = service.stats()
    const globalProvider = trace.getTracerProvider()
    let globalSpanRecording = null
    try {
      const span = globalProvider.getTracer('k5-probe').startSpan('probe')
      globalSpanRecording = span.isRecording()
      span.end()
    } catch (error) {
      globalSpanRecording = `error:${String(error?.message ?? error)}`
    }
    return json({
      ok: true,
      pid: process.pid,
      enabled: stats.enabled,
      closed: stats.closed,
      exporterKind: stats.exporterKind,
      file: stats.file,
      exportedSpans: stats.exportedSpans,
      droppedSpans: stats.droppedSpans,
      droppedAfterShutdown: stats.droppedAfterShutdown,
      exportErrors: stats.exportErrors,
      pendingSpans: stats.pendingSpans,
      rotations: stats.rotations,
      maxFileBytes: stats.maxFileBytes,
      maxRotatedFiles: stats.maxRotatedFiles,
      globalProvider: ctorName(globalProvider),
      globalSpanRecording,
      globalProviderFromApi: stats.globalProvider,
      warnings: stats.warnings,
    })
  }

  ctx.inject(['connection'], (scoped) => {
    const conn = scoped.connection
    if (conn === undefined || conn === null || conn.fetch === undefined) {
      log('connection service missing: routes not registered')
      return
    }
    const effect = typeof scoped.effect === 'function' ? scoped.effect.bind(scoped) : ctx.effect.bind(ctx)
    const routes = [
      { path: ROUTE_PING, methods: ['GET'], requestBody: 'buffered', fetch: pingFetch },
      {
        path: ROUTE_BOOM,
        methods: ['GET'],
        requestBody: 'buffered',
        // 路由自己 catch：别赌框架兜底（V5 RESULT 的建议 8）。
        fetch: async (request) => {
          try {
            return await boomFetch(request)
          } catch (error) {
            return json({ ok: false, route: ROUTE_BOOM, error: { message: String(error?.message ?? error) } }, 500)
          }
        },
      },
      { path: ROUTE_TOOL, methods: ['GET'], requestBody: 'buffered', fetch: toolFetch },
      { path: ROUTE_SECRET, methods: ['GET'], requestBody: 'buffered', fetch: secretFetch },
      {
        path: ROUTE_DIAGNOSTICS_FULL,
        methods: ['GET'],
        requestBody: 'buffered',
        // owner 侧：完整快照（含 selfCheck detail 与最后 N 条 span），工具用的就是这个形状。
        fetch: async () => {
          const snapshot = await diagnostics.collectDiagnostics({
            selfChecks: registry,
            tracing: service,
            includeAbsolutePath: true,
          })
          return json({ ok: true, value: snapshot })
        },
      },
      { path: ROUTE_MODE, methods: ['GET', 'POST'], requestBody: 'buffered', fetch: modeFetch },
    ]
    for (const route of routes) {
      try {
        effect(() => conn.fetch.register(route), `k5-e2e: ${route.path}`)
      } catch (error) {
        log(`route ${route.path} registration skipped: ${String(error?.message ?? error)}`)
      }
    }
    log(`routes registered: ${routes.map((route) => route.path).join(', ')}`)
  })

  // 诊断入口注册到 webServer：`auth: 'anonymous'`，浏览器不带 cookie 也能读到 JSON。
  ctx.inject(['webServer'], (scoped) => {
    const server = scoped.webServer
    if (server === undefined || server === null || typeof server.register !== 'function') {
      log('webServer service missing: diagnostics route not registered')
      return
    }
    const effect = typeof scoped.effect === 'function' ? scoped.effect.bind(scoped) : ctx.effect.bind(ctx)
    const route = diagnostics.createDiagnosticsRoute({ selfChecks: registry, tracing: service })
    try {
      effect(
        () => server.register({ kind: route.kind, path: route.path, auth: route.auth, handler: route.handler }),
        'k5-e2e: diagnostics route',
      )
      log(`diagnostics route registered on webServer (anonymous): ${route.path}`)
    } catch (error) {
      log(`diagnostics route registration failed: ${String(error?.message ?? error)}`)
    }
  })

  // 停用：**只有根行**可以关容器级 tracer，而且必须 await（V5 实测：不 await 会丢最后一批）。
  ctx.effect(() => {
    return async () => {
      try {
        await tracing.shutdownTracing()
        log(`shutdownTracing done: exported=${service.stats().exportedSpans} dropped=${service.stats().droppedSpans}`)
      } catch (error) {
        log(`shutdownTracing failed: ${String(error?.message ?? error)}`)
      }
    }
  }, 'k5-e2e: tracer provider (container-level)')
}
