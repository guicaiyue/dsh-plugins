/**
 * 模块注册表：模块声明 `{ id, name, rows, pages }`，运行时按 DSH Loader 的行
 * 状态（`entry.disabled` 与 `entry.fiber.state`，见 M0 的 V1 结论）算出活跃
 * 模块列表；浏览器端经一条匿名路由读这个列表。
 *
 * 活跃判定：一个模块只要**至少一行**处于 ACTIVE 就算活跃（子行被单独关掉
 * 不影响模块存在，V1 已证）。`rows[0]` 约定为根行，视图里另外给出
 * `rootRow` / `rootActive`：V1 证明根行是浏览器侧的总开关，浏览器可以据此
 * 决定要不要展示该模块的页面。
 *
 * 本文件不引 node 内置模块，浏览器侧同样可用。loader 由调用方传入
 * （宿主写 `ctx.get('loader')`），这样内核不直接碰 DSH 服务名，单测也能注入
 * 假 loader。
 */
import {
  jsonResponse,
  messageOf,
  writeNodeJson,
  type NodeRequestLike,
  type NodeResponseLike,
} from './http-types.ts'

/** Cordis `FiberState` 的数值 → 名字（与 `@deepseek-ai/cordis` 的枚举一致：ACTIVE = 2）。 */
export const FIBER_STATE_NAMES = [
  'PENDING',
  'LOADING',
  'ACTIVE',
  'FAILED',
  'DISPOSED',
  'UNLOADING',
] as const

/** Cordis Loader 一条行的结构子集（`Entry` 的实测形状）。 */
export interface LoaderRow {
  readonly id?: string | undefined
  readonly name?: string | undefined
  readonly options?:
    | {
        readonly id?: string | undefined
        readonly name?: string | undefined
        readonly disabled?: boolean | null | undefined
      }
    | undefined
  readonly disabled?: boolean | null | undefined
  readonly fiber?: { readonly state?: number | string | undefined } | null | undefined
}

/** `ctx.get('loader')` 的结构子集：只需要 `entries()`。 */
export interface LoaderLike {
  entries(): Iterable<LoaderRow>
}

/** 模块声明。`rows` 是它拥有的 Loader 行（id 或 name 都匹配），`rows[0]` 约定为根行。 */
export interface ModuleDescriptor {
  readonly id: string
  readonly name: string
  readonly rows: readonly string[]
  readonly pages: readonly string[]
}

/** 单个声明行的实时状态。 */
export interface ModuleRowStatus {
  /** 模块声明里的行 token。 */
  readonly declared: string
  readonly rowId: string | undefined
  readonly rowName: string | undefined
  readonly present: boolean
  readonly disabled: boolean
  readonly fiberState: string
  readonly active: boolean
}

/** 一个模块的运行时视图（`active` 由调用方列表决定）。 */
export interface ModuleView {
  readonly id: string
  readonly name: string
  readonly pages: readonly string[]
  readonly rows: readonly ModuleRowStatus[]
  readonly activeRows: readonly string[]
  readonly rootRow: string
  readonly rootActive: boolean
  readonly active: boolean
}

export interface ActiveModulesSnapshot {
  readonly loaderAvailable: boolean
  /** 至少一行 ACTIVE 的模块。 */
  readonly modules: readonly ModuleView[]
  /** 声明的模块里没有任何一行 ACTIVE 的（含整行缺失）。 */
  readonly inactive: readonly ModuleView[]
}

export interface ModuleRegistry {
  readonly modules: readonly ModuleDescriptor[]
  find(id: string): ModuleDescriptor | undefined
  /** 全部模块声明的行 token（去重、保持声明顺序）。 */
  rows(): readonly string[]
  /** 全部模块声明的页面 key（去重、保持声明顺序）。 */
  pages(): readonly string[]
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * 建注册表并校验声明：id 唯一、行 token 不跨模块重复、页面 key 全局唯一、
 * 每个模块至少声明一行。返回冻结的副本（共享件不暴露可变状态）。
 */
export function createModuleRegistry(modules: readonly ModuleDescriptor[]): ModuleRegistry {
  if (!Array.isArray(modules)) throw new TypeError('kernel: modules must be an array')
  const ids = new Set<string>()
  const allRows = new Set<string>()
  const allPages = new Set<string>()
  const orderedRows: string[] = []
  const orderedPages: string[] = []
  const frozen: ModuleDescriptor[] = []

  for (const module of modules) {
    if (module === null || typeof module !== 'object') {
      throw new TypeError('kernel: module declaration must be an object')
    }
    if (!isNonEmptyString(module.id)) throw new TypeError('kernel: module id must be a non-empty string')
    if (!isNonEmptyString(module.name)) throw new TypeError(`kernel: module "${module.id}" needs a non-empty name`)
    if (ids.has(module.id)) throw new TypeError(`kernel: duplicate module id "${module.id}"`)
    ids.add(module.id)

    if (!Array.isArray(module.rows) || module.rows.length === 0) {
      throw new TypeError(`kernel: module "${module.id}" must declare at least one loader row`)
    }
    const rows: string[] = []
    for (const row of module.rows) {
      if (!isNonEmptyString(row)) {
        throw new TypeError(`kernel: module "${module.id}" has an empty loader row`)
      }
      if (rows.includes(row)) {
        throw new TypeError(`kernel: module "${module.id}" declares row "${row}" twice`)
      }
      if (allRows.has(row)) {
        throw new TypeError(`kernel: loader row "${row}" is declared by more than one module`)
      }
      rows.push(row)
      allRows.add(row)
      orderedRows.push(row)
    }

    if (!Array.isArray(module.pages)) {
      throw new TypeError(`kernel: module "${module.id}" pages must be an array`)
    }
    const pages: string[] = []
    for (const page of module.pages) {
      if (!isNonEmptyString(page)) {
        throw new TypeError(`kernel: module "${module.id}" has an empty page key`)
      }
      if (pages.includes(page)) {
        throw new TypeError(`kernel: module "${module.id}" declares page "${page}" twice`)
      }
      if (allPages.has(page)) {
        throw new TypeError(`kernel: page key "${page}" is declared by more than one module`)
      }
      pages.push(page)
      allPages.add(page)
      orderedPages.push(page)
    }

    frozen.push(
      Object.freeze({
        id: module.id,
        name: module.name,
        rows: Object.freeze(rows),
        pages: Object.freeze(pages),
      }),
    )
  }

  const byId = new Map(frozen.map((module) => [module.id, module]))
  return {
    modules: Object.freeze(frozen),
    find: (id: string) => byId.get(id),
    rows: () => Object.freeze([...orderedRows]),
    pages: () => Object.freeze([...orderedPages]),
  }
}

function rowTokens(row: LoaderRow): readonly string[] {
  const tokens: string[] = []
  for (const value of [row.id, row.options?.id, row.name, row.options?.name]) {
    if (isNonEmptyString(value) && !tokens.includes(value)) tokens.push(value)
  }
  return tokens
}

/** 行是否被关：`entry.disabled` 是带 getter 的布尔；没有时退回 `options.disabled`。 */
export function isRowDisabled(row: LoaderRow): boolean {
  if (typeof row.disabled === 'boolean') return row.disabled
  if (typeof row.options?.disabled === 'boolean') return row.options.disabled
  return false
}

/** 行的 fiber 状态名；没有 fiber 是 `NO_FIBER`，数字按 Cordis 枚举翻译。 */
export function fiberStateLabel(row: LoaderRow): string {
  const state = row.fiber?.state
  if (typeof state === 'number') return FIBER_STATE_NAMES[state] ?? `STATE_${String(state)}`
  if (typeof state === 'string' && state.trim() !== '') return state.trim().toUpperCase()
  return 'NO_FIBER'
}

function rowStatus(declared: string, row: LoaderRow | undefined): ModuleRowStatus {
  if (row === undefined) {
    return {
      declared,
      rowId: undefined,
      rowName: undefined,
      present: false,
      disabled: false,
      fiberState: 'NO_FIBER',
      active: false,
    }
  }
  const disabled = isRowDisabled(row)
  const fiberState = fiberStateLabel(row)
  return {
    declared,
    rowId: row.id ?? row.options?.id,
    rowName: row.name ?? row.options?.name,
    present: true,
    disabled,
    fiberState,
    active: !disabled && fiberState === 'ACTIVE',
  }
}

function readEntries(loader: LoaderLike | undefined | null): { entries: readonly LoaderRow[]; available: boolean } {
  if (loader === undefined || loader === null) return { entries: [], available: false }
  try {
    return { entries: Array.from(loader.entries()), available: true }
  } catch {
    return { entries: [], available: false }
  }
}

/**
 * 读 Loader 行状态，返回活跃模块快照。
 *
 * `loader` 传 `ctx.get('loader')`（宿主侧）；没有 loader（headless / 启动早期）
 * 时 `loaderAvailable: false`，全部模块进 `inactive`。
 */
export function getActiveModules(
  loader: LoaderLike | undefined | null,
  registry: ModuleRegistry,
): ActiveModulesSnapshot {
  const { entries, available } = readEntries(loader)
  const modules: ModuleView[] = []
  const inactive: ModuleView[] = []

  for (const descriptor of registry.modules) {
    const rows = descriptor.rows.map((declared) =>
      rowStatus(
        declared,
        entries.find((entry) => rowTokens(entry).includes(declared)),
      ),
    )
    const activeRows = rows.filter((row) => row.active).map((row) => row.declared)
    const rootRow = descriptor.rows[0] ?? ''
    const rootActive = activeRows.includes(rootRow)
    // 模块的**第一行（根行）**是模块级开关：关掉它整个模块算不活跃（页面消失、浏览器端不登记页）；
    // 其余行（如外壳模块的 leftpanel 行）只控制各自那部分功能，不影响模块是不是活跃。
    const active = rootActive
    const view: ModuleView = {
      id: descriptor.id,
      name: descriptor.name,
      pages: descriptor.pages,
      rows,
      activeRows,
      rootRow,
      rootActive,
      active,
    }
    if (active) modules.push(view)
    else inactive.push(view)
  }

  return { loaderAvailable: available, modules, inactive }
}

/** 模块列表匿名路由的默认路径（浏览器端 `GET` 它）。 */
export const MODULES_ROUTE_PATH = '/api/harness/modules'

export interface ModulesRouteOptions {
  readonly registry: ModuleRegistry
  /** 宿主侧写 `() => ctx.get('loader')`；拿不到就回 `undefined`。 */
  readonly getLoader: () => LoaderLike | undefined | null
  readonly path?: string | undefined
}

/**
 * 一条匿名路由：`GET` 返回 `{ ok: true, value: ActiveModulesSnapshot }`。
 *
 * `auth` 写死 `'anonymous'`——V1 证明浏览器读列表的路由必须显式匿名，否则
 * 拿不到；这条路由不承载任何敏感数据（只有模块 id/name/pages 与行开关状态），
 * 所以是唯一明确标了匿名的内核路由。
 */
export interface ModulesRoute {
  readonly kind: 'exact'
  readonly path: string
  readonly auth: 'anonymous'
  /** node 风格 handler，可直接交给 `ctx.webServer.register`。 */
  readonly handler: (req: NodeRequestLike, res: NodeResponseLike) => Promise<void>
  /** Fetch 风格等价物（测试 / 其它载体复用同一份响应逻辑）。 */
  readonly fetch: (request: Request) => Promise<Response>
}

export function createModulesRoute(options: ModulesRouteOptions): ModulesRoute {
  const path = options.path ?? MODULES_ROUTE_PATH
  const respond = async (): Promise<Response> => {
    try {
      const value = getActiveModules(options.getLoader(), options.registry)
      return jsonResponse({ ok: true, value }, 200)
    } catch (error) {
      return jsonResponse({ ok: false, error: { code: 'modules-failed', message: messageOf(error) } }, 500)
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
