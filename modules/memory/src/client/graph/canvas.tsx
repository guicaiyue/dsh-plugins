import { createElement as h, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactElement } from 'react'
import { EmptyState, IconButton } from '@dsh-harness/ui-react'
import type { Translate } from '../kit/types.ts'
import { graphHueColor } from './data.ts'
import type { GraphLayout, GraphNode } from './data.ts'
import { createScene } from './scene.ts'

interface GraphCanvasArgs {
  t: Translate
  dataNodeCount: number
  graph: GraphLayout
  showTagLinks: boolean
  selectedId: number | undefined
  selectNode: (id: number) => void
}

function shape({ role, r }: GraphNode) {
  if (role === 'sensor') {
    return <g className="dshhw-graph-shape">
      <circle r={r} fill="var(--bg-elev)" stroke="currentColor" strokeWidth={1.1} />
      <circle r={r * 0.4} fill="currentColor" />
    </g>
  }
  if (role === 'logic') return <rect fill="currentColor" className="dshhw-graph-shape" transform="rotate(45)" x={-r} y={-r} width={2*r} height={2*r} />
  if (role === 'guard') return <rect fill="currentColor" className="dshhw-graph-shape" x={-r} y={-r} width={2*r} height={2*r} rx={1} />
  return <circle fill="currentColor" className="dshhw-graph-shape" r={r} />
}

function icon(d: string) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d={d} />
  </svg>
}

export function GraphCanvas({ t, dataNodeCount, graph, selectedId, selectNode, showTagLinks }: GraphCanvasArgs): ReactElement {
  const svg = useRef<SVGSVGElement>(null)
  const scene = useRef<ReturnType<typeof createScene> | null>(null)
  const [hovered, setHovered] = useState<number>()
  const [keyboard, setKeyboard] = useState<number>()
  const [paused, setPaused] = useState(false)
  const target = hovered ?? keyboard ?? selectedId
  const focusId = graph.nodes.some(node => node.id === target) ? target : undefined
  const visibleNodes = graph.nodes
  useEffect(() => {
    if (!svg.current) return
    const current = createScene(svg.current, graph)
    scene.current = current
    return () => {
      current.destroy()
      scene.current = null
    }
  }, [graph])
  useEffect(() => {
    scene.current?.highlight(focusId)
  }, [graph, focusId, showTagLinks])
  useEffect(() => {
    scene.current?.pause(paused)
  }, [graph, paused])
  if (dataNodeCount === 0) {
    return h(
      'div',
      { className: 'dshhw-graph-canvas' },
      h(EmptyState, { title: t('graphEmpty'), description: t('graphEmptyHint') }),
    )
  }
  if (visibleNodes.length === 0) {
    return h(
      'div',
      { className: 'dshhw-graph-canvas' },
      h(EmptyState, { title: t('graphFilteredEmpty') }),
    )
  }
  // 让整个图只占一个 Tab 停靠点。方向键可以遍历过滤后仍可见的节点。
  const entry = visibleNodes.find(node => node.id === selectedId) ?? visibleNodes[0]
  const move = (event: KeyboardEvent<SVGGElement>): void => {
    const current = event.currentTarget
    const group = current.parentElement
    if (!group) return
    const target = event.key === 'Home' ? group.firstElementChild
      : event.key === 'End' ? group.lastElementChild
      : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? current.nextElementSibling ?? group.firstElementChild
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? current.previousElementSibling ?? group.lastElementChild
      : null
    if (target instanceof SVGElement) {
      event.preventDefault()
      target.focus()
    }
  }
  const nearby = new Set<number>()
  const lines = graph.links.map((link, index) => {
    const focused = link.source === focusId || link.target === focusId
    if (link.kind === 'tag' && !showTagLinks) return null
    if (link.kind === 'association' && !focused) return null
    if (focused) {
      nearby.add(link.source)
      nearby.add(link.target)
    }
    const classes = ['dshhw-graph-link', `dshhw-graph-link--${link.kind}`]
    if (focused) classes.push('dshhw-graph-link-focus')
    if (link.status === 'active') classes.push('dshhw-graph-link-active')
    if (link.status === 'inactive') classes.push('dshhw-graph-link-inactive')
    return <line key={index} data-source={link.source} data-target={link.target}
      className={classes.join(' ')} stroke={link.kind === 'tag' ? graphHueColor(link.hue) : undefined} />
  })

  return <div className="dshhw-graph-canvas" data-paused={paused ? '' : undefined}>
    <svg ref={svg} className="dshhw-graph-svg" role="group" aria-label={t('graphTitle')}>
      <g className="dshhw-graph-world">
        <g className="dshhw-graph-links" pointerEvents="none">{lines}</g>
        <g className="dshhw-graph-nodes">
          {visibleNodes.map(node => {
            const focused = node.id === focusId || node.id === selectedId
            const dim = focusId !== undefined && !focused && !nearby.has(node.id)
            return <g key={node.id} className="dshhw-graph-node" data-node-id={node.id}
              role="button" tabIndex={node === entry ? 0 : -1}
              aria-label={node.name} aria-pressed={selectedId === node.id}
              style={{ color: graphHueColor(node.hue) }} opacity={dim ? 0.36 : 1}
              onFocus={event => {
                if (event.currentTarget.matches(':focus-visible')) {
                  setKeyboard(node.id)
                  scene.current?.reveal(node.id)
                }
              }} onBlur={() => setKeyboard(undefined)}
              onKeyDown={event => {
                if (event.key !== 'Enter' && event.key !== ' ') return move(event)
                event.preventDefault()
                selectNode(node.id)
              }}
              onClick={() => selectNode(node.id)}
              onMouseEnter={() => setHovered(node.id)}
              onMouseLeave={() => setHovered(current => current === node.id ? undefined : current)}>
              <title>{node.name}</title>
              <circle r={Math.max(7, node.r + 3)} fill="transparent" />
              {node.is_active ? <circle className="dshhw-graph-halo" r={node.r + 6} fill="none" stroke="currentColor" /> : null}
              {(focused || node.hubSize > 0) && <circle r={node.r + (focused ? 4 : 2.5)}
                fill="none" stroke="currentColor" strokeWidth={focused ? 1.8 : 0.8} opacity={focused ? 1 : 0.6} />}
              {shape(node)}
            </g>
          })}
        </g>
      </g>
      <g className="dshhw-graph-labels" aria-hidden="true" pointerEvents="none">
        {visibleNodes.map(node =>
          <text key={node.id} textAnchor="middle" dominantBaseline="central"
            style={{ color: graphHueColor(node.hue) }}
            className={node.hubSize ? 'dshhw-graph-label dshhw-graph-label-hub' : 'dshhw-graph-label'}>
            {node.name}{node.hubSize > 0 && <tspan dx="5">{node.hubSize}</tspan>}
          </text>)}
      </g>
    </svg>
    <div className="dshhw-graph-tools">
      <span className="dshhw-graph-motion">
        <IconButton size="sm" label={paused ? t('graphResume') : t('graphPause')}
          icon={icon(paused ? 'M7 4l12 8-12 8Z' : 'M8 5v14M16 5v14')} onClick={() => setPaused(!paused)} />
      </span>
      <IconButton size="sm" label={t('graphZoomIn')} icon={icon('M5 12h14M12 5v14')} onClick={() => scene.current?.zoom(1.4)} />
      <IconButton size="sm" label={t('graphZoomOut')} icon={icon('M5 12h14')} onClick={() => scene.current?.zoom(1/1.4)} />
      <IconButton size="sm" label={t('graphFit')} icon={icon('M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5')} onClick={() => scene.current?.reset()} />
    </div>
  </div>
}
