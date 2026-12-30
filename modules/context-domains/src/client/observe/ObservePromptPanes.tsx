import { Badge, Button, Collapsible, EmptyState, StatusAlert } from '@dsh-harness/ui-react'
import { Fragment, useState, type ReactNode } from 'react'
import type {
  ObserveInjectionItem,
  ObserveInjectionsSection,
  ObserveSystemPromptSection,
} from '../../shared/observe/types.ts'
import { formatDate } from './api.ts'
import { CopyText } from './ObserveCommon.tsx'

const SECTION_STATE = {
  active: { label: '生效', tone: 'ok' },
  empty: { label: '空文本', tone: 'neutral' },
  retired: { label: '已退役', tone: 'warn' },
  incomplete: { label: '读取不完整', tone: 'warn' },
} as const

export function Fold({ title, children, defaultOpen = false }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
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

export function SystemPromptPane({ data }: { data: ObserveSystemPromptSection | undefined }) {
  const items = data?.items ?? []
  // 沿用复制全部语义（只复制生效段正文），段间用一个换行，与连续正文形态一致。
  const activeText = items.filter((item) => item.state === 'active').map((item) => item.text).join('\n')
  // empty / incomplete 段没有正文可并入，跳过且不产生多余换行。
  const bodyItems = items.filter((item) => item.state !== 'empty' && item.state !== 'incomplete' && item.text !== '')
  const hasUnsectioned = bodyItems.some((item) => item.name === 'system:unsectioned')
  const retiredCount = bodyItems.filter((item) => item.state === 'retired').length
  const truncatedCount = items.filter((item) => item.truncated === true).length
  return (
    <div className="cdx-so-stack-lg">
      <div className="cdx-so-stack">
        <div className="cdx-so-line">
          <h3 className="cdx-so-h4">系统提示词</h3>
          <span className="cdx-so-muted">
            共 {items.length} 段 · 生效 {data?.activeCount ?? 0} 段 · 生效总字节 {(data?.activeBytes ?? 0).toLocaleString()}
          </span>
          {activeText !== '' && <CopyText label="复制全部" value={activeText} />}
        </div>
        <p className="cdx-so-muted">按段落顺序排列；以下把各段正文连成一整篇连续正文（段间仅一个换行），鼠标悬停某段可查看该段来源与状态。</p>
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
                const state = SECTION_STATE[item.state]
                const titleText = `${item.name} ${item.source} · 顺序 ${item.order ?? '—'} · ${item.bytes.toLocaleString()} 字节 · ${state.label}`
                return (
                  <Fragment key={`${item.name}-${item.order ?? index}-${index}`}>
                    {index > 0 ? '\n' : null}
                    <span className={item.state === 'retired' ? 'cdx-so-seg cdx-so-seg-retired' : 'cdx-so-seg'} tabIndex={0} title={titleText}>{item.text}</span>
                  </Fragment>
                )
              })}
            </div>
          </div>
        )}
    </div>
  )
}

function InjectionRow({ item }: { item: ObserveInjectionItem }) {
  return (
    <li>
      <Fold title={<span className="cdx-so-title">
        <strong>{item.label}{item.sectionName !== undefined && item.sectionName !== item.kind ? ` · ${item.sectionName}` : ''}</strong>
        <code className="cdx-so-code">{item.kind}</code>
        <span className="cdx-so-muted">来源插件：{item.sourcePlugin}</span>
        <Badge tone="accent">{item.sectionName !== undefined ? `该段出现 ${item.count} 次` : `累计 ${item.count} 次`}</Badge>
        <span className="cdx-so-muted">最近 {formatDate(item.lastTime)}</span>
      </span>}>
        <div className="cdx-so-body">
          <PreBlock text={item.latest.text} label="复制最近一次正文" />
          <TruncatedNote truncated={item.latest.truncated} />
          {item.earlier.length > 0 && <Fold title={<span className="cdx-so-title"><span>更早的记录（{item.earlier.length} 条，最新在前）</span></span>}>
            <div className="cdx-so-stack">
              {item.earlier.map((entry, index) => (
                <div key={`${entry.time ?? index}-${index}`} className="cdx-so-stack">
                  <p className="cdx-so-muted">{formatDate(entry.time)} · {entry.bytes.toLocaleString()} 字节</p>
                  <pre className="cdx-so-pre">{entry.text}</pre>
                  <TruncatedNote truncated={entry.truncated} />
                </div>
              ))}
            </div>
          </Fold>}
        </div>
      </Fold>
    </li>
  )
}

const INJECTION_GROUPS = [
  { key: 'context', title: '上下文注入', hint: '随模型请求自动注入的上下文（技能目录、时间、运行上下文、目录指令、Horon 等）。' },
  { key: 'notice', title: '运行通知', hint: 'Agent 消息、子会话完成、后台任务与模型切换等通知。' },
  { key: 'unclassified', title: '未分类', hint: '不在已知分类表里的注入 kind，原样保留显示。' },
] as const

export function InjectionsPane({ data }: { data: ObserveInjectionsSection | undefined }) {
  const items = data?.items ?? []
  return (
    <div className="cdx-so-stack-lg">
      <div className="cdx-so-stack">
        <h3 className="cdx-so-h4">自动注入提示词</h3>
        <p className="cdx-so-muted">会话里所有 source.kind 非 user 的 user/message；按 kind 分组（带 sections 的按段名再分），累计次数而非只留一条。</p>
      </div>
      {data !== undefined && <IncompleteNote complete={data.complete} reasons={data.reasons} title="自动注入提示词未读全" />}
      {items.length === 0
        ? <EmptyState title="此会话还没有自动注入提示词" description="此会话还没有发出过模型请求，或没有非 user 的注入消息。" />
        : INJECTION_GROUPS.map((group) => {
          const rows = items.filter((item) => item.category === group.key)
          if (rows.length === 0) return null
          return (
            <section key={group.key} className="cdx-so-stack" aria-label={group.title}>
              <div className="cdx-so-stack">
                <h4 className="cdx-so-h4">{group.title} · {rows.length} 组 · 共 {data?.groupMessageCounts?.[group.key] ?? 0} 条消息</h4>
                <p className="cdx-so-muted">{group.hint}</p>
              </div>
              <ul className="cdx-so-list">{rows.map((item) => <InjectionRow key={item.key} item={item} />)}</ul>
            </section>
          )
        })}
    </div>
  )
}
