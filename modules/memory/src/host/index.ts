/**
 * dsh-harness/memory — memory 模块的宿主行（M1 空壳）。
 *
 * 最小职责：注册一条匿名只读路由，证明这一行真的被 Loader 加载并激活。
 * 真实宿主逻辑（记忆读写等）在 M2 迁入。
 */
export const name = 'harness-memory'

/** 需要 webServer 才能注册路由；loader 不需要 inject（V1 结论：ctx.get('loader') 随时可读）。 */
export const inject = ['webServer']

/** 这一行自己的匿名信息路由（M1 用来做隔离 DSH 的装配验证）。 */
export const INFO_PATH = '/api/harness/memory/info'

interface ResponseLike {
  writeHead(status: number, headers: Record<string, string>): void
  end(body?: string): void
}

interface CtxLike {
  readonly webServer: { register(route: unknown): () => void }
  effect(fn: () => (() => void) | void, label?: string): unknown
}

export function apply(ctx: CtxLike): void {
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: INFO_PATH,
        auth: 'anonymous',
        handler: (_request: unknown, response: ResponseLike) => {
          response.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          })
          response.end(
            JSON.stringify({
              ok: true,
              module: 'memory',
              rowId: 'harness-memory',
              rowName: 'dsh-harness/memory',
            }),
          )
        },
      }),
    'harness-memory: info route',
  )
}
