/**
 * Horon 控制台路由（`/dsh-horon/api/*`）。
 *
 * 旧静态控制台（`modules/memory/web/`）已删：页面现在都在浏览器模块里（驾驶舱六个 Horon 页），
 * 所以 `/dsh-horon/` 返回 **404**。留下的只有 `/dsh-horon/api/*`——`console_api.py`（宿主 Python
 * 通过本地运行时 spawn）调用上游 `backend/web_api.py` 的端点函数，返回 `{status, body}`。
 * 没有 Horon HTTP 服务。
 *
 * `/dsh-horon/_dsh/*` 不在这里：那是 `api.ts` 的配置 / 状态 / 图谱 / 维护接口。
 */
import { moduleFile } from './paths.ts'
import { sendJson } from './http.ts'
import { log, type Settings } from './config.ts'
import { ensureLocalRuntime, runLocalScript } from './local.ts'
import type { RequestLike, ResponseLike } from './types.ts'

const ROUTE = '/dsh-horon'
const CONSOLE_TIMEOUT_MS = 120000

function consoleApiScript(): string {
  return moduleFile('console_api.py')
}

async function handleConsoleApi(
  s: Settings,
  req: RequestLike,
  res: ResponseLike,
  incoming: URL,
  tail: string,
): Promise<void> {
  const method = (req.method ?? 'GET').toUpperCase()
  const query = incoming.searchParams
  const parts = tail.split('/').filter(Boolean)
  const first = parts[0]
  const session = query.get('session_id') ?? ''
  let args: string[] | null = null
  if (method === 'GET') {
    if (parts.length === 1 && first === 'sessions') args = ['sessions']
    else if (parts.length === 1 && first === 'graph') args = ['graph', session]
    else if (parts.length === 2 && first === 'concepts' && parts[1] === 'search') args = ['search', query.get('q') ?? '']
    else if (parts.length === 2 && first === 'concepts') args = ['concept', parts[1] as string, session]
    else if (parts.length === 2 && first === 'neighborhood') args = ['neighborhood', parts[1] as string, session]
    else if (parts.length === 1 && first === 'reviews') args = ['reviews']
  } else if (method === 'POST') {
    req.resume?.()
    if (parts.length === 3 && first === 'reviews' && parts[2] === 'approve') args = ['approve', parts[1] as string]
    else if (parts.length === 3 && first === 'reviews' && parts[2] === 'rollback') args = ['rollback', parts[1] as string]
    else if (parts.length === 1 && first === 'audit') args = ['audit']
  }
  if (args === null) {
    sendJson(res, 404, { detail: 'not found' })
    return
  }
  try {
    const state = await ensureLocalRuntime(s.local, s.models, log, { wait: true })
    if (!state.ready) {
      sendJson(res, 503, { detail: 'Horon runtime is not ready' })
      return
    }
    const result = await runLocalScript(s.local, s.models, consoleApiScript(), args, {
      timeoutMs: CONSOLE_TIMEOUT_MS,
    })
    if (result.timedOut === true) {
      sendJson(res, 504, { detail: 'console API timed out' })
      return
    }
    if (result.code !== 0) {
      const detail = (result.err || result.out || 'console API failed').trim().slice(-800)
      sendJson(res, 500, { detail })
      return
    }
    let payload: any
    try {
      payload = JSON.parse(result.out)
    } catch {
      sendJson(res, 502, { detail: 'console API returned invalid JSON' })
      return
    }
    if (payload === null || typeof payload !== 'object' || typeof payload.status !== 'number') {
      sendJson(res, 502, { detail: 'console API returned an unexpected shape' })
      return
    }
    sendJson(res, payload.status, payload.body ?? null)
  } catch (error: any) {
    sendJson(res, 500, { detail: String(error?.message ?? error) })
  }
}

export async function handleConsole(s: Settings, req: RequestLike, res: ResponseLike, incoming: URL): Promise<void> {
  const rest = incoming.pathname.slice(ROUTE.length)
  if (rest.startsWith('/api/')) {
    return handleConsoleApi(s, req, res, incoming, rest.slice('/api/'.length))
  }
  // 旧静态控制台已删：`/dsh-horon/`、`/dsh-horon/index.html`、`/dsh-horon/*.js|css|svg` 一律 404。
  sendJson(res, 404, { detail: 'not found' })
}

export { ROUTE }
