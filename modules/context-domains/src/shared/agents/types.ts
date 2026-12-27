export type AgentUsage = 'primary' | 'child'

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
  | { mode: 'spawn'; children: AgentRef[]; default: AgentRef | null; maxDepth: 1 }

export interface AgentDefinition {
  id: string
  name: string
  description: string
  usage: AgentUsage[]
  persona: { prefix: string; suffix: string }
  model: AgentModel
  context: { instructions: boolean; time: boolean; optionalRuntime: boolean }
  tools: string[]
  skills: AgentSkills
  delegation: AgentDelegation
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
  toolPolicy?: 'native-allow' | 'scoped-restrict' | 'unavailable'
  variables: string[]
}

export interface AgentCatalog {
  capabilities: AgentCapabilities
  models: AgentModelOption[]
  defaultModel: { provider: string; model: string; effort?: string } | null
  tools: AgentToolOption[]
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
  presets: AgentPresetSummary[]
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
  nextVersion: number
  hasChanges: boolean
  model: AgentModel
  tools: string[]
  skillsMode: AgentSkills['mode']
  skillCount: number
  childCount: number
  activeUsage: AgentUsage[]
  archived: boolean
  source: AgentSource
  updatedAt: string
  status: AgentRegistrationState | 'draft'
}

export interface AgentDetail extends AgentListItem {
  draft: AgentDefinition
  versions: AgentVersion[]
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
  draft: AgentDefinition
  diagnostics: AgentDiagnostic[]
}

export interface AgentActivateResult {
  version: number
  presetId: string
  revision: number
  status: AgentRegistrationState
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
