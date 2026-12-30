import { serviceOf, type HostCtx } from '../types.ts'
import type { ObserveSessionSummary } from '../../shared/observe/types.ts'
import { asRecord } from './text.ts'

/** 标题补读每次清单请求的预算（单位：毫秒），避免 40 个冷会话全量解压把清单拖到数秒。 */
export const TITLE_FILL_BUDGET_MS = 200
/** 标题缓存默认容量上限（条，LRU），超出最久未用淘汰。 */
export const TITLE_CACHE_MAX_ENTRIES = 2000
/** 每次 `readTitleSnapshots` 调用的批大小：分批执行以便在预算耗尽时停止取下一批。 */
const TITLE_FILL_BATCH = 4

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** 模块内会话标题 LRU 缓存（随 apply 创建、ctx.effect 卸载清空，不落盘）。 */
export class TitleCache {
  private readonly map = new Map<string, string>()
  private readonly maxEntries: number

  constructor(maxEntries: number = TITLE_CACHE_MAX_ENTRIES) {
    this.maxEntries = Number.isFinite(maxEntries) && maxEntries >= 1 ? Math.floor(maxEntries) : TITLE_CACHE_MAX_ENTRIES
  }

  get size(): number {
    return this.map.size
  }

  get(sessionId: string): string | undefined {
    const value = this.map.get(sessionId)
    if (value !== undefined) {
      this.map.delete(sessionId)
      this.map.set(sessionId, value)
    }
    return value
  }

  set(sessionId: string, title: string): void {
    this.map.delete(sessionId)
    this.map.set(sessionId, title)
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next().value as string | undefined
      if (oldest === undefined) break
      this.map.delete(oldest)
    }
  }

  clear(): void {
    this.map.clear()
  }
}

export interface TitleFillOptions {
  readonly cache?: TitleCache
  readonly budgetMs?: number
  readonly now?: () => number
}

/**
 * `sessionController.list` 冷会话的持久化 projection 缓存可能还没算 title：
 * 先查模块内标题缓存；未命中项按 4 个一批调 `readTitleSnapshots`，在 `budgetMs`（默认 200ms）预算内补读，
 * 已读到的标题写入缓存供下次复用，预算耗尽没轮到的暂以 ID 尾 12 位显示、下次刷新再补。
 * `readTitleSnapshots` 本身失败（抛错）时降级保留 ID 尾 12 位并写 warnings。
 */
export async function fillMissingTitles(
  ctx: HostCtx,
  sessions: readonly ObserveSessionSummary[],
  signal: AbortSignal | undefined,
  warnings: string[],
  options: TitleFillOptions = {},
): Promise<ObserveSessionSummary[]> {
  const budgetMs = options.budgetMs ?? TITLE_FILL_BUDGET_MS
  const now = options.now ?? (() => Date.now())
  const cache = options.cache
  const found = new Map<string, string>()
  const uncachedIds: string[] = []
  for (const item of sessions) {
    if (item.title !== undefined) continue
    const cached = cache?.get(item.sessionId)
    if (cached !== undefined) found.set(item.sessionId, cached)
    else uncachedIds.push(item.sessionId)
  }
  if (uncachedIds.length === 0) {
    return sessions.map((item) => {
      const title = found.get(item.sessionId)
      return title === undefined || item.title !== undefined ? item : { ...item, title }
    })
  }
  const query = serviceOf<{ readTitleSnapshots?: (ids: readonly string[], s?: AbortSignal) => Promise<unknown> }>(ctx, 'sessionQuery')
  if (typeof query?.readTitleSnapshots !== 'function') return [...sessions]

  const startedAt = now()
  for (let i = 0; i < uncachedIds.length; i += TITLE_FILL_BATCH) {
    if (now() - startedAt >= budgetMs) break
    const batchIds = uncachedIds.slice(i, i + TITLE_FILL_BATCH)
    try {
      const observed = await query.readTitleSnapshots(batchIds, signal)
      if (Array.isArray(observed)) {
        for (const entry of observed) {
          const item = asRecord(entry)
          const id = nonEmptyString(item?.sessionId)
          const title = nonEmptyString(asRecord(asRecord(item?.value)?.title)?.title)
          if (item?.status === 'fulfilled' && id !== undefined && title !== undefined) {
            found.set(id, title)
            cache?.set(id, title)
          }
        }
      }
    } catch {
      warnings.push('部分会话的标题快照补读失败，下拉暂以会话 ID 尾 12 位显示。')
      break
    }
  }
  return sessions.map((item) => {
    const title = found.get(item.sessionId)
    return title === undefined || item.title !== undefined ? item : { ...item, title }
  })
}
