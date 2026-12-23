/**
 * dsh-harness 根行（cordis.patch.yml 里 `name: dsh-harness` 的那一行）。
 *
 * M1 只做最小两件事：
 *   1. 提供最小内核（`ctx.provide('harness', kernel)`）；
 *   2. 注册匿名路由 `GET /api/harness/registry`，让浏览器端唯一的 client 模块
 *      知道各模块行开没开、该登记哪些页面（M0 V1 结论：浏览器端只能通过根行
 *      的路由问行状态；页面缓存不会自动更新）。
 *
 * 注意：浏览器模块只挂在包根行（M0 V1 结论）；模块行（`dsh-harness/<subpath>`）
 * 只带宿主入口，不声明 dsh.client。
 */
import { REGISTRY_PATH } from './generated/modules'
import { createKernel } from './kernel'

export const name = 'dsh-harness'

/** webServer 提供路由注册；loader 用 ctx.get('loader') 现读，不需要 inject。 */
export const inject = ['webServer']

interface ResponseLike {
  writeHead(status: number, headers: Record<string, string>): void
  end(body?: string): void
}

interface ContextLike {
  readonly webServer: { register: (route: unknown) => () => void }
  effect: (fn: () => (() => void) | void, label?: string) => unknown
  provide: (name: string, value: unknown) => () => void
  get: (name: string) => unknown
  readonly logger?: { info?: (...args: unknown[]) => void; warn?: (...args: unknown[]) => void }
}

/** 根行入口。入口可重入：所有初始化都放在 apply 里，副作用包在 ctx.effect 中。 */
export function apply(ctx: ContextLike): void {
  const kernel = createKernel(ctx)
  ctx.provide('harness', kernel)

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: REGISTRY_PATH,
        auth: 'anonymous',
        handler: (_request: unknown, response: ResponseLike) => {
          const body = JSON.stringify(kernel.getRegistry())
          response.writeHead(200, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          })
          response.end(body)
        },
      }),
    'dsh-harness: module registry route',
  )

  ctx.logger?.info?.('dsh-harness: root row ready (registry at %s)', REGISTRY_PATH)
}
