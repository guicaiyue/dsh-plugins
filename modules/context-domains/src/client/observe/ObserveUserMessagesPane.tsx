import { Badge, EmptyState } from '@dsh-harness/ui-react'
import type { ObserveUserMessagesSection } from '../../shared/observe/types.ts'
import { formatDate } from './api.ts'
import { CopyText } from './ObserveCommon.tsx'
import { IncompleteNote, TruncatedNote } from './ObservePromptPanes.tsx'
import { ObservePaneBody } from './ObserveRail.tsx'

/**
 * 第 6 个分区「用户消息」：投递给模型的用户消息与任务提示词（不含自动注入的系统提醒）。
 * 每条消息一张 `.cdx-so-info` 卡（复用现有业务类，不加新 CSS）：序号、来源标签、时间、轮次、字节数与单条复制，
 * 正文用 `.cdx-so-flow` 连续正文排版（与提示词分区一致，无悬停提示、无折叠框）。
 */
export function UserMessagesPane({ data, active = true }: { data: ObserveUserMessagesSection | undefined; active?: boolean }) {
  const items = data?.items ?? []
  const userCount = items.filter((item) => item.sourceKind === 'user').length
  const taskCount = items.length - userCount
  // 复制全部按事件顺序拼接各条正文，不混入序号与标签。
  const joinedText = items.map((item) => item.text).join('\n\n')
  return (
    <ObservePaneBody label="用户消息" active={active}>
      <div className="cdx-so-stack-lg">
        <div className="cdx-so-stack">
          <div className="cdx-so-line">
            <h3 className="cdx-so-h4">用户消息</h3>
            <span className="cdx-so-muted">
              共 {items.length} 条 · 用户输入 {userCount} 条 · 任务输入 {taskCount} 条
            </span>
            {joinedText !== '' && <CopyText label="复制全部" value={joinedText} />}
          </div>
          <p className="cdx-so-muted">
            投递给模型的用户消息与任务提示词（不含自动注入的系统提醒）；archify 每张图的建模要求在这里查看。按事件顺序显示，每条可单独复制。
          </p>
        </div>
        {data !== undefined && <IncompleteNote complete={data.complete} reasons={data.reasons} title="用户消息未读全" />}
        {items.length === 0
          ? <EmptyState
              title="此会话还没有用户消息"
              description="此会话还没有发出过模型请求，或事件里没有可折叠的 user/message。"
            />
          : (
            <div className="cdx-so-stack-lg">
              {items.map((item) => (
                <div className="cdx-so-info" key={`${item.index}-${item.time ?? 0}`}>
                  <div className="cdx-so-line">
                    <h4 className="cdx-so-h4">第 {item.index} 条</h4>
                    <Badge tone="neutral">{item.label}</Badge>
                    <span className="cdx-so-muted">
                      {item.time !== undefined ? formatDate(item.time) : '时间未记录'}
                      {item.turn !== undefined ? ` · 第 ${item.turn} 轮` : ''}
                      {` · ${item.bytes.toLocaleString()} 字节`}
                    </span>
                    <CopyText label="复制这条" value={item.text} />
                  </div>
                  {item.text === ''
                    ? <p className="cdx-so-muted">（该消息没有文本正文，可能只有非文本内容块）</p>
                    : <div className="cdx-so-flow">{item.text}</div>}
                  <TruncatedNote truncated={item.truncated} />
                </div>
              ))}
            </div>
          )}
      </div>
    </ObservePaneBody>
  )
}
