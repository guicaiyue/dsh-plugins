/**
 * 「会话观测 → Preset 预设检查」纯折叠：只消费已提交事件与 header，不访问宿主服务。
 * 与宿主 `agentPresetProjectionDefinition` 同规则：init = header.agentPreset，
 * 子会话自有事件（inheritedEventCount 起）里的 agent-preset/selected 依次推进；
 * 继承前缀属于父会话，单独计数不混入本会话切换时间线。
 */
import type { ObservePresetSelectionItem, ObservePresetSource } from '../../shared/observe/types.ts'
import { asRecord, finiteNumber } from './text.ts'

export const MAX_PRESET_SELECTION_ITEMS = 50

export interface FoldedPresetEvents {
  readonly headerPreset?: string
  readonly initialPreset?: string
  readonly initialSource: ObservePresetSource
  readonly currentPreset?: string
  readonly currentSource: ObservePresetSource
  readonly started: boolean
  readonly selections: ObservePresetSelectionItem[]
  readonly selectionTotal: number
  readonly postTurnSelectionCount: number
  readonly inheritedSelectionCount: number
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function foldPresetEvents(
  events: readonly unknown[],
  header: Readonly<Record<string, unknown>>,
  inheritedEventCount = 0,
): FoldedPresetEvents {
  const headerPreset = nonEmpty(header.agentPreset)
  const cut = Number.isInteger(inheritedEventCount) && inheritedEventCount > 0
    ? Math.min(inheritedEventCount, events.length)
    : 0
  let inheritedSelectionCount = 0
  for (let i = 0; i < cut; i += 1) {
    const event = asRecord(events[i])
    if (event?.type === 'agent-preset/selected' && nonEmpty(asRecord(event.data)?.agentPreset) !== undefined) {
      inheritedSelectionCount += 1
    }
  }

  const all: ObservePresetSelectionItem[] = []
  let seenTurnStart = false
  for (let i = cut; i < events.length; i += 1) {
    const event = asRecord(events[i])
    if (event === undefined) continue
    if (event.type === 'turn/start') seenTurnStart = true
    if (event.type !== 'agent-preset/selected') continue
    const agentPreset = nonEmpty(asRecord(event.data)?.agentPreset)
    if (agentPreset === undefined) continue
    const time = finiteNumber(event.time)
    const seq = finiteNumber(event.seq)
    all.push({
      agentPreset,
      ...(time !== undefined ? { time } : {}),
      ...(seq !== undefined ? { seq } : {}),
      beforeFirstTurn: !seenTurnStart,
    })
  }

  const initialPreset = headerPreset ?? all[0]?.agentPreset
  const initialSource: ObservePresetSource = headerPreset !== undefined
    ? 'header'
    : initialPreset !== undefined ? 'selection-event' : 'unrecorded'
  const lastSelection = all.length > 0 ? all[all.length - 1] : undefined
  const currentPreset = lastSelection?.agentPreset ?? headerPreset
  const currentSource: ObservePresetSource = lastSelection !== undefined
    ? 'selection-event'
    : headerPreset !== undefined ? 'header' : 'unrecorded'
  return {
    ...(headerPreset !== undefined ? { headerPreset } : {}),
    ...(initialPreset !== undefined ? { initialPreset } : {}),
    initialSource,
    ...(currentPreset !== undefined ? { currentPreset } : {}),
    currentSource,
    started: seenTurnStart,
    selections: all.slice(0, MAX_PRESET_SELECTION_ITEMS),
    selectionTotal: all.length,
    postTurnSelectionCount: all.filter((item) => !item.beforeFirstTurn).length,
    inheritedSelectionCount,
  }
}
