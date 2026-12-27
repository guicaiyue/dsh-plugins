/**
 * 设计资料库宿主路由的页面侧客户端（纯函数 + 可注入 fetch，便于单测）。
 *
 * 路由前缀 `/api/harness/design-library`（`auth: 'required'`），响应包封 `{ ok: true, ... }` /
 * `{ ok: false, error: { code, message } }`；鉴权闸拒绝时是 `401/403/503` 的纯文本。
 * 客户端把所有失败收敛成 `{ ok: false, error }`，不让 fetch / JSON 解析异常冒到视图层：
 *   - 401 → `unauthorized`（提示用已登录窗口重新打开）
 *   - 409 → `revision-conflict` / `id-exists` / `duplicate-name`（表单保留草稿）
 *   - 5xx / 网络 / 超时 → `service-unavailable` / `network` / `timeout`（显示重试）
 */
import { LIBRARY_PREFIX, LIBRARY_TIMEOUT_MS } from './constants.ts'

export type LibraryErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'revision-conflict'
  | 'id-exists'
  | 'duplicate-name'
  | 'invalid'
  | 'service-unavailable'
  | 'timeout'
  | 'network'
  | 'bad-response'
  | 'http-error'

export interface LibraryError {
  readonly code: LibraryErrorCode
  readonly status: number
  readonly message: string
  readonly retryable: boolean
  /** 宿主返回的原始 error.code（诊断用；例如 `query-too-long`）。 */
  readonly serverCode?: string
}

export type LibraryResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: LibraryError }

export type DesignSource = 'builtin' | 'user'
export type ReviewStatus = 'reviewed' | 'unreviewed'

export interface DesignMeta {
  readonly id: string
  readonly name: string
  readonly tags: readonly string[]
  readonly aliases: readonly string[]
  readonly summary: string
  readonly usage: string
  readonly caution: string
  readonly hint: string
  readonly inspiration: string
  readonly related: readonly string[]
  readonly createdAt: number
  readonly updatedAt: number
}

export interface DesignViewMeta extends DesignMeta {
  readonly origin: DesignSource
  readonly source: DesignSource
  readonly reviewStatus: ReviewStatus
  readonly edited: boolean
  readonly revision: number
}

export interface RelatedRef {
  readonly ref: string
  readonly resolved: boolean
  readonly id?: string
  readonly name?: string
}

export interface DesignDetail {
  readonly design: DesignViewMeta
  readonly prompt: string
  readonly related: readonly RelatedRef[]
}

export interface DemoSignals {
  readonly hasScript: boolean
  readonly hasForm: boolean
  readonly hasIframe: boolean
  readonly hasInlineHandler: boolean
  readonly hasJavascriptUrl: boolean
  readonly externalUrls: readonly string[]
}

export interface DesignPreview {
  readonly id: string
  readonly name: string
  readonly revision: number
  readonly origin: DesignSource
  readonly source: DesignSource
  readonly reviewStatus: ReviewStatus
  readonly executable: boolean
  readonly mode: 'sandboxed-iframe' | 'source'
  readonly html: string | null
  readonly sourceText: string | null
  readonly sandbox: string | null
  readonly csp: string | null
  readonly bytes: number
  readonly signals: DemoSignals
}

export interface TagCount {
  readonly tag: string
  readonly count: number
}

export interface ListResult {
  readonly designs: readonly DesignViewMeta[]
  readonly total: number
  readonly libraryTotal: number
  readonly offset: number
  readonly limit: number
  readonly mode: 'keyword' | 'fuzzy' | 'all'
  readonly tags: readonly TagCount[]
}

/** 个人条目的可写字段（`id` 只在新建时可选；其余字段留空由宿主按空值/默认处理）。 */
export interface DesignInput {
  readonly id?: string
  readonly name: string
  readonly tags?: readonly string[]
  readonly aliases?: readonly string[]
  readonly related?: readonly string[]
  readonly summary?: string
  readonly usage?: string
  readonly caution?: string
  readonly hint?: string
  readonly inspiration?: string
  readonly prompt: string
  readonly demoHtml: string
}

export interface SaveResult {
  readonly design: DesignViewMeta
  readonly revision: number
}

export interface DeletedEntry {
  readonly id: string
  readonly name: string
  readonly revision: number
}

export interface DeleteResult {
  readonly deleted: readonly DeletedEntry[]
  readonly missing: readonly string[]
  readonly conflicts: readonly { readonly id: string; readonly currentRevision: number }[]
}

export interface GuideResult {
  readonly text: string
  readonly available: boolean
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface LibraryClientOptions {
  readonly fetchImpl?: FetchLike | undefined
  readonly prefix?: string | undefined
  readonly timeoutMs?: number | undefined
}

export interface LibraryClient {
  list(params?: { q?: string; tag?: string; offset?: number; limit?: number }): Promise<LibraryResult<ListResult>>
  get(id: string): Promise<LibraryResult<DesignDetail>>
  preview(id: string): Promise<LibraryResult<DesignPreview>>
  guide(): Promise<LibraryResult<GuideResult>>
  create(input: DesignInput): Promise<LibraryResult<SaveResult>>
  update(id: string, expectedRevision: number, input: DesignInput): Promise<LibraryResult<SaveResult>>
  remove(id: string, expectedRevision: number): Promise<LibraryResult<DeleteResult>>
}

function fail(code: LibraryErrorCode, status: number, message: string, extra: Partial<LibraryError> = {}): LibraryError {
  const retryable = extra.retryable ?? (code === 'service-unavailable' || code === 'timeout' || code === 'network')
  return { code, status, message, retryable, ...(extra.serverCode === undefined ? {} : { serverCode: extra.serverCode }) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function stringOf(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

/** 宿主错误码 → 页面侧错误形状（保留 409 的细分，让表单知道是版本冲突还是重名/重 id）。 */
function errorFromResponse(status: number, body: unknown, text: string): LibraryError {
  const error = isRecord(body) && isRecord(body.error) ? body.error : null
  const serverCode = error !== null ? stringOf(error.code) : ''
  const message = error !== null ? stringOf(error.message) : text.trim()
  // 代理/包装层可能把 { ok:false, error:{ code } } 以 200 返回；错误语义按包封里的 code
  // 归到对应状态，避免 409 版本冲突被当成通用 http-error 而丢失「当前是 N」的恢复路径。
  if (status < 400 && serverCode !== '') {
    const envelopeStatus: Record<string, number> = {
      unauthorized: 401,
      forbidden: 403,
      'not-found': 404,
      'revision-conflict': 409,
      'id-exists': 409,
      'duplicate-name': 409,
      invalid: 400,
    }
    const mapped = envelopeStatus[serverCode]
    if (mapped !== undefined) return errorFromResponse(mapped, body, text)
  }

  if (status === 401) {
    return fail('unauthorized', status, '未授权：资料库接口需要登录凭据。请在已登录 DSH 的窗口重新打开本页。', {
      retryable: false,
      ...(message === '' ? {} : { serverCode: message }),
    })
  }
  if (status === 403) {
    return fail('forbidden', status, '没有权限访问资料库接口。', { retryable: false })
  }
  if (status === 404) {
    return fail('not-found', status, message === '' ? '没找到这条设计（可能已被删除）。' : message, {
      retryable: false,
      ...(serverCode === '' ? {} : { serverCode }),
    })
  }
  if (status === 409) {
    if (serverCode === 'revision-conflict') {
      return fail('revision-conflict', status, message === '' ? '版本冲突：这条设计已被别处修改。' : message, {
        retryable: false,
        serverCode,
      })
    }
    if (serverCode === 'id-exists') {
      return fail('id-exists', status, message === '' ? '这个 id 已经被占用。' : message, {
        retryable: false,
        serverCode,
      })
    }
    if (serverCode === 'duplicate-name') {
      return fail('duplicate-name', status, message === '' ? '已经有一个同名的设计了。' : message, {
        retryable: false,
        serverCode,
      })
    }
    return fail('revision-conflict', status, message === '' ? '冲突：这条设计已被修改。' : message, {
      retryable: false,
      ...(serverCode === '' ? {} : { serverCode }),
    })
  }
  if (status === 400) {
    return fail('invalid', status, message === '' ? '请求字段不合法。' : message, {
      retryable: false,
      ...(serverCode === '' ? {} : { serverCode }),
    })
  }
  if (status >= 500) {
    return fail('service-unavailable', status, message === '' ? '资料库服务暂时不可用。' : message, {
      retryable: true,
      ...(serverCode === '' ? {} : { serverCode }),
    })
  }
  return fail('http-error', status, message === '' ? `资料库接口返回 HTTP ${String(status)}。` : message, {
    retryable: false,
    ...(serverCode === '' ? {} : { serverCode }),
  })
}

async function readJsonSafe(response: Response): Promise<{ json: unknown; text: string }> {
  try {
    const text = await response.text()
    if (text.trim() === '') return { json: null, text: '' }
    try {
      return { json: JSON.parse(text), text }
    } catch {
      return { json: null, text }
    }
  } catch {
    return { json: null, text: '' }
  }
}

/** 资料库客户端工厂：默认用全局 fetch；单测可注入 fetchImpl 与短超时。 */
export function createLibraryClient(options: LibraryClientOptions = {}): LibraryClient {
  const prefix = options.prefix ?? LIBRARY_PREFIX
  const timeoutMs = options.timeoutMs ?? LIBRARY_TIMEOUT_MS
  const fetchImpl: FetchLike =
    options.fetchImpl ??
    ((input, init) => {
      const fn = (globalThis as { fetch?: FetchLike }).fetch
      if (typeof fn !== 'function') return Promise.reject(new TypeError('fetch unavailable'))
      return fn(input, init)
    })

  async function request<T>(path: string, init?: RequestInit): Promise<LibraryResult<T>> {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    let response: Response
    try {
      response = await fetchImpl(`${prefix}${path}`, {
        credentials: 'same-origin',
        ...init,
        signal: controller.signal,
        headers: {
          accept: 'application/json',
          ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(init?.headers ?? {}),
        },
      })
    } catch (error) {
      clearTimeout(timer)
      if (timedOut || (error instanceof Error && error.name === 'AbortError')) {
        return {
          ok: false,
          error: fail('timeout', 0, `请求超时（${String(Math.round(timeoutMs / 1000))} 秒）。可以重试。`, { retryable: true }),
        }
      }
      const message = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        error: fail('network', 0, `网络请求失败（${message}）。可以重试。`, { retryable: true }),
      }
    }
    try {
      const { json, text } = await readJsonSafe(response)
      if (!response.ok) return { ok: false, error: errorFromResponse(response.status, json, text) }
      if (!isRecord(json)) {
        return {
          ok: false,
          error: fail('bad-response', response.status, '资料库响应不是 JSON 对象（可能被代理改写或服务未就绪）。', {
            retryable: true,
          }),
        }
      }
      if (json.ok === false) return { ok: false, error: errorFromResponse(response.status, json, text) }
      // 宿主统一信封是 `{ ok: true, value }`（http.ts 的 ok()）；`value` 才是载荷。
      // 同时兼容不带 value 的平铺载荷（测试替身 / 早期包装层），只剥掉 ok。
      const keys = Object.keys(json).filter((key) => key !== 'ok')
      const value = keys.length === 1 && keys[0] === 'value' ? json.value : Object.fromEntries(keys.map((key) => [key, json[key]]))
      return { ok: true, value: value as T }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        error: fail('bad-response', response.status, `资料库响应解析失败（${message}）。可以重试。`, { retryable: true }),
      }
    } finally {
      clearTimeout(timer)
    }
  }

  function post<T>(path: string, body: unknown): Promise<LibraryResult<T>> {
    return request<T>(path, { method: 'POST', body: JSON.stringify(body) })
  }

  function queryString(params: Record<string, string | number | undefined>): string {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === '') continue
      search.set(key, String(value))
    }
    const text = search.toString()
    return text === '' ? '' : `?${text}`
  }

  return {
    list(params = {}) {
      const search = queryString({
        q: params.q?.trim() ?? '',
        tag: params.tag?.trim() ?? '',
        offset: params.offset ?? 0,
        limit: params.limit,
      })
      return request<ListResult>(`/list${search}`, { method: 'GET' })
    },
    get(id) {
      return request<DesignDetail>(`/get${queryString({ id })}`, { method: 'GET' })
    },
    preview(id) {
      return request<DesignPreview>(`/preview${queryString({ id })}`, { method: 'GET' })
    },
    guide() {
      return request<GuideResult>('/guide', { method: 'GET' })
    },
    create(input) {
      return post<SaveResult>('/create', input)
    },
    update(id, expectedRevision, input) {
      return post<SaveResult>('/update', { ...input, id, expectedRevision })
    },
    remove(id, expectedRevision) {
      return post<DeleteResult>('/delete', { id, expectedRevision })
    },
  }
}

/** 新建表单里的 CSV 输入 → 字符串数组（去空、去重、trim）。 */
export function parseListInput(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const part of text.split(/[,，\n]/)) {
    const value = part.trim()
    if (value === '' || seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}

/**
 * 把新建/编辑表单组装成 `DesignInput`。可选文本字段留空时传空串（编辑表单已预填原值，
 * 用户清空即清空）；`id` 只在新建且填了值时才带上（更新用路径参数 + `expectedRevision`）。
 */
export function buildDesignInput(fields: {
  readonly id?: string
  readonly name: string
  readonly tags: string
  readonly aliases: string
  readonly related: string
  readonly summary: string
  readonly usage: string
  readonly caution: string
  readonly hint: string
  readonly inspiration: string
  readonly prompt: string
  readonly demoHtml: string
  readonly includeId?: boolean
}): DesignInput {
  const optional = (value: string): string | undefined => {
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
  }
  const input: DesignInput = {
    name: fields.name.trim(),
    prompt: fields.prompt,
    demoHtml: fields.demoHtml,
    tags: parseListInput(fields.tags),
    aliases: parseListInput(fields.aliases),
    related: parseListInput(fields.related),
    summary: optional(fields.summary) ?? '',
    usage: optional(fields.usage) ?? '',
    caution: optional(fields.caution) ?? '',
    hint: optional(fields.hint) ?? '',
    inspiration: optional(fields.inspiration) ?? '',
  }
  if (fields.includeId === true && optional(fields.id ?? '') !== undefined) return { ...input, id: (fields.id ?? '').trim() }
  return input
}
