import { Button, Chip, Dialog, Field, Input, Select, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useRef, useState } from 'react'
import type { ObserveSessionKind, ObserveSessionList, ObserveSessionSummary } from '../../shared/observe/types.ts'
import { formatDate } from './api.ts'

const KIND_LABELS: Record<ObserveSessionKind, string> = {
  main: '主会话',
  subagent: '子会话',
  side: '侧会话',
  rewind: '回溯会话',
}

export function kindLabel(kind: ObserveSessionKind): string {
  return KIND_LABELS[kind] ?? '主会话'
}

function sessionName(item: ObserveSessionSummary): string {
  return item.title?.trim() || item.sessionId.slice(-12)
}

function optionLabel(item: ObserveSessionSummary): string {
  const name = sessionName(item)
  const base = `${kindLabel(item.kind)} · ${name}${item.running ? ' · 运行中' : ''}`
  const cwdLeaf = item.cwd?.trim().replace(/[\\/]+$/, '').split(/[\\/]/).pop()
  const withCwd = cwdLeaf ? `${base} · ${cwdLeaf}` : base
  return typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
    ? `${withCwd} · 最后修改 ${formatDate(item.updatedAt)}`
    : withCwd
}

const KINDS = Object.keys(KIND_LABELS) as ObserveSessionKind[]
const OTHER_LABEL = '其它（无预设）'

// 给真实 ID 加前缀，避免名为 other 的预设与「其它（无预设）」混淆。
function presetKey(item: ObserveSessionSummary): string {
  const id = item.agentPreset?.trim()
  return id ? `preset:${id}` : 'other'
}

function presetOptions(sessions: readonly ObserveSessionSummary[]) {
  const labels = new Map<string, string>()
  for (const item of sessions) {
    const id = item.agentPreset?.trim()
    if (!id) continue
    const label = item.presetName?.trim() || id
    if (!labels.has(id) || labels.get(id) === id) labels.set(id, label)
  }
  const counts = new Map([[OTHER_LABEL, 1], ['全部预设', 1]])
  for (const label of labels.values()) counts.set(label, (counts.get(label) ?? 0) + 1)
  const options = Array.from(labels, ([id, label]) => ({
    value: `preset:${id}`,
    label: counts.get(label) === 1 ? label : `${label}（${id}）`,
  }))
  options.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'))
  return [{ value: '', label: '全部预设' }, ...options, { value: 'other', label: OTHER_LABEL }]
}

function SessionRelations({ session, sessions, onPick }: {
  session: ObserveSessionSummary
  sessions: readonly ObserveSessionSummary[]
  onPick: (item: ObserveSessionSummary) => void
}) {
  const parentId = session.parentSessionId !== session.sessionId ? session.parentSessionId : undefined
  const parent = sessions.find((item) => item.sessionId === parentId)
  const children = sessions.filter((item) => item.kind === 'subagent'
    && item.parentSessionId === session.sessionId && item.sessionId !== session.sessionId)
  return <>
    {parentId && <div className="cdx-so-line cdx-so-muted">
      <span>{session.kind === 'subagent' ? '父会话' : '来源会话'}：{parent ? sessionName(parent) : `${parentId}（不在当前清单中）`}</span>
      {parent && <Button size="sm" onClick={() => onPick(parent)}>{parent.kind === 'main' ? '选中主会话' : '选中上级会话'}</Button>}
    </div>}
    {children.length > 0 && <Field label={`关联子会话（${children.length}）`}>
      <Select value="" placeholder="选择关联子会话" options={children.map((item) => ({ value: item.sessionId, label: optionLabel(item) }))}
        onChange={(event) => {
          const child = children.find((item) => item.sessionId === event.currentTarget.value)
          if (child) onPick(child)
        }} />
    </Field>}
  </>
}

interface PickerProps {
  readonly data: ObserveSessionList | null
  readonly fixedPreset?: { readonly label: string; readonly limit: number }
  readonly error: string
  readonly busy: boolean
  readonly selectedId: string
  readonly onRefresh: () => void
  readonly onConfirm: (session: ObserveSessionSummary) => void
  readonly onClose: () => void
}

export function ObserveSessionPicker({ data, fixedPreset, error, busy, selectedId, onRefresh, onConfirm, onClose }: PickerProps) {
  const [filter, setFilter] = useState('')
  const [preset, setPreset] = useState('')
  const [kind, setKind] = useState<ObserveSessionKind | 'all'>('all')
  const [draftId, setDraftId] = useState(selectedId)
  const [focusRequest, setFocusRequest] = useState(0)
  const [notice, setNotice] = useState('')
  const sessionSelect = useRef<HTMLSelectElement>(null)
  const query = filter.trim().toLowerCase()
  const sessions = data?.sessions ?? []
  const presets = presetOptions(sessions)
  const activePreset = presets.some((option) => option.value === preset) ? preset : ''
  const matches = sessions.filter((item) => (!activePreset || presetKey(item) === activePreset) && (
    !query || (item.title ?? '').toLowerCase().includes(query)
    || item.sessionId.toLowerCase().includes(query)
    || (item.cwd ?? '').toLowerCase().includes(query)))
  const groups = KINDS.map((key) => ({ key, items: matches.filter((item) => item.kind === key) }))
  const visible = groups.filter(({ key, items }) => (kind === 'all' || kind === key) && items.length > 0)
  const draft = matches.find((item) => item.sessionId === draftId && (kind === 'all' || item.kind === kind))
  useEffect(() => {
    if (focusRequest === 0) return
    sessionSelect.current?.focus()
  }, [focusRequest])
  // 关联按完整清单建立，父子可以使用不同的预设。跳转只选中目标，仍需手动确认。
  function pickRelated(item: ObserveSessionSummary) {
    const changes: string[] = []
    if (kind !== item.kind) changes.push('已切换类型筛选')
    if (query !== '') changes.push('已清除搜索')
    if (activePreset !== '' && activePreset !== presetKey(item)) changes.push('已清除预设筛选')
    setFilter('')
    if (activePreset !== presetKey(item)) setPreset('')
    setKind(item.kind)
    setDraftId(item.sessionId)
    setFocusRequest((n) => n + 1)
    setNotice(`已定位到${kindLabel(item.kind)}「${sessionName(item)}」${changes.length ? `，${changes.join('、')}` : ''}，点击「查看会话」确认。`)
  }
  const placeholder = busy && data === null ? '正在读取会话清单…'
    : error !== '' && data === null ? '会话清单读取失败'
      : sessions.length === 0 ? '暂无可观测的会话'
        : visible.length === 0 ? '没有匹配的会话' : '请选择会话'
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
      <div className="cdx-so-stack cdx-so-picker">
        {fixedPreset !== undefined && (
          <StatusAlert tone="info" title={`仅显示当前预设「${fixedPreset.label}」最多 ${fixedPreset.limit} 个会话`}>
            此列表仅包含当前预设最近发过请求的会话；跨预设的父子会话关联，请到「会话观测」查看。
          </StatusAlert>
        )}
        <div className="cdx-so-picker-filters">
          <Field label="筛选会话">
            <Input
              modalAutofocus
              value={filter}
              placeholder="按标题、ID 或工作目录筛选"
              onChange={(event) => { setFilter(event.currentTarget.value); setNotice('') }}
            />
          </Field>
          {!fixedPreset && <Field label="预设">
            <Select value={activePreset} options={presets} disabled={!sessions.length}
              onChange={(event) => { setPreset(event.currentTarget.value); setNotice('') }} />
          </Field>}
        </div>
        <div className="cdx-so-line" role="group" aria-label="会话类型">
          <Chip label={`全部 ${matches.length}`} selected={kind === 'all'} onClick={() => { setKind('all'); setNotice('') }} />
          {groups.map(({ key, items }) => (key === 'main' || key === 'subagent' || key === kind || items.length > 0) &&
            <Chip key={key} label={`${kindLabel(key)} ${items.length}`} selected={kind === key} onClick={() => { setKind(key); setNotice('') }} />)}
        </div>
        <p className="cdx-so-muted" role="status" aria-live="polite" aria-atomic="true">{notice}</p>
        <Field label="会话">
          <Select
            ref={sessionSelect}
            data-testid="observe-session-select"
            value={draft?.sessionId ?? ''}
            disabled={visible.length === 0}
            placeholder={placeholder}
            onChange={(event) => { setDraftId(event.currentTarget.value); setNotice('') }}
          >
            {visible.map(({ key, items }) => (
              <optgroup key={key} label={kindLabel(key)}>
                {items.map((item) => <option key={item.sessionId} value={item.sessionId}>{optionLabel(item)}</option>)}
              </optgroup>
            ))}
          </Select>
        </Field>
        {draft && <div className="cdx-so-stack cdx-so-info">
          <div className="cdx-so-muted">预设：{fixedPreset !== undefined ? fixedPreset.label : presets.find((option) => option.value === presetKey(draft))?.label ?? OTHER_LABEL} · {draft.sessionId}</div>
          <div className="cdx-so-muted">最后修改：{formatDate(draft.updatedAt)}</div>
          <SessionRelations session={draft} sessions={sessions} onPick={pickRelated} />
        </div>}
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
