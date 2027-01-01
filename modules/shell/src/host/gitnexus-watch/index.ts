/**
 * GitNexus 文件监听页的宿主侧入口（`modules/shell/src/host/gitnexus-watch/`）。
 *
 * 集成方式（由 `modules/shell/src/host/index.ts` 的 `apply(ctx)` 调用）：
 *
 * ```ts
 * import { attachGitNexusWatchRoutes } from './gitnexus-watch/index.ts'
 * try {
 *   attachGitNexusWatchRoutes(ctx as unknown as GitNexusWatchHostCtx)
 * } catch (error) {
 *   ctx.logger?.warn?.(`[gitnexus-watch] attach failed: ${String(error)}`)
 * }
 * ```
 *
 * `attachGitNexusWatchRoutes(ctx, options?)` 返回 `{ route, controller, dispose }`：
 *   - 注册 `/api/harness/gitnexus-watch` 及其 `/environment` 两条 exact 路由（鉴权 + owner 闸）；
 *   - 私有安装复验成功后恢复监听，并调用可选的 `onInstalled(bin)`；
 *   - 创建控制器并在宿主启动时按 `$DSH_HOME/gitnexus-watch.json` 恢复已启用的监听；
 *   - 用 `ctx.effect` 登记子进程生命周期（宿主行停用/卸载时只停本控制器拥有的 child）；
 *   - `dispose()` 可手动撤销路由并停止自有子进程（幂等）。
 *
 * 选项只给测试/嵌入式使用：`{ dshHome, gitnexusHome, gitnexusBin, spawnProcess,
 * stopTimeoutMs, logger, now }`。默认不启动任何监听（opt-in 为空），注册表来自
 * `$GITNEXUS_HOME/registry.json` 或 `~/.gitnexus/registry.json`。
 */
import type { GuardedRoute } from '@dsh-harness/kernel'

import { WATCHERS_EFFECT_LABEL } from './constants.ts'
import {
  createGitNexusWatchController,
  type GitNexusWatchController,
  type GitNexusWatchControllerOptions,
} from './controller.ts'
import { registerGitNexusWatchRoute } from './http.ts'
import type { LoggerLike } from './types.ts'

export {
  MAX_BODY_BYTES,
  MAX_PATH_LENGTH,
  ROUTE_PATH,
  ROUTE_EFFECT_LABEL,
  STATE_FILE_NAME,
  STATE_VERSION,
  WATCHERS_EFFECT_LABEL,
} from './constants.ts'
export { GitNexusWatchError } from './errors.ts'
export {
  GitNexusWatchController,
  createGitNexusWatchController,
  type GitNexusWatchControllerOptions,
} from './controller.ts'
export {
  createGitNexusWatchHandler,
  isOwnerPeer,
  registerGitNexusWatchRoute,
  type GitNexusWatchRouteHost,
  type GitNexusWatchRouteRegistration,
} from './http.ts'
export {
  readGitNexusRegistry,
  resolveGitNexusHome,
  resolveRegistryFile,
  type GitNexusHomeOptions,
  type GitNexusRegistryEntry,
  type GitNexusRegistryRead,
  type GitNexusRegistryState,
  type ReadRegistryOptions,
} from './registry.ts'
export {
  readWatchState,
  resolveWatchStateFile,
  writeWatchState,
  type WatchStateRead,
} from './state.ts'
export type {
  LoggerLike,
  RepositorySnapshot,
  WatchSnapshot,
  WatchStatus,
} from './types.ts'
export type {
  WatchChildLike,
  WatchSpawn,
  WatchSpawnOptions,
  WatchStreamLike,
} from './process.ts'

/** 宿主行 `apply` 收到的 ctx 的最小面（与 shell 的 `CtxLike` 结构兼容）。 */
export interface GitNexusWatchHostCtx {
  readonly webServer?: { register(route: unknown): () => void } | undefined
  effect?(factory: () => (() => void) | void, label?: string): unknown
  readonly logger?: LoggerLike | undefined
}

export interface GitNexusWatchHandle {
  readonly route: GuardedRoute
  readonly controller: GitNexusWatchController
  readonly dispose: () => Promise<void>
}

export function attachGitNexusWatchRoutes(
  ctx: GitNexusWatchHostCtx,
  options: GitNexusWatchControllerOptions = {},
): GitNexusWatchHandle {
  const logger: LoggerLike = {
    warn(message: string): void {
      try {
        ctx.logger?.warn?.(`[gitnexus-watch] ${message}`)
      } catch {
        // 日志失败不影响宿主行。
      }
    },
  }
  const controller = createGitNexusWatchController({
    ...options,
    logger: options.logger ?? logger,
  })
  let registration: ReturnType<typeof registerGitNexusWatchRoute>
  try {
    registration = registerGitNexusWatchRoute(ctx, controller, logger)
  } catch (error) {
    // 控制器构造时已经按持久化状态开始恢复；注册失败必须立刻停掉自有 child，避免孤儿进程。
    void controller.dispose().catch(() => undefined)
    throw error
  }
  let watchersDispose: () => void = () => {}
  try {
    if (typeof ctx.effect === 'function') {
      const disposer = ctx.effect(
        () => () => {
          void controller.dispose()
        },
        WATCHERS_EFFECT_LABEL,
      )
      watchersDispose = typeof disposer === 'function' ? (disposer as () => void) : () => {}
    }
  } catch (error) {
    try {
      registration.dispose()
    } catch {
      // 路由撤销失败不掩盖原始错误。
    }
    void controller.dispose().catch(() => undefined)
    throw error
  }
  let disposed = false
  const dispose = async (): Promise<void> => {
    if (disposed) return
    disposed = true
    try {
      registration.dispose()
    } catch {
      // 路由已随宿主行卸载时撤销失败不影响停止子进程。
    }
    try {
      watchersDispose()
    } catch {
      // 同上。
    }
    await controller.dispose()
  }
  return { route: registration.route, controller, dispose }
}
