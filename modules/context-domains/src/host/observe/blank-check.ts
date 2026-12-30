import { nativeAgents } from '../agents/native.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import type { ObserveSessionSummary } from '../../shared/observe/types.ts'
import { asRecord } from './text.ts'

/** 单次清单请求用于核实冷会话空白的总时间预算，单位：毫秒。默认 400ms。 */
export const BLANK_VERIFY_BUDGET_MS = 400
/** 冷会话空白核实的最大并发读取数（不超过 4）。 */
export const BLANK_VERIFY_CONCURRENCY = 4
/** 「确认空白」缓存条目的有效期（单位：毫秒，30 秒）；过期后在后续清单请求中优先重新核实。 */
export const CONFIRMED_BLANK_TTL_MS = 30_000
/** 「读取失败」缓存条目的有效期（单位：毫秒，10 分钟即 600,000ms）；过期后重试排在队列最后。 */
export const BLANK_READ_FAILED_TTL_MS = 10 * 60_000
/** 宿主进程内空白核实缓存的默认容量上限（条），超出按最久未用（LRU）淘汰。 */
export const BLANK_CACHE_MAX_ENTRIES = 2000
/** 用 observeSession 分段读事件时每次读取的段长（事件条数），遇到 turn/start 早停。 */
const TURN_SCAN_CHUNK = 128

export interface ColdCandidate {
  readonly summary: ObserveSessionSummary
  readonly running: boolean
  /** 宿主投影缓存里确有 sessionListMetadata.blank 或 item.blank=true（而非冷会话兜底 false）。 */
  readonly blankKnown: boolean
  readonly blank: boolean
}

export interface BlankVerifyOptions {
  readonly cache?: BlankVerificationCache
  /** 单次请求核实预算（毫秒）；测试可注入极小预算或假时钟，无需 sleep。 */
  readonly budgetMs?: number
  readonly now?: () => number
  readonly concurrency?: number
  readonly signal?: AbortSignal
}

/**
 * 模块内空白核实结果缓存（不落盘，随模块 apply 创建、ctx.effect 卸载清空）：
 * - `true`（有轮次）是单调结论，一旦记住就不再重读（无有效期）；
 * - `false`（确认空白）只在会话仍是冷会话且缺空白元数据时有效，有效期 `CONFIRMED_BLANK_TTL_MS`（30 秒），
 *   过期后优先重新核实；一旦运行中/有已知元数据即立即删除。每条 `false` 记录核实完成时间 `checkedAt`。
 * 内部 Map 的插入顺序即 LRU 顺序，每次 get/set 都移到末尾。
 */
export interface BlankCacheEntry {
  readonly value: boolean
  readonly checkedAt: number
  /** true 表示这是读取失败记录（10 分钟内不重试，列出时标 blankReadFailed），而非确认空白 false。 */
  readonly failed?: boolean
}

export class BlankVerificationCache {
  private readonly entries = new Map<string, BlankCacheEntry>()
  private readonly maxEntries: number

  constructor(maxEntries: number = BLANK_CACHE_MAX_ENTRIES) {
    this.maxEntries = Number.isFinite(maxEntries) && maxEntries >= 1 ? Math.floor(maxEntries) : BLANK_CACHE_MAX_ENTRIES
  }

  get size(): number {
    return this.entries.size
  }

  get(sessionId: string): boolean | undefined {
    const entry = this.getEntry(sessionId)
    return entry === undefined || entry.failed === true ? undefined : entry.value
  }

  /** 读缓存条目（含核实时间）并刷新 LRU 顺序；不存在的键返回 undefined 且不改变顺序。 */
  getEntry(sessionId: string): BlankCacheEntry | undefined {
    const entry = this.entries.get(sessionId)
    if (entry === undefined) return undefined
    this.entries.delete(sessionId)
    this.entries.set(sessionId, entry)
    return entry
  }

  set(sessionId: string, value: boolean, checkedAt: number = Date.now()): void {
    this.put(sessionId, { value, checkedAt })
  }

  /** 记录一次读取失败的时间（仍占同一 LRU 容量与清理生命周期，10 分钟内不重试）。 */
  setFailed(sessionId: string, checkedAt: number = Date.now()): void {
    this.put(sessionId, { value: false, failed: true, checkedAt })
  }

  private put(sessionId: string, entry: BlankCacheEntry): void {
    this.entries.delete(sessionId)
    this.entries.set(sessionId, entry)
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
  }

  delete(sessionId: string): void {
    this.entries.delete(sessionId)
  }

  clear(): void {
    this.entries.clear()
  }
}

function hasTurn(events: readonly unknown[]): boolean {
  return events.some((raw) => asRecord(raw)?.type === 'turn/start')
}

function disposeObservation(obs: unknown): void {
  const rec = obs as { [Symbol.dispose]?: () => void; dispose?: () => void } | undefined
  try {
    const symDispose = rec?.[Symbol.dispose]
    if (typeof symDispose === 'function') symDispose.call(rec)
    else if (typeof rec?.dispose === 'function') rec.dispose()
  } catch { /* 释放租约失败不影响判定 */ }
}

/**
 * 核实单会话是否含轮次：true 有轮次、false 无轮次（空白）、undefined 读取失败无法确认。
 * 优先用更轻的 `sessionQuery.observeSession(id, { projectionMode: 'none' })` 按 128 段早停扫描
 * `data.readEvents`（实测比 `readSession` 快约 3.6 倍且观察读取有 stat 版本缓存），失败再退 `readSession`。
 */
export async function sessionHasTurn(ctx: HostCtx, sessionId: string, signal?: AbortSignal): Promise<boolean | undefined> {
  const query = serviceOf<{
    observeSession?: (id: string, opts?: Record<string, unknown>) => Promise<unknown>
    readSession?: (id: string) => Promise<unknown>
  }>(ctx, 'sessionQuery')
  if (typeof query?.observeSession === 'function') {
    let obs: unknown
    try {
      obs = await query.observeSession(sessionId, signal !== undefined ? { projectionMode: 'none', signal } : { projectionMode: 'none' })
      const data = asRecord(asRecord(obs)?.data)
      const seq = typeof data?.seq === 'number' && Number.isFinite(data.seq) ? data.seq : undefined
      const readEvents = data?.readEvents
      if (seq !== undefined && typeof readEvents === 'function') {
        const callRead = readEvents as (from: number, to: number) => Promise<unknown>
        for (let from = 0; from < seq; from += TURN_SCAN_CHUNK) {
          const slice = await callRead.call(data, from, Math.min(seq, from + TURN_SCAN_CHUNK))
          if (Array.isArray(slice) && hasTurn(slice)) return true
        }
        return false
      }
    } catch { /* 退回整份快照读取 */ } finally {
      if (obs !== undefined) disposeObservation(obs)
    }
  }
  if (typeof query?.readSession === 'function') {
    try {
      const snapshot = asRecord(await query.readSession(sessionId))
      if (snapshot !== undefined && Array.isArray(snapshot.events)) return hasTurn(snapshot.events)
    } catch { /* 退回运行中会话读取 */ }
  }
  try {
    const agent = nativeAgents(ctx)?.get?.(sessionId)
    const session = agent?.session as { readEvents?: () => unknown } | undefined
    if (typeof session?.readEvents === 'function') {
      const events: unknown = await session.readEvents()
      if (Array.isArray(events)) return hasTurn(events)
    }
  } catch { /* 两条路径都失败 */ }
  return undefined
}

function isLiveInAgents(ctx: HostCtx, sessionId: string): boolean {
  try {
    return nativeAgents(ctx)?.get?.(sessionId) !== undefined
  } catch {
    return false
  }
}

/**
 * 过滤未运行的空白冷会话（带缓存与时间预算）：
 * - 已知元数据空白（`blank && !running`）按宿主元数据过滤；若会话已运行、`agents.get(id)` 有值或已有空白元数据，
 *   先丢弃缓存里的「确认空白（false）」再按宿主元数据处理；「有轮次（true）」单调保留。
 * - 冷会话未知空白：先查缓存；缓存未命中者按最近活动顺序、在 `budgetMs`（默认 400ms）时间预算与并发 4 内核实。
 * - 从未核实过的会话在预算耗尽没轮到时照常列出并标 `blankUnverified: true`；读取失败的会话也照常列出并单独标 `blankReadFailed: true`。
 * - 读取失败写入缓存并记时间，`BLANK_READ_FAILED_TTL_MS`（10 分钟）内不重试；到期重试排在队列最后（先核实未核实项，再重试失败项），重试成功恢复正常处理。
 * - 已过期的「确认空白」（`CONFIRMED_BLANK_TTL_MS`，30 秒）排在从未核实者之前优先重读；预算耗尽没轮到或读失败则沿用旧空白结论（不列、不计入未核实）。
 */
export async function filterBlankColdSessions(
  ctx: HostCtx,
  rows: readonly ColdCandidate[],
  options: BlankVerifyOptions = {},
): Promise<{
  kept: ColdCandidate[]
  missingMetaTotal: number
  verifiedCount: number
  unverifiedCount: number
  readFailedCount: number
  cacheHits: number
}> {
  const budgetMs = options.budgetMs ?? BLANK_VERIFY_BUDGET_MS
  const now = options.now ?? (() => Date.now())
  const concurrency = Math.max(1, Math.min(BLANK_VERIFY_CONCURRENCY, Math.floor(options.concurrency ?? BLANK_VERIFY_CONCURRENCY)))
  const cache = options.cache
  const outcomes = new Map<string, boolean | 'failed' | undefined>()
  const expiredBlankRows: ColdCandidate[] = []
  const newRows: ColdCandidate[] = []
  const failedRetryRows: ColdCandidate[] = []
  const coldIds = new Set<string>()
  const hostBlankColdIds = new Set<string>()
  let missingMetaTotal = 0
  let cacheHits = 0

  for (const row of rows) {
    const id = row.summary.sessionId
    // 宿主清单自身缓存的 sessionListMetadata.blank=true 也可能是旧快照（外部进程后来写了轮次但宿主投影缓存未刷新）：
    // 把冷会话的已知空白也纳入本模块的同一 30 秒 TTL 缓存：首次见到种子 false（不重读、直接按宿主空白滤掉），过期后同样优先重读。
    if (row.blank && row.blankKnown && !row.running && !isLiveInAgents(ctx, id)) {
      hostBlankColdIds.add(id)
      const entry = cache?.getEntry(id)
      if (entry !== undefined && entry.value === true) {
        // 我们已经核实过有轮次：单调 true 优先于宿主旧 blank=true 元数据。
        outcomes.set(id, true)
        cacheHits += 1
      } else if (entry === undefined) {
        cache?.set(id, false, now())
        outcomes.set(id, false)
      } else if (now() - entry.checkedAt < CONFIRMED_BLANK_TTL_MS) {
        outcomes.set(id, false)
        cacheHits += 1
      } else {
        outcomes.set(id, false)
        expiredBlankRows.push(row)
      }
      continue
    }
    const coldUnknown = !row.running && !row.blankKnown && !isLiveInAgents(ctx, id)
    if (!coldUnknown) {
      // 不再是「仍是冷会话且无元数据」：缓存里的「确认空白」立即作废。
      if (cache !== undefined && cache.get(id) === false) cache.delete(id)
      continue
    }
    coldIds.add(id)
    missingMetaTotal += 1
    const entry = cache?.getEntry(id)
    if (entry === undefined) {
      newRows.push(row)
    } else if (entry.value === true) {
      // 「有轮次」单调，永不过期。
      outcomes.set(id, true)
      cacheHits += 1
    } else if (entry.failed === true) {
      // 读取失败：10 分钟内不重试（直接沿用失败标记列出）；过期后重试排在队列最后。
      outcomes.set(id, 'failed')
      if (now() - entry.checkedAt < BLANK_READ_FAILED_TTL_MS) cacheHits += 1
      else failedRetryRows.push(row)
    } else if (now() - entry.checkedAt < CONFIRMED_BLANK_TTL_MS) {
      // 30 秒有效期内的「确认空白」继续信任，不重读。
      outcomes.set(id, false)
      cacheHits += 1
    } else {
      // 过期「确认空白」：优先重读；若本次预算没轮到（或读失败），暂时沿用旧 false 结论（不列、不算未核实）。
      outcomes.set(id, false)
      expiredBlankRows.push(row)
    }
  }
  // 队列顺序：过期的「确认空白」优先；从未核实过的排在过期的失败重试（failedRetryRows）之前，失败的会话重试始终排最后。
  const pending: ColdCandidate[] = [...expiredBlankRows, ...newRows, ...failedRetryRows]

  const startedAt = now()
  let cursor = 0
  if (pending.length > 0 && budgetMs > 0) {
    const worker = async (): Promise<void> => {
      while (cursor < pending.length) {
        if (now() - startedAt >= budgetMs) return
        const row = pending[cursor]
        cursor += 1
        if (row === undefined) return
        const id = row.summary.sessionId
        const answer = await sessionHasTurn(ctx, id, options.signal)
        if (answer !== undefined) {
          // 核实成功（含失败重试成功）：写入结果与完成时间（false 刷新 TTL；true 单调不再过期）。
          cache?.set(id, answer, now())
          outcomes.set(id, answer)
        } else {
          // 读取失败：写入失败缓存与时间，本次也立即以「读取失败」标记列出（不占用 blankUnverified）。
          cache?.setFailed(id, now())
          outcomes.set(id, 'failed')
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, () => worker()))
  }

  const kept: ColdCandidate[] = []
  let verifiedCount = 0
  let unverifiedCount = 0
  let readFailedCount = 0
  for (const row of rows) {
    const id = row.summary.sessionId
    if (hostBlankColdIds.has(id)) {
      // 冷会话的宿主空白条目：重读确认有轮次才列出，否则继续按空白隐藏（不计入缺元数据会话的统计口径）。
      if (outcomes.get(id) === true) kept.push(row)
      continue
    }
    if (!coldIds.has(id)) {
      if (!(row.blank && !row.running)) kept.push(row)
      continue
    }
    const hasTurns = outcomes.get(id)
    if (hasTurns === 'failed') {
      // 读取失败照常列出，单独标 blankReadFailed（不标 blankUnverified、不计入未核实数）。
      readFailedCount += 1
      kept.push({ ...row, summary: { ...row.summary, blankReadFailed: true } })
      continue
    }
    if (hasTurns === false) {
      verifiedCount += 1
      continue
    }
    if (hasTurns === true) {
      verifiedCount += 1
      kept.push(row)
    } else {
      unverifiedCount += 1
      kept.push({ ...row, summary: { ...row.summary, blankUnverified: true } })
    }
  }
  return { kept, missingMetaTotal, verifiedCount, unverifiedCount, readFailedCount, cacheHits }
}
