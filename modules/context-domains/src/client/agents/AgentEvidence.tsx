import { Badge, Button, Card, Collapsible, EmptyState, Skeleton, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { AgentDiagnostic, AgentEvidence as Evidence } from '../../shared/agents/types.ts'
import { diffValue, labelOf } from './model.ts'

export function LoadingAgents({ label }: { label: string }) {
  return <div className="cdx-agent-stack" role="status"><p className="cdx-agent-muted">{label}</p><Skeleton variant="block" className="cdx-agent-skeleton" /></div>
}

export function ReadError({ title, message, retry }: { title: string; message: string; retry?: (() => void) | undefined }) {
  return (
    <StatusAlert tone="danger" title={title} action={retry === undefined ? undefined : <Button size="sm" onClick={retry}>重试</Button>}>
      {message}
    </StatusAlert>
  )
}

export function TechnicalDetails({ children, title = '技术详情' }: { children: ReactNode; title?: string }) {
  const [open, setOpen] = useState(false)
  return <Collapsible title={title} open={open} onToggle={setOpen}>{open && children}</Collapsible>
}

export function Diagnostics({ items, locate }: { items: readonly AgentDiagnostic[]; locate?: ((path: string) => void) | undefined }) {
  if (items.length === 0) return null
  return (
    <div className="cdx-agent-stack" aria-label="诊断">
      {items.map((item, index) => (
        <StatusAlert
          key={`${item.code}-${item.path}-${index}`}
          tone={item.severity === 'error' ? 'danger' : item.severity === 'warning' ? 'warn' : 'info'}
          title={item.message}
          action={locate && item.path ? <Button size="sm" variant="ghost" onClick={() => locate(item.path)}>查看{labelOf(item.path)}</Button> : undefined}
        >
          {item.remedy ?? item.source}
        </StatusAlert>
      ))}
    </div>
  )
}

const EVIDENCE_LABELS = { expected: '配置预计', observed: '已观测', unknown: '未采集' } as const

export function EvidenceList({ items }: { items: readonly Evidence[] }) {
  if (items.length === 0) return <EmptyState title="暂无来源证据" />
  return (
    <ul className="cdx-agent-entries">
      {items.map((item, index) => (
        <li key={`${item.path}-${item.source}-${index}`} className="cdx-agent-stack">
          <div className="cdx-agent-line">
            <strong>{labelOf(item.path)}</strong>
            <Badge tone={item.status === 'observed' ? 'ok' : item.status === 'unknown' ? 'warn' : 'neutral'}>{EVIDENCE_LABELS[item.status]}</Badge>
          </div>
          <div className="cdx-agent-muted">{item.detail}</div>
          <code className="cdx-agent-code">{item.source}</code>
        </li>
      ))}
    </ul>
  )
}

export interface Difference {
  path: string
  previous: unknown
  value: unknown
}

export function DifferenceList({ items, onLocate, previous = '已保存配置', value = '配置' }: {
  items: readonly Difference[]
  onLocate?: ((path: string) => void) | undefined
  previous?: string
  value?: string
}) {
  if (items.length === 0) return <EmptyState title="没有配置差异" />
  return (
    <div className="cdx-agent-diff">
      {items.map((item) => (
        <Card key={item.path}>
          <div className="cdx-agent-diff-row">
            <div className="cdx-agent-lead">
              <strong>{labelOf(item.path)}</strong>
              {onLocate && <Button size="sm" variant="ghost" onClick={() => onLocate(item.path)}>返回字段</Button>}
            </div>
            <div><p className="cdx-agent-muted">{previous}</p><pre className="cdx-agent-pre">{diffValue(item.previous)}</pre></div>
            <div><p className="cdx-agent-muted">{value}</p><pre className="cdx-agent-pre">{diffValue(item.value)}</pre></div>
          </div>
        </Card>
      ))}
    </div>
  )
}

export function CopyText({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<'waiting' | 'copied' | 'failed'>('waiting')
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      setState('copied')
    } catch {
      setState('failed')
    }
  }
  return (
    <div className="cdx-agent-stack">
      <div className="cdx-agent-actions">
        <Button size="sm" onClick={() => void copy()}>{label}</Button>
        <span role="status" className="cdx-agent-muted">{state === 'copied' ? '已复制' : state === 'failed' ? '剪贴板不可用，请手动复制。' : ''}</span>
      </div>
    </div>
  )
}
