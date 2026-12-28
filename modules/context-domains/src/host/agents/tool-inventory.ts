import type {
  AgentCapabilities, AgentContextContribution, AgentMcpServer, AgentPresetComponent, AgentPresetComposition, AgentToolInventory, AgentToolOption,
} from '../../shared/agents/types.ts'
import { PRESET_SUBAGENT_TOOL } from '../../shared/agents/types.ts'
import { listPluginInfos, type PluginInfo } from '../plugins.ts'
import { serviceOf, type HostCtx } from '../types.ts'
import { extraNativeTools, nativeToolOptions, NATIVE_PACKAGE, type CompileOptions } from './compiler.ts'
import { reviewedProfileTools } from './reviewed-profile-tools.ts'
import { childSpawnBackend, nativeAgents, nativePresets, nativeTools, type NativeAgent } from './native.ts'

interface InventoryBuild {
  policy: NonNullable<AgentCapabilities['toolPolicy']>
  supported: boolean
  modules: ReadonlySet<string>
  options: Pick<CompileOptions, 'platformTool'>
}
const PROFILE_SCOPE = 'profile'
const NAME = /^[a-zA-Z0-9_-]{1,64}$/
const MCP_NAME = /^[a-zA-Z0-9_.-]{1,128}$/
const MCP_STATES = new Set(['closed', 'waiting-credentials', 'waiting-authorization', 'connecting', 'connected', 'reconnecting', 'failed', 'disabled'])

const nativeSources: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['tool-cordis', ['cordis_inspect']],
  ['tool-bash-persistent', ['bash']],
  ['tool-pwsh-persistent', ['pwsh']],
  ['tool-document', ['document_render', 'document_convert', 'document_recalculate']],
  ['tool-jobs', ['job_list', 'job_output', 'job_kill']],
  ['tool-schedule', ['schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view']],
  ['tool-goal', ['get_goal', 'create_goal', 'update_goal']],
  ['tool-subagent', ['subagent', 'subagent_fork']],
  ['tool-subagent-control', ['send_message', 'wait_agent', 'list_agents', 'list_subagent_models']],
  ['plugin-manager/tools', ['plugin_manager']],
  ['plugin-market/tools', ['plugin_market']],
  ['tool-workflow', ['workflow']],
  ['tool-registry-ptc', ['run_code']],
  ['tool-agent-team', ['team_task_create', 'team_task_get', 'team_task_list', 'team_task_update']],
  ['tool-terminal', ['terminal_open', 'terminal_send', 'terminal_read', 'terminal_signal', 'terminal_close', 'terminal_list']],
  ['tool-skill', ['skill']],
  ...nativeToolOptions.map((tool) => [tool.source, [tool.name]] as const),
]
const harnessSources: ReadonlyArray<readonly [string, string, readonly string[]]> = [
  ['harness-memory', 'dsh-harness/memory', ['horon']],
  ['harness-context', 'dsh-harness/context', ['agent_config']],
  ['harness-shell', 'dsh-harness/shell', ['design_library']],
  ['harness-distribution', 'dsh-harness/distribution', ['plugin_updater']],
]

interface ScopeRead {
  label: string
  names: string[]
  complete: boolean
  components?: AgentPresetComponent[]
}

export function toolNames(rows: ReadonlyArray<{ name: string }>): string[] {
  return [...new Set(rows.map((row) => row?.name).filter(validToolName))].sort()
}

function validToolName(name: unknown): name is string {
  return typeof name === 'string' && NAME.test(name)
}

function readScope(ctx: HostCtx, label: string, key?: object, components?: AgentPresetComponent[]): ScopeRead | undefined {
  try {
    const tools = nativeTools(ctx)?.getAll?.(key)
    return tools && { label, names: toolNames(tools), complete: tools.every((row) => validToolName(row?.name)), ...(components ? { components } : {}) }
  } catch {
    return undefined
  }
}

export function mcpDirectory(ctx: HostCtx): { available: boolean; servers: AgentMcpServer[] } {
  const manager = serviceOf<{ list?(): ReadonlyArray<{
    name?: unknown
    configured?: unknown
    status?: { state?: unknown; toolCount?: unknown }
  }> }>(ctx, 'mcpManager')
  try {
    const rows = manager?.list?.()
    if (!Array.isArray(rows)) return { available: false, servers: [] }
    const servers = rows.flatMap(({ name, configured, status }): AgentMcpServer[] => {
      if (typeof name !== 'string' || !MCP_NAME.test(name) || !status || !MCP_STATES.has(status.state)) return []
      const count = status.toolCount
      return [{
        name, state: status.state, configured: configured === true, tools: [],
        ...(typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? { toolCount: count } : {}),
      }]
    })
    return { available: true, servers }
  } catch {
    return { available: false, servers: [] }
  }
}

function mcpSource(name: string, servers: AgentMcpServer[]): AgentMcpServer | undefined {
  const matches = servers.filter((server) => name.startsWith(`mcp__${server.name.replace(/[^a-zA-Z0-9_-]/g, '_')}__`))
  // Under ambiguous or truncated namespaces, rc.4 has no public provenance API.
  return matches.length === 1 ? matches[0] : undefined
}

function harnessPlugin(plugins: readonly PluginInfo[], id: string, moduleName: string) {
  return plugins.find((row) => (row.entryId === id || row.entryId === `include:${id}`) &&
    row.moduleName === moduleName && row.enabled === true)
}

function observedSource(
  name: string, scopes: ScopeRead[], plugins: PluginInfo[], agentScoped: boolean,
): Pick<AgentToolOption, 'source' | 'sourceKind' | 'entryId' | 'sourceEvidence'> {
  const native = new Set(nativeSources.filter(([, tools]) => tools.includes(name)).map(([source]) => NATIVE_PACKAGE + source))
  const matches = new Map<string, AgentPresetComponent>()
  for (const scope of scopes) {
    for (const component of scope.components ?? []) {
      if (component.name === NATIVE_PACKAGE + 'tool-subagent' &&
        (name === 'subagent' || name === 'subagent_fork') &&
        component.entryId !== (name === 'subagent' ? 'tool-subagent' : 'tool-subagent-fork')) continue
      if (component.status === 'ready' && native.has(component.name)) {
        matches.set(component.name, component)
      }
    }
  }
  const nativeRows = [...matches.values()]
  if (nativeRows.length === 1) {
    const component = nativeRows[0]!
    return { source: component.name, sourceKind: 'native', sourceEvidence: 'inferred', ...(component.entryId ? { entryId: component.entryId } : {}) }
  }
  const harness = harnessSources.find(([, , tools]) => tools.includes(name))
  const plugin = harness && harnessPlugin(plugins, harness[0], harness[1])
  if (plugin?.entryId && plugin.moduleName && (agentScoped || scopes.some((scope) => scope.label === PROFILE_SCOPE))) {
    return { source: plugin.moduleName, sourceKind: 'plugin', sourceEvidence: 'inferred', entryId: plugin.entryId }
  }
  return { source: '来源未确认', sourceKind: 'unknown' }
}

export function readPresetTools(
  ctx: HostCtx, key: object, components: AgentPresetComponent[] | undefined, plugins: PluginInfo[],
  mcp: ReturnType<typeof mcpDirectory>,
  expected?: ReadonlySet<string>,
): Pick<AgentPresetComposition, 'tools' | 'toolsComplete' | 'mcpAvailable' | 'mcpServers'> {
  const scope = readScope(ctx, 'preset', key, components)
  const tools = scope?.names.filter((name) => name !== PRESET_SUBAGENT_TOOL && (expected?.has(name) ?? true)).map((name) => {
    const server = mcpSource(name, mcp.servers)
    return server
      ? { name, source: server.name, sourceKind: 'mcp' as const, sourceEvidence: 'inferred' as const, mcpServer: server.name }
      : { name, ...observedSource(name, [scope], plugins, true) }
  }) ?? []
  const mcpServers = mcp.servers.flatMap(({ name, state, configured }) => {
    const names = tools.filter((tool) => 'mcpServer' in tool && tool.mcpServer === name).map((tool) => tool.name)
    return names.length ? [{ name, state, configured, tools: names }] : []
  })
  const toolsComplete = scope?.complete === true && scope.names.length === tools.length &&
    (expected === undefined || expected.size === tools.length)
  return { tools, toolsComplete, mcpAvailable: mcp.available, mcpServers }
}

function contributions(skills: boolean, memory: PluginInfo | undefined): AgentContextContribution[] {
  return [
    {
      name: 'skill-catalog', source: NATIVE_PACKAGE + 'tool-skill', scope: '会话预处理',
      control: '技能模式与会话名单', status: skills ? 'expected' : 'unknown',
      detail: '宿主按会话目录和名单生成技能摘要消息。用户显式调用技能使用独立的 skill-invocation 消息。',
    },
    ...(memory?.moduleName ? [{
      name: 'horon-project', source: memory.moduleName, scope: '技能提供者与宿主生命周期钩子',
      control: '技能名单控制模型可见性，Horon 提醒由记忆模块管理', status: 'expected' as const,
      detail: '技能正文按项目目录提供。Horon 提醒可以单独出现，提醒不是技能正文，也不是 horon 工具授权。',
    }] : []),
  ]
}

export async function readToolInventory(
  ctx: HostCtx,
  build: InventoryBuild,
  { presets = [], full = true, agent, standardScope, pluginInfos, hasOwnedDelegation }: {
    presets?: { id: string; components?: AgentPresetComponent[] }[]
    full?: boolean
    agent?: NativeAgent
    standardScope?: object | null
    pluginInfos?: PluginInfo[]
    hasOwnedDelegation?: (agent: NativeAgent) => boolean
  } = {},
): Promise<{ tools: AgentToolOption[]; toolInventory: AgentToolInventory }> {
  const mcp = mcpDirectory(ctx)
  const service = nativePresets(ctx)
  const scopes: ScopeRead[] = []
  let complete = true
  const add = (scope: ScopeRead | undefined, ownedDelegation = false) => {
    if (scope) scopes.push(ownedDelegation ? scope : {
      ...scope, names: scope.names.filter((name) => name !== PRESET_SUBAGENT_TOOL),
    })
    if (scope?.complete !== true) complete = false
  }
  if (!agent) add(readScope(ctx, PROFILE_SCOPE))
  const plugins = pluginInfos ?? (full || scopes.some((scope) => scope.names.some((name) => reviewedProfileTools.has(name)))
    ? (await listPluginInfos(ctx)).infos : [])
  const components = presets.find((row) => row.id === 'standard')?.components
  if (full && !agent && standardScope !== undefined) {
    add(standardScope ? readScope(ctx, 'standard', standardScope, components) : undefined)
  } else if (full && !agent && service?.acquireScope) {
    try {
      await using lease = await service.acquireScope('standard')
      add(readScope(ctx, 'standard', lease.key, components))
    } catch { complete = false }
  } else if (full && !agent) {
    complete = false
  }
  if (full || agent) {
    const agents = agent ? [agent] : nativeAgents(ctx)?.list?.() ?? []
    for (const live of agents) {
      try {
        const id = live.ctx && service?.composedPreset?.(live.ctx)
        const label = agent ? '当前会话' : id && NAME.test(id) ? `会话 · ${id}` : '会话'
        const components = presets.find((row) => row.id === id)?.components ??
          (live.ctx && service?.inspectCompositions?.(live.ctx).find((row) => row.id === id)?.modules?.flatMap((module) =>
            typeof module.moduleName === 'string' ? [{ name: module.moduleName, status: 'ready' as const }] : []))
        add(readScope(ctx, label, live, components), hasOwnedDelegation?.(live))
      } catch { complete = false }
    }
  }

  const rows = new Map<string, AgentToolOption>()
  const fileToolsReady = Boolean(nativeTools(ctx) && serviceOf(ctx, 'systemPrompt') && serviceOf(ctx, 'workingDirectory'))
  const fileServices = new Map([
    ['tool-fs', fileToolsReady && Boolean(serviceOf(ctx, 'fs'))],
    ['tool-fs-search', fileToolsReady && Boolean(serviceOf(ctx, 'subprocess'))],
  ])
  for (const { name, category, source, writes, ...detail } of nativeToolOptions) {
    const reviewed = !extraNativeTools.some((tool) => tool.name === name) || build.policy === 'native-allow'
    const available = build.supported && reviewed && build.modules.has(source) && fileServices.get(source) !== false &&
      (category !== 'terminal' || name === build.options.platformTool)
    rows.set(name, {
      name, category, source, writes, ...detail, sourceKind: 'native', sourceEvidence: 'assembly', control: 'assemble', available,
      ...(available ? {} : { reason: '当前宿主、版本或平台未验证此原生工具组件。' }),
    })
  }
  for (const [name, source] of [['skill', 'tool-skill'], ['subagent', 'tool-subagent']] as const) {
    rows.set(name, {
      name, source, category: 'derived', sourceKind: 'native', sourceEvidence: 'assembly', writes: false, control: 'derived',
      available: build.supported && build.modules.has(source),
      reason: name === 'skill' ? '由技能模式控制。' : '由子会话委派设置控制。',
    })
  }
  rows.set(PRESET_SUBAGENT_TOOL, {
    name: PRESET_SUBAGENT_TOOL, source: 'dsh-harness/context', category: 'derived', sourceKind: 'plugin',
    sourceEvidence: 'assembly', writes: false, control: 'derived', available: Boolean(childSpawnBackend(ctx)),
    reason: '由主会话作用域注册，按可见范围发现已启用的子 Preset。',
  })
  const observed = [...new Set(scopes.flatMap((scope) => scope.names))].sort()
  for (const name of observed) {
    const visible = scopes.filter((scope) => scope.names.includes(name))
    const observedIn = [...new Set(visible.map((scope) => scope.label))]
    const known = rows.get(name)
    const mcpServer = mcpSource(name, mcp.servers)
    if (mcpServer) mcpServer.tools.push(name)
    const allowMcp = mcpServer?.configured === true && mcpServer.state === 'connected' &&
      build.policy === 'native-allow' && observedIn.includes(PROFILE_SCOPE)
    const source = observedSource(name, visible, plugins, agent !== undefined)
    const reviewedPlugin = reviewedProfileTools.get(name)
    const allowPlugin = reviewedPlugin !== undefined && source.source === reviewedPlugin.source && source.sourceKind === 'plugin' &&
      build.policy === 'native-allow' && observedIn.includes(PROFILE_SCOPE)
    const allow = allowMcp || allowPlugin
    if (known) {
      rows.set(name, { ...known, observedIn, ...(source.entryId ? { entryId: source.entryId } : {}) })
    } else {
      rows.set(name, {
        name, category: 'other', ...(mcpServer
          ? { source: mcpServer.name, sourceKind: 'mcp' as const, sourceEvidence: 'inferred' as const, mcpServer: mcpServer.name }
          : source),
        observedIn, available: allow, writes: allowPlugin && reviewedPlugin.writes, control: allow ? 'allow' : 'observe',
        reason: allowMcp ? '放行当前 Profile 的同名工具。MCP 来源由名称和服务状态推定；副作用由提供者决定。'
          : allowPlugin ? `放行当前 Profile 的同名工具。来源由名称与活动插件行推定。${reviewedPlugin.access}`
          : name === 'plugin_updater' ? '插件更新会修改 Profile 的插件安装，仅供观察。'
          : reviewedPlugin ? '当前宿主或作用域未确认此第一方工具可从 Profile 继承。'
          : name === 'run_code' ? '这是 PTC 的程序入口，自定义 Preset 使用原生工具注册表。'
          : mcpServer ? '当前宿主未确认此 MCP 工具可从 Profile 继承。'
          : '这是目录中实际发现的工具，本编辑器尚未验证其作用域或装配与授权方式。',
      })
    }
  }
  const memory = harnessPlugin(plugins, 'harness-memory', 'dsh-harness/memory')
  return {
    tools: [...rows.values()].filter((row) => !agent || row.observedIn?.length),
    toolInventory: {
      complete, observedCount: observed.length, scopes: [...new Set(scopes.map((scope) => scope.label))],
      mcpAvailable: mcp.available, mcpServers: mcp.servers,
      contributions: contributions(observed.includes('skill'), memory),
    },
  }
}
