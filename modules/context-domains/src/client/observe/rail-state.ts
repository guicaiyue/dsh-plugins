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
