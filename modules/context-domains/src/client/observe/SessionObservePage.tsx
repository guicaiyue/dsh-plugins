import { Badge, Button, EmptyState, Skeleton, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useState } from 'react'
import type { ObserveSessionDetail, ObserveSessionList, ObserveSessionSummary } from '../../shared/observe/types.ts'
import { contextRequest, errorMessage, formatDate } from './api.ts'
import { McpPane, SkillsPane, ToolsPane } from './ObserveInventoryPanes.tsx'
import { InjectionsPane, SystemPromptPane } from './ObservePromptPanes.tsx'
import { ObservePresetCheckDialog } from './ObservePresetCheck.tsx'
import { kindLabel, ObserveSessionPicker } from './ObserveSessionPicker.tsx'
import { OBSERVE_CSS } from './styles.ts'

type SectionKey = 'system' | 'injections' | 'tools' | 'mcp' | 'skills'

const SECTIONS: readonly { id: SectionKey; label: string; path: string }[] = [
  { id: 'system', label: '系统提示词', path: 'M5 3h9l5 5v13H5z M14 3v6h5 M8 13h8 M8 17h5' },
  { id: 'injections', label: '自动注入提示词', path: 'm13 2-8 12h6l-1 8 9-12h-6z' },
  { id: 'tools', label: '工具列表', path: 'M9 7V4h6v3 M3 7h18v12H3z M3 12h18 M10 12v2h4v-2' },
  { id: 'mcp', label: 'MCP 列表', path: 'M10 3h4v4h-4z M3 17h4v4H3z M17 17h4v4h-4z M12 7v5 M5 17v-5h14v5' },
  { id: 'skills', label: 'Skill 列表', path: 'm12 3 9 5v8l-9 5-9-5V8z M3 8l9 5 9-5 M12 13v8 M7.5 5.5l9 5' },
]

export function SessionObservePage() {
  const [listData, setListData] = useState<ObserveSessionList | null>(null)
  const [listError, setListError] = useState('')
  const [listBusy, setListBusy] = useState(true)
  const [listAttempt, setListAttempt] = useState(0)

  // 驾驶舱只挂载当前标签的内容。每次进入本页先选会话，不预读某条详情。
  const [pickerOpen, setPickerOpen] = useState(true)
  const [presetCheckOpen, setPresetCheckOpen] = useState(false)
  const [selected, setSelected] = useState<ObserveSessionSummary | null>(null)
  const selectedId = selected?.sessionId ?? ''
  const [section, setSection] = useState<SectionKey>('system')

  const [detail, setDetail] = useState<ObserveSessionDetail | null>(null)
  const [detailError, setDetailError] = useState('')
  const [detailBusy, setDetailBusy] = useState(false)
  const [detailAttempt, setDetailAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setListBusy(true)
    contextRequest<ObserveSessionList>('/observe/sessions', undefined, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return
        setListData(value)
        setListError('')
      },
      (cause: unknown) => { if (!controller.signal.aborted) setListError(errorMessage(cause)) },
    ).finally(() => { if (!controller.signal.aborted) setListBusy(false) })
    return () => controller.abort()
  }, [listAttempt])

  useEffect(() => {
    if (selectedId === '') return undefined
    const controller = new AbortController()
    setDetailBusy(true)
    setDetailError('')
    contextRequest<ObserveSessionDetail>(`/observe/session?sessionId=${encodeURIComponent(selectedId)}`, undefined, controller.signal).then(
      (value) => { if (!controller.signal.aborted) setDetail(value) },
      (cause: unknown) => { if (!controller.signal.aborted) setDetailError(errorMessage(cause)) },
    ).finally(() => { if (!controller.signal.aborted) setDetailBusy(false) })
    return () => controller.abort()
  }, [selectedId, detailAttempt])

  const readyDetail = detail !== null && detail.session.sessionId === selectedId ? detail : null
  const meta = readyDetail?.session
  const counts = readyDetail === null ? null : {
    system: readyDetail.systemPrompt.items.length,
    injections: readyDetail.injections.groupMessageCounts.context + readyDetail.injections.groupMessageCounts.notice + readyDetail.injections.groupMessageCounts.unclassified,
    tools: readyDetail.tools.items.length,
    mcp: readyDetail.mcp.items.length,
    skills: readyDetail.skills.items.length,
  }

  const confirmSession = (session: ObserveSessionSummary): void => {
    setSelected(session)
    setDetailError('')
    setDetailBusy(true)
    if (session.sessionId === selectedId) setDetailAttempt((n) => n + 1)
    else setDetail(null)
    setPickerOpen(false)
    setPresetCheckOpen(false)
  }

  const nav = (
    <nav className="cdx-so-nav" aria-label="观测分区">
      {SECTIONS.map((item) => {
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
            onClick={() => setSection(item.id)}
          >
            <span className="cdx-so-nav-label">
              <svg className="cdx-so-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={item.path} />
              </svg>
              <span className="cdx-so-nav-text">{item.label}</span>
              {counts !== null && <Badge tone="neutral">{counts[item.id]}</Badge>}
            </span>
          </Button>
        )
      })}
    </nav>
  )

  return (
    <div className="cdx-so-root dsh-ds" role="region" aria-label="会话观测" data-harness-page="context-domains:session-observe" data-testid="session-observe-page">
      <style>{OBSERVE_CSS}</style>
      <div className="cdx-so-stack-lg">
        <div className="cdx-so-toolbar">
          {selected !== null && (
            <dl className="cdx-so-meta-line" aria-label="会话信息" aria-busy={detailBusy}>
              <div><dt>模型</dt><dd>{meta?.model ? `${meta.model.provider}/${meta.model.model}` : detailBusy ? '读取中…' : '未记录'}</dd></div>
              <div><dt>工作区</dt><dd>{meta?.cwd ?? selected.cwd ?? '未记录'}</dd></div>
              <div><dt>会话类型</dt><dd>{kindLabel(meta?.kind ?? selected.kind)}</dd></div>
              <div><dt>最后事件时间</dt><dd>{meta === undefined && detailBusy ? '读取中…' : formatDate(meta?.lastEventTime)}</dd></div>
            </dl>
          )}
          <div className="cdx-so-toolbar-actions">
            <Button className="cdx-so-switch-session" size="sm" onClick={() => setPickerOpen(true)}>{selected === null ? '选择会话' : '切换会话'}</Button>
            <Button className="cdx-so-preset-check" size="sm" disabled={selected === null} aria-label="Preset 预设检查" onClick={() => setPresetCheckOpen(true)}>预设检查</Button>
          </div>
        </div>

        <div className="cdx-so-body-grid">
          {nav}
          <div className="cdx-so-stack-lg">
            {detailError !== '' && <StatusAlert tone="danger" title="会话详情读取失败" action={<Button size="sm" onClick={() => setDetailAttempt((n) => n + 1)}>重试</Button>}>{detailError}</StatusAlert>}
            {readyDetail === null && detailBusy && (
              <div className="cdx-so-stack" role="status">
                <p className="cdx-so-muted">正在读取所选会话的事件… 事件很多的会话可能需要几秒。</p>
                <Skeleton variant="block" />
                <Skeleton variant="block" />
              </div>
            )}
            {selected === null && !pickerOpen && <EmptyState title="尚未选择会话" description="选择一场会话后，即可查看已提交的事件。" />}
            {readyDetail !== null && readyDetail.readWarnings.length > 0 && (
              <StatusAlert tone="warn">{readyDetail.readWarnings.join('；')}</StatusAlert>
            )}
            <section id="cdx-so-pane-system" role="region" aria-label="系统提示词" className="cdx-so-pane" hidden={section !== 'system'}>
              {readyDetail !== null && <SystemPromptPane data={readyDetail.systemPrompt} active={section === 'system'} />}
            </section>
            <section id="cdx-so-pane-injections" role="region" aria-label="自动注入提示词" className="cdx-so-pane" hidden={section !== 'injections'}>
              {readyDetail !== null && <InjectionsPane data={readyDetail.injections} active={section === 'injections'} />}
            </section>
            <section id="cdx-so-pane-tools" role="region" aria-label="工具列表" className="cdx-so-pane" hidden={section !== 'tools'}>
              {readyDetail !== null && <ToolsPane data={readyDetail.tools} active={section === 'tools'} />}
            </section>
            <section id="cdx-so-pane-mcp" role="region" aria-label="MCP 列表" className="cdx-so-pane" hidden={section !== 'mcp'}>
              {readyDetail !== null && <McpPane data={readyDetail.mcp} active={section === 'mcp'} />}
            </section>
            <section id="cdx-so-pane-skills" role="region" aria-label="Skill 列表" className="cdx-so-pane" hidden={section !== 'skills'}>
              {readyDetail !== null && <SkillsPane data={readyDetail.skills} cwd={meta?.cwd ?? selected?.cwd} active={section === 'skills'} />}
            </section>
          </div>
        </div>
      </div>
      {pickerOpen && <ObserveSessionPicker
        data={listData}
        error={listError}
        busy={listBusy}
        selectedId={selectedId}
        onRefresh={() => setListAttempt((n) => n + 1)}
        onConfirm={confirmSession}
        onClose={() => setPickerOpen(false)}
      />}
      {presetCheckOpen && selected !== null && <ObservePresetCheckDialog sessionId={selected.sessionId} onClose={() => setPresetCheckOpen(false)} />}
    </div>
  )
}

export default SessionObservePage
