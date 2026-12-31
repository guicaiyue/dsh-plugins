import { Button, Dialog, Field, Input, Select, StatusAlert } from '@dsh-harness/ui-react'
import { useState } from 'react'
import type { ObserveSessionKind, ObserveSessionList, ObserveSessionSummary } from '../../shared/observe/types.ts'

const KIND_LABELS: Record<ObserveSessionKind, string> = {
  main: '主会话',
  subagent: '子会话',
  side: '侧会话',
  rewind: '回溯会话',
}

export function kindLabel(kind: ObserveSessionKind): string {
  return KIND_LABELS[kind] ?? '主会话'
}

function optionLabel(item: ObserveSessionSummary): string {
  const name = item.title ?? item.sessionId.slice(-12)
  const base = `${kindLabel(item.kind)} · ${name}${item.running ? ' · 运行中' : ''}`
  const cwdLeaf = item.cwd?.trim().replace(/[\\/]+$/, '').split(/[\\/]/).pop()
  return cwdLeaf ? `${base} · ${cwdLeaf}` : base
}

interface PickerProps {
  readonly data: ObserveSessionList | null
  readonly error: string
  readonly busy: boolean
  readonly selectedId: string
  readonly onRefresh: () => void
  readonly onConfirm: (session: ObserveSessionSummary) => void
  readonly onClose: () => void
}

export function ObserveSessionPicker({ data, error, busy, selectedId, onRefresh, onConfirm, onClose }: PickerProps) {
  const [filter, setFilter] = useState('')
  const [draftId, setDraftId] = useState(selectedId)
  const query = filter.trim().toLowerCase()
  const sessions = data?.sessions ?? []
  const filtered = query === '' ? sessions : sessions.filter((item) =>
    (item.title ?? '').toLowerCase().includes(query)
    || item.sessionId.toLowerCase().includes(query)
    || (item.cwd ?? '').toLowerCase().includes(query))
  const draft = filtered.find((item) => item.sessionId === draftId)
  const placeholder = busy && data === null ? '正在读取会话清单…'
    : error !== '' && data === null ? '会话清单读取失败'
      : sessions.length === 0 ? '暂无可观测的会话'
        : filtered.length === 0 ? '没有匹配的会话' : '请选择会话'
  const warnings = data?.warnings ?? []
  const hasUnverified = warnings.some((w) => w.includes('未能确认') || w.includes('未核实'))
  const hasReadFailed = warnings.some((w) => w.includes('读取失败') && w.includes('无法确认是否为空白'))

  return (
    <Dialog
      open
      title="选择会话"
      size="lg"
      onClose={onClose}
      footer={<>
        <Button size="md" variant="ghost" loading={busy} onClick={onRefresh}>刷新列表</Button>
        <Button size="md" variant="primary" disabled={draft === undefined} onClick={() => { if (draft !== undefined) onConfirm(draft) }}>查看会话</Button>
      </>}
    >
      <div className="cdx-so-stack">
        <Field label="筛选会话">
          <Input
            modalAutofocus
            value={filter}
            placeholder="按标题、ID 或工作目录筛选"
            onChange={(event) => setFilter(event.currentTarget.value)}
          />
        </Field>
        <Field label="会话">
          <Select
            value={draft?.sessionId ?? ''}
            disabled={filtered.length === 0}
            placeholder={placeholder}
            options={filtered.map((item) => ({ value: item.sessionId, label: optionLabel(item) }))}
            onChange={(event) => setDraftId(event.currentTarget.value)}
          />
        </Field>
        {error !== '' && <StatusAlert tone="danger" title="会话清单读取失败">{error}</StatusAlert>}
        {data?.degraded === true && (
          <StatusAlert tone="warn" title={`会话清单读取已降级（路径：${data.source}）`}>
            清单来自备用读取路径，信息可能不完整。
          </StatusAlert>
        )}
        {warnings.length > 0 && (
          <StatusAlert tone={!hasUnverified && hasReadFailed ? 'info' : 'warn'} title={hasUnverified ? '部分会话未能确认是否为空白' : hasReadFailed ? '部分会话日志读取失败' : '会话清单提示'}>
            {warnings.join('；')}{hasUnverified ? ' 再次刷新列表会继续核实。' : ''}
          </StatusAlert>
        )}
        {data?.truncated === true && (
          <StatusAlert tone="info" title={`只列出最近活动的 ${data.limit} 条，更早的会话暂时不能在这里选择`}>
            非空白会话共 {data.total} 个，此处仅按最近活动列出前 {data.limit} 个。
          </StatusAlert>
        )}
      </div>
    </Dialog>
  )
}
