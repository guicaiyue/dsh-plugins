/**
 * memory 模块宿主侧的窄化类型。
 *
 * cordis 的 `ctx` 在运行期是动态服务容器，没有可用的静态类型；这里把「本模块实际用到的那几个面」
 * 逐项写出来（照 `modules/archify/src/host/context.ts` 的写法），改宿主 API 时编译错误集中在这一处。
 */

/** 日志器（DSH 的 logger 服务）。 */
export interface LoggerLike {
  info?(message: string, ...rest: unknown[]): void
  warn?(message: string, ...rest: unknown[]): void
  error?(message: string, ...rest: unknown[]): void
}

/** 宿主 HTTP 响应里本模块用到的面。 */
export interface ResponseLike {
  statusCode?: number
  headersSent?: boolean
  writeHead(status: number, headers?: Record<string, string>): void
  end(body?: unknown): void
  resume?(): void
}

/** 宿主 HTTP 请求里本模块用到的面（可以是 async iterable 的 body）。 */
export interface RequestLike extends AsyncIterable<unknown> {
  method?: string | undefined
  url?: string | undefined
  headers?: Record<string, string | readonly string[] | undefined> | undefined
  resume?(): void
}

/** `ctx.webServer.register` 的路由项（prefix / exact）。 */
export interface RouteSpecLike {
  kind: string
  path: string
  auth?: string
  handler: (req: RequestLike, res: ResponseLike, peer?: unknown) => unknown
}

/** DSH 原生 credentials 服务（只用到 resolve）。 */
export interface CredentialsLike {
  resolve(key: string): Promise<{ value?: string | undefined } | undefined>
}

/** 配置编辑器（`ctx.get('configEditor')`）。 */
export interface ConfigEditorEntryLike {
  options: { id?: string | undefined }
}

export interface ConfigEditorLike {
  entries(): ConfigEditorEntryLike[]
  edit(entry: ConfigEditorEntryLike, merge: (raw: Record<string, unknown> | undefined) => Record<string, unknown>): Promise<unknown>
}

/** 宿主 `ctx`（只列出本模块用到的服务；其余按动态容器处理）。 */
export interface HostCtx {
  readonly logger?: LoggerLike | undefined
  readonly tools?: { register(definition: unknown): unknown } | undefined
  readonly systemPrompt?: { section(section: unknown): unknown } | undefined
  readonly webServer?: { register(route: unknown): () => void } | undefined
  readonly skills?: { registerProvider(create: () => unknown): unknown } | undefined
  readonly connection?: { requestRejection?(request: unknown): number | undefined } | undefined
  readonly credentials?: CredentialsLike | undefined
  readonly fiber?: { entry?: { options?: { id?: string | undefined } | undefined } | undefined } | undefined
  inject?(dependencies: readonly string[], run: (ctx: HostCtx) => void): unknown
  effect?(run: () => (() => void) | void, label?: string): unknown
  get?(name: string): unknown
  on?(event: string, handler: (...args: any[]) => unknown, options?: { prepend?: boolean }): unknown
}

/** 插件配置（profile 的行 config；字段见 README）。 */
export interface MemoryConfig {
  dataDir?: string | undefined
  proxy?: string | null | undefined
  root?: string | undefined
  python?: string | undefined
  hooks?: boolean | undefined
  skills?: boolean | undefined
  project?: boolean | undefined
  projectDir?: unknown
  HORON_EMBEDDING_BASE_URL?: string | undefined
  HORON_EMBEDDING_MODEL?: string | undefined
  HORON_EMBEDDING_DIMENSIONS?: string | undefined
  HORON_NAMER_BASE_URL?: string | undefined
  HORON_NAMER_MODEL?: string | undefined
  HORON_JEV_BASE_URL?: string | undefined
  HORON_JEV_MODEL?: string | undefined
  [key: string]: unknown
}

/** 一次工具调用的执行上下文（只读用到 cwd / 会话 id / signal）。 */
export interface ToolExecLike {
  agent?: {
    id?: unknown
    session?: { header?: { cwd?: unknown; parentSession?: unknown } | undefined } | undefined
  } | undefined
  signal?: AbortSignal | undefined
}

/** `horon` 工具的运行期统计（index.js 的状态接口也读它）。 */
export interface HarnessStats {
  calls: number
  denied: number
  failed: number
  lastError: string | null
  degraded: boolean
}

/** 传给 harness 半边（工具 / 提示词 / 钩子）的配置。 */
export interface HarnessConfig {
  hooks?: boolean | undefined
  skills?: boolean | undefined
  project?: boolean | undefined
  projectDir?: string | undefined
  root?: string | undefined
  python?: string | undefined
  stats?: HarnessStats | undefined
  projectMissLog?: string | undefined
  env?: Record<string, string> | undefined
  ensureRuntime?: (() => Promise<string | undefined>) | undefined
  [key: string]: unknown
}
