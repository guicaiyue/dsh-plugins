/**
 * Horon 控制台页面（`web/`，随模块提交的无构建源码）与它的 `api/*`。
 *
 * 页面由插件 webServer 路由直接提供；`api/*` 由 `console_api.py`（宿主 Python 通过本地运行时
 * spawn）调用上游 `backend/web_api.py` 的端点函数，返回 `{status, body}`。没有 Horon HTTP 服务。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { moduleFile } from './paths.ts'
import { sendJson } from './http.ts'
import { log, type Settings } from './config.ts'
import { ensureLocalRuntime, runLocalScript } from './local.ts'
import type { RequestLike, ResponseLike } from './types.ts'

const ROUTE = '/dsh-horon'
const CONSOLE_TIMEOUT_MS = 120000
const CONSOLE_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

function consoleWebDir(): string {
  return moduleFile('web')
}

function consoleApiScript(): string {
  return moduleFile('console_api.py')
}

async function serveConsoleFile(res: ResponseLike, rel: string): Promise<void> {
  let decoded: string
  try {
    decoded = decodeURIComponent(rel)
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('bad request')
    return
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('bad request')
    return
  }
  const webDir = consoleWebDir()
  const file = path.resolve(webDir, decoded)
  if (file !== webDir && !file.startsWith(webDir + path.sep)) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('bad request')
    return
  }
  let data: Buffer
  try {
    data = await fs.readFile(file)
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('not found')
    return
  }
  res.writeHead(200, {
    'content-type': CONSOLE_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
  })
  res.end(data)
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
  if (rest === '') {
    res.writeHead(302, { location: `${ROUTE}/${incoming.search}`, 'cache-control': 'no-store' })
    res.end()
    return
  }
  if (rest.startsWith('/api/')) {
    return handleConsoleApi(s, req, res, incoming, rest.slice('/api/'.length))
  }
  const rel = rest === '/' ? 'index.html' : rest.replace(/^\/+/, '')
  return serveConsoleFile(res, rel)
}

export { ROUTE }
