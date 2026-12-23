/**
 * 页面调 Host 认证路由的那层（`/api/plugin-updater/state` 读状态、`/api/plugin-updater/update`
 * 触发安装）。
 *
 * 请求参数与旧客户端一致：`cache: 'no-store'`、`credentials: 'same-origin'`、
 * `accept: application/json`；状态刷新用 `?refresh=1`。错误消息优先取 `payload.error.message`，
 * 否则 `HTTP <status>`。
 */

import { STATE_PATH, UPDATE_PATH } from '../shared/constants.ts'
import type { UpdaterState } from '../shared/types.ts'
import type { UpdateOutcomeView } from './view.ts'

export interface StateRequestOptions {
  readonly refresh?: boolean
  readonly fetchImpl?: typeof fetch | undefined
  readonly signal?: AbortSignal | undefined
}

export interface UpdateEnvelope {
  readonly ok: boolean
  readonly results: readonly UpdateOutcomeView[]
}

export interface UpdateRequestOptions extends StateRequestOptions {
  readonly name: string
  readonly all?: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorMessageOf(payload: unknown): string | null {
  if (!isRecord(payload)) return null
  const error = payload.error
  if (isRecord(error) && typeof error.message === 'string' && error.message !== '') {
    return error.message
  }
  return null
}

function requestInit(options: StateRequestOptions): RequestInit {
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

/** 读状态；`refresh: true` 时带 `?refresh=1` 强制刷新 Releases 缓存。 */
export async function fetchState(options: StateRequestOptions = {}): Promise<UpdaterState> {
  const fetchImpl = options.fetchImpl ?? fetch
  const url = STATE_PATH + (options.refresh === true ? '?refresh=1' : '')
  const response = await fetchImpl(url, requestInit(options))
  const payload = await readJson(response)
  if (!response.ok || !isRecord(payload) || payload.ok !== true || !isRecord(payload.value)) {
    throw new Error(errorMessageOf(payload) ?? `HTTP ${response.status}`)
  }
  return payload.value as unknown as UpdaterState
}

function normalizeOutcome(value: unknown): UpdateOutcomeView {
  if (!isRecord(value)) return { status: 'failed', name: '', error: 'unexpected update result' }
  const outcome: UpdateOutcomeView = {
    status: typeof value.status === 'string' ? value.status : 'failed',
    name: typeof value.name === 'string' ? value.name : '',
  }
  return {
    ...outcome,
    ...(typeof value.error === 'string' ? { error: value.error } : {}),
    ...(typeof value.to === 'string' ? { to: value.to } : {}),
    ...(typeof value.from === 'string' || value.from === null ? { from: value.from as string | null } : {}),
    ...(typeof value.latestVersion === 'string' ? { latestVersion: value.latestVersion } : {}),
    ...(isRecord(value.result) ? { result: value.result } : {}),
  }
}

/** 触发一次（或全部）更新；返回逐项结果，HTTP 层错误才抛。 */
export async function requestUpdate(options: UpdateRequestOptions): Promise<UpdateEnvelope> {
  const fetchImpl = options.fetchImpl ?? fetch
  const body: Record<string, unknown> = { name: options.name }
  if (options.all === true) body.all = true
  if (options.refresh === true) body.refresh = true
  const response = await fetchImpl(UPDATE_PATH, {
    ...requestInit(options),
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const payload = await readJson(response)
  if (!response.ok) {
    throw new Error(errorMessageOf(payload) ?? `HTTP ${response.status}`)
  }
  if (!isRecord(payload) || !isRecord(payload.value) || !Array.isArray(payload.value.results)) {
    throw new Error('unexpected update response')
  }
  return {
    ok: payload.ok === true,
    results: payload.value.results.map(normalizeOutcome),
  }
}

/** 请求/契约错误转成可读文本（页面提示用）。 */
export function describeError(error: unknown): string {
  return messageOf(error)
}
