/**
 * 设计资料库宿主侧入口（DSG3 阶段 3）。
 *
 * 一个宿主行里追加的能力（不新增 host row、不改 `inject` 名单）：
 *   1. prefix 路由 `/api/harness/design-library/*`（`auth: 'required'`，走 kernel 鉴权闸）；
 *   2. 可选 agent 工具 `design_library`（`ctx.inject(['tools'], ...)` 动态注册，缺 tools 就跳过）；
 *   3. 用户目录 `$DSH_HOME/design-library/records/<id>.json`（只有增改删才写；读/检索不落盘）。
 *
 * 任何注册失败只 warn，不抛：资料服务异常不影响主题与业务页（`modules/shell/src/host/index.ts`
 * 里的 info 路由、skill、自检照常注册）。
 */
import { createDesignLibrary, type DesignLibrary, type DesignLibraryOptions } from './design-library/library.ts'
import { registerDesignLibraryHttp } from './design-library/http.ts'
import { registerDesignLibraryTool } from './design-library/tool.ts'
import type { DesignLibraryHostCtx, LoggerLike } from './design-library/host-types.ts'

export { createDesignLibrary } from './design-library/library.ts'
export { validateLibraryAssets, EXPECTED_DESIGN_COUNT } from './design-library/validate.ts'
export {
  LIBRARY_DIR_NAME,
  RECORDS_DIR_NAME,
  ROUTE_PREFIX,
  TOOL_NAME,
  UPSTREAM_COMMIT,
  UPSTREAM_REPOSITORY,
} from './design-library/constants.ts'
export { ROUTES_EFFECT_LABEL } from './design-library/http.ts'
export { TOOL_EFFECT_LABEL } from './design-library/tool.ts'
export type { DesignLibrary, DesignLibraryOptions } from './design-library/library.ts'
export type { DesignLibraryHostCtx } from './design-library/host-types.ts'

export interface RegisterDesignLibraryOptions {
  /** 测试用：传入已建好的资料服务（例如临时 homeDir / 资产目录）。 */
  readonly library?: DesignLibrary | undefined
  readonly homeDir?: string | undefined
  readonly assetsDir?: string | null | undefined
}

function loggerOf(ctx: DesignLibraryHostCtx): LoggerLike {
  return {
    warn(message: string): void {
      try {
        ctx.logger?.warn?.(`[design-library] ${message}`)
      } catch {
        // 日志缺失绝不能打断激活。
      }
    },
  }
}

/**
 * 注册资料库（路由 effect + 工具 effect）。返回所用 `DesignLibrary` 实例（页面与工具共用）。
 * 需要 `ctx.webServer` 已由宿主行的 `inject: ['webServer']` 保证；测试桩可直接传。
 */
export function registerDesignLibrary(
  ctx: DesignLibraryHostCtx,
  options: RegisterDesignLibraryOptions = {},
): DesignLibrary {
  const logger = loggerOf(ctx)
  const libraryOptions: DesignLibraryOptions = {
    ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
    ...(options.assetsDir === undefined ? {} : { assetsDir: options.assetsDir }),
    logger,
  }
  const library = options.library ?? createDesignLibrary(libraryOptions)

  try {
    registerDesignLibraryHttp(ctx, library, logger)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.warn?.(`routes registration skipped: ${message}`)
  }

  try {
    const inject = ctx.inject
    if (typeof inject === 'function') {
      inject.call(ctx, ['tools'], (scoped) => {
        try {
          registerDesignLibraryTool(scoped, library, logger)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          logger.warn?.(`tool registration skipped: ${message}`)
        }
      })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.warn?.(`tool inject skipped: ${message}`)
  }

  return library
}
