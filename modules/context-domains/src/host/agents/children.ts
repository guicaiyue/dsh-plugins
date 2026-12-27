import type { AgentChildOption, AgentChildTrialParent, AgentRef } from '../../shared/agents/types.ts'
import { PRESET_SUBAGENT_TOOL } from '../../shared/agents/types.ts'
import { isRecord, validVersion } from '../../shared/agents/validation.ts'
import type { HostCtx } from '../types.ts'
import { AgentError } from './errors.ts'
import { nativeAgents, nativePresets, childSpawnBackend, nativeTools, type NativeAgent } from './native.ts'
import type { AgentRegistry } from './registry.ts'
import type { AgentProfile, AgentStore } from './store.ts'

export function createChildDelegation(ctx: HostCtx, store: AgentStore, profile: string, registry: AgentRegistry) {
  const scopes = new Map<NativeAgent, { definition: object; off: () => void }>()
  let stopped = false
  const backend = () => childSpawnBackend(ctx)

  function parentPreset(agent: NativeAgent) {
    const header = agent.session?.header
    if (stopped || !header || header.origin === 'subagent' || header.parentSession != null ||
        (header.delegationDepth !== undefined && header.delegationDepth !== 0)) return undefined
    const presetId = agent.ctx && nativePresets(ctx)?.composedPreset?.(agent.ctx)
    if (!presetId) return undefined
    const owned = registry.find(presetId)
    if (owned) return owned.definition.usage.includes('primary')
      ? { presetId, key: `custom:${owned.definition.id}`, id: owned.definition.id, name: owned.definition.name }
      : undefined
    if (/^hc-.+-v\d+$/.test(presetId)) return undefined
    return { presetId, key: `dsh:${presetId}`, name: presetId }
  }

  function configured(data: AgentProfile): AgentChildOption[] {
    return data.entries.flatMap((row) => {
      const version = row.versions.find((item) => item.version === row.activeVersion)
      const definition = version?.definition
      if (!version || !definition?.childScope || row.archived || !definition.usage.includes('child') ||
          definition.delegation.mode !== 'off' || definition.model.mode !== 'inherit' ||
          registry.status(version.presetId) !== 'ready') return []
      return [{
        id: row.id, version: version.version, presetId: version.presetId, name: definition.name,
        description: definition.description, scope: definition.childScope,
      }]
    })
  }

  function visible(options: AgentChildOption[], parent: { key: string; id?: string }) {
    return options.filter((item) => item.id !== parent.id &&
      (item.scope.mode === 'global' || item.scope.parents.includes(parent.key)))
  }

  function attached(agent: NativeAgent | undefined): boolean {
    if (!agent) return false
    const registration = scopes.get(agent)?.definition
    if (!registration) return false
    const tools = nativeTools(ctx)
    try {
      if (tools?.get?.(PRESET_SUBAGENT_TOOL, agent) === registration) return true
      return tools?.getAll?.(agent).some((entry) => entry.name === 'run_code') === true &&
        tools.registrations?.get(PRESET_SUBAGENT_TOOL, agent) === registration
    } catch { return false }
  }

  function current(agent: NativeAgent) {
    if (nativeAgents(ctx)?.get?.(agent.id) !== agent || !attached(agent)) return undefined
    return parentPreset(agent)
  }

  function observedAvailability() {
    const result = new Map<string, 'available' | 'blocked'>()
    for (const agent of nativeAgents(ctx)?.list?.() ?? []) {
      const parent = parentPreset(agent)
      if (!parent) continue
      if (attached(agent)) result.set(parent.presetId, 'available')
      else if (!result.has(parent.presetId)) result.set(parent.presetId, 'blocked')
    }
    return result
  }

  function modelVisibility(data: AgentProfile, agent?: NativeAgent) {
    const parent = agent && current(agent)
    return new Map(parent && backend()
      ? visible(configured(data), parent).map((item) => [item.id, item.version] as const)
      : [])
  }

  async function execute(agent: NativeAgent, args: unknown, exec: { agent?: NativeAgent; signal: AbortSignal }) {
    if (!exec || exec.agent !== agent) throw new AgentError(403, 'invalid-parent', '需要真实的主会话上下文。')
    const parent = current(agent)
    const native = backend()
    if (!parent || !native) throw new AgentError(403, 'invalid-parent', '当前会话无法委派子 Preset。')
    exec.signal.throwIfAborted()
    if (!isRecord(args)) throw new AgentError(422, 'invalid-delegation', '需要有效的操作参数。')
    const choices = visible(configured(await store.view(profile)), parent)
    if (current(agent)?.presetId !== parent.presetId) throw new AgentError(409, 'parent-changed', '主会话的 Preset 已变化。')
    exec.signal.throwIfAborted()
    if (args.action === 'list') {
      return { choices: choices.map(({ id, name, description, version }) => ({ id, name, description, version })) }
    }
    const target = choices.find((item) => item.id === args.id)
    if (args.action !== 'spawn' || !target) throw new AgentError(403, 'child-not-allowed', '当前主会话无法调用所选子 Preset。')
    if (args.version !== undefined && (!validVersion(args.version) || args.version !== target.version)) {
      throw new AgentError(409, 'child-version-changed', '子 Preset 的启用版本已变化，请重新列出。')
    }
    const prompt = args.prompt
    if (typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt) > 16384 || prompt.includes('\u0000')) {
      throw new AgentError(422, 'invalid-delegation', '请提供不超过 16 KiB 的任务文字。')
    }
    const version = registry.find(target.presetId)
    if (!version) throw new AgentError(409, 'child-unavailable', '子 Preset 当前不可用。')
    await registry.requireReady(version)
    const refreshed = visible(configured(await store.view(profile)), parent)
    if (current(agent)?.presetId !== parent.presetId || backend()?.provider !== native.provider ||
        !refreshed.some((item) => item.presetId === target.presetId)) {
      throw new AgentError(409, 'delegation-changed', '主会话或子 Preset 的可用范围已变化，请重新列出。')
    }
    exec.signal.throwIfAborted()
    const started = await native.start({
      parent: agent, provider: 'spawn', agentPreset: target.presetId, maxDepth: 1,
      label: target.name, prompt: [{ type: 'text', text: prompt }], signal: exec.signal, delivery: 'parent',
    })
    return { kind: 'activation', name: started.name, childId: started.childId }
  }

  function detach(agent: NativeAgent): void {
    const existing = scopes.get(agent)
    scopes.delete(agent)
    existing?.off()
  }

  function attach(agent: NativeAgent | undefined): void {
    if (!agent) return
    if (!parentPreset(agent)) {
      detach(agent)
      return
    }
    if (!agent.ctx || !backend()) return
    const existing = scopes.get(agent)
    if (existing) {
      if (nativeTools(ctx)?.registrations?.get(PRESET_SUBAGENT_TOOL, agent) === existing.definition || attached(agent)) return
      detach(agent)
    }
    const tools = nativeTools(agent.ctx)
    if (!tools?.register) return
    const definition = {
      name: PRESET_SUBAGENT_TOOL,
      host: 'independent',
      description: 'List custom child Presets available to this conversation, or start one as a fresh subagent. List first to find its id and purpose. Spawn with that id and a self-contained task prompt. The child works in the parent working directory, has independent conversation context, and delivers its result to the parent when finished. End your turn when only waiting remains.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'spawn'] },
          id: { type: 'string', description: 'Child Preset id returned by list. Required for spawn.' },
          version: { type: 'integer', description: 'Require this active version when spawning.' },
          prompt: { type: 'string', description: 'Complete task for the child. Required for spawn.' },
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'string' },
        render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
      },
      async execute(args: unknown, exec: { agent?: NativeAgent; signal: AbortSignal }) {
        return JSON.stringify(await execute(agent, args, exec))
      },
    }
    const off = tools.register(definition)
    scopes.set(agent, { definition, off })
  }

  async function trialParents(child: AgentRef): Promise<AgentChildTrialParent[]> {
    const options = configured(await store.view(profile))
    const result: AgentChildTrialParent[] = []
    for (const agent of nativeAgents(ctx)?.list?.() ?? []) {
      const native = current(agent)
      if (agent.status !== 'idle' || !native || !backend() ||
          !visible(options, native).some((item) => item.id === child.id && item.version === child.version)) continue
      const version = registry.find(native.presetId)
      result.push({
        sessionId: agent.id, presetId: native.presetId, label: native.name,
        ...(version ? { parent: { id: version.definition.id, version: version.version } } : {}),
      })
    }
    return result
  }

  async function trial(parentSessionId: string, child: AgentRef, prompt: string) {
    const parent = (await trialParents(child)).find((item) => item.sessionId === parentSessionId)
    const options = configured(await store.view(profile))
    const selected = options.find((item) => item.id === child.id && item.version === child.version)
    if (!parent || !selected) throw new AgentError(403, 'child-not-allowed', '此父会话当前无法调用所选子 Preset。')
    return {
      status: 'awaiting-parent' as const, parentSessionId, presetId: selected.presetId,
      message: `请调用 ${PRESET_SUBAGENT_TOOL}，用 action=spawn、id=${child.id}、version=${child.version} 委派下列任务，并报告结果。\n\n${prompt}`,
    }
  }

  function clear() {
    for (const agent of scopes.keys()) detach(agent)
  }
  return { attach, detach, attached, backend, configured, visible, modelVisibility, observedAvailability, trialParents, trial, clear, dispose() {
    stopped = true
    clear()
  } }
}
