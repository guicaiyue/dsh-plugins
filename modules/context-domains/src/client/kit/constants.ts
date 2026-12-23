/**
 * 两个页面 + 会话插槽共用的小常量与纯判断（搬自旧包 `client.js` 的「常量」段）。
 *
 * 文案保持中文原样（旧包的 locale 只有插件标题/说明，页面文案从来没走 locale）；
 * 级别的中文名、筛选器、空目录骨架与「标准会话可见」判断都与旧包逐字一致 —— 页面
 * 显示的字串和行为是冻结面。
 */

import type { Catalog, LevelFilter, SkillEntry } from './types.ts'

/** 级别的中文名（旧包同值）。 */
export const LEVEL_LABELS = {
  user: '用户级',
  plugin: '插件级',
  preset: '预设级',
  project: '项目级',
} as const

/** 级别 → 中文名；未知级别原样返回（旧包 `LEVEL_LABELS[level] ?? level`）。 */
export function levelLabel(level: string): string {
  return (LEVEL_LABELS as Readonly<Record<string, string>>)[level] ?? level
}

/** 筛选器（旧包同顺序同文案）。 */
export const LEVEL_FILTERS: ReadonlyArray<readonly [LevelFilter, string]> = [
  ['all', '全部'],
  ['user', '用户'],
  ['plugin', '插件'],
  ['preset', '预设'],
  ['project', '项目'],
]

/** 目录还没到时的空骨架（旧包同形）。 */
export const EMPTY_CATALOG: Catalog = {
  skills: [],
  skillsByLevel: { user: 0, plugin: 0, preset: 0, project: 0 },
  disabledSkills: [],
  disabledPlugins: [],
  hiddenPresetSkills: [],
  skillPresets: [],
  presetMask: null,
  pluginGroups: [],
  plugins: [],
  projects: [],
  hiddenProject: 0,
  compaction: null,
}

/**
 * 该 skill 是否在标准模式会话里可见（`scopes` 为空按可见处理）。
 * 与 Host 侧判定同口径：软隐藏只对「标准会话能看到」的 skill 有意义。
 */
export function isStandardVisible(skill: Pick<SkillEntry, 'scopes'>): boolean {
  const scopes = Array.isArray(skill.scopes) ? skill.scopes : []
  return scopes.length === 0 || scopes.includes('*') || scopes.includes('standard')
}

/** 字符数 → 估算 token（旧包口径：/4 取整；非数字按 0）。 */
export function tokensOf(chars: number | undefined): number {
  return chars !== undefined && Number.isFinite(chars) ? Math.round(chars / 4) : 0
}

/** 取某个级别的计数（缺项按 0）。 */
export function levelCount(counts: Readonly<Record<string, number>> | undefined, level: string): number {
  const value = counts?.[level]
  return typeof value === 'number' ? value : 0
}

/** 预设的保留名单（兼容老数据的 `hidden` 字段）。 */
export function keepOf(preset: { readonly keep?: readonly string[] | undefined; readonly hidden?: readonly string[] | undefined }): readonly string[] {
  if (Array.isArray(preset.keep)) return preset.keep
  if (Array.isArray(preset.hidden)) return preset.hidden
  return []
}
