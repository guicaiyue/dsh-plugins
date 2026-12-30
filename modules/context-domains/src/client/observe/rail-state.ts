export interface ObserveRailItem {
  readonly key: string
  readonly tip: string
}

/** 设计库 anim3b-scroll-pulse 的节点位置比例（条目中心在内容总高中的占比，clamp 在 [0,1]）。 */
export function computeRailPositions(centers: readonly number[], contentHeight: number): number[] {
  if (centers.length === 0) return []
  const total = contentHeight > 0 ? contentHeight : 1
  return centers.map((c) => Math.max(0, Math.min(1, (Number.isFinite(c) ? c : 0) / total)))
}

/** 当前节点 = 最后一个「中心点 ≤ 视口中心」的节点；都还没越过中线时落到第 0 个节点。 */
export function computeCurrentIndex(centers: readonly number[], scrollTop: number, clientHeight: number): number {
  if (centers.length === 0) return -1
  const mid = scrollTop + clientHeight * 0.5
  let idx = 0
  for (let i = 0; i < centers.length; i += 1) {
    if ((centers[i] ?? Infinity) <= mid) idx = i
  }
  return idx
}

/**
 * 纯函数：按 scrollTop/clientHeight 推进轨道状态（rAF 回调里每次调用一次）。
 * - currentIndex：最后一个中心 ≤ 视口中心的节点；
 * - 新节点中心进入视口 [45%, 55%] 区间且未在 seen 中时记一次 pulse（每节点只触发一次）；
 * - 节点中心移出 [25%, 75%] 外圈后从 seen 移除，滚回去再滚下来（或反向离开再回来）会重新触发；
 * - reduceMotion=true 时只更新 currentIndex / seen，不返回任何脉冲。
 */
export function stepRail(input: {
  readonly centers: readonly number[]
  readonly scrollTop: number
  readonly clientHeight: number
  readonly seen?: Iterable<number>
  readonly reduceMotion?: boolean
}): { currentIndex: number; seen: number[]; pulseIndices: number[] } {
  const { centers, scrollTop, clientHeight } = input
  const h = clientHeight > 0 ? clientHeight : 1
  const seenSet = new Set<number>(input.seen ?? [])
  const pulseIndices: number[] = []
  centers.forEach((c, i) => {
    const viewportY = c - scrollTop
    if (viewportY < h * 0.25 || viewportY > h * 0.75) {
      seenSet.delete(i)
    }
  })
  centers.forEach((c, i) => {
    const viewportY = c - scrollTop
    if (viewportY >= h * 0.45 && viewportY <= h * 0.55 && !seenSet.has(i)) {
      seenSet.add(i)
      if (input.reduceMotion !== true) pulseIndices.push(i)
    }
  })
  return { currentIndex: computeCurrentIndex(centers, scrollTop, clientHeight), seen: [...seenSet].sort((a, b) => a - b), pulseIndices }
}

/** 填充线比例 = 当前节点在轨道上的位置比例（顶部到当前节点之间填品牌色）。 */
export function computeRailFillRatio(currentIndex: number, positions: readonly number[]): number {
  if (currentIndex < 0 || positions.length === 0) return 0
  return Math.max(0, Math.min(1, positions[Math.min(currentIndex, positions.length - 1)] ?? 0))
}

export function targetScrollTop(itemCenterContent: number, clientHeight: number, scrollHeight: number): number {
  const maxTop = Math.max(0, scrollHeight - clientHeight)
  return Math.max(0, Math.min(maxTop, itemCenterContent - clientHeight * 0.5))
}

export interface RailNodeLayout {
  /** 重排后各节点在轨道上的圆心像素坐标（px，单调不减且在轨道内）。 */
  readonly centersPx: number[]
  /** 自适应后的命中框高度（px，桌面轨道最小 4px）。 */
  readonly hitHeight: number
  /** 自适应后的圆球视觉直径（px，不超过命中高度）。 */
  readonly nodeSize: number
}

export const RAIL_MIN_HIT_HEIGHT = 4
export const RAIL_BASE_HIT_HEIGHT = 12
export const RAIL_BASE_NODE_SIZE = 10
export const RAIL_NODE_GAP = 2

/**
 * 位置重排（relaxation）纯函数：把期望像素位置向原值靠拢地投影到「相邻中心距 ≥ minSepPx」约束集合。
 * 输入期望位置若单调不减，输出严格保持单调不减且相邻间距 ≥ minSepPx；并夹在 [padPx, trackHeight - padPx] 内。
 */
export function relaxNodePositions(
  desiredPx: readonly number[],
  trackHeight: number,
  minSepPx: number,
  padPx = 0,
): number[] {
  const n = desiredPx.length
  if (n === 0) return []
  const track = trackHeight > 0 ? trackHeight : 1
  const lo = Math.max(0, padPx)
  const hi = Math.max(lo, track - lo)
  const clamp = (v: number): number => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo))
  if (n === 1) return [clamp(desiredPx[0] ?? lo)]

  const ys = desiredPx.map(clamp)
  for (let i = 1; i < n; i += 1) {
    ys[i] = Math.max(ys[i] ?? 0, (ys[i - 1] ?? 0) + minSepPx)
  }
  if ((ys[n - 1] ?? 0) > hi) {
    ys[n - 1] = hi
    for (let i = n - 2; i >= 0; i -= 1) {
      ys[i] = Math.min(ys[i] ?? 0, (ys[i + 1] ?? 0) - minSepPx)
    }
  }
  // 若极端输入使首点低于 lo（浮点边界），整体平移进界内（跨度已按 layout 公式保证放得下）。
  const first = ys[0] ?? lo
  if (first < lo) {
    const shift = lo - first
    for (let i = 0; i < n; i += 1) ys[i] = (ys[i] ?? lo) + shift
  }
  return ys
}

/**
 * 计算轨道节点布局：先按条目内容位置得到期望比例位置，再做重排保证相邻圆心间距 ≥ 命中高度（空间够时 ≥ 命中高度+2px），
 * 并按轨道高度/条目数自适应缩小命中框高度与圆球直径。极端密集（槽位 < 4px）时优先保证命中框互不重叠。
 */
export function computeNodeLayout(
  centersContent: readonly number[],
  contentHeight: number,
  trackHeight: number,
  options: {
    readonly baseHitHeight?: number
    readonly baseNodeSize?: number
    readonly minHitHeight?: number
    readonly gap?: number
  } = {},
): RailNodeLayout {
  const n = centersContent.length
  if (n === 0) return { centersPx: [], hitHeight: 0, nodeSize: 0 }
  const track = trackHeight > 0 ? trackHeight : 500
  const baseHit = options.baseHitHeight ?? RAIL_BASE_HIT_HEIGHT
  const minHit = options.minHitHeight ?? RAIL_MIN_HIT_HEIGHT
  const baseNode = options.baseNodeSize ?? RAIL_BASE_NODE_SIZE
  const gap = options.gap ?? RAIL_NODE_GAP

  const slot = track / n
  const rawHit = slot - gap
  const fitsFullGap = rawHit >= minHit
  const hitHeight = fitsFullGap ? Math.min(baseHit, rawHit) : Math.min(minHit, slot)
  // 空间足够时 step = hitHeight + gap；极密槽位下退到 minSep = slot（>= hitHeight）仍保证中心距 ≥ 命中高度。
  const minSep = fitsFullGap ? hitHeight + gap : Math.max(hitHeight, slot)

  const ratios = computeRailPositions(centersContent, contentHeight > 0 ? contentHeight : track)
  const desiredPx = ratios.map((r) => r * track)
  const centersPx = relaxNodePositions(desiredPx, track, minSep, hitHeight / 2)
  const nodeSize = Math.max(1, Math.min(baseNode, hitHeight))
  return { centersPx, hitHeight, nodeSize }
}
