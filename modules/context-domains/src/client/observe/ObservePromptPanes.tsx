import { Collapsible, EmptyState, StatusAlert } from '@dsh-harness/ui-react'
import { Fragment, useState, type ReactNode } from 'react'
import type {
  ObserveInjectionsSection,
  ObserveSystemPromptSection,
} from '../../shared/observe/types.ts'
import { formatDate } from './api.ts'
import { CopyText } from './ObserveCommon.tsx'
import { SegmentExplain } from './ObserveExplainBubble.tsx'
import { ObservePaneBody } from './ObserveRail.tsx'

const SECTION_STATE = {
  active: { label: '生效', tone: 'ok' },
  empty: { label: '空文本', tone: 'neutral' },
  retired: { label: '已退役', tone: 'warn' },
  incomplete: { label: '读取不完整', tone: 'warn' },
} as const

export function Fold({ title, children }: { title: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <Collapsible title={title} open={open} onToggle={setOpen}>{open ? children : null}</Collapsible>
}

export function PreBlock({ text, label = '复制正文', tall = false }: { text: string; label?: string; tall?: boolean }) {
  if (text === '') return <p className="cdx-so-muted">（正文为空）</p>
  return (
    <div className="cdx-so-stack">
      <pre className={tall ? 'cdx-so-pre cdx-so-pre-tall' : 'cdx-so-pre'}>{text}</pre>
      <CopyText label={label} value={text} />
    </div>
  )
}

export function TruncatedNote({ truncated }: { truncated?: boolean | undefined }) {
  if (truncated !== true) return null
  return <StatusAlert tone="info">正文超过 256 KiB，此处只显示前 256 KiB；模型收到的原文更长。</StatusAlert>
}

export function IncompleteNote({ complete, reasons, title }: { complete: boolean; reasons: readonly string[]; title: string }) {
  if (complete) return null
  return (
    <StatusAlert tone="warn" title={title}>
      {reasons.length > 0 ? reasons.join('；') : '此分区未能读全，以下只展示已读到的部分。'}
    </StatusAlert>
  )
}

export function SystemPromptPane({ data, active = true }: { data: ObserveSystemPromptSection | undefined; active?: boolean }) {
  const items = data?.items ?? []
  // 复制全部沿用各段原文拼接，不混入段号。
  const activeText = items.filter((item) => item.state === 'active').map((item) => item.text).join('\n')
  const bodyItems = items.filter((item) => item.state !== 'empty' && item.state !== 'incomplete' && item.text !== '')
  const legacyOnly = items.length === 0 && data?.reasons.some((reason) => reason.includes('缺少 sections')) === true
  const retiredCount = bodyItems.filter((item) => item.state === 'retired').length
  const truncatedCount = items.filter((item) => item.truncated === true).length
  return (
    <ObservePaneBody label="系统提示词" active={active}>
    <div className="cdx-so-stack-lg">
      <div className="cdx-so-stack">
        <div className="cdx-so-line">
          <h3 className="cdx-so-h4">系统提示词</h3>
          <span className="cdx-so-muted">
            共 {items.length} 段 · 生效 {data?.activeCount ?? 0} 段 · 生效总字节 {(data?.activeBytes ?? 0).toLocaleString()}
          </span>
          {activeText !== '' && <CopyText label="复制全部" value={activeText} />}
        </div>
        <p className="cdx-so-muted">正文按段落顺序显示。悬停、聚焦或点击段号可查看来源；右侧细轨显示滚动进度。</p>
      </div>
      {data !== undefined && <IncompleteNote complete={data.complete} reasons={data.reasons} title="系统提示词未读全" />}
      {items.length === 0
        ? <EmptyState
            title={legacyOnly ? '旧格式系统提示词已忽略' : '此会话还没有系统提示词段落'}
            description={legacyOnly
              ? '该会话只有缺少 sections 分段的旧格式 system/message，不再展示；请新建会话后查看分段系统提示词。'
              : '此会话还没有发出过模型请求，或事件中没有可折叠的 system/message。'}
          />
        : (
          <div className="cdx-so-stack">
            {retiredCount > 0 && (
              <StatusAlert tone="info">{`有 ${retiredCount} 段已退役，不在后续请求中，正文中以灰色删除线显示`}</StatusAlert>
            )}
            {truncatedCount > 0 && (
              <StatusAlert tone="info">{`有 ${truncatedCount} 段正文超过 256 KiB，正文中只显示每段前 256 KiB；模型收到的原文更长`}</StatusAlert>
            )}
            <div className="cdx-so-flow">
              {bodyItems.map((item, index) => {
                const retired = item.state === 'retired'
                const state = SECTION_STATE[item.state]
                const title = `${item.name} ${item.source} · 顺序 ${item.order ?? '—'} · ${item.bytes.toLocaleString()} 字节 · ${state.label}`
                return (
                  <Fragment key={`${item.name}-${item.order ?? index}-${index}`}>
                    {index > 0 ? '\n' : null}
                    <span className="cdx-so-seg-unit">
                      <SegmentExplain text={title} number={index + 1} />
                      <span className={retired ? 'cdx-so-seg cdx-so-seg-retired' : 'cdx-so-seg'}>{item.text}</span>
                    </span>
                  </Fragment>
                )
              })}
            </div>
          </div>
        )}
    </div>
    </ObservePaneBody>
  )
}

export function InjectionsPane({ data, active = true }: { data: ObserveInjectionsSection | undefined; active?: boolean }) {
  const messages = data?.messages ?? []
  const counts = data?.groupMessageCounts ?? { context: 0, notice: 0, unclassified: 0 }
  const totalMessages = counts.context + counts.notice + counts.unclassified
  const segments = messages.map((item) => {
    const timeLabel = item.time !== undefined ? formatDate(item.time) : '时间未记录'
    const text = `${timeLabel}\n${item.text}`
    const secExtra = item.sectionName !== undefined && item.sectionName !== item.kind ? ` · ${item.sectionName}` : ''
    const tip = `${item.label} ${item.kind}${secExtra} · 来源插件：${item.sourcePlugin} · 时间 ${timeLabel} · ${item.bytes.toLocaleString()} 字节`
    return { text, tip }
  })
  const joinedText = segments.map((seg) => seg.text).join('\n')
  return (
    <ObservePaneBody label="自动注入提示词" active={active}>
    <div className="cdx-so-stack-lg">
      <div className="cdx-so-stack">
        <div className="cdx-so-line">
          <h3 className="cdx-so-h4">自动注入提示词</h3>
          <span className="cdx-so-muted">
            共 {totalMessages} 条注入消息{segments.length !== totalMessages ? `（${segments.length} 段正文）` : ''} · 上下文注入 {counts.context} 条 · 运行通知 {counts.notice} 条 · 未分类 {counts.unclassified} 条
          </span>
          {joinedText !== '' && <CopyText label="复制全部" value={joinedText} />}
        </div>
        <p className="cdx-so-muted">按注入时间显示。悬停、聚焦或点击段号可查看来源。</p>
      </div>
      {data !== undefined && <IncompleteNote complete={data.complete} reasons={data.reasons} title="自动注入提示词未读全" />}
      {messages.length === 0
        ? <EmptyState title="此会话还没有自动注入提示词" description="此会话还没有发出过模型请求，或没有非 user 的注入消息。" />
        : (
          <div className="cdx-so-flow">
            {segments.map((seg, index) => (
              <Fragment key={`${index}-${seg.text.slice(0, 32)}`}>
                {index > 0 ? '\n' : null}
                <span className="cdx-so-seg-unit">
                  <SegmentExplain text={seg.tip} number={index + 1} />
                  <span className="cdx-so-seg">{seg.text}</span>
                </span>
              </Fragment>
            ))}
          </div>
        )}
    </div>
    </ObservePaneBody>
  )
}
