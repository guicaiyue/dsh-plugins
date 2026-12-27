import type { GraphNode } from './data.ts'

export interface Viewport {
  width: number
  height: number
  x: number
  y: number
  scale: number
}

interface Box { x: number; y: number; half: number }

/** 名称留在屏幕坐标系，缩放时保持可读。优先放置焦点、标签中心和激活节点。 */
export function graphLabels(svg: SVGSVGElement, nodes: (GraphNode & { x: number; y: number })[]) {
  const labels = svg.querySelectorAll<SVGTextElement>('.dshhw-graph-label')
  const ranked = nodes.map((node, index) => ({ node, label: labels[index]!, half: 0 }))
    .sort((a, b) => b.node.hubSize - a.node.hubSize || b.node.is_active - a.node.is_active
      || b.node.byte_size - a.node.byte_size)
  const hubs = nodes.filter(node => node.hubSize > 0)
  let width = 0
  let previous: typeof ranked[number] | undefined
  return (view: Viewport, focusId: number | undefined) => {
    if (width !== view.width) {
      width = view.width
      for (const item of ranked) item.half = 0
    }
    const occupied: Box[] = []
    const compact = width < 520 && nodes.length > 24 && view.scale < 1.85
    const limit = Math.max(4, Math.floor(view.width * view.height / 38000))
    const focused = ranked.find(item => item.node.id === focusId)
    if (previous !== focused) {
      if (previous) previous.half = 0
      if (focused) focused.half = 0
      previous = focused
    }
    const place = (item: typeof ranked[number]) => {
      const { label, node } = item
      const focus = item === focused
      const x = view.x + node.x * view.scale
      const y = view.y + node.y * view.scale
      const inView = x >= 0 && x <= view.width && y >= 0 && y <= view.height
      const showMember = occupied.length < limit && (nodes.length <= 24 || view.scale >= 1.85)
      const showHub = node.hubSize && (!compact || item === ranked[0])
      if (inView && (focus || showHub || showMember)) {
        if (!item.half) {
          const available = view.width - (node.hubSize ? 64 : 36)
          const maxWidth = Math.max(60, node.hubSize || focus ? available : Math.min(260, available))
          const maxChars = Math.max(5, Math.floor(maxWidth / (node.hubSize ? 16 : 13)))
          const name = Array.from(node.name)
          const clipped = name.length > maxChars ? name.slice(0, maxChars - 1).join('') + '…' : node.name
          if (label.firstChild && label.firstChild.nodeType === label.TEXT_NODE) label.firstChild.nodeValue = clipped
          item.half = Math.ceil(label.getComputedTextLength() / 2) + 5
        }
        const half = item.half
        const cx = Math.max(half + 12, Math.min(x, view.width - half - 12))
        const gap = node.r * view.scale + 14
        for (const offset of [-gap, gap]) {
          const cy = y + offset
          if (cy < 10 || cy > view.height - 10) continue
          if (cy > view.height - 54 && cx + half > view.width - 140) continue
          if (!focus && hubs.some(hub => {
            if (hub === node) return false
            const dx = Math.max(0, Math.abs(view.x + hub.x * view.scale - cx) - half)
            const dy = Math.max(0, Math.abs(view.y + hub.y * view.scale - cy) - 10)
            return Math.hypot(dx, dy) < hub.r * view.scale + 2
          })) continue
          if (occupied.some(box => Math.abs(box.y - cy) < 26 && Math.abs(box.x - cx) < box.half + half)) continue
          occupied.push({ x: cx, y: cy, half })
          label.setAttribute('transform', `translate(${cx} ${cy})`)
          label.style.visibility = 'visible'
          return
        }
      }
      if (label.style.visibility) label.style.visibility = ''
    }
    if (focused) place(focused)
    for (const item of ranked) if (item !== focused) place(item)
  }
}
