// skill 目录：全局层 + 各 preset 作用域合并后的那一份，并给每条打上级别。
//
// 级别不是「存在哪」，而是「谁是它的来源」：
//   user     ~/.dsh/skills、~/.agents/skills（filesystem 的 user-* 源）
//   plugin   runtime 注册（ctx.skills.register）与插件自带 provider（office / upstream 等）
//   preset   preset 的 customSkillDirs（filesystem 的 custom 源）与 bundled 源
//   project  仓库根 .dsh/skills、.agents/skills（filesystem 的 project-* 源）
// 认不出的来源一律按 plugin：宁可标成「插件带的」，也不误标成「用户自己的」。

/** skill 目录。scope 省略=只看全局层；传 agent/preset scope 才包含该层。 */
export async function readSkills(ctx, { scope, cwd, signal } = {}) {
  const skills = ctx.get?.('skills')
  if (skills === undefined) return { available: false, complete: false, items: [] }
  const snapshot = await skills.snapshot({ scope, cwd, signal })
  const items = snapshot.skills.map((skill) => ({
    name: skill.name,
    description: skill.description,
    whenToUse: skill.whenToUse,
    provider: skill.provider,
    origin: skill.source,
    level: skillLevel(skill),
    path: skill.path,
    modelInvocable: skill.invocation?.modelInvocable !== false,
    userInvocable: skill.invocation?.userInvocable !== false,
    chars: (skill.description?.length ?? 0) + (skill.whenToUse?.length ?? 0) + skill.name.length,
  }))
  return { available: true, complete: snapshot.complete !== false, items }
}

/** 级别顺序：列表、计数与筛选项都按这个顺序排。 */
export const SKILL_LEVEL_ORDER = ['user', 'plugin', 'preset', 'project']

/**
 * 从 provider / source 推 skill 级别。
 * @param {{provider?: string, source?: string}} skill
 * @returns {'user'|'plugin'|'preset'|'project'}
 */
export function skillLevel(skill) {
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
let scopeCache = { at: 0, value: null }

export async function presetScopes(ctx) {
  const now = Date.now()
  if (scopeCache.value !== null && now - scopeCache.at < 60_000) return scopeCache.value
  const presets = ctx.get?.('agentPresets')
  const scopes = []
  if (presets !== undefined) {
    let list = []
    try {
      list = await presets.list()
    } catch (error) {
      ctx.logger?.warn?.(`[context-domains] preset list failed: ${error?.message ?? error}`)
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
              await lease[Symbol.asyncDispose]?.()
            } catch {
              /* 释放失败不影响本次读取 */
            }
          },
        })
      } catch (error) {
        ctx.logger?.warn?.(`[context-domains] scope ${id} unavailable: ${error?.message ?? error}`)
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
export async function readSkillCatalog(ctx, { cwd } = {}) {
  const globalSkills = await readSkills(ctx, { cwd })
  const skills = new Map(globalSkills.items.map((item) => [item.name, { ...item, scopes: ['*'] }]))
  const scopes = await presetScopes(ctx)
  for (const scope of scopes) {
    try {
      const scoped = await readSkills(ctx, { scope: scope.key, cwd })
      for (const item of scoped.items) {
        const existing = skills.get(item.name)
        if (existing === undefined) skills.set(item.name, { ...item, scopes: [scope.id] })
        else if (!existing.scopes.includes(scope.id)) existing.scopes.push(scope.id)
      }
    } catch (error) {
      ctx.logger?.warn?.(`[context-domains] scope ${scope.id} read failed: ${error?.message ?? error}`)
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
export function countByLevel(skills) {
  const counts = { user: 0, plugin: 0, preset: 0, project: 0 }
  for (const skill of skills) {
    const level = skill?.level ?? 'plugin'
    counts[level] = (counts[level] ?? 0) + 1
  }
  return counts
}
