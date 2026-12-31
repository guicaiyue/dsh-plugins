import { Badge, EmptyState, Input, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type { AgentPresetSummary } from '../../shared/agents/types.ts'
import { matchesInventoryQuery } from './tool-inventory.ts'

export function ChildPresets({ preset }: { preset: AgentPresetSummary }) {
  const [query, setQuery] = useState('')
  const children = preset.childPresets ?? []
  const availability = preset.childPresetAvailability
  const warning = availability === 'blocked' ? '此 Preset 的工具策略未开放动态委派入口。'
    : availability === 'unverified' ? '宿主尚未验证此 Preset 的动态委派入口。' : undefined
  const visible = children.filter((child) =>
    matchesInventoryQuery(query, [child.name, child.presetId, child.scope === 'global' ? '全局' : child.scope === 'local' ? '局部' : '固定引用']))
  return <div className="cdx-agent-stack">
    <Input type="search" aria-label="搜索组成中的子 Preset" placeholder="按名称或 ID 搜索" value={query}
      onChange={(event) => setQuery(event.currentTarget.value)} />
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
