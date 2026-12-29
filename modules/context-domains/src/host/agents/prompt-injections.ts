/**
 * 「提示词注入」观测：读某个 Preset 的运行会话里**已经提交**的系统提示词段落
 * 与请求前置注入消息，供「查看组成 → 提示词注入」按需展示。
 *
 * 只读会话事件（`Session.readEvents`），不调用 `systemPrompt.assemble`：
 * 组装会触发宿主 waterfall 与其他插件的副作用，而页面要的是模型真正收到的正文。
 * 没有运行中的会话时返回空列表并标 `complete: false`，由页面说明「先启动会话」。
 */
import type { AgentDefinition, AgentPromptInjections, AgentPromptPart, AgentPromptSession } from '../../shared/agents/types.ts'
import { staticPromptSources } from './prompt-sources.ts'
import type { HostCtx } from '../types.ts'
import { nativeAgents, nativePresets, type NativeAgent } from './native.ts'

/** 单条正文的展示上限；超出只标截断，不改变「模型确实收到过全文」这一事实。 */
const MAX_PART_BYTES = 16 * 1024
const MAX_PARTS = 80
const NAME = /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,159}$/

interface HostEvent {
  type?: unknown
  time?: unknown
  data?: unknown
}

interface HostMessage {
  content?: unknown
  source?: unknown
}

/** 会话里可能出现的前置注入消息来源；不在此表的消息（用户、agent 转述）不算提示词注入。 */
const MESSAGE_SOURCES: Readonly<Record<string, { source: string; detail: string }>> = {
  'skill-catalog': { source: '@deepseek-ai/dsh-tool-skill', detail: '技能目录：宿主按会话目录与名单生成，后一条替换前一条。' },
  'skill-invocation': { source: '@deepseek-ai/dsh-tool-skill', detail: '技能正文：用户或模型显式调用技能时注入。' },
  'time-context': { source: '@deepseek-ai/dsh-time-context', detail: '时间快照：按轮次与步骤在请求前注入。' },
  'horon': { source: 'dsh-harness/memory', detail: 'Horon 提醒或拦截：记忆模块生命周期钩子注入。' },
  'runtime-context': { source: 'DSH 宿主运行上下文', detail: '运行事实：工作目录、沙箱与审批等。' },
  'agent-instructions': { source: '@deepseek-ai/dsh-agent-instructions', detail: '目录指令：用户与项目规则。' },
}

/** 系统提示词段落名 → 可能的注册来源。按名字推定，仅作线索。 */
const SECTION_SOURCES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^horon:/, 'dsh-harness/memory'],
  [/^persona(:|$)/, '@deepseek-ai/dsh-persona'],
  [/^tool:/, '@deepseek-ai/dsh-tools'],
  [/^mcp(-|:)/, 'MCP 服务器'],
  [/^team:/, '宿主 Agent Teams'],
  [/^harness:/, 'DSH 宿主'],
  [/^app:/, 'DSH Web'],
  [/^ui:/, 'DSH Web'],
]

function sectionSource(name: string): string {
  for (const [pattern, source] of SECTION_SOURCES) if (pattern.test(name)) return source
  return 'DSH 宿主'
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
}

/** 消息正文：只取 text 块，拼接成纯文本。 */
export function messageText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap((block) => {
    const record = asRecord(block)
    return record?.type === 'text' && typeof record.text === 'string' ? [record.text] : []
  }).join('\n')
}

function clip(value: string): { text: string; bytes: number; truncated: boolean } {
  const bytes = Buffer.byteLength(value, 'utf8')
  if (bytes <= MAX_PART_BYTES) return { text: value, bytes, truncated: false }
  // 按字节切会切坏多字节字符，只丢掉替换符；截断标记交给页面。
  return { text: Buffer.from(value, 'utf8').subarray(0, MAX_PART_BYTES).toString('utf8').replace(/\uFFFD+$/, ''), bytes, truncated: true }
}

function part(input: {
  name: string
  kind: AgentPromptPart['kind']
  origin?: string
  source: string
  order?: number
  text: string
  state?: AgentPromptPart['state']
  detail?: string
}): AgentPromptPart {
  const { text, bytes, truncated } = clip(input.text)
  const state = input.state ?? (input.text.trim() === '' ? 'empty' : 'active')
  return {
    name: input.name, kind: input.kind, source: input.source, state, bytes, text,
    ...(input.origin === undefined ? {} : { origin: input.origin }),
    ...(input.order === undefined ? {} : { order: input.order }),
    ...(truncated ? { truncated } : {}),
    ...(input.detail === undefined ? {} : { detail: input.detail }),
    ...(state === 'empty' ? { detail: input.detail ?? '此会话中该段落正文为空。' } : {}),
  }
}

function presetOf(ctx: HostCtx, agent: NativeAgent): string | undefined {
  try {
    const composed = agent.ctx ? nativePresets(ctx)?.composedPreset?.(agent.ctx) : undefined
    if (typeof composed === 'string' && composed !== '') return composed
  } catch { /* 读不到组合代际时退回会话头 */ }
  const recorded = agent.session?.header?.agentPreset
  return typeof recorded === 'string' && recorded !== '' ? recorded : undefined
}

interface HostSession {
  /** 0.3 同步返回数组；0.4 起返回 Promise，两种形状都认。 */
  readEvents?: (fromSeq?: number, toSeqExclusive?: number) => unknown
  inheritedEventCount?: unknown
}

async function sessionEvents(agent: NativeAgent): Promise<ReadonlyArray<unknown> | undefined> {
  const session = agent.session as unknown as HostSession | undefined
  if (typeof session?.readEvents !== 'function') return undefined
  const from = typeof session.inheritedEventCount === 'number' ? session.inheritedEventCount : undefined
  try {
    const value = await session.readEvents(from)
    return Array.isArray(value) ? value : undefined
  } catch {
    return undefined
  }
}

interface ScannedSession {
  sections: AgentPromptPart[]
  messages: AgentPromptPart[]
  observedAt?: number
}

function scan(events: ReadonlyArray<unknown>): ScannedSession {
  const sections = new Map<string, AgentPromptPart>()
  const messages = new Map<string, AgentPromptPart>()
  let observedAt: number | undefined
  for (const entry of events) {
    const event = asRecord(entry)
    if (event === undefined) continue
    if (typeof event.time === 'number' && (observedAt === undefined || event.time > observedAt)) observedAt = event.time
    const data = asRecord(event.data)
    if (data === undefined) continue
    if (event.type === 'system/message') {
      const message = asRecord(data.message)
      const source = asRecord(message?.source)
      if (source?.kind !== 'system-prompt' || !Array.isArray(source.sections)) continue
      if (source.reset === true) sections.clear()
      const content = Array.isArray(message?.content) ? message.content as ReadonlyArray<unknown> : []
      for (const raw of source.sections) {
        const section = asRecord(raw)
        if (section === undefined) continue
        const name = section.name
        if (typeof name !== 'string' || !NAME.test(name)) continue
        const index = section.contentIndex
        const block = typeof index === 'number' ? asRecord(content[index]) : undefined
        const text = typeof block?.text === 'string' ? block.text : ''
        const order = typeof section.order === 'number' && Number.isFinite(section.order) ? section.order : undefined
        const retired = section.state === 'retired'
        sections.set(name, part({
          name, kind: 'section', source: sectionSource(name), text,
          ...(order === undefined ? {} : { order }),
          ...(retired ? { state: 'retired' as const, detail: '此段落已退役：后续请求不再包含它。' } : {}),
        }))
      }
      continue
    }
    if (event.type !== 'user/message') continue
    // user/message 的 data 有时是消息本身，有时包在 message 里；两种形状都认。
    const message = (asRecord(data.message) ?? data) as HostMessage
    const source = asRecord(message.source)
    const kind = source?.kind
    if (typeof kind !== 'string' || !Object.hasOwn(MESSAGE_SOURCES, kind)) continue
    const info = MESSAGE_SOURCES[kind]!
    const declared = Array.isArray(source?.sections) ? source.sections : []
    const rows = declared.flatMap((raw) => {
      const section = asRecord(raw)
      return typeof section?.name === 'string' && NAME.test(section.name)
        ? [{ name: section.name, text: typeof section.text === 'string' ? section.text : '' }] : []
    })
    if (rows.length > 0) {
      for (const row of rows) {
        messages.set(row.name, part({
          name: row.name, kind: 'message', origin: kind, source: info.source, text: row.text, detail: info.detail,
        }))
      }
      continue
    }
    messages.set(kind, part({
      name: kind, kind: 'message', origin: kind, source: info.source, text: messageText(message.content), detail: info.detail,
    }))
  }
  return {
    sections: [...sections.values()].sort((left, right) => (left.order ?? 0) - (right.order ?? 0) || left.name.localeCompare(right.name)),
    messages: [...messages.values()].sort((left, right) => left.name.localeCompare(right.name)),
    ...(observedAt === undefined ? {} : { observedAt }),
  }
}

/**
 * 读一个 Preset 的提示词注入。
 *
 * 只观测**运行中的**会话：没有会话就没有可核对的正文，接口返回空列表，
 * 页面按「未采集」显示，不用配置推断冒充模型实际收到的内容。
 */
export async function readPromptInjections(
  ctx: HostCtx,
  input: { presetId: string; sessionId?: string | undefined },
  definition?: AgentDefinition,
): Promise<AgentPromptInjections> {
  const observed = collect(ctx, input).catch((cause: unknown) => {
    // 会话事件读不出来不是致命错误：页面显示「未读全」，日志留一处原因。
    ctx.logger?.warn?.('[context-domains] 无法读取提示词注入。', cause)
    return {
      presetId: input.presetId, observedAt: new Date().toISOString(), complete: false, sessions: [], sections: [], messages: [],
    }
  })
  const sources = await staticPromptSources(ctx, input.presetId, definition).catch(() => ({
    staticSources: [], staticWarning: '静态来源读取失败，请以会话观测为准。',
  }))
  return { ...await observed, ...sources }
}

async function collect(
  ctx: HostCtx,
  input: { presetId: string; sessionId?: string | undefined },
): Promise<AgentPromptInjections> {
  const found: { session: AgentPromptSession; agent: NativeAgent }[] = []
  for (const agent of nativeAgents(ctx)?.list?.() ?? []) {
    if (typeof agent?.id !== 'string' || presetOf(ctx, agent) !== input.presetId) continue
    const parent = agent.session?.header?.parentSession
    found.push({
      agent,
      session: {
        sessionId: agent.id,
        parentSessionId: typeof parent === 'string' ? parent : null,
        main: typeof parent !== 'string',
      },
    })
  }
  found.sort((left, right) =>
    Number(right.session.main) - Number(left.session.main) || left.session.sessionId.localeCompare(right.session.sessionId))
  const sessions = found.map((item) => item.session)
  const chosen = input.sessionId === undefined
    ? found.find((item) => item.session.main) ?? found[0]
    : found.find((item) => item.session.sessionId === input.sessionId)
  const observedAt = new Date().toISOString()
  if (chosen === undefined) return { presetId: input.presetId, observedAt, complete: false, sessions, sections: [], messages: [] }
  const events = await sessionEvents(chosen.agent)
  if (events === undefined) {
    return { presetId: input.presetId, sessionId: chosen.session.sessionId, observedAt, complete: false, sessions, sections: [], messages: [] }
  }
  const scanned = scan(events)
  const total = scanned.sections.length + scanned.messages.length
  const sections = scanned.sections.slice(0, MAX_PARTS)
  const messages = scanned.messages.slice(0, Math.max(0, MAX_PARTS - sections.length))
  return {
    presetId: input.presetId,
    sessionId: chosen.session.sessionId,
    observedAt: scanned.observedAt === undefined ? observedAt : new Date(scanned.observedAt).toISOString(),
    complete: events.length > 0 && total <= MAX_PARTS,
    sessions,
    sections,
    messages,
  }
}
