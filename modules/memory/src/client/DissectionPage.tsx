/**
 * 驾驶舱「解剖」页（`cockpit.page` key `horon-dissection`，order 32，标签「解剖」）。
 *
 * 搬自旧控制台 `packages/dsh-horon/web/dissection-view.js` + `app.js` 的搜索 / 会话口径：
 *  - 首屏 `GET /dsh-horon/api/sessions` 填「会话」下拉（失败退回离线 `devonly` 并提示
 *    「读取会话列表失败：{message}」）；会话随 `session_id` 传给 `neighborhood`；
 *  - 搜索框（旧顶栏搜索）：输入后 250ms 防抖调 `GET /dsh-horon/api/concepts/search?q=`，
 *    最多列出 12 条 `concept_name ?? name` + `matches[0].snippet`；没有匹配显示
 *    「没有匹配的概念」，失败显示「搜索失败：{message}」；Enter 打开第一条，Escape 清空；
 *  - 点搜索结果或填「概念 ID」后点「解剖」→ `GET /dsh-horon/api/neighborhood/{id}`，
 *    加载中显示「正在读取概念…」，失败显示「读取失败：{message}」，成功渲染详情
 *    （`dissection/detail.tsx`，搬自旧 `render`）；点 `← 图谱` 回到选择态；
 *  - 详情里的邻居 / 相关条目再点仍走 `neighborhood`（旧 `openNode` 的 `show(id, session)`）。
 *  - K13 选择器：`.dshhw-page:has(h3:text-is("解剖"))`；根元素带 `data-harness-page`。
 */
import { createElement as h, useEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type {
  HoronKit,
  Neighborhood,
  SearchItem,
  SessionItem,
} from './kit/types.ts'
import { DissectionDetail } from './dissection/detail.tsx'

/** 本页面块自己的套件桥（字面量键，不 import 入口的值，避免拆出无 React 的公共块）。 */
function kit(): HoronKit {
  const candidate = (globalThis as unknown as Record<string, unknown>).__dshMemoryKit
  if (candidate === undefined || candidate === null) {
    throw new Error('[memory] 页面块拿到套件之前入口还没装好（__dshMemoryKit 缺失）')
  }
  return candidate as HoronKit
}

/** 错误对象 → 文案（旧 `error?.message ?? String(error)`）。 */
function messageOf(caught: unknown): string {
  const message = (caught as { message?: unknown } | null | undefined)?.message
  return message === undefined || message === null ? String(caught) : String(message)
}

/** 驾驶舱「解剖」页。 */
export function DissectionPage(): ReactElement {
  const { t, Field, consoleApi } = kit()
  const [sessions, setSessions] = useState<SessionItem[] | undefined>(undefined)
  const [session, setSession] = useState('')
  const [sessionError, setSessionError] = useState<string | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchItem[] | undefined>(undefined)
  const [searchError, setSearchError] = useState<string | undefined>(undefined)
  const [idInput, setIdInput] = useState('')
  const [focalId, setFocalId] = useState<number | string | undefined>(undefined)
  const [nb, setNb] = useState<Neighborhood | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const ticket = useRef(0)

  useEffect(() => {
    let cancelled = false
    consoleApi
      .sessions()
      .then((payload) => {
        if (cancelled) return
        const list = Array.isArray(payload) ? payload : []
        setSessions(list.length > 0 ? list : [{ session_id: 'devonly' }])
        setSession((current) => {
          if (list.some((item) => item.session_id === current)) return current
          return list[0]?.session_id ?? 'devonly'
        })
      })
      .catch((caught: unknown) => {
        if (cancelled) return
        setSessions([{ session_id: 'devonly' }])
        setSession('devonly')
        setSessionError(messageOf(caught))
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const q = query.trim()
    if (q === '') {
      setResults(undefined)
      setSearchError(undefined)
      return undefined
    }
    let cancelled = false
    const timer = setTimeout(() => {
      consoleApi
        .search(q)
        .then((payload) => {
          if (cancelled) return
          setResults(Array.isArray(payload) ? payload : [])
          setSearchError(undefined)
        })
        .catch((caught: unknown) => {
          if (cancelled) return
          setResults(undefined)
          setSearchError(messageOf(caught))
        })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  const show = async (id: number | string, nextSession: string): Promise<void> => {
    const current = ticket.current + 1
    ticket.current = current
    setFocalId(id)
    setLoading(true)
    setError(undefined)
    setNb(undefined)
    try {
      const payload = await consoleApi.neighborhood(id, nextSession)
      if (ticket.current !== current) return
      setNb(payload ?? {})
      setLoading(false)
    } catch (caught) {
      if (ticket.current !== current) return
      setError(messageOf(caught))
      setLoading(false)
    }
  }

  const openConcept = (id: number | string | undefined, nextSession?: string): void => {
    if (id === undefined) return
    setQuery('')
    setResults(undefined)
    setSearchError(undefined)
    void show(id, nextSession ?? session)
  }

  const openById = (): void => {
    const id = idInput.trim()
    if (id === '') return
    setQuery('')
    setResults(undefined)
    setSearchError(undefined)
    void show(id, session)
  }

  const changeSession = (next: string): void => {
    setSession(next)
    if (focalId !== undefined) void show(focalId, next)
  }

  const back = (): void => {
    ticket.current += 1
    setFocalId(undefined)
    setNb(undefined)
    setError(undefined)
    setLoading(false)
  }

  const sessionOptions: readonly SessionItem[] =
    sessions !== undefined && sessions.length > 0 ? sessions : [{ session_id: 'devonly' }]
  const sessionValue = session === '' ? (sessionOptions[0]?.session_id ?? 'devonly') : session
  const sessionLabel = (item: SessionItem): string =>
    item.session_id === 'devonly' || item.session_id === undefined
      ? t('dissSessionOffline')
      : item.session_id

  const searchField = h(
    Field,
    { label: t('dissSearch') },
    h('input', {
      className: 'dshhw-input',
      type: 'search',
      value: query,
      placeholder: t('dissSearchPlaceholder'),
      'aria-label': t('dissSearch'),
      spellCheck: false,
      onChange: (event: { target: { value: string } }) => {
        setQuery(event.target.value)
      },
      onKeyDown: (event: { key?: string; preventDefault?: () => void }) => {
        if (event.key === 'Escape') {
          setQuery('')
          setResults(undefined)
          setSearchError(undefined)
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault?.()
          const first = results?.[0]
          if (first !== undefined) openConcept(first.concept_id ?? first.id)
        }
      },
    }),
  )

  const sessionField = h(
    Field,
    { label: t('dissSession') },
    h(
      'select',
      {
        className: 'dshhw-input',
        'aria-label': t('dissSession'),
        value: sessionValue,
        onChange: (event: { target: { value: string } }) => {
          changeSession(event.target.value)
        },
      },
      sessionOptions.map((item, index) =>
        h(
          'option',
          { key: `${item.session_id ?? 'session'}-${String(index)}`, value: item.session_id ?? 'devonly' },
          sessionLabel(item),
        ),
      ),
    ),
  )

  const idField = h(
    Field,
    { label: t('dissConceptId') },
    h('input', {
      className: 'dshhw-input',
      type: 'text',
      value: idInput,
      placeholder: t('dissConceptIdPlaceholder'),
      spellCheck: false,
      onChange: (event: { target: { value: string } }) => {
        setIdInput(event.target.value)
      },
      onKeyDown: (event: { key?: string; preventDefault?: () => void }) => {
        if (event.key === 'Enter') {
          event.preventDefault?.()
          openById()
        }
      },
    }),
  )

  const searchBlock = (() => {
    if (searchError !== undefined) {
      return h(
        'div',
        { className: 'dshhw-search-empty dshhw-search-empty--error' },
        t('dissSearchFailed', { message: searchError }),
      )
    }
    if (results === undefined) return null
    if (results.length === 0) {
      return h('div', { className: 'dshhw-search-empty' }, t('dissNoMatch'))
    }
    return h(
      'div',
      { className: 'ds-menu dshhw-search-results' },
      results.slice(0, 12).map((item, index) => {
        const id = item.concept_id ?? item.id
        const first = item.matches?.[0]
        return h(
          'button',
          {
            key: `search-${String(id ?? index)}-${String(index)}`,
            type: 'button',
            className: 'ds-menu__item dshhw-search-item',
            onClick: () => {
              openConcept(id)
            },
          },
          h(
            'span',
            { className: 'dshhw-search-body' },
            h('span', { className: 'ds-list__text' }, item.concept_name ?? item.name ?? `#${String(id ?? '')}`),
            first?.snippet
              ? h(
                  'span',
                  { className: 'ds-text ds-text--caption ds-text--muted ds-text--truncate' },
                  first.snippet,
                )
              : null,
          ),
        )
      }),
    )
  })()

  const content = (() => {
    if (focalId === undefined) {
      return h('div', { className: 'dshhw-placeholder' }, t('dissHint'))
    }
    if (loading) return h('div', { className: 'dshhw-placeholder' }, t('dissLoading'))
    if (error !== undefined) {
      return h(
        'div',
        { className: 'dshhw-placeholder dshhw-placeholder-error' },
        t('dissLoadFailed', { message: error }),
      )
    }
    if (nb === undefined) return h('div', { className: 'dshhw-placeholder' }, t('dissLoading'))
    return h(DissectionDetail, {
      nb,
      t,
      onOpen: (id: number | string | undefined) => {
        openConcept(id, session)
      },
      onBack: back,
    })
  })()

  return h(
    'div',
    {
      className: 'dshhw-page dshhw-dissection-page dsh-ds',
      'data-harness-page': 'memory:horon-dissection',
    },
    h('h3', null, t('dissTitle')),
    sessionError === undefined
      ? null
      : h('div', { className: 'dshhw-warn' }, t('dissSessionFailed', { message: sessionError })),
    h(
      'div',
      { className: 'dshhw-dissection-filters' },
      searchField,
      sessionField,
      idField,
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn',
          disabled: idInput.trim() === '',
          onClick: openById,
        },
        t('dissDissect'),
      ),
    ),
    searchBlock,
    content,
  )
}
