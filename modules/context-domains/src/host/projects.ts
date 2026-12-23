/**
 * 会话 → 工作目录：项目级 skill 只有知道 cwd 才看得见。
 *
 * 驾驶舱页面本身不在任何会话里，所以由宿主侧记住「当前活着的会话都在哪个目录」，
 * `/catalog` 再按这些 cwd 各读一遍项目根。（`readSkills({cwd})` 会走 provider 的项目根发现逻辑。）
 */
import fs from 'node:fs'
import path from 'node:path'
import type { AgentLike, HostCtx } from './types.ts'

/** sessionId → cwd */
const sessions = new Map<string, string>()

/** 从 cwd 往上找第一个含 .git 的目录；找不到就是 cwd 本身。 */
export function projectRootOf(cwd: string): string {
  let dir = path.resolve(cwd)
  for (;;) {
    try {
      if (fs.existsSync(path.join(dir, '.git'))) return dir
    } catch {
      /* 权限问题当作没有 */
    }
    const parent = path.dirname(dir)
    if (parent === dir) return path.resolve(cwd)
    dir = parent
  }
}

/** 记下所有活着的 agent 的 cwd（恢复的会话也会走 agent/created）。 */
export function trackSessions(ctx: HostCtx): void {
  const remember = (agent: AgentLike | undefined): void => {
    const cwd = agent?.session?.header?.cwd ?? agent?.session?.meta?.cwd
    if (typeof agent?.id === 'string' && agent.id !== '' && typeof cwd === 'string' && cwd !== '') {
      sessions.set(agent.id, cwd)
    }
  }
  ctx.on?.('agent/created', ({ agent }: { agent?: AgentLike }) => remember(agent))
  ctx.on?.('agent/disposed', ({ agent }: { agent?: AgentLike }) => {
    if (typeof agent?.id === 'string') sessions.delete(agent.id)
  })
  // 插件加载时已经活着的会话不会再触发 agent/created，这里补一遍
  const live = ctx.get?.('agents') as { list?: () => unknown } | undefined
  if (live !== undefined && typeof live.list === 'function') {
    try {
      const list = live.list()
      for (const agent of Array.isArray(list) ? list : []) remember(agent as AgentLike)
    } catch {
      /* 枚举失败不影响后续 created 事件 */
    }
  }
}

/** 当前已知的 cwd 列表（去重）。 */
export function liveCwds(): string[] {
  return [...new Set([...sessions.values()])]
}

/** 测试用：丢掉记住的会话（模块级 Map，测试之间不串）。 */
export function resetTrackedSessions(): void {
  sessions.clear()
}
