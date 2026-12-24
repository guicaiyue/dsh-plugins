/**
 * 分发模块宿主侧用到的外部服务的最小类型面（只声明用到的部分）。
 *
 * 旧包用 JS 的鸭子类型；搬进 TypeScript 后把这几处收成接口，测试里的假 ctx / 假
 * `pluginManager` 结构上满足它们即可（不 import 任何 DSH 包）。
 */

export interface LoggerLike {
  warn?(message: string): void
}

/** `pluginManager.listBundles` 返回的 bundle 行（字段都按 unknown 收，再收窄）。 */
export interface BundleLike {
  readonly name?: unknown
  readonly installed?: unknown
  readonly version?: unknown
  readonly availability?: unknown
  readonly source?: unknown
  readonly enabled?: unknown
  readonly error?: { readonly code?: unknown } | null | undefined
}

export interface InstallBundleOptions {
  readonly enabled: boolean
  readonly expected: { readonly name: string; readonly version: string }
}

export interface PluginManagerLike {
  listBundles?(options: { readonly names: readonly string[] }): Promise<unknown> | unknown
  installBundle?(spec: string, options: InstallBundleOptions): Promise<unknown> | unknown
}

/** `connection.fetch.register` 用到的子集（已认证 Fetch 路由）。 */
export interface ConnectionLike {
  readonly fetch?: {
    register?(options: {
      readonly path: string
      readonly methods: readonly string[]
      readonly requestBody: 'buffered'
      readonly fetch: (request: Request) => Response | Promise<Response>
    }): unknown
  } | null | undefined
}

/** `tools.register` 用到的子集。 */
export interface ToolDefinitionLike {
  readonly name: string
  readonly description: string
  readonly parameters: Record<string, unknown>
  readonly output: {
    readonly schema: unknown
    readonly render: (args: unknown, value: unknown) => readonly unknown[]
  }
  execute(args: unknown): Promise<string>
}

export interface ToolsLike {
  register?(definition: ToolDefinitionLike): (() => void) | void
}

/** `ctx.inject` 回调拿到的 scoped 上下文（按需取服务）。 */
export interface HostScope {
  readonly pluginManager?: PluginManagerLike | undefined
  readonly connection?: ConnectionLike | undefined
  readonly tools?: ToolsLike | undefined
  effect?(fn: () => (() => void) | void, label?: string): unknown
}

/** 宿主行 `apply` 收到的 Cordis ctx 的最小面。 */
export interface HostCtx {
  inject(services: readonly string[], callback: (scoped: HostScope) => void): unknown
  effect?(fn: () => (() => void) | void, label?: string): unknown
  /** 读根行 kernel 服务（自检登记用 `get('harness')`）；测试桩可以没有。 */
  get?(name: string): unknown
  readonly logger?: LoggerLike | undefined
}
