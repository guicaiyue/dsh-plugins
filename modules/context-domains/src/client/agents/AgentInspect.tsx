import { Badge, Button, Card, Checkbox, EmptyState, Field, Input, Select, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import type { AgentDetail, AgentInspection, AgentListItem, AgentSessionSummary } from '../../shared/agents/types.ts'
import { CopyText, Diagnostics, EvidenceList, LoadingAgents, ReadError, TechnicalDetails } from './AgentEvidence.tsx'
import { agentRequest, detailEndpoint, errorMessage, formatDate, openSession } from './api.ts'
import { modelLabel, SKILL_LABELS } from './model.ts'

interface CheckLine {
  label: string
  expected: string
  current: string
  evidence: string
  changed: boolean
}

function hasSameTools(left: string[], right: string[]): boolean {
  return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort())
}

function checkedRows(entry: AgentInspection, detail?: AgentDetail): CheckLine[] {
  const version = detail?.versions.find((item) => item.version === entry.version)?.definition
  const live = entry.status === 'live'
  const actualModel = entry.model ? modelLabel({ mode: 'fixed', ...entry.model }) : '未采集'
  const expectedModel = version ? modelLabel(version.model) : '未读取'
  const skills = entry.skills.filter((item) => !item.hidden && item.modelInvocable)
  const skillDegraded = entry.diagnostics.some((item) => item.code === 'incomplete-skill-directory')
  const expectedVersion = entry.currentVersion === null ? '无当前启用版本' : `v${entry.currentVersion}`
  return [
    { label: '定义版本', expected: expectedVersion, current: `v${entry.version}`, evidence: live ? '当前 Agent 的已装配版本' : '会话记录的历史版本', changed: entry.version !== entry.currentVersion },
    { label: '组合', expected: entry.recordedPresetId || '未记录', current: live ? entry.presetId : '未采集', evidence: live ? '当前原生 preset' : '会话选择记录', changed: live && entry.recordedPresetId !== null && entry.presetId !== entry.recordedPresetId },
    { label: '模型', expected: expectedModel, current: actualModel, evidence: live ? '宿主当前模型路由' : '历史实例没有实时路由', changed: entry.diagnostics.some((item) => item.code === 'model-difference') },
    { label: '工具', expected: entry.expectedTools.join('、') || '无', current: live ? entry.tools.join('、') || '无可见工具' : '未采集', evidence: live ? '当前原生工具表' : '历史会话只提供定义预期值', changed: live && !hasSameTools(entry.expectedTools, entry.tools) },
    { label: '模型技能目录', expected: version ? SKILL_LABELS[version.skills.mode] : '未读取', current: !live ? '未采集' : skillDegraded && skills.length === 0 ? '目录未读全' : skills.map((item) => item.name).join('、') || '没有可见技能', evidence: skillDegraded ? '当前作用域 · 部分读取' : live ? '当前实例作用域目录' : '历史会话未采集目录', changed: Boolean(live && version?.skills.mode === 'pick' && skills.some((item) => !version.skills.mode || version.skills.mode === 'pick' && !version.skills.keep.includes(item.name))) },
    { label: '父子上下文', expected: entry.parentSessionId ? '独立子会话 · spawn' : '独立主会话', current: entry.parentSessionId ? `父会话 ${entry.parentSessionId}` : '无父会话记录', evidence: '会话头父关系', changed: false },
    { label: '实际模型请求', expected: '运行时证据', current: '未采集', evidence: '未保存请求正文或 Token 估算', changed: false },
  ]
}

export function AgentInspect({ id, first, rows, onBack }: {
  id?: string | undefined
  first?: string | undefined
  rows: readonly AgentListItem[]
  onBack: () => void
}) {
  const [sessions, setSessions] = useState<AgentSessionSummary[] | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [listError, setListError] = useState('')
  const [selected, setSelected] = useState(first ?? '')
  const [searchId, setSearchId] = useState('')
  const [entry, setEntry] = useState<AgentInspection | null>(null)
  const [detail, setDetail] = useState<AgentDetail | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [entryError, setEntryError] = useState('')
  const [cannotOpen, setCannotOpen] = useState(false)
  const [onlyChanged, setOnlyChanged] = useState(false)
  const [lastInput, setLastInput] = useState(first ?? '')
  const choose = (value: string): void => {
    if (!value) return
    setSelected(value)
    setCannotOpen(false)
    setLastInput(value)
  }

  useEffect(() => {
    const controller = new AbortController()
    void agentRequest<AgentSessionSummary[]>('sessions', undefined, controller.signal).then(
      (value) => { if (!controller.signal.aborted) { setSessions(value); setListError('') } },
      (cause: unknown) => { if (!controller.signal.aborted) setListError(errorMessage(cause)) },
    )
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    setBusy(true)
    setEntryError('')
    const endpoint = `inspect?${new URLSearchParams({ sessionId: selected })}`
    void agentRequest<AgentInspection>(endpoint, undefined, controller.signal).then(async (data) => {
      if (controller.signal.aborted) return
      setEntry(data)
      setDetail(undefined)
      const loaded = await agentRequest<AgentDetail>(detailEndpoint(data.id), undefined, controller.signal).catch(() => undefined)
      if (!controller.signal.aborted) setDetail(loaded)
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setEntryError(errorMessage(cause))
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false)
    })
    return () => controller.abort()
  }, [selected, attempt])

  const active = entry?.sessionId === selected ? entry : null
  const items = (sessions ?? []).filter((item) => id === undefined || item.id === id)
  const labelOf = (summary: AgentSessionSummary): string => {
    const name = rows.find((row) => row.id === summary.id)?.name || summary.id
    return `${name} · v${summary.version} · ${summary.parentSessionId ? '子' : '主'} · ${summary.sessionId.slice(-12)}`
  }
  const options = [...items.map((item) => ({ value: item.sessionId, label: labelOf(item) })), ...(lastInput && items.every((item) => item.sessionId !== lastInput) ? [{ value: lastInput, label: `手动查询 · ${lastInput.slice(-12)}` }] : [])]
  const checks = active ? checkedRows(active, detail?.id === active.id ? detail : undefined).filter((item) => !onlyChanged || item.changed) : []
  const retry = (): void => setAttempt((n) => n + 1)

  return (
    <div className="cdx-agent-flow" data-testid="agents-inspect">
      <header className="cdx-agent-head">
        <div className="cdx-agent-lead"><h1>运行检查</h1><p className="cdx-agent-muted">核对模板预计与实例的实际装配。</p></div>
        <div className="cdx-agent-actions"><Button loading={busy} onClick={retry}>刷新</Button><Button onClick={onBack}>返回</Button></div>
      </header>
      {listError && <ReadError title="会话列表读取失败" message={listError} retry={retry} />}
      <div className="cdx-agent-pairs">
        <Field label="选择会话或子实例" hint={items.length === 0 ? '尚未发现运行中的匹配实例。' : undefined}>
          <Select value={selected} placeholder="选择实例" options={options} onChange={(event) => choose(event.currentTarget.value)} />
        </Field>
        <Field label="按会话 ID 查询" hint="历史实例也可按 ID 核对。">
          <Input value={searchId} onChange={(event) => setSearchId(event.currentTarget.value)} spellCheck={false} placeholder="粘贴会话 ID" onKeyDown={(event) => { if (event.key === 'Enter') choose(searchId.trim()) }} />
        </Field>
      </div>
      <div className="cdx-agent-actions"><Button size="sm" disabled={!searchId.trim()} onClick={() => { if (searchId.trim() === selected) retry(); else choose(searchId.trim()) }}>查询会话</Button></div>
      {entryError && <ReadError title="检查结果暂不可用" message={entryError} retry={retry} />}
      {busy && active === null && <LoadingAgents label="正在读取所选实例…" />}
      {!selected && !listError && <EmptyState title={sessions === null ? '正在读取会话' : '请选择要检查的实例'} description="从运行中的会话选择，或输入此前的会话 ID。" />}
      {active && <>
        <Card className="cdx-agent-stack">
          <div className="cdx-agent-line">
            <div className="cdx-agent-lead"><strong>{labelOf(active)}</strong><code className="cdx-agent-code">{active.sessionId}</code></div>
            <Badge tone={active.status === 'live' ? 'ok' : 'warn'}>{active.status === 'live' ? '取自运行中实例' : '仅有历史记录'}</Badge>
          </div>
          <div className="cdx-agent-line">
            <span className="cdx-agent-time">{entryError ? '上次采集于 ' : '采集于 '}{formatDate(active.observedAt)}</span>
            <Button size="sm" onClick={() => setCannotOpen(!openSession(active.sessionId, active.parentSessionId ?? undefined))}>回到会话</Button>
          </div>
          {cannotOpen && <StatusAlert tone="info">当前客户端无法直接打开会话。<CopyText label="复制会话 ID" value={active.sessionId} /></StatusAlert>}
          {active.currentVersion !== null && active.version !== active.currentVersion && <StatusAlert tone="info">当前模板为 v{active.currentVersion}，会话保留 v{active.version}。如需使用新版本，可回到 Agent 列表新建会话。</StatusAlert>}
        </Card>
        <div className="cdx-agent-line"><h2>模板与实例</h2><Checkbox label="只看差异" checked={onlyChanged} onChange={setOnlyChanged} /></div>
        {checks.length === 0 && <EmptyState title="已采集字段没有差异" />}
        {checks.map((item) => <Card key={item.label} className="cdx-agent-stack">
          <div className="cdx-agent-line"><strong>{item.label}</strong>{item.changed && <Badge tone="warn">有差异</Badge>}</div>
          <div className="cdx-agent-diff-row cdx-agent-inspection-row">
            <div><p className="cdx-agent-muted">预期</p>{item.expected}</div>
            <div><p className="cdx-agent-muted">当前</p>{item.current}</div>
            <div><p className="cdx-agent-muted">证据</p>{item.evidence}</div>
          </div>
        </Card>)}
        <Diagnostics items={active.diagnostics} />
        {active.status === 'live' && active.parentSessionId === null && <Card title="子实例" className="cdx-agent-stack">
          {active.children.length === 0 ? <p className="cdx-agent-muted">尚未发现子代理实例。主会话调用委派工具后刷新查看。</p> : active.children.map((child) => <div key={child.sessionId} className="cdx-agent-line">
            <span>{labelOf(child)}</span><Button size="sm" onClick={() => choose(child.sessionId)}>检查子实例</Button>
          </div>)}
        </Card>}
        {active.parentSessionId && <Button size="sm" onClick={() => choose(active.parentSessionId!)}>查看父会话</Button>}
        {active.skills.length > 0 && <TechnicalDetails title="技能命中与来源">
          <ul className="cdx-agent-entries">{active.skills.map((skill) => <li key={`${skill.name}-${skill.source}`} className="cdx-agent-line">
            <span>{skill.name}</span><code className="cdx-agent-code">{skill.source}</code>
            <Badge>{skill.hidden ? '已隐藏' : skill.modelInvocable ? '模型可见' : '模型不可调用'}</Badge>
          </li>)}</ul>
        </TechnicalDetails>}
        <TechnicalDetails title="技术详情 · 实例证据"><EvidenceList items={active.sources} /></TechnicalDetails>
      </>}
    </div>
  )
}
