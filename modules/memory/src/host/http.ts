/** 宿主路由的 HTTP 小工具（与旧包 index.js 的 sendJson / readJson / httpError 同形）。 */
import type { RequestLike, ResponseLike } from './types.ts'

export const MAX_BODY_BYTES = 512 * 1024

/** 带 HTTP 状态码的错误（路由处理器统一按 error.status 回 JSON）。 */
export interface HttpError extends Error {
  status: number
  local?: unknown
  details?: unknown
}

export function httpError(status: number, message: string): HttpError {
  const error = new Error(message) as HttpError
  error.status = status
  return error
}

export function sendJson(res: ResponseLike, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'cache-control': 'no-store',
  })
  res.end(body)
}

export async function readJson(req: RequestLike): Promise<any> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    total += buf.length
    if (total > MAX_BODY_BYTES) throw httpError(413, 'request body too large')
    chunks.push(buf)
  }
  if (total === 0) return undefined
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw httpError(400, 'request body is not valid JSON')
  }
}
