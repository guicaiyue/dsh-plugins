/**
 * 宿主侧的公共类型：Cordis 上下文、日志、skill 服务与 HTTP 形状的**最小**接口。
 *
 * 只声明模块真正用到的成员：这样测试可以用假 ctx 顶上去（不启动 DSH），
 * 而真实 Cordis 上下文在结构上也满足（多余成员不碍事）。
 */

export interface LoggerLike {
  info?: (...args: unknown[]) => void
  warn?: (...args: unknown[]) => void
  error?: (...args: unknown[]) => void
}

/** 日志包装：与旧包一致，消息统一带 `[context-domains] ` 前缀。 */
export function loggerOf(logger: LoggerLike | undefined): (level: keyof LoggerLike, message: string) => void {
  return (level, message) => {
    const fn = logger?.[level]
    if (typeof fn === 'function') fn.call(logger, `[context-domains] ${message}`)
  }
}

export interface AgentSessionLike {
  readonly header?: { readonly cwd?: unknown } | undefined
  readonly meta?: { readonly cwd?: unknown } | undefined
}

export interface SkillsServiceLike {
  list(options?: unknown): Promise<ReadonlyArray<unknown>>
  get(name: string, options?: unknown): Promise<unknown>
  register(definition: unknown): unknown
}

export interface AgentLike {
  readonly id?: string | undefined
  readonly session?: AgentSessionLike | undefined
  readonly ctx?: { readonly get?: (name: string) => unknown } | undefined
}

export interface ResponseLike {
  statusCode?: number
  readonly headersSent?: boolean
  writeHead(status: number, headers: Record<string, string>): void
  end(body?: string): void
}

export interface RequestLike {
  readonly method?: string | undefined
  readonly url?: string | undefined
  readonly headers?: Readonly<Record<string, string | readonly string[] | undefined>> | undefined
  [Symbol.asyncIterator]?(): AsyncIterator<unknown>
}

/** DSH 0.2 的准入栅栏：`requestRejection(req)` 返回状态码或 undefined。 */
export interface ConnectionLike {
  requestRejection?: (request: unknown) => number | undefined
}

export interface RouteRegistration {
  readonly kind: 'prefix' | 'exact'
  readonly path: string
  readonly auth?: 'required' | 'anonymous'
  readonly handler: (request: unknown, response: unknown, peer?: unknown) => unknown
}

export interface WebServerLike {
  register(route: unknown): () => void
}

export interface FiberLike {
  readonly state?: number | undefined
}

export interface EngineLike {
  config?: unknown
  compactPressure?: unknown
}

/** Cordis 服务的内部表（`ctx.reflect.store`）：压缩预算靠它跨 isolate 找活着的引擎。 */
export interface ReflectLike {
  readonly store?: Record<symbol, unknown> | undefined
}

/** 宿主上下文（真实 Cordis Context 的结构子集；测试给假对象）。 */
export interface HostCtx {
  readonly logger?: LoggerLike | undefined
  readonly webServer?: WebServerLike | undefined
  readonly connection?: ConnectionLike | undefined
  readonly reflect?: ReflectLike | undefined
  get?(name: string): unknown
  // Cordis 的事件都是「一个有字段的对象」；宿主侧只按事件名各自取字段，这里不细分
  // （别人怎么传都行，真正的取值在监听器里显式收窄）。
  on?(event: string, handler: (...args: any[]) => unknown, options?: { prepend?: boolean }): unknown
  inject?(names: string[], callback: (ctx: HostCtx) => unknown): unknown
  effect?(fn: () => (() => void) | void, label?: string): unknown
}

/** 读一个可选服务（老代码 `ctx.get?.(name)` 的形状）。 */
export function serviceOf<T>(ctx: HostCtx, name: string): T | undefined {
  try {
    const get = ctx.get
    if (typeof get !== 'function') return undefined
    return get.call(ctx, name) as T | undefined
  } catch {
    return undefined
  }
}
