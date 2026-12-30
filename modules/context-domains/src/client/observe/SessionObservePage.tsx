import { Badge, Button, EmptyState, Field, Input, Select, Skeleton, StatusAlert } from '@dsh-harness/ui-react'
import { useEffect, useMemo, useState } from 'react'
import type {
  ObserveSessionDetail,
  ObserveSessionKind,
  ObserveSessionList,
  ObserveSessionSummary,
} from '../../shared/observe/types.ts'
import { contextRequest, errorMessage, formatDate } from './api.ts'
import { CopyText } from './ObserveCommon.tsx'
import { McpPane, SkillsPane, ToolsPane } from './ObserveInventoryPanes.tsx'
import { InjectionsPane, SystemPromptPane } from './ObservePromptPanes.tsx'
import { OBSERVE_CSS } from './styles.ts'

type SectionKey = 'system' | 'injections' | 'tools' | 'mcp' | 'skills'

const SECTIONS: readonly { id: SectionKey; label: string }[] = [
  { id: 'system', label: '系统提示词' },
  { id: 'injections', label: '自动注入提示词' },
  { id: 'tools', label: '工具列表' },
  { id: 'mcp', label: 'MCP 列表' },
  { id: 'skills', label: 'Skill 列表' },
]

const KIND_LABELS: Record<ObserveSessionKind, string> = {
  main: '主会话',
  subagent: '子会话',
  side: '侧会话',
  rewind: '回溯会话',
}

export function kindLabel(kind: ObserveSessionKind): string {
  return KIND_LABELS[kind] ?? '主会话'
}

function firstPreferred(list: readonly ObserveSessionSummary[]): ObserveSessionSummary | undefined {
  return list.find((item) => item.blankUnverified !== true) ?? list[0]
}

export function optionLabel(item: ObserveSessionSummary): string {
  const name = item.title ?? item.sessionId.slice(-12)
  const base = `${kindLabel(item.kind)} · ${name}${item.running ? ' · 运行中' : ''}`
  // 选项末尾附工作目录最后一级目录名，方便按目录名过滤时看出命中原因；无 cwd 不加。
  const cwdLeaf = typeof item.cwd === 'string' && item.cwd.trim() !== '' ? item.cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() : undefined
  return cwdLeaf !== undefined && cwdLeaf !== '' ? `${base} · ${cwdLeaf}` : base
}

export function SessionObservePage() {
  const [listData, setListData] = useState<ObserveSessionList | null>(null)
  const [listError, setListError] = useState('')
  const [listBusy, setListBusy] = useState(true)
  const [listAttempt, setListAttempt] = useState(0)

  const [sessionFilter, setSessionFilter] = useState('')
  const [selectedId, setSelectedId] = useState('')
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

  const sessions = useMemo(() => listData?.sessions ?? [], [listData])

  useEffect(() => {
    if (sessions.length === 0) {
      if (selectedId !== '') setSelectedId('')
      return
    }
    if (!sessions.some((item) => item.sessionId === selectedId)) setSelectedId(firstPreferred(sessions)!.sessionId)
  }, [sessions, selectedId])

  const filtered = useMemo(() => {
    const query = sessionFilter.trim().toLowerCase()
    if (query === '') return sessions
    return sessions.filter((item) =>
      (item.title ?? '').toLowerCase().includes(query)
      || item.sessionId.toLowerCase().includes(query)
      || (item.cwd ?? '').toLowerCase().includes(query))
  }, [sessions, sessionFilter])

  const activeSessionId = filtered.some((item) => item.sessionId === selectedId)
    ? selectedId
    : firstPreferred(filtered)?.sessionId ?? ''

  useEffect(() => {
    if (activeSessionId === '') {
      setDetailBusy(false)
      setDetailError('')
      return
    }
    const controller = new AbortController()
    setDetailBusy(true)
    contextRequest<ObserveSessionDetail>(`/observe/session?sessionId=${encodeURIComponent(activeSessionId)}`, undefined, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return
        setDetail(value)
        setDetailError('')
      },
      (cause: unknown) => { if (!controller.signal.aborted) setDetailError(errorMessage(cause)) },
    ).finally(() => { if (!controller.signal.aborted) setDetailBusy(false) })
    return () => controller.abort()
  }, [activeSessionId, detailAttempt])

  const readyDetail = detail !== null && detail.session.sessionId === activeSessionId ? detail : null
  const summary = filtered.find((item) => item.sessionId === activeSessionId)
    ?? sessions.find((item) => item.sessionId === activeSessionId)
  const meta = readyDetail?.session

  const counts: Record<SectionKey, number> = {
    system: readyDetail?.systemPrompt.items.length ?? 0,
    injections: (readyDetail?.injections.groupMessageCounts.context ?? 0) + (readyDetail?.injections.groupMessageCounts.notice ?? 0) + (readyDetail?.injections.groupMessageCounts.unclassified ?? 0),
    tools: readyDetail?.tools.items.length ?? 0,
    mcp: readyDetail?.mcp.items.length ?? 0,
    skills: readyDetail?.skills.items.length ?? 0,
  }

  const refresh = (): void => {
    setListAttempt((n) => n + 1)
    setDetailAttempt((n) => n + 1)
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
              <span>{item.label}</span>
              <Badge tone="neutral">{counts[item.id]}</Badge>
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
        <div className="cdx-so-stack">
          <h2 className="cdx-so-head">会话观测</h2>
          <p className="cdx-so-muted cdx-so-desc-note">只读折叠已提交的会话事件，展示模型当前实际收到的五类内容；不触发提示词组装。</p>
        </div>

        <div className="cdx-so-toolbar">
          <div className="cdx-so-select-box">
            <Field label="会话">
              <Select
                aria-label="会话"
                value={activeSessionId}
                disabled={filtered.length === 0}
                {...(listData === null && listBusy ? { placeholder: '正在读取会话清单…' } : {})}
                options={filtered.map((item) => ({ value: item.sessionId, label: optionLabel(item) }))}
                onChange={(event) => setSelectedId(event.currentTarget.value)}
              />
            </Field>
          </div>
          <div className="cdx-so-filter-box">
            <Field label="筛选会话下拉">
              <Input
                aria-label="按标题、ID 或目录过滤会话"
                value={sessionFilter}
                placeholder="按标题、ID 或工作目录过滤选项"
                onChange={(event) => setSessionFilter(event.currentTarget.value)}
              />
            </Field>
          </div>
          <Button size="md" loading={listBusy || detailBusy} onClick={refresh}>刷新</Button>
        </div>

        <p className="cdx-so-muted">
          {listData !== null
            ? `清单读取路径：${listData.source} · 下拉共 ${filtered.length} 个可选项（全部 ${listData.total} 个会话）`
            : listBusy ? '正在读取会话清单…' : '会话清单未读取'}
        </p>

        {listError !== '' && <StatusAlert tone="danger" title="会话清单读取失败" action={<Button size="sm" onClick={refresh}>重试</Button>}>{listError}</StatusAlert>}
        {listData !== null && listData.degraded && (
          <StatusAlert tone="warn" title={`会话清单读取已降级（路径：${listData.source}）`}>
            清单来自备用读取路径，信息可能不完整。
          </StatusAlert>
        )}
        {listData !== null && listData.warnings.length > 0 && (() => {
          const hasUnverified = listData.warnings.some((w) => w.includes('未能确认') || w.includes('未核实'))
          const hasReadFailed = listData.warnings.some((w) => w.includes('读取失败') && w.includes('无法确认是否为空白'))
          return (
            <StatusAlert tone={!hasUnverified && hasReadFailed ? 'info' : 'warn'} title={hasUnverified ? '部分会话未能确认是否为空白' : hasReadFailed ? '部分会话日志读取失败' : '会话清单提示'}>
              {listData.warnings.join('；')}{hasUnverified ? ' 再次刷新会继续核实。' : ''}
            </StatusAlert>
          )
        })()}
        {listData !== null && listData.truncated && (
          <StatusAlert tone="info" title={`只列出最近活动的 ${listData.limit} 条，更早的会话暂时不能在这里选择`}>
            非空白会话共 {listData.total} 个，此处仅按最近活动列出前 {listData.limit} 个。
          </StatusAlert>
        )}

        {(summary !== undefined || meta !== undefined) && activeSessionId !== '' && (
          <div className="cdx-so-info" aria-label="会话信息">
            <div className="cdx-so-meta-line">
              <span><span className="cdx-so-muted">Preset </span><code className="cdx-so-code">{meta?.preset ?? summary?.agentPreset ?? '未记录'}</code></span>
              <span><span className="cdx-so-muted">模型 </span>{meta?.model ? `${meta.model.provider}/${meta.model.model}` : '未记录'}</span>
              <span className="cdx-so-meta-cwd"><span className="cdx-so-muted">工作目录 </span>{meta?.cwd ?? summary?.cwd ?? '未记录'}</span>
              <span><span className="cdx-so-muted">类型 </span>{kindLabel(meta?.kind ?? summary?.kind ?? 'main')}</span>
              {meta?.isSeeded === true && <Badge tone="neutral">isSeeded</Badge>}
              <Badge tone={meta?.running === true || (meta === undefined && summary?.running === true) ? 'ok' : 'neutral'}>
                {meta?.running === true || (meta === undefined && summary?.running === true) ? '运行中' : '未加载'}
              </Badge>
            </div>
            <div className="cdx-so-meta-line">
              <span className="cdx-so-muted">会话 ID <code className="cdx-so-code">{activeSessionId}</code></span>
              <CopyText label="复制会话 ID" value={activeSessionId} />
              <span className="cdx-so-muted">最后事件 {meta?.lastEventTime !== undefined ? formatDate(meta.lastEventTime) : formatDate(summary?.updatedAt)}</span>
              {readyDetail !== null && (
                <span className="cdx-so-muted">
                  读取 {readyDetail.readSource} · {readyDetail.eventCount.toLocaleString()} 条事件
                  {readyDetail.inheritedEventCount > 0 ? `（含继承前缀 ${readyDetail.inheritedEventCount}）` : ''}
                </span>
              )}
            </div>
            {readyDetail !== null && readyDetail.readWarnings.length > 0 && (
              <StatusAlert tone="warn">{readyDetail.readWarnings.join('；')}</StatusAlert>
            )}
          </div>
        )}

        <div className="cdx-so-body-grid">
          {nav}
          <div className="cdx-so-stack-lg">
            {detailError !== '' && <StatusAlert tone="danger" title="会话详情读取失败" action={<Button size="sm" onClick={() => setDetailAttempt((n) => n + 1)}>重试</Button>}>{detailError}</StatusAlert>}
            {readyDetail === null && detailBusy && (
              <div className="cdx-so-stack" role="status">
                <p className="cdx-so-muted">正在读取所选会话的事件并折叠… 事件很多的会话可能需要几秒。</p>
                <Skeleton variant="block" />
                <Skeleton variant="block" />
              </div>
            )}
            {readyDetail === null && !detailBusy && detailError === '' && listBusy && listData === null && (
              <div className="cdx-so-stack" role="status">
                <p className="cdx-so-muted">正在加载会话观测…</p>
                <Skeleton variant="block" />
              </div>
            )}
            {readyDetail === null && !detailBusy && detailError === '' && listData !== null && activeSessionId === '' && (
              <EmptyState
                title={sessionFilter !== '' ? `没有匹配「${sessionFilter}」的会话` : '暂无可观测的会话'}
                description={sessionFilter !== '' ? '换个关键词，或清空筛选框。' : '隔离环境或当前 Profile 还没有非空白会话；先发起一次会话或切换读取路径。'}
              />
            )}
            {readyDetail === null && !detailBusy && detailError === '' && listData !== null && activeSessionId !== '' && (
              <EmptyState title="未读取到会话详情" description="请点击「刷新」重试，或选择其他会话。" />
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
              {readyDetail !== null && <SkillsPane data={readyDetail.skills} cwd={meta?.cwd ?? summary?.cwd} active={section === 'skills'} />}
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}

export default SessionObservePage
