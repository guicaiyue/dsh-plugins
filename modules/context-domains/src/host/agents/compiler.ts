import type {
  AgentCatalog, AgentDefinition, AgentDiagnostic, AgentEvidence, AgentPreview, AgentRef,
} from '../../shared/agents/types.ts'
import { PRESET_SUBAGENT_TOOL } from '../../shared/agents/types.ts'
import { SUBAGENT_MODELS } from '../../shared/agents/delegation-tools.ts'
import { verifyPluginSelections } from './plugin-sources.ts'
import { validateAgentDefinition } from '../../shared/agents/validation.ts'
import { FIXED_SESSION_PLUGIN_IDS } from '../../shared/agents/session-defaults.ts'

export const AGENT_COMPILER_VERSION = 1
export const NATIVE_PACKAGE = '@deepseek-ai/dsh-'

export interface PresetRow {
  id: string
  name: string
  config?: Record<string, unknown> | PresetRow[]
  group?: boolean
  isolate?: Record<string, boolean>
}

export interface NativePreset {
  id: string
  name: string
  description: string
  order: number
  plugins: PresetRow[]
}

export interface CompileOptions {
  platformTool: 'bash' | 'pwsh'
  packagedSkillDir?: string
  compaction: boolean
  delegationGuide?: string
}

export function compactionEnabled(definition: AgentDefinition, available: boolean): boolean {
  return available && definition.context.compaction !== false
}

export interface CompileDependency {
  ref: AgentRef
  presetId: string
  digest: string
  definition: AgentDefinition
  ready: boolean
}

export const presetIdOf = (id: string, version: number): string => `hc-${id}-v${version}`
/** 原地更新后的稳定宿主注册 ID：保存时只替换它，不再往 DSH 选择器堆新版本 ID。 */
export const stablePresetIdOf = (id: string): string => `hc-${id}`

export const extraNativeTools = [
  { name: SUBAGENT_MODELS, source: 'tool-subagent', category: 'other', writes: false, description: '查询并指定子代理模型。需先启用原生子代理委派，模型范围由宿主授权。' },
  { name: 'present', source: 'tool-present', category: 'files', writes: false, description: '向用户交付已有文件。' },
  { name: 'ask_user_question', source: 'tool-ask-user', category: 'other', writes: false, description: '向用户提出问题并等待回答。' },
  { name: 'todo_write', source: 'tool-todo', category: 'other', writes: true, description: '更新会话任务清单。' },
  { name: 'web_search', source: 'tool-web', category: 'search', writes: false, description: '使用宿主配置的网页搜索服务。' },
  { name: 'web_fetch', source: 'tool-web', category: 'search', writes: false, description: '使用宿主配置的网页获取服务。' },
] as const

const fsTools = [
  ['read', 'read'],
  ['read_image', 'readImage'],
  ['write', 'write'],
  ['edit', 'edit'],
  ['apply_patch', 'applyPatch'],
] as const

export const baseNativeTools = [
  ...fsTools.map(([name]) => ({ name, category: 'files' as const, source: 'tool-fs', writes: ['write', 'edit', 'apply_patch'].includes(name) })),
  ...['glob', 'grep'].map((name) => ({ name, category: 'search' as const, source: 'tool-fs-search', writes: false })),
  ...['bash', 'pwsh'].map((name) => ({ name, category: 'terminal' as const, source: `tool-${name}`, writes: true })),
]

export const nativeToolOptions = [...baseNativeTools, ...extraNativeTools]

const row = (id: string, config?: Record<string, unknown>): PresetRow => ({
  id, name: NATIVE_PACKAGE + id, ...(config === undefined ? {} : { config }),
})

export function expectedTools(definition: AgentDefinition): string[] {
  return [
    ...definition.tools,
    ...(definition.skills.mode === 'off' ? [] : ['skill']),
    ...(definition.delegation.mode !== 'off' ? ['subagent'] : []),
  ].sort()
}

export function buildNativePreset(
  definition: AgentDefinition,
  version: number,
  options: CompileOptions,
  hostId?: string,
): NativePreset {
  const childId = (ref: AgentRef): string => stablePresetIdOf(ref.id)
  const selected = new Set(definition.tools)
  const plugins: PresetRow[] = [
    row(FIXED_SESSION_PLUGIN_IDS[0], {
      prefix: definition.persona.prefix, suffix: [definition.persona.suffix, options.delegationGuide].filter(Boolean).join('\n\n'), complete: false,
      includeRuntimeContext: definition.context.optionalRuntime,
    }),
    row(FIXED_SESSION_PLUGIN_IDS[1], {
      allow: [...expectedTools(definition), ...(definition.usage.includes('primary') ? [PRESET_SUBAGENT_TOOL] : [])].sort(),
    }),
  ]
  if (definition.context.instructions) plugins.push(row('agent-instructions', { maxBytes: 65536 }))
  if (definition.context.time) plugins.push(row('time-context'))
  if (fsTools.some(([name]) => selected.has(name))) {
    plugins.push(row('tool-fs', Object.fromEntries(fsTools.map(([name, field]) => [field, selected.has(name)]))))
  }
  if (selected.has('glob') || selected.has('grep')) plugins.push(row('tool-fs-search', { sampleOverCapGlobResults: false }))
  if (selected.has(options.platformTool)) plugins.push(row(`tool-${options.platformTool}`))
  if (selected.has('present')) plugins.push(row('tool-present'))
  if (selected.has('ask_user_question')) plugins.push(row('tool-ask-user'))
  if (selected.has('todo_write')) plugins.push(row('tool-todo', { allowParallelInProgress: true, reminder: { enabled: false } }))
  if (selected.has('web_search') || selected.has('web_fetch')) {
    plugins.push(row('tool-web', { search: selected.has('web_search'), fetch: selected.has('web_fetch') }))
  }
  if (definition.skills.mode !== 'off') {
    plugins.push(row('skill-filesystem', {
      ...(options.packagedSkillDir === undefined ? {} : { customSkillDirs: [options.packagedSkillDir] }),
    }), row('tool-skill'))
  }
  if (compactionEnabled(definition, options.compaction)) {
    plugins.push({
      id: 'compaction', name: 'cordis:group', group: true,
      isolate: { compaction: true, toolResultPruner: true },
      config: [
        row('compaction-basic'), row('command-compact'),
        row('compaction-tool-result-pruner', { thresholdChars: 8192, headChars: 4096, tailChars: 1024 }),
      ],
    })
  }
  const delegation = definition.delegation
  if (delegation.mode === 'native' || (delegation.mode === 'spawn' && delegation.default !== null)) {
    const models = selected.has(SUBAGENT_MODELS)
    plugins.push(row('tool-subagent', {
      provider: 'spawn', toolName: 'subagent', maxDepth: 1, modelSelection: models, modelDiscovery: models,
      ...(delegation.mode === 'spawn' && delegation.default ? {
        agentPreset: childId(delegation.default), allowedAgentPresets: delegation.children.map(childId),
      } : {}),
    }))
  }
  const usage = definition.usage.map((kind) => kind === 'primary' ? '主会话' : '子会话').join(' / ')
  return {
    id: hostId ?? stablePresetIdOf(definition.id),
    name: `${definition.name} · ${usage}`,
    description: definition.description, order: 100, plugins,
  }
}

export function reportSources(definition: AgentDefinition, options: CompileOptions): AgentEvidence[] {
  const evidence = (path: string, source: string, detail: string, unknown = false): AgentEvidence => ({
    path, source, detail, status: unknown ? 'unknown' : 'expected',
  })
  return [
    evidence('persona', 'dsh-persona', '将主要指令和补充指令加入系统提示词。'),
    evidence('context.instructions', 'dsh-agent-instructions', definition.context.instructions ? '按实际目录加载用户与项目指令。' : '本组合未装配目录指令行。'),
    evidence('context.time', 'dsh-time-context', definition.context.time ? '启用时间上下文。' : '本组合未装配时间上下文。'),
    evidence('context.optionalRuntime', 'dsh-system-prompt', definition.context.optionalRuntime ? '允许可选运行时上下文。' : '抑制可选运行时上下文。必需项仍可出现。'),
    ...(definition.plugins ?? []).filter((source) => source.enabled).map((source) =>
      evidence('plugins', source.entryId, '复用当前 Profile 已加载来源的所选能力。实际工具与技能取决于会话作用域。')),
    evidence('tools', 'dsh-tool-registry-native', '使用当前作用域的原生工具允许名单。宿主沙箱与审批独立生效。'),
    evidence('skills', 'dsh-tool-skill', definition.skills.mode === 'off' ? '本组合关闭技能工具。' : '技能目录由实际来源、目录和会话遮罩共同决定。'),
    evidence('model', 'dsh-agent', definition.model.mode === 'fixed' ? '固定模型通过 Harness 新建会话时设置。' : '主会话使用宿主默认，子会话继承父会话路由。'),
    evidence('memory', 'harness-memory', '记忆与其他消息注入取决于宿主钩子和历史。', true),
    evidence('context.compaction', 'dsh-compaction-basic', definition.context.compaction === false
      ? '本组合关闭隔离压缩组。' : options.compaction ? '装配隔离压缩组，预算来自宿主。' : '当前宿主未验证可用的压缩组。',
    definition.context.compaction !== false && !options.compaction),
    evidence('delegation', 'dsh-tool-subagent', definition.delegation.mode === 'off' ? '本组合未装配委派入口。' : '使用原生 spawn 在当前工作目录新建独立子会话。'),
  ]
}

export interface CompileResult {
  definition: AgentDefinition | null
  dependencies: AgentRef[]
  diagnostics: AgentDiagnostic[]
  derivedTools: string[]
  sources: AgentEvidence[]
  diff: AgentPreview['diff']
}

export function compileAgent(
  input: unknown,
  catalog: AgentCatalog,
  dependencies: CompileDependency[],
  options: CompileOptions,
  previous?: AgentDefinition,
  modules?: ReadonlySet<string>,
): CompileResult {
  const { definition, diagnostics } = validateAgentDefinition(input)
  const report = (severity: AgentDiagnostic['severity'], path: string, code: string, message: string) =>
    diagnostics.push({ severity, path, code, message })
  if (!definition) return { definition, diagnostics, dependencies: [], derivedTools: [], sources: [], diff: [] }

  if (definition.context.compaction === true && !options.compaction) {
    report('warning', 'context.compaction', 'compaction-unavailable', '当前宿主无法装配压缩组。')
  }
  if (catalog.capabilities.registration && catalog.capabilities.directoryInstructions === false && definition.context.instructions) {
    report('error', 'context.instructions', 'directory-instructions-unavailable', '当前宿主无法装配用户与目录指令。')
  }
  if (catalog.capabilities.registration && catalog.capabilities.timeContext === false && definition.context.time) {
    report('error', 'context.time', 'time-context-unavailable', '当前宿主无法装配时间信息。')
  }

  verifyPluginSelections(definition, catalog, report)
  if (definition.delegation.mode === 'off' && definition.tools.includes(SUBAGENT_MODELS)) {
    report('error', 'tools', 'delegation-required', '请先启用原生子代理委派，或移除 list_subagent_models。')
  }
  if (!catalog.capabilities.registration) {
    const reason = catalog.diagnostics.find((item) => item.path === 'host')
    report('error', 'host', reason?.code ?? 'host-unavailable', reason?.message ?? '当前宿主没有可用的 DSH Preset 注册服务。')
  }
  for (const name of definition.tools) {
    const choice = catalog.tools.find((option) => option.name === name)
    if (!choice?.available || choice.category === 'derived' || choice.control === 'observe') {
      report('error', 'tools', 'unsupported-tool', `当前宿主未提供已审核的工具映射：${name}。`)
    } else if (choice.control === 'allow') {
      report('warning', 'tools', 'inherited-tool', `${name} 按名称放行 Profile 注册的工具。来源依据名称与当前服务推定，宿主和提供者决定其权限与副作用。`)
    } else if (name === 'web_search' || name === 'web_fetch') {
      report('warning', 'tools', 'route-dependent-tool', `${name} 仅在会话的模型路由具备可用的网页服务时出现。`)
    }
  }
  if (definition.tools.includes(options.platformTool)) report('warning', 'tools', 'terminal-writes', '终端可以写入文件，关闭编辑工具不会收紧终端的写入权限。')

  const model = definition.model
  if (model.mode === 'fixed') {
    const match = catalog.models.find((option) => option.provider === model.provider && option.model === model.model)
    if (!match || !match.primary || (model.effort && !match.efforts.includes(model.effort))) {
      report('error', 'model', 'unsupported-model', '当前宿主未验证该模型路由或推理等级。')
    }
    if (definition.usage.includes('child') && (!catalog.capabilities.fixedChildModel || !match?.child)) {
      report('error', 'model', 'unverified-child-route', '宿主无法持续核对子会话固定模型路由的授权，请选择继承。')
    }
  }
  if (definition.skills.mode !== 'off' && !catalog.skillsComplete) {
    report('warning', 'skills', 'incomplete-skill-directory', '预览的技能目录可能不全，启动后按实际作用域核对。')
  }
  if (definition.skills.mode === 'pick') {
    if (!catalog.capabilities.skillPick) report('error', 'skills', 'skill-filter-unavailable', '当前宿主未验证技能遮罩顺序。')
    const source = definition.skills.source
    if (source && catalog.skillPresets.find((item) => item.id === source.id)?.digest !== source.digest) {
      report('warning', 'skills.source', 'skill-preset-changed', '来源预设已变动，仍使用当前配置中的名单。')
    }
    if (catalog.skillsComplete) {
      for (const name of definition.skills.keep) {
        if (!catalog.skills.some((item) => item.name === name)) report('warning', 'skills.keep', 'skill-not-discovered', `当前目录未发现 ${name}。`)
      }
    }
  }
  const requested = definition.delegation.mode === 'spawn' ? definition.delegation.children : []
  const childModels: string[] = []
  for (const ref of requested) {
    const dependency = dependencies.find((item) => item.ref.id === ref.id && item.ref.version === ref.version)
    if (!dependency || !dependency.ready || !dependency.definition.usage.includes('child')) {
      report('error', 'delegation.children', 'missing-dependency', `子 Preset ${ref.id} 不可供新引用。`)
      continue
    }
    if (dependency.definition.delegation.mode !== 'off') {
      report('error', 'delegation.children', 'delegation-depth', `子 Preset ${ref.id} 仍可继续委派。`)
    }
    if (dependency.definition.childScope) {
      report('error', 'delegation.children', 'scoped-child-reference', '已配置可见范围的子 Preset 通过动态入口调用。请移除此固定引用。')
    }
    childModels.push(JSON.stringify(dependency.definition.model))
  }
  if (new Set(childModels).size > 1) report('error', 'delegation.children', 'mixed-child-routes', '供子会话使用的 Preset 须采用相同的模型策略。')
  if (childModels.some((route) => route !== '{"mode":"inherit"}')) {
    report('error', 'delegation.children', 'unverified-child-route', '当前仅开放继承父路由的子 Preset。')
  }
  if (modules && catalog.capabilities.registration) {
    for (const [path, module, required] of [
      ['persona', 'persona', true], ['tools', 'tool-registry-native', true],
      ['skills', 'tool-skill', definition.skills.mode !== 'off'],
      ['skills', 'skill-filesystem', definition.skills.mode !== 'off'],
      ['delegation', 'tool-subagent', definition.delegation.mode !== 'off'],
    ] as const) {
      if (required && !modules.has(module)) report('error', path, 'unsupported-module', `未验证宿主组件 ${module}。`)
    }
  }
  const diff = (Object.keys(definition) as (keyof AgentDefinition)[])
    .filter((path) => JSON.stringify(previous?.[path]) !== JSON.stringify(definition[path]))
    .map((path) => ({ path, previous: previous?.[path] ?? null, value: definition[path] }))
  const derivedTools = expectedTools(definition)
  if (catalog.capabilities.dynamicDelegation && definition.usage.includes('primary')) derivedTools.push(PRESET_SUBAGENT_TOOL)
  return { definition, diagnostics, dependencies: requested, derivedTools: derivedTools.sort(), sources: reportSources(definition, options), diff }
}
