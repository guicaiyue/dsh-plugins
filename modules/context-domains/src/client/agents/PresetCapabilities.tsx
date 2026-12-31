import { Badge, Button, Collapsible, EmptyState, Field, Input, Select, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type { AgentPresetSessionSnapshot } from '../../shared/agents/session-snapshot.ts'
import type { AgentPresetSummary } from '../../shared/agents/types.ts'
import { formatDate, openSession } from './api.ts'
import { LoadingAgents, ReadError } from './AgentEvidence.tsx'
import { matchesInventoryQuery } from './tool-inventory.ts'
import type { PresetSessionSnapshotState } from './usePresetSessionSnapshot.ts'

const MCP_STATE: Record<string, string> = {
  closed: '未连接', 'waiting-credentials': '等待凭证', 'waiting-authorization': '等待授权',
  connecting: '连接中', connected: '已连接', reconnecting: '重连中', failed: '连接失败', disabled: '已停用',
}

export type SnapshotView = 'tools' | 'skills' | 'mcp' | 'prompts' | 'children'

function candidateLabel(item: AgentPresetSessionSnapshot['sessions'][number]): string {
  const name = item.title ?? item.sessionId.slice(-10)
  return `${item.main ? '主会话' : '子会话'} · ${name} · ${item.lastRequestAt !== undefined ? formatDate(item.lastRequestAt) : '尚未请求'}`
}

/** 快照来源标注 + 会话切换 + 刷新/打开会话，让「最近会话」不等于「当前实时配置」这件事写在明面上。 */
export function SnapshotSourceBar({ state }: { state: PresetSessionSnapshotState }) {
  const { data, busy, error } = state
  const session = data?.session
  return <div className="cdx-agent-stack">
    {error !== '' && <ReadError title="最近会话快照未读取" message={error} retry={state.refresh} />}
    {busy && data === null && error === '' && <LoadingAgents label="正在读取最近会话快照…" />}
    {data !== null && session === undefined && <div className="cdx-agent-stack">
      <EmptyState title="该 Preset 还没有发出过模型请求的会话" description="用此 Preset 开启会话并发送一条消息后，这里会展示模型实际收到的系统提示词、工具与技能目录；此处不加载插件做静态模拟。" />
      <div className="cdx-agent-actions"><Button size="sm" loading={busy} onClick={state.refresh}>刷新</Button></div>
      {data.reasons.length > 0 && <StatusAlert tone="info">{data.reasons.join(' ')}</StatusAlert>}
    </div>}
    {session !== undefined && <>
      <section className="cdx-agent-composition" aria-label="快照来源">
        <div className="cdx-agent-lead">
          <strong>来自最近会话的请求快照</strong>
          <p className="cdx-agent-muted">
            {session.title ?? session.sessionId} · 最近请求 {formatDate(session.lastRequestAt)}
          </p>
          <p className="cdx-agent-muted">
            {session.running ? '运行中会话' : '历史落盘会话'}
            {session.cwd !== undefined && ` · 目录 ${session.cwd}`}
            {session.model !== undefined && ` · 模型 ${session.model.provider}/${session.model.model}`}
          </p>
          <p className="cdx-agent-muted">
            只读已提交会话事件折叠，未加载插件重新组装；该会话的工作目录、模型路由与技能名单会影响其中的内容。
          </p>
        </div>
        <div className="cdx-agent-actions">
          <Button size="sm" loading={busy} onClick={state.refresh}>刷新快照</Button>
          <Button size="sm" variant="ghost" onClick={() => openSession(session.sessionId)}>打开会话</Button>
        </div>
      </section>
      {busy && <StatusAlert tone="info">正在更新快照，稍后显示新结果…</StatusAlert>}
      {data?.sessions !== undefined && data.sessions.length > 0 && <Field label="观测会话" hint="列出此 Preset 最近有请求记录的会话，可手动切换对照。">
        <Select aria-label="观测会话" value={session.sessionId} options={data.sessions.map((item) => ({
          value: item.sessionId, label: candidateLabel(item),
        }))} onChange={(event) => state.selectSession(event.currentTarget.value)} />
      </Field>}
    </>}
  </div>
}

function ToolRow({ tool }: { tool: NonNullable<AgentPresetSessionSnapshot['detail']>['tools']['items'][number] }) {
  const [open, setOpen] = useState(false)
  return <li className="cdx-agent-line">
    <Collapsible title={<span className="cdx-agent-prompt-title">
      <code className="cdx-agent-code">{tool.name}</code>
      {tool.mcpServer !== undefined && <Badge tone="neutral">MCP · {tool.mcpServer}{tool.mcpServerInferred ? '（推定）' : ''}</Badge>}
    </span>} open={open} onToggle={setOpen}>
      {open && <div className="cdx-agent-stack">
        {tool.description !== '' && <p className="cdx-agent-muted">{tool.description}</p>}
        <pre className="cdx-agent-pre">{tool.parametersJson}</pre>
      </div>}
    </Collapsible>
  </li>
}

function SnapshotTools({ state }: { state: PresetSessionSnapshotState }) {
  const [query, setQuery] = useState('')
  const tools = state.data?.detail?.tools.items ?? []
  const visible = tools.filter((tool) => matchesInventoryQuery(query, [tool.name, tool.mcpServer, tool.description]))
  return <div className="cdx-agent-stack">
    <FilterInput label="搜索组成中的工具" placeholder="按工具名、描述或 MCP 服务器搜索" value={query} onChange={setQuery} />
    {tools.length === 0
      ? <EmptyState title="此快照没有声明给模型的工具" description="该会话最近一次请求头中没有工具声明。" />
      : <p className="cdx-agent-muted" role="status">显示 {visible.length} / {tools.length} 个工具 · 最近一次 request/header 声明</p>}
    {tools.length > 0 && visible.length === 0 && <EmptyState title="没有匹配的工具" description="换个关键词试试。" />}
    <ul className="cdx-agent-entries" aria-label="工具">
      {visible.map((tool) => <ToolRow key={tool.name} tool={tool} />)}
    </ul>
  </div>
}

function SnapshotSkills({ state }: { state: PresetSessionSnapshotState }) {
  const [query, setQuery] = useState('')
  const skills = state.data?.detail?.skills.items ?? []
  const visible = skills.filter((skill) => matchesInventoryQuery(query, [skill.name, skill.description]))
  return <div className="cdx-agent-stack">
    <FilterInput label="搜索组成中的技能" placeholder="按名称或描述搜索" value={query} onChange={setQuery} />
    {skills.length === 0
      ? <EmptyState title="此快照的最近技能目录为空" description="会话最近一次 skill-catalog 中没有可调用技能条目。" />
      : <p className="cdx-agent-muted" role="status">显示 {visible.length} / {skills.length} 个技能 · 最近一次 skill-catalog 发给模型的目录</p>}
    {skills.length > 0 && visible.length === 0 && <EmptyState title="没有匹配的技能" description="换个关键词试试。" />}
    <ul className="cdx-agent-entries" aria-label="技能">
      {visible.map((skill) => <li key={skill.name} className="cdx-agent-stack">
        <div className="cdx-agent-lead">
          <code className="cdx-agent-code">{skill.name}</code>
          {skill.description !== '' && <span className="cdx-agent-muted">{skill.description}</span>}
        </div>
      </li>)}
    </ul>
  </div>
}

function McpServerCard({ server }: { server: NonNullable<AgentPresetSessionSnapshot['detail']>['mcp']['items'][number] }) {
  const [open, setOpen] = useState(true)
  return <Collapsible open={open} onToggle={setOpen} title={
    `${server.server} · ${server.host ? `宿主当前状态：${MCP_STATE[server.host.status] ?? server.host.status}` : '宿主当前状态未附'} · ${server.tools.length} 个工具`
  }>
    {open && <div className="cdx-agent-stack">
      {server.serverInferred && <p className="cdx-agent-muted">服务器名按工具名前缀推定。</p>}
      <ul className="cdx-agent-entries" aria-label={`${server.server} 工具`}>
        {server.tools.map((name) => <li key={name}><code className="cdx-agent-code">{name}</code></li>)}
      </ul>
    </div>}
  </Collapsible>
}

function SnapshotMcp({ state }: { state: PresetSessionSnapshotState }) {
  const [query, setQuery] = useState('')
  const mcp = state.data?.detail?.mcp
  const servers = (mcp?.items ?? []).filter((server) =>
    matchesInventoryQuery(query, [server.server, MCP_STATE[server.host?.status ?? ''] ?? '', ...server.tools]))
  return <div className="cdx-agent-stack">
    <FilterInput label="搜索组成中的 MCP" placeholder="按服务器名或工具名搜索" value={query} onChange={setQuery} />
    <p className="cdx-agent-muted">服务器来自快照中的工具命名空间与 mcp 段落；连接状态是宿主当前状态，不是快照时刻状态。</p>
    {mcp !== undefined && !mcp.complete && <StatusAlert tone="warn">{mcp.reasons.join(' ') || 'MCP 信息未读全。'}</StatusAlert>}
    {servers.length === 0 && <EmptyState title="此快照没有观测到 MCP 服务器" description="会话快照里没有 mcp__ 工具、mcp: 段落或资源服务器记录。" />}
    {servers.map((server) => <McpServerCard key={server.server} server={server} />)}
  </div>
}

function FilterInput({ label, placeholder, value, onChange }: {
  label: string; placeholder: string; value: string; onChange: (value: string) => void
}) {
  return <Input className="cdx-agent-filter-text" type="search" aria-label={label} placeholder={placeholder} value={value}
    onChange={(event) => onChange(event.currentTarget.value)} />
}

function ChildPresets({ preset }: { preset: AgentPresetSummary }) {
  const [query, setQuery] = useState('')
  const children = preset.childPresets ?? []
  const availability = preset.childPresetAvailability
  const warning = availability === 'blocked' ? '此 Preset 的工具策略未开放动态委派入口。'
    : availability === 'unverified' ? '宿主尚未验证此 Preset 的动态委派入口。' : undefined
  const visible = children.filter((child) =>
    matchesInventoryQuery(query, [child.name, child.presetId, child.scope === 'global' ? '全局' : child.scope === 'local' ? '局部' : '固定引用']))
  return <div className="cdx-agent-stack">
    <FilterInput label="搜索组成中的子 Preset" placeholder="按名称或 ID 搜索" value={query} onChange={setQuery} />
    {warning !== undefined && <StatusAlert tone="warn">{warning}</StatusAlert>}
    <p className="cdx-agent-muted">候选子 Preset 按此 Preset 的委派范围列出，不随会话快照变化；实际调用由会话和宿主决定。</p>
    {visible.length === 0 && <EmptyState title={query.trim() ? '没有匹配的子 Preset' : '当前没有可委派的子 Preset'} />}
    {visible.length > 0 && <ul className="cdx-agent-entries" aria-label="子 Preset">
      {visible.map((child) => <li key={child.presetId} className="cdx-agent-line">
        <div className="cdx-agent-lead">
          <strong>{child.name}</strong><code className="cdx-agent-code">{child.presetId}</code>
        </div>
        <div className="cdx-agent-actions">
          <Badge>{child.scope === 'global' ? '全局' : child.scope === 'local' ? '局部' : '固定引用'}</Badge>
        </div>
      </li>)}
    </ul>}
  </div>
}

export function PresetCapabilities({ view, preset, state }: {
  view: SnapshotView; preset: AgentPresetSummary; state: PresetSessionSnapshotState
}) {
  if (view === 'children') return <ChildPresets preset={preset} />
  if (view === 'tools' || view === 'skills' || view === 'mcp') {
    const detail = state.data?.detail
    const hasSession = state.data?.session !== undefined && detail !== undefined
    return <div className="cdx-agent-stack">
      <SnapshotSourceBar state={state} />
      {hasSession && view === 'tools' && <SnapshotTools state={state} />}
      {hasSession && view === 'skills' && <SnapshotSkills state={state} />}
      {hasSession && view === 'mcp' && <SnapshotMcp state={state} />}
    </div>
  }
  return null
}
