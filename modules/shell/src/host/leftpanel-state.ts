/**
 * dsh-harness/leftpanel —— 左侧面板（旧包 `@xirizhi/dsh-leftpanel`）的宿主半边。
 *
 * 两件事，都只关于左栏的形状：记住用户隐藏了哪些面板入口，以及「集合」模式开没开、
 * 当前指向哪个入口。两者通过一条路由交给浏览器半边。
 *
 * 为什么非要宿主半边：行列表是浏览器拼的，但隐藏集要在刷新后活下来、并且能在第一行
 * 绘制前读到。放在这里（而不是 `localStorage`）让每个 profile 只有一份权威状态；
 * `localStorage` 只是首屏镜像（见浏览器半边的 `mirror.ts`）。
 *
 * 数据兼容（冻结）：文件仍是 `$DSH_HOME/left-panel.json`，文档仍是
 * `{ version: 1, hidden: string[], collection: { enabled, selectedId } }`，路由仍是
 * `/api/left-panel/state`，GET/POST 的响应形状与旧包逐字段一致。老文件（没有
 * `collection` 键、有多余字段、`hidden` 里带脏 id）按同一套归一化规则读。
 *
 * 路由在 DSH 的认证栅栏里（`auth: 'required'`，与旧包挂在 `connection.fetch` 栅栏里等价）：
 * 只有本主机已认证的页面能读写。`libs/kernel` 的鉴权闸再包一层（fail-closed）。
 */
import { join } from 'node:path'

import {
  JsonFileError,
  createGuardedRoutes,
  messageOf,
  readJsonFile,
  resolveDshHome,
  writeJsonFile,
  writeNodeJson,
  type NodeRequestLike,
  type NodeResponseLike,
} from '@dsh-harness/kernel'

/** 浏览器半边读写的那条路由（对外契约，见 tools/contract-guard/identifiers.json）。 */
export const STATE_PATH = '/api/left-panel/state'

/** 落盘文档的版本号（旧包同值；变了等于换格式）。 */
export const STATE_VERSION = 1

/** effect 标签：路由注册可被 ctx.effect 清理，标签里带旧包的名字便于排查。 */
export const ROUTE_EFFECT_LABEL = 'left-panel: state route'

/** 单次请求体上限（字节）：这份文档只有几十字节，上限只为不让人灌爆内存。 */
export const MAX_BODY_BYTES = 64 * 1024

/** 集合设置。`enabled` 缺省为开（老文件等于新装）。 */
export interface CollectionSetting {
  readonly enabled: boolean
  readonly selectedId: string | null
}

/** 落盘/对外的那一份文档。 */
export interface LeftpanelDocument {
  readonly version: number
  readonly hidden: readonly string[]
  readonly collection: CollectionSetting
}

/** POST 的补丁：省略的一半表示「别动它」。 */
export interface LeftpanelPatch {
  readonly hidden?: unknown
  readonly collection?: unknown
}

export interface LeftpanelLogger {
  warn?(message: string): void
}

/**
 * 集合设置的默认值。
 *
 * 集合模式是新装的默认：面板行折成一行「集合」，新 profile 起来就是安静的一条。
 * 它只是展示选择 —— 关掉就恢复普通行列表，什么也没注销。
 */
export const COLLECTION_DEFAULT: CollectionSetting = Object.freeze({ enabled: true, selectedId: null })

/** `$DSH_HOME/left-panel.json`（文件名是冻结标识，别改）。 */
export function resolveStateFile(homeDir: string = resolveDshHome()): string {
  return join(homeDir, 'left-panel.json')
}

/**
 * 把任何东西强制成这份插件存的 id 列表。
 *
 * id 是插槽条目 id：短、可打印、不带空白。别的都丢掉而不是报错，手改坏的文件
 * 不该把页面卡死。排序 + 去重让「隐藏集」只有一个写法（旧包同规则）。
 */
export function normalizeHidden(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const ids = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const id = entry.trim()
    if (id === '' || id.length > 120 || /\s/.test(id)) continue
    ids.add(id)
  }
  return [...ids].sort()
}

/**
 * 把任何东西强制成集合设置。
 *
 * `enabled` 缺省为开：没带这个键的文档（这个功能之前写的每一份）必须像新装一样，
 * 而不是像用户关掉了它。不是干净 id 的 `selectedId` 丢掉而不是修正，手改坏的文件
 * 不能让行渲染出任意东西。
 */
export function normalizeCollection(value: unknown): CollectionSetting {
  const source = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const enabled = source.enabled === undefined ? COLLECTION_DEFAULT.enabled : source.enabled === true
  const raw = typeof source.selectedId === 'string' ? source.selectedId.trim() : ''
  const selectedId = raw === '' || raw.length > 120 || /\s/.test(raw) ? null : raw
  return { enabled, selectedId }
}

/** 归一化一整份文档（读盘、写盘、响应都用它，保证只有一种形状）。 */
export function normalizeDocument(value: unknown): LeftpanelDocument {
  const source = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    version: STATE_VERSION,
    hidden: normalizeHidden(source.hidden),
    collection: normalizeCollection(source.collection),
  }
}

export interface LeftpanelStore {
  readonly file: string
  read(): Promise<LeftpanelDocument>
  /**
   * 按补丁合并写：省略的一半保留**写入那一刻**缓存里的值。
   *
   * 这就是并发 POST `hidden` 与 `collection` 丢更新的修法（K12a 独立复现的 bug ②）：
   * 旧实现先在 handler 里 `await store.read()` 拿快照，再把两个半区一起写下去；
   * 两个请求交错时后写的那个会拿旧快照覆盖掉前一个改的那一半。现在读取与合并
   * 都在同一条串行链里做，第二个请求读到的是第一个已经落地的结果。
   */
  patch(patch: LeftpanelPatch): Promise<LeftpanelDocument>
  /** 旧包签名的薄封装（写隐藏集，集合设置省略时保留）。 */
  write(hidden: unknown, collection?: unknown): Promise<LeftpanelDocument>
}

export interface LeftpanelStoreOptions {
  readonly homeDir?: string
  readonly logger?: LeftpanelLogger
}

/**
 * 持久化文档，按需加载的缓存。
 *
 * 第一次读之后读是便宜的。写全部串行在同一条 promise 链上：两个快速切换不会把
 * 一个旧读和一个新写交错；每次写都经 kernel 的原子写（临时文件 + rename + 0600），
 * 崩在写一半不会留下截断的文档。
 */
export function createLeftpanelStore(options: LeftpanelStoreOptions = {}): LeftpanelStore {
  const file = resolveStateFile(options.homeDir)
  /** 已加载的文档；`undefined` = 还没读过。 */
  let cache: LeftpanelDocument | undefined
  /** 写链：一次只有一个写在跑；失败不把链毒死，后续写照常。 */
  let chain: Promise<unknown> = Promise.resolve()

  async function load(): Promise<LeftpanelDocument> {
    if (cache !== undefined) return cache
    try {
      const parsed = await readJsonFile<unknown>(file)
      cache = normalizeDocument(parsed)
    } catch (error) {
      // 文件不存在是正常首跑；坏文件是数据问题不是传输失败 —— 从干净状态起步，
      // 在日志里说一次。
      if (!(error instanceof JsonFileError && error.code === 'not-found')) {
        options.logger?.warn?.(`ignoring unreadable state file: ${messageOf(error)}`)
      }
      cache = { version: STATE_VERSION, hidden: [], collection: { ...COLLECTION_DEFAULT } }
    }
    return cache
  }

  function serialized(task: () => Promise<LeftpanelDocument>): Promise<LeftpanelDocument> {
    const next = chain.then(task)
    // 一次写失败不该让后续写永远拿到 rejected 的链。
    chain = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  async function applyPatch(patch: LeftpanelPatch): Promise<LeftpanelDocument> {
    const current = await load()
    const next: LeftpanelDocument = {
      version: STATE_VERSION,
      hidden: patch.hidden === undefined ? current.hidden : normalizeHidden(patch.hidden),
      // 只写隐藏集时不能把集合设置重置回默认：省略的一半表示「保持原样」。
      collection: patch.collection === undefined ? current.collection : normalizeCollection(patch.collection),
    }
    await writeJsonFile(file, next)
    cache = next
    return next
  }

  return {
    file,
    read: load,
    patch: (patch) => serialized(async () => applyPatch(patch)),
    write: (hidden, collection) =>
      serialized(async () => applyPatch(collection === undefined ? { hidden } : { hidden, collection })),
  }
}

/** 读请求体：真实 node 请求走异步迭代；测试/包装过的请求带 `text()` 时直接用它。 */
export interface LeftpanelRequestLike extends NodeRequestLike {
  readonly text?: () => Promise<string>
  [Symbol.asyncIterator]?: () => AsyncIterator<string | Uint8Array>
}

async function readBody(request: LeftpanelRequestLike): Promise<string> {
  if (typeof request.text === 'function') return request.text()
  const iterator = request[Symbol.asyncIterator]
  if (typeof iterator !== 'function') return ''
  const chunks: Uint8Array[] = []
  let total = 0
  for await (const chunk of request as AsyncIterable<string | Uint8Array>) {
    const bytes = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk
    total += bytes.byteLength
    if (total > MAX_BODY_BYTES) throw new RangeError(`request body exceeds ${String(MAX_BODY_BYTES)} bytes`)
    chunks.push(bytes)
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const bytes of chunks) {
    merged.set(bytes, offset)
    offset += bytes.byteLength
  }
  return new TextDecoder().decode(merged)
}

/**
 * 回答一次状态请求。
 *
 * `GET` 回当前文档；`POST` 只改它带的那一半，再回存下来的整份文档，浏览器半边
 * 不用猜什么被接受了。方法与错误响应与旧包逐字一致。
 */
export function createStateHandler(
  store: LeftpanelStore,
  logger: LeftpanelLogger = {},
): (request: LeftpanelRequestLike, response: NodeResponseLike) => Promise<void> {
  return async (request, response) => {
    try {
      const method = String(request?.method ?? 'GET').toUpperCase()
      if (method === 'GET') {
        writeNodeJson(response, 200, await store.read())
        return
      }
      if (method !== 'POST') {
        writeNodeJson(response, 405, { error: 'method-not-allowed' })
        return
      }

      let payload: unknown
      try {
        payload = JSON.parse(await readBody(request))
      } catch {
        writeNodeJson(response, 400, { error: 'unreadable-body' })
        return
      }

      // 旧算法：先读当前文档，再把两个半区一起写回去（省略的那一半用读到的值补上）。
      const source = payload !== null && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
      const current = await store.read()
      const document = await store.write(
        source.hidden === undefined ? current.hidden : normalizeHidden(source.hidden),
        source.collection === undefined ? current.collection : normalizeCollection(source.collection),
      )
      writeNodeJson(response, 200, document)
    } catch (error) {
      logger.warn?.(`state request failed: ${messageOf(error)}`)
      writeNodeJson(response, 200, { error: 'state-failed', hidden: [] })
    }
  }
}

/** 这一行的宿主上下文（只要有 webServer 与 effect）。 */
export interface LeftpanelHostCtx {
  readonly webServer: { register(route: unknown): () => void }
  effect?(factory: () => (() => void) | void, label?: string): unknown
  readonly logger?: LeftpanelLogger
}

/**
 * 注册 `/api/left-panel/state`。
 *
 * 鉴权：`createGuardedRoutes` 把 handler 包进 kernel 的闸（没有匿名白名单、没有显式
 * 凭据校验器 → 只有 DSH 的准入 peer 能过），路由本身标 `required`，与旧包挂在
 * Connection 栅栏里的准入等价。
 */
export function applyLeftpanel(ctx: LeftpanelHostCtx): boolean {
  const logger: LeftpanelLogger = { warn: (message) => warn(ctx, message) }
  const store = createLeftpanelStore({ logger })
  const handler = createStateHandler(store, logger)
  const { routes } = createGuardedRoutes([{ kind: 'exact', path: STATE_PATH, auth: 'required', handler }])
  const route = routes[0]
  if (route === undefined) return false
  try {
    if (typeof ctx.effect === 'function') {
      ctx.effect(() => ctx.webServer.register(route), ROUTE_EFFECT_LABEL)
    } else {
      ctx.webServer.register(route)
    }
    return true
  } catch (error) {
    warn(ctx, `state route registration skipped: ${messageOf(error)}`)
    return false
  }
}

function warn(ctx: LeftpanelHostCtx, message: string): void {
  try {
    ctx.logger?.warn?.(`[left-panel] ${message}`)
  } catch {
    // 缺 logger 永远不能成为插件失败的理由。
  }
}
