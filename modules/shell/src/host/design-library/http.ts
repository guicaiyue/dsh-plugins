/**
 * 资料库 HTTP 层：整棵子树 `/api/harness/design-library/*` 过 DSH 鉴权闸
 * （`auth: 'required'`，没有匿名端点），页面（浏览器同源 fetch）与工具共用同一份 `DesignLibrary`。
 *
 * 路由清单（全部是 POST 之外的 GET，或 JSON body 的 POST）：
 *   GET  <prefix>/list?q=&tag=&offset=&limit=     元数据分页（绝不含 prompt/demoHtml）
 *   GET  <prefix>/get?id=<id|名字>                 详情：元数据 + prompt + related 解析（不含 demoHtml）
 *   GET  <prefix>/preview?id=<id|名字>             demo：已审可执行 / 未审只给源码（`executable:false`）
 *   GET  <prefix>/tags                            标签计数
 *   GET  <prefix>/guide                           《设计规范》正文
 *   GET  <prefix>/status                          库状态（计数/路径/导入源是否可用）
 *   POST <prefix>/create                          body = 设计字段（id 可选）；返回 { design, revision }
 *   POST <prefix>/update                          body = { id, expectedRevision?, ...字段 } 或 { id, expectedRevision?, patch }
 *   POST <prefix>/delete                          body = { id, expectedRevision? } | { ids: [...] } | { items: [{id, expectedRevision?}] }
 *   POST <prefix>/import                          body = { source: 'ui-design-pro', overwrite?: boolean }
 *
 * 响应信封与 `context-domains` 相同：`{ ok: true, value }` / `{ ok: false, error: { code, message } }`；
 * `content-type: application/json; charset=utf-8` + `cache-control: no-store`；请求体上限 2 MB（413）。
 * 错误状态：400 参数/字段不合法、401/403/503 鉴权闸、404 找不到或（导入源/内置库）缺失、
 * 405 方法不对、409 版本冲突/id 重名/id 已存在、413 请求体过大、503 资料库不可用。
 */
import {
  createGuardedRoutes,
  lazyNodeRoute,
  moduleTracer,
  writeNodeJson,
  type NodeResponseLike,
} from '@dsh-harness/kernel'

import { MAX_BODY_BYTES, ROUTE_PREFIX } from './constants.ts'
import { DesignLibraryError, isRecord, messageOf, parseInteger } from './sanitize.ts'
import type { DesignLibrary } from './library.ts'
import type {
  DesignLibraryHostCtx,
  HttpRequest,
  HttpResponse,
  LoggerLike,
} from './host-types.ts'
import type { DeleteEntry, DesignInput as DesignInputShape } from './types.ts'

/** 路由 effect 标签（卸载/热更时按它撤销）。 */
export const ROUTES_EFFECT_LABEL = 'harness-shell: design-library routes'

const PREFIX = ROUTE_PREFIX

type Handler = (url: URL, body: Record<string, unknown>) => Promise<unknown>

function ok(res: HttpResponse, value: unknown): void {
  writeNodeJson(res, 200, { ok: true, value })
}

function fail(res: HttpResponse, status: number, code: string, message: string): void {
  writeNodeJson(res, status, { ok: false, error: { code, message } })
}

function chunkToBuffer(chunk: unknown): Buffer {
  if (Buffer.isBuffer(chunk)) return chunk
  if (chunk instanceof Uint8Array) return Buffer.from(chunk)
  return Buffer.from(String(chunk))
}

/** 读 JSON 请求体：空体 = `{}`；超 2 MB → 413；非 JSON 或非对象 → 400。 */
export async function readBody(req: HttpRequest): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  const iterate = req[Symbol.asyncIterator]
  if (typeof iterate === 'function') {
    const stream: AsyncIterable<unknown> = { [Symbol.asyncIterator]: () => iterate.call(req) }
    for await (const chunk of stream) {
      const buffer = chunkToBuffer(chunk)
      size += buffer.length
      if (size > MAX_BODY_BYTES) {
        throw new DesignLibraryError('body-too-large', `请求体太大（上限 ${String(MAX_BODY_BYTES)} 字节）`, 413)
      }
      chunks.push(buffer)
    }
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new DesignLibraryError('invalid-body', '请求体不是合法 JSON', 400)
  }
  if (!isRecord(parsed)) {
    throw new DesignLibraryError('invalid-body', '请求体必须是 JSON 对象', 400)
  }
  return parsed
}

function queryInteger(url: URL, name: string): number | undefined {
  const raw = url.searchParams.get(name)
  if (raw === null || raw.trim() === '') return undefined
  const parsed = parseInteger(raw)
  if (parsed === undefined || parsed < 0) {
    throw new DesignLibraryError('invalid-field', `${name} 必须是非负整数`, 400)
  }
  return parsed
}

function queryKey(url: URL, name: string): string {
  const raw = url.searchParams.get(name)
  return raw === null ? '' : raw.trim()
}

function pickDesignInput(body: Record<string, unknown>): DesignInputShape {
  return {
    id: body.id,
    name: body.name,
    tags: body.tags,
    aliases: body.aliases,
    related: body.related,
    summary: body.summary,
    usage: body.usage,
    caution: body.caution,
    hint: body.hint,
    inspiration: body.inspiration,
    prompt: body.prompt,
    demoHtml: body.demoHtml,
  }
}

function entriesOf(body: Record<string, unknown>): DeleteEntry[] | null {
  if (body.items !== undefined) {
    if (!Array.isArray(body.items)) throw new DesignLibraryError('invalid-field', 'items 必须是数组', 400)
    const entries: DeleteEntry[] = []
    for (const [position, item] of body.items.entries()) {
      if (!isRecord(item) || typeof item.id !== 'string' || item.id.trim() === '') {
        throw new DesignLibraryError('invalid-field', `items[${String(position)}].id 必须是非空字符串`, 400)
      }
      let expected: number | undefined
      if (item.expectedRevision !== undefined) {
        expected = parseInteger(item.expectedRevision)
        if (expected === undefined || expected < 0) {
          throw new DesignLibraryError(
            'invalid-field',
            `items[${String(position)}].expectedRevision 必须是非负整数`,
            400,
          )
        }
      }
      entries.push({ id: item.id, expectedRevision: expected })
    }
    return entries
  }
  if (body.ids !== undefined) {
    if (!Array.isArray(body.ids)) throw new DesignLibraryError('invalid-field', 'ids 必须是字符串数组', 400)
    const entries: DeleteEntry[] = []
    for (const [position, id] of body.ids.entries()) {
      if (typeof id !== 'string' || id.trim() === '') {
        throw new DesignLibraryError('invalid-field', `ids[${String(position)}] 必须是非空字符串`, 400)
      }
      entries.push({ id })
    }
    return entries
  }
  return null
}

/** 构造 prefix 路由的 dispatcher（单测直接调用它，不依赖 webServer）。 */
export function createDesignLibraryDispatch(
  library: DesignLibrary,
  logger?: LoggerLike,
): (req: HttpRequest, res: HttpResponse) => Promise<void> {
  const handlers: Record<string, Record<string, Handler>> = {
    '/list': {
      GET: async (url) => {
        const q = url.searchParams.get('q') ?? ''
        const tag = url.searchParams.get('tag') ?? ''
        const offset = queryInteger(url, 'offset')
        const limit = queryInteger(url, 'limit')
        return library.list({ q, tag, offset, limit })
      },
    },
    '/get': {
      GET: async (url) => {
        const key = queryKey(url, 'id')
        if (key === '') throw new DesignLibraryError('invalid-field', '缺 id 参数（id 或名字）', 400)
        const detail = await library.get(key)
        if (detail === null) throw new DesignLibraryError('not-found', `没找到设计「${key}」`, 404)
        return detail
      },
    },
    '/preview': {
      GET: async (url) => {
        const key = queryKey(url, 'id')
        if (key === '') throw new DesignLibraryError('invalid-field', '缺 id 参数（id 或名字）', 400)
        const preview = await library.preview(key)
        if (preview === null) throw new DesignLibraryError('not-found', `没找到设计「${key}」`, 404)
        return preview
      },
    },
    '/tags': {
      GET: async () => {
        const tags = await library.tags()
        return { tags, total: tags.length }
      },
    },
    '/guide': {
      GET: async () => library.guide(),
    },
    '/status': {
      GET: async () => library.status(),
    },
    '/create': {
      POST: async (_url, body) => library.create(pickDesignInput(body)),
    },
    '/update': {
      POST: async (_url, body) => {
        const key = typeof body.id === 'string' ? body.id.trim() : ''
        if (key === '') throw new DesignLibraryError('invalid-field', 'update 需要 id（id 或名字）', 400)
        const source = isRecord(body.patch)
          ? ({ ...body, ...body.patch } as DesignInputShape)
          : (body as DesignInputShape)
        return library.update(key, source, { expectedRevision: body.expectedRevision })
      },
    },
    '/delete': {
      POST: async (_url, body) => {
        const entries = entriesOf(body)
        if (entries !== null) return library.removeMany(entries)
        const key = typeof body.id === 'string' ? body.id.trim() : ''
        if (key === '') {
          throw new DesignLibraryError('invalid-field', 'delete 需要 id，或 items/ids 批量删除', 400)
        }
        const deleted = await library.remove(key, { expectedRevision: body.expectedRevision })
        return { deleted: [deleted], missing: [], conflicts: [] }
      },
    },
    '/import': {
      POST: async (_url, body) => {
        const source = body.source === undefined ? 'ui-design-pro' : body.source
        if (source !== 'ui-design-pro') {
          throw new DesignLibraryError('invalid-field', 'source 只支持 "ui-design-pro"', 400)
        }
        if (body.overwrite !== undefined && typeof body.overwrite !== 'boolean') {
          throw new DesignLibraryError('invalid-field', 'overwrite 必须是布尔值', 400)
        }
        return library.importLegacy({ overwrite: body.overwrite === true })
      },
    },
  }

  return async (req: HttpRequest, res: HttpResponse): Promise<void> => {
    const method = String(req.method ?? 'GET').toUpperCase()
    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://dsh.invalid')
    } catch {
      fail(res, 400, 'invalid-url', '请求 URL 不合法')
      return
    }
    const rawRoute = url.pathname.slice(PREFIX.length)
    const route = rawRoute === '' || rawRoute === '/' ? '/' : rawRoute.replace(/\/+$/, '')
    try {
      const methods = handlers[route]
      if (methods === undefined) {
        fail(res, 404, 'not-found', `no route for ${method} ${route}`)
        return
      }
      const handler = methods[method]
      if (handler === undefined) {
        const allow = Object.keys(methods).join(', ')
        writeNodeJson(
          res,
          405,
          { ok: false, error: { code: 'method-not-allowed', message: `只支持 ${allow}` } },
          { allow },
        )
        return
      }
      const body = method === 'POST' ? await readBody(req) : {}
      const value = await handler(url, body)
      ok(res, value)
    } catch (error) {
      if (error instanceof DesignLibraryError) {
        fail(res, error.status, error.code, error.message)
        return
      }
      const message = messageOf(error)
      try {
        logger?.warn?.(`${method} ${req.url ?? route} failed: ${message}`)
      } catch {
        // 日志失败不影响响应。
      }
      fail(res, 500, 'internal', message)
    }
  }
}

/**
 * 注册资料库 prefix 路由（`auth: 'required'`，整棵子树在鉴权闸里）。
 * 返回撤销函数；缺 `webServer` 时不注册（但 effect 仍会登记，测试能数到它）。
 */
export function registerDesignLibraryHttp(
  ctx: DesignLibraryHostCtx,
  library: DesignLibrary,
  logger?: LoggerLike,
): () => void {
  const dispatch = createDesignLibraryDispatch(library, logger ?? ctx.logger)
  const traced = lazyNodeRoute(
    () => moduleTracer(ctx, 'shell'),
    { route: `${PREFIX}/*`, module: 'shell' },
    (req, res) => dispatch(req as HttpRequest, res as NodeResponseLike),
  )
  const { routes } = createGuardedRoutes([{ kind: 'prefix', path: PREFIX, auth: 'required', handler: traced }])
  const route = routes[0]
  if (route === undefined) throw new Error('design-library: 没有注册出路由（createGuardedRoutes 返回空表）')

  const registerRoute = (): (() => void) => {
    const webServer = ctx.webServer
    if (webServer === undefined || typeof webServer.register !== 'function') return () => {}
    return webServer.register(route)
  }
  const disposer = typeof ctx.effect === 'function' ? ctx.effect(registerRoute, ROUTES_EFFECT_LABEL) : registerRoute()
  return typeof disposer === 'function' ? (disposer as () => void) : () => {}
}
