import { Badge, Button, Collapsible, EmptyState, Field, Select, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import type { AgentPromptInjections, AgentPromptPart, AgentPresetSummary } from '../../shared/agents/types.ts'
import { CopyText, LoadingAgents, ReadError } from './AgentEvidence.tsx'
import { agentRequest, errorMessage, formatDate } from './api.ts'

const PART_STATE = {
  active: { label: '生效', tone: 'ok' },
  empty: { label: '空文本', tone: 'neutral' },
  retired: { label: '已退役', tone: 'warn' },
} as const

function PartItem({ part }: { part: AgentPromptPart }) {
  const [open, setOpen] = useState(false)
  const state = PART_STATE[part.state]
  const title = <span className="cdx-agent-prompt-title">
    <code className="cdx-agent-code">{part.name}</code>
    <span className="cdx-agent-muted">
      {part.order !== undefined && `顺序 ${part.order} · `}{part.bytes.toLocaleString()} 字节
    </span>
    <Badge tone={state.tone}>{state.label}</Badge>
  </span>
  return <li className="cdx-agent-prompt-item">
    <Collapsible title={title} open={open} onToggle={setOpen}>
      <div className="cdx-agent-stack">
        <p className="cdx-agent-muted">
          来源 <code className="cdx-agent-code">{part.source}</code>
          {part.origin !== undefined && <> · 注入类型 <code className="cdx-agent-code">{part.origin}</code></>}
        </p>
        {part.detail !== undefined && <p className="cdx-agent-muted">{part.detail}</p>}
        {part.text.trim() !== '' && <pre className="cdx-agent-pre cdx-agent-prompt-text">{part.text}</pre>}
        {part.truncated && <StatusAlert tone="info">正文超过 16 KiB，此处只显示前 16 KiB；模型收到的原文更长。</StatusAlert>}
        {part.text !== '' && <CopyText label="复制正文" value={part.text} />}
      </div>
    </Collapsible>
  </li>
}

function PartGroup({ title, hint, parts }: { title: string; hint: string; parts: readonly AgentPromptPart[] }) {
  if (parts.length === 0) return <StatusAlert tone="info">{title}：此会话未观测到。</StatusAlert>
  return <section className="cdx-agent-composition" aria-label={title}>
    <div className="cdx-agent-lead">
      <h4>{title} · {parts.length}</h4>
      <p className="cdx-agent-muted">{hint}</p>
    </div>
    <ul className="cdx-agent-entries">
      {parts.map((part) => <PartItem key={`${part.kind}-${part.name}`} part={part} />)}
    </ul>
  </section>
}

export function PromptInjections({ preset }: { preset: AgentPresetSummary }) {
  const [data, setData] = useState<AgentPromptInjections | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [session, setSession] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    const query = new URLSearchParams({ presetId: preset.id })
    if (session !== '') query.set('sessionId', session)
    void agentRequest<AgentPromptInjections>(`prompts?${query}`, undefined, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return
        setData(value)
        setError('')
      },
      (cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)) },
    ).finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => controller.abort()
  }, [preset.id, session, attempt])

  const sessions = data?.sessions ?? []
  const selected = session !== '' ? session : data?.sessionId ?? ''
  const observed = data?.sessionId !== undefined && data.sessionId === selected
  return <div className="cdx-agent-stack">
    <div className="cdx-agent-line">
      <span className="cdx-agent-time" role="status">{observed
        ? `观测自会话 ${data?.sessionId?.slice(-12) ?? ''} · ${formatDate(data?.observedAt)}`
        : '尚未读取提示词注入'}</span>
      <div className="cdx-agent-actions">
        <Button size="sm" loading={busy} onClick={() => setAttempt((n) => n + 1)}>刷新</Button>
      </div>
    </div>
    {sessions.length > 0 && <Field label="观测会话" hint="同一 Preset 的主会话与子会话注入的段落可能不同。">
      <Select aria-label="观测会话" value={selected} options={sessions.map((item) => ({
        value: item.sessionId,
        label: `${item.main ? '主会话' : '子会话'} · ${item.sessionId.slice(-12)}`,
      }))} onChange={(event) => setSession(event.currentTarget.value)} />
    </Field>}
    {error !== '' && <ReadError title="提示词注入未读取" message={error} retry={() => setAttempt((n) => n + 1)} />}
    {busy && data === null && error === '' && <LoadingAgents label="正在读取提示词注入…" />}
    {!busy && error === '' && data !== null && data.sessionId === undefined && <EmptyState
      title="尚无运行中的会话"
      description={`此 Preset（${preset.id}）当前没有运行中的会话，无法核对模型实际收到的提示词。从此 Preset 新建会话后再回来查看。`} />}
    {data !== null && data.sessionId !== undefined && <>
      {!data.complete && <StatusAlert tone="warn">提示词注入未读全：会话事件不可读，或条目超过 80 项已截断。</StatusAlert>}
      {!observed && <StatusAlert tone="info">所选会话已不在运行，显示的是上一次读取的结果。</StatusAlert>}
      {data.sections.length === 0 && data.messages.length === 0 && <StatusAlert tone="info">
        此会话在本进程内还没有提交过提示词：宿主在首次模型步骤前才组装系统提示词，注入消息也随步骤产生。在此会话发一条消息后刷新。
      </StatusAlert>}
      <PartGroup title="系统提示词" hint="按段落顺序提交到系统消息；空文本表示此会话中该段落不注入正文。" parts={data.sections} />
      <PartGroup title="会话步骤注入" hint="每步请求前由宿主或插件追加的消息，如技能目录、时间与 Horon 提醒。" parts={data.messages} />
    </>}
  </div>
}
