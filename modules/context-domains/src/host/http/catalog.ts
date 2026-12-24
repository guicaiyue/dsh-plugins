/**
 * `GET /health`、`GET /catalog`、`POST /compaction` 三条处理器。
 *
 * `/catalog` 是页面画「技能」页的唯一数据源：非项目级 skill + 级别计数 + 预设级隐藏标记 +
 * 插件组与手工绑定 + 关闭记录（含磁盘兜底 orphan）+ 项目级按 cwd 读。降级必须如实说出来
 * （`discoverComplete` / `skillsAvailable` / `pluginsAvailable` / `pluginsError`）。
 */
import { clampBudgetTokens, MAX_TOKENS, MIN_TOKENS, STEP_TOKENS } from '../compaction.ts'
import { countByLevel, presetScopes, readSkillCatalog, readSkills } from '../catalog.ts'
import { migrateLegacyState } from '../legacy.ts'
import { groupSkillsByPlugin, listPluginInfos, matchPlugin } from '../plugins.ts'
import { liveCwds, projectRootOf } from '../projects.ts'
import { listDisabledOnDisk, locateUserSkill } from '../skills.ts'
import type { CatalogSkill } from '../catalog.ts'
import { loggerOf, type HostCtx } from '../types.ts'
import { VERSION } from '../version.ts'
import { fail, ok, type HandlerMap, type HttpDeps } from './types.ts'

interface SearchLike {
  readonly searchParams?: { get(name: string): string | null } | undefined
}

/**
 * skill 目录。第一版只列非项目级（project 由会话 cwd 决定，驾驶舱没有 cwd）；
 * 计数里保留 project 的数量，页面用它提示「另有 N 条项目级未列出」。
 */
export async function buildCatalog(ctx: HostCtx, deps: HttpDeps, url?: SearchLike): Promise<unknown> {
  const { store, budget, presetMasker } = deps
  const log = loggerOf(deps.logger ?? ctx.logger)
  const merged = await readSkillCatalog(ctx)
  const counts = countByLevel(merged.skills)
  const skills = merged.skills
    .filter((skill) => skill.level !== 'project')
    .map((skill): CatalogSkill =>
      skill.level === 'user' ? { ...skill, root: locateUserSkill(skill.path)?.root ?? 'dsh' } : skill,
    )
  const { available: pluginsAvailable, infos, error: pluginsError } = await listPluginInfos(ctx)
  // 旧八包的开关/手工绑定先按别名解析到新行（有变化就写回），再画页面。
  // 解析不到的原样保留 + 给 warning；只关设计系统的旧记录给 conflicts（见 host/legacy.ts）。
  const legacy = await migrateLegacyState(
    store,
    { infos, pluginsAvailable },
    deps.logger ?? ctx.logger,
  )
  const doc = store.document()
  // 预设级软隐藏：名单独立于 skill 目录存在，页面据此把开关画成「关」；
  // 目录里已经看不到的名字也保留下来（orphan），否则关掉之后就没有入口再打开。
  const hiddenPreset = new Set(
    (doc.hiddenPresetSkills ?? []).filter((name): name is string => typeof name === 'string' && name !== ''),
  )
  const decoratedSkills = skills.map((skill) =>
    skill.level === 'preset' ? { ...skill, hidden: hiddenPreset.has(skill.name) } : skill,
  )
  const presetNames = new Set(
    decoratedSkills.filter((skill) => skill.level === 'preset').map((skill) => skill.name),
  )
  const hiddenPresetSkills = [...hiddenPreset].map((name) => ({ name, orphan: !presetNames.has(name) }))
  const overrides = legacy.providerPlugins
  // 「待重启」不是永久状态：重启后插件真的停了（listPlugins 里 enabled=false），
  // 记录就自动变成「已关闭」；如果它又被别人打开，则退回「待重启」。
  const disabledPlugins = legacy.disabledPlugins.map((row) => {
    // 迁移过的记录带着新行的 entryId：先按它认行，认不到再按 provider 名匹配。
    const pinned = row.entryId === undefined ? undefined : infos.find((info) => info?.entryId === row.entryId)
    const info = pinned ?? matchPlugin(row.provider, infos)
    if (info?.enabled === false) return { ...row, pending: false }
    if (info?.enabled === true) return { ...row, pending: true }
    return { ...row }
  })
  // 「待重启」的记录不隐藏对应的组：插件还在跑，只是 profile 里已经写了 disabled。
  const pendingProviders = new Set(
    disabledPlugins.filter((row) => row.pending === true).map((row) => row.provider),
  )
  const pluginGroups = groupSkillsByPlugin(
    skills.filter((skill) => skill.level === 'plugin'),
    infos,
    overrides,
  ).map((group) => (pendingProviders.has(group.provider) ? { ...group, pendingDisable: true } : group))
  // 已被本插件搬走的用户 skill：state 里有记录；磁盘上有、state 里没有的也列出来（标记 orphan）。
  const known = new Set((doc.disabledSkills ?? []).map((row) => `${row.root}:${row.name}`))
  const onDisk = await listDisabledOnDisk()
  const disabledSkills = [
    ...(doc.disabledSkills ?? []).map((row) => ({ ...row })),
    ...onDisk
      .filter((row) => !known.has(`${row.root}:${row.name}`))
      .map((row) => ({ ...row, at: 0, orphan: true })),
  ]
  // 项目级：按活着的会话 cwd（或调试用的 ?cwd=）各读一遍项目根
  const cwds = new Set(liveCwds())
  const override = typeof url?.searchParams?.get === 'function' ? url.searchParams.get('cwd') : null
  if (typeof override === 'string' && override !== '') cwds.add(override)
  const projects = []
  for (const cwd of cwds) {
    const projectSkills: CatalogSkill[] = []
    try {
      // 全局层在 web profile 里没有 skill provider，项目根必须按 preset 作用域带 cwd 读
      const seen = new Set<string>()
      const scopeKeys: Array<string | undefined> = [undefined, ...(await presetScopes(ctx)).map((scope) => scope.key)]
      for (const scope of scopeKeys) {
        const snapshot = await readSkills(ctx, scope === undefined ? { cwd } : { cwd, scope })
        for (const skill of snapshot.items) {
          if (skill.level !== 'project' || seen.has(skill.name)) continue
          seen.add(skill.name)
          projectSkills.push(skill)
        }
      }
    } catch (error) {
      log('warn', `project skills for ${cwd} failed: ${(error as Error)?.message ?? String(error)}`)
    }
    projects.push({ cwd, root: projectRootOf(cwd), skills: projectSkills })
  }
  return {
    skills: decoratedSkills,
    skillsByLevel: counts,
    hiddenProject: counts.project,
    discoverComplete: merged.complete === true,
    skillsAvailable: merged.available === true,
    presetCount: merged.presetCount ?? 0,
    hiddenPresetSkills,
    skillPresets: (doc.skillPresets ?? []).map((preset) => ({
      id: preset.id,
      name: preset.name,
      ...(typeof preset.description === 'string' && preset.description !== ''
        ? { description: preset.description }
        : {}),
      keep: [...(Array.isArray(preset.keep) ? preset.keep : Array.isArray(preset.hidden) ? preset.hidden : [])],
      at: preset.at,
    })),
    presetMask: presetMasker?.status?.() ?? null,
    compaction: budget?.status?.() ?? null,
    pluginGroups,
    // 未匹配到插件行的组需要用户指定：把可选的插件行列出来（只给页面需要的字段）
    plugins: infos.map((info) => ({
      entryId: info.entryId,
      moduleName: info.moduleName,
      enabled: info.enabled,
      readOnlyReason: info.readOnlyReason,
    })),
    pluginsAvailable,
    pluginsError,
    disabledSkills,
    disabledPlugins,
    warnings: legacy.warnings,
    conflicts: legacy.conflicts,
    projects,
  }
}

export function createCatalogHandlers(ctx: HostCtx, deps: HttpDeps): HandlerMap {
  const { store, budget } = deps
  const handlers: HandlerMap = {
    'GET /health': async (_req, res) => {
      ok(res, {
        plugin: 'context-domains',
        version: VERSION,
        stateFile: store.file,
        compaction: budget?.status?.() ?? null,
      })
    },

    'GET /catalog': async (_req, res, url) => {
      const catalog = createCatalog(ctx, deps)
      ok(res, await catalog(url))
    },

    /**
     * 压缩阈值：页面 counter 写这里。
     * tokens 是「单位 10 万」的整数（最低 2 = 20 万），budgetTokens 是绝对值；两者都可。
     */
    'POST /compaction': async (_req, res, _url, body) => {
      const tokens = body.tokens
      const budgetTokensInput = body.budgetTokens
      const fromTokens = typeof tokens === 'number' && Number.isFinite(tokens) ? tokens * STEP_TOKENS : undefined
      const requested =
        typeof budgetTokensInput === 'number' && Number.isFinite(budgetTokensInput)
          ? budgetTokensInput
          : fromTokens
      if (requested === undefined) {
        fail(res, 400, 'bad-request', 'tokens or budgetTokens is required')
        return
      }
      const budgetTokens = clampBudgetTokens(requested)
      await store.mutate((doc) => {
        doc.compaction = { budgetTokens, at: Date.now() }
      }, 'compaction')
      budget?.refresh?.()
      ok(res, {
        budgetTokens,
        tokens: Math.round(budgetTokens / STEP_TOKENS),
        stepTokens: STEP_TOKENS,
        minTokens: MIN_TOKENS,
        maxTokens: MAX_TOKENS,
        status: budget?.status?.() ?? null,
      })
    },
  }
  return handlers
}

/** `/catalog` 的对外形状（`registerHttp` 的返回值里带着它，方便直接调）。 */
export function createCatalog(ctx: HostCtx, deps: HttpDeps): (url?: SearchLike) => Promise<unknown> {
  return (url?: SearchLike) => buildCatalog(ctx, deps, url)
}
