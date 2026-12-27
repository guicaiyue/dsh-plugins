/**
 * 技能可见性的软隐藏：在 agent scope 里用同名 runtime skill 重投一遍，
 * 只把 `modelInvocable` 改成 false。两类来源共用这套机制：
 *   - 技能页预设级开关：全局隐藏名单（只遮预设级）；
 *   - 技能预设（按会话）：只保留所选名单，其余可见的 skill（含项目级）全遮。
 *
 * 为什么这样做：预设级 skill 来自 preset 挂载的 filesystem 根（customSkillDirs / bundled），
 * 文件属于安装包、常常被多个 preset 共用，不能搬走也不该改。注册表按
 * 「global → scope 链（远→近）」合并、最近层赢同名；agent 层最靠前，所以在 agent scope
 * 重投同名 stub 能盖住原条目。dsh-tool-skill 按 isModelInvocable 过滤模型目录与 skill 工具，
 * 于是模型看不到它；stub 保留真实 content，用户 `/name` 仍可用；磁盘上的 SKILL.md
 * 一行没动，主动扫描（ls / find / grep / read）照样找得到它。
 */
import { skillLevel, type SkillSnapshot, type SkillSummaryLike } from './catalog.ts'
import type { StoreDocument } from './store.ts'
import { loggerOf, serviceOf, type AgentLike, type HostCtx, type LoggerLike } from './types.ts'

/** skill 名语法与 DSH 保持一致：小写 kebab-case。 */
export const PRESET_SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** 遮罩 stub：与真实定义同形，只把 invocation.modelInvocable 改成 false。 */
export interface ShadowSkillDefinition {
  readonly name: string
  readonly description?: unknown
  readonly whenToUse?: unknown
  readonly content?: unknown
  readonly resourceBase?: unknown
  readonly path?: unknown
  readonly provider?: unknown
  readonly source?: unknown
  readonly invocation?: { readonly modelInvocable?: unknown; readonly userInvocable?: unknown } | undefined
}

/**
 * 从会话视角的 skill 列表里挑出「被隐藏、且当前赢家属于指定级别」的名字。
 * 目前只有技能页的全局隐藏名单用（默认只遮预设级）。
 */
export function planHiddenTargets(
  summaries: ReadonlyArray<SkillSummaryLike> | undefined,
  hiddenNames: Iterable<string> | undefined,
  { levels = ['preset'] }: { readonly levels?: readonly string[] } = {},
): string[] {
  const hidden = hiddenNames instanceof Set ? hiddenNames : new Set(hiddenNames ?? [])
  if (hidden.size === 0) return []
  const wanted = new Set(levels)
  const names: string[] = []
  for (const summary of summaries ?? []) {
    const name = summary?.name
    if (typeof name !== 'string' || name === '') continue
    if (!hidden.has(name)) continue
    if (!wanted.has(skillLevel(summary))) continue
    names.push(name)
  }
  return names
}

/**
 * 技能预设（只保留所选）：列出会话当前模型可见、但不在保留名单里的名字。
 * 连项目级一起遮 —— 否则「只保留一个」永远会多出项目级 skill。
 * 默认只挑 modelInvocable 的条目（本来就不可见的不用再投 stub）。
 */
export function planPresetTargets(
  summaries: ReadonlyArray<SkillSummaryLike> | undefined,
  keepNames: Iterable<string> | undefined,
  { levels = ['user', 'plugin', 'preset', 'project'] }: { readonly levels?: readonly string[] } = {},
): string[] {
  const keep = keepNames instanceof Set ? keepNames : new Set(keepNames ?? [])
  const wanted = new Set(levels)
  const names: string[] = []
  for (const summary of summaries ?? []) {
    const name = summary?.name
    if (typeof name !== 'string' || name === '') continue
    if (keep.has(name)) continue
    if (summary?.modelInvocable === false || summary?.invocation?.modelInvocable === false) continue
    if (!wanted.has(skillLevel(summary))) continue
    names.push(name)
  }
  return names
}

export interface SessionPresetInfo {
  id: string
  name: string
  keep: string[]
  active: boolean
}

/** 某个会话选中的技能预设（保留名单）；没选或预设已删除时 active=false。 */
export function sessionPresetOf(doc: StoreDocument | undefined, sessionId: string): SessionPresetInfo {
  const presetId = doc?.sessionPresets?.[sessionId]
  if (typeof presetId !== 'string' || presetId === '') return { id: '', name: '', keep: [], active: false }
  const preset = (doc?.skillPresets ?? []).find((item) => item?.id === presetId)
  if (preset === undefined) return { id: presetId, name: '', keep: [], active: false }
  // 兼容未重启前内存里仍是旧字段 hidden 的文档；规范化后统一是 keep。
  const keep = Array.isArray(preset.keep) ? preset.keep : Array.isArray(preset.hidden) ? preset.hidden : []
  return { id: preset.id, name: preset.name, keep, active: true }
}

/** 由真实定义造遮罩 stub：只改 invocation.modelInvocable=false，其余（含 content）照抄。 */
export function shadowSkill(
  definition: ShadowSkillDefinition,
): Omit<ShadowSkillDefinition, 'invocation'> & {
  invocation: { modelInvocable: false; userInvocable: unknown; [key: string]: unknown }
} {
  const invocation: Record<string, unknown> = {
    ...(definition.invocation ?? { modelInvocable: true, userInvocable: true }),
  }
  invocation.modelInvocable = false
  return {
    name: definition.name,
    description: definition.description,
    ...(definition.whenToUse !== undefined ? { whenToUse: definition.whenToUse } : {}),
    content: definition.content,
    ...(definition.resourceBase !== undefined ? { resourceBase: definition.resourceBase } : {}),
    ...(definition.path !== undefined ? { path: definition.path } : {}),
    invocation: invocation as { modelInvocable: false; userInvocable: unknown; [key: string]: unknown },
    ...(definition.provider !== undefined ? { provider: definition.provider } : {}),
    ...(definition.source !== undefined ? { source: definition.source } : {}),
  }
}

interface MaskerEntry {
  agent: AgentLike | undefined
  disposers: Array<() => void>
  queue: Promise<unknown>
  degraded: string[]
  error?: string
}

export interface PresetMaskerStatus {
  readonly agents: number
  readonly masked: number
  readonly degraded: string[]
}

export interface PresetMasker {
  readonly entries: Map<string, MaskerEntry>
  attach(agent: AgentLike | undefined): Promise<unknown>
  detach(id: string): Promise<unknown>
  attachManaged(agent: AgentLike | undefined): Promise<boolean>
  attachLive(): Promise<unknown>
  applyAll(): Promise<void>
  disposeAll(): void
  status(): PresetMaskerStatus
}

interface SkillsLookupService {
  list(options: unknown): Promise<ReadonlyArray<SkillSummaryLike>>
  get(name: string, options: unknown): Promise<ShadowSkillDefinition | undefined>
  register(definition: unknown): unknown
  snapshot?(options: unknown): Promise<SkillSnapshot>
}

export function createPresetMasker({
  ctx,
  store,
  logger,
  managedKeep,
}: {
  readonly ctx: HostCtx
  readonly store: { document(): StoreDocument }
  readonly logger?: LoggerLike | undefined
  readonly managedKeep?: (agent: AgentLike | undefined) => readonly string[] | undefined
}): PresetMasker {
  const log = loggerOf(logger)
  /** agentId → { agent, disposers, queue, degraded } */
  const entries = new Map<string, MaskerEntry>()

  const hiddenNames = (): Set<string> => {
    const rows = store.document().hiddenPresetSkills
    return new Set(
      (Array.isArray(rows) ? rows : []).filter((name): name is string => typeof name === 'string' && name !== ''),
    )
  }

  function revoke(entry: MaskerEntry): void {
    for (const dispose of entry.disposers.splice(0).reverse()) {
      try {
        dispose()
      } catch (error) {
        log('warn', `preset mask revoke failed: ${(error as Error)?.message ?? String(error)}`)
      }
    }
  }

  function enqueue<T>(entry: MaskerEntry, task: () => Promise<T>): Promise<T> {
    const run = (): Promise<T> => task()
    entry.queue = entry.queue
      .then(run, run)
      .catch((error: unknown) => {
        entry.error = (error as Error)?.message ?? String(error)
        log('warn', `preset mask failed for ${entry.agent?.id ?? '?'}: ${entry.error}`)
      })
    return entry.queue as Promise<T>
  }

  /** 重算一个 agent：先撤旧 stub（避免读到自己的遮罩），再按会话视角读真实定义并重投。 */
  async function apply(entry: MaskerEntry): Promise<MaskerEntry> {
    revoke(entry)
    entry.degraded = []
    delete entry.error
    const globalHidden = hiddenNames()
    const preset = sessionPresetOf(store.document(), entry.agent?.id ?? '')
    const managed = managedKeep?.(entry.agent)
    if (globalHidden.size === 0 && !preset.active && managed === undefined) return entry
    const skills = entry.agent?.ctx?.get?.('skills') as Partial<SkillsLookupService> | undefined
    if (
      skills === undefined ||
      skills === null ||
      typeof skills.list !== 'function' ||
      typeof skills.get !== 'function' ||
      typeof skills.register !== 'function'
    ) {
      entry.degraded.push('skills 服务不可见')
      return entry
    }
    const session = entry.agent?.session
    const working = serviceOf<{
      host?(input: AgentLike['session']): { id?: string; cwd?: string } | undefined
      ensure?(agent: AgentLike): Promise<string>
    }>(ctx, 'workingDirectory')
    const host = session && working?.host?.(session)
    let cwd = host?.cwd ?? session?.header?.cwd ?? session?.meta?.cwd
    if (managed !== undefined && !host && entry.agent && working?.ensure) {
      try { cwd = await working.ensure(entry.agent) } catch {
        entry.degraded.push('无法确认当前工作目录')
        return entry
      }
    }
    const lookup = {
      scope: entry.agent,
      ...(typeof cwd === 'string' && cwd !== '' ? { cwd } : {}),
      ...(host?.id ? { host: host.id } : {}),
    }
    try {
      const snapshot = managed === undefined ? undefined : await skills.snapshot?.(lookup)
      if (managed !== undefined && snapshot?.complete !== true) {
        entry.degraded.push('无法确认模型技能目录完整性')
        return entry
      }
      const summaries = snapshot?.skills ?? await skills.list(lookup)
      const targets = new Set(planHiddenTargets(summaries, globalHidden))
      const keep = managed !== undefined
        ? managed.filter((name) => !preset.active || preset.keep.includes(name))
        : preset.active ? preset.keep : undefined
      if (keep !== undefined) {
        for (const name of planPresetTargets(summaries, keep)) targets.add(name)
      }
      const stubs: Array<ReturnType<typeof shadowSkill>> = []
      for (const name of targets) {
        try {
          const definition = await skills.get(name, lookup)
          if (definition !== undefined) stubs.push(shadowSkill(definition))
          else if (managed !== undefined) entry.degraded.push('技能来源在查找时发生变化')
        } catch (error) {
          entry.degraded.push(managed === undefined ? `读取 ${name} 失败: ${(error as Error)?.message ?? String(error)}` : '无法读取技能来源')
        }
      }
      if (entries.get(entry.agent?.id ?? '') !== entry || managedKeep?.(entry.agent) !== managed) return entry
      for (const stub of stubs) {
        try {
          const dispose = skills.register(stub)
          if (typeof dispose === 'function') entry.disposers.push(dispose as () => void)
          else if (managed !== undefined) entry.degraded.push('宿主没有返回技能遮罩的释放句柄')
        } catch (error) {
          entry.degraded.push(`遮罩 ${stub.name} 失败: ${(error as Error)?.message ?? String(error)}`)
          if (managed === undefined) log('warn', `preset mask for ${stub.name} failed: ${(error as Error)?.message ?? String(error)}`)
        }
      }
    } catch (error) {
      entry.degraded.push(`读取会话 skill 目录失败: ${(error as Error)?.message ?? String(error)}`)
      if (managed === undefined) log('warn', `preset mask read failed: ${(error as Error)?.message ?? String(error)}`)
    }
    return entry
  }

  const attach = (agent: AgentLike | undefined): Promise<unknown> => {
    const id = agent?.id
    if (typeof id !== 'string' || id === '') return Promise.resolve()
    let entry = entries.get(id)
    if (entry === undefined) {
      entry = { agent, disposers: [], queue: Promise.resolve(), degraded: [] }
      entries.set(id, entry)
    } else {
      entry.agent = agent
    }
    return enqueue(entry, () => apply(entry))
  }

  const attachManaged = async (agent: AgentLike | undefined): Promise<boolean> => {
    const entry = await attach(agent) as MaskerEntry | undefined
    return Boolean(entry && !entry.error && entry.degraded.length === 0)
  }

  const detach = (id: string): Promise<unknown> => {
    const entry = entries.get(id)
    if (entry === undefined) return Promise.resolve()
    entries.delete(id)
    return enqueue(entry, async () => {
      revoke(entry)
      return entry
    })
  }

  /** 插件加载时已经活着的 agent 不会再走 agent/created，补一遍。 */
  const attachLive = (): Promise<unknown> => {
    const service = ctx.get?.('agents') as { list?: () => unknown } | undefined
    if (service === undefined || service === null || typeof service.list !== 'function') {
      return Promise.resolve([])
    }
    let live: unknown = []
    try {
      live = service.list()
    } catch {
      live = []
    }
    return Promise.all((Array.isArray(live) ? live : []).map((agent) => attach(agent as AgentLike)))
  }

  const applyAll = async (): Promise<void> => {
    await Promise.all([...entries.values()].map((entry) => enqueue(entry, () => apply(entry))))
  }

  const disposeAll = (): void => {
    for (const entry of entries.values()) revoke(entry)
    entries.clear()
  }

  const status = (): PresetMaskerStatus => {
    const degraded: string[] = []
    let masked = 0
    for (const entry of entries.values()) {
      masked += entry.disposers.length
      for (const message of entry.degraded ?? []) degraded.push(message)
    }
    return { agents: entries.size, masked, degraded }
  }

  return { entries, attach, attachManaged, detach, attachLive, applyAll, disposeAll, status }
}
