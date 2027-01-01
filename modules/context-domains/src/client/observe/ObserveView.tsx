import { Badge, Button, Skeleton, StatusAlert } from '@dsh-harness/ui-react'
import type { HTMLAttributes, ReactNode } from 'react'
import type { ObserveSessionDetail, ObserveSessionKind } from '../../shared/observe/types.ts'
import { formatDate } from './api.ts'
import { McpPane, SkillsPane, ToolsPane } from './ObserveInventoryPanes.tsx'
import { InjectionsPane, SystemPromptPane } from './ObservePromptPanes.tsx'
import { kindLabel } from './ObserveSessionPicker.tsx'
import { UserMessagesPane } from './ObserveUserMessagesPane.tsx'
import { OBSERVE_CSS } from './styles.ts'

export type ObserveSectionKey = 'system' | 'injections' | 'user' | 'tools' | 'mcp' | 'skills'

const SECTIONS: readonly { id: ObserveSectionKey; label: string; path: string }[] = [
  { id: 'system', label: '系统提示词', path: 'M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h5' },
  { id: 'injections', label: '自动注入提示词', path: 'm13 2-8 12h6l-1 8 9-12h-6z' },
  { id: 'user', label: '用户消息', path: 'M4 4h16v11H9l-5 4z M8 9h8 M8 12h5' },
  { id: 'tools', label: '工具列表', path: 'M9 7V4h6v3 M3 7h18v12H3z M3 12h18 M10 12v2h4v-2' },
  { id: 'mcp', label: 'MCP 列表', path: 'M10 3h4v4h-4z M3 17h4v4H3z M17 17h4v4h-4z M12 7v5 M5 17v-5h14v5' },
  { id: 'skills', label: 'Skill 列表', path: 'm12 3 9 5v8l-9 5-9-5V8z M3 8l9 5 9-5 M12 13v8 M7.5 5.5l9 5' },
]

/** 调用方追加的分区（Preset 组成的「插件」「子 Preset」）。 */
export interface ObserveExtraSection {
  readonly id: string
  readonly label: string
  readonly path: string
  readonly count?: number | undefined
  readonly content: ReactNode
}

interface ObserveViewProps {
  /** 当前要看的会话；`null` 表示还没有可看的会话。 */
  readonly session: { readonly sessionId: string; readonly cwd?: string | undefined; readonly kind: ObserveSessionKind } | null
  readonly detail: ObserveSessionDetail | null
  readonly busy: boolean
  readonly error: string
  readonly onRetry: () => void
  readonly section: string
  readonly onSection: (id: string) => void
  /** 顶栏右侧按钮。 */
  readonly actions: ReactNode
  /** 没有会话时放在六个观测分区里的说明。 */
  readonly empty?: ReactNode
  readonly extraSections?: readonly ObserveExtraSection[]
  readonly rootProps: HTMLAttributes<HTMLDivElement> & Record<`data-${string}`, string>
  /** 弹窗等叠层。 */
  readonly children?: ReactNode
}

/** 「会话观测」的顶栏、分区目录与六个分区；会话观测页和 Preset 组成弹窗共用这一份。 */
export function ObserveView({ session, detail, busy, error, onRetry, section, onSection, actions, empty, extraSections = [], rootProps, children }: ObserveViewProps) {
  const meta = detail?.session
  const counts: Record<ObserveSectionKey, number> | null = detail === null ? null : {
    system: detail.systemPrompt.items.length,
    injections: detail.injections.groupMessageCounts.context + detail.injections.groupMessageCounts.notice + detail.injections.groupMessageCounts.unclassified,
    user: detail.userMessages.items.length,
    tools: detail.tools.items.length,
    mcp: detail.mcp.items.length,
    skills: detail.skills.items.length,
  }
  const entries = [
    ...SECTIONS.map((item) => ({ id: item.id as string, label: item.label, path: item.path, count: counts?.[item.id] })),
    ...extraSections,
  ]
  const onObserved = SECTIONS.some((item) => item.id === section)

  return (
    <div {...rootProps}>
      <style>{OBSERVE_CSS}</style>
      <div className="cdx-so-stack-lg">
        <div className="cdx-so-toolbar">
          {session !== null && (
            <dl className="cdx-so-meta-line" aria-label="会话信息" aria-busy={busy}>
              <div><dt>模型</dt><dd>{meta?.model ? `${meta.model.provider}/${meta.model.model}` : busy ? '读取中…' : '未记录'}</dd></div>
              <div><dt>工作区</dt><dd>{meta?.cwd ?? session.cwd ?? '未记录'}</dd></div>
              <div><dt>会话类型</dt><dd>{kindLabel(meta?.kind ?? session.kind)}</dd></div>
              <div><dt>最后事件时间</dt><dd>{meta === undefined && busy ? '读取中…' : formatDate(meta?.lastEventTime)}</dd></div>
            </dl>
          )}
          <div className="cdx-so-toolbar-actions">{actions}</div>
        </div>

        <div className="cdx-so-body-grid">
          <nav className="cdx-so-nav" aria-label="观测分区">
            {entries.map((item) => {
              const active = section === item.id
              return (
                <Button
                  key={item.id}
                  type="button"
                  size="sm"
                  variant={active ? 'neutral' : 'ghost'}
                  className="cdx-so-nav-item"
                  aria-current={active ? 'page' : undefined}
                  aria-controls={`cdx-so-pane-${item.id}`}
                  onClick={() => onSection(item.id)}
                >
                  <span className="cdx-so-nav-label">
                    <svg className="cdx-so-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d={item.path} />
                    </svg>
                    <span className="cdx-so-nav-text">{item.label}</span>
                    {item.count !== undefined && <Badge tone="neutral">{item.count}</Badge>}
                  </span>
                </Button>
              )
            })}
          </nav>
          <div className="cdx-so-stack-lg">
            {error !== '' && <StatusAlert tone="danger" title="会话详情读取失败" action={<Button size="sm" onClick={onRetry}>重试</Button>}>{error}</StatusAlert>}
            {onObserved && detail === null && busy && (
              <div className="cdx-so-stack" role="status">
                <p className="cdx-so-muted">正在读取所选会话的事件… 事件很多的会话可能需要几秒。</p>
                <Skeleton variant="block" />
                <Skeleton variant="block" />
              </div>
            )}
            {onObserved && detail === null && !busy && error === '' && empty}
            {detail !== null && detail.readWarnings.length > 0 && (
              <StatusAlert tone="warn">{detail.readWarnings.join('；')}</StatusAlert>
            )}
            <section id="cdx-so-pane-system" role="region" aria-label="系统提示词" className="cdx-so-pane" hidden={section !== 'system' || detail === null}>
              {detail !== null && <SystemPromptPane data={detail.systemPrompt} active={section === 'system'} />}
            </section>
            <section id="cdx-so-pane-injections" role="region" aria-label="自动注入提示词" className="cdx-so-pane" hidden={section !== 'injections' || detail === null}>
              {detail !== null && <InjectionsPane data={detail.injections} active={section === 'injections'} />}
            </section>
            <section id="cdx-so-pane-user" role="region" aria-label="用户消息" className="cdx-so-pane" hidden={section !== 'user' || detail === null}>
              {detail !== null && <UserMessagesPane data={detail.userMessages} active={section === 'user'} />}
            </section>
            <section id="cdx-so-pane-tools" role="region" aria-label="工具列表" className="cdx-so-pane" hidden={section !== 'tools' || detail === null}>
              {detail !== null && <ToolsPane data={detail.tools} active={section === 'tools'} />}
            </section>
            <section id="cdx-so-pane-mcp" role="region" aria-label="MCP 列表" className="cdx-so-pane" hidden={section !== 'mcp' || detail === null}>
              {detail !== null && <McpPane data={detail.mcp} active={section === 'mcp'} />}
            </section>
            <section id="cdx-so-pane-skills" role="region" aria-label="Skill 列表" className="cdx-so-pane" hidden={section !== 'skills' || detail === null}>
              {detail !== null && <SkillsPane data={detail.skills} cwd={meta?.cwd ?? session?.cwd} active={section === 'skills'} />}
            </section>
            {extraSections.map((item) => (
              <section key={item.id} id={`cdx-so-pane-${item.id}`} role="region" aria-label={item.label} className="cdx-so-pane cdx-so-pane-extra" hidden={section !== item.id}>
                {section === item.id && <div className="cdx-so-pane-scroll">{item.content}</div>}
              </section>
            ))}
          </div>
        </div>
      </div>
      {children}
    </div>
  )
}
