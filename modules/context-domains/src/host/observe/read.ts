/**
 * 「会话观测」宿主读取层：从宿主服务取会话清单与事件数组，再交给纯函数折叠。
 * 取服务统一走 `serviceOf` 与 `native.ts` 的 `nativeAgents`；不在本文件里做折叠规则。
 */
import type {
  FoldSessionInput,
  ObserveSkillDetail,
  ObserveSessionDetail,
  ObserveSessionList,
  ObserveSessionSummary,
} from '../../shared/observe/types.ts'
import { OBSERVE_SESSION_LIMIT } from '../../shared/observe/types.ts'
import { presetLabel } from '../../shared/agents/preset-label.ts'
import { nativeAgents, nativePresets } from '../agents/native.ts'
import { currentHostPresetId } from '../agents/session-state.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import { foldSessionEvents, kindFromOrigin } from './fold.ts'
import { listFromSessionController, SESSION_ID_PATTERN } from './list-controller.ts'
import type { BlankVerifyOptions } from './blank-check.ts'
import type { TitleFillOptions } from './title-fill.ts'
import { asRecord, clipText, finiteNumber } from './text.ts'
import { resolveSkillContent } from '../skill-content.ts'
export { SESSION_ID_PATTERN } from './list-controller.ts'
export const SKILL_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/

interface SessionQueryLike {
  listSessions?(signal?: AbortSignal): Promise<unknown>
  readSession?(sessionId: string): Promise<unknown>
  readTitleSnapshots?(sessionIds: readonly string[], signal?: AbortSignal): Promise<unknown>
}
interface McpManagerLike {
  list?(): unknown
}

type McpHostInfo = FoldSessionInput['mcpHost']

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}


function liveAgentIds(ctx: HostCtx): Set<string> {
  const ids = new Set<string>()
  try {
    for (const agent of nativeAgents(ctx)?.list?.() ?? []) {
      if (typeof agent?.id === 'string') ids.add(agent.id)
    }
  } catch { /* agents 服务不可读时留空 */ }
  return ids
}

export function readMcpHost(ctx: HostCtx): McpHostInfo {
  const manager = serviceOf<McpManagerLike>(ctx, 'mcpManager')
  if (typeof manager?.list !== 'function') {
    return { available: false, reason: '宿主未提供 mcpManager 服务，未附当前连接状态。' }
  }
  try {
    const raw = manager.list()
    if (!Array.isArray(raw)) return { available: false, reason: '宿主 mcpManager.list() 未返回数组。' }
    const servers = raw.flatMap((item) => {
      const record = asRecord(item)
      if (record === undefined || typeof record.name !== 'string' || record.name === '') return []
      const status = asRecord(record.status)
      const state = nonEmptyString(status?.state) ?? 'unknown'
      const toolCount = finiteNumber(status?.toolCount)
      return [{ name: record.name, status: state, ...(toolCount !== undefined ? { toolCount } : {}) }]
    })
    return { available: true, servers }
  } catch {
    return { available: false, reason: '宿主 mcpManager.list() 调用失败。' }
  }
}

/** 会话清单：`sessionController.list` → `sessionQuery.listSessions`(+`readTitleSnapshots`) → `agents.list`。 */
export async function listObserveSessions(
  ctx: HostCtx,
  signal?: AbortSignal,
  verifyOptions: BlankVerifyOptions = {},
  titleOptions: TitleFillOptions = {},
): Promise<ObserveSessionList> {
  const list = await readSessionList(ctx, signal, verifyOptions, titleOptions)
  if (!list.sessions.some((item) => item.agentPreset)) return list
  try {
    const presets = await nativePresets(ctx)?.list?.()
    if (!presets) return list
    const names = new Map(presets.map(({ id, name }) => [id, name?.trim()]))
    const sessions = list.sessions.map((item) => {
      if (!item.agentPreset) return item
      const presetName = presetLabel(item.agentPreset, names.get(item.agentPreset))
      return presetName !== item.agentPreset ? { ...item, presetName } : item
    })
    return { ...list, sessions }
  } catch {
    return { ...list, warnings: [...list.warnings, '预设名称读取失败，部分预设以 ID 显示。'] }
  }
}

async function readSessionList(ctx: HostCtx, signal: AbortSignal | undefined, verifyOptions: BlankVerifyOptions, titleOptions: TitleFillOptions): Promise<ObserveSessionList> {
  const warnings: string[] = []
  const observedAt = () => new Date().toISOString()

  const primary = await listFromSessionController(ctx, signal, warnings, verifyOptions, titleOptions)
  if (primary !== undefined) return primary

  const query = serviceOf<SessionQueryLike>(ctx, 'sessionQuery')
  if (typeof query?.listSessions === 'function') {
    try {
      const records = await query.listSessions(signal)
      if (Array.isArray(records)) {
        const liveIds = liveAgentIds(ctx)
        const rows: { summary: ObserveSessionSummary; createdAt: number }[] = []
        for (const raw of records) {
          const rec = asRecord(raw)
          if (rec === undefined) continue
          const header = asRecord(rec.header) ?? (typeof rec.id === 'string' ? rec : undefined)
          const sessionId = nonEmptyString(header?.id)
          if (header === undefined || sessionId === undefined || !SESSION_ID_PATTERN.test(sessionId)) continue
          const parentSessionId = nonEmptyString(header.parentSession)
          const createdAt = finiteNumber(header.createdAt) ?? 0
          const origin = nonEmptyString(header.origin)
          const running = rec.live === true || liveIds.has(sessionId)
          const agent = safeAgent(ctx, sessionId)
          const preset = (agent && currentHostPresetId(ctx, agent)) ?? nonEmptyString(header.agentPreset)
          const cwd = nonEmptyString(header.cwd)
          rows.push({
            summary: {
              sessionId,
              kind: kindFromOrigin(origin),
              running,
              ...(cwd !== undefined ? { cwd } : {}),
              ...(preset !== undefined ? { agentPreset: preset } : {}),
              ...(parentSessionId !== undefined ? { parentSessionId } : {}),
              ...(origin !== undefined ? { origin } : {}),
              updatedAt: createdAt,
            },
            createdAt,
          })
        }
        rows.sort((a, b) => b.createdAt - a.createdAt || a.summary.sessionId.localeCompare(b.summary.sessionId))
        const total = rows.length
        const batch = rows.slice(0, OBSERVE_SESSION_LIMIT)
        const titles = new Map<string, string>()
        if (typeof query.readTitleSnapshots === 'function' && batch.length > 0) {
          try {
            const observed = await query.readTitleSnapshots(batch.map((row) => row.summary.sessionId), signal)
            if (Array.isArray(observed)) {
              for (const entry of observed) {
                const item = asRecord(entry)
                const id = nonEmptyString(item?.sessionId)
                const title = nonEmptyString(asRecord(asRecord(item?.value)?.title)?.title)
                if (item?.status === 'fulfilled' && id !== undefined && title !== undefined) titles.set(id, title)
              }
            }
          } catch {
            warnings.push('readTitleSnapshots 读取失败，部分会话未显示标题。')
          }
        } else if (typeof query.readTitleSnapshots !== 'function') {
          warnings.push('宿主 sessionQuery 不支持 readTitleSnapshots，清单未附标题。')
        }
        warnings.push('未使用 sessionController.list：清单按创建时间排序，且无法可靠筛除未运行的空白会话。')
        return {
          sessions: batch.map((row) => titles.has(row.summary.sessionId)
            ? { ...row.summary, title: titles.get(row.summary.sessionId)! }
            : row.summary),
          total,
          limit: OBSERVE_SESSION_LIMIT,
          truncated: total > OBSERVE_SESSION_LIMIT,
          source: 'sessionQuery.listSessions+readTitleSnapshots',
          degraded: true,
          warnings,
          observedAt: observedAt(),
        }
      }
      warnings.push('sessionQuery.listSessions 返回了无法识别的形状，已退回运行中会话列表。')
    } catch {
      warnings.push('sessionQuery.listSessions 调用失败，已退回运行中会话列表。')
    }
  }

  const agents = nativeAgents(ctx)?.list?.()
  if (Array.isArray(agents)) {
    warnings.push('已退回到 agents.list()：只列出当前运行中的会话。')
    const rows: ObserveSessionSummary[] = []
    for (const agent of agents) {
      const sessionId = nonEmptyString(agent?.id)
      if (sessionId === undefined || !SESSION_ID_PATTERN.test(sessionId)) continue
      const sessionHeader = agent.session?.header as Record<string, unknown> | undefined
      const parentSessionId = nonEmptyString(sessionHeader?.parentSession)
      const cwd = nonEmptyString(sessionHeader?.cwd)
      const preset = currentHostPresetId(ctx, agent) ?? nonEmptyString(sessionHeader?.agentPreset)
      const origin = nonEmptyString(sessionHeader?.origin)
      rows.push({
        sessionId,
        kind: kindFromOrigin(sessionHeader?.origin),
        running: true,
        ...(cwd !== undefined ? { cwd } : {}),
        ...(preset !== undefined ? { agentPreset: preset } : {}),
        ...(parentSessionId !== undefined ? { parentSessionId } : {}),
        ...(origin !== undefined ? { origin } : {}),
      })
    }
    rows.sort((a, b) => a.sessionId.localeCompare(b.sessionId))
    return {
      sessions: rows.slice(0, OBSERVE_SESSION_LIMIT),
      total: rows.length,
      limit: OBSERVE_SESSION_LIMIT,
      truncated: rows.length > OBSERVE_SESSION_LIMIT,
      source: 'agents.list',
      degraded: true,
      warnings,
      observedAt: observedAt(),
    }
  }

  return {
    sessions: [],
    total: 0,
    limit: OBSERVE_SESSION_LIMIT,
    truncated: false,
    source: 'none',
    degraded: true,
    warnings: [...warnings, '宿主没有可读取会话清单的服务。'],
    observedAt: observedAt(),
  }
}

function safeAgent(ctx: HostCtx, sessionId: string) {
  try {
    return nativeAgents(ctx)?.get?.(sessionId)
  } catch {
    return undefined
  }
}

function isNotFoundError(error: unknown): boolean {
  const code = asRecord(error)?.code
  if (code === 'SESSION_QUERY_SESSION_NOT_FOUND') return true
  const message = error instanceof Error ? error.message : ''
  return /session .* not found|session not found/i.test(message)
}

function markAllIncomplete(detail: ObserveSessionDetail, reason: string): ObserveSessionDetail {
  const patch = <T extends { complete: boolean; reasons: readonly string[] }>(section: T): T => ({
    ...section,
    complete: false,
    reasons: [...section.reasons, reason],
  })
  return {
    ...detail,
    readWarnings: [...detail.readWarnings, reason],
    systemPrompt: patch(detail.systemPrompt),
    injections: patch(detail.injections),
    userMessages: patch(detail.userMessages),
    tools: patch(detail.tools),
    mcp: patch(detail.mcp),
    skills: patch(detail.skills),
  }
}

/** 单条会话详情：优先 `sessionQuery.readSession`，退回 `agents.get(id).session.readEvents()`（含继承前缀）。 */
export async function readObserveSession(
  ctx: HostCtx,
  sessionId: string,
  signal?: AbortSignal,
): Promise<{ found: boolean; detail?: ObserveSessionDetail }> {
  const query = serviceOf<SessionQueryLike>(ctx, 'sessionQuery')
  const mcpHost = readMcpHost(ctx)
  const warnings: string[] = []
  let queryNotFound = false
  let queryFailed = false

  if (typeof query?.readSession === 'function') {
    try {
      const snapshot = await query.readSession(sessionId)
      const rec = asRecord(snapshot)
      if (rec !== undefined && Array.isArray(rec.events)) {
        const header = asRecord(rec.session) ?? {}
        const inheritedEventCount = finiteNumber(rec.inheritedEventCount) ?? 0
        const live = safeAgent(ctx, sessionId)
        const detail = foldSessionEvents(rec.events, {
          sessionId,
          header,
          inheritedEventCount,
          running: live !== undefined,
          mcpHost,
        })
        return {
          found: true,
          detail: {
            ...detail,
            readSource: 'sessionQuery.readSession',
            readWarnings: warnings,
          },
        }
      }
      queryFailed = true
      warnings.push('sessionQuery.readSession 返回了无法识别的形状。')
    } catch (error) {
      if (isNotFoundError(error)) queryNotFound = true
      else {
        queryFailed = true
        warnings.push('sessionQuery.readSession 读取失败，已尝试运行中会话读取路径。')
      }
    }
  }

  const agent = safeAgent(ctx, sessionId)
  const session = agent?.session as
    | { header?: Record<string, unknown>; inheritedEventCount?: unknown; readEvents?: (from?: number) => unknown }
    | undefined
  if (agent !== undefined && typeof session?.readEvents === 'function') {
    try {
      // 不传 fromSeq（默认 0），包含分叉继承的前缀事件；0.3 同步数组与 0.4 Promise 都先 await 再判数组。
      const events: unknown = await session.readEvents()
      if (Array.isArray(events)) {
        const detail = foldSessionEvents(events, {
          sessionId,
          header: (session.header as Record<string, unknown> | undefined) ?? {},
          inheritedEventCount: finiteNumber(session.inheritedEventCount) ?? 0,
          running: true,
          mcpHost,
        })
        return {
          found: true,
          detail: {
            ...detail,
            readSource: 'agents.get.session.readEvents',
            readWarnings: warnings,
          },
        }
      }
      warnings.push('Session.readEvents() 返回的不是数组。')
    } catch {
      warnings.push('Session.readEvents() 读取会话事件失败。')
    }
  }

  // 两条事件路径都没拿到：确认会话是否真的不存在（404）还是存在但读不出（降级详情）。
  if (typeof query?.listSessions === 'function') {
    try {
      const records = await query.listSessions(signal)
      const match = Array.isArray(records)
        ? records.find((raw) => {
          const rec = asRecord(raw)
          const header = asRecord(rec?.header) ?? (typeof rec?.id === 'string' ? rec : undefined)
          return header?.id === sessionId
        })
        : undefined
      if (match !== undefined) {
        const rec = asRecord(match)!
        const header = asRecord(rec.header) ?? rec
        const detail = foldSessionEvents([], { sessionId, header, running: rec.live === true, mcpHost })
        return {
          found: true,
          detail: {
            ...markAllIncomplete(detail, '会话在清单中存在，但事件日志不可读，六个分区均未读到内容。'),
            readSource: 'unreadable',
            readWarnings: [...warnings, ...(queryFailed && !queryNotFound ? ['sessionQuery.readSession 读取失败。'] : [])],
          },
        }
      }
    } catch { /* 清单也不可读时按未找到处理 */ }
  }
  return { found: false }
}
/** 只读读取宿主 skill 正文（与 POST /skill/read 共用 resolveSkillContent，覆盖 preset 作用域）；服务缺失/找不到/不可读/抛错如实分开返回。 */
export async function readObserveSkillContent(ctx: HostCtx, name: string, cwd?: string): Promise<ObserveSkillDetail> {
  if (serviceOf(ctx, 'skills') === undefined) return { available: false, reason: '宿主 skills 服务不可用' }
  try {
    const hit = await resolveSkillContent(ctx, name, { ...(cwd !== undefined ? { cwd } : {}), legacyStrict: false })
    if (!hit.ok) {
      return {
        available: false,
        reason: hit.kind === 'not-found'
          ? '宿主当前技能目录里找不到该技能（可能来自该会话的 Preset 作用域，或已被移除）'
          : '找到该技能但正文不可读（磁盘 SKILL.md 与技能注册表均未返回正文）',
      }
    }
    const clipped = clipText(hit.content)
    return {
      available: true,
      name,
      description: hit.description ?? '',
      whenToUse: hit.whenToUse ?? '',
      content: clipped.text,
      bytes: clipped.bytes,
      ...(clipped.truncated ? { truncated: true } : {}),
      source: hit.source,
      ...(hit.path !== undefined ? { path: hit.path } : {}),
      ...(hit.provider !== undefined ? { provider: hit.provider } : {}),
    }
  } catch (cause) {
    return { available: false, reason: `读取技能内容失败：${cause instanceof Error ? cause.message : String(cause)}` }
  }
}
