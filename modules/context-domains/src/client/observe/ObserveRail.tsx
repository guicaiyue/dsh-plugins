import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type UIEvent as ReactUIEvent } from 'react'
import { TipButton } from './ObserveTip.tsx'

import { computeNodeLayout, stepRail, targetScrollTop, type ObserveRailItem } from './rail-state.ts'
export type { ObserveRailItem } from './rail-state.ts'

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}

function scheduleFrame(run: () => void): () => void {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(run)
    return () => { if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id) }
  }
  const id = setTimeout(run, 16)
  return () => clearTimeout(id)
}

function initialLayout(count: number, trackHeight: number): ReturnType<typeof computeNodeLayout> {
  const total = Math.max(1, count)
  const centers = Array.from({ length: count }, (_, i) => ((i + 0.5) / total) * trackHeight)
  return computeNodeLayout(centers, trackHeight, trackHeight)
}

function layoutEquals(a: ReturnType<typeof computeNodeLayout>, b: ReturnType<typeof computeNodeLayout>): boolean {
  return a.hitHeight === b.hitHeight && a.nodeSize === b.nodeSize && a.centersPx.length === b.centersPx.length
    && a.centersPx.every((v, i) => Math.abs(v - (b.centersPx[i] ?? 0)) < 0.25)
}

/**
 * 右侧分区滚动布局：左列 `.cdx-so-pane-scroll` 是独立滚动容器（隐藏原生滚动条），右列 18px 轨道独立布局列不盖正文。
 * 触发与内容 DOM 关联：条目节点带 `data-so-item`（索引顺序与 items 一致），位置在 rAF 里按 DOM 实测换算。
 */
export function ObservePaneBody({
  items,
  label,
  active = true,
  children,
}: {
  readonly items: readonly ObserveRailItem[]
  readonly label: string
  readonly active?: boolean
  readonly children: ReactNode
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const laneRef = useRef<HTMLDivElement | null>(null)
  const nodeDotRefs = useRef<Array<HTMLSpanElement | null>>([])
  const ringRefs = useRef<Array<HTMLSpanElement | null>>([])
  const metricsRef = useRef<{ centers: number[]; contentHeight: number }>({ centers: [], contentHeight: 0 })
  const seenRef = useRef<number[]>([])
  const primedRef = useRef(false)
  const rafCancelRef = useRef<(() => void) | null>(null)
  const scheduledRef = useRef(false)
  const itemsRef = useRef(items)
  itemsRef.current = items

  const [layout, setLayout] = useState(() => initialLayout(items.length, 520))
  const [currentIndex, setCurrentIndex] = useState(0)

  const runMeasure = useCallback(() => {
    scheduledRef.current = false
    const scrollEl = scrollRef.current
    if (scrollEl === null || !active) return
    const itemEls = Array.from(scrollEl.querySelectorAll('[data-so-item]'))
    const clientHeight = scrollEl.clientHeight > 0 ? scrollEl.clientHeight : 800
    const contentHeight = scrollEl.scrollHeight > 0 ? scrollEl.scrollHeight : Math.max(1, itemEls.length * 120)
    const top = Number.isFinite(scrollEl.scrollTop) ? scrollEl.scrollTop : 0
    const scrollRect = typeof scrollEl.getBoundingClientRect === 'function'
      ? scrollEl.getBoundingClientRect()
      : { top: 0, height: 0 }
    const centers = itemEls.map((el, i) => {
      const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null
      if (rect !== null && (rect.height > 0 || rect.width > 0 || rect.top !== 0)) {
        return rect.top - scrollRect.top + top + rect.height / 2
      }
      return ((i + 0.5) / Math.max(1, itemEls.length)) * contentHeight
    })
    metricsRef.current = { centers, contentHeight }
    const laneEl = laneRef.current
    const trackHeight = laneEl !== null && laneEl.clientHeight > 0
      ? laneEl.clientHeight
      : (scrollEl.clientHeight > 0 ? scrollEl.clientHeight : 520)
    const nextLayout = computeNodeLayout(centers, contentHeight, trackHeight)
    setLayout((prev) => (layoutEquals(prev, nextLayout) ? prev : nextLayout))

    const reduceMotion = prefersReducedMotion() || !primedRef.current
    primedRef.current = true
    const result = stepRail({ centers, scrollTop: top, clientHeight, seen: seenRef.current, reduceMotion })
    seenRef.current = result.seen
    setCurrentIndex((prev) => (prev === result.currentIndex ? prev : result.currentIndex))

    for (const idx of result.pulseIndices) {
      const dot = nodeDotRefs.current[idx]
      if (dot === null || dot === undefined || typeof dot.animate !== 'function') continue
      dot.animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }],
        { duration: 260, easing: 'ease-out' },
      )
      const ring = ringRefs.current[idx]
      if (ring !== undefined && ring !== null && typeof ring.animate === 'function') {
        ring.animate(
          [{ transform: 'scale(1)', opacity: 0.6 }, { transform: 'scale(2.4)', opacity: 0 }],
          { duration: 420, easing: 'ease-out' },
        )
      }
    }
  }, [active])

  const scheduleMeasure = useCallback(() => {
    if (scheduledRef.current || !active) return
    scheduledRef.current = true
    rafCancelRef.current = scheduleFrame(() => {
      rafCancelRef.current = null
      runMeasure()
    })
  }, [active, runMeasure])

  // 条目数、过滤、active 切换后重置 seen（新内容重新按当前位置算一次状态与初始脉冲）。
  useEffect(() => {
    seenRef.current = []
    primedRef.current = false
    setLayout((prev) => (prev.centersPx.length === items.length ? prev : initialLayout(items.length, 520)))
    scheduleMeasure()
    return () => {
      rafCancelRef.current?.()
      rafCancelRef.current = null
      scheduledRef.current = false
    }
  }, [items.length, items[0]?.key, active, scheduleMeasure])

  // 窗口 resize 时重新换算节点位置。
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onResize = (): void => scheduleMeasure()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [scheduleMeasure])

  const onScroll = (_event: ReactUIEvent<HTMLDivElement>): void => scheduleMeasure()

  const onScrollKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const el = scrollRef.current
    if (el === null) return
    const step = 64
    const page = el.clientHeight > 0 ? el.clientHeight : 400
    let delta: number | undefined
    if (event.key === 'ArrowDown') delta = step
    else if (event.key === 'ArrowUp') delta = -step
    else if (event.key === 'PageDown') delta = page
    else if (event.key === 'PageUp') delta = -page
    if (delta !== undefined) {
      event.preventDefault()
      const maxTop = Math.max(0, (el.scrollHeight > 0 ? el.scrollHeight : page * 2) - page)
      el.scrollTop = Math.max(0, Math.min(maxTop, el.scrollTop + delta))
      scheduleMeasure()
    }
  }

  const clickNode = (index: number): void => {
    const el = scrollRef.current
    if (el === null) return
    const itemEls = Array.from(el.querySelectorAll('[data-so-item]'))
    const targetEl = itemEls[index] as HTMLElement | undefined
    const clientHeight = el.clientHeight > 0 ? el.clientHeight : 800
    const contentHeight = el.scrollHeight > 0 ? el.scrollHeight : metricsRef.current.contentHeight
    const top = el.scrollTop
    let centerContent: number
    if (targetEl !== undefined && typeof targetEl.getBoundingClientRect === 'function') {
      const rect = targetEl.getBoundingClientRect()
      const elRect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : { top: 0 }
      centerContent = (rect.height > 0 || rect.width > 0 || rect.top !== 0)
        ? rect.top - elRect.top + top + rect.height / 2
        : ((index + 0.5) / Math.max(1, items.length)) * (contentHeight > 0 ? contentHeight : clientHeight)
    } else {
      centerContent = ((index + 0.5) / Math.max(1, items.length)) * clientHeight
    }
    el.scrollTop = targetScrollTop(centerContent, clientHeight, contentHeight > 0 ? contentHeight : clientHeight * 2)
    scheduleMeasure()
  }

  const count = items.length
  const shownLayout = layout.centersPx.length === count ? layout : initialLayout(count, 520)
  const fillPx = currentIndex >= 0 && currentIndex < shownLayout.centersPx.length ? (shownLayout.centersPx[currentIndex] ?? 0) : 0

  return (
    <>
      <div
        ref={scrollRef}
        className="cdx-so-pane-scroll"
        tabIndex={0}
        aria-label={label}
        onScroll={onScroll}
        onKeyDown={onScrollKeyDown}
      >
        {children}
      </div>
      <div className="cdx-so-rail" role="group" aria-label={`${label} 滚动脉冲轨道`}>
        <div
          ref={laneRef}
          className="cdx-so-rail-lane"
          style={{
            '--cdx-hit-h': `${shownLayout.hitHeight}px`,
            '--cdx-dot-size': `${shownLayout.nodeSize}px`,
          } as CSSProperties}
        >
          <div className="cdx-so-rail-track" />
          <div
            className="cdx-so-rail-fill"
            style={{ '--cdx-rail-fill': `${fillPx.toFixed(2)}px` } as CSSProperties}
          />
          {items.map((item, index) => {
            const yPx = shownLayout.centersPx[index] ?? 0
            const passed = index <= currentIndex
            return (
              <TipButton
                key={item.key}
                tip={item.tip}
                className={index === currentIndex ? 'cdx-so-rail-node is-active' : passed ? 'cdx-so-rail-node is-passed' : 'cdx-so-rail-node'}
                onClick={() => clickNode(index)}
                ariaLabel={item.tip}
                extraStyle={{ '--cdx-node-top': `${yPx.toFixed(2)}px` } as CSSProperties}
              >
                <span
                  ref={(el) => { ringRefs.current[index] = el }}
                  className="cdx-so-rail-pulse-ring"
                  aria-hidden="true"
                />
                <span
                  ref={(el) => { nodeDotRefs.current[index] = el }}
                  className="cdx-so-rail-dot"
                  aria-hidden="true"
                />
              </TipButton>
            )
          })}
        </div>
      </div>
    </>
  )
}
