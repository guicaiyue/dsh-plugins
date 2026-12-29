import type { AgentLike, HostCtx } from '../types.ts'
import { serviceOf } from '../types.ts'
import type { AgentInspection } from '../../shared/agents/types.ts'
import type { NativePreset } from './compiler.ts'

export interface NativeSelection {
  provider: string
  model: string
  reasoningEffort?: string
}

export interface NativeAgent extends AgentLike {
  id: string
  status?: string
  model?: { current?(): NativeSelection | undefined; select?(selection: NativeSelection): unknown }
  session?: NonNullable<AgentLike['session']> & {
    header?: { cwd?: unknown; agentPreset?: string; parentSession?: string; origin?: string; delegationDepth?: number }
    ownEvents?(): ReadonlyArray<{ type?: unknown }>
  }
}

export interface NativePresetMetadata {
  id: string
  name?: string
  description?: string
  order?: number
  broken?: string
}

export interface NativeInventory extends NativePresetMetadata {
  isDefault?: boolean
  rows?: ReadonlyArray<{
    entryId?: string | null
    moduleName?: string
    enabled?: boolean | 'conditional'
    fiberState?: number
  }>
}

export interface NativePresets {
  register(preset: NativePreset): Promise<() => void | Promise<void>>
  /** 省略 id 解析全局默认 Preset；宿主没有默认时可能抛 `agent-preset/no-default`。 */
  resolve(id?: string): Promise<{ id: string; broken?: string }>
  /** 首轮开始前切换会话 Preset；首轮开始后抛 `agent-preset/locked`。 */
  select?(agent: NativeAgent, agentPreset: string): Promise<string>
  list?(): Promise<NativePresetMetadata[]>
  compositionInventory?(): Promise<NativeInventory[]>
  composedPreset?(ctx: NativeAgent['ctx']): string | null
  presetForSession?(session: NativeAgent['session']): string | null
  inspectCompositions?(ctx?: NativeAgent['ctx']): ReadonlyArray<{
    id: string
    modules?: ReadonlyArray<{ moduleName?: string }>
    leakedServices?: readonly unknown[]
  }>
  acquireScope?(id: string): Promise<{ key: object; [Symbol.asyncDispose](): Promise<void> }>
}

interface NativeModelInfo {
  id: string
  reasoning?: { efforts?: ReadonlyArray<{ id: string }> }
}

interface LlmService {
  listProviders?(): ReadonlyArray<{ id: string }>
  listModels?(provider: string): Promise<ReadonlyArray<NativeModelInfo>>
  resolveModelInfo?(provider: string, model: string): Promise<NativeModelInfo>
  resolveCallConfig?(config: NativeSelection): Promise<unknown>
}

export const nativePresets = (ctx: HostCtx) => serviceOf<NativePresets>(ctx, 'agentPresets')
export const nativeLlm = (ctx: HostCtx) => serviceOf<LlmService>(ctx, 'llm')
export const nativeAgents = (ctx: HostCtx) => serviceOf<{
  get?(id: string): NativeAgent | undefined
  list?(): NativeAgent[]
}>(ctx, 'agents')
export const nativeTools = (ctx: HostCtx) => serviceOf<{
  get?(name: string, scope?: object): unknown
  register?(definition: unknown): () => void
  registrations?: { get(name: string, scope?: object): unknown }
  getAll?(scope?: object): ReadonlyArray<{ name: string }>
}>(ctx, 'tools')

export const nativeSubagents = (ctx: HostCtx) => serviceOf<{
  getProvider?(name: string): {
    inheritsParentContext?: boolean
    continuable?: boolean
    capabilities?: { agentPreset?: boolean; depthLimit?: boolean }
  }
  resolveMaxDepth?(configured?: number): number | undefined
  startActivation?(spec: {
    provider: 'spawn'
    parent: NativeAgent
    agentPreset: string
    maxDepth: number
    label: string
    prompt: { type: 'text'; text: string }[]
    signal: AbortSignal
    delivery: 'parent'
  }): Promise<{ childId: string; name: string }>
}>(ctx, 'subagents')
export function childSpawnBackend(ctx: HostCtx) {
  const service = nativeSubagents(ctx)
  const provider = service?.getProvider?.('spawn')
  const depth = service?.resolveMaxDepth?.()
  if (provider?.inheritsParentContext !== false || provider.continuable !== true ||
      provider.capabilities?.agentPreset !== true || provider.capabilities.depthLimit !== true ||
      typeof depth !== 'number' || depth < 1 || !service?.startActivation) return undefined
  return { provider, start: service.startActivation.bind(service) }
}

export const nativeController = (ctx: HostCtx) => serviceOf<{
  create?(input: { agentPreset: string; cwd?: string; workspaceId?: string }): Promise<{ sessionId: string }>
}>(ctx, 'sessionController')

export function stillModel(value: NativeSelection | undefined): AgentInspection['model'] {
  if (!value || typeof value.provider !== 'string' || !value.provider || typeof value.model !== 'string' || !value.model) return null
  return { provider: value.provider, model: value.model, ...(value.reasoningEffort ? { effort: String(value.reasoningEffort) } : {}) }
}
