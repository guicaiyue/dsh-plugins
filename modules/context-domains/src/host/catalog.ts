/**
 * skill 目录：全局层 + 各 preset 作用域合并后的那一份，并给每条打上级别。
 *
 * 级别不是「存在哪」，而是「谁是它的来源」：
 *   user     ~/.dsh/skills、~/.agents/skills（filesystem 的 user-* 源）
 *   plugin   runtime 注册（ctx.skills.register）与插件自带 provider（office / upstream 等）
 *   preset   preset 的 customSkillDirs（filesystem 的 custom 源）与 bundled 源
 *   project  仓库根 .dsh/skills、.agents/skills（filesystem 的 project-* 源）
 * 认不出的来源一律按 plugin：宁可标成「插件带的」，也不误标成「用户自己的」。
 */
import { loggerOf, serviceOf, type HostCtx } from './types.ts'

export type SkillLevel = 'user' | 'plugin' | 'preset' | 'project'

/** 级别顺序：列表、计数与筛选项都按这个顺序排。 */
export const SKILL_LEVEL_ORDER: readonly SkillLevel[] = ['user', 'plugin', 'preset', 'project']

export interface SkillSummaryLike {
  readonly name?: unknown
  readonly description?: unknown
  readonly whenToUse?: unknown
  readonly provider?: unknown
  readonly source?: unknown
  readonly path?: unknown
  readonly invocation?: { readonly modelInvocable?: unknown; readonly userInvocable?: unknown } | undefined
  readonly modelInvocable?: unknown
}

/** 目录里的一条 skill（`/catalog` 直接回给页面）。 */
export interface CatalogSkill {
  name: string
  description: string
  whenToUse: string
  provider: string
  origin: string
  level: SkillLevel
  path: string
  modelInvocable: boolean
  userInvocable: boolean
  chars: number
  /** 只在合并目录里出现：'*' = 全局，其它 = preset id。 */
  scopes?: string[]
  /** `/catalog` 装饰：预设级隐藏名单命中。 */
  hidden?: boolean
  /** `/catalog` 装饰：用户级 skill 的根（dsh / agents）。 */
  root?: string
}

export interface SkillSnapshot {
  readonly complete?: boolean
  readonly skills?: ReadonlyArray<SkillSummaryLike>
}

export interface SkillsReaderLike {
  snapshot(options?: unknown): Promise<SkillSnapshot>
}

export interface PresetScopeLike {
  readonly id: string
  readonly key: string
  dispose(): Promise<void>
}

export interface PresetsServiceLike {
  list(): Promise<ReadonlyArray<{ id?: unknown }> | undefined>
  acquireScope(id: string): Promise<{ key: string } & Record<PropertyKey, unknown>>
}

/** skill 目录。scope 省略=只看全局层；传 agent/preset scope 才包含该层。 */
export async function readSkills(
  ctx: HostCtx,
  { scope, cwd, host, signal }: { readonly scope?: unknown; readonly cwd?: string; readonly host?: string; readonly signal?: unknown } = {},
): Promise<{ available: boolean; complete: boolean; items: CatalogSkill[] }> {
  const skills = serviceOf<SkillsReaderLike>(ctx, 'skills')
  if (skills === undefined) return { available: false, complete: false, items: [] }
  const snapshot = await skills.snapshot({ scope, cwd, host, signal })
  const items = (snapshot.skills ?? []).map((skill) => {
    const description = typeof skill.description === 'string' ? skill.description : ''
    const whenToUse = typeof skill.whenToUse === 'string' ? skill.whenToUse : ''
    const name = typeof skill.name === 'string' ? skill.name : ''
    return {
      name,
      description,
      whenToUse,
      provider: typeof skill.provider === 'string' ? skill.provider : '',
      origin: typeof skill.source === 'string' ? skill.source : '',
      level: skillLevel(skill),
      path: typeof skill.path === 'string' ? skill.path : '',
      modelInvocable: skill.invocation?.modelInvocable !== false,
      userInvocable: skill.invocation?.userInvocable !== false,
      chars: description.length + whenToUse.length + name.length,
    }
  })
  return { available: true, complete: snapshot.complete !== false, items }
}

/** 从 provider / source 推 skill 级别。 */
export function skillLevel(skill: SkillSummaryLike | undefined): SkillLevel {
  const provider = skill?.provider
  const origin = skill?.source
  if (typeof provider === 'string' && provider !== '' && provider !== 'filesystem' && provider !== 'runtime') {
    return 'plugin'
  }
  if (origin === 'runtime') return 'plugin'
  if (origin === 'project-dsh' || origin === 'project-agents') return 'project'
  if (origin === 'user-dsh' || origin === 'user-agents') return 'user'
  if (origin === 'custom' || origin === 'bundled') return 'preset'
  return 'plugin'
}

/** 预设作用域：全局层看不到 preset 挂的 skill，所以要按预设逐个读。 */
let scopeCache: { at: number; value: PresetScopeLike[] | null } = { at: 0, value: null }

/** 测试用：丢掉 60s 的 preset 作用域缓存（不同用例的假 presets 服务不串）。 */
export function resetPresetScopeCache(): void {
  scopeCache = { at: 0, value: null }
}

export async function presetScopes(ctx: HostCtx): Promise<PresetScopeLike[]> {
  const now = Date.now()
  if (scopeCache.value !== null && now - scopeCache.at < 60_000) return scopeCache.value
  const log = loggerOf(ctx.logger)
  const presets = serviceOf<PresetsServiceLike>(ctx, 'agentPresets')
  const scopes: PresetScopeLike[] = []
  if (presets !== undefined) {
    let list: ReadonlyArray<{ id?: unknown }> | undefined = []
    try {
      list = await presets.list()
    } catch (error) {
      log('warn', `preset list failed: ${(error as Error)?.message ?? String(error)}`)
    }
    for (const preset of list ?? []) {
      const id = typeof preset?.id === 'string' ? preset.id : undefined
      if (id === undefined) continue
      try {
        const lease = await presets.acquireScope(id)
        scopes.push({
          id,
          key: lease.key,
          async dispose() {
            try {
              const dispose = lease[Symbol.asyncDispose]
              if (typeof dispose === 'function') await (dispose as () => Promise<void>).call(lease)
            } catch {
              /* 释放失败不影响本次读取 */
            }
          },
        })
      } catch (error) {
        log('warn', `scope ${id} unavailable: ${(error as Error)?.message ?? String(error)}`)
      }
    }
  }
  scopeCache = { at: now, value: scopes }
  return scopes
}

/**
 * 全局 + 各 preset 作用域的合并目录。同名只留一份，`scopes` 记录它出现在哪些范围
 * （'*' = 全局，其他 = preset id），页面据此提示「仅某模式可见」。
 */
export async function readSkillCatalog(
  ctx: HostCtx,
  { cwd }: { readonly cwd?: string } = {},
): Promise<{
  skills: CatalogSkill[]
  complete: boolean
  available: boolean
  presetCount: number
}> {
  const log = loggerOf(ctx.logger)
  const globalSkills = await readSkills(ctx, cwd === undefined ? {} : { cwd })
  const skills = new Map<string, CatalogSkill>(
    globalSkills.items.map((item) => [item.name, { ...item, scopes: ['*'] }]),
  )
  const scopes = await presetScopes(ctx)
  for (const scope of scopes) {
    try {
      const scoped = await readSkills(ctx, cwd === undefined ? { scope: scope.key } : { scope: scope.key, cwd })
      for (const item of scoped.items) {
        const existing = skills.get(item.name)
        if (existing === undefined) skills.set(item.name, { ...item, scopes: [scope.id] })
        else if (!existing.scopes?.includes(scope.id)) existing.scopes?.push(scope.id)
      }
    } catch (error) {
      log('warn', `scope ${scope.id} read failed: ${(error as Error)?.message ?? String(error)}`)
    }
  }
  return {
    skills: [...skills.values()].sort((a, b) => a.name.localeCompare(b.name)),
    complete: globalSkills.complete === true,
    available: globalSkills.available === true || scopes.length > 0,
    presetCount: scopes.length,
  }
}

/** 按级别计数。project 也数，页面上由调用方决定要不要显示。 */
export function countByLevel(skills: ReadonlyArray<{ level?: string }>): Record<SkillLevel, number> {
  const counts: Record<SkillLevel, number> = { user: 0, plugin: 0, preset: 0, project: 0 }
  for (const skill of skills) {
    const level = (skill?.level ?? 'plugin') as SkillLevel
    counts[level] = (counts[level] ?? 0) + 1
  }
  return counts
}
