import { registerGitNexusMcp } from './gitnexus-mcp.ts'
import { listGitNexusSkillNames, registerGitNexusSkills } from './gitnexus-skills.ts'
import { resolveGitNexus } from './gitnexus-watch/environment.ts'
import { attachGitNexusWatchRoutes, type GitNexusWatchHostCtx } from './gitnexus-watch/index.ts'
import type { SkillCtx } from './skill.ts'

interface Host extends GitNexusWatchHostCtx, SkillCtx {
  get?(service: string): unknown
}

// 查询宿主实际注册的工具，不把 CLI 已安装误报成 MCP 已连接。
function toolNames(ctx: Host): string[] {
  const prefix = 'mcp__gitnexus__'
  try {
    const tools = ctx.get?.('tools') as { getAll(): readonly { name: string }[] } | undefined
    return (tools?.getAll() ?? []).flatMap(({ name }) => name.startsWith(prefix) ? [name.slice(prefix.length)] : [])
  } catch {
    // 尚未选择工具根时 getAll 会抛出 TOOL_REGISTRY_UNAVAILABLE。
    return []
  }
}

export function registerGitNexus(ctx: Host): void {
  // MCP 与技能共享首次探测，避免每个会话列举技能都执行一次 --version。
  let detected: Promise<string | undefined> | undefined
  const command = () => detected ??= resolveGitNexus()
  let connect: ((bin: string) => void) | undefined
  attachGitNexusWatchRoutes(ctx, {
    async integrations(bin) {
      // 首次启动缺失时，私有安装和手工安装后的重新检测都能补接。
      detected = Promise.resolve(bin)
      connect?.(bin)
      return { tools: toolNames(ctx), skills: await listGitNexusSkillNames(bin) }
    },
  })
  registerGitNexusSkills(ctx, command)
  connect = registerGitNexusMcp(ctx, command)
}
