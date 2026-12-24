/**
 * 更新状态计算与安装编排（搬自旧包 `packages/dsh-plugin-updater/lib/updater.js`）。
 *
 * 行为与旧包一致（状态字段、缓存、错误降级、安装只经 `pluginManager.installBundle`
 * 且用版本化 URL）；范围改成只更新本合包 `dsh-harness`（见 `config.ts` 的说明）。
 *
 * **单包收敛**：旧包按「八包受管清单」遍历（`managed.map`/`find`、每条一个 bundle、每条一个
 * 候选）；现在 `config.ts` 的归一化保证 `managed` 恒为 `[SELF_ENTRY]`，所以这里只取那一条，
 * 不再留多包遍历/分支。对外形状不变：`state.packages` 仍是数组（长度 1），选择器仍认
 * `dsh-harness` 的 `name`/`dir`/`pack` 三种写法，`update` 仍返回 `results` 数组。
 */

import { VERSION } from '../shared/constants.ts'
import { collectLatestReleases } from '../shared/releases.ts'
import { classifySource } from '../shared/sources.ts'
import type {
  ManagedEntry,
  PackageAction,
  PackageState,
  PackageStatus,
  ReleaseCandidate,
  UpdaterState,
} from '../shared/types.ts'
import { compareVersions } from '../shared/versions.ts'
import { SELF_ENTRY, normalizeConfig } from './config.ts'
import type { UpdaterConfig } from './config.ts'
import type { BundleLike, LoggerLike, PluginManagerLike } from './types.ts'

export { STATE_VERSION } from '../shared/constants.ts'

export interface ReleaseCache {
  releases: unknown[]
  etag: string | null
  fetchedAt: string | null
  expiresAt: number
  rateLimitRemaining: number | null
}

export interface ReleaseInfo extends ReleaseCache {
  readonly fromCache: boolean
  readonly stale: boolean
  readonly error: string | null
}

export interface UpdaterDeps {
  readonly config?: unknown
  readonly getManager?: () => PluginManagerLike | undefined
  readonly fetchImpl?: typeof fetch | undefined
  readonly now?: () => number
  readonly logger?: LoggerLike | undefined
}

export type UpdatePackageResult =
  | {
      readonly status: 'up-to-date'
      readonly name: string
      readonly installedVersion: string | null
      readonly latestVersion: string
    }
  | {
      readonly status: 'updated'
      readonly name: string
      readonly from: string | null
      readonly to: string
      readonly sourceUrl: string
      readonly result: Record<string, unknown> | null
    }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function packageState(
  entry: ManagedEntry,
  bundle: BundleLike | undefined,
  latest: ReleaseCandidate | null,
  managerAvailable: boolean,
): PackageState {
  const installed = bundle?.installed === true
  const installedVersion =
    typeof bundle?.version === 'string' && bundle.version.trim() !== ''
      ? bundle.version.trim()
      : null
  const availability = typeof bundle?.availability === 'string' ? bundle.availability : null
  const source = typeof bundle?.source === 'string' ? bundle.source : null
  const sourceKind = classifySource(source, availability)
  const enabled = bundle?.enabled === true

  const bundleErrorRaw = bundle?.error
  const bundleError =
    bundleErrorRaw !== null &&
    bundleErrorRaw !== undefined &&
    typeof bundleErrorRaw.code === 'string'
      ? bundleErrorRaw.code
      : null

  let status: PackageStatus
  let action: PackageAction = null
  const finish = (): PackageState => ({
    dir: entry.dir,
    name: entry.name,
    pack: entry.pack,
    installed,
    installedVersion,
    availability,
    source,
    sourceKind,
    enabled,
    bundleError,
    status,
    action,
    latest,
  })

  if (!managerAvailable) {
    status = latest === null ? 'unavailable' : 'unknown'
    return finish()
  }
  if (bundle === undefined || !installed) {
    status = latest === null ? 'unavailable' : 'not-installed'
    if (latest !== null) action = 'install'
    return finish()
  }
  if (sourceKind === 'local') {
    status = 'local'
    return finish()
  }
  if (availability === 'missing') {
    status = 'missing'
    if (latest !== null) action = 'update'
    return finish()
  }
  if (latest === null) {
    status = 'unavailable'
    return finish()
  }
  if (installedVersion === null) {
    status = 'unknown'
    action = 'update'
    return finish()
  }
  let order: number
  try {
    order = compareVersions(latest.version, installedVersion)
  } catch {
    status = 'unknown'
    action = 'update'
    return finish()
  }
  if (order > 0) {
    status = 'update'
    action = 'update'
  } else if (order === 0) {
    status = 'current'
  } else {
    status = 'ahead'
  }
  return finish()
}

function compactInstallResult(result: unknown): Record<string, unknown> | null {
  if (result === null || typeof result !== 'object') return null
  const source = result as Record<string, unknown>
  const out: Record<string, unknown> = {}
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
    if (source[key] !== undefined) out[key] = source[key]
  }
  return out
}

/**
 * DSH 的 `pluginManager.installBundle` 把可预期的拒绝**折成结果**而不是 reject：
 * `{ application: 'failed', error: { code, diagnostic? } }`（`change()` 捕获后 return settled）。
 * 不看这一层就会把「资产版本对不上 / 下载 404」也报成 `updated`（R3 演练 B 实测）。
 * 返回 null = 安装结果没有失败信号；否则返回给调用方的错误文本。
 */
function installFailureOf(result: unknown): string | null {
  if (result === null || typeof result !== 'object') return null
  const source = result as Record<string, unknown>
  const application = source.application
  const error = source.error
  if (application === 'cancelled') return 'install cancelled'
  // `application: 'applied'` 的结果照旧原样透出（旧包就带 error 字段的回归用例），只把
  // `application: 'failed'`（或没有 application 却带 error）判成失败。
  const failed = application === 'failed' || (application === undefined && error !== null && typeof error === 'object')
  if (!failed) return null
  const detail = error !== null && typeof error === 'object' ? (error as Record<string, unknown>) : {}
  const code = typeof detail.code === 'string' && detail.code !== '' ? detail.code : 'install-failed'
  const diagnostic =
    typeof detail.diagnostic === 'string' && detail.diagnostic.trim() !== ''
      ? `: ${detail.diagnostic.trim().slice(0, 400)}`
      : ''
  return `install failed (${code})${diagnostic}`
}

export function createUpdater(deps: UpdaterDeps = {}) {
  const config: UpdaterConfig = normalizeConfig(deps.config)
  const getManager = deps.getManager ?? (() => undefined)
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const now = deps.now ?? (() => Date.now())
  const warn = (message: string): void => {
    try {
      deps.logger?.warn?.(message)
    } catch {
      // 记日志绝不能打断更新检查。
    }
  }
  for (const warning of config.warnings) warn(warning)

  let cache: ReleaseCache | null = null
  let pending: Promise<ReleaseInfo> | null = null

  async function runFetch(): Promise<ReleaseInfo> {
    const url = `${config.apiBase}/repos/${config.repo}/releases?per_page=100`
    const headers: Record<string, string> = {
      accept: 'application/vnd.github+json',
      'user-agent': `dsh-plugin-updater/${VERSION}`,
      'x-github-api-version': '2022-11-28',
    }
    if (config.githubToken !== '') headers.authorization = `Bearer ${config.githubToken}`
    if (cache?.etag !== null && cache?.etag !== undefined) headers['if-none-match'] = cache.etag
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
          // 只有状态码也行。
        }
        let detail = text
        try {
          const parsed: unknown = JSON.parse(text)
          if (
            parsed !== null &&
            typeof parsed === 'object' &&
            typeof (parsed as { message?: unknown }).message === 'string' &&
            (parsed as { message: string }).message !== ''
          ) {
            detail = (parsed as { message: string }).message
          }
        } catch {
          // 纯文本 body 本身就是 detail。
        }
        const suffix = detail === '' ? '' : `: ${detail.slice(0, 240)}`
        throw new Error(`GitHub API ${response.status}${suffix}`)
      }
      const releases: unknown = await response.json()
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

  async function fetchReleases(options: { force?: boolean } = {}): Promise<ReleaseInfo> {
    if (pending !== null) return pending
    if (options.force !== true && cache !== null && now() < cache.expiresAt) {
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

  /** 唯一的受管条目（归一化后 `managed` 恒为 `[SELF_ENTRY]`；收敛多包遍历见文件头）。 */
  function selfEntry(): ManagedEntry {
    return config.managed[0] ?? SELF_ENTRY
  }

  async function state(options: { force?: boolean } = {}): Promise<UpdaterState> {
    const releaseInfo = await fetchReleases({ force: options.force === true })
    const self = selfEntry()
    // 单包：只挑本合包那一个候选（`collectLatestReleases` 仍是通用的，传一条进来）。
    const latest =
      collectLatestReleases(releaseInfo.releases, [self], {
        repo: config.repo,
        allowPrerelease: config.allowPrerelease,
      }).get(self.name) ?? null
    const errors: { scope: string; message: string; stale: boolean }[] = []
    if (releaseInfo.error !== null) {
      errors.push({
        scope: 'github-releases',
        message: releaseInfo.error,
        stale: releaseInfo.stale,
      })
    }

    const manager = getManager()
    let managerError: string | null = null
    let bundles: BundleLike[] = []
    if (typeof manager?.listBundles !== 'function') {
      managerError = 'pluginManager service unavailable'
    } else {
      try {
        const listed: unknown = await manager.listBundles({ names: [self.name] })
        if (Array.isArray(listed)) {
          bundles = listed.filter(
            (item): item is BundleLike => item !== null && typeof item === 'object',
          )
        }
      } catch (error) {
        managerError = messageOf(error)
        errors.push({ scope: 'plugin-manager', message: managerError, stale: false })
      }
    }
    const managerAvailable =
      typeof manager?.installBundle === 'function' && managerError === null

    // 单包：状态里只有一条（`packages` 仍是数组，对外形状不变）。
    const bundle = bundles.find((item) => item.name === self.name)
    const packages = [packageState(self, bundle, latest, managerAvailable)]

    return {
      schemaVersion: 1,
      repo: config.repo,
      checkedAt: new Date(now()).toISOString(),
      fetchedAt: releaseInfo.fetchedAt,
      fromCache: releaseInfo.fromCache,
      stale: releaseInfo.stale,
      rateLimitRemaining: releaseInfo.rateLimitRemaining,
      allowPrerelease: config.allowPrerelease,
      manager: { available: managerAvailable, error: managerError },
      errors,
      packages,
    }
  }

  /**
   * 选择器 → 受管条目。单包：只认本合包的 `name`/`dir`/`pack` 三个等价写法，
   * 别的包名一律 `unknown managed plugin`（没有「显式加进 managed 就能管别的包」的逃生口）。
   */
  function resolveEntry(selector: string): ManagedEntry | undefined {
    if (typeof selector !== 'string' || selector.trim() === '') return undefined
    const key = selector.trim()
    const self = selfEntry()
    return key === self.name || key === self.dir || key === self.pack ? self : undefined
  }

  /**
   * 通过 profile 的 `pluginManager` 安装受管合包的最新 Release tarball。
   *
   * 用版本化 tarball URL（与旧依赖 spec 不同），内置 manager 才会真正替换而不是报
   * already-installed；本地 link/file 安装永不覆盖。
   */
  async function updatePackage(
    selector: string,
    options: { force?: boolean } = {},
  ): Promise<UpdatePackageResult> {
    const entry = resolveEntry(selector)
    if (entry === undefined) throw new Error(`unknown managed plugin: ${selector}`)
    const current = await state({ force: options.force === true })
    const pkg = current.packages[0]
    if (pkg === undefined || pkg.name !== entry.name) {
      throw new Error(`managed plugin missing from state: ${entry.name}`)
    }
    if (!current.manager.available) {
      throw new Error(current.manager.error ?? 'pluginManager unavailable')
    }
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
        // 已安装的 bundle 保留禁用状态；全新安装默认启用。
        enabled: pkg.installed ? pkg.enabled : true,
        expected: { name: entry.name, version: pkg.latest.version },
      })
      // installBundle 的「拒绝」是折进结果的（application: 'failed' + error），必须在这里判失败。
      const failure = installFailureOf(result)
      if (failure !== null) throw new Error(failure)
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
    refresh: (options: { force?: boolean } = {}): Promise<UpdaterState> =>
      state({ ...options, force: true }),
    dispose(): void {
      pending = null
    },
  }
}

export type Updater = ReturnType<typeof createUpdater>
