// 插件级开关：plugin provider 来的 skill 归到它所属的插件，用宿主插件管理器启停。
//
// provider 名不总是包名（office 的 provider 是 `dsh-office`，包是 `@deepseek-ai/dsh-skill-office`），
// 所以按「去掉 scope、去掉 dsh-/skill- 前缀」归一后做包含匹配，取分数最高的那一条；
// 匹配不到就不给开关（页面上如实标注），不猜。

// provider 名和包名/行 id 完全对不上的，只能显式登记：这两个 provider 来自推荐类插件，
// 名字是产品名而不是模块名。
const PROVIDER_ALIASES = {
  'dsh-official-plugins': 'plugin-recommendations',
  'dsh-personalized-pages': 'creation-recommendations',
}

/** 归一插件名：@scope/dsh-skill-office → office；archify-projects → archify-projects。 */
export function normalizePluginName(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return ''
  const short = text.split('/').pop() ?? ''
  return short
    .replace(/^@/, '')
    .replace(/^dsh-/, '')
    .replace(/^skill-/, '')
    .replace(/^plugin-/, '')
    .toLowerCase()
}

/**
 * 给 provider 找它在插件列表里的那一行。
 * @param {string} provider
 * @param {readonly {entryId?: string, moduleName?: string, enabled?: boolean, readOnlyReason?: string}[]} infos
 */
export function matchPlugin(provider, infos, overrides = {}) {
  // 0) 显式绑定：用户在页面上把 provider 指到了某一行，永远优先
  const pinned = overrides[provider]
  if (typeof pinned === 'string' && pinned !== '') {
    const hit = infos.find((info) => info?.entryId === pinned)
    if (hit !== undefined) return hit
  }
  const target = normalizePluginName(PROVIDER_ALIASES[provider] ?? provider)
  if (target === '' || target === 'filesystem' || target === 'runtime') return undefined
  let best
  for (const info of infos) {
    const candidate = normalizePluginName(info?.moduleName ?? info?.entryId)
    if (candidate === '' || candidate === 'filesystem' || candidate === 'runtime') continue
    let score = 0
    if (candidate === target) score = 3
    else if (candidate.endsWith(target) || target.endsWith(candidate)) score = 2
    else if (candidate.includes(target) || target.includes(candidate)) score = 1
    if (score === 0) continue
    if (best === undefined || score > best.score) best = { score, info }
  }
  return best?.info
}

/** 读插件列表；服务不可用时返回 available=false，页面据此把所有插件开关标灰。 */
export async function listPluginInfos(ctx) {
  const manager = ctx.get?.('pluginManager')
  if (manager === undefined || typeof manager.listPlugins !== 'function') {
    return { available: false, infos: [], error: 'pluginManager 服务不可见' }
  }
  try {
    const infos = await manager.listPlugins()
    return { available: true, infos: Array.isArray(infos) ? infos : [], error: undefined }
  } catch (error) {
    return { available: false, infos: [], error: error?.message ?? String(error) }
  }
}

/** 启停一个插件行。返回管理器的 ChangeResult（可能带 restart-required / overridden）。 */
export async function setPluginEnabled(ctx, entryId, enabled) {
  const manager = ctx.get?.('pluginManager')
  if (manager === undefined || typeof manager.setPluginEnabled !== 'function') {
    throw Object.assign(new Error('pluginManager 服务不可见，无法启停插件'), { status: 503 })
  }
  return manager.setPluginEnabled(entryId, enabled)
}

/**
 * 把插件级 skill 按 provider 分组，并附上对应插件行。
 * @returns {{provider: string, entryId?: string, moduleName?: string, enabled?: boolean, readOnlyReason?: string, skills: unknown[]}[]}
 */
export function groupSkillsByPlugin(skills, infos, overrides = {}) {
  const groups = new Map()
  for (const skill of skills) {
    const key = skill.provider ?? '未知来源'
    const bucket = groups.get(key) ?? { provider: key, skills: [] }
    bucket.skills.push(skill)
    groups.set(key, bucket)
  }
  return [...groups.values()]
    .map((group) => {
      const info = matchPlugin(group.provider, infos, overrides)
      return {
        ...group,
        entryId: info?.entryId,
        moduleName: info?.moduleName,
        enabled: info?.enabled,
        readOnlyReason: info?.readOnlyReason,
      }
    })
    .sort((a, b) => a.provider.localeCompare(b.provider))
}
