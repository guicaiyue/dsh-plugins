import type { AgentDefinition } from './types.ts'

// The discovery tool and route fields belong to the same native spawn instance.
export const SUBAGENT_MODELS = 'list_subagent_models'

export function withoutDelegation(tools: string[]): Pick<AgentDefinition, 'delegation' | 'tools'> {
  return { delegation: { mode: 'off' }, tools: tools.filter(name => name !== SUBAGENT_MODELS) }
}
