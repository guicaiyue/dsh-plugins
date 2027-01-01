/**
 * GitNexus 文件监听路由的 HTTP 层。
 *
 * 监听与环境管理两条 exact 路由，`auth: 'required'`（走 kernel 鉴权闸），
 * 再经一层宿主 owner 闸：只有 `peer.principal.kind === 'owner'` 的已认证请求能读仓库列表
 * 或改 opt-in 开关（会话 token / 其他 principal 不够）。这是主机级能力：能启动本机进程。
 *
 * 方法：`GET` 读快照；`PUT` body `{ path: string, enabled: boolean }` 改一个仓库的开关并返回
 * 最新完整快照。成功信封 `{ ok: true, value: snapshot }`，失败 `{ ok: false, error: { code,
 * message } }`；`content-type: application/json; charset=utf-8` + `cache-control: no-store`。
 *
 * 状态码：401（鉴权闸）、403 owner-required、400 invalid-body/invalid-field、404 repo-not-found、
 * 405 method-not-allowed、413 body-too-large、422 not-a-git-repository、503 registry-unavailable、
 * 500 persist-failed/internal。GET 遇到缺失/损坏/不可读注册表仍回 200 + `warning`（绝不把坏
 * 注册表报成干净空列表）。
 */
import { isAbsolute } from 'node:path'

import {
  createGuardedRoutes,
  writeNodeJson,
  type GuardedRoute,
  type NodeRequestLike,
  type NodeResponseLike,
  type NodeRouteHandler,
} from '@dsh-harness/kernel'

import {
  MAX_BODY_BYTES,
  MAX_PATH_LENGTH,
  ROUTE_EFFECT_LABEL,
  ROUTE_PATH,
} from './constants.ts'
import { GitNexusWatchError, messageOf } from './errors.ts'
import type { GitNexusWatchController } from './controller.ts'
import type { LoggerLike } from './types.ts'

interface WatchRequestLike extends NodeRequestLike {
  readonly text?: () => Promise<string>
  [Symbol.asyncIterator]?: () => AsyncIterator<string | Uint8Array>
}

export interface GitNexusWatchRouteHost {
  readonly webServer?: { register(route: unknown): () => void } | undefined
  effect?(factory: () => (() => void) | void, label?: string): unknown
}

export interface GitNexusWatchRouteRegistration {
  readonly route: GuardedRoute
  readonly dispose: () => void
}

function ok(response: NodeResponseLike, value: unknown): void {
  writeNodeJson(response, 200, { ok: true, value })
}

function fail(response: NodeResponseLike, status: number, code: string, message: string): void {
  writeNodeJson(response, status, { ok: false, error: { code, message } })
}

/** 宿主 owner 判定：与 context-domains 的 `isAgentOwner` 同一条约定。 */
export function isOwnerPeer(peer: unknown): boolean {
  if (typeof peer !== 'object' || peer === null) return false
  const principal = (peer as { principal?: unknown }).principal
  return (
    typeof principal === 'object' &&
    principal !== null &&
    (principal as { kind?: unknown }).kind === 'owner'
  )
}

function chunkToBytes(chunk: string | Uint8Array): Uint8Array {
  return typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk
}

async function readJsonBody(request: WatchRequestLike): Promise<Record<string, unknown>> {
  let text: string
  if (typeof request.text === 'function') {
    text = await request.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
      throw new GitNexusWatchError(413, 'body-too-large', `请求体太大（上限 ${String(MAX_BODY_BYTES)} 字节）。`)
    }
  } else {
    const iterator = request[Symbol.asyncIterator]
    if (typeof iterator !== 'function') {
      throw new GitNexusWatchError(400, 'invalid-body', '请求体必须是 JSON 对象。')
    }
    const stream: AsyncIterable<string | Uint8Array> = {
      [Symbol.asyncIterator]: () => iterator.call(request),
    }
    const chunks: Uint8Array[] = []
    let total = 0
    for await (const chunk of stream) {
      const bytes = chunkToBytes(chunk)
      total += bytes.byteLength
      if (total > MAX_BODY_BYTES) {
        throw new GitNexusWatchError(413, 'body-too-large', `请求体太大（上限 ${String(MAX_BODY_BYTES)} 字节）。`)
      }
      chunks.push(bytes)
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const bytes of chunks) {
      merged.set(bytes, offset)
      offset += bytes.byteLength
    }
    text = new TextDecoder().decode(merged)
  }
  if (text.trim() === '') {
    throw new GitNexusWatchError(400, 'invalid-body', '请求体必须是 JSON 对象。')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new GitNexusWatchError(400, 'invalid-body', '请求体不是合法 JSON。')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new GitNexusWatchError(400, 'invalid-body', '请求体必须是 JSON 对象。')
  }
  return parsed as Record<string, unknown>
}

function validatePath(value: unknown): string {
  if (typeof value !== 'string') {
    throw new GitNexusWatchError(400, 'invalid-field', 'path 必须是非空绝对路径字符串。')
  }
  const path = value.trim()
  if (
    path === '' ||
    path.length > MAX_PATH_LENGTH ||
    path.includes('\0') ||
    !isAbsolute(path)
  ) {
    throw new GitNexusWatchError(400, 'invalid-field', 'path 必须是非空绝对路径字符串。')
  }
  return path
}

function validateEnabled(value: unknown): boolean {
  if (typeof value !== 'boolean') {
    throw new GitNexusWatchError(400, 'invalid-field', 'enabled 必须是布尔值。')
  }
  return value
}

/** 构造路由 handler（单测可直接调用，不依赖 webServer）。 */
export function createGitNexusWatchHandler(
  controller: GitNexusWatchController,
  logger?: LoggerLike,
): NodeRouteHandler {
  return async (request: NodeRequestLike, response: NodeResponseLike, peer?: unknown): Promise<void> => {
    const method = String(request.method ?? 'GET').toUpperCase()
    if (!isOwnerPeer(peer)) {
      fail(response, 403, 'owner-required', '只有宿主所有者可以管理 GitNexus 文件监听。')
      return
    }
    try {
      if (method === 'GET') {
        ok(response, await controller.snapshot())
        return
      }
      if (method === 'PUT') {
        const body = await readJsonBody(request as WatchRequestLike)
        const path = validatePath(body.path)
        const enabled = validateEnabled(body.enabled)
        ok(response, await controller.setEnabled(path, enabled))
        return
      }
      writeNodeJson(
        response,
        405,
        { ok: false, error: { code: 'method-not-allowed', message: '只支持 GET 与 PUT。' } },
        { allow: 'GET, PUT' },
      )
    } catch (error) {
      if (error instanceof GitNexusWatchError) {
        fail(response, error.status, error.code, error.message)
        return
      }
      const message = messageOf(error)
      try {
        logger?.warn?.(`gitnexus-watch ${method} failed: ${message}`)
      } catch {
        // 日志失败不影响响应。
      }
      fail(response, 500, 'internal', message)
    }
  }
}

function environmentHandler(controller: GitNexusWatchController): NodeRouteHandler {
  return async (request, response, peer) => {
    if (!isOwnerPeer(peer)) return fail(response, 403, 'owner-required', '只有宿主所有者可以管理 GitNexus。')
    const method = request.method?.toUpperCase() ?? 'GET'
    try {
      if (method === 'POST') {
        const headers = request.headers
        const type = headers instanceof Headers ? headers.get('content-type') : headers?.['content-type']
        if (typeof type !== 'string' || type.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
          return fail(response, 415, 'unsupported-media-type', '安装请求必须使用 application/json。')
        }
        const body = await readJsonBody(request as WatchRequestLike)
        if (Object.keys(body).length) return fail(response, 400, 'invalid-field', '安装不接受自定义参数。')
      } else if (method !== 'GET') {
        return fail(response, 405, 'method-not-allowed', '只支持 GET 与 POST。')
      }
      ok(response, await controller.environment(method === 'POST'))
    } catch (error) {
      if (error instanceof GitNexusWatchError) return fail(response, error.status, error.code, error.message)
      fail(response, 500, 'internal', 'GitNexus 环境操作失败，请检查宿主配置和目录权限。')
    }
  }
}

/** 注册 exact 路由（`auth: 'required'`），返回路由对象与撤销函数。 */
export function registerGitNexusWatchRoute(
  host: GitNexusWatchRouteHost,
  controller: GitNexusWatchController,
  logger?: LoggerLike,
): GitNexusWatchRouteRegistration {
  const handler = createGitNexusWatchHandler(controller, logger)
  const { routes } = createGuardedRoutes([
    { kind: 'exact', path: ROUTE_PATH, auth: 'required', handler },
    { kind: 'exact', path: `${ROUTE_PATH}/environment`, auth: 'required', handler: environmentHandler(controller) },
  ])
  const route = routes[0]
  const environment = routes[1]
  if (route === undefined || environment === undefined) {
    throw new Error('gitnexus-watch: 没有注册出路由（createGuardedRoutes 返回空表）')
  }
  const register = (): (() => void) => {
    const webServer = host.webServer
    if (webServer === undefined || typeof webServer.register !== 'function') return () => {}
    const removeWatch = webServer.register(route)
    try {
      const removeEnvironment = webServer.register(environment)
      return () => {
        try { removeEnvironment() } finally { removeWatch() }
      }
    } catch (error) {
      removeWatch()
      throw error
    }
  }
  let dispose: () => void = () => {}
  if (typeof host.effect === 'function') {
    const disposer = host.effect(register, ROUTE_EFFECT_LABEL)
    dispose = typeof disposer === 'function' ? (disposer as () => void) : () => {}
  } else {
    dispose = register()
  }
  return { route, dispose }
}
