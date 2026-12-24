/**
 * dsh-harness/credentials —— 凭证门面行（常开）。
 *
 * 这一行常年在线，自己占据 DSH 的 `credentials` 服务名（`ctx.provide('credentials', …)`），
 * 内部按行配置 `backend` 把 9 个接口方法转给可切换的后端（`local` / `vaultwarden`）。
 * 设计来源与实测证据见 `docs/plan/briefs/V6.md`；行为契约见模块 `README.md` / `AGENTS.md`。
 *
 * 三个必须记住的约定：
 *   1. `Config` 里的四个字段**全是 `.volatile()`**：用户层补丁改它们时 Loader 原地更新配置引用、
 *      不重启这一行，所以 `credentials` 的提供者全程不变（不重启 = 没有「没有 provider」的窗口，
 *      也不需要停用/卸载整个 bundle 才能回退）。
 *   2. 服务**一装好就 provide**，随后才 `await` 后端初始化：初始化失败不会把整行干掉，消费者拿到
 *      的是明确错误（`CREDENTIALS_NO_BACKEND`），不会静默回退到启动环境里的同名变量。
 *   3. 切换到 Vaultwarden 后端等于整体换一套 record/ref 存储；两个后端不共享记录空间。
 *
 * 页面（凭证库）在 CR2；本行进 CR1 只做宿主侧。
 */
import z from '@deepseek-ai/schemastery'
import { registerHarnessSelfCheck } from '@dsh-harness/kernel'
import { createCredentialFacade, touchesFacadeConfig, type CredentialFacade } from './facade.ts'
import { credentialsSelfCheck } from './harness-self-check.ts'
import { registerStateRoute } from './lib/http.ts'
import { createPageCore } from './page-api.ts'
import type { LoggerLike } from './types.ts'

/** Loader 行 id（`cordis.patch.yml` 的 `id:`；用户用它单行开关）。 */
export const name = 'harness-credentials'

/** 不强制任何服务：门面只用 ctx 的通用能力（provide/on/effect/isolate）。 */
export const inject: readonly string[] = []

/** 默认后端：DSH 内置的文件凭证（与停用内置行之前的行为一致）。 */
export const DEFAULT_BACKEND = 'local'

/**
 * 行配置。
 *
 * 只有四个字段：后端选择 + Vaultwarden 的三个连接字段（`serverUrl`/`account`/`password`，
 * 与旧包完全一致，`password` 是明文随 profile 的 `.role('secret')` 只保护设置页/配置投影）。
 * 四个字段都 `.volatile()`：改任何一个都不重启这一行（见文件头第 1 条）。
 */
export const Config = z.object({
  backend: z.string().default(DEFAULT_BACKEND).volatile(),
  serverUrl: z.string().default('').volatile(),
  account: z.string().default('').volatile(),
  password: z.string().role('secret').default('').volatile(),
})

function createLogger(ctx: any): LoggerLike {
  return {
    warn(message: string): void {
      try {
        ctx.logger?.warn?.(`[credentials] ${message}`)
      } catch {
        // 日志缺失绝不能打断激活。
      }
    },
  }
}

export async function apply(ctx: any, config?: any): Promise<void> {
  const logger = createLogger(ctx)
  const facade: CredentialFacade = createCredentialFacade({ ctx, config, logger, row: name })

  ctx.effect(() => {
    const unprovide = ctx.provide('credentials', facade.service)
    return () => {
      void Promise.resolve(unprovide())
        .then(() => facade.dispose())
        .catch((error: unknown) => {
          logger.warn?.(`disposing the credentials facade failed: ${error instanceof Error ? error.message : String(error)}`)
        })
    }
  }, 'harness-credentials: credentials service')

  ctx.effect(() => {
    const off = ctx.on('loader/volatile-update', (paths: unknown) => {
      if (!touchesFacadeConfig(paths)) return
      void facade.switchBackend('volatile-update')
    })
    return typeof off === 'function' ? off : undefined
  }, 'harness-credentials: volatile backend switch')

  // 凭证页的 8 条 owner-fenced 路由（`/api/credentials-vaultwarden/*`，冻结前缀）。
  // `registerStateRoute` 自己管 `ctx.inject(['connection'])` 与逐条 `effect`；缺 connection 时静默跳过。
  // 测试里的假 ctx 没有 inject，也一起跳过（不改变现有「两个 disposer」的断言）。
  if (typeof ctx.inject === 'function') {
    try {
      registerStateRoute(ctx, createPageCore({ facade }), logger)
    } catch (error) {
      logger.warn?.(`credentials-vaultwarden page routes failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  // 宿主自检：登记进根行 `harness` 服务（诊断入口 / `harness_diagnostics` 读它）。
  // 拿不到 harness 服务时 `registerHarnessSelfCheck` 自己等 `inject(['harness'])` 或静默跳过，
  // 绝不影响本行（自检登记失败不许把凭证服务带崩）。`ctx` 没有 `effect` 就直接调用。
  const registerSelfCheck = (): (() => void) =>
    registerHarnessSelfCheck(
      ctx,
      credentialsSelfCheck(ctx, {
        row: name,
        config,
        status: () => facade.service.harnessStatus(),
      }),
    )
  if (typeof ctx.effect === 'function') ctx.effect(registerSelfCheck, 'harness-credentials: self-check')
  else registerSelfCheck()

  // 服务已经在上面 provide 了；这里只等启动期那次后端初始化（失败也不抛出）。
  await facade.ready()
}
