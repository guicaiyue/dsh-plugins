import { serviceOf, type HostCtx } from '../types.ts'
import type { NativeAgent } from './native.ts'

export function isChildSessionLike(agent: NativeAgent): boolean {
  const header = agent.session?.header
  if (!header) return false
  if (typeof header.parentSession === 'string' && header.parentSession !== '') return true
  if (typeof header.origin === 'string' && header.origin !== '') return true
  return typeof header.delegationDepth === 'number' && header.delegationDepth > 0
}

export function hasTurnStarted(ctx: HostCtx, agent: NativeAgent): boolean {
  const service = serviceOf<{
    turnBoundaryOf?(session: unknown): { openTurnStartSeq?: number | null; lastTurn?: number } | undefined
  }>(ctx, 'agents')
  if (typeof service?.turnBoundaryOf === 'function') {
    try {
      const boundary = service.turnBoundaryOf(agent.session)
      if (boundary !== undefined && boundary !== null) {
        return !(boundary.openTurnStartSeq === null && boundary.lastTurn === 0)
      }
    } catch {
      // 投影读不到时退回会话事件日志
    }
  }
  const own = agent.session?.ownEvents
  if (typeof own === 'function') {
    try {
      const events = own.call(agent.session)
      return Array.isArray(events) && events.some((event) => event?.type === 'turn/start')
    } catch {
      return false
    }
  }
  return false
}

export function currentHostPresetId(ctx: HostCtx, agent: NativeAgent): string | undefined {
  const service = serviceOf<{
    presetForSession?(session: unknown): string | null
    composedPreset?(context: unknown): string | null
  }>(ctx, 'agentPresets')
  try {
    const composed = agent.ctx ? service?.composedPreset?.(agent.ctx) : undefined
    if (typeof composed === 'string' && composed !== '') return composed
  } catch {
    // 取不到再看会话记录
  }
  try {
    const recorded = service?.presetForSession?.(agent.session)
    if (typeof recorded === 'string' && recorded !== '') return recorded
  } catch {
    // 忽略读取异常
  }
  return undefined
}
