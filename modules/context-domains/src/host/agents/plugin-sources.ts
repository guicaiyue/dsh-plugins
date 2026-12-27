import {
  pluginSkillEntry, pluginToolEntry, selectablePluginSkill, selectablePluginTool,
} from '../../shared/agents/plugin-sources.ts'
import type { AgentCatalog, AgentDefinition, AgentDiagnostic, AgentPluginOption } from '../../shared/agents/types.ts'
import { PLUGIN_ENTRY_ID } from '../../shared/agents/validation.ts'
import type { PluginInfo } from '../plugins.ts'

const MODULE_NAME = /^(?:@[a-z\d_-][a-z\d._-]*\/)?[a-z\d_-][a-z\d._-]*(?:\/[a-z\d_-][a-z\d._-]*)*$/i

export function presetPluginOptions(
  infos: PluginInfo[],
  skills: AgentCatalog['skills'],
  tools: AgentCatalog['tools'],
  skillPick: boolean,
): AgentPluginOption[] {
  const eligible = new Set([
    ...(skillPick ? skills.filter(selectablePluginSkill).map(pluginSkillEntry) : []),
    ...tools.filter(selectablePluginTool).map(pluginToolEntry),
  ])
  const rows = new Map<string, AgentPluginOption>()
  for (const info of infos) {
    const entryId = info?.entryId
    const moduleName = info?.moduleName
    if (typeof entryId !== 'string' || entryId.length > 160 || !PLUGIN_ENTRY_ID.test(entryId) ||
      typeof moduleName !== 'string' || moduleName.length > 256 || !MODULE_NAME.test(moduleName)) continue
    const status = info.enabled === true ? 'enabled' : info.enabled === false ? 'disabled' : 'unknown'
    const selectable = status === 'enabled' && eligible.has(entryId)
    rows.set(entryId, {
      entryId, moduleName, status, selectable,
      ...(selectable ? {} : { reason: status === 'disabled' ? '当前 Profile 已停用此行。'
        : status === 'unknown' ? '宿主尚未确认此行状态。' : '当前目录中没有可由 Preset 装配的关联技能或工具。' }),
    })
  }
  return [...rows.values()].sort((a, b) => a.moduleName.localeCompare(b.moduleName) || a.entryId.localeCompare(b.entryId))
}

export function verifyPluginSelections(
  definition: AgentDefinition,
  catalog: AgentCatalog,
  report: (severity: AgentDiagnostic['severity'], path: string, code: string, message: string) => void,
): void {
  const selections = definition.plugins ?? []
  if (selections.length === 0) return
  const keep = definition.skills.mode === 'pick' ? definition.skills.keep : []
  for (const { entryId, enabled, skills, tools } of selections) {
    const source = catalog.plugins?.find((item) => item.entryId === entryId)
    if (enabled && source?.status !== 'enabled') {
      report('error', 'plugins', 'plugin-source-unavailable', `插件来源 ${entryId} 当前不可用。请重新读取目录或取消此来源。`)
    }
    if (enabled && definition.skills.mode === 'all') {
      report('error', 'skills', 'plugin-skill-pick-required', '使用插件来源时，请用明确的技能名单或关闭技能。')
    }
    for (const name of tools.filter((item) => definition.tools.includes(item))) {
      const match = catalog.tools.find((tool) => tool.name === name)
      if (!enabled || !match || pluginToolEntry(match) !== entryId || !selectablePluginTool(match)) {
        report('error', 'tools', 'plugin-tool-source-changed', `无法从所选插件来源确认工具 ${name}（${entryId}）。`)
      }
    }
    for (const name of skills.filter((item) => keep.includes(item))) {
      if (!enabled || !catalog.skills.some((skill) =>
        skill.name === name && pluginSkillEntry(skill) === entryId && selectablePluginSkill(skill))) {
        report('error', 'skills', 'plugin-skill-source-changed', `无法从所选插件来源确认技能 ${name}（${entryId}）。`)
      }
    }
  }
  for (const tool of catalog.tools.filter((item) => definition.tools.includes(item.name))) {
    const source = selections.find((item) => item.entryId === pluginToolEntry(tool))
    if (source && (!source.enabled || !source.tools.includes(tool.name))) {
      report('error', 'tools', 'plugin-tool-not-selected', `插件来源未选用工具 ${tool.name}。`)
    }
  }
  for (const skill of catalog.skills.filter((item) => keep.includes(item.name))) {
    const source = selections.find((item) => item.entryId === pluginSkillEntry(skill))
    if (source && (!source.enabled || !source.skills.includes(skill.name))) {
      report('error', 'skills', 'plugin-skill-not-selected', `插件来源未选用技能 ${skill.name}。`)
    }
  }
}
