/**
 * dsh-harness/distribution — distribution 模块的宿主行（生成器 add-module 的骨架）。
 *
 * 与 modules/shell、modules/memory 同形：最小职责是注册一条匿名只读路由，
 * 证明这一行真的被 Loader 加载并激活。真实宿主逻辑（数据目录、设置、读写）在 M2 迁入，
 * 副作用一律包在 ctx.effect 里，不要写在模块顶层。
 */
export const name = 'harness-distribution'

/** 需要 webServer 才能注册路由；loader 不需要 inject（V1 结论：ctx.get('loader') 随时可读）。 */
export const inject = ['webServer']

/** 这一行自己的匿名信息路由（演练与隔离装配验证用）。 */
export const INFO_PATH = '/api/harness/distribution/info'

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
              module: 'distribution',
              rowId: 'harness-distribution',
              rowName: 'dsh-harness/distribution',
            }),
          )
        },
      }),
    'harness-distribution: info route',
  )
}
