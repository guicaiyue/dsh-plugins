import { INJECTED_MESSAGE_KINDS, PROTECTED_SECTIONS } from '@dsh-harness/kernel/host'
import type { AgentContextSources, AgentMcpServer } from '../../shared/agents/types.ts'
import { serviceOf, type HostCtx } from '../types.ts'

/** 按 Agent 安装、不在无会话登记表里的已知段落。 */
const PER_AGENT_SECTIONS = ['context:file-reference']

interface PromptRegistry {
  assemble?(context: { scope?: object }): Promise<{ sections: { name: string }[]; contexts: { name: string }[] }>
}

/**
 * 读当前宿主登记的段落、运行时上下文与 MCP 服务器名。只做登记表组装（不带会话），
 * 因此不需要任何会话跑过；读不到时返回已知部分。
 */
export async function readContextSources(
  ctx: HostCtx, scope: object | undefined, servers: readonly AgentMcpServer[],
): Promise<AgentContextSources> {
  const sections = new Set<string>(PER_AGENT_SECTIONS)
  const mcp = new Set(servers.map((server) => server.name))
  try {
    const assembly = await serviceOf<PromptRegistry>(ctx, 'systemPrompt')?.assemble?.(scope ? { scope } : {})
    for (const { name } of [...(assembly?.sections ?? []), ...(assembly?.contexts ?? [])]) {
      const server = /^mcp:([^:]+)(?::tools)?$/.exec(name)?.[1]
      if (server !== undefined) mcp.add(server)
      else if (name !== 'mcp-resource-servers' && !PROTECTED_SECTIONS.has(name)) sections.add(name)
    }
  } catch { /* 登记表不可读时只列已知来源 */ }
  return { sections: [...sections].sort(), messages: [...INJECTED_MESSAGE_KINDS].sort(), mcp: [...mcp].sort() }
}
