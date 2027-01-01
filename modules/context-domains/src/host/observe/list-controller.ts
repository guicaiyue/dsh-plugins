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
    const missingProjection = new Set<string>()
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
      // 投影为 null 表示明确没有记录预设，不能拿默认值或父会话的预设填充。
      const agentPreset = nonEmptyString(values?.agentPreset === undefined ? item.agentPreset : values.agentPreset)?.trim()
      if (!agentPreset && values?.agentPreset === undefined) missingProjection.add(sessionId)
      const cwd = nonEmptyString(item.cwd)
      const updatedAt = finiteNumber(item.updatedAt)
      candidates.push({
        summary: {
          sessionId,
          kind: kindFromOrigin(origin),
          running,
          ...(title !== undefined ? { title } : {}),
          ...(agentPreset ? { agentPreset } : {}),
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
    const missing = sessions.filter((row) => missingProjection.has(row.sessionId)).map((row) => row.sessionId)
    const headers = await headerPresets(ctx, missing, signal, warnings)
    return {
      sessions: (await fillMissingTitles(ctx, sessions, signal, warnings, titleOptions)).map((row) => {
        const agentPreset = headers.get(row.sessionId)
        return agentPreset ? { ...row, agentPreset } : row
      }),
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

/** 冷缓存可能只有标题。仅批量补本页缺投影的会话头，不逐条读事件或恢复会话。 */
async function headerPresets(ctx: HostCtx, ids: string[], signal: AbortSignal | undefined, warnings: string[]) {
  const result = new Map<string, string>()
  if (!ids.length) return result
  const query = serviceOf<{ filterSessions?(filters: unknown[], signal?: AbortSignal): Promise<unknown> }>(ctx, 'sessionQuery')
  if (!query?.filterSessions) return result
  try {
    const records = await query.filterSessions([{ kind: 'id', values: ids }], signal)
    if (!Array.isArray(records)) throw new Error('invalid session records')
    const requested = new Set(ids)
    for (const record of records) {
      const header = asRecord(asRecord(record)?.header)
      const id = nonEmptyString(header?.id)
      const preset = nonEmptyString(header?.agentPreset)?.trim()
      if (id && preset && requested.has(id)) result.set(id, preset)
    }
    if (result.size) warnings.push(`有 ${result.size} 个会话缺少当前预设记录，暂按创建时预设归类。`)
  } catch {
    warnings.push('部分会话的预设信息补读失败，暂归入「其它（无预设）」。')
  }
  return result
}
