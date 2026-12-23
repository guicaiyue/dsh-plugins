/**
 * HTTP 鉴权闸：所有宿主路由的统一准入包装。
 *
 * 现状（照八个旧包注册路由的写法，也与 M0 的 V1 结论一致）：
 * - DSH 0.3 的 `ctx.webServer.register` 在派发前按 `route.auth`（默认 `required`）
 *   完成准入，handler 第三参拿到准入后的 peer；匿名路由必须显式写
 *   `auth: 'anonymous'`，否则浏览器读不到。
 * - DSH 0.2 没有 peer，鉴权靠 `ctx.connection.requestRejection(req)`：返回
 *   `undefined` 放行，返回状态码拒绝。
 * - `ctx.connection.fetch.register` 的路由本身已在 Connection 的鉴权栅栏里，
 *   只对 owner Peer 开放，没有匿名口子。
 *
 * 本闸做的事：**默认拒绝**（fail-closed）。只有
 *   1. 路径在匿名白名单里（只有明确列出的才匿名；仅精确匹配，`/*` 表示前缀）；
 *   2. 拿到 DSH 0.3 的准入 peer；
 *   3. DSH 0.2 的 `requestRejection(req)` 返回 `undefined`；
 *   4. 调用方显式提供的凭据校验 `verify(request)` 返回 `true`
 * 才放行；其余一律 401（0.2 明确拒绝时回它给的状态码；校验器抛错 → 401 或 503）。
 * 既没有 peer、也没有 `requestRejection`、也没有 `verify` 时一律 401，不静默放行。
 *
 * 三条约定（不是本闸能校验的东西，但宿主必须知道）：
 * - **peer 约定**：handler 第三参只要 `!== undefined` 就视为「DSH 已准入」，`null` / `false` /
 *   `0` / `''` 也算已准入（只有 `undefined` 算未准入）。这不是本闸在验凭据：DSH 0.3 的
 *   `dsh-host-webserver` 在 `required` 策略下 peer 为 undefined 时自己就回 503，
 *   `anonymous` 给的是不带 peer 的 allow，所以 HTTP 侧伪造不出非 undefined 的 peer。
 * - **路径大小写敏感**：匿名白名单按原样比较 pathname，不做大小写折叠；
 *   `/api/PUBLIC/x` 不会命中 `/api/public/*`。
 * - **`requestRejection` 只为 DSH 0.2 保留**：0.3 上 WebServer 已完成准入、handler 拿 peer，
 *   `connection.requestRejection` 已移除，传了也是死代码；若在 0.3 上误传一个恒放行的
 *   `requestRejection`，它会短路后面的 `verify`。所以 0.3 宿主不要传它。
 */
import { timingSafeEqual } from 'node:crypto'
import {
  writeNodeText,
  type FetchRouteHandler,
  type NodeRequestLike,
  type NodeResponseLike,
  type NodeRouteHandler,
} from './http-types.ts'

export type AuthDenialStatus = 401 | 403 | 503

export type AuthAllowReason = 'anonymous' | 'peer' | 'verified' | 'request-rejection'

export type AuthDenyReason =
  | 'missing-credential'
  | 'rejected'
  | 'request-rejection-failed'
  | 'credential-check-failed'

export type AuthDecision =
  | { readonly allowed: true; readonly reason: AuthAllowReason }
  | { readonly allowed: false; readonly status: AuthDenialStatus; readonly reason: AuthDenyReason }

/** 一次请求的鉴权输入：URL（取 pathname）、方法、请求头。 */
export interface GateRequestLike {
  readonly url?: string | URL | undefined
  readonly method?: string | undefined
  readonly headers?: Headers | Readonly<Record<string, string | readonly string[] | undefined>> | undefined
}

/**
 * DSH 准入结果：0.3 的 peer、或明确的拒绝状态码。
 * `peer` 按文件头的「peer 约定」判断：`!== undefined` 即已准入（`null` / `false` / `0` / `''` 也算）。
 */
export interface GateAdmission {
  readonly peer?: unknown
  readonly rejection?: number | undefined
}

export interface AuthGateOptions {
  /**
   * 匿名白名单（只有明确列出的才匿名）。默认精确匹配 pathname；
   * 以 `/*` 结尾表示该前缀下的全部路径（`*` 单独用表示全部）。
   * 匹配**大小写敏感**（不折叠大小写）。
   */
  readonly anonymous?: readonly string[] | undefined
  /** 显式凭据校验器（例如 `createBearerVerifier` 返回的 Bearer 校验）。 */
  readonly verify?: ((request: GateRequestLike) => boolean | Promise<boolean>) | undefined
  /**
   * DSH 0.2 的 `ctx.connection.requestRejection(req)`（0.3 已移除该 API）。
   * 只为 0.2 兼容保留；0.3 宿主不要传——传了会排在 `verify` 之前，恒放行时会短路 `verify`。
   */
  readonly requestRejection?: ((request: GateRequestLike) => number | undefined) | undefined
}

export interface HttpAuthGate {
  /** 该路径是否在匿名白名单里。 */
  isAnonymous(pathname: string): boolean
  /** 判定一次请求；`admission` 缺省视为「没有凭据」。 */
  authorize(request: GateRequestLike, admission?: GateAdmission): Promise<AuthDecision>
  /** 包一层 node 风格路由 handler（用于 `ctx.webServer.register`）。 */
  wrapNode(path: string, handler: NodeRouteHandler): NodeRouteHandler
  /**
   * 包一层 Fetch 风格 handler。`admission` 可以是固定值，或按请求算的函数
   * （缺省 `{}`，即没有 peer、没有 rejection → fail-closed）。
   */
  wrapFetch(
    path: string,
    handler: FetchRouteHandler,
    admission?: GateAdmission | ((request: Request) => GateAdmission | Promise<GateAdmission>) | undefined,
  ): FetchRouteHandler
}

/** 一条待注册的路由声明。`auth` 缺省为 `required`。 */
export interface KernelRoute {
  readonly kind?: 'exact' | 'prefix' | undefined
  readonly path: string
  readonly auth?: 'required' | 'anonymous' | undefined
  readonly handler: NodeRouteHandler
}

/** 经鉴权闸包装后的路由，可直接交给 `ctx.webServer.register`。 */
export interface GuardedRoute {
  readonly kind: 'exact' | 'prefix'
  readonly path: string
  readonly auth: 'required' | 'anonymous'
  readonly handler: NodeRouteHandler
}

const STATUS_TEXT: Readonly<Record<AuthDenialStatus, string>> = Object.freeze({
  401: 'unauthorized',
  403: 'forbidden',
  503: 'authentication unavailable',
})

interface AnonymousRule {
  readonly path: string
  readonly prefix: boolean
}

/** 规范化 pathname：去掉 query / hash、补前导斜杠、去掉尾部斜杠。 */
export function normalizePathname(input: string): string {
  let path = String(input ?? '').trim()
  const query = path.indexOf('?')
  if (query !== -1) path = path.slice(0, query)
  const hash = path.indexOf('#')
  if (hash !== -1) path = path.slice(0, hash)
  if (path === '') path = '/'
  if (!path.startsWith('/')) path = `/${path}`
  while (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1)
  return path
}

function parseAnonymousRules(list: readonly string[] | undefined): readonly AnonymousRule[] {
  const rules: AnonymousRule[] = []
  for (const raw of list ?? []) {
    const value = String(raw ?? '').trim()
    if (value === '') continue
    if (value === '*') {
      rules.push({ path: '/', prefix: true })
      continue
    }
    if (value.endsWith('/*')) {
      const base = value.slice(0, -2)
      rules.push({ path: normalizePathname(base === '' ? '/' : base), prefix: true })
      continue
    }
    rules.push({ path: normalizePathname(value), prefix: false })
  }
  return rules
}

function matchesAnonymous(rules: readonly AnonymousRule[], pathname: string): boolean {
  const path = normalizePathname(pathname)
  for (const rule of rules) {
    if (rule.prefix) {
      if (rule.path === '/' ? path.startsWith('/') : path === rule.path || path.startsWith(`${rule.path}/`)) {
        return true
      }
    } else if (path === rule.path) {
      return true
    }
  }
  return false
}

function requestPathname(request: GateRequestLike): string {
  const raw = request.url
  if (raw === undefined) return '/'
  try {
    const href = typeof raw === 'string' ? raw : raw.href
    return normalizePathname(new URL(href, 'http://dsh.invalid').pathname)
  } catch {
    return normalizePathname(typeof raw === 'string' ? raw : '/')
  }
}

function toDenialStatus(value: number): AuthDenialStatus {
  if (value === 403) return 403
  if (value === 503) return 503
  return 401
}

/**
 * 读取请求头（大小写不敏感）。`headers` 可以是 `Headers` 或普通对象。
 */
export function readRequestHeader(request: GateRequestLike, name: string): string | undefined {
  const headers = request.headers
  if (headers === undefined || headers === null) return undefined
  const target = name.toLowerCase()
  const maybeHeaders = headers as Headers
  if (typeof maybeHeaders.get === 'function') {
    const value = maybeHeaders.get(target)
    return value === null ? undefined : value
  }
  const record = headers as Readonly<Record<string, string | readonly string[] | undefined>>
  for (const [key, raw] of Object.entries(record)) {
    if (key.toLowerCase() !== target) continue
    if (Array.isArray(raw)) {
      const first: unknown = raw[0]
      return typeof first === 'string' ? first : undefined
    }
    return typeof raw === 'string' ? raw : undefined
  }
  return undefined
}

/**
 * 显式 Bearer 凭据校验器：`Authorization: Bearer <token>`（scheme 大小写不敏感，
 * 值用常量时间比较）。`expectedToken` 为空直接抛错，避免「空 token 也能过」。
 */
export function createBearerVerifier(expectedToken: string): (request: GateRequestLike) => boolean {
  if (typeof expectedToken !== 'string' || expectedToken.trim() === '') {
    throw new TypeError('kernel: bearer token must be a non-empty string')
  }
  const expected = Buffer.from(expectedToken, 'utf8')
  return (request: GateRequestLike): boolean => {
    const header = readRequestHeader(request, 'authorization')
    if (header === undefined) return false
    const match = /^Bearer\s+(.+)$/i.exec(header.trim())
    if (match === null) return false
    const provided = Buffer.from(match[1] ?? '', 'utf8')
    return provided.length === expected.length && timingSafeEqual(provided, expected)
  }
}

export function createHttpGate(options: AuthGateOptions = {}): HttpAuthGate {
  const anonymousRules = parseAnonymousRules(options.anonymous)
  const verify = options.verify
  const requestRejection = options.requestRejection

  async function authorize(request: GateRequestLike, admission: GateAdmission = {}): Promise<AuthDecision> {
    if (matchesAnonymous(anonymousRules, requestPathname(request))) {
      return { allowed: true, reason: 'anonymous' }
    }
    // peer 约定：`!== undefined` 即已准入（null / false / 0 / '' 也算）。DSH 0.3 的 required
    // 策略在 peer 为 undefined 时自己就 503，HTTP 侧伪造不出非 undefined 的 peer，所以这是约定不是校验。
    if (admission.peer !== undefined) return { allowed: true, reason: 'peer' }
    if (admission.rejection !== undefined) {
      return { allowed: false, status: toDenialStatus(admission.rejection), reason: 'rejected' }
    }
    // requestRejection 只用于 DSH 0.2（0.3 已移除该 API、由 WebServer 完成准入）。
    // 0.3 上误传一个恒放行的实现会短路后面的 verify；0.3 宿主不要传。
    if (requestRejection !== undefined) {
      let status: number | undefined
      try {
        status = requestRejection(request)
      } catch {
        return { allowed: false, status: 503, reason: 'request-rejection-failed' }
      }
      if (status === undefined) return { allowed: true, reason: 'request-rejection' }
      return { allowed: false, status: toDenialStatus(status), reason: 'rejected' }
    }
    if (verify !== undefined) {
      let ok = false
      try {
        ok = await verify(request)
      } catch {
        return { allowed: false, status: 401, reason: 'credential-check-failed' }
      }
      if (ok) return { allowed: true, reason: 'verified' }
      return { allowed: false, status: 401, reason: 'missing-credential' }
    }
    return { allowed: false, status: 401, reason: 'missing-credential' }
  }

  function wrapNode(path: string, handler: NodeRouteHandler): NodeRouteHandler {
    const routePath = normalizePathname(path)
    return async (req: NodeRequestLike, res: NodeResponseLike, peer?: unknown): Promise<void> => {
      // 第三参按 peer 约定：undefined = 未准入；其它任何值（含 null / false / 0 / ''）= 已准入。
      const admission: GateAdmission = peer === undefined ? {} : { peer }
      const request: GateRequestLike = {
        method: req.method,
        url: req.url ?? routePath,
        headers: req.headers,
      }
      const decision = await authorize(request, admission)
      if (!decision.allowed) {
        writeNodeText(res, decision.status, STATUS_TEXT[decision.status])
        return
      }
      await handler(req, res, peer)
    }
  }

  function wrapFetch(
    path: string,
    handler: FetchRouteHandler,
    admission?: GateAdmission | ((request: Request) => GateAdmission | Promise<GateAdmission>) | undefined,
  ): FetchRouteHandler {
    const routePath = normalizePathname(path)
    return async (request: Request): Promise<Response> => {
      let resolved: GateAdmission = {}
      if (typeof admission === 'function') resolved = await admission(request)
      else if (admission !== undefined) resolved = admission
      const decision = await authorize(
        {
          method: request.method,
          url: request.url === '' ? routePath : request.url,
          headers: request.headers,
        },
        resolved,
      )
      if (!decision.allowed) {
        return new Response(STATUS_TEXT[decision.status], {
          status: decision.status,
          headers: {
            'content-type': 'text/plain; charset=utf-8',
            'cache-control': 'no-store',
          },
        })
      }
      return handler(request)
    }
  }

  return {
    isAnonymous: (pathname: string) => matchesAnonymous(anonymousRules, pathname),
    authorize,
    wrapNode,
    wrapFetch,
  }
}

/**
 * 把路由声明统一过闸：`auth: 'anonymous'` 的路由进匿名白名单（prefix 路由
 * 覆盖整个子树），其余默认 `required`。返回的 `routes` 可直接逐条注册到
 * `ctx.webServer.register`。
 */
export function createGuardedRoutes(
  routes: readonly KernelRoute[],
  options: AuthGateOptions = {},
): { readonly gate: HttpAuthGate; readonly routes: readonly GuardedRoute[] } {
  const anonymous: string[] = [...(options.anonymous ?? [])]
  for (const route of routes) {
    if (route.auth !== 'anonymous') continue
    const base = normalizePathname(route.path)
    anonymous.push(route.kind === 'prefix' ? `${base}/*` : base)
  }
  const gate = createHttpGate({ ...options, anonymous })
  const guarded: GuardedRoute[] = routes.map((route) => ({
    kind: route.kind ?? 'exact',
    path: route.path,
    auth: route.auth === 'anonymous' ? 'anonymous' : 'required',
    handler: gate.wrapNode(route.path, route.handler),
  }))
  return { gate, routes: guarded }
}

/** 供测试与日志用的拒绝原因文本（与响应体一致）。 */
export function denialText(status: AuthDenialStatus): string {
  return STATUS_TEXT[status]
}
