/**
 * 解剖详情的纯逻辑与文案口径（搬自旧 `packages/dsh-horon/web/dissection-view.js` 顶部的小工具）。
 *
 * 角色 / 状态 / 体积格式化 / 邻居条目附加信息逐条保留：
 *   - 角色：plain 知识、sensor 传感器、logic 逻辑门、guard 守卫；
 *   - 状态：guard 是放行 / 拦截，其余是通电 / 熄灭（`Number(active)` 判定）；
 *   - 体积：`0 B` / `${n} B` / `${(n / 1024).toFixed(1)} KB`；`Number(bytes) || 0`。
 */
import type { NeighborItem, Translate } from '../kit/types.ts'

/** 角色 → 文案 key（旧 `var ROLE_TEXT`）。 */
export const ROLE_KEYS: Record<string, string> = {
  plain: 'reviewRolePlain',
  sensor: 'reviewRoleSensor',
  logic: 'reviewRoleLogic',
  guard: 'reviewRoleGuard',
}

/** 角色徽标的语气（旧 `var ROLE_TONE`）。 */
export const ROLE_TONES: Record<string, string> = {
  plain: '',
  sensor: ' ds-badge--accent',
  logic: ' ds-badge--warn',
  guard: ' ds-badge--danger',
}

/** 角色文案（旧 `ROLE_TEXT[role] ?? role ?? '知识'`）。 */
export function roleText(t: Translate, role: string | undefined): string {
  if (role === undefined || role === null) return t('reviewRolePlain')
  const key = ROLE_KEYS[role]
  return key === undefined ? role : t(key)
}

/** 角色徽标的类名（旧 `roleBadge` 的 `ds-badge${ROLE_TONE[role] ?? ''}`）。 */
export function roleTone(role: string | undefined): string {
  return role === undefined || role === null ? '' : (ROLE_TONES[role] ?? '')
}

/** 节点的通电 / 放行状态文案（旧 `stateText(role, active)`）。 */
export function stateText(t: Translate, role: string | undefined, active: unknown): string {
  if (role === 'guard') return Number(active) ? t('dissGuardAllow') : t('dissGuardBlock')
  return Number(active) ? t('dissStateActive') : t('dissStateInactive')
}

/** 正文大小格式化（旧 `formatBytes`）。 */
export function formatBytes(bytes: unknown): string {
  const n = Number(bytes) || 0
  if (n <= 0) return '0 B'
  if (n < 1024) return `${n} B`
  return `${(n / 1024).toFixed(1)} KB`
}

/** 邻居条目上的附加信息（旧 `neighborItem` 的 `meta` 数组）。 */
export function neighborMeta(t: Translate, item: NeighborItem): string[] {
  const meta: string[] = []
  if (item.role) meta.push(roleText(t, item.role))
  if (item.is_active !== undefined && item.role) meta.push(stateText(t, item.role, item.is_active))
  if (typeof item.weight === 'number') meta.push(t('dissWeight', { weight: Number(item.weight).toFixed(2) }))
  return meta
}
