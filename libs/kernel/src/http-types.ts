/**
 * HTTP 路由的类型与响应工具：宿主路由（`ctx.webServer.register` 的
 * `(req, res, peer)`）与 Fetch 风格路由（`ctx.connection.fetch.register` 的
 * `(request) => Response`）都要用。
 *
 * 这个文件只用 Web 标准与普通 JS（`Request` / `Response` / `URL`），不引
 * node 内置模块，浏览器侧也能安全引用。
 */

/** node:http 请求的最小结构（`IncomingMessage` 的结构子集）。 */
export interface NodeRequestLike {
  readonly method?: string | undefined
  readonly url?: string | undefined
  readonly headers?: Headers | Readonly<Record<string, string | readonly string[] | undefined>> | undefined
}

/** node:http 响应的最小结构（`ServerResponse` 的结构子集）。 */
export interface NodeResponseLike {
  readonly headersSent?: boolean | undefined
  statusCode?: number
  writeHead?: ((status: number, headers?: Record<string, string>) => unknown) | undefined
  setHeader?: ((name: string, value: string) => unknown) | undefined
  end: (body?: string) => unknown
}

/**
 * DSH `ctx.webServer.register` 的 handler 形状（DSH 0.3 的第三参是准入后的
 * peer；0.2 只有前两参）。
 */
export type NodeRouteHandler = (
  req: NodeRequestLike,
  res: NodeResponseLike,
  peer?: unknown,
) => void | Promise<void>

/** Fetch 风格路由的 handler 形状（`connection.fetch.register` 的 `fetch`）。 */
export type FetchRouteHandler = (request: Request) => Response | Promise<Response>

/** 把任意抛出物转成可读消息。 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 往 node 响应里写文本。优先走 `writeHead`（真实 `ServerResponse` 与测试里的
 * 假响应都有）；没有 `writeHead` 时退回 `statusCode` + `setHeader`。
 *
 * `headers` 会覆盖默认的 `content-type` / `cache-control`。
 */
export function writeNodeText(
  res: NodeResponseLike,
  status: number,
  body: string,
  headers?: Readonly<Record<string, string>> | undefined,
): void {
  if (res.headersSent === true) return
  const finalHeaders: Record<string, string> = {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    ...(headers ?? {}),
  }
  if (typeof res.writeHead === 'function') {
    res.writeHead(status, finalHeaders)
  } else {
    res.statusCode = status
    if (typeof res.setHeader === 'function') {
      for (const [name, value] of Object.entries(finalHeaders)) res.setHeader(name, value)
    }
  }
  res.end(body)
}

/** 往 node 响应里写 JSON（`content-type: application/json`、`no-store`）。 */
export function writeNodeJson(
  res: NodeResponseLike,
  status: number,
  payload: unknown,
  headers?: Readonly<Record<string, string>> | undefined,
): void {
  const body = JSON.stringify(payload)
  if (typeof body !== 'string') {
    throw new TypeError('kernel: payload is not representable as JSON')
  }
  writeNodeText(res, status, body, {
    'content-type': 'application/json; charset=utf-8',
    ...(headers ?? {}),
  })
}

/** 构造 Fetch 风格 JSON 响应。 */
export function jsonResponse(payload: unknown, status = 200, headers?: Readonly<Record<string, string>> | undefined): Response {
  const body = JSON.stringify(payload)
  if (typeof body !== 'string') {
    throw new TypeError('kernel: payload is not representable as JSON')
  }
  return new Response(body, {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...(headers ?? {}),
    },
  })
}
