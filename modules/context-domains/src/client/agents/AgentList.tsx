import { Badge, Button, Card, Dialog, EmptyState, Field, Filter, Input, Menu, Select, StatusAlert, Table, Tabs } from '@dsh-harness/ui-react'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { AgentCatalog, AgentListItem, AgentPresetSummary, AgentUsage } from '../../shared/agents/types.ts'
import { Diagnostics, LoadingAgents, ReadError, TechnicalDetails } from './AgentEvidence.tsx'
import { formatDate } from './api.ts'
import { modelLabel, usageLabel } from './model.ts'
import { toolLabel } from './ToolSection.tsx'
import { AgentUsageDialog } from './AgentUsageDialog.tsx'
import { CopyPresetGuide, compositionSummary, PresetComponents } from './PresetComponents.tsx'
import { ToolInventory } from './ToolInventory.tsx'

export interface Filters {
  tab: string
  query: string
  usage: string
  status: string
}

export const DEFAULT_FILTERS: Filters = { tab: 'mine', query: '', usage: '', status: '' }
const TABS = [{ value: 'mine', label: '我的 Preset' }, { value: 'host', label: 'DSH Preset' }]
const INVENTORY_VIEW = 'tool-inventory'
const MANAGEMENT_ITEMS = [
  { value: INVENTORY_VIEW, label: '工具与来源目录' },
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
const PRESET_CATEGORY = {
  custom: { label: '使用方自定义', description: '你或模型代拟后保存的 Preset。' },
  system: { label: 'DSH 系统与其它插件', description: 'DSH 宿主和未能确认为本项目插件的外部 Preset。' },
  plugin: { label: '本项目插件', description: '由 dsh-harness 业务插件提供的 Preset，例如 Archify 图谱和 Archify 问答。' },
} as const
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
  onNew: (choice: AgentUsage[] | 'example') => void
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

function PresetGroup({ category, presets, onOpen, onCopy }: {
  category: keyof typeof PRESET_CATEGORY
  presets: readonly AgentPresetSummary[]
  onOpen: (preset: AgentPresetSummary) => void
  onCopy: (preset: AgentPresetSummary) => void
}) {
  if (presets.length === 0) return null
  const meta = PRESET_CATEGORY[category]
  return <section className="cdx-agent-preset-group" aria-labelledby={`cdx-agent-preset-group-${category}`}>
    <div className="cdx-agent-section-title">
      <h2 id={`cdx-agent-preset-group-${category}`}>{meta.label}<span className="cdx-agent-count"> · {presets.length}</span></h2>
      <p className="cdx-agent-muted">{meta.description}</p>
    </div>
    <div className="cdx-agent-stack">
      {presets.map((item) => <Card key={item.id} role="article" className="cdx-agent-stack" aria-label={item.name}>
        <div className="cdx-agent-line">
          <div className="cdx-agent-list-title"><strong>{item.name}</strong><code className="cdx-agent-code">{item.id}</code></div>
          <div className="cdx-agent-actions">{item.isDefault && <Badge tone="accent">默认</Badge>}{item.owner && <Badge>{item.owner}</Badge>}<Badge>{HOST_SOURCE[item.source]}</Badge><Badge tone={item.status === 'ready' ? 'ok' : item.status === 'broken' ? 'danger' : 'warn'}>{HOST_STATUS[item.status]}</Badge></div>
        </div>
        {item.description && <p className="cdx-agent-muted">{item.description}</p>}
        <p className="cdx-agent-muted">{compositionSummary(item)}</p>
        <div className="cdx-agent-actions">
          <Button size="sm" onClick={() => onOpen(item)}>查看组成</Button>
          {item.importable && <Button size="sm" variant="ghost" onClick={() => onCopy(item)}>复制支持项</Button>}
        </div>
      </Card>)}
    </div>
  </section>
}

export function AgentList(props: AgentListProps) {
  const { rows, catalog, filters, onFilters, listError, catalogError, loading, loaded, refresh, onNew, onPaste, onAction, onImport, onInspect } = props
  const [preset, setPreset] = useState<AgentPresetSummary | null>(null)
  const [importId, setImportId] = useState('')
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [importingPreset, setImportingPreset] = useState(false)
  const [choosingUsage, setChoosingUsage] = useState(false)
  const [inventoryOpen, setInventoryOpen] = useState(false)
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
          <Button variant="primary" onClick={() => setChoosingUsage(true)}>从空白开始</Button>
          <Button onClick={() => onNew('example')}>创建一个只读评审示例</Button>
        </div>} />
  else if (count > 0) content = host ? (() => {
    const grouped = (['system', 'plugin'] as const).map((category) => ({
      category, presets: presets.filter((item) => (item.category ?? 'system') === category),
    }))
    return <div className="cdx-agent-flow">
      {grouped.map((group) => <PresetGroup key={group.category} {...group}
        onOpen={(item) => { setPreset(item); setImportingPreset(false); setImportId(''); setImportError(null) }}
        onCopy={(item) => { setPreset(item); setImportingPreset(true); setImportId(''); setImportError(null) }} />)}
    </div>
  })() : <section className="cdx-agent-preset-group" aria-labelledby="cdx-agent-preset-group-custom">
    <div className="cdx-agent-section-title">
      <h2 id="cdx-agent-preset-group-custom">{PRESET_CATEGORY.custom.label}<span className="cdx-agent-count"> · {own.length}</span></h2>
      <p className="cdx-agent-muted">{PRESET_CATEGORY.custom.description}</p>
    </div>
    <OwnRows rows={own} onAction={onAction} />
  </section>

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
              if (key === INVENTORY_VIEW) { setInventoryOpen(true); return }
              management.current?.dispatchEvent(new CustomEvent('dsh-cockpit:profile-view', { bubbles: true, detail: key }))
            }} />
          </div>
          <Button variant="ghost" onClick={onPaste}>导入草稿</Button>
          <Button onClick={onInspect}>运行检查</Button>
          <Button variant="primary" icon={<span>+</span>} onClick={() => setChoosingUsage(true)}>新建 Preset</Button>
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
      {choosingUsage && <AgentUsageDialog onClose={() => setChoosingUsage(false)} onChoose={(usage) => {
        setChoosingUsage(false)
        onNew(usage)
      }} />}
      {inventoryOpen && <Dialog open title="工具与来源目录" size="xl" bodyClassName="cdx-agent-dialog-copy" onClose={() => setInventoryOpen(false)} footer={<>
        <Button variant="ghost" modalAutofocus onClick={() => setInventoryOpen(false)}>关闭</Button>
        <Button loading={loading} onClick={refresh}>刷新目录</Button>
      </>}>
        {catalogError && <StatusAlert tone="warn">{catalogError}</StatusAlert>}
        <ToolInventory catalog={catalog} />
      </Dialog>}
      <Dialog open={preset !== null} onClose={() => setPreset(null)} title={importingPreset ? '复制 Preset 支持项' : 'DSH Preset 组成'} size={importingPreset ? 'lg' : 'xl'} busy={importing} bodyClassName="cdx-agent-dialog-copy" footer={<>
        <Button variant="ghost" modalAutofocus disabled={importing} onClick={() => setPreset(null)}>关闭</Button>
        {preset?.importable && <Button variant="primary" loading={importing} disabled={importingPreset && !importId.trim()} onClick={() => {
          if (!importingPreset) { setImportingPreset(true); return }
          setImporting(true)
          setImportError(null)
          void onImport(preset, importId.trim()).then(() => setPreset(null), (cause: unknown) => setImportError(cause instanceof Error ? cause.message : '读取支持项失败。')).finally(() => setImporting(false))
        }}>{importingPreset ? '打开复制草稿' : '复制支持项'}</Button>}
      </>}>
        {preset && <div className="cdx-agent-stack">
          <div className="cdx-agent-row">
            <strong>{preset.name}</strong>
            {preset.id !== preset.name && <code className="cdx-agent-code">{preset.id}</code>}
            {preset.isDefault && <Badge tone="accent">默认</Badge>}
            <Badge>{HOST_SOURCE[preset.source]}</Badge>
            <Badge tone={preset.status === 'ready' ? 'ok' : preset.status === 'broken' ? 'danger' : 'warn'}>{HOST_STATUS[preset.status]}</Badge>
          </div>
          {importingPreset ? <>
            <CopyPresetGuide source={preset.source} />
            <Field label="新 Preset ID" required error={importError}><Input maxLength={48} value={importId} onChange={(event) => setImportId(event.currentTarget.value)} placeholder="例如，review-copy" autoCapitalize="none" /></Field>
          </> : <PresetComponents key={preset.id} preset={preset} catalog={catalog} />}
        </div>}
      </Dialog>
    </div>
  )
}
