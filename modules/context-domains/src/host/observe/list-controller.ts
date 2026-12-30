import { OBSERVE_SESSION_LIMIT, type ObserveSessionList, type ObserveSessionSummary } from '../../shared/observe/types.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import { filterBlankColdSessions, type BlankVerifyOptions, type ColdCandidate } from './blank-check.ts'
import { kindFromOrigin } from './fold.ts'
import { asRecord, finiteNumber } from './text.ts'
import { fillMissingTitles, type TitleFillOptions } from './title-fill.ts'

export const SESSION_ID_PATTERN = /^[a-zA-Z0-9._-]{1,160}$/

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * 会话清单首选路径：进程内调 `sessionController.list({}, signal)`。
 * 冷会话 `item.blank` 在缺 `sessionListMetadata` 时被上游兜底成 false，此处对未知空白做有上限的核实。
 * 返回 undefined 表示该路径不可用或失败（已往 warnings 写入原因，由调用方走下一级降级）。
 */
export async function listFromSessionController(
  ctx: HostCtx,
  signal: AbortSignal | undefined,
  warnings: string[],
  verifyOptions: BlankVerifyOptions = {},
  titleOptions: TitleFillOptions = {},
): Promise<ObserveSessionList | undefined> {
  const controller = serviceOf<{ list?(request: unknown, s?: AbortSignal): Promise<unknown> }>(ctx, 'sessionController')
  if (typeof controller?.list !== 'function') return undefined
  try {
    const result = await controller.list({}, signal)
    const record = asRecord(result)
    const items = Array.isArray(result) ? result : Array.isArray(record?.items) ? record.items : undefined
    if (!Array.isArray(items)) {
      warnings.push('sessionController.list 返回了无法识别的形状，已退回下一条读取路径。')
      return undefined
    }
    const candidates: (ColdCandidate & { orderTime: number })[] = []
    for (const rawItem of items) {
      const item = asRecord(rawItem)
      const sessionId = nonEmptyString(item?.sessionId)
      if (item === undefined || sessionId === undefined || !SESSION_ID_PATTERN.test(sessionId)) continue
      const parentSessionId = nonEmptyString(item.parentSessionId)
      const origin = nonEmptyString(item.origin)
      const running = item.running === true
      const values = asRecord(asRecord(item.projections)?.values)
      const meta = asRecord(values?.sessionListMetadata)
      const metaBlank = typeof meta?.blank === 'boolean' ? meta.blank : undefined
      const blank = item.blank === true || metaBlank === true
      const blankKnown = item.blank === true || metaBlank !== undefined
      const title = nonEmptyString(values?.title)
      const cwd = nonEmptyString(item.cwd)
      const updatedAt = finiteNumber(item.updatedAt)
      candidates.push({
        summary: {
          sessionId,
          kind: kindFromOrigin(origin),
          running,
          ...(title !== undefined ? { title } : {}),
          ...(cwd !== undefined ? { cwd } : {}),
          ...(parentSessionId !== undefined ? { parentSessionId } : {}),
          ...(origin !== undefined ? { origin } : {}),
          ...(updatedAt !== undefined ? { updatedAt } : {}),
        },
        running,
        blankKnown,
        blank,
        orderTime: updatedAt ?? 0,
      })
    }
    candidates.sort((a, b) => b.orderTime - a.orderTime || a.summary.sessionId.localeCompare(b.summary.sessionId))
    const filtered = await filterBlankColdSessions(ctx, candidates, verifyOptions)
    if (filtered.unverifiedCount > 0) {
      warnings.push(`缺空白元数据的会话共 ${filtered.missingMetaTotal} 个，本次已核实 ${filtered.verifiedCount} 个，还有 ${filtered.unverifiedCount} 个未核实，照常列出。`)
    }
    if (filtered.readFailedCount > 0) {
      warnings.push(`有 ${filtered.readFailedCount} 个会话的日志读取失败，无法确认是否为空白，照常列出。`)
    }
    const total = filtered.kept.length
    const batch = filtered.kept.slice(0, OBSERVE_SESSION_LIMIT)
    const sessions: ObserveSessionSummary[] = batch.map((row) => row.summary)
    return {
      sessions: await fillMissingTitles(ctx, sessions, signal, warnings, titleOptions),
      total,
      limit: OBSERVE_SESSION_LIMIT,
      truncated: total > OBSERVE_SESSION_LIMIT,
      source: 'sessionController.list',
      degraded: false,
      warnings,
      observedAt: new Date().toISOString(),
    }
  } catch {
    warnings.push('sessionController.list 进程内调用失败（可能受 remoteAccess 限制），已退回下一条读取路径。')
    return undefined
  }
}
