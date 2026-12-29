import type { HostCtx } from '../types.ts'
import { nativeAgents, nativePresets } from './native.ts'
import { currentHostPresetId, hasTurnStarted, isChildSessionLike } from './session-state.ts'
import { stablePresetIdOf } from './compiler.ts'
import type { StoredAgent, StoredVersion } from './store.ts'

/**
 * 原地保存后，把「仍绑定此 Preset 的旧配置、且还没发首轮的顶层空白会话」切到新代际。
 * 已发首轮的会话由宿主锁定，保持原配置；子会话/侧会话不动。任何单个会话切换失败只记日志。
 */
export async function rebindBlankSessions(ctx: HostCtx, entry: StoredAgent, active: StoredVersion): Promise<number> {
  const service = nativePresets(ctx)
  if (typeof service?.select !== 'function') return 0
  const known = new Set<string>([active.presetId, stablePresetIdOf(entry.id)])

  let switched = 0
  for (const agent of nativeAgents(ctx)?.list?.() ?? []) {
    try {
      if (isChildSessionLike(agent) || hasTurnStarted(ctx, agent)) continue
      const current = currentHostPresetId(ctx, agent) ?? agent.session?.header?.agentPreset
      const legacyHeader = agent.session?.header?.agentPreset
      if ((current === undefined || !known.has(current)) && (typeof legacyHeader !== 'string' || !known.has(legacyHeader))) continue
      await service.select(agent, active.presetId)
      if (active.definition.model.mode === 'fixed' && agent.model?.select) {
        const model = active.definition.model
        try {
          await agent.model.select({
            provider: model.provider, model: model.model,
            ...(model.effort ? { reasoningEffort: model.effort } : {}),
          })
        } catch {
          ctx.logger?.warn?.(`[context-domains] 空白会话 ${agent.id} 已切 Preset，但固定模型未应用。`)
        }
      }
      switched += 1
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      ctx.logger?.warn?.(
        `[context-domains] 空白会话 ${agent.id} 未能自动切到新配置（${typeof code === 'string' ? code : 'select-failed'}）。`,
      )
    }
  }
  return switched
}
