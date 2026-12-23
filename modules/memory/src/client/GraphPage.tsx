/**
 * 驾驶舱「Horon 图谱」页（`cockpit.page` key `horon-graph`，order 22，标签「Horon 图谱」）。
 *
 * 搬自旧包 `packages/dsh-horon/client.js` 的 `GraphPage`（组件导出名同 `GraphPage`，
 * 对应块 `client.GraphPage.js`）。拆件：数据/布局在 `graph/data.ts`，派生计算在
 * `graph/select.ts`，过滤条/图例/详情在 `graph/view.tsx`，画布在 `graph/canvas.tsx`——
 * 这里只留状态、请求、三个 memo 与整页拼装。
 *
 * 行为逐条保留：首屏 `GET /dsh-horon/_dsh/graph`（失败显示「读取图谱失败：{message}」+ 重试，
 * 加载中显示「正在读取图谱…」）；搜索/Tag/角色过滤与「显示 Tag 连线」；点节点选中并显示详情，
 * 悬浮高亮；详情里「读取正文」走 `POST /maintenance/run {command:'read_concept'}`；
 * 「刷新」按钮重拉。K13 基线按 `.dshhw-graph-page` 找它 —— 两个返回分支的根类名都是
 * `dshhw-page dshhw-graph-page dsh-ds`（冻结面）。
 */
import { createElement as h, useEffect, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import type { HoronKit } from './kit/types.ts'
import { buildGraphCanvas } from './graph/canvas.tsx'
import { buildGraphLayout, normalizeGraph } from './graph/data.ts'
import type { GraphData, GraphLayout, PlacedNode } from './graph/data.ts'
import {
  buildGraphLabels,
  buildLabelCandidates,
  computeGraphStats,
  computeQueryTokens,
  computeTagCounts,
  computeVisibleIds,
} from './graph/select.ts'
import { buildGraphDetail, buildGraphFilters, buildGraphLegend } from './graph/view.tsx'
import type { GraphReadState } from './graph/view.tsx'

/** 本页面块自己的套件桥（字面量键，不 import 入口的值，避免拆出无 React 的公共块）。 */
function kit(): HoronKit {
  const candidate = (globalThis as unknown as Record<string, unknown>).__dshMemoryKit
  if (candidate === undefined || candidate === null) {
    throw new Error('[memory] 页面块拿到套件之前入口还没装好（__dshMemoryKit 缺失）')
  }
  return candidate as HoronKit
}

/** 驾驶舱「Horon 图谱」页。 */
export function GraphPage(): ReactElement {
  const { t, api, Field, MaintenanceResult, maintenanceRun } = kit()
  const [data, setData] = useState<GraphData | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | undefined>(undefined)
  const [reloadKey, setReloadKey] = useState(0)
  const [query, setQuery] = useState('')
  const [tagFilter, setTagFilter] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [showTagLinks, setShowTagLinks] = useState(true)
  const [selectedId, setSelectedId] = useState<number | undefined>(undefined)
  const [hoveredId, setHoveredId] = useState<number | undefined>(undefined)
  const [readState, setReadState] = useState<GraphReadState | undefined>(undefined)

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

  const selected =
    data === undefined || selectedId === undefined
      ? undefined
      : data.nodes.find((node) => node.id === selectedId)

  const refresh = (): void => {
    if (!loading) setReloadKey((current) => current + 1)
  }

  const selectNode = (id: number): void => {
    setSelectedId(id)
    setReadState(undefined)
  }

  const readBody = (): void => {
    if (selected === undefined) return
    const nodeId = selected.id
    setReadState({ id: nodeId, loading: true, result: undefined, error: undefined })
    maintenanceRun('read_concept', [String(nodeId)])
      .then((payload) => {
        setReadState((current) =>
          current?.id === nodeId
            ? { id: nodeId, loading: false, result: payload, error: undefined }
            : current,
        )
      })
      .catch((caught: unknown) => {
        setReadState((current) =>
          current?.id === nodeId
            ? {
                id: nodeId,
                loading: false,
                result: undefined,
                error: String((caught as { message?: string })?.message ?? caught),
              }
            : current,
        )
      })
  }

  if (data === undefined) {
    return h(
      'div',
      { className: 'dshhw-page dshhw-graph-page dsh-ds', 'data-harness-page': 'memory:horon-graph' },
      h('h3', null, t('graphTitle')),
      loading
        ? h('div', { className: 'dshhw-note' }, t('graphLoading'))
        : h(
            'div',
            null,
            h('div', { className: 'dshhw-error' }, t('graphError', { message: error ?? '' })),
            h(
              'div',
              { className: 'dshhw-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'ds-btn ds-btn--primary',
                  disabled: loading,
                  onClick: refresh,
                },
                t('graphRetry'),
              ),
            ),
          ),
    )
  }

  // `data !== undefined` 时 `layout` 一定已由同一个 memo 算出来（旧包也是这个不变式）。
  const layer = layout as GraphLayout
  const placedById = layer.byId
  const focusId = hoveredId !== undefined && visibleIds.has(hoveredId) ? hoveredId : selectedId
  const visibleNodes: PlacedNode[] = layer.nodes.filter((node) => visibleIds.has(node.id))
  const visibleLinks = layer.links.filter((link) => {
    if (link.kind === 'tag' && !showTagLinks) return false
    return visibleIds.has(link.source) && visibleIds.has(link.target)
  })

  const hasQuery = queryTokens.length > 0
  const labelCandidates = buildLabelCandidates(visibleNodes, layer, focusId, selectedId, hasQuery)
  const labels = buildGraphLabels(labelCandidates, hasQuery)

  const canvas = buildGraphCanvas({
    t,
    dataNodeCount: data.nodes.length,
    visibleNodes,
    visibleLinks,
    placedById,
    labels,
    focusId,
    selectedId,
    selectNode,
    setHoveredId,
  })
  const filterBar = buildGraphFilters({
    t,
    Field,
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
  const detail = buildGraphDetail({
    t,
    selected,
    readState,
    MaintenanceResult,
    readBody,
    closeDetail: () => {
      setSelectedId(undefined)
      setReadState(undefined)
    },
  })

  return h(
    'div',
    { className: 'dshhw-page dshhw-graph-page dsh-ds', 'data-harness-page': 'memory:horon-graph' },
    h(
      'div',
      { className: 'dshhw-graph-head' },
      h(
        'div',
        null,
        h('h3', null, t('graphTitle')),
        h('div', { className: 'dshhw-note' }, t('graphNote')),
      ),
      h(
        'div',
        { className: 'dshhw-actions' },
        h(
          'button',
          { type: 'button', className: 'ds-btn', disabled: loading, onClick: refresh },
          loading ? t('graphRefreshing') : t('graphRefresh'),
        ),
      ),
    ),
    error === undefined
      ? null
      : h('div', { className: 'dshhw-error' }, t('graphError', { message: error })),
    h(
      'div',
      { className: 'dshhw-graph' },
      filterBar,
      h(
        'div',
        { className: detail === null ? 'dshhw-graph-body' : 'dshhw-graph-body has-detail' },
        canvas,
        detail,
      ),
      legend,
      visibleNodes.length === data.nodes.length
        ? null
        : h(
            'div',
            { className: 'dshhw-hint' },
            t('graphVisible', { shown: visibleNodes.length, total: data.nodes.length }),
          ),
    ),
    detail === null ? h('div', { className: 'dshhw-note' }, t('graphDetailHint')) : null,
  )
}
