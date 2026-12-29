import type { AgentLaunchResult, AgentRef, AgentTrialResult } from '../../shared/agents/types.ts'
import { isRecord } from '../../shared/agents/validation.ts'
import type { HostCtx } from '../types.ts'
import type { AgentDirectory } from './access.ts'
import { PRESET_SUBAGENT_TOOL } from '../../shared/agents/types.ts'
import { validateRoute } from './catalog.ts'
import { expectedTools, stablePresetIdOf } from './compiler.ts'
import { AgentError, unavailableAgentHost } from './errors.ts'
import { composedVersion } from './inspect.ts'
import { nativeAgents, nativeController, nativeTools, stillModel, type NativeAgent } from './native.ts'
import type { AgentRegistry } from './registry.ts'
import { readEntry, storedVersion, type AgentStore, type StoredVersion } from './store.ts'

function partial(sessionId: string, presetId: string, message: string): AgentLaunchResult {
  return {
    sessionId, presetId, status: 'unverified',
    diagnostics: [{ severity: 'warning', path: 'session', code: 'launch-unverified', message }],
  }
}

function possiblePartialId(error: unknown): string | undefined {
  if (!isRecord(error)) return undefined
  const data = error.data ?? error.detail
  return isRecord(data) && typeof data.sessionId === 'string' && /^[a-zA-Z0-9._-]{1,160}$/.test(data.sessionId)
    ? data.sessionId : undefined
}

export function createAgentLauncher(
  ctx: HostCtx, store: AgentStore, profile: string, registry: AgentRegistry, dynamicTool: (agent: NativeAgent) => boolean,
) {
  async function verifyChildren(version: StoredVersion): Promise<void> {
    const data = await store.view(profile)
    for (const reference of version.dependencies) {
      const child = storedVersion(readEntry(data, reference.id), reference.version)
      if (!child.definition.usage.includes('child') || child.definition.delegation.mode !== 'off' || child.definition.model.mode !== 'inherit') {
        throw new AgentError(422, 'missing-dependency', '所选子 Preset当前不可委派。')
      }
      await registry.requireReady(child)
    }
  }

  async function launch(ref: AgentRef, directory: AgentDirectory): Promise<AgentLaunchResult> {
    const state = await store.view(profile)
    const entry = readEntry(state, ref.id)
    const version = storedVersion(entry, ref.version)
    if (!version.definition.usage.includes('primary')) throw new AgentError(422, 'primary-not-allowed', '此 Preset 未配置主会话用途。')
    await registry.requireReady(version)
    await verifyChildren(version)
    const controller = nativeController(ctx)
    if (!controller?.create) throw unavailableAgentHost('宿主新建会话服务暂不可用。')
    const selected = version.definition.model.mode === 'fixed' ? await validateRoute(ctx, version.definition.model) : undefined
    let sessionId: string
    try {
      sessionId = (await controller.create({ ...directory, agentPreset: version.presetId })).sessionId
    } catch (error) {
      const partialId = possiblePartialId(error)
      if (partialId) return partial(partialId, version.presetId, '会话已创建，宿主未能完成目录附着或组装，请先检查此会话。')
      throw new AgentError(503, 'launch-unknown', '宿主未确认新建会话结果，请查看会话列表后再重试。')
    }
    if (typeof sessionId !== 'string' || sessionId === '') throw unavailableAgentHost('宿主未返回新会话 ID。')
    try {
      const agent = nativeAgents(ctx)?.get?.(sessionId)
      if (!agent || composedVersion(ctx, registry, agent)?.presetId !== version.presetId) {
        return partial(sessionId, version.presetId, '已取得会话 ID，但无法核对实际组合。')
      }
      if (selected) {
        if (!agent.model?.select) return partial(sessionId, version.presetId, '会话已创建，宿主未提供会话模型选择。')
        await agent.model.select(selected)
        const result = stillModel(agent.model.current?.())
        if (result?.provider !== selected.provider || result.model !== selected.model || result.effort !== selected.reasoningEffort) {
          return partial(sessionId, version.presetId, '会话已创建，实际模型与选定路由不同。')
        }
      }
      const tools = nativeTools(ctx)?.getAll?.(agent)?.map((item) => item.name)
        .filter((name) => name !== PRESET_SUBAGENT_TOOL || !dynamicTool(agent)).sort()
      if (JSON.stringify(tools) !== JSON.stringify(expectedTools(version.definition))) {
        return partial(sessionId, version.presetId, '会话已创建，当前工具表与配置预期存在差异。')
      }
      return { sessionId, presetId: version.presetId, status: 'ready', diagnostics: [] }
    } catch {
      return partial(sessionId, version.presetId, '会话已创建，宿主未能完成实例绑定检查。')
    }
  }

  async function trial(parentSessionId: string, parent: AgentRef, child: AgentRef, prompt: string): Promise<AgentTrialResult> {
    const agent = nativeAgents(ctx)?.get?.(parentSessionId)
    const data = await store.view(profile)
    const parentEntry = readEntry(data, parent.id)
    const requestedParent = storedVersion(parentEntry, parent.version).presetId
    const active = composedVersion(ctx, registry, agent)
    if (!agent || !active || active.presetId !== requestedParent || !active.definition.usage.includes('primary') ||
      active.definition.id !== parent.id || active.version !== parent.version ||
      agent.session?.header?.origin === 'subagent' || (agent.session?.header?.delegationDepth ?? 0) > 0) {
      throw new AgentError(422, 'invalid-parent', '所选父会话不在线或没有匹配的主 Preset。')
    }
    if (agent.status !== 'idle') throw new AgentError(409, 'parent-busy', '父会话当前不空闲。')
    if (!active.dependencies.some((item) => item.id === child.id && item.version === child.version)) {
      throw new AgentError(403, 'child-not-allowed', '该父会话未允许此子 Preset。')
    }
    await registry.requireReady(active)
    await verifyChildren(active)
    if (nativeAgents(ctx)?.get?.(parentSessionId) !== agent || agent.status !== 'idle' ||
      composedVersion(ctx, registry, agent)?.presetId !== requestedParent ||
      nativeTools(ctx)?.getAll?.(agent)?.some((item) => item.name === 'subagent') !== true) {
      throw new AgentError(409, 'parent-changed', '父会话状态已变化，请重新选择。')
    }
    const presetId = stablePresetIdOf(child.id)
    return {
      status: 'awaiting-parent', parentSessionId, presetId,
      message: `请通过原生 subagent 工具使用 agent_preset=${presetId} 委派下列任务，并报告结果。\n\n${prompt}`,
    }
  }

  return { launch, trial }
}
