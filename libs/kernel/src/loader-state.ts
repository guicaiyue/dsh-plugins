/**
 * DSH Loader 行状态的**唯一判定实现**（活跃 / 停用 / fiber 状态名）。
 *
 * 为什么单独一个文件：`libs/kernel/src/registry.ts`（模块注册表）与
 * `packages/dsh-harness/src/kernel.ts`（根行内核）原本各写一套判定，口径不一致
 * ——注册表认 `row.disabled`（含 `options.disabled`）与字符串状态，根行内核只认
 * `entry?.disabled === true` 与数字状态。同一行在两条入口读出来的「活跃」必须一样，
 * 所以判定只在这里写一次，两边 import。
 *
 * 依据真实 DSH（`@deepseek-ai/cordis-plugin-loader` 与 `@deepseek-ai/cordis`，
 * DSH 0.3.0-rc.1 的 node_modules 实测，见 `docs/plan/worklog/e3/PROGRESS.md`）：
 * - `Entry.disabled` 是 **getter**，返回布尔；实现里沿 `options.disabled` 递归到父行，
 *   并把 `!!js` 表达式求值；`group` 行恒为 `false`。所以 `row.disabled` 有布尔就用它。
 * - 没有 getter 的形态（序列化的配置快照 / 测试夹具）只有 `options.disabled`：
 *   布尔照用，`null` / 缺省算「没停用」。不认识的形状（`!!js` 表达式对象）无法求值，
 *   退回 `Boolean(options.disabled)`（与 `Entry._resolveDisabled` 对非表达式分支
 *   `Boolean(options.disabled)` 一致）。
 * - `fiber.state` 是 `@deepseek-ai/cordis` 的数值枚举 `FiberState`：
 *   `PENDING=0 / LOADING=1 / ACTIVE=2 / FAILED=3 / DISPOSED=4 / UNLOADING=5`。
 * - 字符串状态只出现在**序列化 / 桥接载荷**里（loader 本身不给字符串）；大小写不定，
 *   统一 `trim().toUpperCase()` 后比较，`'active'` 与 `'ACTIVE'` 都算活跃。
 * - 没有 fiber（`fiber` 缺省 / `null`）→ `NO_FIBER`，不算活跃；行缺失 → 调用方判不活跃。
 *
 * 本文件不引 node 内置模块，浏览器侧（`@dsh-harness/kernel/browser` 经 registry 转发）
 * 同样可用。
 */

/** Cordis `FiberState` 的数值 → 名字（ACTIVE = 2）。 */
export const FIBER_STATE_NAMES = [
  'PENDING',
  'LOADING',
  'ACTIVE',
  'FAILED',
  'DISPOSED',
  'UNLOADING',
] as const

/** 没有 fiber 时的状态名（不是 cordis 枚举成员，是本库的显式标记）。 */
export const NO_FIBER_STATE = 'NO_FIBER'

/** 已知状态名，或越界数字的 `STATE_<n>`，或 `NO_FIBER`。 */
export type FiberStateLabel =
  | (typeof FIBER_STATE_NAMES)[number]
  | `STATE_${string}`
  | typeof NO_FIBER_STATE

/** Cordis Loader 一条行的结构子集（`Entry` 的实测形状 + 序列化配置的形状）。 */
export interface LoaderRow {
  readonly id?: string | undefined
  readonly name?: string | undefined
  readonly options?:
    | {
        readonly id?: string | undefined
        readonly name?: string | undefined
        readonly disabled?: boolean | null | undefined
      }
    | undefined
  readonly disabled?: boolean | null | undefined
  readonly fiber?: { readonly state?: number | string | undefined } | null | undefined
}

/** `ctx.get('loader')` 的结构子集：只需要 `entries()`。 */
export interface LoaderLike {
  entries(): Iterable<LoaderRow>
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/**
 * 把一个 fiber 状态值翻译成状态名：数字按 `FiberState` 枚举，字符串 trim 后大写，
 * 其余（缺省 / `null` / 对象）一律 `NO_FIBER`。越界数字给 `STATE_<n>`（不吞成 `NO_FIBER`，
 * 否则「0–5 之外」与「没有 fiber」在诊断里分不开）。
 */
export function normalizeFiberState(state: unknown): FiberStateLabel {
  if (typeof state === 'number') {
    if (Number.isInteger(state) && state >= 0 && state < FIBER_STATE_NAMES.length) {
      return FIBER_STATE_NAMES[state] as FiberStateLabel
    }
    return `STATE_${String(state)}`
  }
  if (typeof state === 'string') {
    const trimmed = state.trim()
    return trimmed === '' ? NO_FIBER_STATE : (trimmed.toUpperCase() as FiberStateLabel)
  }
  return NO_FIBER_STATE
}

/** 一行 Loader 的 fiber 状态名；没有 fiber 是 `NO_FIBER`。 */
export function fiberStateLabel(row: LoaderRow | null | undefined): FiberStateLabel {
  return normalizeFiberState(row?.fiber?.state)
}

/**
 * 行是否被关（真实 `Entry.disabled` getter 或它的原始来源 `options.disabled`）。
 *
 * 顺序：`row.disabled` 是布尔（getter 的正常形态）就以它为准；否则看
 * `options.disabled`（布尔照用，`null` / 缺省不算停用，其它真值按 `Boolean` 强制）。
 */
export function isRowDisabled(row: LoaderRow | null | undefined): boolean {
  if (row === null || row === undefined) return false
  if (typeof row.disabled === 'boolean') return row.disabled
  const raw = row.options?.disabled
  if (typeof raw === 'boolean') return raw
  return Boolean(raw)
}

/** fiber 状态值本身是否 ACTIVE（数字 2 或字符串 `'ACTIVE'` / `'active'`）。 */
export function isFiberStateActive(state: unknown): boolean {
  return normalizeFiberState(state) === 'ACTIVE'
}

/** 一行是否活跃：行在、没被关、fiber 是 ACTIVE。行缺失（`undefined` / `null`）→ 不活跃。 */
export function isRowActive(row: LoaderRow | null | undefined): boolean {
  if (row === null || row === undefined) return false
  return !isRowDisabled(row) && fiberStateLabel(row) === 'ACTIVE'
}

/** 一条行能回应答的行 token（`id` / `options.id` / `name` / `options.name`，按声明顺序去重）。 */
export function rowTokens(row: LoaderRow | null | undefined): readonly string[] {
  if (row === null || row === undefined) return []
  const tokens: string[] = []
  for (const value of [row.id, row.options?.id, row.name, row.options?.name]) {
    if (isNonEmptyString(value) && !tokens.includes(value)) tokens.push(value)
  }
  return tokens
}

/** 行是否回应某个声明 token（行 id / options.id / name / options.name 任一相等）。 */
export function rowMatchesToken(row: LoaderRow | null | undefined, token: string): boolean {
  return isNonEmptyString(token) && rowTokens(row).includes(token)
}
