/**
 * 驾驶舱「审核」页（`cockpit.page` key `horon-review`，order 31，标签「审核」）。
 *
 * 搬自旧控制台 `packages/dsh-horon/web/review-view.js`（旧控制台顶栏模式「审核」）：
 *  - 首屏 `GET /dsh-horon/api/reviews`；列表标题「待审修改（N）」、「刷新」按钮；
 *  - 每条快照一张卡：概念名、角色徽标、「新增节点」/「删除节点」徽标、时间、字段差异
 *    （`修改前` / `修改后`，空值显示「（空）」）、「同意」/「回滚」按钮；
 *  - 点「同意」/「回滚」：按钮禁用 + 备注「处理中…」，成功后备注 `message ?? 已完成` 并
 *    重拉列表（旧视图的 `onChanged` + `refresh`），失败备注错误消息并恢复按钮；
 *  - 列表为空显示「没有待审修改。」；读取失败显示「读取失败：{message}」。
 *  - 旧 `web/api.js` 的 `audit()` 在旧视图里没有 UI，这里做成页头「审计」按钮（POST
 *    `/dsh-horon/api/audit`，结果显示在 `<pre>` 里，失败显示「审计失败：{message}」）。
 *  - 旧视图点概念名会跳到同页的「解剖」视图；驾驶舱里两页独立，概念名只展示（到「解剖」
 *    页按名称 / ID 查）。
 *  - K13 选择器：`.dshhw-page:has(h3:text-is("审核"))`；根元素带 `data-harness-page`。
 */
import { createElement as h, useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import type { HoronKit, ReviewChange, ReviewItem, ReviewResult, Translate } from './kit/types.ts'

/** 本页面块自己的套件桥（字面量键，不 import 入口的值，避免拆出无 React 的公共块）。 */
function kit(): HoronKit {
  const candidate = (globalThis as unknown as Record<string, unknown>).__dshMemoryKit
  if (candidate === undefined || candidate === null) {
    throw new Error('[memory] 页面块拿到套件之前入口还没装好（__dshMemoryKit 缺失）')
  }
  return candidate as HoronKit
}

/** 角色 → 文案 key（旧 `review-view.js` 的 `ROLE_TEXT`）。 */
const ROLE_KEYS: Record<string, string> = {
  plain: 'reviewRolePlain',
  sensor: 'reviewRoleSensor',
  logic: 'reviewRoleLogic',
  guard: 'reviewRoleGuard',
}

/** 字段 → 文案 key（旧 `review-view.js` 的 `FIELD_TEXT`）。 */
const FIELD_KEYS: Record<string, string> = {
  content: 'reviewFieldContent',
  when_to_read: 'reviewFieldWhenToRead',
}

/** 一条备注的三种语气（旧 `.review-note` / `.review-note.ok` / `.review-note.error`）。 */
interface ReviewNote {
  readonly tone: 'pending' | 'ok' | 'error'
  readonly text: string
}

/** 页头「审计」的状态。 */
interface AuditState {
  readonly status: 'idle' | 'running' | 'ok' | 'error'
  readonly text?: string
}

/** 把 `audit` 的返回转成可显示文本（`report` 字符串优先，否则 JSON）。 */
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

/** 错误对象 → 文案（旧视图 `error?.message ?? String(error)`）。 */
function messageOf(caught: unknown): string {
  const message = (caught as { message?: unknown } | null | undefined)?.message
  return message === undefined || message === null ? String(caught) : String(message)
}

/** 字段值块：空值显示「（空）」，否则 `<pre>`（旧 `textBlock`）。 */
function textBlock(label: string, value: unknown, t: Translate): ReactElement {
  const empty = value === null || value === undefined
  return h(
    'div',
    { className: 'dshhw-diff-block' },
    h('div', { className: 'dshhw-diff-label' }, label),
    empty
      ? h('div', { className: 'dshhw-muted' }, t('reviewEmptyValue'))
      : h('pre', { className: 'dshhw-diff-text' }, String(value)),
  )
}

/** 一条快照的差异块（旧 `reviewCard` 里的 `item.changes.map(...)`）。 */
function diffBlock(change: ReviewChange, index: number, t: Translate): ReactElement {
  const field = change.field
  const fieldText =
    field === undefined
      ? ''
      : FIELD_KEYS[field] === undefined
        ? field
        : t(FIELD_KEYS[field] as string)
  return h(
    'div',
    { className: 'dshhw-diff', key: `${String(field ?? 'change')}-${String(index)}` },
    h('div', { className: 'dshhw-diff-field' }, fieldText),
    textBlock(t('reviewBefore'), change.original_value, t),
    textBlock(t('reviewAfter'), change.current_value, t),
    change.created_at ? h('div', { className: 'dshhw-review-time' }, change.created_at) : null,
  )
}

/** 一条待审快照的卡片（旧 `reviewCard`）。 */
function ReviewCard(props: {
  readonly item: ReviewItem
  readonly t: Translate
  readonly consoleApi: HoronKit['consoleApi']
  readonly onChanged: () => void
}): ReactElement {
  const { item, t, consoleApi, onChanged } = props
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<ReviewNote | undefined>(undefined)

  const run = async (action: () => Promise<ReviewResult>): Promise<void> => {
    setBusy(true)
    setNote({ tone: 'pending', text: t('reviewWorking') })
    try {
      const result = await action()
      setNote({ tone: 'ok', text: result?.message ?? t('reviewDone') })
      onChanged()
    } catch (caught) {
      setNote({ tone: 'error', text: messageOf(caught) })
    }
    setBusy(false)
  }

  const role = item.role
  const roleText =
    role === undefined || role === null
      ? undefined
      : ROLE_KEYS[role] === undefined
        ? role
        : t(ROLE_KEYS[role] as string)
  const noteClass =
    note === undefined || note.tone === 'pending'
      ? 'dshhw-review-note'
      : `dshhw-review-note dshhw-review-note--${note.tone}`

  return h(
    'article',
    { className: 'ds-card dshhw-review-item' },
    h(
      'header',
      { className: 'dshhw-review-head' },
      h('span', { className: 'dshhw-review-name' }, item.concept_name ?? `#${String(item.concept_id)}`),
      item.role ? h('span', { className: 'ds-badge' }, roleText) : null,
      item.is_creation ? h('span', { className: 'ds-badge ds-badge--ok' }, t('reviewNewNode')) : null,
      item.is_deleted ? h('span', { className: 'ds-badge ds-badge--danger' }, t('reviewDeletedNode')) : null,
      item.created_at ? h('span', { className: 'dshhw-review-time' }, item.created_at) : null,
    ),
    (item.changes ?? []).map((change, index) => diffBlock(change, index, t)),
    h(
      'div',
      { className: 'dshhw-review-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn ds-btn--primary',
          disabled: busy,
          onClick: () => {
            void run(() => consoleApi.approve(item.concept_id))
          },
        },
        t('reviewApprove'),
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn',
          disabled: busy,
          onClick: () => {
            void run(() => consoleApi.rollback(item.concept_id))
          },
        },
        t('reviewRollback'),
      ),
      note === undefined ? null : h('span', { className: noteClass }, note.text),
    ),
  )
}

/** 驾驶舱「审核」页。 */
export function ReviewPage(): ReactElement {
  const { t, consoleApi } = kit()
  const [items, setItems] = useState<ReviewItem[] | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [reloadKey, setReloadKey] = useState(0)
  const [audit, setAudit] = useState<AuditState>({ status: 'idle' })

  useEffect(() => {
    let cancelled = false
    setError(undefined)
    consoleApi
      .reviews()
      .then((payload) => {
        if (cancelled) return
        setItems(Array.isArray(payload) ? payload : [])
      })
      .catch((caught: unknown) => {
        if (cancelled) return
        setItems(undefined)
        setError(messageOf(caught))
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  const refresh = (): void => {
    setReloadKey((key) => key + 1)
  }

  const runAudit = async (): Promise<void> => {
    setAudit({ status: 'running' })
    try {
      const result = await consoleApi.audit()
      setAudit({ status: 'ok', text: auditText(result) })
    } catch (caught) {
      setAudit({ status: 'error', text: messageOf(caught) })
    }
  }

  const list = items ?? []
  const content = (() => {
    if (error !== undefined) {
      return h(
        'div',
        { className: 'dshhw-placeholder dshhw-placeholder-error' },
        t('reviewLoadFailed', { message: error }),
      )
    }
    if (items === undefined) return h('div', { className: 'dshhw-placeholder' }, t('reviewLoading'))
    if (items.length === 0) return h('div', { className: 'dshhw-placeholder' }, t('reviewEmpty'))
    return h(
      'div',
      { className: 'dshhw-review-list' },
      items.map((item, index) =>
        h(ReviewCard, {
          key: `${String(item.concept_id ?? 'review')}-${String(index)}`,
          item,
          t,
          consoleApi,
          onChanged: refresh,
        }),
      ),
    )
  })()

  const auditBlock =
    audit.status === 'idle'
      ? null
      : h(
          'div',
          { className: 'dshhw-review-audit' },
          audit.status === 'error'
            ? h(
                'span',
                { className: 'dshhw-review-note dshhw-review-note--error' },
                t('reviewAuditFailed', { message: audit.text ?? '' }),
              )
            : audit.status === 'running'
              ? h('span', { className: 'dshhw-review-note' }, t('reviewAuditing'))
              : h('pre', { className: 'dshhw-pre' }, audit.text ?? ''),
        )

  return h(
    'div',
    { className: 'dshhw-page dshhw-review-page dsh-ds', 'data-harness-page': 'memory:horon-review' },
    h('h3', null, t('reviewTitle')),
    h(
      'div',
      { className: 'dshhw-review-top' },
      h('h2', { className: 'dshhw-review-heading' }, t('reviewHeading', { count: list.length })),
      h(
        'div',
        { className: 'dshhw-actions' },
        h(
          'button',
          { type: 'button', className: 'ds-btn', onClick: refresh },
          t('reviewRefresh'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'ds-btn',
            disabled: audit.status === 'running',
            onClick: () => {
              void runAudit()
            },
          },
          audit.status === 'running' ? t('reviewAuditing') : t('reviewAudit'),
        ),
      ),
    ),
    auditBlock,
    content,
  )
}
