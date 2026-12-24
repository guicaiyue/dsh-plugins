/**
 * dsh-harness/distribution —— 分发模块的宿主行（旧包 `packages/dsh-plugin-updater` 的宿主半边）。
 *
 * 做一个「只做自更新」的插件更新服务：
 *   1. 注册已认证 Fetch 路由 `/api/plugin-updater/state`（冻结）与 `/api/plugin-updater/update`；
 *   2. 注册可选的 agent 工具 `plugin_updater`（冻结名/参数）；
 *   3. 更新只经 profile 的 `pluginManager.installBundle`，装版本化 GitHub Release tarball
 *      （`dsh-harness-<version>.tgz`），不走 npm；受管清单只有 `dsh-harness` 一个条目。
 *
 * 没有 `connection` / `pluginManager` / `tools` 时不抛错，只在状态里报告不可用。
 * 可重入：动态注入都用 `effect` 注册，行关掉时清掉 managerRef 与路由/工具。
 */

import { VERSION } from '../shared/constants.ts'
import { registerHarnessSelfCheck, type SelfCheckHostCtx } from '@dsh-harness/kernel'
import { distributionSelfCheck } from './harness-self-check.ts'
import { registerHttp } from './http.ts'
import { registerTool } from './tool.ts'
import { createUpdater } from './updater.ts'
import type { HostCtx, LoggerLike, PluginManagerLike } from './types.ts'

/** Loader 行 id（`cordis.patch.yml` 的 `id:`；用户用它单行开关）。 */
export const name = 'harness-distribution'

/** 不强制任何服务：路由、工具、pluginManager 都是可选接入（与旧包一致）。 */
export const inject: readonly string[] = []

export { VERSION }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function apply(ctx: HostCtx, config?: unknown): void {
  const logger: LoggerLike = {
    warn(message: string): void {
      try {
        ctx.logger?.warn?.(`[distribution] ${message}`)
      } catch {
        // 日志缺失绝不能打断激活。
      }
    },
  }

  const managerRef: { current: PluginManagerLike | undefined } = { current: undefined }
  ctx.inject(['pluginManager'], (scoped) => {
    const manager = scoped.pluginManager
    if (manager === undefined || manager === null) return
    const effect =
      typeof scoped.effect === 'function'
        ? scoped.effect.bind(scoped)
        : typeof ctx.effect === 'function'
          ? ctx.effect.bind(ctx)
          : undefined
    try {
      if (effect !== undefined) {
        effect(() => {
          managerRef.current = manager
          return () => {
            if (managerRef.current === manager) managerRef.current = undefined
          }
        }, 'harness-distribution: pluginManager')
      } else {
        managerRef.current = manager
      }
    } catch (error) {
      managerRef.current = manager
      logger.warn?.(`pluginManager hook failed: ${messageOf(error)}`)
    }
  })

  const updater = createUpdater({
    config,
    getManager: () => managerRef.current,
    logger,
  })

  // 宿主自检（受管清单只有本包 / GitHub API 主机名）：登记进根行 `harness` 服务。
  // 根行服务未就绪时 `registerHarnessSelfCheck` 自己 inject 等它；拿不到就静默跳过。
  const selfCheck = distributionSelfCheck(config)
  // cordis 的 ctx 运行期是完整服务容器（有 get / inject）；这里按 kernel 的窄接口传进去。
  const host = ctx as unknown as SelfCheckHostCtx
  const registerSelfCheck = (): (() => void) => registerHarnessSelfCheck(host, selfCheck)
  if (typeof ctx.effect === 'function') {
    ctx.effect(registerSelfCheck, 'harness-distribution: self-check')
  } else {
    registerSelfCheck()
  }

  registerHttp(ctx, updater, logger)
  ctx.inject(['tools'], (scoped) => registerTool(scoped, updater, logger))
}
