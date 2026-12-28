import { Badge, EmptyState, Filter, Input, Select, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type { AgentCatalog, AgentContextContribution, AgentToolOption } from '../../shared/agents/types.ts'
import { canChooseTool, isObservedTool, matchesInventoryQuery, matchesTool, toolAvailability, toolLabel } from './tool-inventory.ts'

export const TOOL_REGISTRATION = [
  { value: '', label: '所有登记状态' }, { value: 'observed', label: '已观测注册' }, { value: 'candidate', label: '仅配置候选' },
]

export const MCP_RELATION = 'MCP 是工具来源之一。服务器连接后还需注册工具，模型可调用哪些工具取决于会话允许名单与宿主策略。'

const CONTRIBUTION_STATUS = { observed: '已观测', expected: '按配置预计', unknown: '未采集' } as const
const SOURCE_LABELS = { native: 'DSH 原生', plugin: '插件', mcp: 'MCP', unknown: '来源待确认' } as const

export const TOOL_SOURCES = [{ value: '', label: '所有来源' }, ...Object.entries(SOURCE_LABELS).map(([value, label]) => ({ value, label }))]

const INVENTORY_VIEWS = [
  { value: 'all', label: '全部能力' }, { value: 'tools', label: '工具' },
  { value: 'mcp', label: 'MCP 服务器' }, { value: 'context', label: '技能与上下文注入' },
]

export function ToolOrigin({ tool }: { tool: AgentToolOption }) {
  return <div className="cdx-agent-stack">
    <p className="cdx-agent-muted">
      {tool.sourceKind === 'unknown' ? '来源' : tool.sourceKind ? SOURCE_LABELS[tool.sourceKind] : '来源'} <code className="cdx-agent-code">{tool.source}</code>
      {tool.sourceEvidence === 'inferred' && '（推定）'}
      {tool.entryId && tool.entryId !== tool.source && <> · 插件行 <code className="cdx-agent-code">{tool.entryId}</code></>}
      {tool.mcpServer && tool.mcpServer !== tool.source && <> · 服务器 <code className="cdx-agent-code">{tool.mcpServer}</code></>}
      {isObservedTool(tool) && <> · {tool.observedIn?.join('、')}</>}
    </p>
  </div>
}

export function InventoryTools({ tools, allowConfigured = true, showRegistration = false }: {
  tools: readonly AgentToolOption[]
  allowConfigured?: boolean
  showRegistration?: boolean
}) {
  return <ul className="cdx-agent-entries">
    {tools.map((tool) => <li className="cdx-agent-stack" key={tool.name}>
      <div className="cdx-agent-line">
        <div className="cdx-agent-actions">
          <code className="cdx-agent-code">{tool.name}</code>
          {toolLabel(tool.name) !== tool.name && <span className="cdx-agent-muted">{toolLabel(tool.name)}</span>}
        </div>
        {allowConfigured && <div className="cdx-agent-actions">
          <Badge tone={canChooseTool(tool) ? 'ok' : 'neutral'}>{toolAvailability(tool)}</Badge>
          {showRegistration && !isObservedTool(tool) && <Badge>仅配置候选</Badge>}
        </div>}
      </div>
      <ToolOrigin tool={tool} />
      {tool.description && <p className="cdx-agent-muted">{tool.description}</p>}
      {tool.reason && <p className="cdx-agent-muted">{tool.reason}</p>}
    </li>)}
  </ul>
}

export function ContextContributions({ items }: { items: readonly AgentContextContribution[] }) {
  if (items.length === 0) return null
  return <ul className="cdx-agent-entries">
    {items.map((item) => <li className="cdx-agent-stack" key={JSON.stringify([item.name, item.source, item.scope])}>
      <div className="cdx-agent-line">
        <code className="cdx-agent-code">{item.name}</code>
        <div className="cdx-agent-actions"><Badge>{item.scope}</Badge>{item.status && <Badge tone={item.status === 'observed' ? 'ok' : 'neutral'}>{CONTRIBUTION_STATUS[item.status]}</Badge>}</div>
      </div>
      <p className="cdx-agent-muted">来源 <code className="cdx-agent-code">{item.source}</code></p>
      <p>{item.detail}</p>
      <p className="cdx-agent-muted">{item.control}</p>
    </li>)}
  </ul>
}

export function InventoryStatus({ catalog, detail }: { catalog: AgentCatalog; detail?: string | undefined }) {
  const inventory = catalog.toolInventory
  if (!inventory) return <p role="status" className="cdx-agent-muted">无宿主注册表证据{detail && ` · ${detail}`}</p>
  const candidates = catalog.tools.filter((tool) => !isObservedTool(tool))
  return <div className="cdx-agent-stack">
    <p role="status" className="cdx-agent-muted" title={inventory.scopes.length ? `观测范围：${inventory.scopes.join('、')}` : undefined}>
      宿主观测到 {inventory.observedCount} 个工具（去重）{candidates.length > 0 && ` · ${candidates.length} 个仅配置候选`}{detail && ` · ${detail}`}
      {!inventory.complete && ' · 部分作用域尚未读取'}
    </p>
  </div>
}

export function ToolInventory({ catalog, section }: {
  catalog: AgentCatalog | null
  section?: 'tools' | 'mcp' | 'context'
}) {
  const [query, setQuery] = useState('')
  const [selectedView, setView] = useState('all')
  const view = section ?? selectedView
  const [source, setSource] = useState('')
  const [registration, setRegistration] = useState('')
  const showTools = view === 'all' || view === 'tools'
  const showMcp = view === 'mcp' || view === 'all' && (!source || source === 'mcp')
  const showContext = view === 'context' || view === 'all' && !source
  if (!catalog) return <StatusAlert tone="warn">尚未读取当前 Profile 的能力目录。</StatusAlert>
  const inventory = catalog.toolInventory
  const tools = showTools ? catalog.tools.filter((tool) => (!source || (tool.sourceKind ?? 'unknown') === source) && (!registration || isObservedTool(tool) === (registration === 'observed')) && matchesTool(tool, query)) : []
  const servers = showMcp ? inventory?.mcpServers.filter((server) => matchesInventoryQuery(query, [server.name, server.state, ...server.tools])) ?? [] : []
  const contributions = showContext ? inventory?.contributions.filter((item) => matchesInventoryQuery(query, [item.name, item.source, item.scope, item.control, item.detail])) ?? [] : []
  const matches = [
    showTools ? `${tools.length} 个工具` : '',
    showMcp && inventory?.mcpAvailable === true ? `${servers.length} 个 MCP 服务器` : '',
    showContext && inventory ? `${contributions.length} 项注入` : '',
  ].filter(Boolean)
  return <div className="cdx-agent-flow">
    <Filter label="搜索环境能力">
      {!section && <Select className="cdx-agent-filter-choice" aria-label="能力类型" options={INVENTORY_VIEWS} value={view} onChange={(event) => setView(event.currentTarget.value)} />}
      {showTools && <Select className="cdx-agent-filter-choice" aria-label="环境工具来源类型" options={TOOL_SOURCES} value={source} onChange={(event) => setSource(event.currentTarget.value)} />}
      {showTools && inventory && <Select className="cdx-agent-filter-choice" aria-label="工具登记状态" options={TOOL_REGISTRATION} value={registration} onChange={(event) => setRegistration(event.currentTarget.value)} />}
      <Input type="search" aria-label="搜索环境能力" placeholder="工具、插件行、MCP 服务器或注入项" value={query} onChange={(event) => setQuery(event.currentTarget.value ?? '')} className="cdx-agent-filter-text" />
    </Filter>
    <InventoryStatus catalog={catalog} detail={matches.length ? `命中 ${matches.join(' · ')}` : undefined} />
    {tools.length > 0 && <SettingsGroup title="工具"><InventoryTools tools={tools} showRegistration={inventory !== undefined} /></SettingsGroup>}
    {showMcp && (view === 'mcp' || source === 'mcp' || servers.length > 0) && <p className="cdx-agent-muted">{MCP_RELATION}</p>}
    {showMcp && inventory?.mcpAvailable === true && inventory.mcpServers.length === 0 && <p className="cdx-agent-muted">当前宿主未发现 MCP 服务器。{view === 'all' && !source && MCP_RELATION}</p>}
    {showMcp && inventory?.mcpAvailable === false && <StatusAlert tone="info">当前宿主未提供 MCP 服务器状态。</StatusAlert>}
    {servers.length > 0 && <SettingsGroup title="MCP 服务器">
      <ul className="cdx-agent-entries">{servers.map((server) => <li className="cdx-agent-stack" key={server.name}>
        <div className="cdx-agent-line">
          <code className="cdx-agent-code">{server.name}</code>
          <div className="cdx-agent-actions"><Badge>{server.state}</Badge>{server.configured && <Badge>已配置</Badge>}</div>
        </div>
        {server.toolCount !== undefined && <p className="cdx-agent-muted">{server.toolCount} 个工具</p>}
        {server.tools.length > 0 && <p className="cdx-agent-muted">{server.tools.join('、')}</p>}
      </li>)}</ul>
    </SettingsGroup>}
    {contributions.length > 0 && <SettingsGroup title="技能与上下文注入"><ContextContributions items={contributions} /></SettingsGroup>}
    {tools.length === 0 && servers.length === 0 && contributions.length === 0 && <EmptyState title={query.trim() ? '没有匹配的环境能力' : '暂无环境能力记录'} />}
  </div>
}
