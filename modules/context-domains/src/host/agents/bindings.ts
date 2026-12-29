import type { HostCtx } from '../types.ts'
import { serviceOf } from '../types.ts'
import { expectedTools } from './compiler.ts'
import { AgentError } from './errors.ts'
import { PRESET_SUBAGENT_TOOL } from '../../shared/agents/types.ts'
import { composedVersion } from './inspect.ts'
import { nativePresets, type NativeAgent } from './native.ts'
import type { AgentRegistry } from './registry.ts'

interface SnapshotContext {
  agent?: NativeAgent
  toolStep?: { declarations: ReadonlyArray<{ name: string }> }
}

type Dispose = () => unknown

function isDispose(value: unknown): value is Dispose {
  return typeof value === 'function'
}

function enforceSnapshot(expected: readonly string[], context: SnapshotContext, dynamicTool: boolean): void {
  if (context.toolStep === undefined) return
  const actual = context.toolStep.declarations.map((item) => item.name)
    .filter((name) => !dynamicTool || name !== PRESET_SUBAGENT_TOOL).sort()
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new AgentError(422, 'unexpected-tool-snapshot',
      '会话的原生工具与此 Preset 配置不一致，已停止该轮次。请在运行检查中核对工具来源。')
  }
}

export function createScopedToolBindings(
  ctx: HostCtx, registry: AgentRegistry, dynamicTool: (agent: NativeAgent | undefined) => boolean,
) {
  const bindings = new Map<string, { agent: NativeAgent; presetId: string; version: number; detach: Dispose }>()
  // Agent-owned resources last as long as a retained preset is in use. The
  // Agent's scope disposes them on release, even after Harness is reloaded.
  function attach(agent: NativeAgent | undefined, legacy: boolean): void {
    const scope = agent?.ctx as HostCtx | undefined
    if (!agent || !scope) return
    const snapshot = composedVersion(ctx, registry, agent)
    if (!snapshot || (!legacy && !snapshot.definition.usage.includes('primary'))) return
    const { presetId } = snapshot
    const old = bindings.get(agent.id)
    if (old?.agent === agent && old.presetId === presetId && old.version === snapshot.version) return
    if (old?.agent === agent) old.detach()
    const tools = serviceOf<{ restrict?(filter: { allow?: string[]; deny?: string[] }): unknown }>(scope, 'tools')
    if (!scope.on || typeof tools?.restrict !== 'function') {
      throw new AgentError(422, 'native-tool-allow-unavailable', '宿主不能绑定此会话的原生工具限制。')
    }
    const allow = expectedTools(snapshot.definition)
    let release: unknown
    let unsubscribe: unknown
    let stopSelection: unknown
    let detached = false
    const detach = () => {
      if (detached) return
      detached = true
      if (isDispose(stopSelection)) stopSelection()
      if (isDispose(unsubscribe)) unsubscribe()
      if (isDispose(release)) release()
    }
    try {
      // The native root's allowlist matches names. An Agent's own registration
      // remains visible while a same-name inherited Profile tool is excluded.
      release = tools.restrict(legacy ? { allow } : { deny: [PRESET_SUBAGENT_TOOL] })
      if (!isDispose(release)) throw new Error('scope did not return a release handle')
      unsubscribe = scope.on('system-prompt/assemble', (_presentation: unknown, context: SnapshotContext, next: () => Promise<unknown>) => {
        if (context.agent === agent && nativePresets(scope)?.composedPreset?.(agent.ctx) === presetId) {
          if (legacy) enforceSnapshot(allow, context, dynamicTool(agent))
          else if (context.toolStep?.declarations.some((item) => item.name === PRESET_SUBAGENT_TOOL) && !dynamicTool(agent)) {
            throw new AgentError(422, 'unexpected-tool-snapshot', '子 Preset 工具与当前会话的实际注册来源不一致。')
          }
        }
        return next()
      })
      stopSelection = scope.on('session/event', (session: unknown, event?: { type?: string; data?: { agentPreset?: string } }) => {
        if (session === agent.session && event?.type === 'agent-preset/selected' && event.data?.agentPreset !== presetId) detach()
      })
      if (!isDispose(unsubscribe) || !isDispose(stopSelection)) throw new Error('scope did not return a subscription handle')
      bindings.set(agent.id, { agent, presetId, version: snapshot.version, detach })
    } catch {
      detach()
      throw new AgentError(422, 'native-tool-allow-unavailable', '宿主未能绑定此会话的原生工具限制。')
    }
  }

  function check(context: SnapshotContext): void {
    const snapshot = composedVersion(ctx, registry, context.agent)
    if (snapshot) enforceSnapshot(expectedTools(snapshot.definition), context, dynamicTool(context.agent))
  }

  return {
    attach, check,
    detach(id: string) { bindings.delete(id) },
    clear() { bindings.clear() },
  }
}
