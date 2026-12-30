/**
 * 前缀 HTTP 路由的注册与鉴权：`/context-domains/api` 整棵子树在 DSH 认证栅栏里
 * （`auth: 'required'`，没有匿名端点）。
 *
 * 准入交给共享内核的 `createGuardedRoutes`（一条 prefix 路由 → 包一层鉴权闸）：
 *   - DSH 0.3：WebServer 先按 `route.auth` 准入，handler 第三参是 peer；有 peer 才放行；
 *   - DSH 0.2：`connection.requestRejection(req)` 返回 undefined 或拒绝状态码（tool 兼容保留）；
 *   - 两者都没有：fail-closed 401（内核的默认判定）。
 * 浏览器半边没有 typert 代码生成，所以走同源 fetch + 前缀路由（dsh-file-activity / horon-web 同款）。
 */
import {
  createGuardedRoutes,
  lazyNodeRoute,
  moduleTracer,
  type NodeRequestLike,
  type NodeResponseLike,
} from '@dsh-harness/kernel'
import { loggerOf, serviceOf, type ConnectionLike, type HostCtx } from '../types.ts'
import { isAgentOwner, isAgentSameOrigin } from '../agents/access.ts'
import { parseAgentJson } from '../agents/json.ts'
import { createAgentHandlers } from './agents.ts'
import { createCatalog, createCatalogHandlers } from './catalog.ts'
import { createObserveHandlers } from './observe.ts'
import { createPresetHandlers } from './presets.ts'
import { createSkillHandlers } from './skills.ts'
import {
  fail,
  PREFIX,
  readJson,
  ROUTE_EFFECT_LABEL,
  type HandlerMap,
  type HttpDeps,
  type HttpRequest,
} from './types.ts'

/** 取 DSH 0.2 的准入服务：`ctx.connection` 未注入时属性访问可能抛，兜一层 `get`。 */
export function connectionOf(ctx: HostCtx): ConnectionLike | undefined {
  try {
    if (ctx.connection !== undefined) return ctx.connection
  } catch {
    /* 未注入的服务访问可能抛；退回 ctx.get */
  }
  return serviceOf<ConnectionLike>(ctx, 'connection')
}

export interface HttpSurface {
  /** `ctx.effect` 的返回值（撤销路由用；没有 effect 能力时是 register 的 disposer）。 */
  readonly disposer: unknown
  readonly catalog: (url?: { searchParams?: { get(name: string): string | null } }) => Promise<unknown>
}

export function registerHttp(ctx: HostCtx, deps: HttpDeps): HttpSurface {
  const log = loggerOf(deps.logger ?? ctx.logger)
  const handlers: HandlerMap = {
    ...createCatalogHandlers(ctx, deps),
    ...createPresetHandlers(ctx, deps),
    ...createSkillHandlers(ctx, deps),
    ...createAgentHandlers(ctx, deps.agents),
    ...createObserveHandlers(ctx, deps.blankCache, deps.titleCache),
  }

  const dispatch = async (req: NodeRequestLike, res: NodeResponseLike, peer?: unknown): Promise<void> => {
    const request = req as HttpRequest
    let agentRoute = false
    let observeRoute = false
    try {
      const url = new URL(request.url ?? '/', 'http://dsh.invalid')
      const route = url.pathname.slice(PREFIX.length) || '/'
      agentRoute = route === '/agents' || route.startsWith('/agents/')
      observeRoute = route === '/observe' || route.startsWith('/observe/')
      if (agentRoute && !isAgentOwner(peer)) {
        fail(res, 403, 'agent-owner-required', '只有宿主所有者可以访问自定义 Preset。')
        return
      }
      if (observeRoute && !isAgentOwner(peer)) {
        fail(res, 403, 'agent-owner-required', '只有宿主所有者可以访问会话观测。')
        return
      }
      if (agentRoute && request.method === 'POST' && !isAgentSameOrigin(request)) {
        fail(res, 403, 'origin-forbidden', '自定义 Preset 写入仅接受同源请求。')
        return
      }
      const key = `${request.method ?? 'GET'} ${route}`
      const handler = handlers[key]
      if (handler === undefined) {
        fail(res, 404, 'not-found', agentRoute ? '找不到 Preset 接口。' : observeRoute ? '找不到会话观测接口。' : `no route for ${key}`)
        return
      }
      const body = request.method === 'POST' ? await readJson(request, agentRoute ? parseAgentJson : undefined) : {}
      await handler(request, res, url, body, peer)
    } catch (error) {
      const status = Number.isInteger((error as { status?: unknown })?.status)
        ? ((error as { status: number }).status)
        : 500
      if (agentRoute) {
        fail(res, status, status === 500 ? 'internal' : 'bad-request',
          status === 413 ? 'Preset 请求体过大。' : status === 400 ? 'Preset 请求格式无效。' : '无法处理自定义 Preset 请求。')
        return
      }
      log('warn', `${request.method ?? 'GET'} ${request.url ?? '/'} failed: ${(error as Error)?.message ?? String(error)}`)
      fail(
        res,
        status,
        status === 500 ? 'internal' : 'bad-request',
        (error as Error)?.message ?? String(error),
      )
    }
  }

  const connection = connectionOf(ctx)
  const requestRejection =
    typeof connection?.requestRejection === 'function' ? connection.requestRejection : undefined
  // 本地 span：`/context-domains/api/*` 每次请求记一条（路由名 / 方法 / 状态码，**不记参数值**）。
  // tracer 在请求时才解析（根行 `harness` 服务可能晚于本行 apply）；拿不到就裸跑 dispatch。
  const tracedDispatch = lazyNodeRoute(
    () => moduleTracer(ctx, 'context-domains'),
    { route: `${PREFIX}/*`, module: 'context-domains' },
    dispatch,
  )
  // 鉴权级别是冻结面：`auth: 'required'`，整棵子树都要过准入（`anonymous` 是回归红线）。
  const { routes } = createGuardedRoutes(
    [{ kind: 'prefix', path: PREFIX, auth: 'required', handler: tracedDispatch }],
    requestRejection === undefined
      ? {}
      : { requestRejection: (request) => requestRejection.call(connection, request) },
  )
  const route = routes[0]
  if (route === undefined) throw new Error('context-domains: 没有注册出路由（createGuardedRoutes 返回空表）')

  const registerRoute = (): (() => void) => {
    if (ctx.webServer === undefined) return () => {}
    return ctx.webServer.register(route)
  }
  const disposer = typeof ctx.effect === 'function' ? ctx.effect(registerRoute, ROUTE_EFFECT_LABEL) : registerRoute()

  return { disposer, catalog: createCatalog(ctx, deps) }
}
