import { Badge, Button, Checkbox, Collapsible, SettingsRow } from '@dsh-harness/ui-react'
import { useState } from 'react'
import {
  FIXED_SESSION_PLUGIN_IDS, RECOMMENDED_READ_ONLY_TOOLS, RECOMMENDED_READ_ONLY_TOOL_SOURCES,
  RECOMMENDED_SESSION_CONTEXT, isSessionReadOnlyToolOption, recommendedReadOnlyTools,
} from '../../shared/agents/session-defaults.ts'
import type { AgentCatalog } from '../../shared/agents/types.ts'
import type { EditingProps } from './IdentitySections.tsx'
import { matchesInventoryQuery, matchesTool, toolLabel } from './tool-inventory.ts'

const CONTEXT = [
  { key: 'instructions', label: '用户与目录指令', source: 'agent-instructions' },
  { key: 'optionalRuntime', label: '可选运行时上下文', source: 'persona' },
  { key: 'time', label: '时间信息', source: 'time-context' },
  { key: 'compaction', label: '会话压缩', source: 'compaction compaction-basic command-compact compaction-tool-result-pruner' },
] as const
const FIXED = {
  persona: { label: '会话身份与系统提示词', reason: '组装宿主身份和在「系统提示词」中填写的指令' },
  'tool-registry-native': { label: '会话工具允许名单', reason: '应用在「工具」中选定的调用范围' },
}

export function SessionBasics({ definition, catalog, change, query, openContext }: Pick<EditingProps, 'definition' | 'catalog' | 'change'> & {
  query: string
  openContext: () => void
}) {
  const [open, setOpen] = useState(false)
  const [searchState, setSearchState] = useState({ query: '', open: true })
  const searching = query.trim() !== ''
  const expanded = searching ? query !== searchState.query || searchState.open : open
  const toggle = (next: boolean) => searching ? setSearchState({ query, open: next }) : setOpen(next)
  const supportedTools = recommendedReadOnlyTools(catalog)
  const canSetCompaction = catalog?.capabilities.compaction === true
  const canLoadInstructions = catalog?.capabilities.directoryInstructions === true
  const canProvideTime = catalog?.capabilities.timeContext === true
  const context = definition.context
  const resetContext = {
    ...context, ...RECOMMENDED_SESSION_CONTEXT,
    instructions: canLoadInstructions ? RECOMMENDED_SESSION_CONTEXT.instructions : context.instructions,
    time: canProvideTime ? RECOMMENDED_SESSION_CONTEXT.time : context.time,
    ...(canSetCompaction ? { compaction: true } : {}),
  }
  const toolRows = RECOMMENDED_READ_ONLY_TOOLS.map((name) => ({
    name, source: RECOMMENDED_READ_ONLY_TOOL_SOURCES[name], label: toolLabel(name),
    checked: definition.tools.includes(name), available: supportedTools.includes(name),
    confirmedSource: catalog?.tools.some((tool) => tool.name === name && isSessionReadOnlyToolOption(tool)) === true,
  }))
  const contextRows = CONTEXT.map((row) => ({
    ...row,
    checked: row.key === 'compaction' ? (context.compaction ?? canSetCompaction) : context[row.key],
    available: { compaction: canSetCompaction, instructions: canLoadInstructions, time: canProvideTime, optionalRuntime: true }[row.key],
  }))
  const changes = toolRows.filter((row) => row.available && !row.checked).map((row) => row.label)
  for (const row of contextRows) {
    if (row.available && row.checked !== resetContext[row.key]) changes.push(row.label)
  }
  const unavailable = [...toolRows, ...contextRows].filter((row) => !row.available).map((row) => row.label)
  const fixed = FIXED_SESSION_PLUGIN_IDS.filter((name) => matchesFixedPlugin(query, name))
  const tools = toolRows.filter((row) => matchesBasicTool(query, row.name, catalog))
  const contexts = contextRows.filter((row) => matchesContextPlugin(query, row))
  if (!fixed.length && !tools.length && !contexts.length) return null

  const setTool = (name: string, checked: boolean) => {
    const tools = new Set(definition.tools)
    if (checked) tools.add(name)
    else tools.delete(name)
    change({ tools: [...tools].sort() })
  }
  const reset = () => {
    const tools = [...new Set([...definition.tools, ...supportedTools])].sort()
    change({ tools, context: resetContext })
  }
  const rows = expanded && <div className="cdx-agent-stack">
    {fixed.map((name) => <SettingsRow key={name} label={FIXED[name].label} hint={`${name} · ${FIXED[name].reason}`}><Badge>固定装配</Badge></SettingsRow>)}
    {contexts.map((row) => <SettingsRow key={row.key} label={<Checkbox label={row.label} checked={row.checked}
      disabled={!row.available && !row.checked}
      onChange={(next) => change({ context: { ...context, [row.key]: next } })} />} hint={row.source.split(' ')[0]}>
      {!row.available && <Badge>当前宿主未确认</Badge>}
    </SettingsRow>)}
    {tools.map((row) => <SettingsRow key={row.name} label={row.confirmedSource
      ? <Checkbox label={<code className="cdx-agent-code">{row.name}</code>} checked={row.checked}
        disabled={!row.available && !row.checked} onChange={(next) => setTool(row.name, next)} />
      : <code className="cdx-agent-code">{row.name}</code>} hint={`${row.label} · ${row.source}`}>
      {!row.available && <Badge>{row.confirmedSource && row.checked ? '已选择 · 当前不可用' : '当前宿主未确认'}</Badge>}
    </SettingsRow>)}
    {!searching && <div className="cdx-agent-actions">
      <Button size="sm" disabled={!catalog || !changes.length} onClick={reset}>恢复推荐基础</Button>
      <Button size="sm" variant="ghost" onClick={openContext}>查看上下文与压缩详情</Button>
    </div>}
  </div>
  return <div className="cdx-agent-stack">
    <Collapsible title="DSH 会话基础能力" open={expanded} onToggle={toggle}>{rows}</Collapsible>
    {!searching && <p className="cdx-agent-muted" role="status">
      {toolRows.filter((row) => row.checked && row.available).map(({ name }) => name).join('、') || '未选基础只读工具'} · {contextRows.filter((row) => row.checked && row.available).map(({ label }) => label).join('、') || '未启用可选上下文'}
      {changes.length > 0 && ` · 已调整：${changes.join('、')}`}
      {unavailable.length > 0 && ` · 当前宿主未确认：${unavailable.join('、')}`}
    </p>}
  </div>
}

function matchesFixedPlugin(query: string, name: typeof FIXED_SESSION_PLUGIN_IDS[number]): boolean {
  return matchesInventoryQuery(query, [name, FIXED[name].label, FIXED[name].reason, '@deepseek-ai/dsh-' + name])
}

function matchesContextPlugin(query: string, row: typeof CONTEXT[number]): boolean {
  return matchesInventoryQuery(query, [row.label, row.source, ...row.source.split(' ').map((name) => '@deepseek-ai/dsh-' + name)])
}

function matchesBasicTool(query: string, name: typeof RECOMMENDED_READ_ONLY_TOOLS[number], catalog?: AgentCatalog | null): boolean {
  const source = RECOMMENDED_READ_ONLY_TOOL_SOURCES[name]
  const option = catalog?.tools.find((tool) => tool.name === name && isSessionReadOnlyToolOption(tool))
  return matchesInventoryQuery(query, [name, source, toolLabel(name), '@deepseek-ai/dsh-' + source]) ||
    option !== undefined && matchesTool(option, query)
}

export function matchesSessionBasics(query: string, catalog: AgentCatalog | null): boolean {
  return FIXED_SESSION_PLUGIN_IDS.some((name) => matchesFixedPlugin(query, name)) ||
    CONTEXT.some((row) => matchesContextPlugin(query, row)) ||
    RECOMMENDED_READ_ONLY_TOOLS.some((name) => matchesBasicTool(query, name, catalog))
}

export function isSessionBasicPlugin(entryId: string, moduleName: string): boolean {
  const ids = [...FIXED_SESSION_PLUGIN_IDS, ...Object.values(RECOMMENDED_READ_ONLY_TOOL_SOURCES), ...CONTEXT.flatMap((row) => row.source.split(' '))]
  return ids.includes(entryId) && (moduleName === '@deepseek-ai/dsh-' + entryId || moduleName === 'cordis:group' && entryId === 'compaction')
}
