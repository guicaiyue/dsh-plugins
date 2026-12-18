/** Parse GitHub Releases into the newest installable tarball per managed plugin. */

import { DEFAULT_REPO } from './config.js'
import { compareVersions, parseVersion } from './versions.js'

function isUrl(value) {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function releaseAssets(release) {
  return Array.isArray(release?.assets)
    ? release.assets.filter((asset) => asset !== null && typeof asset === 'object')
    : []
}

function candidateFromAsset(release, entry, version, asset, repo) {
  const parsed = parseVersion(version)
  if (parsed === null || asset === undefined) return null
  const rawAssetUrl =
    typeof asset.browser_download_url === 'string' ? asset.browser_download_url : ''
  const tag = typeof release.tag_name === 'string' ? release.tag_name : ''
  const assetName = typeof asset.name === 'string' ? asset.name : ''
  let assetUrl = isUrl(rawAssetUrl) ? rawAssetUrl : ''
  if (assetUrl === '' && tag !== '' && assetName !== '') {
    const base = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/`
    assetUrl = `${base}${encodeURIComponent(assetName)}`
  }
  if (assetUrl === '') return null
  return {
    version,
    prerelease: parsed.prerelease.length > 0,
    tag,
    assetName,
    assetUrl,
    assetSize: Number.isFinite(Number(asset.size)) ? Number(asset.size) : null,
    releaseUrl: isUrl(release.html_url) ? release.html_url : null,
    releaseId: release.id ?? null,
    publishedAt:
      typeof asset.updated_at === 'string'
        ? asset.updated_at
        : typeof release.published_at === 'string'
          ? release.published_at
          : typeof release.created_at === 'string'
            ? release.created_at
            : null,
    updatedAt:
      typeof asset.updated_at === 'string'
        ? asset.updated_at
        : typeof release.updated_at === 'string'
          ? release.updated_at
          : null,
    versionedTag: tag.startsWith(`${entry.dir}-v`),
  }
}

/**
 * Read the newest tarball candidate from one release for one managed plugin.
 * Versioned release tags (`<dir>-v<version>`) and the stable alias tag
 * (`<dir>-latest`, whose asset names still carry the version) are both read.
 *
 * @param {any} release
 * @param {{ dir: string, name: string, pack: string }} entry
 * @param {{ repo?: string, allowPrerelease?: boolean }} [options]
 */
export function latestFromRelease(release, entry, options = {}) {
  if (release === null || typeof release !== 'object' || release.draft === true) return null
  const tag = typeof release.tag_name === 'string' ? release.tag_name : ''
  const assets = releaseAssets(release)
  const allowPrerelease = options.allowPrerelease === true
  const repo = options.repo ?? DEFAULT_REPO
  const versionPrefix = `${entry.dir}-v`

  if (tag.startsWith(versionPrefix)) {
    const version = tag.slice(versionPrefix.length)
    const parsed = parseVersion(version)
    if (parsed === null || (parsed.prerelease.length > 0 && !allowPrerelease)) return null
    const exact = assets.find((asset) => asset.name === `${entry.pack}-${version}.tgz`)
    // A versioned release normally carries the versioned asset; fall back to
    // the alias asset only when it is the sole tarball.
    const fallback = assets.find((asset) => asset.name === `${entry.pack}.tgz`)
    return candidateFromAsset(release, entry, version, exact ?? fallback, repo)
  }

  if (tag === `${entry.dir}-latest`) {
    let best = null
    let bestVersion = null
    for (const asset of assets) {
      const name = typeof asset.name === 'string' ? asset.name : ''
      if (!name.startsWith(`${entry.pack}-`) || !name.endsWith('.tgz')) continue
      const version = name.slice(`${entry.pack}-`.length, -'.tgz'.length)
      const parsed = parseVersion(version)
      if (parsed === null || (parsed.prerelease.length > 0 && !allowPrerelease)) continue
      if (bestVersion !== null) {
        try {
          if (compareVersions(version, bestVersion) <= 0) continue
        } catch {
          continue
        }
      }
      best = asset
      bestVersion = version
    }
    if (best === null || bestVersion === null) return null
    const candidate = candidateFromAsset(release, entry, bestVersion, best, repo)
    if (candidate === null) return null
    // Stable-alias assets are mutable by name; prefer the versioned release
    // when both exist, but keep the alias URL usable on its own.
    return { ...candidate, versionedTag: false }
  }

  return null
}

function betterCandidate(current, next) {
  if (current === null) return next
  let order = 0
  try {
    order = compareVersions(next.version, current.version)
  } catch {
    return current
  }
  if (order !== 0) return order > 0 ? next : current
  if (next.versionedTag && !current.versionedTag) return next
  return current
}

/**
 * @param {any[]} releases
 * @param {readonly { dir: string, name: string, pack: string }[]} managed
 * @param {{ repo?: string, allowPrerelease?: boolean }} [options]
 * @returns {Map<string, any>} keyed by managed package name
 */
export function collectLatestReleases(releases, managed, options = {}) {
  const byName = new Map()
  if (!Array.isArray(releases)) return byName
  for (const release of releases) {
    if (release === null || typeof release !== 'object' || release.draft === true) continue
    for (const entry of managed) {
      const candidate = latestFromRelease(release, entry, options)
      if (candidate === null) continue
      byName.set(entry.name, betterCandidate(byName.get(entry.name) ?? null, candidate))
    }
  }
  return byName
}
