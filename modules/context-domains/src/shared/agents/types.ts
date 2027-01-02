export type AgentUsage = 'primary' | 'child'
export const PRESET_SUBAGENT_TOOL = 'preset_subagent'

export interface AgentRef {
  id: string
  version: number
}

export type AgentModel =
  | { mode: 'inherit' }
  | { mode: 'fixed'; provider: string; model: string; effort?: string }

export type AgentSkills =
  | { mode: 'off' | 'all' }
  | { mode: 'pick'; keep: string[]; source?: { id: string; digest: string } }

export type AgentDelegation =
  | { mode: 'off' }
  | { mode: 'native'; maxDepth: 1 }
  | { mode: 'spawn'; children: AgentRef[]; default: AgentRef | null; maxDepth: 1 }

export type AgentChildScope =
  | { mode: 'global' }
  | { mode: 'local'; parents: string[] }

export interface AgentChildOption extends AgentRef {
  presetId: string
  name: string
  description: string
  scope: AgentChildScope
}

export interface AgentChildTrialParent {
  sessionId: string
  presetId: string
  label: string
  parent?: AgentRef
}

export interface AgentPluginSelection {
  entryId: string
  enabled: boolean
  skills: string[]
  tools: string[]
}

export interface AgentDefinition {
  id: string
  name: string
  description: string
  usage: AgentUsage[]
  persona: { prefix: string; suffix: string }
  model: AgentModel
  context: { instructions: boolean; time: boolean; optionalRuntime: boolean; compaction?: boolean | undefined }
  tools: string[]
  plugins?: AgentPluginSelection[] | undefined
  skills: AgentSkills
  delegation: AgentDelegation
  childScope?: AgentChildScope | undefined
  /** 绑定的宿主工作区 ID（仅主会话用途）；工作区默认 Preset 仍由 state.workspacePresets 单独记录。 */
  workspaceIds?: string[] | undefined
  /** 发给模型前按 Preset 过滤的上下文来源；省略表示不过滤。 */
  limits?: AgentContextLimits | undefined
}

export interface AgentContextRule {
  mode: 'exclude' | 'only'
  names: string[]
}

export interface AgentContextLimits {
  sections?: AgentContextRule | undefined
  messages?: AgentContextRule | undefined
  mcp?: AgentContextRule | undefined
}

/** 配置页可勾选的来源名；不依赖任何会话记录。 */
export interface AgentContextSources {
  sections: string[]
  messages: string[]
  mcp: string[]
}

export interface AgentDiagnostic {
  severity: 'error' | 'warning' | 'info'
  code: string
  path: string
  message: string
  remedy?: string
  source?: string
}

export interface AgentModelOption {
  provider: string
  model: string
  efforts: string[]
  primary: boolean
  child: boolean
}

export interface AgentToolOption {
  name: string
  category: 'files' | 'search' | 'terminal' | 'derived' | 'other'
  source: string
  available: boolean
  writes: boolean
  reason?: string
  observedIn?: string[]
  sourceKind?: 'native' | 'plugin' | 'mcp' | 'unknown'
  sourceEvidence?: 'assembly' | 'inferred'
  entryId?: string
  mcpServer?: string
  control?: 'assemble' | 'allow' | 'derived' | 'observe'
  description?: string
}

export interface AgentMcpServer {
  name: string
  state: string
  configured: boolean
  toolCount?: number
  tools: string[]
}

export interface AgentContextContribution {
  name: string
  source: string
  scope: string
  control: string
  detail: string
  status?: 'observed' | 'expected' | 'unknown'
}

export interface AgentToolInventory {
  complete: boolean
  observedCount: number
  scopes: string[]
  mcpAvailable: boolean
  mcpServers: AgentMcpServer[]
  contributions: AgentContextContribution[]
}

export interface AgentSkillOption {
  name: string
  description: string
  source: string
  level: 'user' | 'plugin' | 'preset' | 'project'
  modelInvocable: boolean
  userInvocable: boolean
  hidden: boolean
  provider?: string
  entryId?: string
  moduleName?: string
  observedIn?: string[]
}

export interface AgentPresetComponent {
  name: string
  entryId?: string
  status: 'ready' | 'disabled' | 'unavailable' | 'declared' | 'conditional' | 'pending' | 'loading' | 'failed' | 'unloading'
}

export interface AgentPresetComposition {
  skills: {
    name: string
    source: string
    level: AgentSkillOption['level']
    state: 'listed' | 'hidden' | 'uncertain'
    userInvocable: boolean
  }[]
  skillsComplete: boolean
  tools: Pick<AgentToolOption, 'name' | 'source' | 'sourceKind' | 'sourceEvidence' | 'mcpServer'>[]
  toolsComplete: boolean
  mcpServers: AgentMcpServer[]
  mcpAvailable: boolean
}

/** 一条提示词注入：系统提示词段落，或请求前置注入的消息。 */
export interface AgentPromptPart {
  /** 段落名或消息来源名，例如 `horon:memory-policy`、`working-directory:current`、`skill-catalog`。 */
  name: string
  kind: 'section' | 'message'
  /** 消息注入的宿主来源 kind（`skill-catalog`、`time-context` 等）；系统提示词段落为空。 */
  origin?: string
  source: string
  state: 'active' | 'empty' | 'retired'
  order?: number
  /** 正文的 UTF-8 字节数（截断前）。 */
  bytes: number
  truncated?: boolean
  /** 观测到的正文；空段落为空串。 */
  text: string
  detail?: string
}

export interface AgentPromptSession {
  sessionId: string
  parentSessionId: string | null
  /** 没有父会话的主会话排在前面。 */
  main: boolean
}

export interface AgentPromptStaticSource {
  source: string
  plugin: string
  timing: string
  condition: string
  status: 'configured' | 'possible' | 'unknown'
  template?: string
}

/** 当前配置与所选会话的观测结果相互独立。 */
export interface AgentPromptInjections {
  staticSources?: AgentPromptStaticSource[]
  staticWarning?: string
  presetId: string
  /** 实际读取的会话；此 Preset 没有运行中的会话时缺省。 */
  sessionId?: string
  observedAt: string
  /** 会话事件是否读全；读不到时为 false，页面必须如实说明。 */
  complete: boolean
  sessions: AgentPromptSession[]
  sections: AgentPromptPart[]
  messages: AgentPromptPart[]
}

export interface AgentPresetSummary {
  id: string
  name: string
  description: string
  source: 'builtin' | 'external' | 'harness' | 'plugin'
  category: 'custom' | 'system' | 'plugin'
  owner?: string
  status: 'ready' | 'broken' | 'pending' | 'unknown'
  importable: boolean
  isDefault?: boolean
  components?: AgentPresetComponent[]
  composition?: AgentPresetComposition
  childPresetAvailability?: 'available' | 'blocked' | 'unverified'
  childPresets?: { presetId: string; name: string; version: number; scope: 'global' | 'local' | 'fixed' }[]
}

export interface AgentCapabilities {
  hostVersion: string
  profile: string
  registration: boolean
  launch: boolean
  inspection: boolean
  trial: 'copy' | 'unavailable'
  skillPick: boolean
  fixedChildModel: boolean
  dynamicDelegation?: boolean
  compaction?: boolean
  directoryInstructions?: boolean
  timeContext?: boolean
  toolPolicy?: 'native-allow' | 'scoped-restrict' | 'unavailable'
  variables: string[]
}

export interface AgentPluginOption {
  entryId: string
  moduleName: string
  status: 'enabled' | 'disabled' | 'unknown'
  selectable: boolean
  reason?: string
}

export interface ModulePresetCard {
  id: string
  /** 若该卡片同时是自定义存储（agents.json）里的条目，填其业务 id 供「打开编辑器」直达。 */
  customId?: string
  presetId?: string
  name: string
  description: string
  kind: 'internal' | 'child'
  sourceModule: string
  owner: string
  status: AgentRegistrationState | 'ready'
  invocation: string
  visibility: string
  sections: { title: string; lines: string[] }[]
}

export interface AgentCatalog {
  capabilities: AgentCapabilities
  models: AgentModelOption[]
  defaultModel: { provider: string; model: string; effort?: string } | null
  tools: AgentToolOption[]
  plugins?: AgentPluginOption[]
  toolInventory?: AgentToolInventory
  sessionContext?: {
    sessionId: string
    tools: AgentToolOption[]
    complete: boolean
    step?: { tools: string[]; observedAt: string }
    contributions: AgentContextContribution[]
  }
  skills: AgentSkillOption[]
  skillsComplete: boolean
  skillPresets: { id: string; name: string; keep: string[]; digest: string }[]
  contextSources?: AgentContextSources
  presets: AgentPresetSummary[]
  /** 模块内置组合（不进下拉）与模块贡献的子 Preset 卡片，供「定制」标签页展示。 */
  modulePresets?: ModulePresetCard[]
  dynamicChildren?: AgentChildOption[]
  diagnostics: AgentDiagnostic[]
}

export type AgentSource = 'human' | 'agent'
export type AgentRegistrationState = 'ready' | 'pending' | 'broken' | 'unavailable'

export interface AgentVersion {
  version: number
  presetId: string
  definition: AgentDefinition
  dependencies: AgentRef[]
  digest: string
  createdAt: string
  source: AgentSource
  status: AgentRegistrationState
}

export interface AgentListItem {
  id: string
  name: string
  description: string
  usage: AgentUsage[]
  revision: number
  activeVersion: number | null
  model: AgentModel
  tools: string[]
  skillsMode: AgentSkills['mode']
  skillCount: number
  childCount: number
  activeUsage: AgentUsage[]
  workspaceIds?: string[]
  source: AgentSource
  updatedAt: string
  status: AgentRegistrationState
}

export interface AgentDetail extends AgentListItem {
  definition: AgentDefinition
  current: AgentVersion | null
  references: AgentRef[]
  diagnostics: AgentDiagnostic[]
}

export interface AgentEvidence {
  path: string
  source: string
  status: 'expected' | 'observed' | 'unknown'
  detail: string
}

export interface AgentPreview {
  digest: string
  derivedTools: string[]
  sources: AgentEvidence[]
  dependencies: AgentRef[]
  diff: { path: string; previous: unknown; value: unknown }[]
  diagnostics: AgentDiagnostic[]
}

export interface AgentSaveResult {
  id: string
  revision: number
  definition: AgentDefinition
  diagnostics: AgentDiagnostic[]
  version?: number
  presetId?: string
  status?: AgentRegistrationState
  /** 原地更新后自动切到新配置的未开始首轮空白会话数。 */
  rebound?: number
}

export interface AgentSessionSummary {
  sessionId: string
  presetId: string
  id: string
  version: number
  parentSessionId: string | null
  status: 'live' | 'historical'
  idle: boolean
  outcome?: 'completed' | 'interrupted' | 'running'
}

export interface AgentInspection extends AgentSessionSummary {
  recordedPresetId: string | null
  currentVersion: number | null
  model: { provider: string; model: string; effort?: string } | null
  tools: string[]
  expectedTools: string[]
  toolDetails?: AgentToolOption[]
  contributions?: AgentContextContribution[]
  step?: { tools: string[]; observedAt: string }
  skills: AgentSkillOption[]
  sources: AgentEvidence[]
  children: AgentSessionSummary[]
  observedAt: string
  diagnostics: AgentDiagnostic[]
}

export interface AgentLaunchResult {
  sessionId: string
  presetId: string
  status: 'ready' | 'unverified'
  diagnostics: AgentDiagnostic[]
}

export interface AgentTrialResult {
  status: 'awaiting-parent'
  parentSessionId: string
  presetId: string
  message: string
}

export function newAgentDefinition(): AgentDefinition {
  return {
    id: '', name: '', description: '', usage: ['primary'],
    persona: { prefix: '', suffix: '' },
    model: { mode: 'inherit' },
    context: { instructions: true, time: false, optionalRuntime: true },
    tools: [], skills: { mode: 'off' }, delegation: { mode: 'off' },
  }
}
