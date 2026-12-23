/**
 * 把 GitHub Releases 解析成每个受管插件的最新可安装 tarball（搬自旧包
 * `packages/dsh-plugin-updater/lib/releases.js`，行为不变）。
 *
 * 两种标签都认：
 * - 版本化标签 `<dir>-v<version>`：优先版本化资产 `<pack>-<version>.tgz`，只有稳定别名
 *   `<pack>.tgz` 时兜底；
 * - 稳定别名标签 `<dir>-latest`：从资产名里挑最高版本（资产名仍带版本号），
 *   来源标 `versionedTag: false`。
 */

import { DEFAULT_REPO } from './constants.ts'
import type { GitHubAssetLike, GitHubReleaseLike, ManagedEntry, ReleaseCandidate } from './types.ts'
import { compareVersions, parseVersion } from './versions.ts'

function isUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function releaseAssets(release: GitHubReleaseLike): GitHubAssetLike[] {
  const assets: unknown = release.assets
  return Array.isArray(assets)
    ? assets.filter((asset): asset is GitHubAssetLike => asset !== null && typeof asset === 'object')
    : []
}

interface CandidateOptions {
  readonly repo?: string
  readonly allowPrerelease?: boolean
}

function candidateFromAsset(
  release: GitHubReleaseLike,
  entry: ManagedEntry,
  version: string,
  asset: GitHubAssetLike | undefined,
  repo: string,
): ReleaseCandidate | null {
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
  const size = Number(asset.size)
  return {
    version,
    prerelease: parsed.prerelease.length > 0,
    tag,
    assetName,
    assetUrl,
    assetSize: Number.isFinite(size) ? size : null,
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
 * 从一条 release 里读某个受管插件的最新 tarball 候选。
 *
 * @param release GitHub Releases 列表里的一条
 * @param entry 受管条目（目录 / 包名 / 资产前缀）
 * @param options 仓库与是否接受 prerelease
 */
export function latestFromRelease(
  release: unknown,
  entry: ManagedEntry,
  options: CandidateOptions = {},
): ReleaseCandidate | null {
  if (release === null || typeof release !== 'object') return null
  const item = release as GitHubReleaseLike
  if (item.draft === true) return null
  const tag = typeof item.tag_name === 'string' ? item.tag_name : ''
  const assets = releaseAssets(item)
  const allowPrerelease = options.allowPrerelease === true
  const repo = options.repo ?? DEFAULT_REPO
  const versionPrefix = `${entry.dir}-v`

  if (tag.startsWith(versionPrefix)) {
    const version = tag.slice(versionPrefix.length)
    const parsed = parseVersion(version)
    if (parsed === null || (parsed.prerelease.length > 0 && !allowPrerelease)) return null
    const exact = assets.find((asset) => asset.name === `${entry.pack}-${version}.tgz`)
    // 版本化 Release 一般带版本化资产；只有稳定别名资产时兜底（不把它当安装目标）。
    const fallback = assets.find((asset) => asset.name === `${entry.pack}.tgz`)
    return candidateFromAsset(item, entry, version, exact ?? fallback, repo)
  }

  if (tag === `${entry.dir}-latest`) {
    let best: GitHubAssetLike | null = null
    let bestVersion: string | null = null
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
    const candidate = candidateFromAsset(item, entry, bestVersion, best, repo)
    if (candidate === null) return null
    // 稳定别名的资产名可变；两条都存在时优先版本化标签，但别名 URL 单独也能用。
    return { ...candidate, versionedTag: false }
  }

  return null
}

function betterCandidate(
  current: ReleaseCandidate | null,
  next: ReleaseCandidate,
): ReleaseCandidate {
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
 * 从一份 Releases 列表里为每个受管插件挑最新候选（按包名索引）。
 */
export function collectLatestReleases(
  releases: unknown,
  managed: readonly ManagedEntry[],
  options: CandidateOptions = {},
): Map<string, ReleaseCandidate> {
  const byName = new Map<string, ReleaseCandidate>()
  if (!Array.isArray(releases)) return byName
  for (const release of releases) {
    if (release === null || typeof release !== 'object') continue
    if ((release as GitHubReleaseLike).draft === true) continue
    for (const entry of managed) {
      const candidate = latestFromRelease(release, entry, options)
      if (candidate === null) continue
      byName.set(entry.name, betterCandidate(byName.get(entry.name) ?? null, candidate))
    }
  }
  return byName
}
