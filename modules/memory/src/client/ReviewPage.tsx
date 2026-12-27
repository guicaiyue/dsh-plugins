import { Fragment, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Glyph } from './kit/icons.tsx'
import { Badge, Button, Card, EmptyState, Input, List, ListRow, Loading, StatusAlert, Text } from '@dsh-harness/ui-react'
import type { HoronKit, ReviewChange, ReviewItem, Translate } from './kit/types.ts'

function kit(): HoronKit {
  const candidate = (globalThis as unknown as Record<string, unknown>).__dshMemoryKit
  if (candidate === undefined || candidate === null) {
    throw new Error('[memory] 页面块拿到套件之前入口还没装好（__dshMemoryKit 缺失）')
  }
  return candidate as HoronKit
}

const ROLE_KEYS: Record<string, string> = {
  plain: 'reviewRolePlain',
  sensor: 'reviewRoleSensor',
  logic: 'reviewRoleLogic',
  guard: 'reviewRoleGuard',
}

const FIELD_KEYS: Record<string, string> = {
  content: 'reviewFieldContent',
  when_to_read: 'reviewFieldWhenToRead',
}

type ReviewAction = 'approve' | 'rollback'
type ReviewNote = { readonly tone: 'info' | 'ok' | 'danger'; readonly text: string }
type AuditState = { readonly status: 'idle' | 'running' | 'ok' | 'error'; readonly text?: string }

function auditText(result: unknown): string {
  if (typeof result === 'string') return result
  if (result !== null && typeof result === 'object') {
    const report = (result as { report?: unknown }).report
    if (typeof report === 'string') return report
  }
  try {
    return JSON.stringify(result, null, 2) ?? String(result)
  } catch {
    return String(result)
  }
}

function messageOf(caught: unknown): string {
  const message = (caught as { message?: unknown } | null | undefined)?.message
  return message === undefined || message === null ? String(caught) : String(message)
}

function reviewName(item: ReviewItem): string {
  return item.concept_name ?? `#${String(item.concept_id)}`
}

function reviewKey(item: ReviewItem): number | string {
  return item.concept_id ?? reviewName(item)
}

function ReviewTime({ value }: { value: string }) {
  const date = new Date(value)
  return <time className="dshhw-review-time" dateTime={value} title={value}>
    {Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    }) : value}
  </time>
}

function ReviewBadges({ item, t }: { readonly item: ReviewItem; readonly t: Translate }): ReactElement {
  const roleKey = item.role ? ROLE_KEYS[item.role] : undefined
  return (
    <span className="dshhw-review-badges">
      {item.role ? <Badge>{roleKey ? t(roleKey) : item.role}</Badge> : null}
      {item.is_creation ? <Badge tone="ok">{t('reviewNewNode')}</Badge> : null}
      {item.is_deleted ? <Badge tone="danger">{t('reviewDeletedNode')}</Badge> : null}
    </span>
  )
}

/** 保留原文，标出首尾相同部分之间的变更范围。按码点比较以免拆开代理对。 */
function changeRange(value: string, other: string, kind: 'ins' | 'del') {
  if (value === other || !value) return value
  const chars = Array.from(value)
  const peer = Array.from(other)
  const length = Math.min(chars.length, peer.length)
  let start = 0
  let end = 0
  while (start < length && chars[start] === peer[start]) start++
  while (end < length - start && chars[chars.length - end - 1] === peer[peer.length - end - 1]) end++
  const stop = chars.length - end
  if (stop === start) return value
  const Mark = kind
  return <>{chars.slice(0, start).join('')}<Mark>{chars.slice(start, stop).join('')}</Mark>{chars.slice(stop).join('')}</>
}

/** 行数相同时逐行对照，避免把两处编辑之间的未改段落也染色。 */
function changedText(text: string, other: string, kind: 'ins' | 'del') {
  const lines = text.split('\n')
  const peer = other.split('\n')
  if (lines.length !== peer.length || lines.length === 1) return changeRange(text, other, kind)
  return lines.map((line, i) => <Fragment key={i}>
    {i > 0 && '\n'}{changeRange(line, peer[i]!, kind)}
  </Fragment>)
}

function DiffValue({ label, value, other, kind, t }: {
  label: string; value: unknown; other: unknown; kind: 'ins' | 'del'; t: Translate
}): ReactElement {
  return (
    <div className="dshhw-diff-block" data-kind={kind}>
      <div className="dshhw-diff-label">{label}</div>
      {value === null || value === undefined
        ? <Text as="span" variant="caption" muted className="dshhw-muted">{t('reviewEmptyValue')}</Text>
        : <pre className="dshhw-diff-text">{changedText(String(value), String(other ?? ''), kind)}</pre>}
    </div>
  )
}

function ReviewDiff({ change, t }: { readonly change: ReviewChange; readonly t: Translate }): ReactElement {
  const fieldKey = change.field ? FIELD_KEYS[change.field] : undefined
  return (
    <div className="dshhw-diff">
      <div className="dshhw-diff-head">
        <h4 className="dshhw-diff-field">{fieldKey ? t(fieldKey) : change.field}</h4>
        {change.created_at ? <ReviewTime value={change.created_at} /> : null}
      </div>
      <div className="dshhw-diff-values" data-single={(change.original_value == null) !== (change.current_value == null)}>
        <DiffValue label={t('reviewBefore')} value={change.original_value} other={change.current_value} kind="del" t={t} />
        <DiffValue label={t('reviewAfter')} value={change.current_value} other={change.original_value} kind="ins" t={t} />
      </div>
    </div>
  )
}

export function ReviewPage({ initialId }: { readonly initialId?: number } = {}): ReactElement {
  const { t, consoleApi } = kit()
  const [items, setItems] = useState<ReviewItem[] | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [reloadKey, setReloadKey] = useState(0)
  const [loading, setLoading] = useState(true)
  const [selectedKey, setSelectedKey] = useState<number | string | undefined>(initialId)
  const [detailOpen, setDetailOpen] = useState(false)
  const [busy, setBusy] = useState<ReviewAction | undefined>(undefined)
  const [note, setNote] = useState<ReviewNote | undefined>(undefined)
  const [audit, setAudit] = useState<AuditState>({ status: 'idle' })
  const listPane = useRef<HTMLElement>(null)
  const listHeading = useRef<HTMLHeadingElement>(null)
  const detailHeading = useRef<HTMLHeadingElement>(null)
  const detailBody = useRef<HTMLDivElement>(null)
  const backButton = useRef<HTMLButtonElement>(null)
  const focusList = useRef(false)
  const initialSelection = useRef(initialId)
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const list = (items ?? []).filter(item => !term || reviewName(item).toLowerCase().includes(term)
    || String(item.concept_id).includes(term))
  const selected = list.find((item) => reviewKey(item) === selectedKey) ?? list[0]
  const currentKey = selected && reviewKey(selected)
  const hasChanges = selected?.changes?.some(change =>
    String(change.original_value ?? '') !== String(change.current_value ?? ''))
  const listLabel = t('reviewHeading', { count: list.length })

  useEffect(() => {
    let cancelled = false
    consoleApi.reviews().then((payload) => {
      if (cancelled) return
      const next = Array.isArray(payload) ? payload : []
      const initial = initialSelection.current
      initialSelection.current = undefined
      if (initial !== undefined && next.some((item) => item.concept_id === initial)) setDetailOpen(true)
      if (next.length === 0) setDetailOpen(false)
      setItems(next)
      setSelectedKey((key) => next.some((item) => reviewKey(item) === key) ? key : next[0] && reviewKey(next[0]))
    }).catch((caught: unknown) => {
      if (cancelled) return
      setItems(undefined)
      setDetailOpen(false)
      setError(messageOf(caught))
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [consoleApi, reloadKey])

  useEffect(() => {
    if (detailBody.current) detailBody.current.scrollTop = 0
    if (detailOpen) listPane.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
    if (detailOpen && backButton.current?.getClientRects().length) detailHeading.current?.focus()
  }, [currentKey, detailOpen])

  useEffect(() => {
    if (detailOpen || !focusList.current) return
    focusList.current = false
    const row = listPane.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    const target = row ?? listHeading.current
    target?.focus()
  }, [detailOpen])

  function locateChange() {
    const body = detailBody.current
    const mark = body?.querySelector('ins,del')
    if (!body || !mark) return
    body.scrollTop += mark.getBoundingClientRect().top - body.getBoundingClientRect().top - body.clientHeight / 3
  }

  function refresh(): void {
    setError(undefined)
    setLoading(true)
    setReloadKey((key) => key + 1)
  }

  async function review(action: ReviewAction): Promise<void> {
    if (busy || loading || selected?.concept_id === undefined) return
    setBusy(action)
    setNote({ tone: 'info', text: t('reviewWorking') })
    try {
      const result = await consoleApi[action](selected.concept_id)
      setNote({ tone: 'ok', text: result?.message ?? t('reviewDone') })
      refresh()
    } catch (caught) {
      setNote({ tone: 'danger', text: messageOf(caught) })
    } finally {
      setBusy(undefined)
    }
  }

  async function runAudit(): Promise<void> {
    setAudit({ status: 'running' })
    try {
      const result = await consoleApi.audit()
      setAudit({ status: 'ok', text: auditText(result) })
    } catch (caught) {
      setAudit({ status: 'error', text: messageOf(caught) })
    }
  }

  return (
    <div className="dshhw-page dshhw-review-page dsh-ds" data-harness-page="memory:horon-review">
      <header className="dshhw-review-top">
        <h3>{t('reviewTitle')}</h3>
        <Input type="search" aria-label={t('reviewSearch')} placeholder={t('reviewSearch')} value={query}
          disabled={busy !== undefined} onChange={event => {
            setQuery(event.target.value)
            setDetailOpen(false)
            setNote(undefined)
          }} />
        <div className="dshhw-actions">
          <Button variant="ghost" size="sm" onClick={refresh} title={t('reviewRefresh')} aria-label={t('reviewRefresh')}
            disabled={loading || busy !== undefined}><Glyph name="refresh" /></Button>
          <Button size="sm" icon={<Glyph name="audit" />} loading={audit.status === 'running'} onClick={() => { void runAudit() }}>
            {audit.status === 'running' ? t('reviewAuditing') : t('reviewAudit')}
          </Button>
        </div>
      </header>
      {audit.status === 'error'
        ? <StatusAlert tone="danger">{t('reviewAuditFailed', { message: audit.text ?? '' })}</StatusAlert>
        : audit.status === 'ok'
          ? <div className="dshhw-review-audit"><pre className="dshhw-pre" tabIndex={0}>{audit.text}</pre></div>
          : null}
      {note ? <StatusAlert tone={note.tone}>{note.text}</StatusAlert> : null}
      <div className="dshhw-review-layout" data-detail-open={detailOpen && !!selected}>
        <section className="dshhw-review-queue" ref={listPane} aria-busy={loading}>
          <h2 className="dshhw-review-heading" ref={listHeading} tabIndex={-1}>{listLabel}</h2>
          {error !== undefined
            ? <StatusAlert tone="danger">{t('reviewLoadFailed', { message: error })}</StatusAlert>
            : items === undefined
              ? <Loading>{t('reviewLoading')}</Loading>
              : list.length === 0
                ? <EmptyState title={t(items.length ? 'dissNoMatch' : 'reviewEmpty')} />
                : <div className="dshhw-review-list">
                    <List selectable label={listLabel}>
                      {list.map((item) => (
                        <ListRow
                          key={reviewKey(item)}
                          label={<span title={reviewName(item)}>{reviewName(item)}</span>}
                          description={item.is_creation || item.is_deleted || item.role !== 'plain'
                            ? <ReviewBadges item={item} t={t} />
                            : item.created_at ? <ReviewTime value={item.created_at} /> : undefined}
                          selected={reviewKey(item) === currentKey}
                          disabled={busy !== undefined}
                          onSelect={() => {
                            if (reviewKey(item) !== currentKey) setNote(undefined)
                            setSelectedKey(reviewKey(item))
                            setDetailOpen(true)
                          }}
                        />
                      ))}
                    </List>
                  </div>}
        </section>
        {selected ? (
          <section className="dshhw-review-detail">
            <Button
              className="dshhw-review-back"
              variant="ghost"
              ref={backButton}
              onClick={() => {
                focusList.current = true
                setDetailOpen(false)
              }}
            >
              {t('reviewBackToList')}
            </Button>
            <Card
              className="dshhw-review-item"
              header={
                <header className="dshhw-review-head">
                  <h2 className="dshhw-review-name" ref={detailHeading} tabIndex={-1}>{reviewName(selected)}</h2>
                  <div className="dshhw-review-meta">
                    <ReviewBadges item={selected} t={t} />
                    {selected.created_at && selected.created_at !== selected.changes?.[0]?.created_at ? <ReviewTime value={selected.created_at} /> : null}
                  </div>
                </header>
              }
            >
              <div
                className="dshhw-review-diffs"
                ref={detailBody}
                tabIndex={selected.changes?.length ? 0 : undefined}
              >
                {(selected.changes ?? []).map((change, index) => (
                  <ReviewDiff key={`${change.field ?? 'change'}-${index}`} change={change} t={t} />
                ))}
              </div>
              <div className="dshhw-review-actions">
                {hasChanges && <Button className="dshhw-locate-change" size="sm" variant="ghost"
                  onClick={locateChange}>{t('reviewLocate')}</Button>}
                <Button
                  icon={<Glyph name="check" />} variant="primary"
                  loading={busy === 'approve'}
                  disabled={loading || busy !== undefined || selected.concept_id === undefined}
                  onClick={() => { void review('approve') }}
                >
                  {t('reviewApprove')}
                </Button>
                <Button
                  icon={<Glyph name="rollback" />} variant="danger"
                  loading={busy === 'rollback'}
                  disabled={loading || busy !== undefined || selected.concept_id === undefined}
                  onClick={() => { void review('rollback') }}
                >
                  {t('reviewRollback')}
                </Button>
              </div>
            </Card>
          </section>
        ) : null}
      </div>
    </div>
  )
}
