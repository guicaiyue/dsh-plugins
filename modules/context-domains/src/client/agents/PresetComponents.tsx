import { Badge, Collapsible, EmptyState, Filter, Input, List, ListRow, Select, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import { FIXED_SESSION_PLUGIN_IDS, isRecommendedReadOnlyTool } from '../../shared/agents/session-defaults.ts'
import type { AgentCatalog, AgentPresetComponent, AgentPresetSummary } from '../../shared/agents/types.ts'
import { PresetCapabilities, type SnapshotView } from './PresetCapabilities.tsx'
import { PromptInjections } from './PromptInjections.tsx'
import { usePresetSessionSnapshot, type PresetSessionSnapshotState } from './usePresetSessionSnapshot.ts'

const COMPONENT_STATUS = {
  ready: { label: '已加载', tone: 'ok' },
  disabled: { label: '已停用', tone: 'neutral' },
  declared: { label: '已声明', tone: 'neutral' },
  conditional: { label: '按条件加载', tone: 'neutral' },
  pending: { label: '等待加载', tone: 'warn' },
  loading: { label: '正在加载', tone: 'warn' },
  unloading: { label: '正在卸载', tone: 'warn' },
  failed: { label: '加载失败', tone: 'danger' },
  unavailable: { label: '状态未知', tone: 'warn' },
} as const

const GROUPS = [
  { id: 'prompt', label: '指令与上下文' },
  { id: 'tools', label: '原生工具' },
  { id: 'skills', label: '技能' },
  { id: 'delegation', label: '会话委派' },
  { id: 'workflow', label: '任务与工作流' },
  { id: 'management', label: '插件与环境管理' },
  { id: 'runtime', label: '宿主运行支持' },
  { id: 'other', label: '其他插件' },
] as const

type Group = typeof GROUPS[number]['id']
type Adjustment = 'copy' | 'choose' | 'skill' | 'choose-tool'
const KNOWN: Record<string, [Group, string, Adjustment?]> = {
  'persona': ['prompt', '系统提示词', 'choose'],
  'agent-instructions': ['prompt', '目录指令', 'copy'],
  'time-context': ['prompt', '时间信息', 'copy'],
  'tool-fs': ['tools', '文件工具', 'copy'],
  'tool-fs-search': ['tools', '文件搜索', 'copy'],
  'tool-bash': ['tools', 'Bash 命令', 'choose-tool'],
  'tool-pwsh': ['tools', 'PowerShell 命令', 'choose-tool'],
  'tool-skill': ['skills', '技能调用工具', 'skill'],
  'skill-filesystem': ['skills', '读取技能文件', 'skill'],
  'tool-subagent': ['delegation', '子会话委派', 'choose'],
  'tool-subagent-control': ['delegation', '子会话控制'],
  'tool-jobs': ['workflow', '后台任务'],
  'tool-schedule': ['workflow', '定时任务'],
  'command-goal': ['workflow', '目标命令'],
  'tool-goal': ['workflow', '任务目标'],
  'tool-todo': ['workflow', '任务清单', 'choose-tool'],
  'plan-mode': ['workflow', '计划模式'],
  'workflow-ptc': ['workflow', 'PTC 工作流'],
  'tool-workflow': ['workflow', '工作流工具'],
  'tool-ask-user': ['tools', '向用户提问', 'choose-tool'],
  'tool-web': ['tools', '网页搜索与获取', 'choose-tool'],
  'tool-present': ['tools', '交付文件', 'choose-tool'],
  'tool-document': ['tools', '文档工具'],
  'tool-cordis': ['management', '宿主管理工具'],
  'plugin-manager/tools': ['management', '插件管理工具'],
  'plugin-market/tools': ['management', '插件市场工具'],
  'tool-registry-native': ['runtime', '原生工具注册'],
  'compaction-basic': ['runtime', '上下文压缩'],
  'command-compact': ['runtime', '压缩命令'],
  'compaction-tool-result-pruner': ['runtime', '裁剪旧工具结果'],
}

const NATIVE_PREFIX = '@deepseek-ai/dsh-'
const BASIC_PLUGIN_PACKAGES = new Set([
  ...FIXED_SESSION_PLUGIN_IDS, 'agent-instructions', 'time-context', 'tool-fs', 'tool-fs-search',
  'compaction-basic', 'command-compact', 'compaction-tool-result-pruner',
].map((id) => NATIVE_PREFIX + id))
const FILE_TOOL_PACKAGES = new Set([NATIVE_PREFIX + 'tool-fs', NATIVE_PREFIX + 'tool-fs-search'])

function isBasicPlugin(preset: AgentPresetSummary, row: AgentPresetComponent): boolean {
  if (preset.source !== 'builtin' || row.status !== 'ready' || !BASIC_PLUGIN_PACKAGES.has(row.name)) return false
  if (!FILE_TOOL_PACKAGES.has(row.name)) return true
  if (!preset.composition?.toolsComplete) return false
  if (preset.components?.filter((component) => component.name === row.name && component.status === 'ready').length !== 1) return false
  const tools = preset.composition.tools.filter((tool) => tool.source === row.name)
  if (row.name === NATIVE_PREFIX + 'tool-fs' && preset.composition.tools.some((tool) =>
    tool.sourceKind === 'unknown' && ['write', 'edit', 'apply_patch'].includes(tool.name))) return false
  return tools.length > 0 && tools.every((tool) => tool.sourceKind === 'native' && isRecommendedReadOnlyTool(tool.name))
}

function componentInfo(row: AgentPresetComponent): [Group, string, Adjustment?] {
  const name = row.name.startsWith(NATIVE_PREFIX) ? row.name.slice(NATIVE_PREFIX.length) : ''
  return Object.hasOwn(KNOWN, name) ? KNOWN[name]! : ['other', '']
}

function adjustmentLabel(preset: AgentPresetSummary, row: AgentPresetComponent, catalog: AgentCatalog | null, adjustment?: Adjustment) {
  if (!preset.importable || !adjustment) return '只读'
  if (adjustment === 'choose-tool' && catalog && !catalog.tools.some((tool) =>
    tool.available && (tool.source === row.name || NATIVE_PREFIX + tool.source === row.name),
  )) return '当前不可选'
  if (preset.source === 'harness') return row.name === NATIVE_PREFIX + 'tool-subagent' ? '到副本设置' : '按配置复制'
  if (adjustment === 'choose' || adjustment === 'choose-tool') return '到副本设置'
  const loadedSkills = ['tool-skill', 'skill-filesystem'].every((name) =>
    preset.components?.some((row) => row.name === NATIVE_PREFIX + name && row.status === 'ready'),
  )
  if (row.status === 'ready' && (adjustment === 'copy' || loadedSkills)) return '可提取设置'
  return '到副本设置'
}

function pluginSummary(preset: AgentPresetSummary): string {
  if (preset.components === undefined) {
    if (preset.status === 'broken') return '宿主登记异常，无法读取插件组成。'
    if (preset.status === 'pending') return '宿主正在检查，尚未返回插件组成。'
    return '宿主未提供插件组成。'
  }
  const counts = new Map<string, number>()
  for (const { status } of preset.components) counts.set(status, (counts.get(status) ?? 0) + 1)
  const summary = [`${preset.components.length} 项插件`]
  for (const [status, { label }] of Object.entries(COMPONENT_STATUS)) {
    const count = counts.get(status)
    if (count !== undefined) summary.push(`${label} ${count} 项`)
  }
  return summary.join(' · ')
}

const VIEWS = [
  { id: 'overview', label: '概览', hint: '这个 Preset 声明了哪些插件行，以及会话快照的读取口径。' },
  { id: 'plugins', label: '插件', hint: '宿主声明的插件行。加载状态与副本可调整性分开显示。' },
  { id: 'skills', label: '技能', hint: '此 Preset 最近一次会话实际发给模型的技能目录（skill-catalog）。' },
  { id: 'tools', label: '工具', hint: '此 Preset 最近一次会话实际声明给模型的工具（request/header）。' },
  { id: 'mcp', label: 'MCP', hint: '最近会话快照中出现的 MCP 服务器与工具来源。' },
  { id: 'children', label: '子 Preset', hint: '此版本可委派的子版本，按委派范围列出。' },
  { id: 'prompts', label: '提示词注入', hint: '最近会话实际提交的系统提示词段落与注入消息。' },
] as const

type View = typeof VIEWS[number]['id']
const SNAPSHOT_VIEWS: ReadonlySet<View> = new Set(['skills', 'tools', 'mcp', 'prompts'])

function compositionCounts(preset: AgentPresetSummary, snapshot: PresetSessionSnapshotState['data']): Record<View, number | undefined> {
  const detail = snapshot?.detail
  const hasSession = snapshot?.session !== undefined && detail !== undefined
  return {
    overview: undefined, plugins: preset.components?.length,
    skills: hasSession ? detail.skills.items.length : undefined,
    tools: hasSession ? detail.tools.items.length : undefined,
    mcp: hasSession ? detail.mcp.items.length : undefined,
    children: preset.childPresets?.length, prompts: undefined,
  }
}

export function compositionSummary(preset: AgentPresetSummary): string {
  return preset.components === undefined
    ? pluginSummary(preset)
    : [`${preset.components.length} 项插件`, ...(preset.childPresets?.length ? [`${preset.childPresets.length} 个子 Preset`] : [])].join(' · ')
}

export function PresetComponents({ preset, catalog }: { preset: AgentPresetSummary; catalog: AgentCatalog | null }) {
  const [view, setView] = useState<View>('overview')
  const snapshotState = usePresetSessionSnapshot(preset.id, SNAPSHOT_VIEWS.has(view))
  const counts = compositionCounts(preset, snapshotState.data)
  const current = VIEWS.find((item) => item.id === view) ?? VIEWS[0]
  return <section className="cdx-agent-composition-layout" aria-label="Preset 组成">
    <nav className="cdx-agent-composition-nav" aria-label="组成分类">
      <List label="组成分类" selectable>
        {VIEWS.map(({ id, label }) => <ListRow key={id} label={label} meta={counts[id]} selected={id === view} onSelect={() => setView(id)} />)}
      </List>
    </nav>
    <div className="cdx-agent-composition-select">
      <Select aria-label="组成分类" options={VIEWS.map(({ id, label }) => ({ value: id, label }))}
        value={view} onChange={(event) => setView(event.currentTarget.value as View)} />
    </div>
    <div className="cdx-agent-composition-panel" aria-label={current.label}>
      <header className="cdx-agent-composition-head">
        <h3>{current.label}</h3>
        <p className="cdx-agent-muted">{current.hint}</p>
      </header>
      {view === 'overview' && <div className="cdx-agent-stack">
        {preset.description && <p>{preset.description}</p>}
        {preset.components === undefined ? <StatusAlert tone="warn">{pluginSummary(preset)}</StatusAlert>
          : <p>{preset.components.length ? pluginSummary(preset) : '此 Preset 没有插件行。'}</p>}
        <p className="cdx-agent-muted">
          插件行只表示声明与加载状态。技能、工具、MCP 和提示词注入在点开对应分类时按需读取此 Preset 最近一次会话的请求快照（含动态注册的工具），不加载插件重新组装。
        </p>
        <p className="cdx-agent-muted">目录只展示此 Preset 声明或最近会话快照中的观察结果。实际工具及权限由宿主在运行时决定。</p>
      </div>}
      {view === 'plugins' && <PresetPlugins preset={preset} catalog={catalog} />}
      {view === 'prompts' && <PromptInjections key={preset.id} preset={preset} state={snapshotState} />}
      {view !== 'overview' && view !== 'plugins' && view !== 'prompts' &&
        <PresetCapabilities key={view} view={view as SnapshotView} preset={preset} state={snapshotState} />}
    </div>
  </section>
}

function PresetPlugins({ preset, catalog }: { preset: AgentPresetSummary; catalog: AgentCatalog | null }) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [expanded, setExpanded] = useState<Partial<Record<Group | 'basic', boolean>>>({})
  const components = preset.components
  if (components === undefined) return <StatusAlert tone="warn">{pluginSummary(preset)}</StatusAlert>
  if (components.length === 0) return <p className="cdx-agent-muted">此 Preset 没有插件行。</p>

  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean)
  const rows = components.map((row, index) => {
    const [group, label, adjustment] = componentInfo(row)
    const basic = isBasicPlugin(preset, row)
    return { row, index, group, label, basic, control: adjustmentLabel(preset, row, catalog, adjustment) }
  }).filter(({ row, group, label, basic, control }) => {
    const search = `${label} ${row.name} ${row.entryId ?? ''} ${GROUPS.find((item) => item.id === group)?.label} ${COMPONENT_STATUS[row.status].label} ${control} ${basic ? '基础会话插件' : ''}`.toLocaleLowerCase()
    return (!status || row.status === status) && terms.every((term) => search.includes(term))
  })
  const filtering = terms.length > 0 || Boolean(status)
  const basic = rows.filter((item) => item.basic)
  const setGroupOpen = (group: Group | 'basic', next: boolean) => setExpanded((before) => ({ ...before, [group]: next }))
  const renderRows = (entries: typeof rows, label: string) => <ul className="cdx-agent-entries" aria-label={label}>
    {entries.map(({ row, index, label, control }) => {
      const state = COMPONENT_STATUS[row.status]
      return <li key={index} className="cdx-agent-line">
        <div className="cdx-agent-lead">
          {label && <strong>{label}</strong>}
          <div className="cdx-agent-row">
            <code className="cdx-agent-code">{row.name}</code>
            {row.entryId && row.entryId !== row.name && <span className="cdx-agent-code">行 ID {row.entryId}</span>}
          </div>
        </div>
        <div className="cdx-agent-actions">
          <Badge tone={state.tone} title={row.status === 'declared' ? '宿主已登记该行，尚未报告加载状态。' : undefined}>{state.label}</Badge>
          <Badge>{control}</Badge>
        </div>
      </li>
    })}
  </ul>
  const basicOpen = expanded.basic ?? filtering
  return <section className="cdx-agent-composition" aria-label="插件组成">
    <Filter label="筛选插件行">
      <div className="cdx-agent-row">
        <Input className="cdx-agent-filter-text" type="search" aria-label="搜索插件组成" placeholder="搜索用途、包名或行 ID" value={query} onChange={(event) => { setQuery(event.currentTarget.value ?? ''); setExpanded({}) }} />
        <Select className="cdx-agent-filter-choice" aria-label="插件行状态" value={status} options={[
          { value: '', label: '所有加载状态' },
          ...Object.entries(COMPONENT_STATUS).filter(([value]) => components.some((row) => row.status === value))
            .map(([value, { label }]) => ({ value, label })),
        ]} onChange={(event) => { setStatus(event.currentTarget.value); setExpanded({}) }} />
      </div>
    </Filter>
    <div className="cdx-agent-line cdx-agent-muted">
      <span role="status">显示 {rows.length} / {components.length} 项</span>
      <span>实际工具及权限由宿主在运行时决定。</span>
    </div>
    {rows.length === 0 && <EmptyState title="没有匹配的插件行" description="试试其他关键词或加载状态。" />}
    {GROUPS.map((group) => {
      const entries = rows.filter((item) => item.group === group.id && !item.basic)
      if (!entries.length) return null
      const showStatus = preset.source === 'builtin' && entries.some(({ row }) =>
        COMPONENT_STATUS[row.status].tone === 'warn' || COMPONENT_STATUS[row.status].tone === 'danger')
      const open = expanded[group.id] ?? (filtering || group.id === 'tools' || group.id === 'prompt' || showStatus)
      return <Collapsible key={group.id} title={`${group.label} · ${entries.length} 项`} open={open}
        onToggle={(next) => setGroupOpen(group.id, next)}>
        {open && renderRows(entries, group.label)}
      </Collapsible>
    })}
    {basic.length > 0 && <Collapsible title={`基础会话插件 · 已加载 ${basic.length} 项`} open={basicOpen}
      onToggle={(next) => setGroupOpen('basic', next)}>
      {basicOpen && renderRows(basic, '基础会话插件')}
    </Collapsible>}
  </section>
}

export function CopyPresetGuide({ source }: { source: AgentPresetSummary['source'] }) {
  return <div className="cdx-agent-lead">
    <h3>用副本调整配置</h3>
    <p className="cdx-agent-muted">{source === 'harness'
      ? '复制当前配置，在配置中调整模型、指令、工具和技能。如需委派，请重新选择子 Preset。'
      : '从已验证的插件行提取只读工具、目录指令、时间和技能选项。请在配置中填写自己的系统提示词，检查模型和所需工具。'}</p>
    <p className="cdx-agent-muted">副本自动保存后，可在「我的 Preset」中选用。</p>
  </div>
}
