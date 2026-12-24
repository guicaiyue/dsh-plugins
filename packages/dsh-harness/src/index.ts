/**
 * dsh-harness 根行（cordis.patch.yml 里 `name: dsh-harness` 的那一行）。
 *
 * 根行做四件事：
 *   1. 提供最小内核（`ctx.provide('harness', kernel)`），模块行从 `ctx.get('harness')`
 *      拿 `registerSelfCheck` 与 `tracer`；
 *   2. 注册匿名路由 `GET /api/harness/registry`，让浏览器端唯一的 client 模块知道各模块
 *      行开没开、该登记哪些页面（M0 V1 结论：浏览器端只能通过根行的路由问行状态）；
 *   3. 注册匿名诊断路由 `GET /api/harness/diagnostics`（**脱敏摘要**：模块名、检查项名
 *      与 ok、时间、计数；没有绝对路径 / 环境变量 / 堆栈 / 数据内容）与 owner 侧的
 *      `harness_diagnostics` 工具（详细快照 + span 文件绝对路径）；
 *   4. 租一份容器级 tracer（`acquireTracer`），span 落 `$DSH_HOME/harness-spans/spans.jsonl`
 *      （kernel 的文件导出器自带大小上限与轮转）。根行的两条路由与诊断工具都包了 span。
 *
 * 注意：浏览器模块只挂在包根行（M0 V1 结论）；模块行（`dsh-harness/<subpath>`）
 * 只带宿主入口，不声明 dsh.client。
 */
import {
  acquireTracer,
  createDiagnosticsRoute,
  createDiagnosticsTool,
  DIAGNOSTICS_ROUTE_PATH,
  writeNodeJson,
  wrapNodeRoute,
  wrapTool,
  type NodeRequestLike,
  type NodeResponseLike,
  type TracerService,
} from '@dsh-harness/kernel'
import { REGISTRY_PATH } from './generated/modules'
import { createKernel } from './kernel'

export const name = 'dsh-harness'

/** webServer 提供路由注册；loader 用 ctx.get('loader') 现读，不需要 inject。 */
export const inject = ['webServer']

/** span 文件：`$DSH_HOME/harness-spans/spans.jsonl`（上限/轮转由 kernel 的 span-file 管）。 */
export const SPAN_PACKAGE_DIR = 'harness-spans'
export const SPAN_FILE_NAME = 'spans.jsonl'

interface ToolsLike {
  register(definition: unknown): unknown
}

interface ContextLike {
  readonly webServer: { register: (route: unknown) => () => void }
  effect: (fn: () => (() => void) | void, label?: string) => unknown
  provide: (name: string, value: unknown) => () => void
  get: (name: string) => unknown
  inject?: (deps: readonly string[], run: (scope: ContextLike) => unknown) => unknown
  readonly tools?: ToolsLike | undefined
  readonly logger?: { info?: (...args: unknown[]) => void; warn?: (...args: unknown[]) => void }
}

/** 根行入口。入口可重入：所有初始化都放在 apply 里，副作用包在 ctx.effect 中。 */
export function apply(ctx: ContextLike): void {
  // 租一份容器级 tracer：同一份 span 文件只有一个 provider，引用计数到 0 才真的关。
  const lease = acquireTracer({
    source: 'kernel',
    packageDir: SPAN_PACKAGE_DIR,
    fileName: SPAN_FILE_NAME,
  })
  const service: TracerService = lease.service
  ctx.effect(() => () => void lease.release(), 'dsh-harness: tracer lease')

  const kernel = createKernel(ctx, { tracer: service })
  ctx.provide('harness', kernel)

  const tracer = service.tracer('kernel')

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: REGISTRY_PATH,
        auth: 'anonymous',
        handler: wrapNodeRoute(
          tracer,
          { route: REGISTRY_PATH, module: 'kernel' },
          (_request: NodeRequestLike, response: NodeResponseLike) => {
            writeNodeJson(response, 200, kernel.getRegistry(), { 'cache-control': 'no-store' })
          },
        ),
      }),
    'dsh-harness: module registry route',
  )

  // 匿名诊断路由：脱敏摘要（模块名 + 检查项名与 ok），详情只走工具。
  const diagnosticsRoute = createDiagnosticsRoute({
    selfChecks: kernel.selfChecks,
    tracing: service,
    itemNames: true,
  })
  ctx.effect(
    () =>
      ctx.webServer.register({
        ...diagnosticsRoute,
        handler: wrapNodeRoute(tracer, { route: DIAGNOSTICS_ROUTE_PATH, module: 'kernel' }, diagnosticsRoute.handler),
      }),
    'dsh-harness: diagnostics route',
  )

  // owner 侧诊断工具：详细快照（含 span 文件绝对路径），参数只有 spanTail。
  const registerTool = (toolsCtx: ContextLike): void => {
    const tools = toolsCtx.tools
    if (tools === undefined || typeof tools.register !== 'function') return
    try {
      const tool = createDiagnosticsTool({ selfChecks: kernel.selfChecks, tracing: service })
      const execute = wrapTool(tracer, { route: tool.name, module: 'kernel' }, tool.execute)
      const definition = {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        output: {
          schema: { type: 'string' },
          render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
        },
        execute: async (args: unknown): Promise<string> => {
          const result = await execute(args as Readonly<Record<string, unknown>> | undefined)
          return JSON.stringify(result, null, 2)
        },
      }
      const install = (): (() => void) | void => tools.register(definition) as (() => void) | void
      if (typeof toolsCtx.effect === 'function') {
        toolsCtx.effect(() => install(), 'dsh-harness: harness_diagnostics tool')
      } else {
        install()
      }
    } catch (error) {
      ctx.logger?.warn?.(
        'dsh-harness: harness_diagnostics 工具注册跳过：%s',
        error instanceof Error ? error.message : String(error),
      )
    }
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (scope: ContextLike) => registerTool(scope ?? ctx))
  } else if (ctx.tools !== undefined) {
    registerTool(ctx)
  }

  ctx.logger?.info?.('dsh-harness: root row ready (registry at %s)', REGISTRY_PATH)
}
