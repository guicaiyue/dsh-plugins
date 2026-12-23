/**
 * dsh-plugin-updater — Host half.
 *
 * Serves the Releases state for the Web tab registered by the Client half and
 * exposes the same operations as a `plugin_updater` tool. Installs are handed
 * to the profile's own `pluginManager` service as versioned GitHub Release
 * `.tgz` URLs, so no npm registry is involved and the dependency saved in the
 * profile points at the release artifact.
 */

import { createUpdater } from './lib/updater.js'
import { registerHttp } from './lib/http.js'
import { registerTool } from './lib/tool.js'
import { messageOf } from './lib/strings.js'
import { VERSION } from './version.js'

export const name = '@xirizhi/dsh-plugin-updater'

/** No required services: HTTP and tool halves attach only when present. */
export const inject = []

export { VERSION }

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {object} [config]
 */
export function apply(ctx, config) {
  const logger = {
    warn(message) {
      try {
        ctx.logger?.warn?.(`[plugin-updater] ${message}`)
      } catch {
        // A missing logger must never break activation.
      }
    },
  }

  /** @type {{ current: any }} */
  const managerRef = { current: undefined }
  ctx.inject(['pluginManager'], (scoped) => {
    const effect =
      typeof scoped.effect === 'function' ? scoped.effect.bind(scoped) : ctx.effect.bind(ctx)
    try {
      effect(() => {
        managerRef.current = scoped.pluginManager
        return () => {
          if (managerRef.current === scoped.pluginManager) managerRef.current = undefined
        }
      }, 'plugin-updater: pluginManager')
    } catch (error) {
      managerRef.current = scoped.pluginManager
      logger.warn(`pluginManager hook failed: ${messageOf(error)}`)
    }
  })

  const updater = createUpdater({
    config,
    getManager: () => managerRef.current,
    logger,
  })
  registerHttp(ctx, updater, logger)
  ctx.inject(['tools'], (scoped) => registerTool(scoped, updater, logger))
}
