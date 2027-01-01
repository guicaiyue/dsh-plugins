import type { ObserveSessionDetail, ObserveSessionKind } from '../observe/types.ts'

/** 「查看组成」的会话候选上限；超过时需到「会话观测」查看跨预设关联。 */
export const PRESET_SESSION_LIMIT = 20

/** Preset 下拉选择器里的一条最近会话候选。 */
export interface PresetSessionCandidate {
  sessionId: string
  title?: string
  main: boolean
  kind: ObserveSessionKind
  parentSessionId?: string
  running: boolean
  cwd?: string
  lastRequestAt?: number
}

/** 生成快照的那条会话的来源标注。 */
export interface PresetSessionSnapshotSource {
  sessionId: string
  title?: string
  main: boolean
  /** 与候选一致的会话分类；旧快照没有该字段时退回 main 判断。 */
  kind?: ObserveSessionKind
  running: boolean
  presetId: string
  initialPresetId?: string
  cwd?: string
  model?: { provider: string; model: string }
  lastRequestAt?: number
}

export interface AgentPresetSessionSnapshot {
  presetId: string
  observedAt: string
  complete: boolean
  reasons: string[]
  /** 同 Preset 最近有模型请求的候选会话（按最近请求时间倒序，含当前选中会话）。 */
  sessions: PresetSessionCandidate[]
  session?: PresetSessionSnapshotSource
  /** 与 `/observe/session` 同形，页面直接交给会话观测的组件渲染。 */
  detail?: ObserveSessionDetail
}
