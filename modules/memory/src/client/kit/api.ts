/**
 * 请求层（逐字搬自旧包 `packages/dsh-horon/client.js` 的 `api(path, options)`）。
 *
 * 路径前缀 `/dsh-horon/_dsh` 是冻结面之一（旧包 `API_BASE`）：所有驾驶舱页面都只打这个前缀，
 * 请求带 `cache: 'no-store'`，错误正文截断到 300 字，非 2xx 抛带 `message` / `status` 的 Error。
 */
import type { Api, ApiOptions } from './types.ts'

/** 冻结的接口前缀（旧包 `const API_BASE = '/dsh-horon/_dsh'`）。 */
export const API_BASE = '/dsh-horon/_dsh'

/** `api` 的形态错误：非 2xx 时带 HTTP 状态码。 */
export interface ApiError extends Error {
  status?: number
}

/** 发请求；`options.method` 默认 GET，有 `body` 时 JSON 序列化并带 content-type。 */
export const api: Api = async <T = any>(path: string, options: ApiOptions = {}): Promise<T> => {
  const init: RequestInit = { method: options.method ?? 'GET', cache: 'no-store' }
  if (options.body !== undefined) {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(options.body)
  }
  const response = await fetch(`${API_BASE}${path}`, init)
  const text = await response.text()
  let payload: any
  try {
    payload = text === '' ? {} : JSON.parse(text)
  } catch {
    payload = { error: text.slice(0, 300) }
  }
  if (!response.ok) {
    const error: ApiError = new Error(payload.error ?? `HTTP ${String(response.status)}`)
    error.status = response.status
    throw error
  }
  return payload as T
}
