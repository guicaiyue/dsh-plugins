import {
  installContextLimits,
  listChildPresetContributions,
  onChildPresetContributions,
} from '@dsh-harness/kernel/host'
import { createChildPresetSeeder } from './child-seeds.ts'
import { currentPresets } from './targets.ts'
import type { PresetMasker } from '../preset-hide.ts'
import type { ContextDomainsStore } from '../store.ts'
import type { AgentCatalog, AgentPresetSummary, AgentRef } from '../../shared/agents/types.ts'
import type { AgentLike, HostCtx } from '../types.ts'
import { agentsFile } from '../paths.ts'
import type { AgentDirectory } from './access.ts'
import { createScopedToolBindings } from './bindings.ts'
import { builtinChildAvailability, hostProfile, nativeBuild, readAgentCatalog } from './catalog.ts'
import { createAgentDefinitions } from './definitions.ts'
import { composedVersion, createAgentInspector } from './inspect.ts'
import { createAgentLauncher } from './launch.ts'
import type { NativeAgent } from './native.ts'
import { nativeAgents, nativePresets } from './native.ts'
import { createAgentMutations } from './save.ts'
import { createAgentRegistry } from './registry.ts'
import { createAgentRequests, trackAgentLaunch } from './requests.ts'
import { createAgentStore } from './store.ts'
import { createStepObserver } from './step-observer.ts'
import { readPromptInjections } from './prompt-injections.ts'
import { readPresetSessionSnapshot } from './session-snapshot.ts'
import { readToolInventory } from './tool-inventory.ts'
import { AgentError } from './errors.ts'
import { registerAgentConfigTool } from './tool.ts'
import { createChildDelegation } from './children.ts'
import { createAgentProfileTransfers } from './profiles.ts'
import { createWorkspacePresets } from './workspace-presets.ts'
import { buildModulePresetCards } from './module-cards.ts'

function childAvailability(
  preset: AgentPresetSummary, hostVersion: string, hasBackend: boolean, observed?: 'available' | 'blocked',
): NonNullable<AgentPresetSummary['childPresetAvailability']> {
  if (!hasBackend || preset.status === 'broken') return 'blocked'
  if (observed) return observed
  if (preset.category === 'custom') return 'available'
  if (preset.source === 'builtin') return builtinChildAvailability(hostVersion, preset.id) ?? 'unverified'
  return 'unverified'
}

export function prepareAgentService(ctx: HostCtx, state: ContextDomainsStore, file = agentsFile()) {
  const store = createAgentStore(file)
  const profile = hostProfile(ctx)
  const registry = createAgentRegistry(ctx)
  const definitions = createAgentDefinitions(ctx, store, profile, registry)
  const profiles = createAgentProfileTransfers(ctx, store, profile)
  const mutations = createAgentMutations(ctx, state, store, profile, registry)
  const children = createChildDelegation(ctx, store, profile, registry)
  const launcher = createAgentLauncher(ctx, store, profile, registry, children.attached)
  const once = createAgentRequests()
  const stepObserver = createStepObserver()
  const workspacePresets = createWorkspacePresets(ctx, state, { store, profile, registry })

  const catalog = async (directory?: AgentDirectory, sessionId?: string): Promise<AgentCatalog> => {
    const agent = sessionId ? nativeAgents(ctx)?.get?.(sessionId) : undefined
    if (sessionId && !agent) throw new AgentError(404, 'agent-session-not-found', '找不到运行中的会话。')
    const data = await store.view(profile)
    const versions = currentPresets(data)
    const presetDefinitions = new Map([...versions].map(([id, version]) => [id, version.definition] as const))
    const { view, build } = await readAgentCatalog(
      ctx, state.document(), new Set(versions.keys()), directory, undefined, undefined, undefined, presetDefinitions,
    )
    view.modulePresets = buildModulePresetCards(ctx, data, (presetId) => registry.status(presetId))
    const hasBackend = Boolean(children.backend())
    if (hasBackend) view.dynamicChildren = children.configured(data)
    const observed = children.observedAvailability()
    for (const preset of view.presets) {
      const main = versions.get(preset.id)
      if (main && !main.definition.usage.includes('primary')) continue
      preset.childPresetAvailability = childAvailability(preset, build.hostVersion, hasBackend, observed.get(preset.id))
      const candidates = preset.childPresetAvailability === 'available'
        ? children.visible(view.dynamicChildren ?? [], main
          ? { key: `custom:${main.definition.id}`, id: main.definition.id }
          : { key: `dsh:${preset.id}` }) : []
      const fixed = (main?.dependencies ?? []).flatMap((ref) => {
        const entry = data.entries.find((row) => row.id === ref.id)
        const version = entry?.current?.version === ref.version ? entry.current : undefined
        return version && registry.status(version.presetId) === 'ready'
          ? [{ presetId: version.presetId, name: version.definition.name, version: version.version, scope: 'fixed' as const }] : []
      })
      preset.childPresets = [...new Map([...candidates, ...fixed].map((item) =>
        [item.presetId, {
          presetId: item.presetId, name: item.name, version: item.version,
          scope: item.scope === 'fixed' ? item.scope : item.scope.mode,
        }])).values()]
    }
    if (agent) {
      const current = await readToolInventory(ctx, build, { agent, presets: view.presets, hasOwnedDelegation: children.attached })
      const observed = stepObserver.get(agent)
      view.sessionContext = {
        sessionId: agent.id, tools: current.tools, complete: current.toolInventory.complete,
        contributions: [...current.toolInventory.contributions, ...observed?.contributions ?? []],
        ...(observed ? { step: observed.step } : {}),
      }
    }
    return view
  }

  const managedKeep = (agent: AgentLike | undefined): readonly string[] | undefined => {
    const skills = composedVersion(ctx, registry, agent as NativeAgent | undefined)?.definition.skills
    return skills?.mode === 'pick' ? skills.keep : undefined
  }

  function start(masker: PresetMasker) {
    const inspector = createAgentInspector(ctx, registry, store, profile, state, masker, stepObserver, children.attached)
    const seeder = createChildPresetSeeder({
      view: () => store.view(profile),
      save: (definition, expectedRevision, source) => mutations.save(definition, expectedRevision, source),
      listContributions: () => listChildPresetContributions(ctx),
      warn: (message) => ctx.logger?.warn?.(message),
    })
    const offChildSeeds = onChildPresetContributions(ctx, () => {
      void seeder.run()
    })
    const launch = (request: string, target: AgentRef, dir: AgentDirectory) =>
      trackAgentLaunch(store, profile, request, { target, dir }, () => launcher.launch(target, dir))
    const service = {
      ...definitions, ...profiles, ...mutations, ...launcher, launch, ...inspector, catalog, once,
      workspaces: workspacePresets.describe, setWorkspacePreset: workspacePresets.setWorkspacePreset,
      dynamicTrial: children.trial, trialParents: children.trialParents,
      prompts: (input: { presetId: string; sessionId?: string | undefined }) =>
        readPromptInjections(ctx, input, registry.status(input.presetId) === 'ready' ? registry.find(input.presetId)?.definition : undefined),
      sessionSnapshot: (input: { presetId: string; sessionId?: string | undefined }) =>
        readPresetSessionSnapshot(ctx, input),
    }
    const bindings = createScopedToolBindings(ctx, registry, children.attached)
    const policy = () => nativeBuild(ctx).policy
    const legacyTools = () => policy() === 'scoped-restrict'
    const attach = (agent: NativeAgent | undefined) => {
      const current = policy()
      if (current !== 'unavailable') bindings.attach(agent, current === 'scoped-restrict')
      try { children.attach(agent) } catch {
        ctx.logger?.warn?.('[context-domains] 无法在当前会话注册子 Preset 工具。')
      }
    }
    const attachLive = () => {
      for (const agent of nativeAgents(ctx)?.list?.() ?? []) {
        try { attach(agent) } catch {
          ctx.logger?.warn?.('[context-domains] 无法为现有 Preset 会话补全工具作用域。')
        }
      }
    }
    const recover = async (declaration: HostCtx) => {
      if (!nativePresets(declaration)?.register) return
      await store.recover(profile, registry.recover)
      await masker.attachLive()
      attachLive()
      await seeder.run()
    }
    const install = (scoped: HostCtx) => {
      void recover(scoped).catch(() => ctx.logger?.warn?.('[context-domains] 无法读取或恢复 Preset 配置。'))
    }
    if (ctx.inject) ctx.inject(['agentPresets'], install)
    else install(ctx)
    ctx.effect?.(() => () => {
      offChildSeeds()
      bindings.clear()
      children.dispose()
      registry.dispose()
    }, 'context-domains: Agent presets')

    ctx.on?.('agent/created', ({ agent }: { agent?: NativeAgent }) => {
      workspacePresets.onCreated(agent)
      attach(agent)
    })
    ctx.on?.('agent/disposed', ({ agent }: { agent?: NativeAgent }) => {
      if (agent) {
        bindings.detach(agent.id)
        children.detach(agent)
      }
      stepObserver.clear(agent)
    })
    ctx.on?.('agent-preset/selected', (sessionId: unknown, agentPreset?: unknown) => {
      if (typeof sessionId !== 'string') return
      const agent = nativeAgents(ctx)?.get?.(sessionId)
      stepObserver.clear(agent)
      if (agent) registry.selected(agent)
      try { attach(agent) } catch {
        ctx.logger?.warn?.('[context-domains] 无法在切换后的 Preset 会话绑定工具作用域。')
      }
      void masker.attach(agent)
      workspacePresets.onSelected(sessionId, agentPreset)
    })
    ctx.on?.('subagent/provider-added', attachLive)
    ctx.on?.('subagent/provider-removed', (provider: unknown) => {
      if (provider === 'spawn') children.clear()
    })
    attachLive()
    installContextLimits<NativeAgent>(ctx, (agent) => composedVersion(ctx, registry, agent)?.definition.limits)
    ctx.on?.('system-prompt/assemble', (_presentation: unknown, context: Parameters<typeof bindings.check>[0], next: (() => Promise<unknown>) | undefined) => {
      if (legacyTools()) bindings.check(context)
      stepObserver.capture(context)
      return next?.()
    })
    ctx.on?.('agent/pre-step', async ({ agent }: { agent?: NativeAgent }, next: (() => Promise<unknown>) | undefined) => {
      if (!next) return undefined
      attach(agent)
      if (managedKeep(agent) !== undefined && !await masker.attachManaged(agent)) {
        return { kind: 'reject' }
      }
      const decision = await next()
      stepObserver.record(agent, decision)
      return decision
    }, { prepend: true })
    registerAgentConfigTool(ctx, service, async (agent) => {
      const data = await store.view(profile)
      const visible = children.modelVisibility(data, agent)
      const entries = new Map(data.entries.map((item) => {
        return [item.id, { activeVersion: item.activeVersion, activeScoped: Boolean(item.definition.childScope) }] as const
      }))
      return { visible, entries }
    })
    return service
  }
  return { start, managedKeep }
}

export type AgentService = ReturnType<ReturnType<typeof prepareAgentService>['start']>
