/**
 * 凭证页的 API 层（旧包 `client/client.js` 的 `API` / `callApi` / `writeClipboard` 原样搬入）。
 *
 * 冻结约束（K10 契约）：路由前缀 `/api/credentials-vaultwarden` 与这 8 条路径不改；
 * 请求一律 `credentials: 'same-origin'`、`cache: 'no-store'`、`accept: application/json`；
 * 值只在 `POST reveal` 的响应里出现一次，页面把它留在组件内存里（不落 localStorage/sessionStorage）。
 */

/** 8 条 Host 路由（与 `modules/credentials/src/host/lib/http.ts` 的常量一一对应）。 */
export const API = {
  state: '/api/credentials-vaultwarden/state',
  credentials: '/api/credentials-vaultwarden/credentials',
  reveal: '/api/credentials-vaultwarden/credentials/reveal',
  create: '/api/credentials-vaultwarden/credentials/create',
  update: '/api/credentials-vaultwarden/credentials/update',
  delete: '/api/credentials-vaultwarden/credentials/delete',
  records: '/api/credentials-vaultwarden/private-records',
  record: '/api/credentials-vaultwarden/private-records/get',
} as const

/** 带 `code` 的错误（页面按 code 选文案：旧页面的 `error.code` 约定）。 */
export interface CodedError extends Error {
  code: string
}

function coded(code: string): CodedError {
  const error = new Error(code) as CodedError
  error.code = code
  return error
}

/**
 * 调一条 Host 路由并拆 `{ ok, value }` 信封。
 *
 * - 网络失败 → `vaultwarden-unavailable`（旧行为：页面把它当「Vaultwarden 不可用」）；
 * - 非 2xx 或 `ok !== true` → 用服务端的 `error.code`，没有就 `http-<status>`；
 * - 成功返回 `payload.value`。
 */
export async function callApi(method: string, path: string, body?: unknown): Promise<unknown> {
  const init: {
    method: string
    credentials: 'same-origin'
    cache: 'no-store'
    headers: Record<string, string>
    body?: string
  } = {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { accept: 'application/json' },
  }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let response: Response
  try {
    response = await fetch(path, init)
  } catch {
    throw coded('vaultwarden-unavailable')
  }
  let payload: any = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (!response.ok || !payload || payload.ok !== true) {
    const code =
      payload && payload.error && typeof payload.error.code === 'string'
        ? payload.error.code
        : `http-${response.status}`
    throw coded(code)
  }
  return payload.value
}

/** 写剪贴板；浏览器拒绝授权或没有剪贴板时抛 `copy-failed`（页面据此提示 `copyFailed`）。 */
export async function writeClipboard(text: string): Promise<void> {
  try {
    if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      throw new Error('no clipboard')
    }
    await navigator.clipboard.writeText(text)
  } catch {
    throw coded('copy-failed')
  }
}
