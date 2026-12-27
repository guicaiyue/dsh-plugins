import type { HostCtx } from '../types.ts'
import { serviceOf } from '../types.ts'
import { expectedTools } from './compiler.ts'
import { AgentError } from './errors.ts'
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

function enforceSnapshot(expected: readonly string[], context: SnapshotContext): void {
  if (context.toolStep === undefined) return
  const actual = context.toolStep.declarations.map((item) => item.name).sort()
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new AgentError(422, 'unexpected-tool-snapshot',
      '会话的原生工具与此 Preset 版本不一致，已停止该轮次。请在运行检查中核对工具来源。')
  }
}

export function createScopedToolBindings(ctx: HostCtx, registry: AgentRegistry) {
  const bindings = new Map<string, { agent: NativeAgent; presetId: string }>()
  // Agent-owned resources last as long as a retained preset is in use. The
  // Agent's scope disposes them on release, even after Harness is reloaded.
  function attach(agent: NativeAgent | undefined): void {
    const scope = agent?.ctx as HostCtx | undefined
    if (!agent || !scope) return
    const snapshot = composedVersion(ctx, registry, agent)
    if (!snapshot) return
    const { presetId } = snapshot
    const old = bindings.get(agent.id)
    if (old?.agent === agent && old.presetId === presetId) return
    const tools = serviceOf<{ restrict?(filter: { allow: string[] }): unknown }>(scope, 'tools')
    if (!scope.on || typeof tools?.restrict !== 'function') {
      throw new AgentError(422, 'native-tool-allow-unavailable', '宿主不能绑定此会话的原生工具限制。')
    }
    const allow = expectedTools(snapshot.definition)
    let release: unknown
    let unsubscribe: unknown
    let stopSelection: unknown
    const detach = () => {
      if (isDispose(stopSelection)) stopSelection()
      if (isDispose(unsubscribe)) unsubscribe()
      if (isDispose(release)) release()
    }
    try {
      release = tools.restrict({ allow })
      if (!isDispose(release)) throw new Error('scope did not return a release handle')
      unsubscribe = scope.on('system-prompt/assemble', (_presentation: unknown, context: SnapshotContext, next: () => Promise<unknown>) => {
        if (context.agent === agent && nativePresets(scope)?.composedPreset?.(agent.ctx) === presetId) {
          enforceSnapshot(allow, context)
        }
        return next()
      })
      stopSelection = scope.on('session/event', (session: unknown, event?: { type?: string; data?: { agentPreset?: string } }) => {
        if (session === agent.session && event?.type === 'agent-preset/selected' && event.data?.agentPreset !== presetId) detach()
      })
      if (!isDispose(unsubscribe) || !isDispose(stopSelection)) throw new Error('scope did not return a subscription handle')
      bindings.set(agent.id, { agent, presetId })
    } catch {
      detach()
      throw new AgentError(422, 'native-tool-allow-unavailable', '宿主未能绑定此会话的原生工具限制。')
    }
  }

  function check(context: SnapshotContext): void {
    const snapshot = composedVersion(ctx, registry, context.agent)
    if (snapshot) enforceSnapshot(expectedTools(snapshot.definition), context)
  }

  return {
    attach, check,
    detach(id: string) { bindings.delete(id) },
    clear() { bindings.clear() },
  }
}
