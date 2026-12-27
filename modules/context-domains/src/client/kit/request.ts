/**
 * 页面 / 插槽与 Host 之间的最小客户端（搬自旧包 `client.js` 的 `call`）。
 *
 * 接口面是冻结的（CT1 的 README「接口（冻结，一个字都不能改）」）：前缀
 * `/context-domains/api`，响应一律 `{ ok: true, value }` / `{ ok: false, error }`。
 * 这里只做两件事：拼请求、把失败变成一条可读的 `Error`（页面把消息原样显示出来）。
 */

/** 路由前缀（冻结；旧包同值）。 */
export const API_PREFIX = '/context-domains/api'

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null
}

function responseError(payload: unknown): JsonRecord | undefined {
  if (!isRecord(payload)) return undefined
  return isRecord(payload.error) ? payload.error : undefined
}

export class ContextDomainsRequestError extends Error {
  readonly status: number
  readonly code: string | undefined

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/**
 * 发一次请求。`body` 省略时是 GET（只带 accept），否则 POST JSON。
 * 非 2xx 或 `ok !== true` 一律抛 `Error(message)`：页面直接把消息显示出来。
 */
export async function call<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const init: RequestInit =
    body === undefined
      ? { headers: { accept: 'application/json' } }
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
  if (signal !== undefined) init.signal = signal
  const response = await fetch(`${API_PREFIX}${path}`, init)
  const payload: unknown = await response.json().catch(() => null)
  const ok = isRecord(payload) && payload.ok === true
  if (!response.ok || !ok) {
    const error = responseError(payload)
    const message = typeof error?.message === 'string' && error.message !== '' ? error.message : `HTTP ${response.status}`
    const code = typeof error?.code === 'string' ? error.code : undefined
    throw new ContextDomainsRequestError(message, response.status, code)
  }
  return (payload as { value: T }).value
}

/** 把未知异常转成页面要显示的一行字（旧包口径：`cause.message ?? String(cause)`）。 */
export function describeCause(cause: unknown): string {
  if (cause instanceof Error) return cause.message
  return String(cause)
}
