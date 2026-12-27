/** Horon 图谱页负责请求、筛选和详情。分组和交互画布在 graph/ 中按需加载。 */
import { createElement as h, useEffect, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { Button, Loading, StatusAlert, Text } from '@dsh-harness/ui-react'
import type { HoronKit } from './kit/types.ts'
import { GraphCanvas } from './graph/canvas.tsx'
import { buildGraphLayout, normalizeGraph } from './graph/data.ts'
import type { GraphData } from './graph/data.ts'
import {
  computeGraphStats,
  computeQueryTokens,
  computeTagCounts,
  computeVisibleIds,
} from './graph/select.ts'
import { GraphDetail, buildGraphFilters, buildGraphLegend } from './graph/view.tsx'
import { Glyph } from './kit/icons.tsx'

/** 本页面块自己的套件桥（字面量键，不 import 入口的值，避免拆出无 React 的公共块）。 */
function kit(): HoronKit {
  const candidate = (globalThis as unknown as Record<string, unknown>).__dshMemoryKit
  if (candidate === undefined || candidate === null) {
    throw new Error('[memory] 页面块拿到套件之前入口还没装好（__dshMemoryKit 缺失）')
  }
  return candidate as HoronKit
}

/** 驾驶舱「Horon 图谱」页。 */
export function GraphPage({ initialId, onInspect }: {
  initialId?: number | undefined
  onInspect?: (id: number) => void
} = {}): ReactElement {
  const { t, api, consoleApi } = kit()
  const [data, setData] = useState<GraphData | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | undefined>(undefined)
  const [reloadKey, setReloadKey] = useState(0)
  const [query, setQuery] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [showTagLinks, setShowTagLinks] = useState(true)
  const [selectedId, setSelectedId] = useState<number | undefined>(initialId)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(undefined)
    api<unknown>('/graph')
      .then((payload) => {
        if (cancelled) return
        setData(normalizeGraph(payload))
        setLoading(false)
      })
      .catch((caught: unknown) => {
        if (cancelled) return
        setError(String((caught as { message?: string })?.message ?? caught))
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  useEffect(() => {
    if (selectedId === undefined || data === undefined) return
    if (!data.nodes.some((node) => node.id === selectedId)) setSelectedId(undefined)
  }, [data, selectedId])

  useEffect(() => {
    if (tagFilter === '' || data === undefined) return
    if (!data.nodes.some((node) => node.tags.includes(tagFilter))) setTagFilter('')
  }, [data, tagFilter])

  const layout = useMemo(
    () => (data === undefined ? undefined : buildGraphLayout(data)),
    [data],
  )
  const tagCounts = useMemo(() => computeTagCounts(data), [data])
  const stats = useMemo(() => computeGraphStats(data), [data])
  const queryTokens = useMemo(() => computeQueryTokens(query), [query])
  const visibleIds = useMemo(
    () => computeVisibleIds(data, roleFilter, tagFilter, queryTokens),
    [data, roleFilter, tagFilter, queryTokens],
  )

  const visible = useMemo(() => ({
    nodes: layout?.nodes.filter(node => visibleIds.has(node.id)) ?? [],
    links: layout?.links.filter(link => visibleIds.has(link.source) && visibleIds.has(link.target)) ?? [],
  }), [layout, visibleIds])

  const selected =
    data === undefined || selectedId === undefined || !visibleIds.has(selectedId)
      ? undefined
      : data.nodes.find((node) => node.id === selectedId)

  const refresh = (): void => {
    if (!loading) setReloadKey((current) => current + 1)
  }

  if (data === undefined) {
    return h(
      'div',
      { className: 'dshhw-page dshhw-graph-page dsh-ds', 'data-harness-page': 'memory:horon-graph' },
      h('h3', null, t('graphTitle')),
      loading
        ? h(Loading, null, t('graphLoading'))
        : h(
            'div',
            null,
            h(StatusAlert, { tone: 'danger' }, t('graphError', { message: error ?? '' })),
            h(
              'div',
              { className: 'dshhw-actions' },
              h(
                Button,
                {
                  variant: 'primary',
                  disabled: loading,
                  onClick: refresh,
                },
                t('graphRetry'),
              ),
            ),
          ),
    )
  }

  const canvas = h(GraphCanvas, {
    t,
    dataNodeCount: data.nodes.length,
    graph: visible,
    showTagLinks,
    selectedId,
    selectNode: setSelectedId,
  })
  const filterBar = buildGraphFilters({
    t,
    query,
    setQuery,
    tagFilter,
    setTagFilter,
    tagCounts,
    roleFilter,
    setRoleFilter,
    showTagLinks,
    setShowTagLinks,
  })
  const legend = buildGraphLegend(stats, t)
  const detail = selected ? h(GraphDetail, {
    key: selected.id,
    t,
    selected,
    consoleApi,
    onInspect,
    closeDetail: () => setSelectedId(undefined),
  }) : null

  return h(
    'div',
    { className: 'dshhw-page dshhw-graph-page dsh-ds', 'data-harness-page': 'memory:horon-graph' },
    h(
      'div',
      { className: 'dshhw-graph-head' },
      h('h3', null, t('graphTitle')),
      filterBar,
      h(
        'div',
        { className: 'dshhw-actions' },
        h(
          Button,
          { size: 'sm', variant: 'ghost', loading, onClick: refresh, title: t('graphRefresh'),
            'aria-label': loading ? t('graphRefreshing') : t('graphRefresh') },
          h(Glyph, { name: 'refresh' }),
        ),
      ),
    ),
    error === undefined
      ? null
      : h(StatusAlert, { tone: 'danger' }, t('graphError', { message: error })),
    h(
      'div',
      { className: 'dshhw-graph' },
      h(
        'div',
        { className: detail === null ? 'dshhw-graph-body' : 'dshhw-graph-body has-detail' },
        canvas,
        detail,
      ),
      h('div', { className: 'dshhw-graph-footer' },
        legend,
        detail === null && h(Text, { as: 'div', variant: 'caption', muted: true }, t('graphDetailHint')),
      ),
      visible.nodes.length === data.nodes.length
        ? null
        : h(
            Text,
            { as: 'div', variant: 'caption', muted: true },
            t('graphVisible', { shown: visible.nodes.length, total: data.nodes.length }),
          ),
    ),
  )
}
