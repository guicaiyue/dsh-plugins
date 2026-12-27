import type { PresetMasker } from '../preset-hide.ts'
import type { ContextDomainsStore } from '../store.ts'
import type { AgentRef } from '../../shared/agents/types.ts'
import type { AgentLike, HostCtx } from '../types.ts'
import { agentsFile } from '../paths.ts'
import type { AgentDirectory } from './access.ts'
import { createScopedToolBindings } from './bindings.ts'
import { hostProfile, nativeBuild, readAgentCatalog } from './catalog.ts'
import { createAgentDefinitions } from './definitions.ts'
import { composedVersion, createAgentInspector } from './inspect.ts'
import { createAgentLauncher } from './launch.ts'
import type { NativeAgent } from './native.ts'
import { nativeAgents, nativePresets } from './native.ts'
import { createAgentPublisher, recoverAgentPublications } from './publish.ts'
import { createAgentRegistry } from './registry.ts'
import { createAgentRequests, trackAgentLaunch } from './requests.ts'
import { createAgentStore } from './store.ts'
import { registerAgentConfigTool } from './tool.ts'

export function prepareAgentService(ctx: HostCtx, state: ContextDomainsStore, file = agentsFile()) {
  const store = createAgentStore(file)
  const profile = hostProfile(ctx)
  const registry = createAgentRegistry(ctx)
  const definitions = createAgentDefinitions(ctx, store, profile, registry)
  const publisher = createAgentPublisher(ctx, state, store, profile, registry)
  const launcher = createAgentLauncher(ctx, store, profile, registry)
  const once = createAgentRequests()

  const catalog = async (directory?: AgentDirectory) => {
    const data = await store.view(profile)
    return (await readAgentCatalog(ctx, state.document(), new Set(data.entries
      .flatMap((row) => row.versions.map((version) => version.presetId))), directory)).view
  }

  const managedKeep = (agent: AgentLike | undefined): readonly string[] | undefined => {
    const skills = composedVersion(ctx, registry, agent as NativeAgent | undefined)?.definition.skills
    return skills?.mode === 'pick' ? skills.keep : undefined
  }

  function start(masker: PresetMasker) {
    const inspector = createAgentInspector(ctx, registry, store, profile, state, masker)
    const launch = (request: string, target: AgentRef, dir: AgentDirectory) =>
      trackAgentLaunch(store, profile, request, { target, dir }, () => launcher.launch(target, dir))
    const service = { ...definitions, ...publisher, ...launcher, launch, ...inspector, catalog, once }
    const recover = async (declaration: HostCtx) => {
      if (!nativePresets(declaration)?.register) return
      const data = await recoverAgentPublications(store, profile).catch(() => store.view(profile))
      await registry.recover(data)
      await masker.attachLive()
    }
    const install = (scoped: HostCtx) => {
      void recover(scoped).catch(() => ctx.logger?.warn?.('[context-domains] 无法读取或恢复 Preset 历史配置。'))
    }
    if (ctx.inject) ctx.inject(['agentPresets'], install)
    else install(ctx)
    const bindings = createScopedToolBindings(ctx, registry)
    const legacyTools = () => nativeBuild(ctx).policy === 'scoped-restrict'
    ctx.effect?.(() => () => {
      bindings.clear()
      registry.dispose()
    }, 'context-domains: Agent versions')

    ctx.on?.('agent/created', ({ agent }: { agent?: NativeAgent }) => {
      if (legacyTools()) bindings.attach(agent)
    })
    ctx.on?.('agent/disposed', ({ agent }: { agent?: NativeAgent }) => {
      if (agent) bindings.detach(agent.id)
    })
    ctx.on?.('agent-preset/selected', (sessionId: unknown) => {
      if (typeof sessionId !== 'string') return
      const agent = nativeAgents(ctx)?.get?.(sessionId)
      if (legacyTools()) {
        try { bindings.attach(agent) } catch { /* frozen snapshot validation guards the next request */ }
      }
      void masker.attach(agent)
    })
    ctx.on?.('system-prompt/assemble', (_presentation: unknown, context: Parameters<typeof bindings.check>[0], next: (() => Promise<unknown>) | undefined) => {
      if (legacyTools()) bindings.check(context)
      return next?.()
    })
    ctx.on?.('agent/pre-step', async ({ agent }: { agent?: NativeAgent }, next: (() => Promise<unknown>) | undefined) => {
      if (!next) return undefined
      if (managedKeep(agent) !== undefined && !await masker.attachManaged(agent)) {
        return { kind: 'reject' }
      }
      return next()
    })
    registerAgentConfigTool(ctx, service)
    return service
  }
  return { start, managedKeep }
}

export type AgentService = ReturnType<ReturnType<typeof prepareAgentService>['start']>

