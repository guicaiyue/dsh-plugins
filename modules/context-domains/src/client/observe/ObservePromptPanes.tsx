import { Collapsible, EmptyState, StatusAlert } from '@dsh-harness/ui-react'
import { Fragment, useState, type ReactNode } from 'react'
import type {
  ObserveInjectionsSection,
  ObserveSystemPromptSection,
} from '../../shared/observe/types.ts'
import { formatDate } from './api.ts'
import { CopyText } from './ObserveCommon.tsx'
import { ObservePaneBody, type ObserveRailItem } from './ObserveRail.tsx'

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

export function PreBlock({ text, label = '复制正文' }: { text: string; label?: string }) {
  if (text === '') return <p className="cdx-so-muted">（正文为空）</p>
  return (
    <div className="cdx-so-stack">
      <pre className="cdx-so-pre">{text}</pre>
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
  // 沿用复制全部语义（只复制生效段正文），段间用一个换行，与连续正文形态一致。
  const activeText = items.filter((item) => item.state === 'active').map((item) => item.text).join('\n')
  // empty / incomplete 段没有正文可并入，跳过且不产生多余换行。
  const bodyItems = items.filter((item) => item.state !== 'empty' && item.state !== 'incomplete' && item.text !== '')
  const hasUnsectioned = bodyItems.some((item) => item.name === 'system:unsectioned')
  const retiredCount = bodyItems.filter((item) => item.state === 'retired').length
  const truncatedCount = items.filter((item) => item.truncated === true).length
  const railItems: ObserveRailItem[] = bodyItems.map((item, index) => {
    const state = SECTION_STATE[item.state]
    return {
      key: `${item.name}-${item.order ?? index}-${index}`,
      tip: `${item.name} ${item.source} · 顺序 ${item.order ?? '—'} · ${item.bytes.toLocaleString()} 字节 · ${state.label}`,
    }
  })
  return (
    <ObservePaneBody items={railItems} label="系统提示词" active={active}>
    <div className="cdx-so-stack-lg">
      <div className="cdx-so-stack">
        <div className="cdx-so-line">
          <h3 className="cdx-so-h4">系统提示词</h3>
          <span className="cdx-so-muted">
            共 {items.length} 段 · 生效 {data?.activeCount ?? 0} 段 · 生效总字节 {(data?.activeBytes ?? 0).toLocaleString()}
          </span>
          {activeText !== '' && <CopyText label="复制全部" value={activeText} />}
        </div>
        <p className="cdx-so-muted">按段落顺序排列；以下把各段正文连成一整篇连续正文（段间仅一个换行）。右侧轨道圆球对应每一段：悬停或聚焦查看来源标题，点击滚到对应段。</p>
      </div>
      {data !== undefined && <IncompleteNote complete={data.complete} reasons={data.reasons} title="系统提示词未读全" />}
      {items.length === 0
        ? <EmptyState title="此会话还没有系统提示词段落" description="此会话还没有发出过模型请求，或事件中没有可折叠的 system/message。" />
        : (
          <div className="cdx-so-stack">
            {hasUnsectioned && (
              <StatusAlert tone="info">该消息未带 sections 分段，已把整条消息正文放入 system:unsectioned，具体来源插件未确认；该段已并入下方连续正文。</StatusAlert>
            )}
            {retiredCount > 0 && (
              <StatusAlert tone="info">{`有 ${retiredCount} 段已退役，不在后续请求中，正文中以灰色删除线显示`}</StatusAlert>
            )}
            {truncatedCount > 0 && (
              <StatusAlert tone="info">{`有 ${truncatedCount} 段正文超过 256 KiB，正文中只显示每段前 256 KiB；模型收到的原文更长`}</StatusAlert>
            )}
            <div className="cdx-so-flow">
              {bodyItems.map((item, index) => {
                const retired = item.state === 'retired'
                return (
                  <Fragment key={`${item.name}-${item.order ?? index}-${index}`}>
                    {index > 0 ? '\n' : null}
                    <span className={retired ? 'cdx-so-seg cdx-so-seg-retired' : 'cdx-so-seg'} data-so-item={index}>{item.text}</span>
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
    <ObservePaneBody items={segments.map((seg, index) => ({ key: `inj-${index}`, tip: seg.tip }))} label="自动注入提示词" active={active}>
    <div className="cdx-so-stack-lg">
      <div className="cdx-so-stack">
        <div className="cdx-so-line">
          <h3 className="cdx-so-h4">自动注入提示词</h3>
          <span className="cdx-so-muted">
            共 {totalMessages} 条注入消息{segments.length !== totalMessages ? `（${segments.length} 段正文）` : ''} · 上下文注入 {counts.context} 条 · 运行通知 {counts.notice} 条 · 未分类 {counts.unclassified} 条
          </span>
          {joinedText !== '' && <CopyText label="复制全部" value={joinedText} />}
        </div>
        <p className="cdx-so-muted">按时间先后排列，以下把全部注入正文连成一整篇连续正文（每条第一行是注入时间，第二行起是正文，条间仅一个换行）；右侧轨道圆球对应每一段，悬停查看来源插件、点击滚到该段。</p>
      </div>
      {data !== undefined && <IncompleteNote complete={data.complete} reasons={data.reasons} title="自动注入提示词未读全" />}
      {messages.length === 0
        ? <EmptyState title="此会话还没有自动注入提示词" description="此会话还没有发出过模型请求，或没有非 user 的注入消息。" />
        : (
          <div className="cdx-so-flow">
            {segments.map((seg, index) => (
              <Fragment key={`${index}-${seg.text.slice(0, 32)}`}>
                {index > 0 ? '\n' : null}
                <span className="cdx-so-seg" data-so-item={index}>{seg.text}</span>
              </Fragment>
            ))}
          </div>
        )}
    </div>
    </ObservePaneBody>
  )
}
