import { Badge, Collapsible, EmptyState, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import type { AgentPresetSummary } from '../../shared/agents/types.ts'
import type { ObserveInjectionMessage, ObserveSectionItem } from '../../shared/observe/types.ts'
import { agentRequest, errorMessage, formatDate } from './api.ts'
import { CopyText, LoadingAgents, ReadError } from './AgentEvidence.tsx'
import { SnapshotSourceBar } from './PresetCapabilities.tsx'
import type { PresetSessionSnapshotState } from './usePresetSessionSnapshot.ts'

const SECTION_STATE = {
  active: { label: '生效', tone: 'ok' },
  empty: { label: '空文本', tone: 'neutral' },
  retired: { label: '已退役', tone: 'neutral' },
  incomplete: { label: '未读全', tone: 'warn' },
} as const

function SectionRow({ item }: { item: ObserveSectionItem }) {
  const [open, setOpen] = useState(false)
  const state = SECTION_STATE[item.state]
  return <li className="cdx-agent-prompt-item">
    <Collapsible title={<span className="cdx-agent-prompt-title">
      <code className="cdx-agent-code">{item.name}</code>
      <span className="cdx-agent-muted">{item.order !== undefined && `顺序 ${item.order} · `}{item.bytes.toLocaleString()} 字节</span>
      <Badge tone={state.tone}>{state.label}</Badge>
    </span>} open={open} onToggle={setOpen}>
      {open && <div className="cdx-agent-stack">
        <p className="cdx-agent-muted">来源线索 <code className="cdx-agent-code">{item.source}</code></p>
        {item.text !== '' && <pre className="cdx-agent-pre cdx-agent-prompt-text">{item.text}</pre>}
        {item.truncated && <StatusAlert tone="info">正文过长已截断显示；完整正文可在「会话观测」中打开此会话查看。</StatusAlert>}
        {item.text !== '' && <CopyText label="复制正文" value={item.text} />}
      </div>}
    </Collapsible>
  </li>
}

function InjectionRow({ index, item }: { index: number; item: ObserveInjectionMessage }) {
  const [open, setOpen] = useState(false)
  return <li className="cdx-agent-prompt-item">
    <Collapsible title={<span className="cdx-agent-prompt-title">
      <span>#{index + 1}</span>
      <Badge tone="neutral">{item.label}</Badge>
      {item.sectionName !== undefined && <code className="cdx-agent-code">{item.sectionName}</code>}
      <span className="cdx-agent-muted">{formatDate(item.time)} · {item.bytes.toLocaleString()} 字节</span>
    </span>} open={open} onToggle={setOpen}>
      {open && <div className="cdx-agent-stack">
        <p className="cdx-agent-muted">来源插件 <code className="cdx-agent-code">{item.sourcePlugin}</code> · 类型 <code className="cdx-agent-code">{item.kind}</code></p>
        {item.text !== '' && <pre className="cdx-agent-pre cdx-agent-prompt-text">{item.text}</pre>}
        {item.truncated && <StatusAlert tone="info">正文过长已截断显示；完整正文可在「会话观测」中打开此会话查看。</StatusAlert>}
        {item.text !== '' && <CopyText label="复制正文" value={item.text} />}
      </div>}
    </Collapsible>
  </li>
}

const SOURCE_STATE = {
  configured: { label: '已配置', tone: 'ok' },
  possible: { label: '可能注入', tone: 'neutral' },
  unknown: { label: '待确认', tone: 'warn' },
} as const

type StaticSource = NonNullable<import('../../shared/agents/types.ts').AgentPromptInjections['staticSources']>[number]

function SourceItem({ item }: { item: StaticSource }) {
  const [open, setOpen] = useState(false)
  const state = SOURCE_STATE[item.status]
  return <li className="cdx-agent-prompt-item">
    <Collapsible open={open} onToggle={setOpen} title={<span className="cdx-agent-prompt-title">
      <code className="cdx-agent-code">{item.source}</code>
      <span className="cdx-agent-muted">{item.timing}</span>
      <Badge tone={state.tone}>{state.label}</Badge>
    </span>}>
      {open && <div className="cdx-agent-stack">
        <p className="cdx-agent-muted">来源 <code className="cdx-agent-code">{item.plugin}</code></p>
        <p>触发条件：{item.condition}</p>
        {item.template && <>
          <p className="cdx-agent-muted">提示词模板（非会话正文）</p>
          <pre className="cdx-agent-pre cdx-agent-prompt-text">{item.template}</pre>
          <CopyText label="复制模板" value={item.template} />
        </>}
      </div>}
    </Collapsible>
  </li>
}

function StaticSourcesList({ presetId }: { presetId: string }) {
  const [data, setData] = useState<{ staticSources?: StaticSource[]; staticWarning?: string } | null>(null)
  const [error, setError] = useState('')
  const load = () => {
    setError('')
    agentRequest<{ staticSources?: StaticSource[]; staticWarning?: string }>(`prompts?${new URLSearchParams({ presetId })}`).then(
      (value) => setData(value), (cause: unknown) => setError(errorMessage(cause)),
    )
  }
  useEffect(() => {
    let active = true
    const controller = new AbortController()
    agentRequest<{ staticSources?: StaticSource[]; staticWarning?: string }>(`prompts?${new URLSearchParams({ presetId })}`, undefined, controller.signal).then(
      (value) => { if (active) setData(value) },
      (cause: unknown) => { if (active) setError(errorMessage(cause)) },
    )
    return () => { active = false; controller.abort() }
  }, [presetId])
  if (error !== '') return <ReadError title="静态来源未读取" message={error} retry={load} />
  if (data === null) return <LoadingAgents label="正在读取静态来源线索…" />
  const sources = data.staticSources ?? []
  return <div className="cdx-agent-stack">
    <p className="cdx-agent-muted">以下是按声明硬编码列出的少量已知候选来源，不是完整系统提示词清单，也不代表实际注入正文。</p>
    {sources.length > 0 && <ul className="cdx-agent-entries">
      {sources.map((item) => <SourceItem key={`${item.plugin}:${item.source}`} item={item} />)}
    </ul>}
    {data.staticWarning !== undefined && <StatusAlert tone="warn">{data.staticWarning}</StatusAlert>}
  </div>
}

function StaticSourcesReference({ presetId }: { presetId: string }) {
  const [open, setOpen] = useState(false)
  return <Collapsible title="静态来源参考（声明线索，非会话正文）" open={open} onToggle={setOpen}>
    {open && <StaticSourcesList presetId={presetId} />}
  </Collapsible>
}

export function PromptInjections({ preset, state }: { preset: AgentPresetSummary; state: PresetSessionSnapshotState }) {
  return <PromptPanel presetId={preset.id} state={state} />
}

export function PromptPanel({ presetId, state }: { presetId: string; state: PresetSessionSnapshotState }) {
  const data = state.data
  const detail = data?.session !== undefined ? data.detail : undefined
  const sections = detail?.systemPrompt.items ?? []
  const messages = detail?.injections.messages ?? []
  const counts = detail?.injections.groupMessageCounts ?? { context: 0, notice: 0, unclassified: 0 }
  const totalMessages = counts.context + counts.notice + counts.unclassified
  return <div className="cdx-agent-stack">
    <SnapshotSourceBar state={state} />
    {detail !== undefined && <>
      {data !== null && !data.complete && <StatusAlert tone="warn">
        提示词快照未读全{data.reasons.length > 0 ? `：${data.reasons.join(' ')}` : '。'}
      </StatusAlert>}
      {data?.session?.lastRequestAt === undefined && <StatusAlert tone="info">
        此会话尚未发出模型请求（无 request/header），以下只展示已提交事件中已有的内容。
      </StatusAlert>}
      <section className="cdx-agent-composition" aria-label="系统提示词快照">
        <div className="cdx-agent-lead">
          <h4>系统提示词 · {detail.systemPrompt.activeCount} 段生效（共 {sections.length} 段）</h4>
          <p className="cdx-agent-muted">折叠该会话已提交 system/message 的段落结果，与「会话观测」同源；展开查看正文。</p>
        </div>
        {sections.length === 0
          ? <EmptyState title="此会话还没有系统提示词段落" description="宿主在首次模型步骤前才提交系统提示词事件。" />
          : <ul className="cdx-agent-entries">{sections.map((item) => <SectionRow key={item.name} item={item} />)}</ul>}
      </section>
      <section className="cdx-agent-composition" aria-label="自动注入提示词快照">
        <div className="cdx-agent-lead">
          <h4>自动注入提示词 · 共 {totalMessages} 条消息（{messages.length} 段正文）</h4>
          <p className="cdx-agent-muted">上下文注入 {counts.context} 条 · 运行通知 {counts.notice} 条 · 未分类 {counts.unclassified} 条；按时间升序列出全部已提交注入消息，同类型多次注入不合并。</p>
        </div>
        {messages.length === 0
          ? <EmptyState title="此会话还没有非用户注入消息" />
          : <ul className="cdx-agent-entries">{messages.map((item, index) => <InjectionRow key={`${item.kind}-${item.time ?? index}-${index}`} index={index} item={item} />)}</ul>}
      </section>
    </>}
    <StaticSourcesReference presetId={presetId} />
  </div>
}
