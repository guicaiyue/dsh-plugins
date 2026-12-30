import { Badge, Button, EmptyState, Field, Input, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type {
  ObserveMcpSection,
  ObserveSkillsSection,
  ObserveToolsSection,
  ObserveToolItem,
  ObserveSkillItem,
} from '../../shared/observe/types.ts'
import { formatDate } from './api.ts'
import { Fold, IncompleteNote } from './ObservePromptPanes.tsx'
import { MCP_STATE_LABELS, McpServerDetailDrawer, SkillDetailDrawer, ToolDetailDrawer } from './ObserveDetailDrawer.tsx'
import { ObservePaneBody } from './ObserveRail.tsx'

function cardKeyActivate(event: { key?: string; preventDefault?: () => void }, open: () => void): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault?.()
    open()
  }
}

export function ToolsPane({ data, active = true }: { data: ObserveToolsSection | undefined; active?: boolean }) {
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<ObserveToolItem | null>(null)
  const items = data?.items ?? []
  const query = filter.trim().toLowerCase()
  const filtered = query === ''
    ? items
    : items.filter((item) => item.name.toLowerCase().includes(query) || item.description.toLowerCase().includes(query))
  const headerCount = data?.headerCount ?? 0
  const mcpToolCount = items.filter((item) => item.mcpServer !== undefined).length
  const mcpServerCount = new Set(items.map((item) => item.mcpServer).filter((name): name is string => name !== undefined)).size

  return (
    <ObservePaneBody label="工具列表" active={active}>
    <div className="cdx-so-stack-lg">
      <div className="cdx-so-stack">
        <div className="cdx-so-line">
          <h3 className="cdx-so-h4">工具列表</h3>
          <Badge tone="accent">{items.length} 个工具</Badge>
          {mcpToolCount > 0 && <span className="cdx-so-muted">其中 MCP 工具 {mcpToolCount} 个，来自 {mcpServerCount} 个服务器</span>}
          {headerCount > 0 && (
            <span className="cdx-so-muted">
              第 {data?.lastHeaderIndex ?? headerCount} 次请求头（共 {headerCount} 次）
              {' · '}原因 {data?.reason ?? '未记录'} · 时间 {formatDate(data?.time)}
            </span>
          )}
        </div>
        <p className="cdx-so-muted">最近一次 request/header 里声明给模型的工具列表；卡片网格只列工具名，点击卡片在右侧抽屉查看描述与参数 JSON Schema。</p>
      </div>
      {data !== undefined && <IncompleteNote complete={data.complete} reasons={data.reasons} title="工具列表未读全" />}
      {headerCount === 0
        ? <EmptyState title="此会话还没有发出过模型请求" description="还没有 request/header 事件；模型首次请求发出后会在这里列出声明的工具。" />
        : <>
            <Field label="过滤工具" hint={query === '' ? undefined : `匹配 ${filtered.length} / ${items.length} 项`}>
              <Input aria-label="过滤工具" value={filter} placeholder="按工具名称或描述过滤" onChange={(event) => setFilter(event.currentTarget.value)} />
            </Field>
            {filtered.length === 0
              ? <EmptyState title={items.length === 0 ? '最近一次请求头没有声明工具' : `没有匹配「${filter}」的工具`} description="可以换个关键词，或清空过滤条件。"
                action={query !== '' ? <Button size="sm" onClick={() => setFilter('')}>清除过滤</Button> : undefined} />
              : <ul className="cdx-so-tile-grid" role="list">{filtered.map((tool) => (
                <li key={tool.name} className="cdx-so-tile-item" role="listitem">
                  <div className="cdx-so-tile" role="button" tabIndex={0} onClick={() => setSelected(tool)} onKeyDown={(e) => cardKeyActivate(e, () => setSelected(tool))}>
                    <code className="cdx-so-code cdx-so-tile-name">{tool.name}</code>
                  </div>
                </li>
              ))}</ul>}
          </>}
      <ToolDetailDrawer tool={selected} onClose={() => setSelected(null)} />
    </div>
    </ObservePaneBody>
  )
}

export function McpPane({ data, active = true }: { data: ObserveMcpSection | undefined; active?: boolean }) {
  const [selectedName, setSelectedName] = useState<string | null>(null)
  const items = data?.items ?? []
  const resourceServers = data?.resourceServers ?? []
  const hostAvailable = data?.hostAvailable === true
  const selected = items.find((server) => server.server === selectedName) ?? null

  return (
    <ObservePaneBody label="MCP 列表" active={active}>
    <div className="cdx-so-stack-lg">
      <div className="cdx-so-stack">
        <h3 className="cdx-so-h4">MCP 列表</h3>
        <p className="cdx-so-muted">按服务器分组的卡片网格；点击服务器卡片在右侧抽屉查看名称依据、声明工具与系统提示词段落，卡片徽标里的宿主连接状态单独标注为「宿主当前状态」。</p>
      </div>
      {data !== undefined && (hostAvailable
        ? <IncompleteNote complete={data.complete} reasons={data.reasons} title="MCP 信息未读全" />
        : <StatusAlert tone="warn" title="宿主 MCP 状态降级">
          {data.hostReason ?? data.reasons[0] ?? '宿主 mcpManager 不可读。'} 下方只展示会话事件里记录到的 MCP 工具、段落与资源服务器。
        </StatusAlert>)}
      {hostAvailable && items.some((server) => server.host !== undefined) && <StatusAlert tone="info">各行「宿主当前」徽标的连接状态与工具数来自宿主当前状态，不是此会话当时的记录；此会话声明的工具数以会话事件为准。</StatusAlert>}

      {resourceServers.length > 0 && <div className="cdx-so-info">
        <div className="cdx-so-line">
          <strong>资源服务器（mcp-resource-servers 段落列出）</strong>
          <div className="cdx-so-badges">{resourceServers.map((name) => <Badge key={name} tone="neutral">{name}</Badge>)}</div>
        </div>
        {data?.resourceServersText !== undefined && <Fold title={<span className="cdx-so-title"><span>查看 mcp-resource-servers 段落原文</span></span>}>
          <div className="cdx-so-body">
            <pre className="cdx-so-pre">{data.resourceServersText}</pre>
            {data.resourceServersTruncated === true && <StatusAlert tone="info">段落超过 256 KiB 已截断；模型收到的原文更长。</StatusAlert>}
          </div>
        </Fold>}
      </div>}

      {items.length === 0
        ? <EmptyState title="此会话没有观测到 MCP 服务器" description="会话里没有 mcp__ 工具、mcp: 系统提示词段落或资源服务器记录。" />
        : <ul className="cdx-so-tile-grid cdx-so-tile-grid-mcp" role="list">{items.map((server) => (
          <li key={server.server} className="cdx-so-tile-item" role="listitem">
            <div className="cdx-so-tile cdx-so-tile-mcp" role="button" tabIndex={0} aria-label={`MCP 服务器 ${server.server}`} onClick={() => setSelectedName(server.server)} onKeyDown={(e) => cardKeyActivate(e, () => setSelectedName(server.server))}>
              <code className="cdx-so-code cdx-so-tile-name">{server.server}</code>
              <span className="cdx-so-tile-badges">
                <Badge tone="accent">声明 {server.toolCount} 个工具</Badge>
                {server.nameBasis === 'tool-prefix' && <Badge tone="warn">按名称推定</Badge>}
                {server.nameBasis === 'host' && <Badge tone="ok">mcpManager 反查</Badge>}
                {server.nameBasis === 'prompt' && <Badge tone="neutral">来自段落/资源服务器</Badge>}
                {server.inResourceServers && server.nameBasis !== 'prompt' && <Badge tone="neutral">资源服务器</Badge>}
                {server.host !== undefined && (
                  <Badge tone={server.host.status === 'connected' ? 'ok' : 'neutral'}>
                    宿主当前：{MCP_STATE_LABELS[server.host.status] ?? server.host.status}
                  </Badge>
                )}
              </span>
            </div>
          </li>
        ))}</ul>}
      <McpServerDetailDrawer server={selected} hostAvailable={hostAvailable} onClose={() => setSelectedName(null)} />
    </div>
    </ObservePaneBody>
  )
}

export function SkillsPane({ data, cwd, active = true }: { data: ObserveSkillsSection | undefined; cwd?: string | undefined; active?: boolean }) {
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<ObserveSkillItem | null>(null)
  const items = data?.items ?? []
  const query = filter.trim().toLowerCase()
  const filtered = query === ''
    ? items
    : items.filter((item) => item.name.toLowerCase().includes(query) || item.description.toLowerCase().includes(query))
  const unlisted = data?.unlistedInvocations ?? []

  return (
    <ObservePaneBody label="Skill 列表" active={active}>
    <div className="cdx-so-stack-lg">
      <div className="cdx-so-stack">
        <div className="cdx-so-line">
          <h3 className="cdx-so-h4">Skill 列表</h3>
          <Badge tone="accent">{items.length} 项技能</Badge>
          <span className="cdx-so-muted">目录发布时间 {formatDate(data?.publishedAt)}</span>
          {data?.incomplete === true && <Badge tone="warn">incomplete</Badge>}
        </div>
        <p className="cdx-so-muted">最近一条 skill-catalog 消息的 entries（后一条替换前一条）；卡片网格只列技能名，点击卡片在右侧抽屉查看触发内容与完整 skill 内容。</p>
      </div>
      {data !== undefined && <IncompleteNote complete={data.complete} reasons={data.reasons} title="Skill 目录未读全" />}
      {data?.incomplete === true && <StatusAlert tone="warn">最近一条技能目录标了 incomplete=true：宿主发布目录时未读全所有技能。</StatusAlert>}

      {items.length === 0
        ? <EmptyState title="此会话还没有技能目录条目" description="此会话还没有 skill-catalog 消息（可能还没发出过模型请求），或最近一条目录没有 entries。" />
        : <>
            <Field label="过滤 Skill" hint={query === '' ? undefined : `匹配 ${filtered.length} / ${items.length} 项`}>
              <Input aria-label="过滤 Skill" value={filter} placeholder="按技能名称或描述过滤" onChange={(event) => setFilter(event.currentTarget.value)} />
            </Field>
            {filtered.length === 0
              ? <EmptyState title={`没有匹配「${filter}」的技能`} description="换个关键词试试。"
                action={<Button size="sm" onClick={() => setFilter('')}>清除过滤</Button>} />
              : <ul className="cdx-so-tile-grid" role="list">{filtered.map((skill) => (
                <li key={skill.name} className="cdx-so-tile-item" role="listitem">
                  <div className="cdx-so-tile" role="button" tabIndex={0} onClick={() => setSelected(skill)} onKeyDown={(e) => cardKeyActivate(e, () => setSelected(skill))}>
                    <code className="cdx-so-code cdx-so-tile-name">{skill.name}</code>
                  </div>
                </li>
              ))}</ul>}
          </>}

      {unlisted.length > 0 && <section className="cdx-so-stack" aria-label="目录外已调用技能">
        <h4 className="cdx-so-h4">被显式调用、但不在最近目录条目里的技能</h4>
        <ul className="cdx-so-list-plain">{unlisted.map((item) => (
          <li key={item.name} className="cdx-so-line">
            <code className="cdx-so-code">{item.name}</code>
            <Badge tone="warn">已调用 {item.count} 次</Badge>
          </li>
        ))}</ul>
      </section>}
      <SkillDetailDrawer skill={selected} cwd={cwd} onClose={() => setSelected(null)} />
    </div>
    </ObservePaneBody>
  )
}
