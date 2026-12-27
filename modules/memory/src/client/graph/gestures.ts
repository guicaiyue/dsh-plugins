interface Point { x: number; y: number }

interface Controls {
  start(id: number | undefined): void
  move(dx: number, dy: number): void
  end(): void
  zoom(factor: number, x: number, y: number): void
}

/** 只在越过拖动阈值后捕获指针，让单击、键盘激活仍由节点处理。 */
export function bindGestures(svg: SVGSVGElement, controls: Controls) {
  const pointers = new Map<number, Point>()
  let nodeId: number | undefined
  let moved = false
  const position = (event: MouseEvent) => {
    const rect = svg.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || pointers.size >= 2) return
    if (!pointers.size) {
      moved = false
      const node = (event.target as Element).closest('[data-node-id]')
      nodeId = node ? Number(node.getAttribute('data-node-id')) : undefined
    } else {
      if (moved) controls.end()
      moved = true
      nodeId = undefined
      controls.start(undefined)
      svg.setPointerCapture(event.pointerId)
    }
    pointers.set(event.pointerId, position(event))
  }
  const move = (event: PointerEvent) => {
    const last = pointers.get(event.pointerId)
    if (!last) return
    const point = position(event)
    const dx = point.x - last.x
    const dy = point.y - last.y
    if (!moved) {
      if (Math.hypot(dx, dy) < 4) return
      moved = true
      controls.start(nodeId)
    }
    svg.setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, point)
    const other = [...pointers.values()].find(p => p !== point)
    if (other) {
      const before = Math.max(1, Math.hypot(last.x - other.x, last.y - other.y))
      const after = Math.max(1, Math.hypot(point.x - other.x, point.y - other.y))
      controls.zoom(after / before, (last.x + other.x) / 2, (last.y + other.y) / 2)
      controls.move(dx / 2, dy / 2)
    } else {
      controls.move(dx, dy)
    }
  }
  const up = (event: PointerEvent) => {
    if (pointers.delete(event.pointerId) && !pointers.size && moved) controls.end()
  }
  const wheel = (event: WheelEvent) => {
    event.preventDefault()
    const { x, y } = position(event)
    const pixels = event.deltaY * (event.deltaMode === 0 ? 1 : 16)
    controls.zoom(Math.exp(-pixels * 0.002), x, y)
  }
  const click = (event: MouseEvent) => {
    if (moved && event.detail) event.stopPropagation()
  }
  const abort = new AbortController()
  const { signal } = abort
  svg.addEventListener('pointerdown', down, { signal })
  svg.addEventListener('pointermove', move, { signal })
  window.addEventListener('pointerup', up, { signal })
  svg.addEventListener('pointercancel', up, { signal })
  svg.addEventListener('click', click, { capture: true, signal })
  svg.addEventListener('wheel', wheel, { passive: false, signal })
  return () => abort.abort()
}
