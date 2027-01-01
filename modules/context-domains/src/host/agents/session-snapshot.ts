/**
 * Preset「查看组成」的会话快照读取：按已提交事件折叠某 Preset 最近一次实际发出过模型请求的会话。
 *
 * 只读 `sessionController.list` / `sessionQuery` / 运行中 agent 的事件日志，不调用
 * `systemPrompt.assemble`，不用 `acquireScope` 猜测工具或技能，也不激活任何会话。
 */
import type {
  AgentPresetSessionSnapshot,
  PresetSessionCandidate,
  PresetSessionSnapshotSource,
} from '../../shared/agents/session-snapshot.ts'
import { PRESET_SESSION_LIMIT } from '../../shared/agents/session-snapshot.ts'
import type { ObserveSessionDetail } from '../../shared/observe/types.ts'
import { foldPresetEvents } from '../observe/fold-preset.ts'
import { foldSessionEvents, kindFromOrigin } from '../observe/fold.ts'
import { readMcpHost, SESSION_ID_PATTERN } from '../observe/read.ts'
import { asRecord, finiteNumber } from '../observe/text.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import { AgentError } from './errors.ts'
import { nativeAgents } from './native.ts'

interface Candidate {
  sessionId: string
  updatedAt: number
  running: boolean
  parentSessionId?: string
  origin?: string
  headerPreset?: string
  projectedPreset?: string
  title?: string
  cwd?: string
}

interface SessionPayload {
  events: unknown[]
  header: Record<string, unknown>
  inheritedEventCount: number
}

interface Match {
  candidate: Candidate
  payload: SessionPayload
  currentPreset: string
  initialPreset?: string
  lastRequestAt?: number
}

const BATCH_SIZE = 6
const MIN_CANDIDATES_TO_READ = 12
const MAX_CANDIDATES_TO_READ = 60

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function lineage(origin: unknown, parent: unknown) {
  const parentSessionId = nonEmpty(parent)
  return { ...(typeof origin === 'string' ? { origin } : {}), ...(parentSessionId ? { parentSessionId } : {}) }
}

function safeAgent(ctx: HostCtx, sessionId: string): NativeAgentLike | undefined {
  try { return nativeAgents(ctx)?.get?.(sessionId) } catch { return undefined }
}

interface NativeAgentLike {
  id?: unknown
  session?: {
    header?: Record<string, unknown>
    inheritedEventCount?: unknown
    readEvents?: (from?: number) => unknown
  }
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

/** 候选清单：优先 `sessionController.list`（带 lastPromptAt 推导的 updatedAt 与预设投影），退回 `sessionQuery.listSessions` 与在线 agent。 */
export async function listPresetSnapshotCandidates(ctx: HostCtx, signal?: AbortSignal): Promise<Candidate[]> {
  const controller = serviceOf<{ list?(request: unknown, s?: AbortSignal): Promise<unknown> }>(ctx, 'sessionController')
  if (typeof controller?.list === 'function') {
    try {
      const result = await controller.list({}, signal)
      const record = asRecord(result)
      const items = Array.isArray(result) ? result : Array.isArray(record?.items) ? record.items : undefined
      if (Array.isArray(items)) {
        const liveIds = liveAgentIds(ctx)
        const rows: Candidate[] = []
        for (const raw of items) {
          const item = asRecord(raw)
          const sessionId = nonEmpty(item?.sessionId)
          if (item === undefined || sessionId === undefined || !SESSION_ID_PATTERN.test(sessionId)) continue
          const values = asRecord(asRecord(item.projections)?.values)
          const title = nonEmpty(values?.title)
          const cwd = nonEmpty(item.cwd)
          const projectedPreset = nonEmpty(values?.agentPreset)
          rows.push({
            sessionId,
            updatedAt: finiteNumber(item.updatedAt) ?? 0,
            running: item.running === true || liveIds.has(sessionId),
            ...lineage(item.origin, item.parentSessionId),
            ...(projectedPreset !== undefined ? { projectedPreset } : {}),
            ...(title !== undefined ? { title } : {}),
            ...(cwd !== undefined ? { cwd } : {}),
          })
        }
        return sortCandidates(rows)
      }
    } catch { /* 退回 sessionQuery.listSessions */ }
  }

  const query = serviceOf<{ listSessions?(s?: AbortSignal): Promise<unknown> }>(ctx, 'sessionQuery')
  if (typeof query?.listSessions === 'function') {
    try {
      const records = await query.listSessions(signal)
      if (Array.isArray(records)) {
        const liveIds = liveAgentIds(ctx)
        const rows: Candidate[] = []
        for (const raw of records) {
          const rec = asRecord(raw)
          const header = asRecord(rec?.header) ?? (rec !== undefined && typeof rec.id === 'string' ? rec : undefined)
          const sessionId = nonEmpty(header?.id)
          if (header === undefined || sessionId === undefined || !SESSION_ID_PATTERN.test(sessionId)) continue
          const headerPreset = nonEmpty(header.agentPreset)
          const cwd = nonEmpty(header.cwd)
          rows.push({
            sessionId,
            updatedAt: finiteNumber(header.createdAt) ?? 0,
            running: rec?.live === true || liveIds.has(sessionId),
            ...lineage(header.origin, header.parentSession),
            ...(headerPreset !== undefined ? { headerPreset } : {}),
            ...(cwd !== undefined ? { cwd } : {}),
          })
        }
        return sortCandidates(rows)
      }
    } catch { /* 退回运行中 agents */ }
  }

  const live: Candidate[] = []
  try {
    for (const agent of (nativeAgents(ctx)?.list?.() ?? []) as NativeAgentLike[]) {
      const sessionId = nonEmpty(agent?.id)
      if (sessionId === undefined || !SESSION_ID_PATTERN.test(sessionId)) continue
      const header = agent.session?.header ?? {}
      const headerPreset = nonEmpty(header.agentPreset)
      const cwd = nonEmpty(header.cwd)
      live.push({
        sessionId, updatedAt: 0, running: true,
        ...lineage(header.origin, header.parentSession),
        ...(headerPreset !== undefined ? { headerPreset } : {}),
        ...(cwd !== undefined ? { cwd } : {}),
      })
    }
  } catch { /* 无在线会话 */ }
  return sortCandidates(live)
}

function sortCandidates(rows: Candidate[]): Candidate[] {
  return rows.sort((a, b) => b.updatedAt - a.updatedAt || a.sessionId.localeCompare(b.sessionId))
}

async function readSessionPayload(ctx: HostCtx, sessionId: string): Promise<SessionPayload | undefined> {
  const query = serviceOf<{ readSession?(id: string): Promise<unknown> }>(ctx, 'sessionQuery')
  if (typeof query?.readSession === 'function') {
    try {
      const rec = asRecord(await query.readSession(sessionId))
      if (rec !== undefined && Array.isArray(rec.events)) {
        return {
          events: rec.events,
          header: asRecord(rec.session) ?? {},
          inheritedEventCount: finiteNumber(rec.inheritedEventCount) ?? 0,
        }
      }
    } catch { /* 退回运行中会话读取 */ }
  }
  const session = safeAgent(ctx, sessionId)?.session
  if (typeof session?.readEvents === 'function') {
    try {
      const events = await session.readEvents()
      if (Array.isArray(events)) {
        return {
          events,
          header: session.header ?? {},
          inheritedEventCount: finiteNumber(session.inheritedEventCount) ?? 0,
        }
      }
    } catch { /* 不可读 */ }
  }
  return undefined
}

function lastRequestAtOf(events: readonly unknown[]): number | undefined {
  let time: number | undefined
  for (const raw of events) {
    const event = asRecord(raw)
    if (event?.type !== 'request/header') continue
    const t = finiteNumber(event.time)
    time = t ?? (time ?? 0)
  }
  return time
}

async function toMatch(ctx: HostCtx, candidate: Candidate, presetId: string): Promise<Match | undefined> {
  const payload = await readSessionPayload(ctx, candidate.sessionId)
  if (payload === undefined) return undefined
  const preset = foldPresetEvents(payload.events, payload.header, payload.inheritedEventCount)
  if (preset.currentPreset !== presetId) return undefined
  const lastRequestAt = lastRequestAtOf(payload.events)
  return {
    candidate, payload, currentPreset: presetId,
    ...(preset.initialPreset !== undefined ? { initialPreset: preset.initialPreset } : {}),
    ...(lastRequestAt !== undefined ? { lastRequestAt } : {}),
  }
}

function byRecency(a: Candidate, b: Candidate): number {
  return b.updatedAt - a.updatedAt || a.sessionId.localeCompare(b.sessionId)
}

/** 扫描少量最近候选会话，按最后一次 `request/header` 时间倒序挑出该 Preset 的请求快照候选。 */
export async function findPresetSessionMatches(
  ctx: HostCtx, presetId: string, signal?: AbortSignal,
): Promise<Match[]> {
  const pool = await listPresetSnapshotCandidates(ctx, signal)
  const likely = pool.filter((c) => c.projectedPreset === presetId ||
    (c.projectedPreset === undefined && c.headerPreset === presetId)).sort(byRecency)
  const unknown = pool.filter((c) => c.projectedPreset === undefined && c.headerPreset !== presetId).sort(byRecency)
  const ordered = [...likely, ...unknown]

  const found = new Map<string, Match>()
  for (let start = 0; start < Math.min(ordered.length, MAX_CANDIDATES_TO_READ); start += BATCH_SIZE) {
    const batch = ordered.slice(start, start + BATCH_SIZE)
    const results = await Promise.all(batch.map(async (c) => {
      if (signal?.aborted) return undefined
      try { return await toMatch(ctx, c, presetId) } catch { return undefined }
    }))
    for (const match of results) {
      if (match !== undefined && match.lastRequestAt !== undefined) found.set(match.candidate.sessionId, match)
    }
    const scanned = Math.min(start + BATCH_SIZE, ordered.length)
    if (scanned >= MIN_CANDIDATES_TO_READ && found.size > 0) break
    if (found.size >= PRESET_SESSION_LIMIT) break
  }
  return [...found.values()].sort((a, b) =>
    (b.lastRequestAt ?? 0) - (a.lastRequestAt ?? 0) || a.candidate.sessionId.localeCompare(b.candidate.sessionId))
}

function candidateOption(match: Match): PresetSessionCandidate {
  const title = match.candidate.title
  const cwd = match.candidate.cwd
  const kind = kindFromOrigin(match.payload.header.origin ?? match.candidate.origin)
  const parentSessionId = nonEmpty(match.payload.header.parentSession) ?? match.candidate.parentSessionId
  return {
    sessionId: match.candidate.sessionId,
    main: kind === 'main', kind,
    ...(parentSessionId ? { parentSessionId } : {}),
    running: match.candidate.running,
    ...(title !== undefined ? { title } : {}),
    ...(cwd !== undefined ? { cwd } : {}),
    ...(match.lastRequestAt !== undefined ? { lastRequestAt: match.lastRequestAt } : {}),
  }
}

export async function readPresetSessionSnapshot(
  ctx: HostCtx,
  input: { presetId: string; sessionId?: string | undefined },
  signal?: AbortSignal,
): Promise<AgentPresetSessionSnapshot> {
  const matches = await findPresetSessionMatches(ctx, input.presetId, signal).catch(() => [] as Match[])
  const byId = new Map(matches.map((m) => [m.candidate.sessionId, m] as const))
  let chosen: Match | undefined
  if (input.sessionId !== undefined) {
    chosen = byId.get(input.sessionId)
    if (chosen === undefined) {
      const payload = await readSessionPayload(ctx, input.sessionId)
      if (payload === undefined) throw new AgentError(404, 'session-not-found', '找不到该会话或会话事件不可读。')
      const preset = foldPresetEvents(payload.events, payload.header, payload.inheritedEventCount)
      if (preset.currentPreset !== input.presetId) {
        throw new AgentError(400, 'session-preset-mismatch', '所选会话记录的当前 Preset 不是此 Preset。')
      }
      const lastRequestAt = lastRequestAtOf(payload.events)
      chosen = {
        payload, currentPreset: input.presetId,
        candidate: {
          sessionId: input.sessionId, updatedAt: 0,
          running: Boolean(safeAgent(ctx, input.sessionId)),
        },
        ...(preset.initialPreset !== undefined ? { initialPreset: preset.initialPreset } : {}),
        ...(lastRequestAt !== undefined ? { lastRequestAt } : {}),
      }
    }
    byId.set(chosen.candidate.sessionId, chosen)
  } else {
    chosen = matches[0]
  }

  const sessions = [...byId.values()]
    .sort((a, b) => (b.lastRequestAt ?? 0) - (a.lastRequestAt ?? 0) || a.candidate.sessionId.localeCompare(b.candidate.sessionId))
    .slice(0, PRESET_SESSION_LIMIT)
    .map(candidateOption)
  const observedAt = new Date().toISOString()
  if (chosen === undefined) {
    return {
      presetId: input.presetId, observedAt, complete: false,
      reasons: ['尚未找到该 Preset 发出过模型请求的会话事件。'], sessions,
    }
  }

  const folded: ObserveSessionDetail = foldSessionEvents(chosen.payload.events, {
    sessionId: chosen.candidate.sessionId,
    header: chosen.payload.header,
    inheritedEventCount: chosen.payload.inheritedEventCount,
    running: chosen.candidate.running,
    mcpHost: readMcpHost(ctx),
  })
  const reasons = [
    ...folded.systemPrompt.reasons, ...folded.tools.reasons, ...folded.skills.reasons, ...folded.injections.reasons,
  ]
  const complete = folded.systemPrompt.complete && folded.tools.complete && folded.skills.complete &&
    !folded.skills.incomplete && folded.injections.complete
  const title = folded.session.title ?? chosen.candidate.title
  const meta: PresetSessionSnapshotSource = {
    sessionId: chosen.candidate.sessionId,
    main: folded.session.kind === 'main',
    kind: folded.session.kind,
    running: folded.session.running,
    presetId: chosen.currentPreset,
    ...(title !== undefined ? { title } : {}),
    ...(chosen.initialPreset !== undefined ? { initialPresetId: chosen.initialPreset } : {}),
    ...(folded.session.cwd !== undefined ? { cwd: folded.session.cwd } : {}),
    ...(folded.session.model !== undefined ? { model: folded.session.model } : {}),
    ...(chosen.lastRequestAt !== undefined ? { lastRequestAt: chosen.lastRequestAt } : {}),
  }
  return {
    presetId: input.presetId, observedAt, complete, reasons, sessions, session: meta,
    detail: { ...folded, session: { ...folded.session, ...(title !== undefined ? { title } : {}) }, readSource: 'preset-session-snapshot' },
  }
}
