/** Configuration normalization for the updater plugin. */

export const DEFAULT_REPO = 'guicaiyue/dsh-plugins'
export const DEFAULT_API_BASE = 'https://api.github.com'
export const DEFAULT_CACHE_TTL_MS = 30_000
export const DEFAULT_TIMEOUT_MS = 15_000

/**
 * The sibling plugins managed by default. The manager itself is deliberately
 * absent: it is bootstrapped like any other plugin and only touches the other
 * eight rows.
 */
export const DEFAULT_MANAGED = Object.freeze([
  Object.freeze({ dir: 'dsh-leftpanel', name: '@xirizhi/dsh-leftpanel', pack: 'dsh-leftpanel' }),
  Object.freeze({
    dir: 'dsh-context-domains',
    name: 'dsh-context-domains',
    pack: 'dsh-context-domains',
  }),
  Object.freeze({
    dir: 'dsh-archify-projects',
    name: 'dsh-archify-projects',
    pack: 'dsh-archify-projects',
  }),
  Object.freeze({ dir: 'dsh-horon', name: 'dsh-horon', pack: 'dsh-horon' }),
  Object.freeze({ dir: 'dsh-cockpit', name: 'dsh-cockpit', pack: 'dsh-cockpit' }),
  Object.freeze({
    dir: 'dsh-design-system',
    name: 'dsh-design-system',
    pack: 'dsh-design-system',
  }),
  Object.freeze({
    dir: 'dsh-credentials-vaultwarden',
    name: '@xirizhi/dsh-credentials-vaultwarden',
    pack: 'dsh-credentials-vaultwarden',
  }),
  // 宿主包：`pack` 由 tools/release-meta.mjs 的 `name.split('/').pop()` 给出，
  // 所以 scoped 包名下资产仍是 `dsh-mobile-plugin-<version>.tgz` / `dsh-mobile-plugin.tgz`。
  Object.freeze({
    dir: 'dsh-mobile-plugin',
    name: '@xirizhi/dsh-mobile-plugin',
    pack: 'dsh-mobile-plugin',
  }),
])

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/**
 * @param {unknown} raw
 * @returns {{ repo: string, apiBase: string, cacheTtlMs: number, timeoutMs: number, allowPrerelease: boolean, githubToken: string, managed: Array<{ dir: string, name: string, pack: string }>, warnings: string[] }}
 */
export function normalizeConfig(raw) {
  const input = raw !== null && typeof raw === 'object' ? raw : {}
  const warnings = []

  const repo =
    typeof input.repo === 'string' && REPO_PATTERN.test(input.repo.trim())
      ? input.repo.trim()
      : DEFAULT_REPO
  if (typeof input.repo === 'string' && input.repo.trim() !== '' && repo !== input.repo.trim()) {
    warnings.push(`invalid repo "${input.repo}", falling back to ${DEFAULT_REPO}`)
  }

  let apiBase = DEFAULT_API_BASE
  if (typeof input.apiBase === 'string' && input.apiBase.trim() !== '') {
    try {
      const url = new URL(input.apiBase.trim())
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        apiBase = url.toString().replace(/\/+$/, '')
      } else {
        warnings.push(
          `invalid apiBase protocol "${url.protocol}", falling back to ${DEFAULT_API_BASE}`,
        )
      }
    } catch {
      warnings.push(`invalid apiBase "${input.apiBase}", falling back to ${DEFAULT_API_BASE}`)
    }
  }

  const cacheTtlMs = clampInteger(input.cacheTtlMs, DEFAULT_CACHE_TTL_MS, 0, 600_000)
  const timeoutMs = clampInteger(input.timeoutMs, DEFAULT_TIMEOUT_MS, 1_000, 120_000)
  const allowPrerelease = input.allowPrerelease === true
  const configuredToken =
    typeof input.githubToken === 'string' && input.githubToken.trim() !== ''
      ? input.githubToken.trim()
      : ''
  const githubToken =
    configuredToken ||
    (typeof process.env.GITHUB_TOKEN === 'string' && process.env.GITHUB_TOKEN.trim() !== ''
      ? process.env.GITHUB_TOKEN.trim()
      : typeof process.env.GH_TOKEN === 'string' && process.env.GH_TOKEN.trim() !== ''
        ? process.env.GH_TOKEN.trim()
        : '')

  const managed = normalizeManaged(input.managed, warnings)
  return {
    repo,
    apiBase,
    cacheTtlMs: cacheTtlMs ?? DEFAULT_CACHE_TTL_MS,
    timeoutMs: timeoutMs ?? DEFAULT_TIMEOUT_MS,
    allowPrerelease,
    githubToken,
    managed,
    warnings,
  }
}

function clampInteger(value, fallback, min, max) {
  const number = typeof value === 'number' ? value : Number.NaN
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

function normalizeManaged(raw, warnings) {
  if (!Array.isArray(raw)) return DEFAULT_MANAGED.map((entry) => ({ ...entry }))
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (item === null || typeof item !== 'object') {
      warnings.push('managed entry must be an object with dir and name')
      continue
    }
    const dir = typeof item.dir === 'string' ? item.dir.trim() : ''
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    const packInput = typeof item.pack === 'string' ? item.pack.trim() : ''
    const pack = packInput || name.split('/').pop() || ''
    if (!ID_PATTERN.test(dir) || name === '' || /\s/.test(name) || !ID_PATTERN.test(pack)) {
      warnings.push(`invalid managed entry ${JSON.stringify(item)}`)
      continue
    }
    if (seen.has(name) || seen.has(dir)) {
      warnings.push(`duplicate managed entry ${name}`)
      continue
    }
    seen.add(name)
    seen.add(dir)
    out.push({ dir, name, pack })
  }
  if (out.length === 0) {
    warnings.push('managed list is empty or invalid, using default five plugins')
    return DEFAULT_MANAGED.map((entry) => ({ ...entry }))
  }
  return out
}
