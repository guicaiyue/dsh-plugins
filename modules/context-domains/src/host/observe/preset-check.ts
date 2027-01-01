/**
 * 「会话观测 → Preset 预设检查」宿主只读核对：
 * 会话头 header.agentPreset（冻结的创建时预设）+ 子会话自有事件里的 agent-preset/selected
 * 折叠当前预设（与宿主 agentPreset 投影 init/apply 一致），再对照宿主 agentPresets 注册表、
 * 实时运行会话挂载与本模块 agents.json 自定义预设配置。
 */
import { registeredPresetOwnerInfo } from '@dsh-harness/kernel/host'
import type {
  ObservePresetCheckResult,
  ObservePresetFinding,
  ObservePresetTargetCheck,
} from '../../shared/observe/types.ts'
import { createAgentStore } from '../agents/store.ts'
import { currentPresets, resolveWorkspaceId } from '../agents/targets.ts'
import { hostProfile } from '../agents/catalog.ts'
import { nativeAgents, nativePresets, type NativeInventory, type NativePresetMetadata } from '../agents/native.ts'
import { agentsFile } from '../paths.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import { asRecord, finiteNumber } from './text.ts'
import { foldPresetEvents, MAX_PRESET_SELECTION_ITEMS } from './fold-preset.ts'

interface SessionQueryLike {
  readSession?(sessionId: string): Promise<unknown>
  listSessions?(signal?: AbortSignal): Promise<unknown>
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function isNotFoundError(error: unknown): boolean {
  if (asRecord(error)?.code === 'SESSION_QUERY_SESSION_NOT_FOUND') return true
  const message = error instanceof Error ? error.message : ''
  return /session .* not found|session not found/i.test(message)
}

async function loadEventsAndHeader(ctx: HostCtx, sessionId: string, signal?: AbortSignal): Promise<{
  found: boolean
  events: unknown[]
  header: Record<string, unknown>
  inheritedEventCount: number
  readSource: string
  reason?: string
}> {
  const query = serviceOf<SessionQueryLike>(ctx, 'sessionQuery')
  if (typeof query?.readSession === 'function') {
    try {
      const snapshot = await query.readSession(sessionId)
      const rec = asRecord(snapshot)
      if (rec !== undefined && Array.isArray(rec.events)) {
        return {
          found: true,
          events: rec.events,
          header: asRecord(rec.session) ?? {},
          inheritedEventCount: finiteNumber(rec.inheritedEventCount) ?? 0,
          readSource: 'sessionQuery.readSession',
        }
      }
    } catch (error) {
      if (isNotFoundError(error)) {
        return { found: false, events: [], header: {}, inheritedEventCount: 0, readSource: 'none' }
      }
      // 非 not-found 读取失败：继续尝试运行中会话或清单头降级。
    }
  }

  const agent = safeAgent(ctx, sessionId)
  const session = agent?.session as
    | { header?: Record<string, unknown>; inheritedEventCount?: unknown; readEvents?: (from?: number) => unknown }
    | undefined
  if (agent !== undefined && typeof session?.readEvents === 'function') {
    try {
      const events: unknown = await session.readEvents()
      if (Array.isArray(events)) {
        return {
          found: true,
          events,
          header: session.header ?? {},
          inheritedEventCount: finiteNumber(session.inheritedEventCount) ?? 0,
          readSource: 'agents.get.session.readEvents',
        }
      }
    } catch { /* 继续清单头降级 */ }
  }

  if (typeof query?.listSessions === 'function') {
    try {
      const records = await query.listSessions(signal)
      const match = Array.isArray(records)
        ? records.find((raw) => {
          const rec = asRecord(raw)
          const h = asRecord(rec?.header) ?? (typeof rec?.id === 'string' ? rec : undefined)
          return h?.id === sessionId
        })
        : undefined
      if (match !== undefined) {
        const rec = asRecord(match)!
        return {
          found: true,
          events: [],
          header: asRecord(rec.header) ?? rec,
          inheritedEventCount: 0,
          readSource: 'listSessions.header-only',
          reason: '会话事件日志不可读，仅拿到会话头；首轮前是否切换过预设、当前记录预设均无法从事件确认。',
        }
      }
    } catch { /* 找不到 */ }
  }
  return { found: false, events: [], header: {}, inheritedEventCount: 0, readSource: 'none' }
}

function safeAgent(ctx: HostCtx, sessionId: string) {
  try {
    return nativeAgents(ctx)?.get?.(sessionId)
  } catch {
    return undefined
  }
}

interface CustomMatch {
  inStore: boolean
  name?: string
  version?: number
  presetId?: string
}

export async function readObservePresetCheck(
  ctx: HostCtx,
  sessionId: string,
  signal?: AbortSignal,
): Promise<{ found: boolean; value?: ObservePresetCheckResult }> {
  const loaded = await loadEventsAndHeader(ctx, sessionId, signal)
  if (!loaded.found) return { found: false }

  const folded = foldPresetEvents(loaded.events, loaded.header, loaded.inheritedEventCount)
  const reasons: string[] = []
  const eventsComplete = loaded.reason === undefined
  if (loaded.reason !== undefined) reasons.push(loaded.reason)

  // 1. 自定义 Preset 配置库（只读 agents.json，每次新读不拿旧缓存）。
  let customVersions: ReturnType<typeof currentPresets> | undefined
  try {
    const data = await createAgentStore(agentsFile()).view(hostProfile(ctx))
    customVersions = currentPresets(data)
  } catch (error) {
    reasons.push(`本模块 agents.json 读取失败，自定义预设来源核对降级：${error instanceof Error ? error.message : String(error)}`)
  }

  // 2. 宿主 agentPresets 服务：默认预设、注册清单、声明组成与实时会话挂载。
  const presets = nativePresets(ctx)
  const agentPresetsAvailable = presets !== undefined
  let globalDefaultPreset: string | undefined
  let globalDefaultStatus: ObservePresetCheckResult['globalDefaultStatus'] = 'unavailable'
  if (presets !== undefined && typeof presets.resolve === 'function') {
    try {
      const resolved = await presets.resolve()
      globalDefaultPreset = nonEmpty(resolved?.id)
      globalDefaultStatus = globalDefaultPreset !== undefined ? 'resolved' : 'unavailable'
    } catch (error) {
      globalDefaultStatus = asRecord(error)?.code === 'agent-preset/no-default' ? 'not-configured' : 'unavailable'
    }
  }

  let roster: Map<string, NativePresetMetadata> | undefined
  if (presets !== undefined && typeof presets.list === 'function') {
    try {
      const rows = await presets.list()
      if (Array.isArray(rows)) {
        roster = new Map(rows.filter((row): row is NativePresetMetadata => row !== undefined && typeof row.id === 'string').map((row) => [row.id, row]))
      }
    } catch {
      reasons.push('宿主 agentPresets.list() 调用失败，预设注册状态核对降级。')
    }
  }

  let inventories: Map<string, NativeInventory> | undefined
  if (presets !== undefined && typeof presets.compositionInventory === 'function') {
    try {
      const rows = await presets.compositionInventory()
      if (Array.isArray(rows)) {
        inventories = new Map(rows.filter((row): row is NativeInventory => row !== undefined && typeof row.id === 'string').map((row) => [row.id, row]))
        if (roster === undefined) {
          roster = new Map(rows.map((row) => [row.id, row]))
        }
      }
    } catch { /* 声明行统计为可选附加信息，缺失不报错 */ }
  }

  const liveAgent = safeAgent(ctx, sessionId)
  const running = liveAgent !== undefined || loaded.header.live === true
  let livePreset: string | undefined
  let liveSource: ObservePresetCheckResult['liveSource']
  if (liveAgent !== undefined && presets !== undefined) {
    if (liveAgent.session !== undefined && typeof presets.presetForSession === 'function') {
      try { livePreset = nonEmpty(presets.presetForSession(liveAgent.session)) ?? undefined } catch { /* 退回 composed */ }
      if (livePreset !== undefined) liveSource = 'presetForSession'
    }
    if (livePreset === undefined && typeof presets.composedPreset === 'function') {
      try { livePreset = nonEmpty(presets.composedPreset(liveAgent.ctx)) ?? undefined } catch { /* 读不到 */ }
      if (livePreset !== undefined) liveSource = 'composedPreset'
    }
  }

  // 3. 目标预设核对（初始与当前去重合并 roles）。
  const targetMap = new Map<string, { id: string; roles: ('initial' | 'current')[] }>()
  const addRole = (id: string | undefined, role: 'initial' | 'current') => {
    if (id === undefined) return
    const entry = targetMap.get(id) ?? { id, roles: [] as ('initial' | 'current')[] }
    if (!entry.roles.includes(role)) entry.roles.push(role)
    targetMap.set(id, entry)
  }
  addRole(folded.initialPreset, 'initial')
  addRole(folded.currentPreset, 'current')

  const targets: ObservePresetTargetCheck[] = []
  const customAliasNotes: string[] = []
  const internalOwners = new Map<string, { owner: string; name?: string }>()
  for (const { id, roles } of targetMap.values()) {
    const meta = roster?.get(id)
    const inv = inventories?.get(id)
    const registered = roster !== undefined ? roster.has(id) : null
    const ownerInfo = registeredPresetOwnerInfo(ctx as object, id)
    if (ownerInfo?.internal === true) {
      internalOwners.set(id, { owner: ownerInfo.owner, ...(ownerInfo.name !== undefined ? { name: ownerInfo.name } : {}) })
    }
    const broken = nonEmpty(meta?.broken) ?? nonEmpty(inv?.broken)
    const isDefault = inv?.isDefault === true || (globalDefaultPreset !== undefined && id === globalDefaultPreset)

    let custom: CustomMatch | undefined
    if (customVersions !== undefined) {
      const resolvedId = resolveWorkspaceId(id, (known) => customVersions!.has(known))
      const version = customVersions.get(resolvedId)
      if (version !== undefined && version.presetId !== id) {
        customAliasNotes.push(`${id} 是本模块旧版本别名，对应稳定注册 ${version.presetId}（v${version.version}）`)
      }
      if (id.startsWith('hc-') || version !== undefined || resolvedId !== id) {
        custom = {
          inStore: version !== undefined,
          ...(version !== undefined ? { name: version.definition.name, version: version.version, presetId: version.presetId } : {}),
        }
      }
    }

    let composition: ObservePresetTargetCheck['composition']
    if (inv?.rows !== undefined && Array.isArray(inv.rows)) {
      const rowCount = inv.rows.length
      const disabledCount = inv.rows.filter((row) => row.enabled === false).length
      composition = { rowCount, enabledCount: rowCount - disabledCount, disabledCount }
    }

    targets.push({
      id,
      roles,
      registered,
      ...(nonEmpty(meta?.name) !== undefined ? { name: meta!.name } : nonEmpty(inv?.name) !== undefined ? { name: inv!.name } : internalOwners.get(id)?.name !== undefined ? { name: internalOwners.get(id)!.name } : {}),
      ...(nonEmpty(meta?.description) !== undefined ? { description: meta!.description } : nonEmpty(inv?.description) !== undefined ? { description: inv!.description } : {}),
      ...(isDefault ? { isDefault: true } : {}),
      ...(broken !== undefined ? { broken } : {}),
      ...(custom !== undefined ? { custom } : {}),
      ...(composition !== undefined ? { composition } : {}),
    })
  }

  const changed = (folded.initialPreset !== folded.currentPreset)
    && (folded.initialPreset !== undefined || folded.currentPreset !== undefined)
  const currentTarget = targets.find((t) => t.roles.includes('current'))
  const initialTarget = targets.find((t) => t.roles.includes('initial'))

  // 4. 结论化 findings（先说人话结论，再给证据）。
  const findings: ObservePresetFinding[] = []
  const labelOf = (t: ObservePresetTargetCheck | undefined, fallbackId: string | undefined): string => {
    if (fallbackId === undefined) return '未记录'
    return t?.name !== undefined && t.name !== fallbackId ? `${t.name}（${fallbackId}）` : fallbackId
  }
  if (folded.initialSource === 'header') {
    findings.push({ tone: 'ok', text: `能找到最开始会话预设：${labelOf(initialTarget, folded.initialPreset)}（来自会话头 header.agentPreset，冻结记录创建时预设）。` })
  } else if (folded.initialSource === 'selection-event') {
    findings.push({
      tone: folded.selections[0]?.beforeFirstTurn === false ? 'warn' : 'info',
      text: `会话头未写 agentPreset，已从首条 agent-preset/selected 事件还原最开始预设：${labelOf(initialTarget, folded.initialPreset)}。`,
    })
  } else {
    findings.push({
      tone: 'warn',
      text: `会话头与事件里都没有记录预设 ID${globalDefaultPreset !== undefined ? `；宿主当前全局默认预设是 ${globalDefaultPreset}` : globalDefaultStatus === 'not-configured' ? '，且宿主未配置全局默认预设' : ''}。`,
    })
  }

  if (changed) {
    findings.push({ tone: 'info', text: `该会话在首轮前切换过预设：${folded.initialPreset ?? '未记录'} → ${folded.currentPreset ?? '未记录'}（共 ${folded.selectionTotal} 条选择事件，当前记录已变为后者）。` })
  } else if (folded.currentPreset !== undefined) {
    findings.push({ tone: 'ok', text: `未发现初始预设之后的预设切换：当前记录预设仍为 ${folded.currentPreset}。` })
  }

  if (folded.postTurnSelectionCount > 0) {
    findings.push({
      tone: 'warn',
      text: `有 ${folded.postTurnSelectionCount} 条 agent-preset/selected 出现在首个 turn/start 之后（正常首轮后界面切换会被 agent-preset/locked 拒绝，这类记录通常来自恢复或子代理挂载补记）。`,
    })
  }
  if (folded.inheritedSelectionCount > 0) {
    findings.push({ tone: 'info', text: `继承前缀里另有 ${folded.inheritedSelectionCount} 条父会话的预设选择事件，已按宿主投影规则排除，不算作本会话切换。` })
  }

  const currentInternal = currentTarget === undefined ? undefined : internalOwners.get(currentTarget.id)
  const initialInternal = initialTarget === undefined ? undefined : internalOwners.get(initialTarget.id)
  if (currentTarget !== undefined) {
    if (currentTarget.registered === false && currentInternal !== undefined) {
      findings.push({ tone: 'info', text: `当前预设 ${labelOf(currentTarget, currentTarget.id)} 是 ${currentInternal.owner} 的内部执行组合：按需挂载到所属模块会话，刻意不占全局 Preset 列表与下拉。` })
    } else if (currentTarget.registered === false) {
      findings.push({ tone: 'danger', text: `当前预设 ${currentTarget.id} 未在宿主 agentPresets 注册表中：冷会话恢复或重建时会报 agent-preset/not-found（已开始的运行中会话不受影响，因为组合已挂载在内存）。` })
    } else if (currentTarget.registered === null) {
      findings.push({ tone: 'warn', text: '宿主 agentPresets 服务或清单不可读，无法确认当前预设是否仍在注册表中。' })
    }
    if (currentTarget.broken !== undefined) {
      findings.push({ tone: 'danger', text: `当前预设 ${currentTarget.id} 在宿主中装配失败（broken）：${currentTarget.broken}` })
    }
    if (currentTarget.custom !== undefined && !currentTarget.custom.inStore && currentTarget.id.startsWith('hc-')) {
      findings.push({ tone: 'warn', text: `自定义预设 ${currentTarget.id} 不在当前 Profile 的本模块 agents.json 生效配置里（可能已删除、仅有草稿或属于其他 Profile）。` })
    }
  }
  if (initialTarget !== undefined && initialTarget.id !== currentTarget?.id) {
    if (initialTarget.registered === false && initialInternal !== undefined) {
      findings.push({ tone: 'info', text: `最开始预设 ${labelOf(initialTarget, initialTarget.id)} 属于 ${initialInternal.owner} 的内部执行组合，按需挂载，不占全局 Preset 列表。` })
    } else if (initialTarget.registered === false) {
      findings.push({ tone: 'warn', text: `最开始预设 ${initialTarget.id} 当前也未在宿主注册（历史预设已被删除或改名；不影响本会话后续轮次，仅影响溯源）。` })
    }
    if (initialTarget.broken !== undefined) {
      findings.push({ tone: 'warn', text: `最开始预设 ${initialTarget.id} 当前在宿主中装配失败：${initialTarget.broken}` })
    }
  }
  if (livePreset !== undefined && folded.currentPreset !== undefined && livePreset !== folded.currentPreset) {
    findings.push({ tone: 'warn', text: `运行中会话实时挂载预设 ${livePreset} 与日志折叠出的当前预设 ${folded.currentPreset} 不一致（可能切换事件刚写入但尚未重挂载，或外部直接改了上下文）。` })
  } else if (findings.every((f) => f.tone !== 'danger' && f.tone !== 'warn') && currentTarget !== undefined) {
    findings.push({
      tone: 'ok',
      text: currentInternal !== undefined
        ? `当前内部组合 ${labelOf(currentTarget, currentTarget.id)} 的挂载上下文与配置一致，未发现异常。`
        : `当前预设 ${currentTarget.id} 在宿主中注册正常，未发现异常。`,
    })
  }
  for (const note of customAliasNotes) findings.push({ tone: 'info', text: `别名提示：${note}。` })

  if (!agentPresetsAvailable) reasons.push('宿主未提供 agentPresets 服务：初始/当前预设仍可从会话日志折叠，但无法核对宿主注册状态与全局默认预设。')
  if (roster === undefined && agentPresetsAvailable) reasons.push('宿主预设清单未读到，注册状态（registered）标记为未知。')

  return {
    found: true,
    value: {
      sessionId,
      running: Boolean(running),
      ...(folded.headerPreset !== undefined ? { headerPreset: folded.headerPreset } : {}),
      ...(folded.initialPreset !== undefined ? { initialPreset: folded.initialPreset } : {}),
      initialSource: folded.initialSource,
      ...(folded.currentPreset !== undefined ? { currentPreset: folded.currentPreset } : {}),
      currentSource: folded.currentSource,
      ...(livePreset !== undefined ? { livePreset } : {}),
      ...(liveSource !== undefined ? { liveSource } : {}),
      started: folded.started,
      selectable: !folded.started,
      changed,
      selections: folded.selections,
      selectionTotal: folded.selectionTotal,
      selectionsTruncated: folded.selectionTotal > folded.selections.length,
      ...(globalDefaultPreset !== undefined ? { globalDefaultPreset } : {}),
      globalDefaultStatus,
      agentPresetsAvailable,
      targets,
      findings,
      complete: eventsComplete && agentPresetsAvailable && roster !== undefined && customVersions !== undefined,
      reasons,
      readSource: loaded.readSource,
      observedAt: new Date().toISOString(),
    },
  }
}
