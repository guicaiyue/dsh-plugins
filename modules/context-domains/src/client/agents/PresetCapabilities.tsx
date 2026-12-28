import { Badge, Collapsible, EmptyState, Filter, Input, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import { isRecommendedReadOnlyTool } from '../../shared/agents/session-defaults.ts'
import type { AgentCatalog, AgentPresetComposition, AgentPresetSummary } from '../../shared/agents/types.ts'
import { PRESET_SUBAGENT_TOOL } from '../../shared/agents/types.ts'
import { matchesInventoryQuery, toolLabel } from './tool-inventory.ts'

const SKILL_LEVEL = { user: '用户', plugin: '插件', preset: 'Preset', project: '项目' }
const SKILL_STATE = {
  listed: { label: '目录可见', tone: 'ok' },
  hidden: { label: '模型不可见', tone: 'neutral' },
  uncertain: { label: '可用性待确认', tone: 'warn' },
} as const

const MCP_STATE: Record<string, string> = {
  closed: '未连接', 'waiting-credentials': '等待凭证', 'waiting-authorization': '等待授权',
  connecting: '连接中', connected: '已连接', reconnecting: '重连中', failed: '连接失败', disabled: '已停用',
}

const PANELS = { tools: '工具', skills: '技能', mcp: 'MCP', children: '子 Preset' } as const
const CHILD_SCOPE = { global: '全局', local: '局部', fixed: '固定版本引用' } as const
type View = keyof typeof PANELS
type PresetTool = AgentPresetComposition['tools'][number]

function isBasicReadOnlyTool(tool: PresetTool): boolean {
  return tool.sourceKind === 'native' && !tool.mcpServer && isRecommendedReadOnlyTool(tool.name) &&
    tool.source === (tool.name === 'read' ? '@deepseek-ai/dsh-tool-fs' : '@deepseek-ai/dsh-tool-fs-search')
}

function ToolRows({ tools, label }: { tools: PresetTool[]; label: string }) {
  return <ul className="cdx-agent-entries" aria-label={label}>
    {tools.map((tool) => <li key={tool.name} className="cdx-agent-line">
      <div className="cdx-agent-lead">
        <code className="cdx-agent-code">{tool.name}</code>
        {toolLabel(tool.name) !== tool.name && <span className="cdx-agent-muted">{toolLabel(tool.name)}</span>}
      </div>
      <span className="cdx-agent-muted">{tool.source}{tool.sourceEvidence === 'inferred' && '（推定）'}</span>
    </li>)}
  </ul>
}

export function PresetCapabilities({ preset, catalog, view }: {
  preset: AgentPresetSummary
  catalog: AgentCatalog | null
  view: View
}) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [basicExpanded, setBasicExpanded] = useState<boolean>()
  const section = PANELS[view]
  const scope = preset.composition
  const children = preset.childPresets
  const availability = preset.childPresetAvailability
  const childWarning = availability === 'blocked' ? '此 Preset 的工具策略未开放动态委派入口。'
    : availability === 'unverified' ? '宿主尚未验证此 Preset 的动态委派入口。' : undefined
  if (view === 'children' ? !children : !scope && view !== 'tools') {
    return <StatusAlert tone="warn">
      {view === 'children' ? childWarning ?? '尚无此 Preset 可委派的子版本证据。' : `尚未读到此 Preset 的作用域，无法确认其中的${section}。`}
    </StatusAlert>
  }

  const matches = (...fields: (string | undefined)[]) => matchesInventoryQuery(query, fields)
  const expectedDelegation = view === 'tools' && availability === 'available' &&
    matches(PRESET_SUBAGENT_TOOL, '子 Preset', '动态委派', '会话预期')
  const skills = view === 'skills' ? scope?.skills.filter((skill) =>
    matches(skill.name, skill.source, SKILL_LEVEL[skill.level], SKILL_STATE[skill.state].label)) ?? [] : []
  const tools = view === 'tools' ? scope?.tools.filter((tool) => matches(tool.name, toolLabel(tool.name), tool.source)) ?? [] : []
  const basicTools = preset.source === 'builtin' ? tools.filter(isBasicReadOnlyTool) : []
  const otherTools = preset.source === 'builtin' ? tools.filter((tool) => !isBasicReadOnlyTool(tool)) : tools
  const basicOpen = basicExpanded ?? Boolean(query.trim())
  const servers = view === 'mcp' ? scope?.mcpServers.filter((server) => matches(server.name, MCP_STATE[server.state], ...server.tools)) ?? [] : []
  const unattributed = view === 'mcp' ? scope?.tools.filter((tool) =>
    !tool.mcpServer && tool.name.startsWith('mcp__') && matches(tool.name)) ?? [] : []
  const unobserved = view === 'mcp' ? catalog?.toolInventory?.mcpServers.filter((server) =>
    server.configured && !scope?.mcpServers.some((observed) => observed.name === server.name)
    && matches(server.name, MCP_STATE[server.state])) ?? [] : []
  const visibleChildren = view === 'children' ? children?.filter((child) =>
    matches(child.name, child.presetId, CHILD_SCOPE[child.scope])) ?? [] : []
  const incomplete = view === 'skills' ? scope?.skillsComplete !== true
    : view === 'tools' ? scope?.toolsComplete !== true
      : view === 'mcp' ? !scope?.toolsComplete || !scope.mcpAvailable : false
  const total = skills.length + tools.length + servers.length + unattributed.length + unobserved.length + visibleChildren.length

  return <section className="cdx-agent-composition" aria-label={`Preset ${section}`}>
    <Filter label={`筛选${section}`}>
      <Input type="search" aria-label={`搜索组成中的${section}`} placeholder="按名称、来源搜索" value={query}
        onChange={(event) => { setQuery(event.currentTarget.value ?? ''); setBasicExpanded(undefined) }} />
    </Filter>
    {incomplete && <StatusAlert tone="warn">此 Preset 的{section}证据不完整。</StatusAlert>}
    {view === 'skills' && <p className="cdx-agent-muted">会话目录和技能名单可能进一步缩小模型可见范围。</p>}
    {view === 'tools' && scope && <p className="cdx-agent-muted">列表来自此 Preset 的工具注册表。自定义版本按允许名单筛选。运行检查可核对具体会话。</p>}
    {view === 'tools' && scope && Boolean(query.trim()) && <span role="status" className="cdx-agent-muted">
      显示 {tools.length} / {scope.tools.length} 个已观测工具
    </span>}
    {expectedDelegation && <div className="cdx-agent-line">
      <div className="cdx-agent-lead"><code className="cdx-agent-code">{PRESET_SUBAGENT_TOOL}</code>
        <span className="cdx-agent-muted">动态委派 · 会话组装时由宿主注册</span>
      </div>
      <Badge>会话预期</Badge>
    </div>}
    {view === 'mcp' && <p className="cdx-agent-muted">工具来源按命名空间推定。连接状态来自当前 Profile。</p>}
    {view === 'children' && childWarning && <StatusAlert tone="warn">{childWarning}</StatusAlert>}
    {view === 'children' && <p className="cdx-agent-muted">候选子版本按此 Preset 的委派范围列出。实际调用由会话和宿主决定。</p>}

    {total === 0 && !expectedDelegation && <EmptyState title={query.trim() ? `没有匹配的${section}`
      : view === 'children' ? '当前没有可委派的子版本' : `未观测到${section}`} />}
    {skills.length > 0 && <ul className="cdx-agent-entries" aria-label="技能">
      {skills.map((skill) => <li key={skill.name} className="cdx-agent-line">
        <div className="cdx-agent-lead">
          <code className="cdx-agent-code">{skill.name}</code>
          <span className="cdx-agent-muted">{SKILL_LEVEL[skill.level]}{skill.source && ` · ${skill.source}`}</span>
        </div>
        <div className="cdx-agent-actions">
          <Badge tone={SKILL_STATE[skill.state].tone}>{SKILL_STATE[skill.state].label}</Badge>
          {!skill.userInvocable && <Badge>不可手动调用</Badge>}
        </div>
      </li>)}
    </ul>}
    {otherTools.length > 0 && <ToolRows tools={otherTools} label="工具" />}
    {basicTools.length > 0 && <Collapsible
      title={`基础只读工具 · ${basicTools.length} 个（${basicTools.map((tool) => tool.name).join('、')}）`}
      open={basicOpen} onToggle={setBasicExpanded}>
      {basicOpen && <ToolRows tools={basicTools} label="基础只读工具" />}
    </Collapsible>}
    {servers.map((server) => {
      const open = expanded[server.name] ?? true
      return <Collapsible key={server.name} title={`${server.name} · ${MCP_STATE[server.state] ?? server.state} · ${server.tools.length} 个工具`}
        open={open} onToggle={(value) => setExpanded((previous) => ({ ...previous, [server.name]: value }))}>
        {open && <ul className="cdx-agent-entries" aria-label={server.name}>
          {server.tools.map((name) => <li key={name}><code className="cdx-agent-code">{name}</code></li>)}
        </ul>}
      </Collapsible>
    })}
    {unattributed.length > 0 && <ul className="cdx-agent-entries" aria-label="MCP 来源待确认">
      {unattributed.map((tool) => <li key={tool.name} className="cdx-agent-line">
        <code className="cdx-agent-code">{tool.name}</code><Badge tone="warn">服务器未确认</Badge>
      </li>)}
    </ul>}
    {unobserved.length > 0 && <Collapsible title={`Profile 已配置 · 此作用域未观测到工具（${unobserved.length}）`}
      open={expanded[''] ?? Boolean(query.trim())} onToggle={(value) => setExpanded((previous) => ({ ...previous, '': value }))}>
      {(expanded[''] ?? Boolean(query.trim())) && <ul className="cdx-agent-entries" aria-label="此作用域无工具证据的 MCP 服务">
        {unobserved.map((server) => <li key={server.name} className="cdx-agent-line">
          <code className="cdx-agent-code">{server.name}</code><Badge>{MCP_STATE[server.state] ?? server.state}</Badge>
        </li>)}
      </ul>}
    </Collapsible>}
    {visibleChildren.length > 0 && <ul className="cdx-agent-entries" aria-label="子 Preset">
      {visibleChildren.map((child) => <li key={child.presetId} className="cdx-agent-line">
        <div className="cdx-agent-lead">
          <strong>{child.name}</strong><code className="cdx-agent-code">{child.presetId}</code>
        </div>
        <div className="cdx-agent-actions"><Badge>{CHILD_SCOPE[child.scope]}</Badge><Badge>v{child.version}</Badge></div>
      </li>)}
    </ul>}
  </section>
}
