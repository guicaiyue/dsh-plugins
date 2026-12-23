/**
 * dsh-credentials-vaultwarden — Host half.
 *
 * Replaces the built-in credential provider with one backed by a private
 * Vaultwarden account. The plugin's bundle patch disables the base
 * `credentials` row and inserts this provider row; this class provides the
 * `credentials` Cordis service via CredentialProvider and delegates to the
 * Vaultwarden session. `registerStateRoute` also registers the owner-fenced
 * page routes for user credentials and read-only private-record metadata.
 */

import { Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { defaultDshHome, normalizeConfig, resolveLegacyPath, resolveStateDir } from './lib/config.mjs'
import { createProvider } from './lib/provider.mjs'
import { registerStateRoute } from './lib/http.mjs'

let homePaths
try {
  homePaths = await import('@deepseek-ai/dsh-home-paths')
} catch {
  homePaths = undefined
}

function resolveHome() {
  if (typeof homePaths?.resolveDshHome === 'function') return homePaths.resolveDshHome()
  return defaultDshHome()
}

export default class VaultwardenCredentialProvider extends CredentialProvider {
  static Config = z.object({
    serverUrl: z.string().default(''),
    account: z.string().default(''),
    password: z.string().role('secret').default(''),
  })

  constructor(ctx, config) {
    super(ctx)
    const normalized = normalizeConfig(config)
    const home = resolveHome()
    const stateDir = resolveStateDir({ home, dshPath: homePaths?.dshPath })
    const legacyPath = resolveLegacyPath({ home })
    const logger = {
      warn: (message) => {
        try {
          ctx.logger?.warn?.(`[credentials-vaultwarden] ${message}`)
        } catch {}
      },
    }
    this.core = createProvider({
      config: normalized,
      env: launchEnvironmentOf(ctx),
      stateDir,
      legacyPath,
      logger,
      emitRef: ref => this.notifyUpdated(ref),
      emitRecord: key => this.notifyRecordUpdated(key),
    })
  }

  resolve(ref) {
    return this.core.resolve(ref)
  }

  describe(ref) {
    return this.core.describe(ref)
  }

  set(ref, value) {
    return this.core.set(ref, value)
  }

  unset(ref) {
    return this.core.unset(ref)
  }

  readRecord(key) {
    return this.core.readRecord(key)
  }

  describeRecord(key) {
    return this.core.describeRecord(key)
  }

  listRecords() {
    return this.core.listRecords()
  }

  modifyRecord(key, mutate) {
    return this.core.modifyRecord(key, mutate)
  }

  deleteRecord(key) {
    return this.core.deleteRecord(key)
  }

  async* [Service.init]() {
    yield async () => {
      await this.core.dispose()
    }
    this.core.start()
    registerStateRoute(this.ctx, this.core, {
      warn: (message) => {
        try { this.ctx.logger?.warn?.(`[credentials-vaultwarden] ${message}`) } catch {}
      },
    })
  }
}
