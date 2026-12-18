/** Updater state computation and installation orchestration. */

import { normalizeConfig } from './config.js'
import { collectLatestReleases } from './releases.js'
import { VERSION } from '../version.js'
import { compareVersions } from './versions.js'

export const STATE_VERSION = 1

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function isHttpUrl(value) {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * @param {string | null} source
 * @param {string | null} availability
 * @returns {'built-in' | 'local' | 'release' | 'git' | 'npm' | 'url' | 'unknown'}
 */
export function classifySource(source, availability) {
  if (typeof source !== 'string' || source.trim() === '') {
    return availability === 'installation' ? 'built-in' : 'unknown'
  }
  const value = source.trim()
  if (/^(?:link:|file:)/i.test(value)) return 'local'
  if (isHttpUrl(value)) {
    if (/\.(?:tgz|tar\.gz)(?:$|[?#])/i.test(value)) return 'release'
    return 'url'
  }
  if (/^(?:git\+|git:|github:|gitlab:|bitbucket:|git@)/i.test(value)) return 'git'
  return 'npm'
}

function packageState(entry, bundle, latest, managerAvailable) {
  const installed = bundle?.installed === true
  const installedVersion =
    typeof bundle?.version === 'string' && bundle.version.trim() !== ''
      ? bundle.version.trim()
      : null
  const availability = typeof bundle?.availability === 'string' ? bundle.availability : null
  const source = typeof bundle?.source === 'string' ? bundle.source : null
  const sourceKind = classifySource(source, availability)
  const enabled = bundle?.enabled === true

  let status
  let action = null
  if (!managerAvailable) {
    status = latest === null ? 'unavailable' : 'unknown'
  } else if (bundle === undefined || !installed) {
    status = latest === null ? 'unavailable' : 'not-installed'
    if (latest !== null) action = 'install'
  } else if (sourceKind === 'local') {
    status = 'local'
  } else if (availability === 'missing') {
    status = 'missing'
    if (latest !== null) action = 'update'
  } else if (latest === null) {
    status = 'unavailable'
  } else if (installedVersion === null) {
    status = 'unknown'
    action = 'update'
  } else {
    let order
    try {
      order = compareVersions(latest.version, installedVersion)
    } catch {
      status = 'unknown'
      action = 'update'
      return finishPackageState(entry, latest, {
        installed,
        installedVersion,
        availability,
        source,
        sourceKind,
        enabled,
        status,
        action,
        bundle,
      })
    }
    if (order > 0) {
      status = 'update'
      action = 'update'
    } else if (order === 0) {
      status = 'current'
    } else {
      status = 'ahead'
    }
  }

  return finishPackageState(entry, latest, {
    installed,
    installedVersion,
    availability,
    source,
    sourceKind,
    enabled,
    status,
    action,
    bundle,
  })
}

function finishPackageState(entry, latest, fields) {
  const { bundle, ...state } = fields
  return {
    dir: entry.dir,
    name: entry.name,
    pack: entry.pack,
    installed: state.installed,
    installedVersion: state.installedVersion,
    availability: state.availability,
    source: state.source,
    sourceKind: state.sourceKind,
    enabled: state.enabled,
    bundleError: bundle?.error?.code ?? null,
    status: state.status,
    action: state.action,
    latest: latest === null ? null : latest,
  }
}

function compactInstallResult(result) {
  if (result === null || typeof result !== 'object') return null
  const out = {}
  for (const key of [
    'application',
    'enabled',
    'stage',
    'restartRequired',
    'restartReason',
    'changed',
    'error',
    'warnings',
    'pendingBuilds',
  ]) {
    if (result[key] !== undefined) out[key] = result[key]
  }
  return out
}

/**
 * @param {{
 *   config?: object,
 *   getManager?: () => any,
 *   fetchImpl?: typeof fetch,
 *   now?: () => number,
 *   logger?: { warn?: (message: string) => void },
 * }} [deps]
 */
export function createUpdater(deps = {}) {
  const config = normalizeConfig(deps.config)
  const getManager = deps.getManager ?? (() => undefined)
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const now = deps.now ?? (() => Date.now())
  const warn = (message) => {
    try {
      deps.logger?.warn?.(message)
    } catch {
      // Logging must never break an update check.
    }
  }
  for (const warning of config.warnings ?? []) warn(warning)

  /** @type {{ releases: any[], etag: string | null, fetchedAt: string, expiresAt: number, rateLimitRemaining: number | null } | null} */
  let cache = null
  /** @type {Promise<any> | null} */
  let pending = null

  async function runFetch() {
    const url = `${config.apiBase}/repos/${config.repo}/releases?per_page=100`
    const headers = {
      accept: 'application/vnd.github+json',
      'user-agent': `dsh-plugin-updater/${VERSION}`,
      'x-github-api-version': '2022-11-28',
    }
    if (config.githubToken !== '') headers.authorization = `Bearer ${config.githubToken}`
    if (cache?.etag) headers['if-none-match'] = cache.etag
    const timeout = AbortSignal.timeout(config.timeoutMs)
    try {
      if (typeof fetchImpl !== 'function') throw new Error('global fetch is unavailable')
      const response = await fetchImpl(url, { headers, signal: timeout })
      if (response.status === 304 && cache !== null) {
        cache.expiresAt = now() + config.cacheTtlMs
        return { ...cache, fromCache: true, stale: false, error: null }
      }
      if (!response.ok) {
        let text = ''
        try {
          text = (await response.text()).trim()
        } catch {
          // Keep the status-only message.
        }
        let detail = text
        try {
          const parsed = JSON.parse(text)
          if (typeof parsed?.message === 'string' && parsed.message !== '') detail = parsed.message
        } catch {
          // Plain text body is already the detail.
        }
        const suffix = detail === '' ? '' : `: ${detail.slice(0, 240)}`
        throw new Error(`GitHub API ${response.status}${suffix}`)
      }
      const releases = await response.json()
      if (!Array.isArray(releases)) throw new Error('GitHub API returned a non-array release list')
      const rateLimitRaw = response.headers.get('x-ratelimit-remaining')
      const rateLimitRemaining =
        rateLimitRaw !== null && /^\d+$/.test(rateLimitRaw) ? Number(rateLimitRaw) : null
      cache = {
        releases,
        etag: response.headers.get('etag'),
        fetchedAt: new Date(now()).toISOString(),
        expiresAt: now() + config.cacheTtlMs,
        rateLimitRemaining,
      }
      return { ...cache, fromCache: false, stale: false, error: null }
    } catch (error) {
      const message = messageOf(error)
      if (cache !== null) {
        return { ...cache, fromCache: true, stale: true, error: message }
      }
      return {
        releases: [],
        etag: null,
        fetchedAt: null,
        expiresAt: 0,
        rateLimitRemaining: null,
        fromCache: false,
        stale: true,
        error: message,
      }
    }
  }

  async function fetchReleases({ force = false } = {}) {
    if (pending !== null) return pending
    if (!force && cache !== null && now() < cache.expiresAt) {
      return { ...cache, fromCache: true, stale: false, error: null }
    }
    const task = runFetch()
    pending = task
    try {
      return await task
    } finally {
      if (pending === task) pending = null
    }
  }

  /**
   * @param {{ force?: boolean }} [options]
   */
  async function state(options = {}) {
    const releaseInfo = await fetchReleases({ force: options.force === true })
    const latest = collectLatestReleases(releaseInfo.releases ?? [], config.managed, {
      repo: config.repo,
      allowPrerelease: config.allowPrerelease,
    })
    const errors = []
    if (releaseInfo.error) {
      errors.push({
        scope: 'github-releases',
        message: releaseInfo.error,
        stale: releaseInfo.stale === true,
      })
    }

    const manager = getManager()
    let managerError = null
    let bundles = []
    if (typeof manager?.listBundles !== 'function') {
      managerError = 'pluginManager service unavailable'
    } else {
      try {
        const listed = await manager.listBundles({
          names: config.managed.map((entry) => entry.name),
        })
        if (Array.isArray(listed)) bundles = listed
      } catch (error) {
        managerError = messageOf(error)
        errors.push({ scope: 'plugin-manager', message: managerError, stale: false })
      }
    }
    const managerAvailable = typeof manager?.installBundle === 'function' && managerError === null

    const packages = config.managed.map((entry) => {
      const bundle = bundles.find((item) => item !== null && item?.name === entry.name)
      return packageState(entry, bundle, latest.get(entry.name) ?? null, managerAvailable)
    })

    return {
      schemaVersion: STATE_VERSION,
      repo: config.repo,
      checkedAt: new Date(now()).toISOString(),
      fetchedAt: releaseInfo.fetchedAt ?? null,
      fromCache: releaseInfo.fromCache === true,
      stale: releaseInfo.stale === true,
      rateLimitRemaining: releaseInfo.rateLimitRemaining ?? null,
      allowPrerelease: config.allowPrerelease,
      manager: { available: managerAvailable, error: managerError },
      errors,
      packages,
    }
  }

  function resolveEntry(selector) {
    if (typeof selector !== 'string' || selector.trim() === '') return undefined
    const key = selector.trim()
    return config.managed.find(
      (entry) => entry.name === key || entry.dir === key || entry.pack === key,
    )
  }

  /**
   * Install the newest release tarball for one managed plugin through the
   * profile's pluginManager service. The versioned tarball URL differs from
   * the previous source spec, so the built-in manager replaces the package
   * rather than refusing it as already installed.
   *
   * @param {string} selector package name, package dir, or asset prefix
   * @param {{ force?: boolean }} [options]
   */
  async function updatePackage(selector, options = {}) {
    const entry = resolveEntry(selector)
    if (entry === undefined) throw new Error(`unknown managed plugin: ${selector}`)
    const current = await state({ force: options.force === true })
    const pkg = current.packages.find((item) => item.name === entry.name)
    if (pkg === undefined) throw new Error(`managed plugin missing from state: ${entry.name}`)
    if (!current.manager.available)
      throw new Error(current.manager.error ?? 'pluginManager unavailable')
    if (pkg.status === 'local') {
      throw new Error(`${entry.name} is installed from a local path; refusing to overwrite it`)
    }
    if (pkg.latest === null) {
      throw new Error(`no GitHub Release tarball available for ${entry.name}`)
    }
    if (
      pkg.installed &&
      pkg.installedVersion !== null &&
      pkg.status !== 'missing' &&
      pkg.status !== 'unknown'
    ) {
      let order = 0
      try {
        order = compareVersions(pkg.latest.version, pkg.installedVersion)
      } catch {
        order = 1
      }
      if (order <= 0) {
        return {
          status: 'up-to-date',
          name: entry.name,
          installedVersion: pkg.installedVersion,
          latestVersion: pkg.latest.version,
        }
      }
    }
    const manager = getManager()
    if (typeof manager?.installBundle !== 'function') {
      throw new Error('pluginManager service unavailable')
    }
    try {
      const result = await manager.installBundle(pkg.latest.assetUrl, {
        // Preserve an installed bundle's disabled state; a fresh install starts enabled.
        enabled: pkg.installed ? pkg.enabled : true,
        expected: { name: entry.name, version: pkg.latest.version },
      })
      return {
        status: 'updated',
        name: entry.name,
        from: pkg.installedVersion,
        to: pkg.latest.version,
        sourceUrl: pkg.latest.assetUrl,
        result: compactInstallResult(result),
      }
    } catch (error) {
      const message = messageOf(error)
      if (/already[- ]installed/i.test(message)) {
        return {
          status: 'up-to-date',
          name: entry.name,
          installedVersion: pkg.installedVersion,
          latestVersion: pkg.latest.version,
        }
      }
      throw error
    }
  }

  return {
    config,
    state,
    updatePackage,
    refresh: (options = {}) => state({ ...options, force: true }),
    dispose() {
      pending = null
    },
  }
}
