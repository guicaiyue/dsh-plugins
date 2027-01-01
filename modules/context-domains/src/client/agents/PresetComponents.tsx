import { Badge, Button, Collapsible, EmptyState, Filter, Input, Select, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import { PRESET_SESSION_LIMIT } from '../../shared/agents/session-snapshot.ts'
import { FIXED_SESSION_PLUGIN_IDS, isRecommendedReadOnlyTool } from '../../shared/agents/session-defaults.ts'
import { presetLabel } from '../../shared/agents/preset-label.ts'
import type { AgentCatalog, AgentPresetComponent, AgentPresetSummary } from '../../shared/agents/types.ts'
import type { ObserveSessionList } from '../../shared/observe/types.ts'
import { ObservePresetCheckDialog } from '../observe/ObservePresetCheck.tsx'
import { ObserveSessionPicker } from '../observe/ObserveSessionPicker.tsx'
import { ObserveView } from '../observe/ObserveView.tsx'
import { ChildPresets } from './ChildPresets.tsx'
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

export function compositionSummary(preset: AgentPresetSummary): string {
  return preset.components === undefined
    ? pluginSummary(preset)
    : [`${preset.components.length} 项插件`, ...(preset.childPresets?.length ? [`${preset.childPresets.length} 个子 Preset`] : [])].join(' · ')
}

/** 把此 Preset 的候选会话交给会话观测的选择弹窗。 */
function pickerList(state: PresetSessionSnapshotState): ObserveSessionList | null {
  const data = state.data
  if (data === null) return null
  return {
    sessions: data.sessions.map((item) => ({
      sessionId: item.sessionId, kind: item.kind ?? (item.main ? 'main' : 'subagent'), running: item.running,
      agentPreset: data.presetId,
      ...(item.parentSessionId ? { parentSessionId: item.parentSessionId } : {}),
      ...(item.title !== undefined ? { title: item.title } : {}),
      ...(item.cwd !== undefined ? { cwd: item.cwd } : {}),
    })),
    total: data.sessions.length, limit: PRESET_SESSION_LIMIT, truncated: false,
    source: 'sessionController.list', degraded: false, warnings: [], observedAt: data.observedAt,
  }
}

/** Preset 组成：分区目录和内容与「会话观测」是同一套组件，数据取此 Preset 最近一次请求会话；另加插件与子 Preset。 */
export function PresetComponents({ preset, catalog }: { preset: AgentPresetSummary; catalog: AgentCatalog | null }) {
  const [section, setSection] = useState('system')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [presetCheckOpen, setPresetCheckOpen] = useState(false)
  const snapshot = usePresetSessionSnapshot(preset.id)
  const detail = snapshot.data?.detail ?? null
  const source = snapshot.data?.session
  return <ObserveView
    session={source === undefined ? null : { sessionId: source.sessionId, cwd: source.cwd, kind: source.kind ?? (source.main ? 'main' : 'subagent') }}
    detail={detail}
    busy={snapshot.busy}
    error={snapshot.error}
    onRetry={snapshot.refresh}
    section={section}
    onSection={setSection}
    empty={<EmptyState title="该 Preset 还没有发出过模型请求的会话" description="用此 Preset 开启会话并发送一条消息后再刷新。" />}
    rootProps={{ className: 'cdx-so-root cdx-so-embedded dsh-ds', role: 'region', 'aria-label': 'Preset 组成', 'data-testid': 'preset-composition' }}
    actions={<>
      <Button size="sm" disabled={source === undefined} onClick={() => setPickerOpen(true)}>切换会话</Button>
      <Button size="sm" disabled={source === undefined} aria-label="Preset 预设检查" onClick={() => setPresetCheckOpen(true)}>预设检查</Button>
      <Button size="sm" variant="ghost" loading={snapshot.busy} onClick={snapshot.refresh}>刷新</Button>
    </>}
    extraSections={[
      { id: 'plugins', label: '插件', path: 'M9 3v5 M15 3v5 M6 8h12v4a6 6 0 0 1-12 0z M12 18v3', count: preset.components?.length,
        content: <PresetPlugins preset={preset} catalog={catalog} /> },
      { id: 'children', label: '子 Preset', path: 'M12 3v6 M6 21v-6h12v6 M12 9v6', count: preset.childPresets?.length,
        content: <ChildPresets preset={preset} /> },
    ]}
  >
    {pickerOpen && <ObserveSessionPicker
      data={pickerList(snapshot)}
      fixedPreset={{ label: presetLabel(preset.id, preset.name), limit: PRESET_SESSION_LIMIT }}
      error={snapshot.error}
      busy={snapshot.busy}
      selectedId={source?.sessionId ?? ''}
      onRefresh={snapshot.refresh}
      onConfirm={(session) => { snapshot.selectSession(session.sessionId); setPickerOpen(false) }}
      onClose={() => setPickerOpen(false)}
    />}
    {presetCheckOpen && source !== undefined && <ObservePresetCheckDialog sessionId={source.sessionId} onClose={() => setPresetCheckOpen(false)} />}
  </ObserveView>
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
