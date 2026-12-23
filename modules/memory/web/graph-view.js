// Galaxy view (图谱): the whole concept graph on a canvas.
// Simple force layout + pan/zoom + hover tooltip + click-to-open.
// Everything is built on the DOM/canvas APIs only so the view can be changed
// in place without a build step.

import { h } from './dom.js'

const TAU = Math.PI * 2

function hexToRgba(color, alpha) {
  const hex = color.trim()
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const raw = m[1]
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw
  const n = Number.parseInt(full, 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r},${g},${b},${alpha})`
}

function edgeStyle(kind, colors) {
  switch (kind) {
    case 'directed':
      return { stroke: colors.ok, width: 1.4, alpha: 0.85 }
    case 'undirected':
      return { stroke: colors.dim, width: 1.2, alpha: 0.7 }
    case 'or':
      return { stroke: colors.warn, width: 1.2, alpha: 0.8, dash: [4, 3] }
    case 'inhibition':
      return { stroke: colors.danger, width: 1.6, alpha: 0.9, dash: [5, 4] }
    default:
      return { stroke: colors.dim, width: 0.8, alpha: 0.18 }
  }
}

export function createGraphView(root, { api, getSession, openNode }) {
  root.classList.add('view', 'view-galaxy')

  const canvas = h('canvas', { class: 'galaxy-canvas', 'aria-label': 'Horon 概念图谱' })
  const stats = h('div', { class: 'galaxy-stats' })
  const hint = h('div', { class: 'galaxy-hint' }, '滚轮缩放 · 拖拽平移 · 点击节点进入解剖')
  const tip = h('div', { class: 'galaxy-tip', hidden: true })
  root.append(canvas, stats, hint, tip)

  const ctx = canvas.getContext('2d')

  let nodes = []
  let links = []
  let alpha = 0
  let simRaf = 0
  let frames = 0
  let loadToken = 0
  let hovered = null
  let drag = null
  let width = 0
  let height = 0
  let dpr = 1
  let pan = { k: 1, x: 0, y: 0 } // screen = center + node*k + pan

  function screenOf(node) {
    return {
      x: width / 2 + node.x * pan.k + pan.x,
      y: height / 2 + node.y * pan.k + pan.y,
    }
  }

  function radiusOf(node) {
    return (3.5 + Math.min(8, Math.sqrt(Math.max(0, node.weight ?? node.degree ?? 0)) * 1.8)) * Math.sqrt(pan.k)
  }

  function resize() {
    const box = root.getBoundingClientRect()
    width = Math.max(1, Math.round(box.width))
    height = Math.max(1, Math.round(box.height))
    dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    draw()
  }

  function setData(graph) {
    nodes = (graph.nodes ?? []).map((n, i) => ({
      ...n,
      x: Math.cos(i * 2.399963) * 9 * Math.sqrt(i + 1),
      y: Math.sin(i * 2.399963) * 9 * Math.sqrt(i + 1),
      vx: 0,
      vy: 0,
      index: i,
    }))
    const byId = new Map(nodes.map((n) => [n.id, n]))
    links = []
    for (const l of graph.links ?? []) {
      const sourceId = typeof l.source === 'object' ? l.source?.id : l.source
      const targetId = typeof l.target === 'object' ? l.target?.id : l.target
      const s = byId.get(sourceId)
      const t = byId.get(targetId)
      if (!s || !t || s === t) continue
      links.push({ s: s.index, t: t.index, kind: l.kind, status: l.status })
    }
    for (const n of nodes) n.weight = 0
    for (const l of links) {
      nodes[l.s].weight += 1
      nodes[l.t].weight += 1
    }
    hovered = null
    tip.hidden = true
    stats.textContent = `${nodes.length} 节点 · ${links.length} 连线`
    startSim()
  }

  function step(a) {
    const repulsion = 4000
    for (let i = 0; i < nodes.length; i += 1) {
      const p = nodes[i]
      for (let j = i + 1; j < nodes.length; j += 1) {
        const q = nodes[j]
        let dx = q.x - p.x
        let dy = q.y - p.y
        let d2 = dx * dx + dy * dy
        if (d2 < 0.01) {
          dx = Math.random() - 0.5
          dy = Math.random() - 0.5
          d2 = dx * dx + dy * dy
        }
        const d = Math.sqrt(d2)
        const mag = Math.min(12, repulsion / d2) * a
        p.vx -= (dx / d) * mag
        p.vy -= (dy / d) * mag
        q.vx += (dx / d) * mag
        q.vy += (dy / d) * mag
      }
    }
    for (const l of links) {
      const p = nodes[l.s]
      const q = nodes[l.t]
      const dx = q.x - p.x
      const dy = q.y - p.y
      const d = Math.sqrt(dx * dx + dy * dy) || 1
      const association = l.kind === 'association'
      const desired = association ? 90 : 70
      const strength = association ? 0.12 : 0.25
      const f = ((d - desired) / d) * strength * a
      p.vx += dx * f
      p.vy += dy * f
      q.vx -= dx * f
      q.vy -= dy * f
    }
    for (const n of nodes) {
      n.vx -= n.x * 0.01 * a
      n.vy -= n.y * 0.01 * a
      n.vx *= 0.85
      n.vy *= 0.85
      n.x += n.vx
      n.y += n.vy
    }
  }

  function fit() {
    if (nodes.length === 0) {
      pan = { k: 1, x: 0, y: 0 }
      return
    }
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const n of nodes) {
      if (n.x < minX) minX = n.x
      if (n.x > maxX) maxX = n.x
      if (n.y < minY) minY = n.y
      if (n.y > maxY) maxY = n.y
    }
    const bw = Math.max(1, maxX - minX)
    const bh = Math.max(1, maxY - minY)
    const k = Math.max(0.03, Math.min(3, Math.min(width / (bw * 1.18), height / (bh * 1.18))))
    pan = {
      k,
      x: -((minX + maxX) / 2) * k,
      y: -((minY + maxY) / 2) * k,
    }
  }

  function startSim() {
    cancelAnimationFrame(simRaf)
    alpha = 1
    frames = 0
    const tick = () => {
      step(alpha)
      alpha *= 0.97
      frames += 1
      draw()
      if (alpha > 0.03 && frames < 400) {
        simRaf = requestAnimationFrame(tick)
      } else {
        fit()
        draw()
      }
    }
    simRaf = requestAnimationFrame(tick)
  }

  function draw() {
    const host = root.closest('.dsh-ds') ?? document.documentElement
    const cs = getComputedStyle(host)
    const colors = {
      dim: cs.getPropertyValue('--text-3').trim(),
      text: cs.getPropertyValue('--text').trim(),
      secondary: cs.getPropertyValue('--text-2').trim(),
      ok: cs.getPropertyValue('--ok').trim(),
      warn: cs.getPropertyValue('--warn').trim(),
      danger: cs.getPropertyValue('--danger').trim(),
    }
    const roleColor = {
      plain: colors.dim,
      sensor: colors.ok,
      logic: colors.warn,
      guard: colors.danger,
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    // links
    for (const l of links) {
      const p = nodes[l.s]
      const q = nodes[l.t]
      const ps = screenOf(p)
      const qs = screenOf(q)
      const style = edgeStyle(l.kind, colors)
      const active = l.status === 'active' || l.status === 'inhibition'
      ctx.beginPath()
      ctx.moveTo(ps.x, ps.y)
      ctx.lineTo(qs.x, qs.y)
      ctx.strokeStyle = hexToRgba(style.stroke, style.alpha * (active ? 1 : 0.8))
      ctx.lineWidth = style.width
      if (style.dash) ctx.setLineDash(style.dash)
      else ctx.setLineDash([])
      ctx.stroke()
      if (l.kind === 'directed' || l.kind === 'or') {
        // small arrow head near the target
        const angle = Math.atan2(qs.y - ps.y, qs.x - ps.x)
        const ar = 7
        const back = radiusOf(q) + 3
        const ax = qs.x - Math.cos(angle) * back
        const ay = qs.y - Math.sin(angle) * back
        ctx.beginPath()
        ctx.moveTo(ax, ay)
        ctx.lineTo(ax - Math.cos(angle - 0.5) * ar, ay - Math.sin(angle - 0.5) * ar)
        ctx.lineTo(ax - Math.cos(angle + 0.5) * ar, ay - Math.sin(angle + 0.5) * ar)
        ctx.closePath()
        ctx.fillStyle = hexToRgba(style.stroke, 0.85)
        ctx.fill()
      }
    }
    ctx.setLineDash([])

    // nodes: only the hovered node is labelled, so the dense middle stays readable
    const labeled = new Set()
    if (hovered) labeled.add(hovered.id)

    for (const n of nodes) {
      const s = screenOf(n)
      const r = radiusOf(n)
      const fill = roleColor[n.role] ?? colors.secondary
      const on = Number(n.is_active) > 0
      if (on) {
        ctx.beginPath()
        ctx.arc(s.x, s.y, r + 5, 0, TAU)
        ctx.fillStyle = hexToRgba(colors.warn, 0.2)
        ctx.fill()
      }
      ctx.beginPath()
      ctx.arc(s.x, s.y, r, 0, TAU)
      ctx.fillStyle = hexToRgba(fill, on ? 0.95 : 0.72)
      ctx.fill()
      if (hovered && hovered.id === n.id) {
        ctx.lineWidth = 2
        ctx.strokeStyle = colors.text
        ctx.stroke()
      } else if (on) {
        ctx.lineWidth = 1.2
        ctx.strokeStyle = colors.warn
        ctx.stroke()
      }
      if (labeled.has(n.id)) {
        ctx.font = `${hovered && hovered.id === n.id ? '600 ' : ''}12px system-ui, sans-serif`
        ctx.fillStyle = colors.text
        ctx.fillText(n.name, s.x + r + 4, s.y + 4)
      }
    }
  }

  function hitNode(clientX, clientY) {
    const rect = canvas.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    let best = null
    let bestD = Infinity
    for (const n of nodes) {
      const s = screenOf(n)
      const r = Math.max(6, radiusOf(n) + 3)
      const d = Math.hypot(x - s.x, y - s.y)
      if (d <= r && d < bestD) {
        best = n
        bestD = d
      }
    }
    return best
  }

  function showTip(node, clientX, clientY) {
    if (!node) {
      tip.hidden = true
      return
    }
    const state = node.role === 'guard' ? (node.is_active ? '放行' : '拦截')
      : node.is_active ? '通电' : '熄灭'
    tip.textContent = `${node.name} · ${state}`
    const rect = root.getBoundingClientRect()
    tip.hidden = false
    tip.style.left = `${Math.min(clientX - rect.left + 14, rect.width - 220)}px`
    tip.style.top = `${clientY - rect.top + 14}px`
  }

  canvas.addEventListener('pointerdown', (event) => {
    const node = hitNode(event.clientX, event.clientY)
    canvas.setPointerCapture?.(event.pointerId)
    drag = {
      id: event.pointerId,
      node,
      moved: false,
      startX: event.clientX,
      startY: event.clientY,
      panX: pan.x,
      panY: pan.y,
      nodeX: node?.x ?? 0,
      nodeY: node?.y ?? 0,
    }
  })

  canvas.addEventListener('pointermove', (event) => {
    if (drag) {
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true
      if (drag.node) {
        drag.node.x = drag.nodeX + dx / pan.k
        drag.node.y = drag.nodeY + dy / pan.k
      } else {
        pan.x = drag.panX + dx
        pan.y = drag.panY + dy
      }
      draw()
      return
    }
    const node = hitNode(event.clientX, event.clientY)
    const next = node ?? null
    if (next !== hovered) {
      hovered = next
      canvas.style.cursor = next ? 'pointer' : 'grab'
      draw()
    }
    showTip(node, event.clientX, event.clientY)
  })

  canvas.addEventListener('pointerup', (event) => {
    if (drag && drag.id === event.pointerId) {
      const wasClick = !drag.moved && drag.node
      const node = drag.node
      drag = null
      if (wasClick) {
        hovered = null
        tip.hidden = true
        openNode(node.id)
      }
    }
    canvas.style.cursor = hovered ? 'pointer' : 'grab'
  })

  canvas.addEventListener('pointerleave', () => {
    if (!drag) {
      hovered = null
      tip.hidden = true
      draw()
    }
  })

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault()
    const rect = canvas.getBoundingClientRect()
    const mx = event.clientX - rect.left
    const my = event.clientY - rect.top
    const factor = Math.exp(-event.deltaY * 0.0015)
    const nextK = Math.max(0.12, Math.min(6, pan.k * factor))
    const ratio = nextK / pan.k
    pan.x = mx - width / 2 - ((mx - width / 2 - pan.x) * ratio)
    pan.y = my - height / 2 - ((my - height / 2 - pan.y) * ratio)
    pan.k = nextK
    draw()
  }, { passive: false })

  const observer = new ResizeObserver(() => resize())
  observer.observe(root)

  async function load(session) {
    const token = ++loadToken
    stats.textContent = '正在读取图谱…'
    try {
      const graph = await api.graph(session ?? getSession())
      if (token !== loadToken) return
      setData(graph)
    } catch (error) {
      if (token !== loadToken) return
      stats.textContent = `图谱读取失败：${error?.message ?? error}`
    }
  }

  return {
    load,
    reload: () => load(getSession()),
    destroy: () => { cancelAnimationFrame(simRaf); observer.disconnect() },
    redraw: draw,
  }
}
