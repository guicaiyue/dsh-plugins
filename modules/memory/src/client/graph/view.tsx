/**
 * Horon 图谱页的三个视图片段（逐字搬自旧包 `client.js` 的 `GraphLegendIcon`、filterBar、
 * `legend` 与 detail 段）。
 *
 * 这些都由 `GraphPage.tsx` 调用（同一个页面块）：页面负责状态、请求与标签候选计算，
 * 这里只把元素树拼出来，DOM 类名 / 文本 / aria 与旧包逐字一致。
 */
import { createElement as h } from 'react'
import type { ComponentType, Dispatch, ReactElement, SetStateAction } from 'react'
import type { FieldProps, MaintenanceOutcome, MaintenanceResultProps, Translate } from '../kit/types.ts'
import {
  GRAPH_ACTIVE_COLOR,
  GRAPH_ROLE_COLORS,
  GRAPH_ROLES,
  graphFormatBytes,
  graphRoleLabel,
} from './data.ts'
import type { GraphRole, RawGraphNode } from './data.ts'

/** 图谱页「读取正文」的状态（旧包 `readState` 的形状）。 */
export interface GraphReadState {
  readonly id: number
  readonly loading: boolean
  readonly result: MaintenanceOutcome | undefined
  readonly error: string | undefined
}

/** 图例图标（旧包 `GraphLegendIcon`）：按角色画小图形，点亮态用品牌色。 */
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

/** 过滤条的参数（页面状态 + setter + Field 原子）。 */
export interface GraphFilterArgs {
  readonly t: Translate
  readonly Field: ComponentType<FieldProps>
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
  } = args
  return h(
    'div',
    { className: 'dshhw-graph-filters' },
    h(
      Field,
      { label: t('graphSearch') },
      h('input', {
        className: 'dshhw-input',
        value: query,
        placeholder: t('graphSearchPlaceholder'),
        spellCheck: false,
        onChange: (event: { target: { value: string } }) => setQuery(event.target.value),
      }),
    ),
    h(
      Field,
      { label: t('graphTag') },
      h(
        'select',
        {
          className: 'dshhw-input',
          value: tagFilter,
          onChange: (event: { target: { value: string } }) => setTagFilter(event.target.value),
        },
        h('option', { value: '' }, t('graphTagAll')),
        tagCounts.map(([tag, members]) =>
          h('option', { key: tag, value: tag }, `${tag} (${members})`),
        ),
      ),
    ),
    h(
      Field,
      { label: t('graphRole') },
      h(
        'select',
        {
          className: 'dshhw-input',
          value: roleFilter,
          onChange: (event: { target: { value: string } }) => setRoleFilter(event.target.value),
        },
        h('option', { value: '' }, t('graphRoleAll')),
        GRAPH_ROLES.map((role) => h('option', { key: role, value: role }, graphRoleLabel(role, t))),
      ),
    ),
    h(
      'label',
      { className: 'dshhw-check' },
      h('input', {
        type: 'checkbox',
        checked: showTagLinks,
        onChange: (event: { target: { checked: boolean } }) => setShowTagLinks(event.target.checked),
      }),
      t('graphShowTagLinks'),
    ),
  )
}

/** 节点详情面板的参数。 */
export interface GraphDetailArgs {
  readonly t: Translate
  readonly selected: RawGraphNode | undefined
  readonly readState: GraphReadState | undefined
  readonly MaintenanceResult: ComponentType<MaintenanceResultProps>
  readonly readBody: () => void
  readonly closeDetail: () => void
}

/** 节点详情（旧包 `detail` 段：字段表 + 读取正文 + 关闭）。 */
export function buildGraphDetail(args: GraphDetailArgs): ReactElement | null {
  const { t, selected, readState, MaintenanceResult, readBody, closeDetail } = args
  if (selected === undefined) return null
  const activeRead = readState !== undefined && readState.id === selected.id ? readState : undefined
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
            selected.tags.map((tag) => h('span', { key: tag, className: 'ds-badge' }, tag)),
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
  return h(
    'div',
    { className: 'dshhw-graph-detail' },
    h(
      'div',
      { className: 'dshhw-graph-detail-head' },
      h('h4', null, selected.name),
      h(
        'button',
        { type: 'button', className: 'ds-btn', onClick: closeDetail },
        t('graphDetailClose'),
      ),
    ),
    h('dl', { className: 'dshhw-graph-detail-grid' }, detailRows),
    h(
      'div',
      { className: 'dshhw-graph-detail-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'ds-btn ds-btn--primary',
          disabled: activeRead?.loading === true,
          onClick: readBody,
        },
        activeRead?.loading === true ? t('graphReading') : t('graphReadBody'),
      ),
    ),
    h('div', { className: 'dshhw-hint' }, t('graphReadNote')),
    activeRead?.error === undefined
      ? null
      : h('div', { className: 'dshhw-error' }, t('graphReadFailed', { message: activeRead.error })),
    h(MaintenanceResult, { result: activeRead?.result, t }),
  )
}
