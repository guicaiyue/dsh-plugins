/**
 * dsh-harness/shell — 外壳模块的宿主行。
 *
 * 宿主职责：
 *   1. 注册匿名只读信息路由 `/api/harness/shell/info`（M1 装配验证用，K6 的 kernel 测试按它
 *      断言「补丁行真的装上了宿主入口」）；
 *   2. 注册 `dsh-design` skill provider（skill 文件在 `modules/shell/skills/dsh-design/SKILL.md`）；
 *   3. 注册设计资料库 prefix 路由 `/api/harness/design-library/*`（`auth: 'required'`）与
 *      可选工具 `design_library`（见 `design-library.ts`）；
 *   4. 自检登记（`harness-self-check.ts`）；
 *   5. GitNexus 环境检测、安装、MCP、技能与仓库监听；
 *   6. 设计系统子 Preset 贡献（经 context-domains 对全部主会话开放 `preset_subagent`）
 *      与主会话前端页面设计委派提示（见 `design-agent.ts`）。
 *
 * 设计系统本体（数据、.ds-* kit、陈列页）在共享件 `@dsh-harness/ui`（libs/ui）与
 * 浏览器页 `src/client/DesignSystemPage.tsx`。资料库仅在用户使用管理功能
 * （新建/修改/删除/显式导入）时写 `$DSH_HOME/design-library/records/<id>.json`；
 * 读、检索、预览不落盘，也不写仓库里的任何文件。
 */
import { registerHarnessSelfCheck, type SelfCheckHostCtx } from '@dsh-harness/kernel'
import { registerDesignAgent } from './design-agent.ts'
import { registerDesignLibrary } from './design-library.ts'
import type { DesignLibraryHostCtx } from './design-library.ts'
import { registerGitNexus } from './gitnexus.ts'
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
  readonly logger?: { warn?(message: string): void } | undefined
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

  // 设计资料库（DSG3）：prefix 路由 + 可选 `design_library` 工具。内部自己吞错只 warn，
  // 资料服务异常不影响上面的信息路由、skill 与自检。
  try {
    registerDesignLibrary(ctx as unknown as DesignLibraryHostCtx)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    try {
      ctx.logger?.warn?.(`[design-library] registration failed: ${message}`)
    } catch {
      // 日志失败不影响宿主行。
    }
  }
  try {
    registerGitNexus(ctx)
  } catch (error) {
    try {
      ctx.logger?.warn?.(`[gitnexus-watch] registration failed: ${String(error)}`)
    } catch {
      // 可选的索引功能异常不影响驾驶舱及外壳行的其他功能。
    }
  }
  try {
    registerDesignAgent(ctx as unknown as Parameters<typeof registerDesignAgent>[0])
  } catch (error) {
    try {
      ctx.logger?.warn?.(`[design-agent] registration failed: ${String(error)}`)
    } catch {
      // 子代理委派为增量能力，异常不影响 shell 原有宿主职责。
    }
  }
}

/** `dsh-design` skill 定位的公开出口（发布态 npm 布局探针用）。 */
export { resolveSkillFile, skillCandidates } from './skill.ts'
