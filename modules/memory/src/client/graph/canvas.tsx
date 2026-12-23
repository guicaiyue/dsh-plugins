/**
 * Horon 图谱的画布段（逐字搬自旧包 `client.js` 的 `canvas` 段）。
 *
 * 空图 / 过滤后为空 / 正常 SVG 三种状态与旧包一致；类名（`.dshhw-graph-link*`、
 * `.dshhw-graph-node*`、`.dshhw-graph-label*`、`.dshhw-graph-halo`、`.dshhw-graph-ring`）
 * 与 properties 逐字保留（样式与 K13 都认这套）。节点 `<g>` 带 `data-node-id` 与
 * `onClick` / `onMouseEnter` / `onMouseLeave`（选中 / 悬浮交互靠它）。
 */
import { createElement as h } from 'react'
import type { Dispatch, ReactElement, SetStateAction } from 'react'
import type { Translate } from '../kit/types.ts'
import {
  GRAPH_ACTIVE_COLOR,
  GRAPH_ROLE_COLORS,
  GRAPH_VIEW_H,
  GRAPH_VIEW_W,
  graphHueColor,
} from './data.ts'
import type { GraphLabel, GraphLink, PlacedNode } from './data.ts'

/** 画布段参数。 */
export interface GraphCanvasArgs {
  readonly t: Translate
  readonly dataNodeCount: number
  readonly visibleNodes: readonly PlacedNode[]
  readonly visibleLinks: readonly GraphLink[]
  readonly placedById: ReadonlyMap<number, PlacedNode>
  readonly labels: readonly GraphLabel[]
  readonly focusId: number | undefined
  readonly selectedId: number | undefined
  readonly selectNode: (id: number) => void
  readonly setHoveredId: Dispatch<SetStateAction<number | undefined>>
}

/** 图谱画布：空图 / 过滤空 / SVG（连线 → 节点 → 标签）。 */
export function buildGraphCanvas(args: GraphCanvasArgs): ReactElement {
  const {
    t,
    dataNodeCount,
    visibleNodes,
    visibleLinks,
    placedById,
    labels,
    focusId,
    selectedId,
    selectNode,
    setHoveredId,
  } = args
  if (dataNodeCount === 0) {
    return h(
      'div',
      { className: 'dshhw-graph-canvas' },
      h(
        'div',
        { className: 'dshhw-graph-empty' },
        h('strong', null, t('graphEmpty')),
        t('graphEmptyHint'),
      ),
    )
  }
  if (visibleNodes.length === 0) {
    return h(
      'div',
      { className: 'dshhw-graph-canvas' },
      h('div', { className: 'dshhw-graph-empty' }, t('graphFilteredEmpty')),
    )
  }
  return h(
    'div',
    { className: 'dshhw-graph-canvas' },
    h(
      'svg',
      {
        className: 'dshhw-graph-svg',
        viewBox: `0 0 ${GRAPH_VIEW_W} ${GRAPH_VIEW_H}`,
        preserveAspectRatio: 'xMidYMid meet',
        role: 'img',
        'aria-label': t('graphTitle'),
      },
      h(
        'g',
        { className: 'dshhw-graph-links' },
        visibleLinks.map((link, index) => {
          const source = placedById.get(link.source)
          const target = placedById.get(link.target)
          if (source === undefined || target === undefined) return null
          const classes = ['dshhw-graph-link', `dshhw-graph-link--${link.kind}`]
          if (link.status === 'active') classes.push('dshhw-graph-link-active')
          else if (link.status === 'inactive') classes.push('dshhw-graph-link-inactive')
          if (focusId !== undefined && (link.source === focusId || link.target === focusId)) {
            classes.push('dshhw-graph-link-focus')
          }
          return h('line', {
            key: `l${index}`,
            className: classes.join(' '),
            x1: source.x,
            y1: source.y,
            x2: target.x,
            y2: target.y,
            style: link.kind === 'tag' ? { stroke: graphHueColor(link.hue) } : undefined,
          })
        }),
      ),
      h(
        'g',
        { className: 'dshhw-graph-nodes' },
        visibleNodes.map((node) => {
          const color = node.is_active
            ? GRAPH_ACTIVE_COLOR
            : (GRAPH_ROLE_COLORS[node.role] ?? GRAPH_ROLE_COLORS.plain)
          const focused = node.id === focusId
          const isSelected = node.id === selectedId
          let shape: ReactElement
          if (node.role === 'sensor') {
            shape = h(
              'g',
              null,
              h('circle', {
                className: 'dshhw-graph-shape',
                cx: node.x,
                cy: node.y,
                r: node.r,
                fill: 'var(--dsw-alias-bg-layer-1)',
                stroke: color,
                strokeWidth: Math.max(1.4, node.r * 0.32),
              }),
              h('circle', {
                className: 'dshhw-graph-shape',
                cx: node.x,
                cy: node.y,
                r: Math.max(1.1, node.r * 0.38),
                fill: color,
              }),
            )
          } else if (node.role === 'logic') {
            const d = node.r * 1.25
            shape = h('path', {
              className: 'dshhw-graph-shape',
              d: `M${node.x},${node.y - d}L${node.x + d},${node.y}L${node.x},${node.y + d}L${node.x - d},${node.y}Z`,
              fill: color,
              stroke: 'none',
            })
          } else if (node.role === 'guard') {
            const s = node.r * 0.95
            shape = h('rect', {
              className: 'dshhw-graph-shape',
              x: node.x - s,
              y: node.y - s,
              width: s * 2,
              height: s * 2,
              rx: 1,
              fill: color,
              stroke: 'none',
            })
          } else {
            shape = h('circle', {
              className: 'dshhw-graph-shape',
              cx: node.x,
              cy: node.y,
              r: node.r,
              fill: color,
              stroke: 'none',
            })
          }
          const halo = node.is_active
            ? h('circle', {
                className: 'dshhw-graph-halo',
                cx: node.x,
                cy: node.y,
                r: node.r + 7,
                fill: 'none',
                stroke: GRAPH_ACTIVE_COLOR,
                strokeWidth: 1,
                opacity: 0.45,
              })
            : null
          const ring =
            isSelected || focused
              ? h('circle', {
                  className: 'dshhw-graph-ring',
                  cx: node.x,
                  cy: node.y,
                  r: node.r + 4,
                  fill: 'none',
                  stroke: isSelected
                    ? 'var(--dsw-alias-brand-primary)'
                    : 'var(--dsw-alias-label-primary)',
                  strokeWidth: isSelected ? 1.6 : 1.1,
                })
              : null
          return h(
            'g',
            {
              key: `n${node.id}`,
              className: node.is_active
                ? 'dshhw-graph-node dshhw-graph-node-active'
                : 'dshhw-graph-node',
              'data-node-id': node.id,
              onClick: () => selectNode(node.id),
              onMouseEnter: () => setHoveredId(node.id),
              onMouseLeave: () =>
                setHoveredId((current) => (current === node.id ? undefined : current)),
            },
            h('circle', {
              cx: node.x,
              cy: node.y,
              r: Math.max(6, node.r + 2),
              fill: 'transparent',
            }),
            halo,
            ring,
            shape,
          )
        }),
      ),
      h(
        'g',
        { className: 'dshhw-graph-labels', pointerEvents: 'none' },
        labels.map((label) =>
          h(
            'text',
            {
              key: `t${label.node.id}`,
              className: label.isFocus
                ? 'dshhw-graph-label dshhw-graph-label-focus'
                : label.isHub
                  ? 'dshhw-graph-label dshhw-graph-label-hub'
                  : 'dshhw-graph-label',
              x: label.x,
              y: label.y,
              style: { fontSize: `${label.fontSize}px` },
            },
            label.text,
          ),
        ),
      ),
    ),
  )
}
