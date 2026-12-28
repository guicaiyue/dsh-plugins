import { randomUUID } from 'node:crypto'
import type { AgentActivateResult, AgentDefinition, AgentPreview, AgentRef } from '../../shared/agents/types.ts'
import { validateAgentDefinition } from '../../shared/agents/validation.ts'
import type { ContextDomainsStore } from '../store.ts'
import type { HostCtx } from '../types.ts'
import type { AgentDirectory } from './access.ts'
import { agentDigest, readAgentCatalog, validateRoute } from './catalog.ts'
import { AGENT_COMPILER_VERSION, compactionEnabled, compileAgent, presetIdOf, type CompileDependency } from './compiler.ts'
import { AgentError } from './errors.ts'
import { nativePresets } from './native.ts'
import type { AgentRegistry } from './registry.ts'
import { assertRevision, processExited, readEntry, type AgentProfile, type AgentStore, type StoredVersion } from './store.ts'

export function getDependency(profile: AgentProfile, registry: AgentRegistry, ref: AgentRef): CompileDependency | undefined {
  const entry = profile.entries.find((item) => item.id === ref.id)
  const snapshot = entry?.versions.find((item) => item.version === ref.version)
  if (!entry || !snapshot) return undefined
  return {
    ref, presetId: snapshot.presetId, digest: snapshot.digest, definition: snapshot.definition,
    ready: registry.status(snapshot.presetId) === 'ready', archived: entry.archived,
  }
}

export async function recoverAgentPublications(store: AgentStore, profile: string): Promise<AgentProfile> {
  const view = await store.view(profile)
  if (!view.pending.some((item) => processExited(item.pid))) return view
  await store.mutate(profile, (data) => {
    data.pending = data.pending.filter((item) => {
      if (!processExited(item.pid)) return true
      const entry = data.entries.find((row) => row.id === item.id)
      if (entry) {
        entry.failedPublish = { version: item.version.version, code: 'interrupted-publication' }
        entry.revision += 1
      }
      return false
    })
  })
  return store.view(profile)
}

export function createAgentPublisher(
  ctx: HostCtx,
  state: ContextDomainsStore,
  store: AgentStore,
  profile: string,
  registry: AgentRegistry,
) {
  async function plan(definition: unknown, data: AgentProfile, directory?: AgentDirectory) {
    const owned = new Set(data.entries.flatMap((item) => item.versions.map((version) => version.presetId)))
    const input = validateAgentDefinition(definition).definition
    const route = input?.model.mode === 'fixed' ? input.model : undefined
    const stable = await readAgentCatalog(ctx, state.document(), owned, undefined, false, route, Boolean(input?.plugins?.length))
    const visible = directory ? await readAgentCatalog(ctx, state.document(), owned, directory, true, route) : stable
    const dependencies: CompileDependency[] = []
    for (const entry of data.entries) {
      for (const version of entry.versions) {
        const dep = getDependency(data, registry, { id: entry.id, version: version.version })
        if (dep) dependencies.push(dep)
      }
    }
    const compiled = compileAgent(definition, visible.view, dependencies, stable.build.options, undefined, stable.build.modules)
    if (compiled.definition?.model.mode === 'fixed' && !compiled.diagnostics.some((item) => item.path === 'model' && item.severity === 'error')) {
      try {
        await validateRoute(ctx, compiled.definition.model)
      } catch {
        compiled.diagnostics.push({ severity: 'error', path: 'model', code: 'unsupported-model', message: '宿主无法解析所选模型路由。' })
      }
    }
    const previousEntry = data.entries.find((entry) => entry.id === compiled.definition?.id)
    const previous = previousEntry?.versions.find((version) => version.version === previousEntry.activeVersion)?.definition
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
      dependencies: usedDependencies.map((dep) => dep ? [dep.ref, dep.digest, dep.archived, dep.ready] : null),
      previous: [previousEntry?.activeVersion ?? null, previousEntry?.archived ?? false],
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

  async function activate(id: string, expectedRevision: number, digest: string): Promise<AgentActivateResult> {
    const current = await store.view(profile)
    const entry = readEntry(current, id)
    assertRevision(current, entry, expectedRevision)
    if (entry.archived) throw new AgentError(409, 'agent-archived', '请先恢复归档的 Preset。')
    const { preview: reviewed, stable, normalized, usedDependencies } = await plan(entry.draft, current)
    if (reviewed.digest !== digest) throw new AgentError(409, 'stale-preview', '草稿、依赖或宿主能力已变化，请重新预览。')
    if (!normalized || reviewed.diagnostics.some((row) => row.severity === 'error')) {
      throw new AgentError(422, 'invalid-agent-definition', '预览仍有问题，请修复后再启用。')
    }
    const service = nativePresets(ctx)
    if (typeof service?.register !== 'function') throw new AgentError(503, 'host-unavailable', 'DSH Preset 注册服务暂不可用。')
    const timestamp = new Date().toISOString()
    const token = randomUUID()
    const assertDependencies = (data: AgentProfile) => {
      for (const dep of usedDependencies) {
        const next = dep && getDependency(data, registry, dep.ref)
        if (!next || next.archived || !next.ready || next.digest !== dep.digest) {
          throw new AgentError(409, 'stale-preview', '子版本依赖已经变化，请重新预览。')
        }
      }
    }
    const version = await store.mutate(profile, (data): StoredVersion => {
      const fresh = readEntry(data, id)
      assertRevision(data, fresh, expectedRevision)
      assertDependencies(data)
      const number = fresh.nextVersion++
      const guide = usedDependencies.flatMap((dep) => dep ? [
        `${dep.presetId}: ${dep.definition.name}. ${dep.definition.description}`.replace(/[{}]/g, ''),
      ] : [])
      const inheritedTools = normalized.tools.filter((name) =>
        stable.view.tools.some((option) => option.name === name && option.control === 'allow'))
      const snapshot: StoredVersion = {
        version: number, presetId: presetIdOf(id, number), definition: normalized,
        dependencies: reviewed.dependencies, digest, createdAt: timestamp, source: fresh.source,
        compilerVersion: AGENT_COMPILER_VERSION, hostVersion: stable.view.capabilities.hostVersion,
        compaction: compactionEnabled(normalized, stable.build.options.compaction),
        ...(inheritedTools.length > 0 ? { inheritedTools } : {}),
        ...(guide.length > 0 ? { delegationGuide: `Available child roles:\n${guide.join('\n')}` } : {}),
      }
      data.pending.push({ id, token, pid: process.pid, entryRevision: fresh.revision, version: snapshot })
      return snapshot
    })
    try {
      await registry.register(version)
      await registry.requireReady(version)
      return await store.mutate(profile, (data) => {
        const fresh = readEntry(data, id)
        const pending = data.pending.find((row) => row.token === token)
        if (!pending || fresh.revision !== pending.entryRevision) {
          throw new AgentError(409, 'revision-conflict', '启用期间草稿发生变化。')
        }
        assertDependencies(data)
        fresh.versions.push(version)
        fresh.activeVersion = version.version
        fresh.revision += 1
        fresh.updatedAt = timestamp
        delete fresh.failedPublish
        data.pending = data.pending.filter((row) => row.token !== token)
        return { version: version.version, presetId: version.presetId, revision: fresh.revision, status: 'ready' }
      })
    } catch (error) {
      await registry.release(version.presetId).catch(() => undefined)
      await store.mutate(profile, (data) => {
        const fresh = readEntry(data, id)
        if (data.pending.some((row) => row.token === token)) {
          fresh.failedPublish = { version: version.version, code: error instanceof AgentError ? error.code : 'publication-failed' }
          fresh.revision += 1
          data.pending = data.pending.filter((row) => row.token !== token)
        }
      }).catch(() => undefined)
      if (error instanceof AgentError) throw error
      throw new AgentError(422, 'publication-failed', '未能启用此 Preset 版本。')
    }
  }

  return { preview, activate }
}
