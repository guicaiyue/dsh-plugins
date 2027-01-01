import type { AgentSaveResult, AgentSource, AgentDefinition, AgentPreview, AgentRef } from '../../shared/agents/types.ts'
import { validateAgentDefinition } from '../../shared/agents/validation.ts'
import type { ContextDomainsStore } from '../store.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import type { AgentDirectory } from './access.ts'
import { agentDigest, readAgentCatalog, validateRoute } from './catalog.ts'
import { AGENT_COMPILER_VERSION, compactionEnabled, compileAgent, stablePresetIdOf, type CompileDependency } from './compiler.ts'
import { AgentError } from './errors.ts'
import { nativePresets } from './native.ts'
import { resolveWorkspaceId } from './targets.ts'
import { workspaceEntries, type WorkspaceRegistryLike } from './workspace-dir.ts'
import { rebindBlankSessions } from './rebind.ts'
import type { AgentRegistry } from './registry.ts'
import { assertRevision, readEntry, type AgentProfile, type AgentStore, type StoredAgent, type StoredVersion } from './store.ts'

export function getDependency(profile: AgentProfile, registry: AgentRegistry, ref: AgentRef): CompileDependency | undefined {
  const entry = profile.entries.find((item) => item.id === ref.id)
  const snapshot = entry?.current
  if (!snapshot || snapshot.version !== ref.version) return undefined
  return {
    ref, presetId: snapshot.presetId, digest: snapshot.digest, definition: snapshot.definition,
    ready: registry.status(snapshot.presetId) === 'ready',
  }
}

export function createAgentMutations(
  ctx: HostCtx,
  state: ContextDomainsStore,
  store: AgentStore,
  profile: string,
  registry: AgentRegistry,
) {
  async function plan(definition: unknown, data: AgentProfile, directory?: AgentDirectory) {
    const owned = new Set(data.entries.map((item) => stablePresetIdOf(item.id)))
    const input = validateAgentDefinition(definition).definition
    const route = input?.model.mode === 'fixed' ? input.model : undefined
    const stable = await readAgentCatalog(ctx, state.document(), owned, undefined, false, route, Boolean(input?.plugins?.length))
    const visible = directory ? await readAgentCatalog(ctx, state.document(), owned, directory, true, route) : stable
    const dependencies: CompileDependency[] = []
    for (const entry of data.entries) {
      if (entry.current) {
        const dep = getDependency(data, registry, { id: entry.id, version: entry.current.version })
        if (dep) dependencies.push(dep)
      }
    }
    const compiled = compileAgent(definition, visible.view, dependencies, stable.build.options, undefined, stable.build.modules)
    if (compiled.definition?.workspaceIds?.length) {
      const entries = workspaceEntries(serviceOf<WorkspaceRegistryLike>(ctx, 'workspaceRegistry'))
      if (entries === undefined) {
        compiled.diagnostics.push({
          severity: 'warning', path: 'workspaceIds', code: 'workspace-list-unavailable',
          message: '宿主工作区列表暂不可读，无法核对绑定的工作区是否仍存在。',
        })
      } else {
        const known = new Set(entries.map((entry) => entry.id))
        const missing = compiled.definition.workspaceIds.filter((id) => !known.has(id))
        if (missing.length > 0) {
          compiled.diagnostics.push({
            severity: 'warning', path: 'workspaceIds', code: 'workspace-missing',
            message: `绑定的工作区已不在宿主列表中：${missing.join('、')}`,
          })
        }
      }
    }
    if (compiled.definition?.model.mode === 'fixed' && !compiled.diagnostics.some((item) => item.path === 'model' && item.severity === 'error')) {
      try {
        await validateRoute(ctx, compiled.definition.model)
      } catch {
        compiled.diagnostics.push({ severity: 'error', path: 'model', code: 'unsupported-model', message: '宿主无法解析所选模型路由。' })
      }
    }
    const previousEntry = data.entries.find((entry) => entry.id === compiled.definition?.id)
    const previous = previousEntry?.definition
    if (previous && compiled.definition) {
      const previousDefinition = previous
      const next = compiled.definition
      compiled.diff = (Object.keys(next) as (keyof AgentDefinition)[])
        .filter((path) => JSON.stringify(previousDefinition[path]) !== JSON.stringify(next[path]))
        .map((path) => ({ path, previous: previousDefinition[path], value: next[path] }))
    }
    const usedDependencies = compiled.dependencies.map((ref) => getDependency(data, registry, ref))
    const digest = agentDigest({
      compiler: AGENT_COMPILER_VERSION, definition: compiled.definition,
      capabilities: stable.view.capabilities,
      tools: stable.view.tools.filter(({ name }) => compiled.definition?.tools.includes(name))
        .map(({ name, available, source, control }) => [name, available, source, control]),
      models: compiled.definition?.model.mode === 'fixed' ? stable.view.models : [],
      defaults: compiled.definition?.model.mode === 'inherit' ? stable.view.defaultModel : null,
      plugins: stable.view.plugins?.filter(({ entryId }) => compiled.definition?.plugins?.some((plugin) => plugin.entryId === entryId))
        .map(({ entryId, moduleName, status }) => [entryId, moduleName, status]),
      modules: [...stable.build.modules].sort(),
      platform: stable.build.options.platformTool, compaction: stable.build.options.compaction,
      packaged: stable.build.options.packagedSkillDir !== undefined,
      dependencies: usedDependencies.map((dep) => dep ? [dep.ref, dep.digest, dep.ready] : null),
      previous: previousEntry?.activeVersion ?? null,
      sourceSkillPresets: compiled.definition?.skills.mode === 'pick' && compiled.definition.skills.source
        ? stable.view.skillPresets.filter((item) => item.id === (compiled.definition?.skills.mode === 'pick' && compiled.definition.skills.source?.id))
        : [],
    })
    const { definition: normalized, ...report } = compiled
    const preview: AgentPreview = { ...report, digest }
    return { preview, stable, normalized, usedDependencies }
  }

  async function preview(definition: unknown, directory?: AgentDirectory): Promise<AgentPreview> {
    return (await plan(definition, await store.view(profile), directory)).preview
  }

  function assertUnpinned(data: AgentProfile, id: string) {
    if (data.entries.some((row) => row.current?.dependencies.some((ref) => ref.id === id))) {
      throw new AgentError(409, 'agent-in-use', '请先解除主 Preset 中对此 Preset 的固定委派。')
    }
  }

  async function save(input: unknown, expectedRevision: number, source: AgentSource): Promise<AgentSaveResult> {
    if (source !== 'human') throw new AgentError(403, 'owner-required', '仅宿主所有者可以保存 Preset。')
    const { definition, diagnostics } = validateAgentDefinition(input)
    if (!definition) throw new AgentError(400, 'bad-request', diagnostics[0]?.message ?? 'Preset 配置结构无效。')
    const { id } = definition
    const { preview: reviewed, stable, normalized, usedDependencies } = await plan(input, await store.view(profile))
    const issue = reviewed.diagnostics.find((row) => row.severity === 'error')
    if (!normalized || issue) throw new AgentError(422, 'invalid-agent-definition', issue?.message ?? 'Preset 配置无效。')
    if (!nativePresets(ctx)?.register) throw new AgentError(503, 'host-unavailable', 'DSH Preset 注册服务暂不可用。')
    const { entry, current } = await store.mutate(profile, async (data, rollback) => {
      const existing = data.entries.find((item) => item.id === id)
      if (existing) assertRevision(existing, expectedRevision)
      else if (expectedRevision !== 0) throw new AgentError(409, 'revision-conflict', '此 Preset 已变更。')
      assertUnpinned(data, id)
      for (const dep of usedDependencies) {
        const next = dep && getDependency(data, registry, dep.ref)
        if (!dep || !next?.ready || next.digest !== dep.digest) throw new AgentError(409, 'stale-preview', '子 Preset 已变化，请重新读取。')
      }
      const guide = usedDependencies.flatMap((dep) => dep ? [
        `${dep.presetId}: ${dep.definition.name}. ${dep.definition.description}`.replace(/[{}]/g, ''),
      ] : [])
      const inheritedTools = normalized.tools.filter((name) =>
        stable.view.tools.some((option) => option.name === name && option.control === 'allow')).sort()
      const updatedAt = new Date().toISOString()
      const current: StoredVersion = {
        version: (existing?.activeVersion ?? data.revisionFloor ?? 0) + 1, presetId: stablePresetIdOf(id), definition: normalized,
        dependencies: reviewed.dependencies, digest: reviewed.digest, createdAt: updatedAt, source,
        compilerVersion: AGENT_COMPILER_VERSION, hostVersion: stable.view.capabilities.hostVersion,
        compaction: compactionEnabled(normalized, stable.build.options.compaction),
        ...(inheritedTools.length ? { inheritedTools } : {}),
        ...(guide.length ? { delegationGuide: `Available child roles:\n${guide.join('\n')}` } : {}),
      }
      const entry: StoredAgent = {
        ...existing, id, revision: (existing?.revision ?? data.revisionFloor ?? 0) + 1, definition: normalized,
        current, activeVersion: current.version, source, updatedAt,
      }
      if (existing) data.entries[data.entries.indexOf(existing)] = entry
      else data.entries.push(entry)
      const undo = registry.rollbackFor(current.presetId)
      await registry.replace(current)
      rollback(undo)
      return { entry, current }
    })
    const rebound = await rebindBlankSessions(ctx, entry, current).catch(() => 0)
    return {
      id, revision: entry.revision, definition: normalized, diagnostics: reviewed.diagnostics,
      version: current.version, presetId: current.presetId, status: 'ready', rebound,
    }
  }

  async function remove(id: string, expectedRevision: number) {
    const matches = await store.mutate(profile, async (data, rollback) => {
      const entry = readEntry(data, id)
      assertRevision(entry, expectedRevision)
      assertUnpinned(data, id)
      data.revisionFloor = Math.max(data.revisionFloor ?? 0, entry.revision, entry.activeVersion ?? 0)
      data.entries = data.entries.filter((item) => item !== entry)
      const hostId = stablePresetIdOf(id)
      const undo = registry.rollbackFor(hostId)
      await registry.release(hostId)
      rollback(undo)
      const remaining = new Set(data.entries.map((row) => stablePresetIdOf(row.id)))
      return (target: string) => resolveWorkspaceId(target, (key) => key === hostId || remaining.has(key)) === hostId
    })
    // Shared workspace preferences are a separate document. Only clear still-matching values.
    try {
      if (Object.values(state.document().workspacePresets).some(matches)) {
        await state.mutate((doc) => {
          for (const [key, target] of Object.entries(doc.workspacePresets)) {
            if (matches(target)) delete doc.workspacePresets[key]
          }
        }, 'workspace-preset')
      }
    } catch {
      ctx.logger?.warn?.('[context-domains] Preset 已删除，但工作区默认设置未清除。')
    }
    return { id, deleted: true }
  }

  return { preview, save, remove }
}
