import { withoutDelegation } from '../../shared/agents/delegation-tools.ts'
import {
  pluginSkillEntry, pluginToolEntry, selectablePluginSkill, selectablePluginTool,
} from '../../shared/agents/plugin-sources.ts'
import type {
  AgentCatalog, AgentDefinition, AgentPluginSelection, AgentSkills,
} from '../../shared/agents/types.ts'

const sorted = (values: Iterable<string>): string[] => [...new Set(values)].sort()

export function pluginIncluded(definition: AgentDefinition, entryId: string | undefined, selected: boolean): boolean {
  if (!entryId || definition.plugins === undefined || selected) return true
  return definition.plugins.some((source) => source.entryId === entryId && source.enabled)
}

export function replacePluginSelections(
  definition: AgentDefinition,
  plugins: AgentPluginSelection[] | undefined,
  catalog: AgentCatalog | null,
): Partial<AgentDefinition> {
  const current = definition.plugins ?? []
  const tools = new Set(definition.tools)
  const keep = new Set(definition.skills.mode === 'pick' ? definition.skills.keep : [])
  const update = (field: 'skills' | 'tools', selected: Set<string>) => {
    for (const source of current.filter((row) => row.enabled)) {
      for (const name of source[field]) selected.delete(name)
    }
    for (const source of (plugins ?? []).filter((row) => row.enabled)) {
      const known = field === 'skills'
        ? catalog?.skills.filter((row) => pluginSkillEntry(row) === source.entryId).map((row) => row.name)
        : catalog?.tools.filter((row) => pluginToolEntry(row) === source.entryId).map((row) => row.name)
      for (const name of known ?? []) selected.delete(name)
      for (const name of source[field]) selected.add(name)
    }
  }
  update('tools', tools)
  update('skills', keep)
  const skills: AgentSkills = definition.skills.mode === 'pick'
    ? { ...definition.skills, keep: sorted(keep) }
    : keep.size > 0 ? { mode: 'pick', keep: sorted(keep) } : definition.skills
  return { plugins, tools: sorted(tools), skills }
}

export function togglePlugin(
  definition: AgentDefinition, catalog: AgentCatalog | null, entryId: string, enabled: boolean,
): Partial<AgentDefinition> {
  const current = definition.plugins ?? []
  const saved = current.find((row) => row.entryId === entryId)
  const source: AgentPluginSelection = saved ? { ...saved, enabled } : {
    entryId, enabled,
    skills: catalog?.capabilities.skillPick ? sorted(catalog.skills.filter((row) =>
      pluginSkillEntry(row) === entryId && selectablePluginSkill(row)).map((row) => row.name)) : [],
    tools: sorted((catalog?.tools ?? []).filter((row) =>
      pluginToolEntry(row) === entryId && selectablePluginTool(row)).map((row) => row.name)),
  }
  return replacePluginSelections(definition, [...current.filter((row) => row.entryId !== entryId), source]
    .sort((a, b) => a.entryId.localeCompare(b.entryId)), catalog)
}

export function withAbilitySelections(
  definition: AgentDefinition, catalog: AgentCatalog | null, patch: Partial<AgentDefinition>,
): Partial<AgentDefinition> {
  if (patch.delegation?.mode === 'off') patch = { ...patch, ...withoutDelegation(patch.tools ?? definition.tools) }
  if (!definition.plugins?.length) return patch
  const skills = patch.skills?.mode === 'pick' ? patch.skills.keep : []
  const update = (previous: string[], selected: string[], known: string[]) =>
    sorted(selected.filter((name) => previous.includes(name) || known.includes(name)))
  return {
    ...patch,
    plugins: definition.plugins.map((source) => !source.enabled ? source : {
      ...source,
      ...(patch.skills ? { skills: update(source.skills, skills, (catalog?.skills ?? [])
        .filter((row) => pluginSkillEntry(row) === source.entryId).map((row) => row.name)) } : {}),
      ...(patch.tools ? { tools: update(source.tools, patch.tools, (catalog?.tools ?? [])
        .filter((row) => pluginToolEntry(row) === source.entryId).map((row) => row.name)) } : {}),
    }),
  }
}
