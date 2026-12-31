import type {
  ObserveInjectionsSection,
  ObserveMcpSection,
  ObserveSkillsSection,
  ObserveSystemPromptSection,
  ObserveToolsSection,
} from '../observe/types.ts'

/** Preset 下拉选择器里的一条最近会话候选。 */
export interface PresetSessionCandidate {
  sessionId: string
  title?: string
  main: boolean
  running: boolean
  cwd?: string
  lastRequestAt?: number
}

/** 生成快照的那条会话的来源标注。 */
export interface PresetSessionSnapshotSource {
  sessionId: string
  title?: string
  main: boolean
  running: boolean
  presetId: string
  initialPresetId?: string
  cwd?: string
  model?: { provider: string; model: string }
  lastRequestAt?: number
}

/** 直接复用会话观测的折叠分区，保证两边口径逐字一致。 */
export interface PresetSessionSnapshotDetail {
  systemPrompt: ObserveSystemPromptSection
  injections: ObserveInjectionsSection
  tools: ObserveToolsSection
  mcp: ObserveMcpSection
  skills: ObserveSkillsSection
}

export interface AgentPresetSessionSnapshot {
  presetId: string
  observedAt: string
  complete: boolean
  reasons: string[]
  /** 同 Preset 最近有模型请求的候选会话（按最近请求时间倒序，含当前选中会话）。 */
  sessions: PresetSessionCandidate[]
  session?: PresetSessionSnapshotSource
  detail?: PresetSessionSnapshotDetail
}
