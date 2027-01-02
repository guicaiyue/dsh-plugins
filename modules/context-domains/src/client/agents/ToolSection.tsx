import { Badge, Button, Checkbox, EmptyState, Filter, Input, Select, SettingsGroup, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import { TechnicalDetails } from './AgentEvidence.tsx'
import { isSessionReadOnlyToolOption, RECOMMENDED_READ_ONLY_TOOLS, recommendedReadOnlyTools } from '../../shared/agents/session-defaults.ts'
import { pluginToolEntry } from '../../shared/agents/plugin-sources.ts'
import { SUBAGENT_MODELS } from '../../shared/agents/delegation-tools.ts'
import { pluginIncluded } from './plugin-selection.ts'
import type { AgentToolOption } from '../../shared/agents/types.ts'
import type { EditingProps } from './IdentitySections.tsx'
import { fieldId } from './model.ts'
import { InventoryStatus, MCP_RELATION, TOOL_SOURCES, ToolInventory, ToolOrigin } from './ToolInventory.tsx'
import { canChooseTool, isDerivedTool, isObservedTool, matchesTool, toolAvailability, toolLabel } from './tool-inventory.ts'

export { toolLabel } from './tool-inventory.ts'

const TOOL_VIEWS = [
  { value: 'all', label: '全部' }, { value: 'manual', label: '可勾选' },
  { value: 'selected', label: '已勾选或派生' }, { value: 'derived', label: '由配置派生' },
  { value: 'readonly', label: '不可勾选' }, { value: 'changed', label: '只有改动' },
  { value: 'observed', label: '已观测注册' }, { value: 'candidate', label: '仅配置候选' },
]
const TOOL_GROUPS = [
  { key: 'files', label: '文件系统' }, { key: 'search', label: '搜索' },
  { key: 'terminal', label: '终端' }, { key: 'derived', label: '派生入口' },
  { key: 'other', label: '其他宿主工具' },
] as const

export function ToolSection({ definition, catalog, change, activeTools, onOpenSkills, onOpenDelegation, derivedTools }: EditingProps & {
  activeTools: readonly string[]
  onOpenSkills: () => void
  onOpenDelegation: () => void
  derivedTools: readonly string[]
}) {
  const [query, setQuery] = useState('')
  const [view, setView] = useState('all')
  const [source, setSource] = useState('')
  const [server, setServer] = useState('')
  const selected = new Set(definition.tools)
  const tools = (catalog?.tools ?? []).filter((tool) =>
    !canChooseTool(tool) || pluginIncluded(definition, pluginToolEntry(tool), selected.has(tool.name)))
    .map(tool => tool.name === SUBAGENT_MODELS && definition.delegation.mode === 'off' && tool.available
      ? { ...tool, available: false, reason: '请先在子 Preset 中启用 DSH 默认子代理。' } : tool)
  const choose = (tool: AgentToolOption): boolean =>
    canChooseTool(tool) && pluginIncluded(definition, pluginToolEntry(tool), false)
  const mcpServers = catalog?.toolInventory?.mcpServers ?? []
  const changeSet = new Set([...activeTools, ...definition.tools].filter((name) => selected.has(name) !== activeTools.includes(name)))
  const match = (tool: AgentToolOption): boolean => {
    if (view === 'manual' && !choose(tool)) return false
    if (view === 'selected' && !(selected.has(tool.name) || derivedTools.includes(tool.name))) return false
    if (view === 'derived' && !isDerivedTool(tool)) return false
    if (view === 'readonly' && (choose(tool) || isDerivedTool(tool))) return false
    if (view === 'observed' && !isObservedTool(tool)) return false
    if (view === 'candidate' && isObservedTool(tool)) return false
    if (view === 'changed' && !changeSet.has(tool.name)) return false
    return (!server || tool.mcpServer === server) && (!source || (tool.sourceKind ?? 'unknown') === source) && matchesTool(tool, query)
  }
  const unresolved = definition.tools.filter((name) => !tools.some((option) => option.name === name))
  const visible = tools.filter(match)
  const filtering = Boolean(query.trim() || source || server || view !== 'all')
  const basics = visible.filter(isSessionReadOnlyToolOption)
  const optional = visible.filter((tool) => !isSessionReadOnlyToolOption(tool) && (choose(tool) || selected.has(tool.name) || isDerivedTool(tool)))
  const observed = visible.filter((tool) => !isSessionReadOnlyToolOption(tool) && !choose(tool) && !selected.has(tool.name) && !isDerivedTool(tool))
  const supportedBasics = recommendedReadOnlyTools(catalog)
  const selectedBasics = supportedBasics.filter((name) => selected.has(name))
  const missingBasics = supportedBasics.filter((name) => !selected.has(name))
  const unsupportedBasics = RECOMMENDED_READ_ONLY_TOOLS.filter((name) => !supportedBasics.includes(name))
  const selectedUnsupportedBasics = basics.filter((tool) => !tool.available && selected.has(tool.name)).map((tool) => tool.name)
  const shell = definition.tools.some((name) => ['shell', 'bash', 'pwsh'].includes(name))
  const setTools = (names: readonly string[], state: boolean): void => {
    const next = new Set(definition.tools)
    for (const name of names) {
      if (state) next.add(name)
      else next.delete(name)
    }
    change({ tools: [...next].sort() })
  }

  const renderGroups = (items: readonly AgentToolOption[]) => TOOL_GROUPS.map((group) => {
    const rows = items.filter((tool) => tool.category === group.key)
    if (rows.length === 0) return null
    const eligible = rows.filter(choose).map((tool) => tool.name)
    const checked = eligible.filter((name) => selected.has(name)).length
    return (
      <SettingsGroup key={group.key} title={group.label} description={group.key === 'derived' ? '由技能与委派配置生成。' : undefined}>
        {eligible.length > 0 && <Checkbox checked={eligible.length === checked} indeterminate={checked > 0 && checked < eligible.length} label={`${group.label}：选中当前筛选的 ${eligible.length} 项`} onChange={(next) => setTools(eligible, next)} />}
        <ul className="cdx-agent-entries">
          {rows.map((tool) => (
            <li key={tool.name} className="cdx-agent-stack">
              <div className="cdx-agent-line">
                <div className="cdx-agent-stack">
                  <div className="cdx-agent-actions">
                    {!isDerivedTool(tool) && (choose(tool) || selected.has(tool.name)) ? (
                      <Checkbox label={<code className="cdx-agent-code">{tool.name}</code>} checked={selected.has(tool.name)} onChange={(next) => setTools([tool.name], next)} />
                    ) : <code className="cdx-agent-code">{tool.name}</code>}
                    {toolLabel(tool.name) !== tool.name && <span className="cdx-agent-muted">{toolLabel(tool.name)}</span>}
                  </div>
                  <ToolOrigin tool={tool} />
                </div>
                <div className="cdx-agent-actions">
                  {catalog?.toolInventory && !isObservedTool(tool) && <Badge>仅配置候选</Badge>}
                  {tool.writes && <Badge tone="warn">可写入</Badge>}
                  {isDerivedTool(tool) ? <>
                    <Badge>{derivedTools.includes(tool.name) ? '已派生' : '未派生'}</Badge>
                    <Button size="sm" variant="ghost" onClick={tool.name === 'skill' ? onOpenSkills : onOpenDelegation}>{tool.name === 'skill' ? '配置技能' : '配置子 Preset'}</Button>
                  </> : (!choose(tool) || tool.control === 'allow') && <Badge tone={choose(tool) ? 'ok' : 'neutral'}>{toolAvailability(tool)}</Badge>}
                </div>
              </div>
              {tool.description && <p className="cdx-agent-muted">{tool.description}</p>}
              {(tool.reason || !choose(tool) && !isDerivedTool(tool)) && <p className="cdx-agent-muted">{tool.reason ?? '当前宿主未开放该工具的 Preset 配置。'}</p>}
              {tool.name === 'skill' && <p className="cdx-agent-muted">技能目录由独立的上下文注入提供。只限制工具调用时，目录或用户手动调用仍可能可用。</p>}
              {tool.control === 'allow' && <p className="cdx-agent-muted">加入名单后，工具仍须由来源插件或服务注册，宿主在调用时检查执行权限。取消此工具后，插件的技能和全局钩子仍可能可用。</p>}
            </li>
          ))}
        </ul>
      </SettingsGroup>
    )
  })

  return (
    <div className="cdx-agent-flow">
      <Filter label="筛选工具" actions={<Button variant="ghost" size="sm" disabled={selected.size === 0} onClick={() => change({ tools: [] })}>清空已选</Button>}>
        <Input id={fieldId('tools')} type="search" value={query} onChange={(event) => setQuery(String(event.currentTarget.value ?? ''))} aria-label="搜索工具" placeholder="工具原名、用途或来源" className="cdx-agent-filter-text" />
        <Select className="cdx-agent-filter-choice" aria-label="工具来源类型" options={TOOL_SOURCES} value={source} onChange={(event) => { setSource(event.currentTarget.value); setServer('') }} />
        <Select className="cdx-agent-filter-choice" aria-label="工具可选状态" options={TOOL_VIEWS} value={view} onChange={(event) => setView(event.currentTarget.value)} />
      </Filter>
      {catalog && <InventoryStatus catalog={catalog} detail={`可勾选 ${tools.filter(choose).length} 项 · 已勾选 ${selected.size} 项${query || source || server || view !== 'all' ? ` · 命中 ${visible.length} 项` : ''}`} />}
      {source === 'mcp' && mcpServers.length > 0 && <Select aria-label="MCP 服务" value={server} onChange={(event) => setServer(event.currentTarget.value)} options={[
        { value: '', label: '所有 MCP 服务' }, ...mcpServers.map((row) => ({ value: row.name, label: `${row.name} · ${row.state}` })),
      ]} />}
      {source === 'mcp' && <p className="cdx-agent-muted">
        {catalog?.toolInventory?.mcpAvailable === true && catalog.toolInventory.mcpServers.length === 0 && '当前宿主未发现 MCP 服务器。'}
        {MCP_RELATION}
      </p>}
      {shell && <StatusAlert tone="warn">终端也能写入文件，取消编辑工具不会阻止终端写入。</StatusAlert>}
      {catalog === null && <StatusAlert tone="warn">工具目录尚未读取。配置中的选择会保留。</StatusAlert>}
      {filtering ? renderGroups(visible) : <>
        {catalog && <div className="cdx-agent-stack">
          {basics.length > 0 && <TechnicalDetails title="基础只读工具">
            {renderGroups(basics)}
            <Button size="sm" disabled={missingBasics.length === 0} onClick={() => setTools(missingBasics, true)}>恢复基础只读工具</Button>
          </TechnicalDetails>}
          <p className="cdx-agent-muted">
            {selectedBasics.length ? `基础只读工具已勾选 ${selectedBasics.join('、')}` : '未选基础只读工具'}
            {missingBasics.length > 0 && ` · 未勾选 ${missingBasics.join('、')}`}
            {unsupportedBasics.length > 0 && ` · 当前宿主未确认：${unsupportedBasics.join('、')}`}
            {selectedUnsupportedBasics.length > 0 && `（已勾选 ${selectedUnsupportedBasics.join('、')}）`}
          </p>
        </div>}
        {renderGroups(optional)}
        {observed.length > 0 && <TechnicalDetails title={`仅供查看的工具 · ${observed.length} 项`}>{renderGroups(observed)}</TechnicalDetails>}
      </>}
      {visible.length === 0 && catalog && <EmptyState title="没有匹配的工具" description="修改搜索或筛选条件查看其他工具。" />}
      <TechnicalDetails title="MCP 服务与状态">
        <ToolInventory catalog={catalog} section="mcp" />
      </TechnicalDetails>
      {unresolved.length > 0 && <SettingsGroup title="未解析的工具" description="配置值已保留。可移除后从目录选择替代工具。">
        {unresolved.map((name) => <div key={name} className="cdx-agent-line"><code className="cdx-agent-code">{name}</code><Button size="sm" onClick={() => setTools([name], false)}>移除 {name}</Button></div>)}
      </SettingsGroup>}
    </div>
  )
}
