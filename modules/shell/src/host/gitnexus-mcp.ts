import { isAbsolute, resolve } from 'node:path'
import { resolveGitNexusHome } from './gitnexus-watch/registry.ts'

interface McpScope {
  get?(name: 'loader'): { entries(): Iterable<{
    options: { name: string; config?: { serverName?: string } }
    fiber?: { config?: { serverName?: string } }
  }> } | undefined
  readonly mcpManager: {
    list(): readonly { name: string }[]
    register(name: string, entry: { transport: 'stdio'; command: string; args: string[]; env: Record<string, string> }): () => void
  }
  effect(setup: () => () => void, label: string): unknown
  readonly logger?: { warn?(message: string): void }
}

const NAME = 'gitnexus'

function taken(scope: McpScope): boolean {
  if (scope.mcpManager.list().some(({ name }) => name === NAME)) return true
  // 独立 mcp-client 行（包括 include 子树）不在 manager.list()，禁用的配置也保留。
  for (const { options, fiber } of scope.get?.('loader')?.entries() ?? []) {
    if (options.name !== '@deepseek-ai/dsh-mcp-client') continue
    if (options.config?.serverName === NAME || fiber?.config?.serverName === NAME) return true
  }
  return false
}

/** 可选服务。由 DSH 管理 stdio、工具和注册生命周期，不写用户配置。 */
export function registerGitNexusMcp(
  ctx: { inject?: unknown },
  resolveCommand: () => Promise<string | undefined>,
): (bin: string) => void {
  let activate: ((command: string) => void) | undefined
  const onInstalled = (bin: string) => activate?.(bin)
  if (typeof ctx.inject !== 'function') return onInstalled
  ctx.inject(['mcpManager'], (scope: McpScope) => {
    if (!scope.mcpManager) return
    const warn = (error: unknown) => {
      if (activate === register) scope.logger?.warn?.(`GitNexus MCP 注册失败：${String(error)}`)
    }
    const register = (command: string) => {
      try {
        if (activate !== register || !isAbsolute(command) || taken(scope)) return
        // register 自带调用方 scope 的 effect，卸载时由管理器等待子进程关闭。
        scope.mcpManager.register(NAME, {
          transport: 'stdio', command, args: ['mcp'],
          env: { GITNEXUS_HOME: resolve(resolveGitNexusHome()) },
        })
        activate = undefined
      } catch (error) { warn(error) }
    }
    scope.effect(() => {
      activate = register
      return () => { if (activate === register) activate = undefined }
    }, 'gitnexus-mcp.resolve')
    const start = async () => {
      if (taken(scope)) return
      const command = await resolveCommand()
      if (command) register(command)
    }
    void start().catch(warn)
  })
  return onInstalled
}
