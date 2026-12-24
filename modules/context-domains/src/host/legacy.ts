/**
 * 旧八包（`dsh-cockpit` / `left-panel` / `dsh-design-system` / `context-domains` /
 * `dsh-archify-projects` / `dsh-plugin-updater` / `dsh-horon` / `credentials-vaultwarden`）
 * 留在 `state.json` 里的**插件开关**与**手工绑定**：按别名解析到新装配的行，判冲突，写回。
 *
 * 为什么需要它：旧装配按「旧 provider 名 + 旧 entryId（`include:<旧行 id>`）」写记录，新装配的
 * 8 条行 id 全换了（见 `LEGACY_ROW_ALIASES`）。不解析的话，页面把旧记录当成「已关闭」显示，
 * 点「恢复」会拿着旧 entryId 去插件管理器要一行不存在的插件 → 409，开关卡死。
 *
 * 三条口径（`docs/migration-from-eight-plugins.md`「旧开关与手工绑定」一节）：
 *   1. 能解析到新行、且新行真的在插件列表里 → 视为新记录（`entryId` / `moduleName` 用新值），
 *      写回时持久化；
 *   2. 解析不到（新行不在列表里 / 插件管理器不可见）→ **原样保留** + 响应里给 warning，
 *      不静默丢、不瞎猜；
 *   3. `dsh-cockpit` 与 `dsh-design-system` 都映射到 `harness-shell`：
 *      - 两条都关 → 合并成一条 `harness-shell` 记录；
 *      - 只关设计系统、驾驶舱仍开 → **保留原 `dsh-design-system` 记录不迁移**（可回退），
 *        并在响应里给 `conflicts`：设计系统在新装配里没有独立行，驾驶舱不会被自动关闭；
 *      - 只关驾驶舱 → 整个驾驶舱（含设计系统页）关掉，迁到 `harness-shell`，同时给一条
 *        warning 说清影响面。
 *
 * 禁用 `dsh-design-system` 的写请求（`POST /plugins/toggle` with `enabled: false`）会被拒
 * （409 `legacy-shell-conflict`）：按旧语义关它不等于关掉整个驾驶舱，这里不替用户做那个决定。
 */
import type { PluginInfo } from './plugins.ts'
import type { ContextDomainsStore, DisabledPluginRow } from './store.ts'
import { loggerOf, type LoggerLike } from './types.ts'

/** 旧 provider / 旧行 id → 新装配的行 id（`dsh-harness` 的 `hostRows[].id`）。 */
export const LEGACY_ROW_ALIASES: Readonly<Record<string, string>> = {
  'dsh-cockpit': 'harness-shell',
  'dsh-design-system': 'harness-shell',
  'left-panel': 'harness-leftpanel',
  'context-domains': 'harness-context',
  'dsh-archify-projects': 'harness-archify',
  'dsh-plugin-updater': 'harness-distribution',
  'dsh-horon': 'harness-memory',
  'credentials-vaultwarden': 'harness-credentials',
}

/** 两个旧开关共用同一条新行：合并/冲突单独判。 */
export const SHELL_ROW = 'harness-shell'
export const LEGACY_SHELL_SOURCES: readonly string[] = ['dsh-cockpit', 'dsh-design-system']

/** 记录与提示里的稳定原因码（页面按它选 zh/en 文案，`reason` 只是中文兜底）。 */
export type LegacyNoteCode =
  | 'legacy-design-system-without-row'
  | 'legacy-cockpit-merged'
  | 'legacy-shell-merged'
  | 'legacy-unresolved'
  | 'legacy-manager-unavailable'

/** 一条迁移提示：`warnings`（信息）与 `conflicts`（语义冲突，要在页面上明说）。 */
export interface LegacyNote {
  readonly provider: string
  readonly code: LegacyNoteCode
  readonly reason: string
  readonly target?: string | undefined
}

/** provider 的别名目标行 id；不是旧开关时返回 undefined（普通插件 provider 不解析）。 */
export function legacyTargetOf(provider: unknown): string | undefined {
  if (typeof provider !== 'string' || provider === '') return undefined
  return Object.hasOwn(LEGACY_ROW_ALIASES, provider) ? LEGACY_ROW_ALIASES[provider] : undefined
}

/** 新行的 entryId 约定：`include:<行 id>`。 */
export function legacyEntryId(rowId: string): string {
  return `include:${rowId}`
}

/** 在插件列表里找某条新行（先按 entryId 约定，再按「行 id 就是 moduleName」的写法）。 */
export function rowInfoOf(rowId: string, infos: ReadonlyArray<PluginInfo>): PluginInfo | undefined {
  const entryId = legacyEntryId(rowId)
  return infos.find((info) => info?.entryId === entryId) ?? infos.find((info) => info?.moduleName === rowId)
}

/** 旧 entryId 跟着 provider 一起换：`include:dsh-horon` → `include:harness-memory`。 */
export function legacyEntryIdMap(entryId: string, target: string): string {
  const prefix = 'include:'
  if (!entryId.startsWith(prefix)) return entryId
  const inner = entryId.slice(prefix.length)
  return legacyTargetOf(inner) === target ? legacyEntryId(target) : entryId
}

function note(
  provider: string,
  code: LegacyNoteCode,
  reason: string,
  target?: string,
): LegacyNote {
  return target === undefined ? { provider, code, reason } : { provider, code, reason, target }
}

const UNRESOLVED_DIRECTIONS =
  '旧开关在新装配的插件列表里找不到对应行，记录原样保留（没有静默丢弃）；等对应行出现后会自动解析。'

function atOf(row: DisabledPluginRow): number {
  return Number.isFinite(row.at) ? row.at : 0
}

function migratedRow(row: DisabledPluginRow, target: string, info: PluginInfo): DisabledPluginRow {
  const next: DisabledPluginRow = {
    provider: target,
    entryId: typeof info.entryId === 'string' && info.entryId !== '' ? info.entryId : legacyEntryId(target),
    ...(typeof info.moduleName === 'string' && info.moduleName !== '' ? { moduleName: info.moduleName } : {}),
    at: atOf(row),
  }
  if (row.pending === true) next.pending = true
  return next
}

export interface LegacyResolveOptions {
  readonly infos: ReadonlyArray<PluginInfo>
  /** 插件管理器是否可见：不可见就无法确认「新行存在」，一律原样保留。 */
  readonly pluginsAvailable: boolean
}

/** 解析后的完整形状：状态本身 + 是否变过 + 两类提示。 */
export interface LegacyResolution {
  readonly disabledPlugins: DisabledPluginRow[]
  readonly providerPlugins: Record<string, string>
  readonly changed: boolean
  readonly warnings: LegacyNote[]
  readonly conflicts: LegacyNote[]
}

interface Draft {
  rows: DisabledPluginRow[]
  bindings: Record<string, string>
  changed: boolean
  warnings: LegacyNote[]
  conflicts: LegacyNote[]
}

/** 源文档里已经存在的新行 provider（例如上次迁移写回的）：迁移时别写第二条。 */
type ExistingRows = ReadonlySet<string>

/** 关掉两条旧 shell 开关（都关）：合并成一条 harness-shell；新行查不到就两份原样留着。 */
function resolveShellPair(
  pair: readonly DisabledPluginRow[],
  draft: Draft,
  options: LegacyResolveOptions,
  existing: ExistingRows,
): void {
  const [first, second] = pair
  if (first === undefined || second === undefined) return
  if (existing.has(SHELL_ROW)) {
    draft.changed = true
    return
  }
  const info = options.pluginsAvailable ? rowInfoOf(SHELL_ROW, options.infos) : undefined
  if (info === undefined) {
    draft.rows.push(first, second)
    draft.warnings.push(
      note(
        first.provider,
        options.pluginsAvailable ? 'legacy-unresolved' : 'legacy-manager-unavailable',
        options.pluginsAvailable ? UNRESOLVED_DIRECTIONS : '插件管理器不可见，无法确认新行是否存在；旧记录原样保留。',
        SHELL_ROW,
      ),
    )
    return
  }
  const merged: DisabledPluginRow = {
    provider: SHELL_ROW,
    entryId: legacyEntryId(SHELL_ROW),
    ...(typeof info.moduleName === 'string' && info.moduleName !== ''
      ? { moduleName: info.moduleName }
      : {}),
    at: Math.max(atOf(first), atOf(second)),
  }
  if (first.pending === true || second.pending === true) merged.pending = true
  draft.rows.push(merged)
  draft.changed = true
  draft.warnings.push(
    note(
      first.provider,
      'legacy-shell-merged',
      '旧「驾驶舱」与「设计系统」两个开关状态一致，已合并成一条 harness-shell 记录。',
      SHELL_ROW,
    ),
  )
}

function resolveOne(
  row: DisabledPluginRow,
  draft: Draft,
  options: LegacyResolveOptions,
  seen: ReadonlySet<string>,
  existing: ExistingRows,
): void {
  const target = legacyTargetOf(row.provider)
  // 普通 provider（office / plugin-off / 未知来源）：不是旧开关，原样保留。
  if (target === undefined) {
    draft.rows.push(row)
    return
  }
  if (!options.pluginsAvailable) {
    draft.rows.push(row)
    draft.warnings.push(
      note(row.provider, 'legacy-manager-unavailable', '插件管理器不可见，无法确认旧开关对应的新行；记录原样保留。', target),
    )
    return
  }
  const info = rowInfoOf(target, options.infos)
  if (info === undefined) {
    draft.rows.push(row)
    draft.warnings.push(note(row.provider, 'legacy-unresolved', UNRESOLVED_DIRECTIONS, target))
    return
  }
  // 已经有同一条新记录（例如上一次写回留下的）→ 旧的丢掉，别留两条指向同一行的。
  if (seen.has(target) || existing.has(target)) {
    draft.changed = true
    return
  }
  draft.rows.push(migratedRow(row, target, info))
  draft.changed = true
}

/** 只关设计系统（驾驶舱仍开）：保留原记录，给冲突提示；绝不能顺手关掉整个驾驶舱。 */
function keepDesignSystemOnly(row: DisabledPluginRow, draft: Draft): void {
  draft.rows.push(row)
  draft.conflicts.push(
    note(
      row.provider,
      'legacy-design-system-without-row',
      '旧「设计系统」开关在新装配里没有独立行（与驾驶舱同属 harness-shell）：驾驶舱不会被自动关闭，这条旧记录原样保留，点开关可恢复。',
      SHELL_ROW,
    ),
  )
}

/** 只关驾驶舱：整个驾驶舱（含设计系统页）关掉，迁到 harness-shell 并说清影响面。 */
function migrateCockpitOnly(
  row: DisabledPluginRow,
  draft: Draft,
  options: LegacyResolveOptions,
  existing: ExistingRows,
): void {
  if (existing.has(SHELL_ROW)) {
    draft.changed = true
    return
  }
  const info = options.pluginsAvailable ? rowInfoOf(SHELL_ROW, options.infos) : undefined
  if (info === undefined) {
    draft.rows.push(row)
    draft.warnings.push(
      note(
        row.provider,
        options.pluginsAvailable ? 'legacy-unresolved' : 'legacy-manager-unavailable',
        options.pluginsAvailable ? UNRESOLVED_DIRECTIONS : '插件管理器不可见，无法确认新行是否存在；旧记录原样保留。',
        SHELL_ROW,
      ),
    )
    return
  }
  draft.rows.push(migratedRow(row, SHELL_ROW, info))
  draft.changed = true
  draft.warnings.push(
    note(
      row.provider,
      'legacy-cockpit-merged',
      '旧「驾驶舱」开关已并入 harness-shell：关掉它会同时关掉设计系统页（新装配里两者同一条行）。',
      SHELL_ROW,
    ),
  )
}

function dedupeNotes(notes: readonly LegacyNote[]): LegacyNote[] {
  const seen = new Set<string>()
  const out: LegacyNote[] = []
  for (const item of notes) {
    const key = `${item.code}:${item.provider}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

/**
 * 解析 state 里的旧开关与手工绑定。纯函数：不改入参、不落盘（写回由 `migrateLegacyState` 做）。
 */
export function resolveLegacyState(
  doc: {
    readonly disabledPlugins?: readonly DisabledPluginRow[] | undefined
    readonly providerPlugins?: Readonly<Record<string, string>> | undefined
  },
  options: LegacyResolveOptions,
): LegacyResolution {
  const source = doc.disabledPlugins ?? []
  const draft: Draft = { rows: [], bindings: {}, changed: false, warnings: [], conflicts: [] }
  const seen = new Set<string>()
  const byProvider = new Map<string, DisabledPluginRow>()
  for (const row of source) if (!byProvider.has(row.provider)) byProvider.set(row.provider, row)
  const existing: ExistingRows = new Set(source.map((row) => row.provider))
  const cockpit = byProvider.get('dsh-cockpit')
  const design = byProvider.get('dsh-design-system')
  let shellHandled = false
  // 按源顺序逐个处理（合并出来的 harness-shell 落在第一个 shell 旧记录的位置上）。
  for (const row of source) {
    if (seen.has(row.provider)) continue
    seen.add(row.provider)
    if (row.provider === 'dsh-cockpit' || row.provider === 'dsh-design-system') {
      if (shellHandled || cockpit === undefined) continue
      shellHandled = true
      if (design !== undefined) resolveShellPair([cockpit, design], draft, options, existing)
      else migrateCockpitOnly(cockpit, draft, options, existing)
      continue
    }
    resolveOne(row, draft, options, seen, existing)
  }
  // 只关设计系统（驾驶舱没关）：保留原记录 + 冲突提示（上面循环里跳过了它）。
  if (!shellHandled && design !== undefined && cockpit === undefined) keepDesignSystemOnly(design, draft)
  // 手工绑定：旧 provider → 新 provider，旧的 entryId 一起换算；已有新绑定优先（不覆盖用户后来的选择）。
  const bindings = doc.providerPlugins ?? {}
  for (const [provider, entryId] of Object.entries(bindings)) {
    if (legacyTargetOf(provider) === undefined) draft.bindings[provider] = entryId
  }
  for (const [provider, entryId] of Object.entries(bindings)) {
    const target = legacyTargetOf(provider)
    if (target === undefined) continue
    const info = options.pluginsAvailable ? rowInfoOf(target, options.infos) : undefined
    if (info === undefined) {
      draft.bindings[provider] = entryId
      draft.warnings.push(
        note(
          provider,
          options.pluginsAvailable ? 'legacy-unresolved' : 'legacy-manager-unavailable',
          options.pluginsAvailable
            ? '旧手工绑定找不到对应的新行，绑定原样保留。'
            : '插件管理器不可见，无法确认旧手工绑定对应的新行；绑定原样保留。',
          target,
        ),
      )
      continue
    }
    if (Object.hasOwn(draft.bindings, target)) {
      // 已有新行绑定（用户后来的选择）优先：旧别名键丢掉也算「变过」。
      draft.changed = true
      continue
    }
    draft.bindings[target] = legacyEntryIdMap(entryId, target)
    draft.changed = true
  }
  return {
    disabledPlugins: draft.rows,
    providerPlugins: draft.bindings,
    changed: draft.changed,
    warnings: dedupeNotes(draft.warnings),
    conflicts: dedupeNotes(draft.conflicts),
  }
}

/**
 * 解析 + 「写回时持久化」：有变化就原子写一次（只读文档 / 写盘失败只记 warn，下次读取再试）。
 * 返回的解析结果永远是本次响应该用的形状。
 */
export async function migrateLegacyState(
  store: ContextDomainsStore,
  options: LegacyResolveOptions,
  logger?: LoggerLike,
): Promise<LegacyResolution> {
  const resolution = resolveLegacyState(store.document(), options)
  if (!resolution.changed) return resolution
  try {
    await store.mutate((doc) => {
      doc.disabledPlugins = resolution.disabledPlugins
      doc.providerPlugins = resolution.providerPlugins
    }, 'legacy-migration')
  } catch (error) {
    loggerOf(logger)(
      'warn',
      `旧开关迁移未写回（本次响应仍按解析结果给）：${(error as Error)?.message ?? String(error)}`,
    )
  }
  return resolution
}

/** `POST /plugins/toggle` 的入参解析结果。 */
export interface ToggleTarget {
  readonly provider: string
  readonly entryId: string
  readonly moduleName?: string | undefined
  /** 入参是旧开关、且已解析到新行。 */
  readonly migrated: boolean
  /** 非空则拒绝这次变更（409 `legacy-shell-conflict`），消息直接回给页面。 */
  readonly refusal?: string | undefined
}

/**
 * 把 toggle 的入参解析成「真正要动的行」：旧 provider ↔ 新行都能工作。
 * 关掉旧「设计系统」是唯一被拒的操作（它在新装配里没有独立行）。
 */
export function resolveToggleTarget(input: {
  readonly provider: string
  readonly entryId: string
  readonly moduleName?: string | undefined
  readonly enabled: boolean
  readonly infos: ReadonlyArray<PluginInfo>
}): ToggleTarget {
  const target = legacyTargetOf(input.provider)
  if (target === undefined) {
    const plain: ToggleTarget = { provider: input.provider, entryId: input.entryId, migrated: false }
    return input.moduleName === undefined ? plain : { ...plain, moduleName: input.moduleName }
  }
  const info = rowInfoOf(target, input.infos)
  if (!input.enabled && input.provider === 'dsh-design-system') {
    return {
      provider: target,
      entryId: legacyEntryId(target),
      migrated: true,
      refusal:
        '设计系统在新装配里没有独立行（与驾驶舱同属 harness-shell）；按旧语义关它会连驾驶舱一起关，这里不代劳。要关请直接对 harness-shell 操作。',
    }
  }
  if (info === undefined) {
    const kept: ToggleTarget = { provider: input.provider, entryId: input.entryId, migrated: false }
    return input.moduleName === undefined ? kept : { ...kept, moduleName: input.moduleName }
  }
  return {
    provider: target,
    entryId: legacyEntryIdMap(input.entryId, target),
    moduleName: info.moduleName ?? input.moduleName,
    migrated: true,
  }
}
