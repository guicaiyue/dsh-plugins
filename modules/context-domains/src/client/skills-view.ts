/**
 * 「技能」页的纯派生逻辑（搬自旧包 `client.js` 的 `SkillsPage` 派生段）。
 *
 * 为什么单独一个文件：页面里原来把「目录 → 要显示哪些行 / 计数 / 当前筛选下可见几条」
 * 混在组件体里（80 行），拆出来后一能单测（`test/context-domains.client.test.mjs` 直接断言
 * 计数与过滤），二能让 `SkillsPage.tsx` 只留状态与布局。口径与旧包逐字一致：
 *   - 已关闭的插件行：组还在时由组上的「待重启」标记表达，组消失时才单独留一行；
 *   - `presetOrphans` 只收孤儿（`orphan === true`），并且跟着搜索词过滤；
 *   - 「项目级」计数用的是**过滤后**的项目 skill 条数（与旧的 `visible` 同口径）。
 */

import type {
  Catalog,
  DisabledPluginRow,
  DisabledSkillRow,
  PluginGroup,
  PresetSkillRow,
  ProjectGroup,
  SkillEntry,
} from './kit/types.ts'
import { skillsKit } from './skills-kit.ts'
import type { LevelFilter } from './kit/types.ts'

/** 用户级的一行（已启用来自目录，已关闭来自 `disabledSkills`）。 */
export interface UserRow {
  readonly key: string
  readonly name: string
  readonly root: string
  readonly enabled: boolean
  readonly orphan?: boolean | undefined
}

/** 页面要显示的全部派生值。 */
export interface SkillsView {
  readonly data: Catalog
  readonly query: string
  readonly keywords: string
  readonly matchName: (name: unknown) => boolean
  readonly counts: Readonly<Record<string, number>>
  readonly userRows: readonly UserRow[]
  readonly userDisabled: readonly DisabledSkillRow[]
  readonly presetSkills: readonly SkillEntry[]
  readonly presetOrphans: readonly PresetSkillRow[]
  readonly pluginGroups: readonly PluginGroup[]
  readonly projects: readonly ProjectGroup[]
  readonly disabledPlugins: readonly DisabledPluginRow[]
  readonly shownPlugins: readonly PluginGroup[]
  readonly shownDisabledPlugins: readonly DisabledPluginRow[]
  readonly shownPresets: readonly SkillEntry[]
  readonly presetRowCount: number
  readonly hiddenPresetCount: number
  readonly shownProjects: readonly ProjectGroup[]
  readonly projectSkillCount: number
  readonly total: number
  readonly visible: number
  /** 某个级别筛选器上的条数（旧包 `chips` 里的 `n`）。 */
  readonly chipCount: (id: LevelFilter) => number
}

/** 从目录 + 搜索词 + 级别筛选算出页面要显示的东西（不抛错：缺字段按空处理）。 */
export function deriveSkillsView(catalog: Catalog | null, query: string, level: LevelFilter): SkillsView {
  const kit = skillsKit()
  const data: Catalog = catalog ?? kit.EMPTY_CATALOG
  const counts: Readonly<Record<string, number>> = data.skillsByLevel ?? kit.EMPTY_CATALOG.skillsByLevel ?? {}
  const keywords = query.trim().toLowerCase()
  const matchName = (name: unknown): boolean =>
    keywords === '' || String(name ?? '').toLowerCase().includes(keywords)
  const skills: readonly SkillEntry[] = data.skills ?? []

  const userEnabled = skills.filter((skill) => skill.level === 'user')
  const userDisabled: readonly DisabledSkillRow[] = data.disabledSkills ?? []
  const presetSkills = skills.filter((skill) => skill.level === 'preset')
  const presetOrphans = (data.hiddenPresetSkills ?? [])
    .filter((row) => row.orphan === true)
    .filter((row) => matchName(row.name))
  const pluginGroups: readonly PluginGroup[] = data.pluginGroups ?? []
  const projects: readonly ProjectGroup[] = data.projects ?? []
  const groupProviders = new Set(pluginGroups.map((group) => group.provider))
  const disabledPlugins = (data.disabledPlugins ?? []).filter(
    (row) => row.pending !== true || !groupProviders.has(row.provider),
  )

  const userRows: UserRow[] = [
    ...userEnabled
      .filter((skill) => matchName(skill.name))
      .map((skill) => ({
        key: `u:${skill.root ?? 'dsh'}:${skill.name}`,
        name: skill.name,
        root: skill.root ?? 'dsh',
        enabled: true,
      })),
    ...userDisabled
      .filter((row) => matchName(row.name))
      .map((row) => ({
        key: `u:${row.root}:${row.name}`,
        name: row.name,
        root: row.root,
        enabled: false,
        orphan: row.orphan,
      })),
  ]
  const matchPlugin = (row: { provider: string; entryId?: string | undefined; moduleName?: string | undefined }) =>
    matchName(row.provider) || matchName(row.entryId) || matchName(row.moduleName)
  const shownPlugins = pluginGroups.filter(
    (group) => matchPlugin(group) || group.skills.some((skill) => matchName(skill.name)),
  )
  const shownDisabledPlugins = disabledPlugins.filter(matchPlugin)
  const shownPresets = presetSkills.filter((skill) => matchName(skill.name))
  const presetRowCount = shownPresets.length + presetOrphans.length
  const hiddenPresetCount = presetSkills.filter((skill) => skill.hidden === true).length
  const shownProjects = projects.filter(
    (project) => matchName(project.root) || project.skills.some((skill) => matchName(skill.name)),
  )
  const projectSkillCount = shownProjects.reduce((total, project) => total + project.skills.length, 0)

  const pluginCount = shownPlugins.length + shownDisabledPlugins.length
  const total = userRows.length + pluginCount + presetRowCount + projectSkillCount
  const visible =
    level === 'all'
      ? total
      : level === 'user'
        ? userRows.length
        : level === 'plugin'
          ? pluginCount
          : level === 'preset'
            ? presetRowCount
            : projectSkillCount

  const chipCount = (id: LevelFilter): number => {
    if (id === 'all') {
      return kit.levelCount(counts, 'user') + kit.levelCount(counts, 'plugin') + kit.levelCount(counts, 'preset') + projectSkillCount
    }
    if (id === 'plugin') return kit.levelCount(counts, 'plugin')
    if (id === 'project') return projectSkillCount
    return kit.levelCount(counts, id)
  }

  return {
    data,
    query,
    keywords,
    matchName,
    counts,
    userRows,
    userDisabled,
    presetSkills,
    presetOrphans,
    pluginGroups,
    projects,
    disabledPlugins,
    shownPlugins,
    shownDisabledPlugins,
    shownPresets,
    presetRowCount,
    hiddenPresetCount,
    shownProjects,
    projectSkillCount,
    total,
    visible,
    chipCount,
  }
}

/** 给某个插件组算「为什么只读」的一句话（旧包 `pluginSection` 里的 `why`）。 */
export function pluginReadOnlyReason(group: PluginGroup): string | undefined {
  if (group.entryId === undefined) return '找不到对应的插件行，无法启停'
  if (group.readOnlyReason !== undefined) return `插件管理器不允许启停：${group.readOnlyReason}`
  return undefined
}
