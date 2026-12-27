import type { AgentSkillOption, AgentToolOption } from './types.ts'

export function pluginToolEntry(tool: AgentToolOption): string | undefined {
  return tool.sourceKind === 'plugin' ? tool.entryId : undefined
}

export function pluginSkillEntry(skill: AgentSkillOption): string | undefined {
  return skill.level === 'plugin' ? skill.entryId : undefined
}

export function selectablePluginSkill(skill: AgentSkillOption): boolean {
  return skill.modelInvocable && !skill.hidden && skill.observedIn?.includes('profile') === true
}

export function selectablePluginTool(tool: AgentToolOption): boolean {
  return tool.available && tool.control === 'allow' && tool.category !== 'derived'
}
