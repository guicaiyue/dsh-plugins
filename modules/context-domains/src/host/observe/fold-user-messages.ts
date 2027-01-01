/**
 * 「用户消息」纯折叠：把投递给模型的 `user/message`（人类输入与任务提示词）单独成区。
 *
 * 与 `fold-prompts.ts` 的 `foldInjections` 严格互斥：
 * - `source` 存在且 `source.kind !== 'user'` → 归「自动注入提示词」，本分区跳过；
 * - `source` 缺省（持久化 v4 日志常见，如 archify 每张图的建模要求）或 `source.kind === 'user'` → 归本分区。
 * 两边都不会重复计入同一条消息。
 */
import type {
  ObserveUserMessageItem,
  ObserveUserMessageSource,
  ObserveUserMessagesSection,
} from '../../shared/observe/types.ts'
import { asRecord, clipText, finiteNumber, messageText } from './text.ts'

export const USER_MESSAGE_LABELS: Readonly<Record<ObserveUserMessageSource, string>> = {
  user: '用户输入',
  unlabeled: '任务输入',
}

/** 消息角色：`data.message.role` 优先，退回 `data.role`；都没有时按 user 处理（老日志常不写 role）。 */
function roleOf(message: Record<string, unknown>, data: Record<string, unknown>): string | undefined {
  if (typeof message.role === 'string' && message.role !== '') return message.role
  if (typeof data.role === 'string' && data.role !== '') return data.role
  return undefined
}

export function foldUserMessages(events: readonly unknown[]): ObserveUserMessagesSection {
  const items: ObserveUserMessageItem[] = []
  let badContent = 0
  let badRole = 0
  // 折叠事件里此前出现的 turn/start 条数：作为没有 data.turn 时的轮次推定。
  let turnNo = 0
  for (const rawEvent of events) {
    const event = asRecord(rawEvent)
    if (event === undefined) continue
    if (event.type === 'turn/start') {
      turnNo += 1
      continue
    }
    if (event.type !== 'user/message') continue
    const data = asRecord(event.data)
    if (data === undefined) continue
    const message = asRecord(data.message) ?? data
    const source = asRecord(message.source)
    if (source !== undefined && source.kind !== 'user') continue
    const role = roleOf(message, data)
    if (role !== undefined && role !== 'user') {
      badRole += 1
      continue
    }
    const content = message.content
    if (!Array.isArray(content) && typeof content !== 'string') {
      badContent += 1
      continue
    }
    const clipped = clipText(messageText(content))
    const time = finiteNumber(event.time)
    const turn = finiteNumber(data.turn) ?? (turnNo > 0 ? turnNo : undefined)
    const sourceKind: ObserveUserMessageSource = source?.kind === 'user' ? 'user' : 'unlabeled'
    items.push({
      index: items.length + 1,
      ...(time !== undefined ? { time } : {}),
      ...(turn !== undefined ? { turn } : {}),
      sourceKind,
      label: USER_MESSAGE_LABELS[sourceKind],
      text: clipped.text,
      bytes: clipped.bytes,
      ...(clipped.truncated ? { truncated: true } : {}),
    })
  }
  const reasons: string[] = []
  if (badContent > 0) {
    reasons.push(`${badContent} 条用户消息的 content 既不是数组也不是字符串，已跳过正文折叠。`)
  }
  if (badRole > 0) {
    reasons.push(`${badRole} 条 user/message 的 role 不是 user，未计入用户消息。`)
  }
  return {
    complete: reasons.length === 0,
    reasons,
    unrecognizedCount: badContent + badRole,
    items,
  }
}
