/**
 * dsh-harness/shell — 外壳模块的宿主行。
 *
 * 两件事（都来自旧包 dsh-design-system 的宿主半边 + M1 空壳的验证路由）：
 *   1. 注册匿名只读信息路由 `/api/harness/shell/info`（M1 装配验证用，K6 的 kernel 测试按它
 *      断言「补丁行真的装上了宿主入口」）；
 *   2. 注册 `dsh-design` skill provider（skill 文件在 `modules/shell/skills/dsh-design/SKILL.md`）。
 *
 * 设计系统本体（数据、.ds-* kit、陈列页）在共享件 `@dsh-harness/ui`（libs/ui）与
 * 浏览器页 `src/client/DesignSystemPage.tsx`；宿主行不落盘、不写数据目录。
 */
import { registerHarnessSelfCheck, type SelfCheckHostCtx } from '@dsh-harness/kernel'
import { shellSelfCheck } from './harness-self-check.ts'
import { registerSkill, type SkillCtx } from './skill.ts'

export const name = 'harness-shell'

/**
 * 需要 webServer 才能注册路由。
 * `skills` 不写进 inject：skill 是可选能力（旧包也是动态 `ctx.inject(['skills'], ...)`，
 * 找不到 skill 文件就静默不注册），而且 inject 名单由 libs/dsh-api 的接口清单统计。
 */
export const inject = ['webServer']

/** 这一行自己的匿名信息路由（M1 用来做隔离 DSH 的装配验证）。 */
export const INFO_PATH = '/api/harness/shell/info'

interface ResponseLike {
  writeHead(status: number, headers: Record<string, string>): void
  end(body?: string): void
}

interface CtxLike extends SkillCtx {
  readonly webServer: { register(route: unknown): () => void }
  effect(fn: () => (() => void) | void, label?: string): unknown
  /** 读根行 kernel 服务（自检登记用 `get('harness')`）；测试桩可以没有。 */
  get?(name: string): unknown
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
              module: 'shell',
              rowId: 'harness-shell',
              rowName: 'dsh-harness/shell',
            }),
          )
        },
      }),
    'harness-shell: info route',
  )
  registerSkill(ctx)

  // 宿主自检（根行 ACTIVE / 驾驶舱页面数）：登记进根行 `harness` 服务，行停掉时随 effect 注销。
  // 根行服务未就绪时 `registerHarnessSelfCheck` 自己 inject 等它；拿不到就静默跳过。
  const selfCheck = shellSelfCheck(ctx)
  // cordis 的 ctx 运行期是完整服务容器（有 get / inject）；这里按 kernel 的窄接口传进去。
  const host = ctx as unknown as SelfCheckHostCtx
  const registerSelfCheck = (): (() => void) => registerHarnessSelfCheck(host, selfCheck)
  if (typeof ctx.effect === 'function') {
    ctx.effect(registerSelfCheck, 'harness-shell: self-check')
  } else {
    registerSelfCheck()
  }
}

/** `dsh-design` skill 定位的公开出口（发布态 npm 布局探针用）。 */
export { resolveSkillFile, skillCandidates } from './skill.ts'
