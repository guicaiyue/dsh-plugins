/**
 * HTTP 层公共件：路由前缀、依赖形状、JSON 收发与错误工具。
 *
 * 响应形状冻结：一律 `{ ok: true, value }` / `{ ok: false, error: { code, message } }`；
 * `content-type: application/json; charset=utf-8` + `cache-control: no-store`。
 * 写响应复用共享内核的 `writeNodeJson`（它先写 `no-store`，再由传入的头覆盖 content-type）。
 */
import { writeNodeJson, type NodeRequestLike, type NodeResponseLike } from '@dsh-harness/kernel'
import type { AgentService } from '../agents/service.ts'
import type { CompactionBudget } from '../compaction.ts'
import type { PresetMasker } from '../preset-hide.ts'
import type { ContextDomainsStore } from '../store.ts'
import type { LoggerLike } from '../types.ts'

/** 路由前缀（冻结：contract-guard `route.context-domains.prefix`）。 */
export const PREFIX = '/context-domains/api'

/** 请求体上限（512 KiB）。 */
export const MAX_BODY_BYTES = 512 * 1024

/** 这条 prefix 路由的 effect 标签（卸载/热更时按它撤销）。 */
export const ROUTE_EFFECT_LABEL = 'context-domains: api routes'

export interface HttpDeps {
  readonly store: ContextDomainsStore
  readonly config?: Readonly<Record<string, never>> | undefined
  readonly budget?: CompactionBudget | undefined
  readonly presetMasker?: PresetMasker | undefined
  readonly logger?: LoggerLike | undefined
  readonly agents?: AgentService | undefined
  readonly blankCache?: import('../observe/blank-check.ts').BlankVerificationCache | undefined
  readonly titleCache?: import('../observe/title-fill.ts').TitleCache | undefined
}

/** node 风格请求的最小形状：多了 async 迭代（读 body 用）。 */
export interface HttpRequest extends NodeRequestLike {
  [Symbol.asyncIterator]?(): AsyncIterator<unknown>
}

export type HttpResponse = NodeResponseLike

export interface HttpUrl {
  readonly pathname: string
  readonly searchParams: { get(name: string): string | null }
}

export type HttpHandler = (
  req: HttpRequest,
  res: HttpResponse,
  url: URL,
  body: Record<string, unknown>,
  peer?: unknown,
) => Promise<unknown>

export type HandlerMap = Record<string, HttpHandler>

/** 带状态码的错误（router 按 `error.status` 决定响应状态与错误码）。 */
export function httpError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status })
}

/** 轨道/错误都是同一个 JSON 信封。 */
export function sendJson(res: HttpResponse, status: number, payload: unknown): void {
  if (res.headersSent === true) return
  writeNodeJson(res, status, payload)
}

export const ok = (res: HttpResponse, value: unknown): void => sendJson(res, 200, { ok: true, value })

export const fail = (res: HttpResponse, status: number, code: string, message: string): void =>
  sendJson(res, status, { ok: false, error: { code, message } })

function chunkToBuffer(chunk: unknown): Buffer {
  if (Buffer.isBuffer(chunk)) return chunk
  if (chunk instanceof Uint8Array) return Buffer.from(chunk)
  return Buffer.from(String(chunk))
}

/** 读 JSON 请求体：空体 = `{}`；超 512 KiB → 413；不是合法 JSON → 400。 */
export async function readJson(req: HttpRequest, parse: (text: string) => unknown = JSON.parse): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  const iterate = req[Symbol.asyncIterator]
  if (typeof iterate === 'function') {
    const stream: AsyncIterable<unknown> = { [Symbol.asyncIterator]: () => iterate.call(req) }
    for await (const chunk of stream) {
      const buffer = chunkToBuffer(chunk)
      size += buffer.length
      if (size > MAX_BODY_BYTES) throw httpError('body too large', 413)
      chunks.push(buffer)
    }
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  try {
    // 原样透传解析结果：非对象 body 后续按「字段缺失」处理（与旧包一致）。
    return parse(text) as Record<string, unknown>
  } catch {
    throw httpError('body is not valid JSON', 400)
  }
}
