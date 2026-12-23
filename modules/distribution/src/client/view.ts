/**
 * 「插件更新」页的纯展示逻辑（搬自旧包 `packages/dsh-plugin-updater/client/client.js`）。
 *
 * 不碰 React / DOM / fetch：状态行 → 文案、时间格式、摘要一句、动作按钮文字。
 * 单测直接 import 这份 TS（Node 直接跑 .ts），页面组件只做渲染。
 */

import { PACKAGE_COPY, SOURCE_KEYS, STATUS_KEYS } from '../shared/messages.ts'
import type { PackageState, UpdaterState } from '../shared/types.ts'

/** 翻译函数：`t(key, params)`（页面用 kernel 的 translator 包一层）。 */
export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** 受管包名 → 页面标题（未登记的包直接显示包名）。 */
export function packageTitle(pkg: Pick<PackageState, 'dir' | 'name'>, t: Translate): string {
  const copy = PACKAGE_COPY[pkg.dir]
  return copy === undefined ? pkg.name : t(copy.title)
}

/** 受管包名 → 页面描述（未登记返回空串）。 */
export function packageDescription(pkg: Pick<PackageState, 'dir'>, t: Translate): string {
  const copy = PACKAGE_COPY[pkg.dir]
  return copy === undefined ? '' : t(copy.desc)
}

export function statusText(pkg: Pick<PackageState, 'status'>, t: Translate): string {
  const key = STATUS_KEYS[pkg.status]
  return key === undefined ? pkg.status : t(key)
}

export function sourceText(pkg: Pick<PackageState, 'sourceKind'>, t: Translate): string {
  const key = SOURCE_KEYS[pkg.sourceKind]
  return t(key === undefined ? 'sourceUnknown' : key)
}

/** ISO 时间 → 本地时间文本；非字符串或不可解析 → 空串。 */
export function formatTime(value: unknown): string {
  if (typeof value !== 'string' || value === '') return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString()
}

/** ISO 时间 → 本地日期文本；非字符串或不可解析 → 空串。 */
export function formatDate(value: unknown): string {
  if (typeof value !== 'string' || value === '') return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString()
}

/** 动作按钮文字（重装 / 安装 / 更新到 x.y.z）。 */
export function actionLabel(pkg: PackageState, t: Translate): string {
  const version = pkg.latest?.version ?? ''
  if (pkg.status === 'missing') return t('actionReinstall', { version })
  if (pkg.action === 'install') return t('actionInstall', { version })
  return t('actionUpdate', { version })
}

/**
 * 页头摘要一句（旧页面同一口径）：
 * 没有受管项 → `empty`；有可更新 → `updatesAvailable`；已安装且有 Release → `allCurrent`；
 * 已安装但都没 Release → `noReleasesYet`；没安装 → `nothingInstalled`。
 */
export function summarizePackages(
  packages: readonly PackageState[],
  t: Translate,
): string {
  if (packages.length === 0) return t('empty')
  const updateCount = packages.filter((pkg) => pkg.status === 'update').length
  if (updateCount > 0) return t('updatesAvailable', { count: updateCount })
  const installedCount = packages.filter((pkg) => pkg.installed).length
  if (installedCount === 0) return t('nothingInstalled')
  const releasedCount = packages.filter((pkg) => pkg.latest !== null).length
  return releasedCount > 0 ? t('allCurrent') : t('noReleasesYet')
}

/** 更新路由返回的一项（`/api/plugin-updater/update` 的 `value.results[*]`）。 */
export interface UpdateOutcomeView {
  readonly status: string
  readonly name: string
  readonly error?: string
  readonly to?: string
  readonly from?: string | null
  readonly latestVersion?: string
  readonly result?: Readonly<Record<string, unknown>> | null
}

export type InstallPhase = 'installing' | 'done' | 'restart' | 'error'

export interface InstallStatus {
  readonly phase: InstallPhase
  readonly title: string
  readonly version: string
  readonly message?: string
}

/**
 * 把一次更新请求的结果映射成页面提示（旧 CockpitUpdaterPage 对
 * `installBundle` 返回值的判定口径）：
 * - `failed` 或 `result.application` 是 `failed` / `cancelled` → error；
 * - `result.application === 'restart-required'` → restart；
 * - 其余成功（含 `up-to-date`）→ done。
 */
export function outcomeToStatus(
  outcome: UpdateOutcomeView | undefined,
  title: string,
  t: Translate,
): InstallStatus {
  const version = outcome?.to ?? outcome?.latestVersion ?? outcome?.name ?? ''
  if (outcome === undefined) {
    return { phase: 'error', title, version, message: t('installFailedGeneric') }
  }
  if (outcome.status === 'failed') {
    return { phase: 'error', title, version, message: outcome.error ?? t('installFailedGeneric') }
  }
  if (outcome.status === 'up-to-date') {
    return { phase: 'done', title, version }
  }
  const application = outcome.result?.application
  if (application === 'failed' || application === 'cancelled') {
    const error = outcome.result?.error
    const message =
      error !== null && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : t('installFailedGeneric')
    return { phase: 'error', title, version, message }
  }
  return { phase: application === 'restart-required' ? 'restart' : 'done', title, version }
}

/** 状态是否已经可渲染（旧页面 `phase === 'ready'`）。 */
export function isReadyState(state: UpdaterState | null): state is UpdaterState {
  return state !== null && Array.isArray(state.packages)
}
