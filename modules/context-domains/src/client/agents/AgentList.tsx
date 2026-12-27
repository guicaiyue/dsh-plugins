import { Badge, Button, Card, Dialog, EmptyState, Field, Filter, Input, Menu, Select, StatusAlert, Table, Tabs } from '@dsh-harness/ui-react'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { AgentCatalog, AgentListItem, AgentPresetSummary } from '../../shared/agents/types.ts'
import { Diagnostics, LoadingAgents, ReadError, TechnicalDetails } from './AgentEvidence.tsx'
import { formatDate } from './api.ts'
import { modelLabel, usageLabel } from './model.ts'
import { toolLabel } from './ToolSection.tsx'

export interface Filters {
  tab: string
  query: string
  usage: string
  status: string
}

export const DEFAULT_FILTERS: Filters = { tab: 'mine', query: '', usage: '', status: '' }
const TABS = [{ value: 'mine', label: '我的 Preset' }, { value: 'host', label: 'DSH Preset' }]
const MANAGEMENT_ITEMS = [
  { value: 'context-domains', label: <span data-profile-view="context-domains">全局技能与插件</span> },
  { value: 'context-domains-presets', label: <span data-profile-view="context-domains-presets">会话技能名单</span> },
]
const USAGE_OPTIONS = [
  { value: '', label: '所有用途' }, { value: 'primary', label: '主会话' }, { value: 'child', label: '子会话' }, { value: 'both', label: '主会话与子会话' },
]
const STATE_OPTIONS = [
  { value: '', label: '所有状态' }, { value: 'draft', label: '草稿' }, { value: 'ready', label: '已启用' },
  { value: 'changed', label: '有修改' }, { value: 'broken', label: '异常' }, { value: 'archived', label: '已归档' },
]
const HOST_STATE_OPTIONS = [
  { value: '', label: '所有状态' }, { value: 'ready', label: '可用' }, { value: 'broken', label: '异常' },
  { value: 'pending', label: '检查中' }, { value: 'unknown', label: '未读取' },
]
const HOST_STATUS = { ready: '可用', broken: '异常', pending: '检查中', unknown: '未读取' }
const HOST_SOURCE = { builtin: 'DSH 内置', external: '外部插件', harness: 'Harness 已启用版本' }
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

const COMPONENT_PURPOSE = new Map([
  ['@deepseek-ai/dsh-persona', '系统提示词'],
  ['@deepseek-ai/dsh-agent-instructions', '目录指令'],
  ['@deepseek-ai/dsh-time-context', '时间信息'],
  ['@deepseek-ai/dsh-tool-registry-native', '原生工具注册'],
  ['@deepseek-ai/dsh-tool-fs', '文件工具'],
  ['@deepseek-ai/dsh-tool-fs-search', '文件搜索'],
  ['@deepseek-ai/dsh-tool-bash', 'Bash 命令'],
  ['@deepseek-ai/dsh-tool-pwsh', 'PowerShell 命令'],
  ['@deepseek-ai/dsh-tool-skill', '技能工具'],
  ['@deepseek-ai/dsh-skill-filesystem', '读取技能文件'],
  ['@deepseek-ai/dsh-tool-subagent', '子会话委派'],
  ['@deepseek-ai/dsh-compaction-basic', '上下文压缩'],
])

function compositionSummary(preset: AgentPresetSummary): string {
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

function PresetComponents({ preset }: { preset: AgentPresetSummary }) {
  return <section className="cdx-agent-stack" aria-labelledby="cdx-agent-components-title">
    <h3 id="cdx-agent-components-title">插件组成</h3>
    <p className="cdx-agent-muted">这里显示 Preset 装配的插件。会话实际可用的工具和执行权限由宿主在运行时裁定。</p>
    {preset.components?.some((row) => row.status === 'declared') && <p className="cdx-agent-muted">「已声明」表示宿主已登记该插件行，尚未报告加载状态。</p>}
    {preset.components === undefined
      ? <StatusAlert tone="warn">{compositionSummary(preset)}</StatusAlert>
      : preset.components.length === 0
        ? <p className="cdx-agent-muted">此 Preset 没有插件行。</p>
        : <ul className="cdx-agent-entries" aria-label="插件行">
          {preset.components.map(({ name, entryId, status }, index) => {
            const state = COMPONENT_STATUS[status]
            const purpose = COMPONENT_PURPOSE.get(name)
            return <li key={`${entryId ?? name}:${index}`} className="cdx-agent-line">
              <div className="cdx-agent-lead">
                {purpose && <strong>{purpose}</strong>}
                <code className="cdx-agent-code">{name}</code>
                {entryId && entryId !== name && <span className="cdx-agent-muted">行 ID <code className="cdx-agent-code">{entryId}</code></span>}
              </div>
              <Badge tone={state.tone}>{state.label}</Badge>
            </li>
          })}
        </ul>}
  </section>
}

export type RowAction = 'edit' | 'launch' | 'trial' | 'inspect' | 'copy' | 'versions' | 'archive' | 'restore' | 'delete'

interface AgentListProps {
  rows: readonly AgentListItem[]
  catalog: AgentCatalog | null
  filters: Filters
  onFilters: (value: Filters) => void
  listError: string | null
  catalogError: string | null
  loading: boolean
  loaded: string | undefined
  refresh: () => void
  onNew: (example?: boolean) => void
  onPaste: () => void
  onInspect: () => void
  onAction: (action: RowAction, row: AgentListItem) => void
  onImport: (preset: AgentPresetSummary, id: string) => Promise<void>
}

function statusOf(row: AgentListItem): { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' } {
  if (row.archived) return { label: '已归档', tone: 'neutral' }
  if (row.status === 'pending') return { label: '检查中', tone: 'warn' }
  if (row.status === 'broken' || row.status === 'unavailable') return { label: '异常', tone: 'danger' }
  if (row.activeVersion === null) return { label: '草稿', tone: 'neutral' }
  return row.hasChanges ? { label: `v${row.activeVersion} 可用 · 草稿有修改`, tone: 'warn' } : { label: '已启用', tone: 'ok' }
}

function hasStatus(row: AgentListItem, status: string): boolean {
  if (!status) return true
  if (status === 'archived') return row.archived
  if (row.archived) return false
  if (status === 'changed') return row.activeVersion !== null && row.hasChanges
  if (status === 'broken') return ['broken', 'unavailable', 'pending'].includes(row.status)
  return row.status === status
}

function MainActions({ row, onAction }: { row: AgentListItem; onAction: AgentListProps['onAction'] }) {
  const items = [
    { value: 'copy', label: '复制为草稿' },
    { value: 'versions', label: '版本记录' },
    ...(row.activeVersion === null ? [{ value: 'delete', label: '删除草稿', danger: true }] : [
      { value: 'inspect', label: '查看运行' },
      row.archived ? { value: 'restore', label: '取消归档' } : { value: 'archive', label: '归档', danger: true },
    ]),
  ]
  const available = !row.archived && row.activeVersion !== null && row.status === 'ready'
  const allowsPrimary = row.activeUsage?.includes('primary') ?? row.usage.includes('primary')
  const allowsChild = row.activeUsage?.includes('child') ?? row.usage.includes('child')
  return (
    <div className="cdx-agent-actions">
      {!row.archived && <Button size="sm" variant={available ? 'ghost' : 'neutral'} onClick={() => onAction('edit', row)} aria-label={`编辑 ${row.name || row.id}`}>编辑</Button>}
      {available && allowsPrimary && <Button size="sm" onClick={() => onAction('launch', row)}>新建会话</Button>}
      {available && allowsChild && <Button size="sm" onClick={() => onAction('trial', row)}>选父会话试跑</Button>}
      <Menu size="sm" variant="ghost" align="end" label={`${row.name || row.id}的更多操作`} trigger="更多" items={items} onSelect={(action) => onAction(action as RowAction, row)} />
    </div>
  )
}

function RowIdentity({ row }: { row: AgentListItem }) {
  return <div className="cdx-agent-list-title">
    <strong>{row.name || '未命名 Preset'}</strong>
    <code className="cdx-agent-code">{row.id}</code>
    {row.description && <span className="cdx-agent-muted">{row.description}</span>}
    {row.source === 'agent' && <div className="cdx-agent-row"><Badge tone="accent">模型代拟</Badge><span className="cdx-agent-time">{formatDate(row.updatedAt)}</span></div>}
  </div>
}

function RowAbilities({ row }: { row: AgentListItem }) {
  return <div className="cdx-agent-lead">
    <span>{row.tools?.length === undefined ? '工具未读取' : `${row.tools.length} 个工具`} · {row.skillsMode === 'all' ? '跟随技能目录' : row.skillCount === undefined ? '技能未读取' : `${row.skillCount} 项技能`}</span>
    <span className="cdx-agent-muted">{row.childCount === undefined ? '子引用未读取' : `${row.childCount} 个子引用`}</span>
  </div>
}

function OwnRows({ rows, onAction }: { rows: readonly AgentListItem[]; onAction: AgentListProps['onAction'] }) {
  const status = (row: AgentListItem) => { const item = statusOf(row); return <Badge tone={item.tone}>{item.label}</Badge> }
  const usage = (row: AgentListItem) => <div className="cdx-agent-lead"><span>{usageLabel(row.usage)}</span><span className="cdx-agent-muted">{row.activeVersion === null ? '未启用' : `v${row.activeVersion}`}</span></div>
  return <>
    <Table className="cdx-agent-table" label="我的 Preset" rows={rows} rowKey={(row) => row.id} columns={[
      { key: 'profile', header: 'Preset / 职责', render: (row) => <RowIdentity row={row} /> },
      { key: 'usage', header: '用途 / 版本', render: usage },
      { key: 'model', header: '模型策略', render: (row) => modelLabel(row.model) },
      { key: 'capabilities', header: '能力', render: (row) => <RowAbilities row={row} /> },
      { key: 'state', header: '状态', render: status },
      { key: 'actions', header: '操作', render: (row) => <MainActions row={row} onAction={onAction} /> },
    ]} />
    <div className="cdx-agent-cards">
      {rows.map((row) => <Card key={row.id} className="cdx-agent-stack">
        <div className="cdx-agent-line"><RowIdentity row={row} />{status(row)}</div>
        <dl className="cdx-agent-detail-pair">
          <div><dt>用途与版本</dt><dd>{usage(row)}</dd></div>
          <div><dt>模型</dt><dd>{modelLabel(row.model)}</dd></div>
          <div><dt>能力</dt><dd><RowAbilities row={row} /></dd></div>
        </dl>
        <MainActions row={row} onAction={onAction} />
      </Card>)}
    </div>
  </>
}

export function AgentList(props: AgentListProps) {
  const { rows, catalog, filters, onFilters, listError, catalogError, loading, loaded, refresh, onNew, onPaste, onAction, onImport, onInspect } = props
  const [preset, setPreset] = useState<AgentPresetSummary | null>(null)
  const [importId, setImportId] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [importingPreset, setImportingPreset] = useState(false)
  const management = useRef<HTMLDivElement>(null)
  const query = filters.query.toLocaleLowerCase().trim()
  const host = filters.tab === 'host'
  const own = rows.filter((row) => (
    `${row.name} ${row.id} ${row.description} ${(row.tools ?? []).map((name) => `${name} ${toolLabel(name)}`).join(' ')}`.toLocaleLowerCase().includes(query)
      && (!filters.usage || (filters.usage === 'both' ? row.usage.length === 2 : row.usage.length === 1 && row.usage[0] === filters.usage))
      && hasStatus(row, filters.status)
  ))
  const presets = (catalog?.presets ?? []).filter((item) => `${item.name} ${item.id} ${item.description}`.toLocaleLowerCase().includes(query) && (!filters.status || item.status === filters.status))
  const count = host ? presets.length : own.length
  const hasFilter = Boolean(filters.query || filters.usage || filters.status)
  const update = (patch: Partial<Filters>) => onFilters({ ...filters, ...patch })
  const ready = host ? catalog !== null : loaded !== undefined
  const clear = () => update({ query: '', usage: '', status: '' })
  const error = host ? catalogError : listError
  let content: ReactNode = null

  if (loading && !ready) content = <LoadingAgents label={host ? '正在读取 DSH Preset…' : '正在读取我的 Preset…'} />
  else if (ready && count === 0) content = hasFilter
    ? <EmptyState title="没有匹配的结果" description="调整筛选以查找其他配置。" action={<Button onClick={clear}>清除筛选</Button>} />
    : host
      ? <EmptyState title="暂无可读的 DSH Preset" description="宿主注册表可用后，刷新查看组成。" />
      : <EmptyState title="还没有自定义 Preset" description="为主会话或委派任务配置模型、指令和工具。" action={<div className="cdx-agent-actions">
          <Button variant="primary" onClick={() => onNew()}>从空白开始</Button>
          <Button onClick={() => onNew(true)}>创建一个只读评审示例</Button>
        </div>} />
  else if (count > 0) content = host ? (
    <div className="cdx-agent-stack">
      {presets.map((item) => <Card key={item.id} role="article" className="cdx-agent-stack" aria-label={item.name}>
        <div className="cdx-agent-line">
          <div className="cdx-agent-list-title"><strong>{item.name}</strong><code className="cdx-agent-code">{item.id}</code></div>
          <div className="cdx-agent-actions">{item.isDefault && <Badge tone="accent">默认</Badge>}<Badge>{HOST_SOURCE[item.source]}</Badge><Badge tone={item.status === 'ready' ? 'ok' : item.status === 'broken' ? 'danger' : 'warn'}>{HOST_STATUS[item.status]}</Badge></div>
        </div>
        {item.description && <p className="cdx-agent-muted">{item.description}</p>}
        <p className="cdx-agent-muted">{compositionSummary(item)}</p>
        <div className="cdx-agent-actions">
          <Button size="sm" onClick={() => { setPreset(item); setImportingPreset(false); setImportId(''); setImportError(null) }}>查看组成</Button>
          {item.importable && <Button size="sm" variant="ghost" onClick={() => { setPreset(item); setImportingPreset(true); setImportId(''); setImportError(null) }}>复制支持项</Button>}
        </div>
      </Card>)}
    </div>
  ) : <OwnRows rows={own} onAction={onAction} />

  return (
    <div className="cdx-agent-flow" data-testid="agents-list">
      <header className="cdx-agent-head">
        <div className="cdx-agent-lead">
          <h1>Preset</h1>
          <p className="cdx-agent-muted">{catalog ? <>当前 DSH Profile：<strong>{catalog.capabilities.profile}</strong>。</> : null} 已启用的自定义版本可供主会话或子会话使用。</p>
        </div>
        <div className="cdx-agent-actions">
          <div ref={management} data-preset-management>
            <Menu label="环境设置" trigger="环境设置" align="start" variant="ghost" items={MANAGEMENT_ITEMS} onSelect={(key) => {
              management.current?.dispatchEvent(new CustomEvent('dsh-cockpit:profile-view', { bubbles: true, detail: key }))
            }} />
          </div>
          <Button variant="ghost" onClick={onPaste}>导入草稿</Button>
          <Button onClick={onInspect}>运行检查</Button>
          <Button variant="primary" icon={<span>+</span>} onClick={() => onNew()}>新建 Preset</Button>
        </div>
      </header>
      <Tabs label="Preset 列表视图" items={TABS} value={filters.tab} onChange={(tab) => onFilters({ ...DEFAULT_FILTERS, tab })} />
      <Filter label={host ? '筛选 DSH Preset' : '筛选 Preset'} actions={<>
        {hasFilter && <Button variant="ghost" size="sm" onClick={clear}>清除筛选</Button>}
        <Button size="sm" loading={loading} onClick={refresh}>刷新列表</Button>
      </>}>
        <Input type="search" aria-label={host ? '搜索 DSH Preset' : '搜索 Preset'} placeholder={host ? '搜索 Preset 名称或 ID' : '搜索名称、ID、职责或工具'} value={filters.query} onChange={(event) => update({ query: event.currentTarget.value })} className="cdx-agent-filter-text" />
        {!host && <Select className="cdx-agent-filter-choice" aria-label="用途筛选" options={USAGE_OPTIONS} value={filters.usage} onChange={(event) => update({ usage: event.currentTarget.value })} />}
        <Select className="cdx-agent-filter-choice" aria-label="状态筛选" options={host ? HOST_STATE_OPTIONS : STATE_OPTIONS} value={filters.status} onChange={(event) => update({ status: event.currentTarget.value })} />
      </Filter>
      {ready && <div className="cdx-agent-line" role="status">
        <span className="cdx-agent-muted">{count} 项{hasFilter ? '符合筛选' : ''}</span>
        {!host && loaded && <span className="cdx-agent-time">更新于 {formatDate(loaded)}</span>}
      </div>}
      {error && <ReadError title={host ? 'DSH Preset 读取失败' : 'Preset 列表读取失败'} message={error} retry={refresh} />}
      {!host && catalogError && <StatusAlert tone="warn" title="宿主能力暂不可读">{catalogError}</StatusAlert>}
      {catalog?.capabilities.registration === false && <StatusAlert tone="warn" title="DSH Preset 注册服务不可用">你仍可编辑和保存草稿。启用和运行等服务恢复后可重试。</StatusAlert>}
      {host && catalog && catalog.diagnostics.length > 0 && <TechnicalDetails title="宿主能力与诊断"><Diagnostics items={catalog.diagnostics} /></TechnicalDetails>}
      {content}
      <Dialog open={preset !== null} onClose={() => setPreset(null)} title={importingPreset ? '复制 Preset 支持项' : 'DSH Preset 组成'} size="lg" busy={importing} bodyClassName="cdx-agent-dialog-copy" footer={<>
        <Button variant="ghost" modalAutofocus disabled={importing} onClick={() => setPreset(null)}>关闭</Button>
        {preset?.importable && <Button variant="primary" loading={importing} disabled={importingPreset && !importId.trim()} onClick={() => {
          if (!importingPreset) { setImportingPreset(true); return }
          setImporting(true)
          setImportError(null)
          void onImport(preset, importId.trim()).then(() => setPreset(null), (cause: unknown) => setImportError(cause instanceof Error ? cause.message : '读取支持项失败。')).finally(() => setImporting(false))
        }}>{importingPreset ? '打开复制草稿' : '复制支持项'}</Button>}
      </>}>
        {preset && <div className="cdx-agent-flow">
          <dl className="cdx-agent-detail-pair">
            <div><dt>Preset</dt><dd>{preset.name}{preset.isDefault && <> <Badge tone="accent">默认</Badge></>}</dd></div>
            <div><dt>ID</dt><dd><code className="cdx-agent-code">{preset.id}</code></dd></div>
            <div><dt>来源</dt><dd>{HOST_SOURCE[preset.source]}</dd></div>
            <div><dt>注册状态</dt><dd>{HOST_STATUS[preset.status]}</dd></div>
          </dl>
          {preset.description && <p className="cdx-agent-muted">{preset.description}</p>}
          {importingPreset ? <>
            <p className="cdx-agent-muted">可验证的配置项会复制为一份新草稿。</p>
            <Field label="新 Preset ID" required error={importError}><Input maxLength={48} value={importId} onChange={(event) => setImportId(event.currentTarget.value)} placeholder="例如，review-copy" autoCapitalize="none" /></Field>
          </> : <PresetComponents preset={preset} />}
        </div>}
      </Dialog>
    </div>
  )
}
