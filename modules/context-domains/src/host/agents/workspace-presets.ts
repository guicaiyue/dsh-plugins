/**
 * 工作区默认 Preset：按工作区记住一个宿主注册的 Preset id，并在会话首轮开始前自动切过去。
 *
 * 宿主没有「工作区默认」的位置（Workspace 没有预设字段），全局只有一个默认 Preset；
 * 首页复用空白会话时还会把会话的 Preset 换回全局默认。所以本模块自己记映射，
 * 在 `agent/created` 与 `agent-preset/selected` 里只挑「没有明确指定 Preset 的顶层空会话」
 * 调宿主 `agentPresets.select` 切到工作区默认：首轮开始后宿主会拒绝（locked），
 * 用户手动选的、已开始的、子会话、没配默认的工作区都不动，且每个会话只自动切一次。
 */
import path from 'node:path'
import type { ContextDomainsStore } from '../store.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import { presetIdOf } from './compiler.ts'
import { AgentError, badAgentRequest, unavailableAgentHost } from './errors.ts'
import { nativeAgents, nativePresets, type NativeAgent, type NativePresetMetadata } from './native.ts'
import type { AgentRegistry } from './registry.ts'
import type { AgentStore } from './store.ts'
import { mainDirectoryOf, workspaceEntries, type WorkspaceRegistryLike } from './workspace-dir.ts'

export interface WorkspacePresetOption {
  presetId: string
  name: string
  group: 'custom' | 'system'
  ready: boolean
}

export interface WorkspacePresetWorkspace {
  workspaceId: string
  title: string
  directory?: string
}

export interface WorkspacePresetsDescription {
  available: boolean
  reason?: string
  workspaces: WorkspacePresetWorkspace[]
  defaults: Record<string, string>
  presets: WorkspacePresetOption[]
}

export interface WorkspacePresetRef {
  workspaceId: string
  presetId: string | null
}

const WORKSPACE_ID = /^[a-z0-9._-]{1,128}$/i

interface WorkspacePresetDeps {
  store: AgentStore
  profile: string
  registry: AgentRegistry
}

/** 宿主 Preset 清单；服务缺失或读取失败时返回 undefined（降级原因由 describe 说明）。 */
async function hostPresetList(
  service: ReturnType<typeof nativePresets>,
): Promise<NativePresetMetadata[] | undefined> {
  if (typeof service?.list !== 'function') return undefined
  try {
    const rows = await service.list()
    return Array.isArray(rows)
      ? rows.filter((row): row is NativePresetMetadata => row !== null && typeof row === 'object')
      : undefined
  } catch {
    return undefined
  }
}

export function createWorkspacePresets(ctx: HostCtx, state: ContextDomainsStore, agents: WorkspacePresetDeps) {
  // 自动切换不做「每会话只切一次」：首页每次复用空白会话都会把 Preset 选回全局默认，
  // 只在首次纠正会让刷新后又变回标准模式。只对「新选值 = 全局默认」的事件纠正，
  // 用户手动选的其他 Preset 不碰；我们自己的 select 发的是工作区默认（不是全局默认），不会递归。
  const queues = new Map<string, Promise<void>>()
  const workspaceRegistry = () => serviceOf<WorkspaceRegistryLike>(ctx, 'workspaceRegistry')

  async function describe(): Promise<WorkspacePresetsDescription> {
    const registry = workspaceRegistry()
    const entries = workspaceEntries(registry)
    const hostList = await hostPresetList(nativePresets(ctx))
    const saved = state.document().workspacePresets
    const available = entries !== undefined && hostList !== undefined
    const workspaces: WorkspacePresetWorkspace[] = []
    const defaults: Record<string, string> = {}
    if (available) {
      for (const entry of entries) {
        if (typeof entry.id !== 'string' || entry.id === '') continue
        const directory = mainDirectoryOf(registry, entry)
        workspaces.push({
          workspaceId: entry.id,
          title: typeof entry.title === 'string' && entry.title !== '' ? entry.title : entry.id,
          ...(directory === undefined ? {} : { directory }),
        })
        const presetId = saved[entry.id]
        if (typeof presetId === 'string' && presetId !== '') defaults[entry.id] = presetId
      }
    }
    const data = await agents.store.view(agents.profile).catch(() => undefined)
    const stored = data?.entries ?? []
    // 宿主 list 也会列出已注册的自定义版本（含已归档的）；按本 profile 的全部版本号排除，避免混进 system 组。
    const customIds = new Set(stored.flatMap((entry) => entry.versions.map((version) => version.presetId)))
    const presets: WorkspacePresetOption[] = []
    for (const item of hostList ?? []) {
      if (typeof item.id !== 'string' || item.id === '' || customIds.has(item.id)) continue
      presets.push({
        presetId: item.id,
        name: typeof item.name === 'string' && item.name.trim() !== '' ? item.name.trim() : item.id,
        group: 'system',
        ready: item.broken === undefined,
      })
    }
    const active = stored
      .filter((entry) => entry.archived !== true && entry.activeVersion !== null)
      .sort((a, b) => a.draft.name.localeCompare(b.draft.name) || a.id.localeCompare(b.id))
    for (const entry of active) {
      const version = entry.activeVersion as number
      const presetId = presetIdOf(entry.id, version)
      const base = typeof entry.draft.name === 'string' && entry.draft.name.trim() !== '' ? entry.draft.name.trim() : entry.id
      presets.push({
        presetId,
        name: `${base} · v${version}`,
        group: 'custom',
        ready: agents.registry.status(presetId) === 'ready',
      })
    }
    let reason: string | undefined
    if (entries === undefined && hostList === undefined) reason = '宿主工作区服务与 Preset 清单暂不可读。'
    else if (entries === undefined) reason = '宿主工作区服务暂不可读，无法列出工作区。'
    else if (hostList === undefined) reason = '宿主 Preset 清单暂不可读。'
    return {
      available,
      ...(reason === undefined ? {} : { reason }),
      workspaces,
      defaults,
      presets,
    }
  }

  async function setWorkspacePreset(workspaceId: string, presetId: string | null): Promise<WorkspacePresetRef> {
    if (typeof workspaceId !== 'string' || !WORKSPACE_ID.test(workspaceId)) throw badAgentRequest('工作区标识无效。')
    const entries = workspaceEntries(workspaceRegistry())
    if (entries === undefined) throw unavailableAgentHost('宿主工作区服务暂不可用。')
    if (!entries.some((entry) => entry.id === workspaceId)) {
      throw new AgentError(404, 'workspace-not-found', '找不到所选工作区。')
    }
    if (presetId !== null && typeof presetId !== 'string') throw badAgentRequest('Preset 标识无效。')
    if (state.document().readOnly === true) throw new AgentError(409, 'read-only', '配置由更高版本的插件写入，只读。')
    const target = presetId === null || presetId === '' ? null : presetId
    if (target !== null) {
      const { presets } = await describe()
      if (!presets.some((preset) => preset.presetId === target && preset.ready)) {
        throw new AgentError(422, 'preset-unavailable', '所选 Preset 当前不可用。')
      }
    }
    try {
      await state.mutate((doc) => {
        if (target === null) delete doc.workspacePresets[workspaceId]
        else doc.workspacePresets[workspaceId] = target
      }, 'workspace-preset')
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === 'read-only') throw new AgentError(409, 'read-only', '配置由更高版本的插件写入，只读。')
      if (code === 'state-store-busy') throw new AgentError(409, 'state-store-busy', '另一进程正在写入环境设置。')
      throw error
    }
    return { workspaceId, presetId: target }
  }

  function workspaceTarget(agent: NativeAgent): string | undefined {
    const registry = workspaceRegistry()
    const entries = workspaceEntries(registry)
    if (entries === undefined) return undefined
    const cwd = agent.session?.header?.cwd
    let workspaceId: string | undefined
    if (typeof cwd === 'string' && cwd !== '') {
      const resolved = path.resolve(cwd)
      for (const entry of entries) {
        const directory = mainDirectoryOf(registry, entry)
        if (directory !== undefined && path.resolve(directory) === resolved) {
          if (typeof entry.id === 'string' && entry.id !== '') workspaceId = entry.id
          break
        }
      }
    }
    if (workspaceId === undefined) {
      // 工作区目录取不到或 cwd 对不上时，用宿主已核验的会话成员关系兜底。
      for (const entry of entries) {
        if (Array.isArray(entry.sessionIds) && entry.sessionIds.includes(agent.id)) {
          if (typeof entry.id === 'string' && entry.id !== '') workspaceId = entry.id
          break
        }
      }
    }
    if (workspaceId === undefined) return undefined
    const target = state.document().workspacePresets[workspaceId]
    return typeof target === 'string' && target !== '' ? target : undefined
  }

  function isChildSession(agent: NativeAgent): boolean {
    const header = agent.session?.header
    if (!header) return false
    if (typeof header.parentSession === 'string' && header.parentSession !== '') return true
    if (typeof header.origin === 'string' && header.origin !== '') return true
    return typeof header.delegationDepth === 'number' && header.delegationDepth > 0
  }

  function turnStarted(agent: NativeAgent): boolean {
    const service = serviceOf<{
      turnBoundaryOf?(session: unknown): { openTurnStartSeq?: number | null; lastTurn?: number } | undefined
    }>(ctx, 'agents')
    if (typeof service?.turnBoundaryOf === 'function') {
      try {
        const boundary = service.turnBoundaryOf(agent.session)
        if (boundary !== undefined && boundary !== null) {
          return !(boundary.openTurnStartSeq === null && boundary.lastTurn === 0)
        }
      } catch {
        // 投影读不到时退回会话事件日志
      }
    }
    const own = agent.session?.ownEvents
    if (typeof own === 'function') {
      try {
        const events = own.call(agent.session)
        return Array.isArray(events) && events.some((event) => event?.type === 'turn/start')
      } catch {
        return false
      }
    }
    return false
  }

  async function globalPresetId(): Promise<string | undefined> {
    const service = nativePresets(ctx)
    if (typeof service?.resolve !== 'function') return undefined
    try {
      const result = await service.resolve()
      return typeof result?.id === 'string' && result.id !== '' ? result.id : undefined
    } catch {
      return undefined
    }
  }

  function currentPresetId(agent: NativeAgent): string | undefined {
    const service = nativePresets(ctx)
    try {
      const recorded = service?.presetForSession?.(agent.session)
      if (typeof recorded === 'string' && recorded !== '') return recorded
    } catch {
      // 取不到就看 composedPreset
    }
    try {
      const composed = agent.ctx ? service?.composedPreset?.(agent.ctx) : undefined
      if (typeof composed === 'string' && composed !== '') return composed
    } catch {
      // 取不到就照常调 select
    }
    return undefined
  }

  async function switchTo(agent: NativeAgent, target: string): Promise<void> {
    if (currentPresetId(agent) === target) return
    const service = nativePresets(ctx)
    if (typeof service?.select !== 'function') {
      ctx.logger?.warn?.('[context-domains] 当前宿主没有 Preset 切换接口，无法应用工作区默认 Preset。')
      return
    }
    try {
      await service.select(agent, target)
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      ctx.logger?.warn?.(
        `[context-domains] 无法将会话切到工作区默认 Preset（${typeof code === 'string' ? code : '切换失败'}）。`,
      )
    }
  }

  async function handleCreated(agent: NativeAgent): Promise<void> {
    if (isChildSession(agent)) return
    const declared = agent.session?.header?.agentPreset
    if (typeof declared === 'string' && declared !== '') {
      const globalDefault = await globalPresetId()
      if (declared !== globalDefault) {
        // 明确指定了非全局默认的 Preset（例如从 Preset 页启动），不覆盖。
        return
      }
    }
    const target = workspaceTarget(agent)
    if (target === undefined) return
    if (turnStarted(agent)) return
    await switchTo(agent, target)
  }

  async function handleSelected(sessionId: string, agentPreset: string | undefined): Promise<void> {
    if (agentPreset === undefined || agentPreset === '') return
    const agent = nativeAgents(ctx)?.get?.(sessionId)
    if (!agent) return
    if (isChildSession(agent)) return
    const target = workspaceTarget(agent)
    if (target === undefined) return
    if (turnStarted(agent)) return
    const globalDefault = await globalPresetId()
    // 首页复用空白会话选的是全局默认，要纠回工作区默认；用户手动选的其他 Preset 不碰。
    if (globalDefault === undefined || agentPreset !== globalDefault) return
    await switchTo(agent, target)
  }

  function enqueue(sessionId: string, task: () => Promise<void>): void {
    const previous = queues.get(sessionId) ?? Promise.resolve()
    const next = previous.then(task, task).catch((error: unknown) => {
      ctx.logger?.warn?.(`[context-domains] 工作区默认 Preset 自动处理失败：${(error as Error)?.message ?? String(error)}`)
    })
    queues.set(sessionId, next)
    void next.then(() => {
      if (queues.get(sessionId) === next) queues.delete(sessionId)
    })
  }

  function onCreated(agent: NativeAgent | undefined): void {
    if (typeof agent?.id !== 'string' || agent.id === '') return
    const current = agent
    enqueue(current.id, () => handleCreated(current))
  }

  function onSelected(sessionId: unknown, agentPreset?: unknown): void {
    if (typeof sessionId !== 'string' || sessionId === '') return
    const selected = typeof agentPreset === 'string' && agentPreset !== '' ? agentPreset : undefined
    enqueue(sessionId, () => handleSelected(sessionId, selected))
  }

  return { describe, setWorkspacePreset, onCreated, onSelected }
}

export type WorkspacePresets = ReturnType<typeof createWorkspacePresets>
