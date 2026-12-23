/**
 * 凭证库页面的纯视图逻辑（旧包 `client/client.js` 里 `STATE_KEYS` … `dialogErrorText` 那段原样搬入）。
 *
 * 这里不碰 React、不碰 fetch：状态徽章、时间格式、错误码 → 文案键、key/value/description 的
 * 本地校验、搜索过滤。页面组件与测试都只用这些纯函数，行为与旧客户端一致：
 *   - 状态未知 → `unknown` 键；连接前的 `stateName` 是 `connecting`；
 *   - 错误码先查 `ERROR_KEYS`，`http-401/403` 走 `errUnauthorized`，其余 `http-*` 走 `errHttp`；
 *   - 搜索只匹配 `key`/`description`（小写包含），**永不**匹配值（列表本来也不带值）。
 */
import type { CredentialItem, DialogError } from './types.ts'
import { KEY_RE, MAX_DESCRIPTION, MAX_KEY, MAX_VALUE_BYTES } from './types.ts'
import type { Translate } from './translate.ts'

/** 状态 → 文案键（旧页面的 `STATE_KEYS`）。 */
export const STATE_KEYS: Readonly<Record<string, string>> = {
  unconfigured: 'stateUnconfigured',
  connecting: 'stateConnecting',
  ready: 'stateReady',
  degraded: 'stateDegraded',
  error: 'stateError',
  unknown: 'stateUnknown',
}

/** 服务端错误码 → 文案键（旧页面的 `ERROR_KEYS`，一字未改）。 */
export const ERROR_KEYS: Readonly<Record<string, string>> = {
  'invalid-request': 'errInvalidRequest',
  'credential-exists': 'errCredentialExists',
  'credential-not-found': 'errCredentialNotFound',
  'invalid-key': 'errInvalidKey',
  'invalid-value': 'errInvalidValue',
  'invalid-description': 'errInvalidDescription',
  'read-only': 'errReadOnly',
  'vaultwarden-unavailable': 'errVaultwardenUnavailable',
  'vaultwarden-conflict': 'errVaultwardenConflict',
  'vaultwarden-auth-failed': 'errVaultwardenAuthFailed',
  'private-record-readonly': 'errPrivateRecordReadonly',
  'copy-failed': 'copyFailed',
}

/** 状态徽章文案。 */
export function stateLabel(state: string, t: Translate): string {
  return t(STATE_KEYS[state] ?? 'unknown')
}

/** 状态 → CSS 后缀（`dsh-cv-state-*`）。 */
export function stateClass(state: string): string {
  if (state === 'ready') return 'ready'
  if (state === 'degraded') return 'degraded'
  if (state === 'error') return 'error'
  if (state === 'connecting') return 'connecting'
  return 'other'
}

const BADGE_VARIANTS: Readonly<Record<string, string>> = {
  ready: 'ds-badge--ok',
  degraded: 'ds-badge--warn',
  error: 'ds-badge--danger',
  connecting: 'ds-badge--accent',
}

/** 顶部状态徽章的类名（`ds-badge` + 变体）。 */
export function badgeClass(state: string): string {
  const variant = BADGE_VARIANTS[state]
  return variant === undefined ? 'ds-badge' : `ds-badge ${variant}`
}

/** ISO 时间 → 本地字符串；空/坏值给 `emptyKey`（默认 `unknown`）。 */
export function formatTime(value: unknown, t: Translate, emptyKey?: string): string {
  if (typeof value !== 'string' || value.length === 0) return t(emptyKey ?? 'unknown')
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return t('unknown')
  try {
    return date.toLocaleString()
  } catch {
    return value
  }
}

/** 错误码 → 文案（带 code 后缀，旧页面的 `errorWithCode` 规则）。 */
export function errorText(code: unknown, t: Translate): string {
  const safe = typeof code === 'string' && code.length > 0 ? code : 'unknown'
  if (safe === 'http-401' || safe === 'http-403') {
    return t('errorWithCode', { message: t('errUnauthorized'), code: safe })
  }
  const key = ERROR_KEYS[safe]
  if (key !== undefined) return t('errorWithCode', { message: t(key), code: safe })
  if (safe.startsWith('http-')) return t('errorWithCode', { message: t('errHttp', { code: safe }), code: safe })
  return t('errorWithCode', { message: t('errUnknown', { code: safe }), code: safe })
}

/** 本地校验：key 必须是 1..128 的 `^[A-Za-z_][A-Za-z0-9._-]*$`；合法返回 null。 */
export function validateKey(key: unknown): string | null {
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY || !KEY_RE.test(key)) return 'clientKeyError'
  return null
}

/** UTF-8 字节数（有 `TextEncoder` 用它；没有就按字符数兜底，与旧客户端一致）。 */
export function valueByteLength(value: string): number {
  if (typeof TextEncoder === 'function') {
    try {
      return new TextEncoder().encode(value).length
    } catch {
      // 回落字符数
    }
  }
  return value.length
}

/** 本地校验：value 非空且 ≤ 64 KiB。 */
export function validateValue(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return 'clientValueError'
  if (valueByteLength(value) > MAX_VALUE_BYTES) return 'clientValueTooLarge'
  return null
}

/** 本地校验：description 必须是单行、≤ 500 字符。 */
export function validateDescription(description: unknown): string | null {
  if (typeof description !== 'string') return 'clientDescriptionError'
  if (description.length > MAX_DESCRIPTION || /[\r\n]/.test(description)) return 'clientDescriptionError'
  return null
}

/** 对话框错误 → 文案（`client` 校验错用文案键；`api` 错用错误码）。 */
export function dialogErrorText(error: DialogError | null | undefined, t: Translate): string {
  if (!error || typeof error !== 'object') return t('errUnknown', { code: 'unknown' })
  if (error.kind === 'client' && typeof error.textKey === 'string') return t(error.textKey)
  return errorText(error.code, t)
}

/** 按 key/description 过滤凭证（小写包含；空查询返回原列表）。 */
export function filterCredentials(items: readonly CredentialItem[], search: string): readonly CredentialItem[] {
  const query = search.trim().toLowerCase()
  if (query === '') return items
  return items.filter((item) => {
    const key = typeof item.key === 'string' ? item.key.toLowerCase() : ''
    const description = typeof item.description === 'string' ? item.description.toLowerCase() : ''
    return key.includes(query) || description.includes(query)
  })
}

/**
 * 当前后端是否「未启用 Vaultwarden」（CR2 的默认关口径）。
 *
 * 门面行默认用 `local` 后端；`/state` 每条响应都带 `backend`（见 page-api.ts），所以这里
 * 严格按字段判定，**不做**「缺字段就当不是 local」的兜底（L2）。
 */
export function isBackendOff(value: { readonly backend?: string | null } | null | undefined): boolean {
  if (value === null || value === undefined) return false
  return value.backend === 'local'
}

/** 当前是否用的是 vaultwarden 后端（`backend === 'vaultwarden'`）。 */
export function isVaultwardenBackend(value: { readonly backend?: string | null } | null | undefined): boolean {
  if (value === null || value === undefined) return false
  return value.backend === 'vaultwarden'
}

/** 是否「没有任何可用的凭证后端」（`/state` 带 `backend: null`、`state: 'error'`）。 */
export function isBackendUnavailable(value: { readonly backend?: string | null } | null | undefined): boolean {
  if (value === null || value === undefined) return false
  return value.backend === null
}
