/*! d3-force, d3-dispatch, d3-quadtree, d3-timer
Copyright 2010-2026 Mike Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
*/
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force'
import type { GraphLayout, GraphNode } from './data.ts'
import { bindGestures } from './gestures.ts'
import { graphLabels } from './labels.ts'

interface Particle extends GraphNode {
  x: number
  y: number
  fx?: number | null
  fy?: number | null
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

/** React 管节点和边的生命周期，模拟只更新坐标。悬停、选中和隐藏辐条都不会重排。 */
export function createScene(svg: SVGSVGElement, graph: GraphLayout) {
  const layer = svg.querySelector<SVGGElement>('.dshhw-graph-world')!
  const elements = svg.querySelectorAll<SVGGElement>('[data-node-id]')
  const nodes: Particle[] = graph.nodes.map(node => ({ ...node, x: NaN, y: NaN }))
  const byId = new Map(nodes.map(node => [node.id, node]))
  const links = graph.links.filter(edge => edge.kind !== 'association').map(edge => ({
    source: byId.get(edge.source)!,
    target: byId.get(edge.target)!,
    spoke: edge.kind === 'tag',
  }))
  // 没有主辐条的标签容易被大团挤到视口边缘，给它们单独的弱向心力。
  const attached = new Set(links.flatMap(link => [link.source, link.target]))
  const satellites = nodes.filter(node => node.hubSize && !attached.has(node))
    .sort((a, b) => b.hubSize - a.hubSize)
  const offsets = new Map(satellites.map((node, i) => [node, i - (satellites.length - 1) / 2]))
  const simulation = forceSimulation(nodes).stop()
    .force('link', forceLink<Particle, typeof links[number]>(links)
      .distance(edge => edge.spoke ? 26 + 5 * Math.sqrt(edge.target.hubSize) : 48)
      .strength(edge => edge.spoke ? 0.32 : 0.5))
    .force('charge', forceManyBody().strength(-38).distanceMax(320))
    .force('center', forceCenter().strength(0.05))
    .force('collide', forceCollide<Particle>(node => node.r + 4).iterations(2))
    .alphaDecay(0.035)
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const labels = graphLabels(svg, nodes)
  const view = { width: 0, height: 0, x: 0, y: 0, scale: 1 }
  let focus: number | undefined
  let dragging: Particle | undefined
  let autoFit = true
  let paused = false
  let visible = false
  let frame = 0
  let time = 0
  let last = 0
  let edges: { line: SVGLineElement; a: Particle; b: Particle }[] = []

  function fit(progress = 1) {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
    for (const { x, y, r } of nodes) {
      left = Math.min(left, x - r)
      right = Math.max(right, x + r)
      top = Math.min(top, y - r)
      bottom = Math.max(bottom, y + r)
    }
    const scale = Math.min(3, Math.max(1, view.width - 48) / (right - left),
      Math.max(1, view.height - 56) / (bottom - top))
    view.scale = scale * progress
    view.x = (view.width - (left + right) * view.scale) / 2
    view.y = (view.height - (top + bottom) * view.scale) / 2
  }
  function camera() {
    layer.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.scale})`)
    labels(view, focus)
  }
  function draw(refit = autoFit) {
    for (const [index, node] of nodes.entries()) {
      elements[index]!.setAttribute('transform', `translate(${node.x} ${node.y})`)
    }
    for (const { line, a, b } of edges) {
      line.setAttribute('x1', String(a.x))
      line.setAttribute('y1', String(a.y))
      line.setAttribute('x2', String(b.x))
      line.setAttribute('y2', String(b.y))
    }
    if (refit) fit(motion.matches ? 1 : 1 - simulation.alpha() * 0.56)
    camera()
  }
  // 模拟冷却后只让外围成员轻微起伏。位置相对静止坐标计算，不向物理系统持续注入能量。
  const members = nodes.filter(node => !node.hubSize)
  let rest: { node: Particle; x: number; y: number }[] = []
  function drift(now: number) {
    frame = requestAnimationFrame(drift)
    const elapsed = now - last
    if (elapsed < 40) return
    last = now
    time += Math.min(elapsed, 60) / 1000
    const amplitude = Math.min(1, time) * 3.5
    for (const { node, x, y } of rest) {
      node.x = x + amplitude * Math.sin(time * 0.7 + y / 68 + x / 100)
      node.y = y + amplitude * Math.cos(time * 0.85 + x / 72 - y / 90)
    }
    draw(false)
  }
  function rememberLayout() {
    rest = members.map(node => ({ node, x: node.x, y: node.y }))
    time = 0
  }
  function updateMotion() {
    cancelAnimationFrame(frame)
    if (paused || motion.matches) {
      if (simulation.alpha() >= simulation.alphaMin()) {
        simulation.stop().alphaTarget(0).tick(200)
        rememberLayout()
        draw()
      }
      return
    }
    if (!visible || !autoFit || focus !== undefined || !rest.length || view.scale >= 1.85) return
    last = performance.now()
    frame = requestAnimationFrame(drift)
  }
  function resize() {
    const { clientWidth: width, clientHeight: height } = svg
    if (!width || !height || (width === view.width && height === view.height)) return
    const initial = view.width === 0
    const rotate = !initial && (width / height > 1.2) !== (view.width / view.height > 1.2)
    view.x += (width - view.width) / 2
    view.y += (height - view.height) / 2
    view.width = width
    view.height = height
    const aspect = clamp(width / height, 0.4, 2.4)
    const separate = links.length > nodes.length / 2
    const wide = aspect > 1.2
    const detached = (node: Particle) => separate && offsets.has(node)
    const radius = Math.sqrt(nodes.length) * 14
    simulation.force('x', forceX<Particle>(node => detached(node) ? (wide ? -radius : offsets.get(node)! * 50) : 0)
      .strength(node => detached(node) ? 0.16 : 0.035 / aspect))
    simulation.force('y', forceY<Particle>(node => detached(node) ? (wide ? offsets.get(node)! * 52 : -radius) : 0)
      .strength(node => detached(node) ? 0.18 : 0.035 * aspect))
    if (initial) simulation.tick(14)
    if (rotate && autoFit && focus === undefined) {
      rest = []
      simulation.alpha(0.35)
    }
    if ((initial || rotate) && !motion.matches && !paused && simulation.alpha() >= simulation.alphaMin()) simulation.restart()
    draw()
    updateMotion()
  }
  function zoom(factor: number, x = view.width / 2, y = view.height / 2) {
    autoFit = false
    updateMotion()
    const scale = clamp(view.scale * factor, 0.06, 10)
    view.x = x + (view.x - x) * scale / view.scale
    view.y = y + (view.y - y) * scale / view.scale
    view.scale = scale
    camera()
  }
  const detach = bindGestures(svg, {
    zoom,
    start(id) {
      autoFit = false
      dragging = id === undefined ? undefined : byId.get(id)
      updateMotion()
      if (dragging) {
        rest = []
        if (!motion.matches && !paused) simulation.alphaTarget(0.25).restart()
      }
    },
    move(dx, dy) {
      if (dragging) {
        dragging.x += dx / view.scale
        dragging.y += dy / view.scale
        dragging.fx = dragging.x
        dragging.fy = dragging.y
        draw()
      } else {
        view.x += dx
        view.y += dy
        camera()
      }
    },
    end() {
      if (!dragging) return
      dragging.fx = dragging.fy = null
      dragging = undefined
      simulation.alphaTarget(0)
      if (paused || motion.matches) rememberLayout()
    },
  })
  simulation.on('tick', () => draw()).on('end', () => {
    rememberLayout()
    updateMotion()
  })
  motion.addEventListener('change', updateMotion)
  const visibility = new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting)
    updateMotion()
  })
  visibility.observe(svg)
  const observer = new ResizeObserver(resize)
  observer.observe(svg)
  resize()
  return {
    zoom,
    pause(value: boolean) {
      paused = value
      updateMotion()
    },
    reset() {
      autoFit = true
      fit()
      camera()
      updateMotion()
    },
    reveal(id: number) {
      const node = byId.get(id)
      if (!node) return
      const x = view.x + node.x * view.scale
      const y = view.y + node.y * view.scale
      if (x < 12 || x > view.width - 12 || y < 12 || y > view.height - 12) {
        autoFit = false
        view.x += view.width / 2 - x
        view.y += view.height / 2 - y
        camera()
      }
    },
    highlight(id: number | undefined) {
      focus = id
      updateMotion()
      edges = [...svg.querySelectorAll<SVGLineElement>('line[data-source]')].map(line => ({
        line,
        a: byId.get(Number(line.dataset.source))!,
        b: byId.get(Number(line.dataset.target))!,
      }))
      draw(false)
    },
    destroy() {
      cancelAnimationFrame(frame)
      motion.removeEventListener('change', updateMotion)
      visibility.disconnect()
      observer.disconnect()
      simulation.stop()
      detach()
    },
  }
}
