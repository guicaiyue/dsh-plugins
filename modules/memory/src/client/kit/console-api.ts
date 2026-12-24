/**
 * 旧控制台页面的 JSON 客户端（逐字搬自旧包 `packages/dsh-horon/web/api.js`）。
 *
 * 旧控制台页面在 `/dsh-horon/` 下用相对路径 `api/*` 发请求，由宿主 `console.ts` 的
 * `/dsh-horon/api/*` 路由 + `console_api.py` 回答。驾驶舱「审核」「解剖」两页不在那个
 * 目录里，所以把相对前缀换成冻结的绝对前缀 `/dsh-horon/api/`，其余逐字一致：
 *   - 非 2xx 抛带 `status` 的 Error（message 取响应 `detail`，否则截断正文到 300 字）；
 *   - 空响应体 → `null`；解析失败 → `null`（仅非 2xx 时拿正文当 detail）。
 */
import type { ConsoleApi } from './types.ts'

/** 旧控制台页面的接口前缀（旧包 `const BASE = 'api/'` 的绝对形态）。 */
export const CONSOLE_API_BASE = '/dsh-horon/api/'

/** `request` 的形态错误：非 2xx 时带 HTTP 状态码。 */
export interface ConsoleApiError extends Error {
  status?: number
}

async function request(path: string, options: { method?: string } = {}): Promise<any> {
  const init: RequestInit = { ...options, headers: { accept: 'application/json' } }
  const res = await fetch(`${CONSOLE_API_BASE}${path}`, init)
  const text = await res.text()
  let body: any = null
  try {
    body = text === '' ? null : JSON.parse(text)
  } catch {
    body = null
  }
  if (!res.ok) {
    const detail =
      body !== null && typeof body === 'object' && typeof (body as { detail?: unknown }).detail === 'string'
        ? (body as { detail: string }).detail
        : text.slice(0, 300)
    const error = new Error(detail || `HTTP ${String(res.status)}`) as ConsoleApiError
    error.status = res.status
    throw error
  }
  return body
}

const sessionQuery = (session?: string): string => `session_id=${encodeURIComponent(session ?? '')}`

/**
 * 旧 `web/api.js` 的七个方法（审核 / 解剖页只用 reviews、approve、rollback、audit、sessions、search、neighborhood）。
 * 旧 `web/api.js` 的 `graph` / `concept` 两个方法没有搬：驾驶舱「图谱」页走的是宿主
 * `/dsh-horon/_dsh/graph`（`src/host/graph.ts`），不是旧控制台的 `/dsh-horon/api/graph`；
 * `concept` 连旧控制台视图都没调用过（旧 `graph-view.js:412` 调的是 `api.graph`，别的是
 * `sessions` / `search` / `neighborhood` / `reviews`）。
 */
export const consoleApi: ConsoleApi = {
  sessions: () => request('sessions'),
  neighborhood: (id, session) => request(`neighborhood/${encodeURIComponent(String(id))}?${sessionQuery(session)}`),
  search: (q) => request(`concepts/search?q=${encodeURIComponent(q)}`),
  reviews: () => request('reviews'),
  approve: (id) => request(`reviews/${encodeURIComponent(String(id))}/approve`, { method: 'POST' }),
  rollback: (id) => request(`reviews/${encodeURIComponent(String(id))}/rollback`, { method: 'POST' }),
  audit: () => request('audit', { method: 'POST' }),
}
