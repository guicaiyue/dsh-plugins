/**
 * 维护页的固定清单（逐字搬自旧包 `packages/dsh-horon/client.js` 的 `MAINTENANCE_*` 常量）。
 *
 * 这些值同时是维护接口参数校验的影子（`horon` CLI 的说明书名、只读命令、电路属性、
 * 适配器名与 `delete` 的 kind）：改它们就等于改页面可发出的命令面。
 */
export const MAINTENANCE_MANUALS = ['horon-cli', 'horon-circuit', 'horon-plugin'] as const

export const MAINTENANCE_COMMANDS = ['audit', 'compile', 'suggest_name', 'read_hook', 'list_concepts'] as const

export const MAINTENANCE_SET_PROPS = ['role', 'lifespan', 'active', 'on_fire', 'sensor_hook', 'tool_guard'] as const

export const MAINTENANCE_ADAPTERS = [
  'claude-code',
  'codex',
  'antigravity',
  'opencode',
  'dsh',
  'pi',
  'qoder',
  'zcode',
] as const

export const MAINTENANCE_DELETE_KINDS = [
  'name',
  'activation-rule',
  'tag',
  'when_to_read',
  'sensor_hook',
  'tool_guard',
  'inhibition',
] as const

export const MAINTENANCE_DELETE_VALUE_KINDS: ReadonlySet<string> = new Set(['name', 'tag', 'inhibition'])

/** 只读维护命令的表单输入（旧包 `inputs` state 的形状）。 */
export interface MaintenanceInputs {
  auditTag: string
  auditConcepts: string
  compileTarget: string
  compileAssume: string
  suggestConcept: string
  hookConcepts: string
  listTag: string
}

/** 空表单（旧包 `useState({...})` 的初值）。 */
export const EMPTY_MAINTENANCE_INPUTS: MaintenanceInputs = {
  auditTag: '',
  auditConcepts: '',
  compileTarget: '',
  compileAssume: '',
  suggestConcept: '',
  hookConcepts: '',
  listTag: '',
}

/** 写操作的「分区」（同一时刻只显示一份确认面板 / 结果反馈，旧包 `writeSection`）。 */
export type WriteSection = 'tag' | 'edges' | 'circuit' | 'edit' | 'delete'

/** 待确认的写操作（旧包 `pendingWrite`）。 */
export interface PendingWrite {
  readonly section: WriteSection
  readonly command: string
  readonly args: string[]
  readonly danger: boolean
}

/** 最近维护操作的一条（只保存在当前页面状态，旧包 `history` 条目）。 */
export interface HistoryEntry {
  readonly id: string
  readonly at: string
  readonly summary: string
  readonly ok: boolean
  readonly timedOut: boolean
  readonly code: string
  readonly error: string | undefined
}
