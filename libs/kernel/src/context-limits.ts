/**
 * Preset 级上下文限制：在发给模型之前去掉不要的系统提示词段落、运行时上下文、
 * 自动注入消息和 MCP 服务器说明。按 Preset 生效，不依赖任何会话记录。
 *
 * 只做过滤，不拦截工具调用；工具面仍由 Preset 装配与宿主允许名单决定。
 */

export interface ContextRule {
  /** `exclude`：名单内去掉，其余放行；`only`：只保留名单内，新来源默认挡掉。 */
  mode: 'exclude' | 'only'
  names: string[]
}

export interface ContextLimits {
  /** 系统提示词段落与运行时上下文，按注册名。 */
  sections?: ContextRule | undefined
  /** 请求前注入的消息，按 `source.kind`。 */
  messages?: ContextRule | undefined
  /** MCP 服务器说明段落，按服务器名。 */
  mcp?: ContextRule | undefined
}

/** 已知的自动注入来源。宿主没有统一清单，新来源要加到这里才会出现在配置页。 */
export const INJECTED_MESSAGE_KINDS = [
  'agent-instructions', 'time-context', 'skill-catalog', 'skill-invocation', 'horon', 'latest-reminder',
  'repeat-tool-reminder', 'plan-mode', 'session-reference', 'plugin-reference', 'tmux-context', 'action-cards',
] as const

/** 会话本身的消息：用户输入、压缩检查点、子代理与任务回执、目标续跑。任何规则都不去掉。 */
export const PROTECTED_MESSAGE_KINDS: ReadonlySet<string> = new Set([
  'user', 'retry', 'compact-checkpoint', 'agent-message', 'subagent-settled', 'team-message',
  'schedule', 'goal', 'tool-goal', 'tool-jobs', 'session-auto-resume', 'model-selection', 'runtime-context',
])

/** Preset 自己的指令段落由「系统提示词」配置页管理。 */
export const PROTECTED_SECTIONS: ReadonlySet<string> = new Set(['deployment:persona-prefix', 'deployment:persona-suffix'])

const MCP_SECTION = /^mcp:([^:]+)(?::tools)?$/
const MCP_RESOURCE_SECTION = 'mcp-resource-servers'

export function allows(rule: ContextRule | undefined, name: string): boolean {
  if (!rule) return true
  return rule.mode === 'only' ? rule.names.includes(name) : !rule.names.includes(name)
}

interface Named { name: string; text: string }

function filterSection(section: Named, limits: ContextLimits): Named | undefined {
  const server = MCP_SECTION.exec(section.name)?.[1]
  if (server !== undefined && limits.mcp) return allows(limits.mcp, server) ? section : undefined
  if (section.name === MCP_RESOURCE_SECTION && limits.mcp) {
    // 这一段末尾列出服务器名；去掉挡住的名字，一个不剩就整段撤下。
    const match = /\[[^\]]*\]/.exec(section.text)
    if (!match) return section
    let listed: unknown
    try { listed = JSON.parse(match[0]) } catch { return section }
    if (!Array.isArray(listed)) return section
    const kept = listed.filter((name) => typeof name === 'string' && allows(limits.mcp, name))
    if (kept.length === 0) return undefined
    return { ...section, text: section.text.replace(match[0], () => JSON.stringify(kept)) }
  }
  return PROTECTED_SECTIONS.has(section.name) || allows(limits.sections, section.name) ? section : undefined
}

/**
 * 过滤一次组装结果。挡掉的系统段落置空而不是删除：宿主约定空文本撤下指令，
 * 删除条目则保留会话里已经生效的旧内容。运行时上下文直接删除（`required` 项宿主会补回）。
 */
export function limitAssembly<T extends { sections: Named[]; contexts: Named[] }>(assembly: T, limits: ContextLimits): T {
  return {
    ...assembly,
    sections: assembly.sections.map((section) => filterSection(section, limits) ?? { ...section, text: '' }),
    contexts: assembly.contexts.filter((context) => allows(limits.sections, context.name)),
  }
}

export function limitMessages<T>(messages: readonly T[], limits: ContextLimits): T[] {
  return messages.filter((message) => {
    const kind = (message as { source?: { kind?: unknown } }).source?.kind
    return typeof kind !== 'string' || PROTECTED_MESSAGE_KINDS.has(kind) || allows(limits.messages, kind)
  })
}

interface LimitHost {
  on?(event: string, listener: (...args: any[]) => unknown, options?: { prepend?: boolean }): unknown
}

/**
 * 在宿主上挂两个过滤点。`resolve` 按 Agent 返回限制；返回 undefined 的 Agent 原样放行。
 * `agent/pre-step` 按监听器顺序层层包裹：比本过滤器更靠外的监听器在过滤之后才追加消息。
 * 宿主插件（时间上下文等）也用前置注册，且可能挂载得更晚，所以每步组装系统提示词时
 * （紧接着就派发 `agent/pre-step`）把过滤器重新挪到最外层。
 * 监听器随传入的 ctx 释放；返回值供调用方提前撤销。
 */
export function installContextLimits<A>(ctx: LimitHost, resolve: (agent: A) => ContextLimits | undefined): () => void {
  const filterStep = async ({ agent }: { agent?: A }, next: () => Promise<any>) => {
    const decision = await next()
    if (agent === undefined || decision?.kind !== 'enter') return decision
    const limits = resolve(agent)
    return limits ? { ...decision, messages: limitMessages(decision.messages, limits) } : decision
  }
  const register = () => ctx.on?.('agent/pre-step', filterStep, { prepend: true })
  let offStep = register()
  const release = (off: unknown) => { if (typeof off === 'function') off() }
  const offAssembly = ctx.on?.('system-prompt/assemble', async (_input: unknown, context: { agent?: A }, next: () => Promise<any>) => {
    const assembly = await next()
    const limits = context.agent === undefined ? undefined : resolve(context.agent)
    if (!limits) return assembly
    // 派发按快照进行，这里换位只影响之后的派发。
    release(offStep)
    offStep = register()
    return limitAssembly(assembly, limits)
  }, { prepend: true })
  return () => { release(offStep); release(offAssembly) }
}
