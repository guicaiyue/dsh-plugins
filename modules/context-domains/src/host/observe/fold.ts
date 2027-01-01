/**
 * 「会话观测」纯折叠：只消费已提交的会话事件数组，不访问宿主服务、不调用 systemPrompt.assemble。
 * 传入的 `events` 应包含分叉继承的前缀事件（模型上下文里有它们）。
 */
import type { FoldSessionInput, ObserveSessionDetail, ObserveSessionKind } from '../../shared/observe/types.ts'
import { foldInjections, foldSystemPrompt } from './fold-prompts.ts'
import { foldUserMessages } from './fold-user-messages.ts'
import { foldMcp, foldSkills, foldTools } from './fold-capabilities.ts'
import { asRecord, finiteNumber } from './text.ts'

/** 会话分类只看 `header.origin`：`parentSession` 也可能是 side/rewind/fork，不能据此判子会话。 */
export function kindFromOrigin(origin: unknown): ObserveSessionKind {
  if (origin === 'subagent') return 'subagent'
  if (origin === 'side') return 'side'
  if (origin === 'rewind') return 'rewind'
  return 'main'
}

function foldModelAndTitle(events: readonly unknown[]): {
  model?: { provider: string; model: string; contextWindow?: number }
  title?: string
} {
  let model: { provider: string; model: string; contextWindow?: number } | undefined
  let headerModel: { provider: string; model: string } | undefined
  let title: string | undefined
  for (const rawEvent of events) {
    const event = asRecord(rawEvent)
    if (event === undefined) continue
    const data = asRecord(event.data)
    if (data === undefined) continue
    if (event.type === 'request/context') {
      if (typeof data.provider === 'string' && data.provider !== '' && typeof data.model === 'string' && data.model !== '') {
        const contextWindow = finiteNumber(data.contextWindow)
        model = {
          provider: data.provider,
          model: data.model,
          ...(contextWindow !== undefined ? { contextWindow } : {}),
        }
      }
    } else if (event.type === 'request/header') {
      const config = asRecord(asRecord(data.header)?.config)
      if (typeof config?.provider === 'string' && config.provider !== '' && typeof config.model === 'string' && config.model !== '') {
        headerModel = { provider: config.provider, model: config.model }
      }
    } else if (event.type === 'session/title') {
      if (typeof data.title === 'string' && data.title !== '') title = data.title
    }
  }
  return {
    ...(model !== undefined ? { model } : headerModel !== undefined ? { model: headerModel } : {}),
    ...(title !== undefined ? { title } : {}),
  }
}

export function foldSessionEvents(
  events: readonly unknown[],
  input: FoldSessionInput,
): ObserveSessionDetail {
  const header = input.header ?? {}
  const systemPrompt = foldSystemPrompt(events)
  const injections = foldInjections(events)
  const userMessages = foldUserMessages(events)
  const tools = foldTools(events, input.mcpHost)
  const mcp = foldMcp({ sections: systemPrompt.items, tools: tools.items, mcpHost: input.mcpHost })
  const skills = foldSkills(events)
  const { model, title: eventTitle } = foldModelAndTitle(events)

  let lastEventTime: number | undefined
  for (const rawEvent of events) {
    const time = finiteNumber(asRecord(rawEvent)?.time)
    if (time !== undefined && (lastEventTime === undefined || time > lastEventTime)) lastEventTime = time
  }

  const origin = typeof header.origin === 'string' ? header.origin : undefined
  const parentSessionId = typeof header.parentSession === 'string' && header.parentSession !== ''
    ? header.parentSession
    : undefined
  const preset = typeof header.agentPreset === 'string' && header.agentPreset !== '' ? header.agentPreset : undefined
  const cwd = typeof header.cwd === 'string' && header.cwd !== '' ? header.cwd : undefined
  const delegationDepth = finiteNumber(header.delegationDepth)
  const title = input.title ?? eventTitle

  return {
    session: {
      sessionId: input.sessionId,
      kind: kindFromOrigin(origin),
      running: input.running === true,
      ...(title !== undefined ? { title } : {}),
      ...(preset !== undefined ? { preset } : {}),
      ...(cwd !== undefined ? { cwd } : {}),
      ...(model !== undefined ? { model } : {}),
      isSeeded: header.isSeeded === true,
      ...(origin !== undefined ? { origin } : {}),
      ...(parentSessionId !== undefined ? { parentSessionId } : {}),
      ...(delegationDepth !== undefined ? { delegationDepth } : {}),
      ...(lastEventTime !== undefined ? { lastEventTime } : {}),
    },
    inheritedEventCount: finiteNumber(input.inheritedEventCount) ?? 0,
    eventCount: events.length,
    readSource: 'foldSessionEvents',
    readWarnings: [],
    observedAt: new Date().toISOString(),
    systemPrompt,
    injections,
    userMessages,
    tools,
    mcp,
    skills,
  }
}
