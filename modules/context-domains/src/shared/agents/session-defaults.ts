import { newAgentDefinition, type AgentCatalog, type AgentDefinition, type AgentToolOption } from './types.ts'

export const FIXED_SESSION_PLUGIN_IDS = ['persona', 'tool-registry-native'] as const
export const RECOMMENDED_READ_ONLY_TOOLS = ['read', 'glob', 'grep'] as const
export const RECOMMENDED_READ_ONLY_TOOL_SOURCES = { read: 'tool-fs', glob: 'tool-fs-search', grep: 'tool-fs-search' } as const
export const RECOMMENDED_SESSION_CONTEXT = { instructions: true, time: false, optionalRuntime: true } as const

export function isRecommendedReadOnlyTool(name: string): boolean {
  return RECOMMENDED_READ_ONLY_TOOLS.some((recommended) => recommended === name)
}

export function isSessionReadOnlyToolOption(tool: AgentToolOption): boolean {
  const name = RECOMMENDED_READ_ONLY_TOOLS.find((name) => name === tool.name)
  return name !== undefined && RECOMMENDED_READ_ONLY_TOOL_SOURCES[name] === tool.source &&
    !tool.writes && tool.control === 'assemble' && tool.sourceKind === 'native'
}

export function recommendedReadOnlyTools(catalog: AgentCatalog | null): string[] {
  return RECOMMENDED_READ_ONLY_TOOLS.filter((name) => catalog?.tools.some((tool) =>
    tool.name === name && tool.available && isSessionReadOnlyToolOption(tool)))
}

export function newAgentDefinitionWithSessionDefaults(catalog: AgentCatalog | null): AgentDefinition {
  const capabilities = catalog?.capabilities
  return {
    ...newAgentDefinition(),
    context: {
      ...RECOMMENDED_SESSION_CONTEXT,
      instructions: capabilities?.directoryInstructions === true,
      ...(capabilities?.compaction ? { compaction: true } : {}),
    },
    tools: recommendedReadOnlyTools(catalog),
  }
}
