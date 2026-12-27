/**
 * Horon 图谱页的三个视图片段（旧包 `client.js` 的 `GraphLegendIcon`、filterBar、`legend` 与
 * detail 段）。
 *
 * 这些都由 `GraphPage.tsx` 调用（共享块里的 React 组件）：页面负责状态和请求，
 * 这里只把元素树拼出来。迁移（DSG6 阶段 4）：过滤条走 ui-react `Field` + `Input` / `Select` /
 * `Checkbox`，详情面板走 `Card` + `Badge` + `Button` + `StatusAlert`；图例与 SVG 画布是本模块
 * 特有的绘图/统计视图，保留 `.dshhw-graph-*` 类与 SVG 结构（K13 / 测试 / 样式都认这套）。
 */
import { createElement as h, useEffect, useState } from 'react'
import type { Dispatch, ReactElement, SetStateAction } from 'react'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Field,
  Input,
  Select,
  StatusAlert,
  Collapsible,
  IconButton,
  Loading,
} from '@dsh-harness/ui-react'
import type { ConsoleApi, Translate } from '../kit/types.ts'
import { Glyph } from '../kit/icons.tsx'
import { ConceptBody } from '../kit/ConceptBody.tsx'
import { roleText } from '../dissection/model.ts'
import {
  GRAPH_ACTIVE_COLOR,
  GRAPH_ROLE_COLORS,
  GRAPH_ROLES,
  graphFormatBytes,
  graphRoleLabel,
} from './data.ts'
import type { GraphRole, RawGraphNode } from './data.ts'

/** 图例图标（旧包 `GraphLegendIcon`）：按角色画小图形，点亮态用强调色。 */
export function GraphLegendIcon({
  role,
  active,
}: {
  readonly role: GraphRole
  readonly active?: boolean | undefined
}): ReactElement {
  const color = active ? GRAPH_ACTIVE_COLOR : (GRAPH_ROLE_COLORS[role] ?? GRAPH_ROLE_COLORS.plain)
  if (role === 'sensor') {
    return h(
      'svg',
      { viewBox: '0 0 12 12', 'aria-hidden': true },
      h('circle', { cx: 6, cy: 6, r: 4.2, fill: 'none', stroke: color, strokeWidth: 1.6 }),
      h('circle', { cx: 6, cy: 6, r: 1.5, fill: color }),
    )
  }
  if (role === 'logic') {
    return h(
      'svg',
      { viewBox: '0 0 12 12', 'aria-hidden': true },
      h('path', { d: 'M6 1.2 10.8 6 6 10.8 1.2 6Z', fill: color }),
    )
  }
  if (role === 'guard') {
    return h(
      'svg',
      { viewBox: '0 0 12 12', 'aria-hidden': true },
      h('rect', { x: 2.2, y: 2.2, width: 7.6, height: 7.6, rx: 1, fill: color }),
    )
  }
  return h(
    'svg',
    { viewBox: '0 0 12 12', 'aria-hidden': true },
    h('circle', { cx: 6, cy: 6, r: 4, fill: color }),
  )
}

/** 页面统计数字（`stats.plain` 等，来自 GraphStats）。 */
export interface GraphStatValues {
  readonly nodes: number
  readonly links: number
  readonly plain: number
  readonly sensors: number
  readonly logic: number
  readonly guards: number
  readonly tags: number
  readonly lit: number
}

/** 统计图例条（旧包 `legend`）。 */
export function buildGraphLegend(stats: GraphStatValues, t: Translate): ReactElement {
  return h(
    'div',
    { className: 'dshhw-graph-legend' },
    h(
      'span',
      { className: 'dshhw-graph-legend-item' },
      h('strong', null, stats.nodes),
      ' ',
      t('graphStatsNodes'),
    ),
    h(
      'span',
      { className: 'dshhw-graph-legend-item' },
      h('strong', null, stats.links),
      ' ',
      t('graphStatsLinks'),
    ),
    h('span', { className: 'dshhw-graph-legend-sep' }),
    h(
      'span',
      { className: 'dshhw-graph-legend-item' },
      h(GraphLegendIcon, { role: 'plain' }),
      h('strong', null, stats.plain),
      ' ',
      t('graphStatsPlain'),
    ),
    h(
      'span',
      { className: 'dshhw-graph-legend-item' },
      h(GraphLegendIcon, { role: 'sensor' }),
      h('strong', null, stats.sensors),
      ' ',
      t('graphStatsSensors'),
    ),
    h(
      'span',
      { className: 'dshhw-graph-legend-item' },
      h(GraphLegendIcon, { role: 'logic' }),
      h('strong', null, stats.logic),
      ' ',
      t('graphStatsLogic'),
    ),
    h(
      'span',
      { className: 'dshhw-graph-legend-item' },
      h(GraphLegendIcon, { role: 'guard' }),
      h('strong', null, stats.guards),
      ' ',
      t('graphStatsGuards'),
    ),
    h('span', { className: 'dshhw-graph-legend-sep' }),
    h(
      'span',
      { className: 'dshhw-graph-legend-item' },
      h('strong', null, stats.tags),
      ' ',
      t('graphStatsTags'),
    ),
    h(
      'span',
      { className: 'dshhw-graph-legend-item' },
      h(GraphLegendIcon, { role: 'plain', active: true }),
      h('strong', null, stats.lit),
      ' ',
      t('graphStatsLit'),
    ),
  )
}

/** 过滤条的参数（页面状态 + setters）。 */
export interface GraphFilterArgs {
  readonly t: Translate
  readonly query: string
  readonly setQuery: Dispatch<SetStateAction<string>>
  readonly tagFilter: string
  readonly setTagFilter: Dispatch<SetStateAction<string>>
  readonly tagCounts: ReadonlyArray<readonly [string, number]>
  readonly roleFilter: string
  readonly setRoleFilter: Dispatch<SetStateAction<string>>
  readonly showTagLinks: boolean
  readonly setShowTagLinks: Dispatch<SetStateAction<boolean>>
}

/** 过滤条（旧包 `filterBar`：搜索 / Tag / 角色 / 「显示 Tag 连线」）。 */
export function buildGraphFilters(args: GraphFilterArgs): ReactElement {
  const {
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
  } = args
  return h(
    'div',
    { className: 'dshhw-graph-filters' },
    h(Field, {
      label: t('graphSearch'),
      children: h(Input, {
        value: query,
        placeholder: t('graphSearchPlaceholder'),
        spellCheck: false,
        onChange: (event: { target: { value: string } }) => setQuery(event.target.value),
      }),
    }),
    h(Field, {
      label: t('graphTag'),
      children: h(
        Select,
        {
          value: tagFilter,
          onChange: (event: { target: { value: string } }) => setTagFilter(event.target.value),
        },
        h('option', { value: '' }, t('graphTagAll')),
        tagCounts.map(([tag, members]) =>
          h('option', { key: tag, value: tag }, `${tag} (${members})`),
        ),
      ),
    }),
    h(Field, {
      label: t('graphRole'),
      children: h(
        Select,
        {
          value: roleFilter,
          onChange: (event: { target: { value: string } }) => setRoleFilter(event.target.value),
        },
        h('option', { value: '' }, t('graphRoleAll')),
        GRAPH_ROLES.map((role) => h('option', { key: role, value: role }, graphRoleLabel(role, t))),
      ),
    }),
    h(Checkbox, {
      checked: showTagLinks,
      onChange: setShowTagLinks,
      label: t('graphShowTagLinks'),
    }),
  )
}

/** 节点详情面板的参数。 */
export interface GraphDetailArgs {
  readonly t: Translate
  readonly selected: RawGraphNode
  readonly consoleApi: ConsoleApi
  readonly onInspect: ((id: number) => void) | undefined
  readonly closeDetail: () => void
}

/** 只读取选中节点。更换节点、关闭侧栏或刷新时撤销过期请求。 */
export function GraphDetail({ t, selected, consoleApi, onInspect, closeDetail }: GraphDetailArgs) {
  const [expanded, setExpanded] = useState(false)
  const [revision, setRevision] = useState(0)
  const [read, setRead] = useState<{ id: number; content?: string; error?: string }>()
  useEffect(() => {
    const abort = new AbortController()
    const id = selected.id
    setRead(undefined)
    void consoleApi.concept(id, abort.signal).then(detail => {
      if (abort.signal.aborted) return
      if (!detail || (detail.id !== undefined && detail.id !== id)) throw new Error(t('workspaceUnknown'))
      setRead({ id, content: typeof detail.content === 'string' && detail.content.trim()
        ? detail.content : t('dissNoContent') })
    }).catch((error: unknown) => {
      if (!abort.signal.aborted) setRead({ id, error: error instanceof Error ? error.message : String(error) })
    })
    return () => abort.abort()
  }, [consoleApi, selected, revision, t])
  const detailRows: ReactElement[] = [
    h('dt', { key: 'k-id' }, t('graphDetailId')),
    h('dd', { key: 'v-id' }, String(selected.id)),
    h('dt', { key: 'k-role' }, t('graphDetailRole')),
    h('dd', { key: 'v-role' }, graphRoleLabel(selected.role, t)),
    h('dt', { key: 'k-tags' }, t('graphDetailTags')),
    h(
      'dd',
      { key: 'v-tags' },
      selected.tags.length === 0
        ? t('graphDetailNone')
        : h(
            'div',
            { className: 'dshhw-graph-tags' },
            selected.tags.map((tag) => h(Badge, { key: tag, children: h('span', { className: 'dshhw-tag-name' }, tag) })),
          ),
    ),
    h('dt', { key: 'k-when' }, t('graphDetailWhenToRead')),
    h(
      'dd',
      { key: 'v-when' },
      selected.when_to_read ? String(selected.when_to_read) : t('graphDetailNone'),
    ),
    h('dt', { key: 'k-degree' }, t('graphDetailDegree')),
    h('dd', { key: 'v-degree' }, String(selected.degree)),
    h('dt', { key: 'k-size' }, t('graphDetailByteSize')),
    h(
      'dd',
      { key: 'v-size' },
      `${graphFormatBytes(selected.byte_size)} (${selected.byte_size} B)`,
    ),
    h('dt', { key: 'k-active' }, t('graphDetailActive')),
    h(
      'dd',
      { key: 'v-active' },
      selected.is_active ? t('graphDetailActiveYes') : t('graphDetailActiveNo'),
    ),
  ]
  if (selected.lifespan) {
    detailRows.push(
      h('dt', { key: 'k-lifespan' }, t('graphDetailLifespan')),
      h('dd', { key: 'v-lifespan' }, String(selected.lifespan)),
    )
  }
  if (selected.activation_type) {
    detailRows.push(
      h('dt', { key: 'k-activation' }, t('graphDetailActivation')),
      h('dd', { key: 'v-activation' }, String(selected.activation_type)),
    )
  }
  return <Card className="dshhw-graph-detail" header={
    <div className="dshhw-graph-detail-head">
      <h4>{selected.name}</h4>
      <IconButton size="sm" label={t('graphDetailClose')} icon={<Glyph name="close" />} onClick={closeDetail} />
    </div>
  }>
    <div className="dshhw-graph-summary">
      <Badge tone={selected.is_active ? 'ok' : 'neutral'}>{roleText(t, selected.role)}</Badge>
      <span>#{selected.id}</span>
      <span>{graphFormatBytes(selected.byte_size)}</span>
      {onInspect && <Button size="sm" variant="ghost" icon={<Glyph name="inspect" />}
        onClick={() => onInspect(selected.id)}>{t('workspaceDetail')}</Button>}
    </div>
    <div className="dshhw-graph-reader" tabIndex={0}>
      {read?.id !== selected.id ? <Loading>{t('graphReading')}</Loading>
        : read.error !== undefined ? <>
          <StatusAlert tone="danger">{t('graphReadFailed', { message: read.error })}</StatusAlert>
          <Button size="sm" onClick={() => setRevision(value => value + 1)}>{t('graphRetry')}</Button>
        </> : <ConceptBody content={read.content ?? ''} />}
      <Collapsible title={t('graphDetail')} open={expanded} onToggle={setExpanded}>
        <dl className="dshhw-graph-detail-grid">{detailRows}</dl>
      </Collapsible>
    </div>
  </Card>
}
