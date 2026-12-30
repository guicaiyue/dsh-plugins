import type {
  ObserveInjectionCategory,
  ObserveInjectionMessage,
  ObserveInjectionsSection,
  ObserveSectionItem,
  ObserveSectionState,
  ObserveSystemPromptSection,
} from '../../shared/observe/types.ts'
import { asRecord, byteLength, clipText, finiteNumber, messageText } from './text.ts'

const SECTION_SOURCES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^horon:/, 'dsh-harness/memory'],
  [/^persona(:|$)/, '@deepseek-ai/dsh-persona'],
  [/^deployment:persona/, '@deepseek-ai/dsh-persona'],
  [/^tool:/, '@deepseek-ai/dsh-tools'],
  [/^mcp(-|:)/, 'MCP 服务器'],
  [/^team:/, '宿主 Agent Teams'],
  [/^harness:/, 'DSH 宿主'],
  [/^app:/, 'DSH Web'],
  [/^ui:/, 'DSH Web'],
  [/^context:/, 'DSH 上下文'],
]

export function inferSectionSource(name: string): string {
  for (const [pattern, source] of SECTION_SOURCES) if (pattern.test(name)) return source
  return '来源未确认'
}

export const INJECTION_KIND_LABELS: Readonly<Record<string, string>> = {
  'skill-catalog': '技能目录',
  'time-context': '时间上下文',
  'runtime-context': '运行上下文',
  'agent-instructions': '目录指令',
  'skill-invocation': '技能调用',
  horon: 'Horon 记忆提醒',
  'compact-checkpoint': '压缩检查点',
  'agent-message': 'Agent 消息',
  'subagent-settled': '子会话完成通知',
  'tool-jobs': '后台工具任务通知',
  'model-selection': '模型切换通知',
}

const INJECTION_KIND_SOURCES: Readonly<Record<string, string>> = {
  'skill-catalog': '@deepseek-ai/dsh-tool-skill',
  'skill-invocation': '@deepseek-ai/dsh-tool-skill',
  'time-context': '@deepseek-ai/dsh-time-context',
  'runtime-context': 'DSH 宿主运行上下文',
  'agent-instructions': '@deepseek-ai/dsh-agent-instructions',
  horon: 'dsh-harness/memory',
  'compact-checkpoint': 'DSH 上下文压缩',
  'agent-message': 'DSH Agent 消息',
  'subagent-settled': 'DSH 子代理',
  'tool-jobs': 'DSH 后台任务',
  'model-selection': 'DSH 模型选择',
}

const CONTEXT_KINDS = new Set([
  'skill-catalog', 'time-context', 'runtime-context', 'agent-instructions',
  'skill-invocation', 'horon', 'compact-checkpoint',
])
const NOTICE_KINDS = new Set(['agent-message', 'subagent-settled', 'tool-jobs', 'model-selection'])

function categoryOfKind(kind: string): ObserveInjectionCategory {
  if (CONTEXT_KINDS.has(kind)) return 'context'
  if (NOTICE_KINDS.has(kind)) return 'notice'
  return 'unclassified'
}

function userMessageOf(event: Record<string, unknown>): Record<string, unknown> | undefined {
  if (event.type !== 'user/message') return undefined
  const data = asRecord(event.data)
  if (data === undefined) return undefined
  return asRecord(data.message) ?? data
}

/** 系统提示词：`reset` 先清空、同名段落后写覆盖先写、正文取 `content[contentIndex].text`。 */
export function foldSystemPrompt(events: readonly unknown[]): ObserveSystemPromptSection {
  interface Row {
    name: string
    source: string
    order?: number
    rawText: string
    state: ObserveSectionState
  }
  const map = new Map<string, Row>()
  let unsectioned = 0
  let badSections = 0
  let unreadableSections = 0
  for (const rawEvent of events) {
    const event = asRecord(rawEvent)
    if (event?.type !== 'system/message') continue
    const data = asRecord(event.data)
    if (data === undefined) continue
    const message = asRecord(data.message) ?? data
    const source = asRecord(message.source)
    if (source?.kind !== 'system-prompt') continue
    if (source.reset === true) map.clear()
    const content = Array.isArray(message.content) ? message.content : []
    if (!Array.isArray(source.sections)) {
      const text = messageText(message.content)
      map.set('system:unsectioned', {
        name: 'system:unsectioned',
        source: '来源未确认',
        rawText: text,
        state: text.trim() === '' ? 'empty' : 'active',
      })
      unsectioned += 1
      continue
    }
    for (const rawSection of source.sections) {
      const section = asRecord(rawSection)
      if (section === undefined || typeof section.name !== 'string' || section.name === '') {
        badSections += 1
        continue
      }
      const name = section.name
      const index = finiteNumber(section.contentIndex)
      const block = index !== undefined && index >= 0 && index < content.length ? asRecord(content[index]) : undefined
      const candidate = typeof block?.text === 'string'
        ? block.text
        : typeof section.text === 'string' ? section.text : undefined
      let text = candidate ?? ''
      let state: ObserveSectionState
      if (section.state === 'retired') {
        state = 'retired'
      } else if (candidate === undefined || (block === undefined && index !== undefined)) {
        unreadableSections += 1
        text = ''
        state = 'incomplete'
      } else {
        state = text.trim() === '' ? 'empty' : 'active'
      }
      const order = finiteNumber(section.order)
      map.set(name, {
        name,
        source: inferSectionSource(name),
        ...(order !== undefined ? { order } : {}),
        rawText: text,
        state,
      })
    }
  }
  const rows = [...map.values()].sort((a, b) =>
    (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name))
  const items: ObserveSectionItem[] = rows.map((row) => {
    const clipped = clipText(row.rawText)
    return {
      name: row.name,
      source: row.source,
      ...(row.order !== undefined ? { order: row.order } : {}),
      bytes: clipped.bytes,
      text: clipped.text,
      ...(clipped.truncated ? { truncated: true } : {}),
      state: row.state,
    }
  })
  const active = items.filter((item) => item.state === 'active')
  const reasons: string[] = []
  if (unsectioned > 0) reasons.push(`${unsectioned} 条 system/message 没有 sections 分段，已把整条正文放入 system:unsectioned。`)
  if (badSections > 0) reasons.push(`${badSections} 个段落声明缺少名称，已略过。`)
  if (unreadableSections > 0) reasons.push(`${unreadableSections} 个非退役段落按 contentIndex 取不到正文块，已标为读取不完整而非空文本。`)
  return {
    complete: reasons.length === 0,
    reasons,
    items,
    activeCount: active.length,
    activeBytes: active.reduce((sum, item) => sum + item.bytes, 0),
  }
}

/**
 * 自动注入提示词 v3：所有 `source.kind !== 'user'` 的 user/message 展平为 `messages` 列表（带 sections 的按段拆条并带 `sectionName`），
 * 不再按组只留最近 20 条；按时间升序（同时间靠稳定排序保持事件先后顺序，无时间的排最前）。`groupMessageCounts` 仍按消息条数计（一条多段算 1 条）。
 */
export function foldInjections(events: readonly unknown[]): ObserveInjectionsSection {
  const flat: ObserveInjectionMessage[] = []
  const groupMessageCounts = { context: 0, notice: 0, unclassified: 0 }
  let unrecognizedCount = 0
  for (const rawEvent of events) {
    const event = asRecord(rawEvent)
    if (event === undefined || event.type !== 'user/message') continue
    const message = userMessageOf(event)
    const source = message === undefined ? undefined : asRecord(message.source)
    if (source === undefined) continue
    if (source.kind === 'user') continue
    if (message === undefined || typeof source.kind !== 'string' || source.kind === '' ||
        (!Array.isArray(message.content) && typeof message.content !== 'string')) {
      unrecognizedCount += 1
      continue
    }
    const kind = source.kind
    const time = finiteNumber(event.time)
    const label = INJECTION_KIND_LABELS[kind] ?? kind
    const category = categoryOfKind(kind)
    const sourcePlugin = typeof source.plugin === 'string' && source.plugin !== ''
      ? source.plugin
      : INJECTION_KIND_SOURCES[kind] ?? '未识别来源'
    const declared = Array.isArray(source.sections) ? source.sections : []
    const rows = declared.flatMap((raw) => {
      const section = asRecord(raw)
      if (section === undefined || typeof section.name !== 'string' || section.name === '') return []
      return [{ name: section.name, text: typeof section.text === 'string' ? section.text : messageText(message.content) }]
    })
    const parts = rows.length > 0
      ? rows.map((row) => ({ sectionName: row.name, raw: row.text }))
      : [{ sectionName: undefined, raw: messageText(message.content) }]
    groupMessageCounts[category] += 1
    for (const part of parts) {
      const clipped = clipText(part.raw)
      flat.push({
        ...(time !== undefined ? { time } : {}),
        kind,
        label,
        category,
        sourcePlugin,
        ...(part.sectionName !== undefined ? { sectionName: part.sectionName } : {}),
        text: clipped.text,
        bytes: clipped.bytes,
        ...(clipped.truncated ? { truncated: true } : {}),
      })
    }
  }
  // Array.prototype.sort 自 ES2019 起稳定：同时间（及同无时间）保持原事件先后顺序。
  flat.sort((a, b) => (a.time ?? Number.NEGATIVE_INFINITY) - (b.time ?? Number.NEGATIVE_INFINITY))
  const reasons = unrecognizedCount > 0
    ? [`${unrecognizedCount} 条非 user 的 user/message 无法识别（source.kind 不是字符串或 content 既不是数组也不是字符串），已计入无法识别的事件数并跳过正文折叠。`]
    : []
  return {
    complete: unrecognizedCount === 0,
    reasons,
    unrecognizedCount,
    groupMessageCounts,
    messages: flat,
  }
}
