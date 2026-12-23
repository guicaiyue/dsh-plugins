/**
 * 分发模块共享的类型面（宿主、浏览器与测试共用；只有类型，不引任何运行时）。
 *
 * `UpdaterState` 是 `/api/plugin-updater/state` 的 `value` 形状，字段名与旧包一致（冻结）。
 */

import type { SourceKind } from './constants.ts'

/** 受管条目：目录名 / npm 包名 / Release 资产前缀。 */
export interface ManagedEntry {
  readonly dir: string
  readonly name: string
  readonly pack: string
}

/** GitHub Releases 里一个资产的最小结构（值是 unknown，按需收窄）。 */
export interface GitHubAssetLike {
  readonly name?: unknown
  readonly browser_download_url?: unknown
  readonly size?: unknown
  readonly updated_at?: unknown
}

/** GitHub Releases 里一条 release 的最小结构（值是 unknown，按需收窄）。 */
export interface GitHubReleaseLike {
  readonly id?: unknown
  readonly tag_name?: unknown
  readonly draft?: unknown
  readonly html_url?: unknown
  readonly published_at?: unknown
  readonly created_at?: unknown
  readonly updated_at?: unknown
  readonly assets?: unknown
}

/** 某个受管插件的最新可安装 Release 候选。 */
export interface ReleaseCandidate {
  readonly version: string
  readonly prerelease: boolean
  readonly tag: string
  readonly assetName: string
  readonly assetUrl: string
  readonly assetSize: number | null
  readonly releaseUrl: string | null
  readonly releaseId: unknown
  readonly publishedAt: string | null
  readonly updatedAt: string | null
  readonly versionedTag: boolean
}

export type PackageStatus =
  | 'update'
  | 'current'
  | 'not-installed'
  | 'local'
  | 'missing'
  | 'ahead'
  | 'unavailable'
  | 'unknown'

export type PackageAction = 'install' | 'update' | null

/** 一个受管插件在状态里的那一行。 */
export interface PackageState {
  readonly dir: string
  readonly name: string
  readonly pack: string
  readonly installed: boolean
  readonly installedVersion: string | null
  readonly availability: string | null
  readonly source: string | null
  readonly sourceKind: SourceKind
  readonly enabled: boolean
  readonly bundleError: string | null
  readonly status: PackageStatus
  readonly action: PackageAction
  readonly latest: ReleaseCandidate | null
}

/** `/api/plugin-updater/state` 的 `value`。 */
export interface UpdaterState {
  readonly schemaVersion: number
  readonly repo: string
  readonly checkedAt: string
  readonly fetchedAt: string | null
  readonly fromCache: boolean
  readonly stale: boolean
  readonly rateLimitRemaining: number | null
  readonly allowPrerelease: boolean
  readonly manager: { readonly available: boolean; readonly error: string | null }
  readonly errors: readonly { readonly scope: string; readonly message: string; readonly stale: boolean }[]
  readonly packages: readonly PackageState[]
}

/** `plugin_updater` 工具与更新路由的逐项结果。 */
export interface UpdateResultItem {
  readonly status: 'updated' | 'up-to-date' | 'failed'
  readonly name: string
  readonly from?: string | null
  readonly to?: string
  readonly installedVersion?: string | null
  readonly latestVersion?: string
  readonly sourceUrl?: string
  readonly result?: Readonly<Record<string, unknown>> | null
  readonly error?: string
}
