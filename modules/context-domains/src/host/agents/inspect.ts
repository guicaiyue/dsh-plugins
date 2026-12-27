import type { AgentInspection, AgentSessionSummary } from '../../shared/agents/types.ts'
import { readSkills } from '../catalog.ts'
import type { PresetMasker } from '../preset-hide.ts'
import type { ContextDomainsStore } from '../store.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import { nativeBuild, projectSkillRows } from './catalog.ts'
import { PRESET_SUBAGENT_TOOL } from '../../shared/agents/types.ts'
import { expectedTools, reportSources } from './compiler.ts'
import { AgentError } from './errors.ts'
import { nativeAgents, nativePresets, stillModel, type NativeAgent, type NativeSelection } from './native.ts'
import type { AgentRegistry } from './registry.ts'
import type { AgentStore, StoredVersion } from './store.ts'
import type { createStepObserver } from './step-observer.ts'
import { readToolInventory } from './tool-inventory.ts'

interface ObservedValues {
  agentPreset?: unknown
  modelSelection?: { next?: NativeSelection }
  subagentCatalog?: readonly { id?: unknown }[]
  subagentTiming?: { active?: unknown; lastTurnCompleted?: boolean }
}

interface ObservedSession {
  header: { id: string; agentPreset?: string; parentSession?: string }
  projections?: { values?: ObservedValues }
  [Symbol.dispose](): void
}

function sessionQuery(ctx: HostCtx) {
  return serviceOf<{ observeSession(id: string): Promise<ObservedSession> }>(ctx, 'sessionQuery')
}

async function observe(ctx: HostCtx, sessionId: string) {
  const observation = await sessionQuery(ctx)?.observeSession(sessionId)
  try {
    if (!observation || observation.header.id !== sessionId) return undefined
    const values = observation.projections?.values
    const projected = values?.agentPreset
    const timing = values?.subagentTiming
    const outcome: AgentSessionSummary['outcome'] = timing?.active ? 'running'
      : timing?.lastTurnCompleted === true ? 'completed'
      : timing?.lastTurnCompleted === false ? 'interrupted' : undefined
    return {
      presetId: typeof projected === 'string' ? projected : observation.header.agentPreset ?? null,
      parentSessionId: observation.header.parentSession ?? null,
      model: stillModel(values?.modelSelection?.next),
      childIds: (values?.subagentCatalog ?? []).flatMap((child) => typeof child.id === 'string' ? [child.id] : []),
      outcome,
    }
  } finally { observation?.[Symbol.dispose]() }
}

export function composedVersion(ctx: HostCtx, registry: AgentRegistry, agent: NativeAgent | undefined): StoredVersion | undefined {
  const id = agent?.ctx && nativePresets(ctx)?.composedPreset?.(agent.ctx)
  return typeof id === 'string' ? registry.find(id) : undefined
}

export function createAgentInspector(
  ctx: HostCtx,
  registry: AgentRegistry,
  store: AgentStore,
  profile: string,
  state: ContextDomainsStore,
  masker: PresetMasker,
  stepObserver: ReturnType<typeof createStepObserver>,
  dynamicTool: (agent: NativeAgent) => boolean,
) {
  function sessions(): AgentSessionSummary[] {
    const result: AgentSessionSummary[] = []
    for (const agent of nativeAgents(ctx)?.list?.() ?? []) {
      const version = composedVersion(ctx, registry, agent)
      if (!version) continue
      result.push({
        sessionId: agent.id, presetId: version.presetId, id: version.definition.id, version: version.version,
        parentSessionId: agent.session?.header?.parentSession ?? null,
        status: 'live', idle: agent.status === 'idle',
      })
    }
    return result
  }

  async function inspect(sessionId: string): Promise<AgentInspection> {
    const data = await store.view(profile)
    const agent = nativeAgents(ctx)?.get?.(sessionId)
    const stored = new Map(data.entries.flatMap((entry) => entry.versions).map((version) => [version.presetId, version]))
    const observed = await observe(ctx, sessionId).catch(() => undefined)
    const recorded = agent?.session && nativePresets(ctx)?.presetForSession?.(agent.session) || observed?.presetId || null
    const parent = agent?.session?.header?.parentSession ?? observed?.parentSessionId ?? null
    const snapshot = agent ? composedVersion(ctx, registry, agent) : recorded ? stored.get(recorded) : undefined
    if (!snapshot) throw new AgentError(404, 'agent-session-not-found', '找不到可检查的会话。')
    const id = snapshot.definition.id
    const diagnostics: AgentInspection['diagnostics'] = []
    const build = nativeBuild(ctx)
    const current = agent ? await readToolInventory(ctx, build, { agent, hasOwnedDelegation: dynamicTool }) : undefined
    const step = agent ? stepObserver.get(agent) : undefined
    const tools = current?.tools.map((tool) => tool.name).sort() ?? []
    if (current && !current.toolInventory.complete) {
      diagnostics.push({ severity: 'warning', code: 'tools-unavailable', path: 'tools', message: '当前会话的工具注册表暂不可读。' })
    }
    const expected = [...expectedTools(snapshot.definition), ...(agent && dynamicTool(agent) ? [PRESET_SUBAGENT_TOOL] : [])].sort()
    if (current?.toolInventory.complete && JSON.stringify(tools) !== JSON.stringify(expected)) {
      diagnostics.push({ severity: 'warning', code: 'tool-difference', path: 'tools', message: '当前工具表与版本预期存在差异。' })
    }
    const model = agent ? stillModel(agent.model?.current?.()) : observed?.model ?? null
    if (agent && snapshot.definition.model.mode === 'fixed') {
      const configured = snapshot.definition.model
      if (model?.provider !== configured.provider || model.model !== configured.model || model.effort !== configured.effort) {
        diagnostics.push({ severity: 'warning', code: 'model-difference', path: 'model', message: '会话模型已偏离该版本的固定选择。' })
      }
    }
    const sources = reportSources(snapshot.definition, { ...build.options, compaction: snapshot.compaction })
    sources.push({
      path: 'assembly', source: 'dsh-agent-preset',
      status: agent ? 'observed' : 'unknown', detail: agent ? '使用当前组合代际。' : '只读取已保存的选择记录。',
    })
    const inventory = agent?.ctx && nativePresets(ctx)?.inspectCompositions?.(agent.ctx)
      .find((item) => item.id === snapshot?.presetId)
    for (const name of (inventory && inventory.modules || []).map((item) => item.moduleName)) {
      if (typeof name === 'string' && /^@deepseek-ai\/dsh-[a-z0-9-]+$/.test(name)) {
        sources.push({ path: 'assembly.modules', source: name, status: 'observed', detail: '当前组合的活动组件。' })
      }
    }
    sources.push({
      path: 'request', source: 'dsh-agent-loop', status: step ? 'observed' : 'unknown',
      detail: step ? '已观测最近一次通过预处理的步骤工具声明。' : '尚未观测会话的步骤工具声明。',
    })
    let skills: AgentInspection['skills'] = []
    if (agent?.ctx && snapshot.definition.skills.mode !== 'off') {
      try {
        const working = serviceOf<{
          host?(session: NativeAgent['session']): { cwd?: string; id?: string } | undefined
          peek?(session: NativeAgent['session']): string | undefined
        }>(ctx, 'workingDirectory')
        const host = working?.host?.(agent.session)
        const cwd = host?.cwd ?? working?.peek?.(agent.session) ?? agent.session?.header?.cwd
        const result = await readSkills(agent.ctx, {
          scope: agent, ...(typeof cwd === 'string' ? { cwd } : {}), ...(host?.id ? { host: host.id } : {}),
        })
        skills = projectSkillRows(result.items, new Set(state.document().hiddenPresetSkills))
        if (!result.complete || masker.entries.get(sessionId)?.degraded.length) throw new Error('incomplete')
      } catch {
        diagnostics.push({ severity: 'warning', code: 'incomplete-skill-directory', path: 'skills', message: '当前作用域的技能目录未读全。' })
      }
    }
    const children = sessions().filter((row) => row.parentSessionId === sessionId)
    const liveChildren = new Set(children.map((child) => child.sessionId))
    const childIds = new Set(observed?.childIds ?? [])
    if (!observed && snapshot.dependencies.length > 0) {
      diagnostics.push({ severity: 'warning', code: 'unverified-child-history', path: 'delegation', message: '无法读取宿主已启动的子会话记录。' })
    }
    const formerChildren = await Promise.all([...childIds].filter((child) => !liveChildren.has(child)).slice(-100).map(async (childId) => {
      const child = await observe(ctx, childId).catch(() => undefined)
      const version = child?.presetId && stored.get(child.presetId)
      if (!child || !version || child.parentSessionId !== sessionId) return undefined
      const summary: AgentSessionSummary = {
        sessionId: childId, presetId: version.presetId, id: version.definition.id, version: version.version,
        parentSessionId: sessionId, status: 'historical', idle: false,
        ...(child.outcome ? { outcome: child.outcome } : {}),
      }
      return summary
    }))
    children.push(...formerChildren.filter((child) => child !== undefined))
    return {
      sessionId, presetId: snapshot.presetId, id, version: snapshot.version, parentSessionId: parent,
      status: agent ? 'live' : 'historical', idle: agent?.status === 'idle',
      ...(observed?.outcome ? { outcome: observed.outcome } : {}),
      recordedPresetId: recorded, currentVersion: data.entries.find((entry) => entry.id === id)?.activeVersion ?? null,
      model, tools, expectedTools: expected, skills, sources,
      ...(current ? { toolDetails: current.tools } : {}),
      ...(step ? { step: step.step } : {}),
      ...(current || step ? { contributions: [...current?.toolInventory.contributions ?? [], ...step?.contributions ?? []] } : {}),
      children,
      observedAt: new Date().toISOString(), diagnostics,
    }
  }

  return { inspect, sessions }
}
