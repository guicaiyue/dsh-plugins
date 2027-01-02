import { newAgentDefinition, type AgentDefinition, type AgentDetail, type AgentDiagnostic, type AgentListItem } from '../../shared/agents/types.ts'
import { AGENT_ID, validateAgentDefinition } from '../../shared/agents/validation.ts'
import { withoutDelegation } from '../../shared/agents/delegation-tools.ts'
import type { HostCtx } from '../types.ts'
import { baseNativeTools, NATIVE_PACKAGE } from './compiler.ts'
import { AgentError } from './errors.ts'
import { nativePresets } from './native.ts'
import type { AgentRegistry } from './registry.ts'
import { readEntry, type AgentStore, type StoredAgent } from './store.ts'

function listItem(entry: StoredAgent, registry: AgentRegistry): AgentListItem {
  const active = entry.current
  const { definition } = entry
  return {
    id: entry.id, name: definition.name, description: definition.description, usage: definition.usage, revision: entry.revision,
    activeVersion: entry.activeVersion,
    source: entry.source, updatedAt: entry.updatedAt,
    status: active ? registry.status(active.presetId) : 'unavailable',
    model: definition.model, tools: definition.tools, skillsMode: definition.skills.mode,
    skillCount: definition.skills.mode === 'pick' ? definition.skills.keep.length : 0,
    childCount: definition.delegation.mode === 'spawn' ? definition.delegation.children.length : 0,
    activeUsage: active?.definition.usage ?? [],
    ...(definition.workspaceIds?.length ? { workspaceIds: [...definition.workspaceIds] } : {}),
  }
}

export function createAgentDefinitions(ctx: HostCtx, store: AgentStore, profile: string, registry: AgentRegistry) {
  async function list(): Promise<AgentListItem[]> {
    const data = await store.view(profile)
    return data.entries.map((entry) => listItem(entry, registry)).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  }

  async function detail(id: string): Promise<AgentDetail> {
    const data = await store.view(profile)
    const entry = readEntry(data, id)
    const { definition, current } = entry
    const diagnostics = validateAgentDefinition(definition).diagnostics
    if (!current || registry.status(current.presetId) !== 'ready') diagnostics.push({
      severity: 'warning', path: 'host', code: 'registration-unavailable', message: '尚未完成宿主装配，请检查配置并保存。',
    })
    return {
      ...listItem(entry, registry), definition, diagnostics,
      current: current ? {
        version: current.version, presetId: current.presetId, definition,
        dependencies: current.dependencies, digest: current.digest, createdAt: current.createdAt, source: current.source,
        status: registry.status(current.presetId),
      } : null,
      references: data.entries.flatMap(({ current: parent }) => parent?.dependencies.some((child) => child.id === id)
        ? [{ id: parent.definition.id, version: parent.version }] : []),
    }
  }

  async function copyPreset(presetId: string, id: string) {
    const data = await store.view(profile)
    const previous = data.entries.find((entry) => entry.current?.presetId === presetId)?.current
    if (previous) {
      const definition: AgentDefinition = {
        ...structuredClone(previous.definition), id, ...withoutDelegation(previous.definition.tools),
        ...(previous.definition.usage.includes('child') ? { childScope: { mode: 'local', parents: [] } } : {}),
      }
      const diagnostics: AgentDiagnostic[] = previous.dependencies.length === 0 ? [] : [
        { severity: 'info', code: 'import-delegation-skipped', path: 'delegation', message: '请为副本重新确认委派名单。' },
      ]
      return { definition, diagnostics }
    }
    const rows = await nativePresets(ctx)?.compositionInventory?.().catch(() => undefined)
    const preset = rows?.find((row) => row.id === presetId)
    if (!preset) throw new AgentError(404, 'preset-not-found', '没有找到此 DSH Preset。')
    if (!AGENT_ID.test(preset.id) || preset.broken || !preset.rows?.length) {
      throw new AgentError(422, 'import-unavailable', '此 DSH Preset 的宿主组件未验证。')
    }
    const active = new Set(preset.rows.filter((row) => row.enabled === true && row.fiberState === 2).map((row) => row.moduleName))
    const definition = newAgentDefinition()
    definition.id = id
    definition.name = (preset.name ?? preset.id).slice(0, 64)
    definition.description = (preset.description ?? '').slice(0, 500)
    definition.context.instructions = active.has(NATIVE_PACKAGE + 'agent-instructions')
    definition.context.time = active.has(NATIVE_PACKAGE + 'time-context')
    definition.tools = baseNativeTools.filter((row) => (
      !row.writes && row.name !== 'read_image' && active.has(NATIVE_PACKAGE + row.source)
    )).map((row) => row.name)
    if (active.has(NATIVE_PACKAGE + 'skill-filesystem') && active.has(NATIVE_PACKAGE + 'tool-skill')) {
      definition.skills = { mode: 'all' }
    }
    return {
      definition,
      diagnostics: [{
        severity: 'info', code: 'import-supported-rows', path: 'definition',
        message: '已建议宿主组件对应的只读工具、目录指令、时间和技能选项。请检查每个选择并填写自己的主要指令。',
      }],
    }
  }

  return { list, detail, copyPreset }
}
