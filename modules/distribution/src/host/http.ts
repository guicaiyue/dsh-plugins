/**
 * 认证栅栏里的 Host Fetch 路由（搬自旧包 `packages/dsh-plugin-updater/lib/http.js`）。
 *
 * 冻结路由 `GET/POST /api/plugin-updater/state` 行为不变：
 * - GET 的 `?refresh=1`、POST 的 `{"refresh":true}` 都强制刷新 Releases 缓存；
 * - 非 GET/POST → 405；POST body 不是 JSON → 400；`updater.state()` 抛错 → 500；
 * - 响应 `content-type: application/json; charset=utf-8`、`cache-control: no-store`。
 *
 * 本轮新增 `POST /api/plugin-updater/update`：浏览器页面没有旧包的 `remote.pluginManager`
 * 可用（新架构的页面组件拿不到 ctx），所以「安装更新」也走 Host 认证路由，由 Host 侧
 * `updater.updatePackage` 交给 `pluginManager.installBundle`。body `{ name?, all?, refresh? }`，
 * 返回 `{ ok, value: { results } }`（逐项 `{status:'updated'|'up-to-date'|'failed'}`）。
 */

import { jsonResponse, messageOf } from '@dsh-harness/kernel'
import { STATE_PATH, UPDATE_PATH } from '../shared/constants.ts'
import { SELF_ENTRY } from './config.ts'
import type { FetchRouteHandler } from '@dsh-harness/kernel'
import type { ConnectionLike, HostCtx, LoggerLike } from './types.ts'
import type { UpdatePackageResult, Updater } from './updater.ts'

export { STATE_PATH, UPDATE_PATH }

const LABEL = 'harness-distribution: update routes'

export type UpdateOutcome =
  | UpdatePackageResult
  | { readonly status: 'failed'; readonly name: string; readonly error: string }

function methodOf(request: Request): string {
  return String(request.method ?? 'GET').toUpperCase()
}

export async function handleStateRequest(request: Request, updater: Updater): Promise<Response> {
  const method = methodOf(request)
  if (method !== 'GET' && method !== 'POST') {
    return jsonResponse(
      { ok: false, error: { code: 'method-not-allowed', message: 'GET or POST only' } },
      405,
    )
  }
  let force = false
  if (method === 'GET') {
    try {
      force = new URL(request.url).searchParams.get('refresh') === '1'
    } catch {
      force = false
    }
  } else {
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return jsonResponse(
        { ok: false, error: { code: 'invalid-body', message: 'body must be JSON' } },
        400,
      )
    }
    force =
      body !== null && typeof body === 'object' && (body as { refresh?: unknown }).refresh === true
  }
  try {
    return jsonResponse({ ok: true, value: await updater.state({ force }) })
  } catch (error) {
    return jsonResponse(
      { ok: false, error: { code: 'state-failed', message: messageOf(error) } },
      500,
    )
  }
}

export async function handleUpdateRequest(request: Request, updater: Updater): Promise<Response> {
  if (methodOf(request) !== 'POST') {
    return jsonResponse(
      { ok: false, error: { code: 'method-not-allowed', message: 'POST only' } },
      405,
    )
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return jsonResponse(
      { ok: false, error: { code: 'invalid-body', message: 'body must be JSON' } },
      400,
    )
  }
  const record =
    body !== null && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null
  const all = record?.all === true
  const name = typeof record?.name === 'string' ? record.name.trim() : ''
  if (!all && name === '') {
    return jsonResponse(
      {
        ok: false,
        error: { code: 'invalid-request', message: 'action "update" needs name, or all=true' },
      },
      400,
    )
  }
  // 单包：`all=true` 与点名本合包是同一件事（受管清单恒为一条），不再遍历清单。
  const selector = all ? SELF_ENTRY.name : name
  const results: UpdateOutcome[] = []
  try {
    results.push(await updater.updatePackage(selector, { force: record?.refresh === true }))
  } catch (error) {
    results.push({ status: 'failed', name: selector, error: messageOf(error) })
  }
  return jsonResponse({ ok: results.every((item) => item.status !== 'failed'), value: { results } })
}

interface RouteSpec {
  readonly path: string
  readonly methods: readonly string[]
  readonly requestBody: 'buffered'
  readonly fetch: FetchRouteHandler
}

/**
 * 把状态路由与更新路由注册进 Connection 的已认证 Fetch 路由表。
 * 缺 inject / connection / fetch 时静默跳过；注册抛错只 warn（不影响宿主启动）。
 */
export function registerHttp(ctx: HostCtx, updater: Updater, logger: LoggerLike): void {
  ctx.inject(['connection'], (scoped) => {
    const conn: ConnectionLike | undefined = scoped.connection
    const fetchTable = conn?.fetch
    const register = fetchTable?.register
    if (typeof register !== 'function') return
    const specs: readonly RouteSpec[] = [
      {
        path: STATE_PATH,
        methods: ['GET', 'POST'],
        requestBody: 'buffered',
        fetch: (request) => handleStateRequest(request, updater),
      },
      {
        path: UPDATE_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: (request) => handleUpdateRequest(request, updater),
      },
    ]
    const install = (): (() => void) => {
      const disposers: (() => void)[] = []
      for (const spec of specs) {
        const dispose: unknown = register.call(fetchTable, spec)
        if (typeof dispose === 'function') disposers.push(dispose as () => void)
      }
      return () => {
        for (const dispose of disposers) {
          try {
            dispose()
          } catch {
            // 清理失败不影响其它路由。
          }
        }
      }
    }
    const effect =
      typeof scoped.effect === 'function'
        ? scoped.effect.bind(scoped)
        : typeof ctx.effect === 'function'
          ? ctx.effect.bind(ctx)
          : undefined
    try {
      if (effect !== undefined) effect(install, LABEL)
      else install()
    } catch (error) {
      logger.warn?.(`update route registration skipped: ${messageOf(error)}`)
    }
  })
}
