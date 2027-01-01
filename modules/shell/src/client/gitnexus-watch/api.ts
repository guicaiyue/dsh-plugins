/**
 * 「GitNexus 索引」页的宿主路由客户端（纯函数 + 可注入 fetch，便于单测）。
 *
 * 路由 `/api/harness/gitnexus-watch`（`auth: 'required'`），GET 读快照、PUT `{ path, enabled }`
 * 修改单个仓库的文件变更监听开关。成功与失败都走宿主信封：
 *   - 成功：`{ ok: true, value: WatchSnapshot }`（GET 与 PUT 相同，PUT 返回写入后的完整快照）
 *   - 失败：`{ ok: false, error: { code, message } }`（另有 401 鉴权闸的纯文本 `unauthorized`）
 *
 * 快照形状（与宿主约定逐字段一致）：
 *   `{ repositories: [{ name, path, enabled, status, detail?, updatedAt? }], warning? }`
 *   `status` 是监听进程状态（`stopped` / `starting` / `watching` / `error`），**不是**索引新鲜度；
 *   `warning` 是快照级提示（例如 GitNexus 注册表不可读、或有已启用但不在注册表的残留行）。
 *
 * 失败一律收敛成带可读中文消息的 `WatchRequestError`，不让页面层处理解析异常。
 */

export const WATCH_PATH = '/api/harness/gitnexus-watch'

export type GitNexusInstallPhase = 'preparing' | 'installing' | 'verifying'

const INSTALL_PHASES: readonly GitNexusInstallPhase[] = ['preparing', 'installing', 'verifying']

export interface GitNexusRegistry {
  url: string
  label: string
}

export type Environment = {
  installing: boolean
  /** 仅安装进行中提供：宿主当前所处阶段。 */
  phase?: GitNexusInstallPhase
  /** ISO 8601；安装开始时间，重进页面时用于显示已用时。 */
  startedAt?: string
  /** 本次私有安装实际使用的 npm 源（检测时可能缺失）。 */
  registry?: GitNexusRegistry
} & (
  | { installed: true; source: 'managed' | 'path'; version: string; path: string; tools: string[]; skills: string[] }
  | { installed: false; canInstall: boolean; detail: string }
)

function names(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []
}

function registryOf(value: unknown): GitNexusRegistry | undefined {
  if (!isRecord(value)) return undefined
  const { url, label } = value
  if (typeof url !== 'string' || url === '' || typeof label !== 'string' || label === '') return undefined
  return { url, label }
}

export async function requestEnvironment(install: boolean, signal: AbortSignal): Promise<Environment> {
  const init = requestInit({ signal })
  const response = await send(`${WATCH_PATH}/environment`, install ? {
    ...init, method: 'POST', body: '{}', headers: { accept: 'application/json', 'content-type': 'application/json' },
  } : init, fetch)
  const payload = await readJson(response)
  if (!response.ok || (isRecord(payload) && payload.ok === false)) {
    const fallback = response.status === 401 ? STATUS_FALLBACK[401] : response.status === 403
      ? '仅宿主所有者可操作 GitNexus 环境。' : `请求失败（HTTP ${response.status}）。`
    throw new Error(errorDetailOf(payload).message ?? fallback)
  }
  const value = isRecord(payload) && payload.ok === true ? payload.value : null
  if (isRecord(value) && typeof value.installing === 'boolean') {
    const { installed, installing, version, path, source, canInstall, detail } = value
    if (installed === true && typeof version === 'string' && version && typeof path === 'string' && path &&
        (source === 'managed' || source === 'path')) {
      const registry = registryOf(value.registry)
      return {
        installed, installing, version, path, source, tools: names(value.tools), skills: names(value.skills),
        ...(registry === undefined ? {} : { registry }),
      }
    }
    if (installed === false && typeof canInstall === 'boolean' && typeof detail === 'string') {
      const phase = typeof value.phase === 'string' && (INSTALL_PHASES as readonly string[]).includes(value.phase)
        ? value.phase as GitNexusInstallPhase : undefined
      const startedAt = typeof value.startedAt === 'string' ? value.startedAt : undefined
      const registry = registryOf(value.registry)
      return {
        installed, installing, canInstall, detail,
        ...(phase === undefined ? {} : { phase }),
        ...(startedAt === undefined ? {} : { startedAt }),
        ...(registry === undefined ? {} : { registry }),
      }
    }
  }
  throw new Error('宿主返回了无法识别的环境信息。')
}

/** 页面可见时的静默轮询间隔：10 秒（写入进行中跳过轮询，见 GitNexusWatchPage）。 */
export const WATCH_POLL_MS = 10_000

export type WatchStatus = 'stopped' | 'starting' | 'watching' | 'error'

export interface WatchRepository {
  readonly name: string
  /** 规范绝对路径；PUT 的 `path` 必须回传这个值。 */
  readonly path: string
  /** 持久化的监听开关（用户选择），与 `status` 分开看。 */
  readonly enabled: boolean
  readonly status: WatchStatus
  /** 宿主给的可读细节（失败原因 / 就绪摘要等）；没有就不显示。 */
  readonly detail?: string
  /** ISO 8601；宿主只在状态变化后提供，缺省时页面不显示更新时间。 */
  readonly updatedAt?: string
}

export interface WatchSnapshot {
  readonly repositories: readonly WatchRepository[]
  /** 快照级提示（注册表不可读 / 残留监听行等）。 */
  readonly warning?: string
}

export type WatchErrorCode =
  | 'network'
  | 'bad-response'
  | 'bad-request'
  | 'invalid-body'
  | 'invalid-field'
  | 'unauthorized'
  | 'forbidden'
  | 'owner-required'
  | 'repo-not-found'
  | 'not-a-git-repository'
  | 'registry-unavailable'
  | 'persist-failed'
  | 'service-unavailable'
  | 'method-not-allowed'
  | 'body-too-large'
  | 'http-error'

export class WatchRequestError extends Error {
  readonly status: number
  readonly code: WatchErrorCode | null

  constructor(message: string, status: number, code: WatchErrorCode | null) {
    super(message)
    this.name = 'WatchRequestError'
    this.status = status
    this.code = code
  }
}

const KNOWN_STATUSES: readonly WatchStatus[] = ['stopped', 'starting', 'watching', 'error']

const STATUS_FALLBACK: Readonly<Record<number, string>> = {
  400: '请求字段无效：需要 { path, enabled }。',
  401: '需要登录后重试：请在已登录的 DSH 窗口打开本页。',
  403: '当前会话没有修改监听配置的权限。',
  404: '接口或仓库不存在。',
  405: '接口只支持 GET 与 PUT。',
  413: '请求体过大。',
  422: '该路径不是 Git 仓库根目录，无法开启监听。',
  500: '宿主保存监听配置失败。',
  503: '监听服务暂不可用，请稍后重试。',
}

const CODE_FALLBACK: Readonly<Record<string, string>> = {
  network: '无法连接宿主接口。',
  'bad-response': '宿主返回了无法识别的响应。',
  'owner-required': '只有本机所有者会话可以修改监听配置。',
  'invalid-body': '请求内容不是有效的 JSON。',
  'invalid-field': '请求字段无效：需要 { path, enabled }。',
  'repo-not-found': '该仓库不在 GitNexus 注册表允许列表中。',
  'not-a-git-repository': '该路径不是 Git 仓库根目录。',
  'registry-unavailable': 'GitNexus 注册表不可读，暂时无法修改监听配置。',
  'persist-failed': '监听配置写入失败。',
  'method-not-allowed': '接口只支持 GET 与 PUT。',
  'body-too-large': '请求体过大。',
}

const KNOWN_CODES = new Set<WatchErrorCode>([
  'network',
  'bad-response',
  'bad-request',
  'invalid-body',
  'invalid-field',
  'unauthorized',
  'forbidden',
  'owner-required',
  'repo-not-found',
  'not-a-git-repository',
  'registry-unavailable',
  'persist-failed',
  'service-unavailable',
  'method-not-allowed',
  'body-too-large',
  'http-error',
])

export interface WatchRequestOptions {
  readonly fetchImpl?: typeof fetch | undefined
  readonly signal?: AbortSignal | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isAbortError(cause: unknown): boolean {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    (cause as { name?: unknown }).name === 'AbortError'
  )
}

/** 中止错误原样抛出（调用方按 aborted 忽略）；其余失败转成可读消息。 */
function toRequestError(cause: unknown): unknown {
  if (isAbortError(cause)) return cause
  const message =
    typeof cause === 'object' && cause !== null && typeof (cause as { message?: unknown }).message === 'string'
      ? (cause as { message: string }).message
      : String(cause)
  return new WatchRequestError(`无法连接宿主接口：${message}`, 0, 'network')
}

function requestInit(options: WatchRequestOptions): RequestInit {
  const init: RequestInit = {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  }
  if (options.signal !== undefined) return { ...init, signal: options.signal }
  return init
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

async function send(url: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  try {
    return await fetchImpl(url, init)
  } catch (cause) {
    throw toRequestError(cause)
  }
}

/** 从失败响应里取 `{ error: { code, message } }`（纯文本 401 等取不到）。 */
function errorDetailOf(payload: unknown): { code: string | null; message: string | null } {
  if (!isRecord(payload)) return { code: null, message: null }
  const error = payload.error
  if (!isRecord(error)) return { code: null, message: null }
  return {
    code: typeof error.code === 'string' && error.code !== '' ? error.code : null,
    message: typeof error.message === 'string' && error.message !== '' ? error.message : null,
  }
}

function failureOf(response: Response, payload: unknown): WatchRequestError {
  const { code: rawCode, message: serverMessage } = errorDetailOf(payload)
  const code = rawCode !== null && KNOWN_CODES.has(rawCode as WatchErrorCode) ? (rawCode as WatchErrorCode) : null
  const fallback =
    (rawCode !== null ? CODE_FALLBACK[rawCode] : undefined) ??
    STATUS_FALLBACK[response.status] ??
    `请求失败（HTTP ${response.status}）。`
  const message = serverMessage ?? fallback
  return new WatchRequestError(message, response.status, code ?? statusCodeToCode(response.status))
}

function statusCodeToCode(status: number): WatchErrorCode | null {
  if (status === 0) return 'network'
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 400) return 'bad-request'
  if (status === 404) return 'repo-not-found'
  if (status === 405) return 'method-not-allowed'
  if (status === 413) return 'body-too-large'
  if (status === 422) return 'not-a-git-repository'
  if (status === 503) return 'service-unavailable'
  return status >= 500 ? 'http-error' : null
}

function unwrapSnapshot(payload: unknown): unknown {
  if (!isRecord(payload)) return null
  if (payload.ok === true && isRecord(payload.value)) return payload.value
  // 兼容裸快照（约定是信封；这里只做容错，不改变成功判定的主路径）。
  if (payload.ok === undefined && Array.isArray(payload.repositories)) return payload
  return null
}

function normalizeRepository(raw: unknown): WatchRepository | null {
  if (!isRecord(raw)) return null
  const path = typeof raw.path === 'string' ? raw.path : ''
  if (path === '') return null
  const name =
    typeof raw.name === 'string' && raw.name !== ''
      ? raw.name
      : (path.split(/[\\/]/).filter(Boolean).pop() ?? path)
  const rawStatus = typeof raw.status === 'string' ? raw.status : ''
  const known = KNOWN_STATUSES.includes(rawStatus as WatchStatus)
  const status: WatchStatus = known ? (rawStatus as WatchStatus) : 'error'
  const rawDetail = typeof raw.detail === 'string' && raw.detail !== '' ? raw.detail : undefined
  const detail =
    rawDetail ??
    (known ? undefined : rawStatus !== '' ? `未知监听状态：${rawStatus}` : undefined)
  const updatedAt = typeof raw.updatedAt === 'string' && raw.updatedAt !== '' ? raw.updatedAt : undefined
  return {
    name,
    path,
    enabled: raw.enabled === true,
    status,
    ...(detail === undefined ? {} : { detail }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
  }
}

function normalizeSnapshot(value: unknown): WatchSnapshot | null {
  if (!isRecord(value) || !Array.isArray(value.repositories)) return null
  const repositories: WatchRepository[] = []
  for (const item of value.repositories) {
    const repository = normalizeRepository(item)
    if (repository !== null) repositories.push(repository)
  }
  const warning =
    typeof value.warning === 'string' && value.warning !== '' ? value.warning : undefined
  return { repositories, ...(warning === undefined ? {} : { warning }) }
}

function decodeEnvelope(response: Response, payload: unknown): WatchSnapshot {
  if (!response.ok) throw failureOf(response, payload)
  if (isRecord(payload) && payload.ok === false) throw failureOf(response, payload)
  const snapshot = normalizeSnapshot(unwrapSnapshot(payload))
  if (snapshot === null) {
    throw new WatchRequestError(
      CODE_FALLBACK['bad-response'] ?? '宿主返回了无法识别的响应。',
      response.status,
      'bad-response',
    )
  }
  return snapshot
}

/** 读当前监听快照（GET，无查询参数）。 */
export async function fetchWatchSnapshot(options: WatchRequestOptions = {}): Promise<WatchSnapshot> {
  const fetchImpl = options.fetchImpl ?? fetch
  const response = await send(WATCH_PATH, requestInit(options), fetchImpl)
  const payload = await readJson(response)
  return decodeEnvelope(response, payload)
}

/** 开启/关闭某个仓库的文件变更监听；成功返回写入后的完整快照。 */
export async function setWatchEnabled(
  input: { readonly path: string; readonly enabled: boolean },
  options: WatchRequestOptions = {},
): Promise<WatchSnapshot> {
  const fetchImpl = options.fetchImpl ?? fetch
  const response = await send(
    WATCH_PATH,
    {
      ...requestInit(options),
      method: 'PUT',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ path: input.path, enabled: input.enabled }),
    },
    fetchImpl,
  )
  const payload = await readJson(response)
  return decodeEnvelope(response, payload)
}

/** 把未知异常转成页面可读文本（不暴露对象本身）。 */
export function describeWatchError(cause: unknown): string {
  if (typeof cause === 'object' && cause !== null && typeof (cause as { message?: unknown }).message === 'string') {
    const message = (cause as { message: string }).message
    if (message !== '') return message
  }
  if (typeof cause === 'string' && cause !== '') return cause
  return '请求未完成。'
}
