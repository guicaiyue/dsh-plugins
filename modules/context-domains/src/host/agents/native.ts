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
  }
}

export interface NativePresetMetadata {
  id: string
  name?: string
  description?: string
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
  resolve(id: string): Promise<{ id: string; broken?: string }>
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
  getAll?(agent: NativeAgent): ReadonlyArray<{ name: string }>
}>(ctx, 'tools')
export const nativeController = (ctx: HostCtx) => serviceOf<{
  create?(input: { agentPreset: string; cwd?: string; workspaceId?: string }): Promise<{ sessionId: string }>
}>(ctx, 'sessionController')

export function stillModel(value: NativeSelection | undefined): AgentInspection['model'] {
  if (!value || typeof value.provider !== 'string' || !value.provider || typeof value.model !== 'string' || !value.model) return null
  return { provider: value.provider, model: value.model, ...(value.reasoningEffort ? { effort: String(value.reasoningEffort) } : {}) }
}
