import { newAgentDefinition, type AgentDefinition, type AgentDetail, type AgentDiagnostic, type AgentListItem, type AgentSaveResult, type AgentSource } from '../../shared/agents/types.ts'
import { AGENT_ID, validateAgentDefinition } from '../../shared/agents/validation.ts'
import type { HostCtx } from '../types.ts'
import { agentDigest } from './catalog.ts'
import { baseNativeTools, NATIVE_PACKAGE } from './compiler.ts'
import { AgentError, badAgentRequest } from './errors.ts'
import { nativePresets } from './native.ts'
import type { AgentRegistry } from './registry.ts'
import { assertRevision, readEntry, storedVersion, type AgentStore, type StoredAgent } from './store.ts'

function listItem(entry: StoredAgent, registry: AgentRegistry): AgentListItem {
  const active = entry.versions.find((version) => version.version === entry.activeVersion)
  const { draft } = entry
  return {
    id: entry.id, name: draft.name, description: draft.description, usage: draft.usage, revision: entry.revision,
    activeVersion: entry.activeVersion, nextVersion: entry.nextVersion, archived: entry.archived,
    source: entry.source, updatedAt: entry.updatedAt,
    status: active ? registry.status(active.presetId) : 'draft',
    hasChanges: !active || agentDigest(active.definition) !== agentDigest(draft),
    model: draft.model, tools: draft.tools, skillsMode: draft.skills.mode,
    skillCount: draft.skills.mode === 'pick' ? draft.skills.keep.length : 0,
    childCount: draft.delegation.mode === 'spawn' ? draft.delegation.children.length : 0,
    activeUsage: active?.definition.usage ?? [],
  }
}

export function createAgentDefinitions(ctx: HostCtx, store: AgentStore, profile: string, registry: AgentRegistry) {
  async function list(): Promise<AgentListItem[]> {
    const data = await store.view(profile)
    return data.entries.map((entry) => listItem(entry, registry)).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  }

  async function detail(id: string, version?: number): Promise<AgentDetail> {
    const data = await store.view(profile)
    const entry = readEntry(data, id)
    const draft = version === undefined ? entry.draft : storedVersion(entry, version).definition
    const diagnostics = validateAgentDefinition(draft).diagnostics
    if (entry.failedPublish) diagnostics.push({
      severity: 'warning', path: 'host', code: entry.failedPublish.code,
      message: `v${entry.failedPublish.version} 未能启用，原有版本仍保留。`,
    })
    if (data.pending.some((item) => item.id === id)) diagnostics.push({
      severity: 'info', path: 'host', code: 'pending-publication', message: '有一次启用操作尚未完成。',
    })
    if (entry.activeVersion !== null && registry.status(storedVersion(entry, entry.activeVersion).presetId) !== 'ready') {
      diagnostics.push({
        severity: 'warning', path: 'host', code: 'registration-unavailable', message: '当前版本的宿主装配尚未验证。',
      })
    }
    return {
      ...listItem(entry, registry), draft, diagnostics,
      versions: entry.versions.map((item) => ({
        version: item.version, presetId: item.presetId, definition: item.definition,
        dependencies: item.dependencies, digest: item.digest, createdAt: item.createdAt, source: item.source,
        status: registry.status(item.presetId),
      })),
      references: data.entries.flatMap((parent) => parent.versions
        .filter((item) => item.dependencies.some((child) => child.id === id && (version === undefined || child.version === version)))
        .map((item) => ({ id: parent.id, version: item.version }))),
    }
  }

  async function save(input: unknown, expectedRevision: number, source: AgentSource): Promise<AgentSaveResult> {
    const { definition, diagnostics } = validateAgentDefinition(input)
    if (!definition) throw badAgentRequest(diagnostics.find((row) => row.code === 'invalid-field')?.message ?? 'Preset 配置结构无效。')
    return store.mutate(profile, (data) => {
      const existing = data.entries.find((row) => row.id === definition.id)
      const updatedAt = new Date().toISOString()
      if (existing) {
        assertRevision(data, existing, expectedRevision)
        existing.draft = definition
        existing.revision += 1
        existing.source = source
        existing.updatedAt = updatedAt
        return { id: definition.id, revision: existing.revision, draft: definition, diagnostics }
      }
      if (expectedRevision !== 0) throw new AgentError(409, 'revision-conflict', '此 Preset 草稿已变更。')
      data.entries.push({
        id: definition.id, revision: 1, draft: definition, activeVersion: null, nextVersion: 1,
        versions: [], archived: false, source, updatedAt,
      })
      return { id: definition.id, revision: 1, draft: definition, diagnostics }
    })
  }

  async function change(id: string, expectedRevision: number, action: 'archive' | 'restore' | 'delete', version?: number) {
    await store.mutate(profile, (data) => {
      const entry = readEntry(data, id)
      assertRevision(data, entry, expectedRevision)
      if (action === 'delete') {
        if (entry.versions.length !== 0 || entry.nextVersion !== 1) {
          throw new AgentError(409, 'agent-in-use', '此 Preset 已分配持久版本，历史依赖仍须保留。请使用归档。')
        }
        data.entries = data.entries.filter((item) => item !== entry)
        return
      }
      if (action === 'archive') entry.archived = true
      else if (version === undefined) entry.archived = false
      else {
        entry.draft = structuredClone(storedVersion(entry, version).definition)
        entry.source = 'human'
      }
      entry.revision += 1
      entry.updatedAt = new Date().toISOString()
    })
    return action === 'delete' ? { id, deleted: true } : detail(id)
  }

  async function copyPreset(presetId: string, id: string) {
    const data = await store.view(profile)
    const previous = data.entries.flatMap((entry) => entry.versions).find((item) => item.presetId === presetId)
    if (previous) {
      const definition: AgentDefinition = {
        ...structuredClone(previous.definition), id, delegation: { mode: 'off' },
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

  return { list, detail, save, change, copyPreset }
}
