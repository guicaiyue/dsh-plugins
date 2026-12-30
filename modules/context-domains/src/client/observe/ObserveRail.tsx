import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type UIEvent as ReactUIEvent } from 'react'

/** 滚动进度 = scrollTop / (scrollHeight - clientHeight)，夹在 [0, 1]（内容不溢出时为 0）。 */
export function computeScrollProgress(scrollTop: number, clientHeight: number, scrollHeight: number): number {
  const maxTop = scrollHeight - clientHeight
  if (!(maxTop > 0)) return 0
  const ratio = (Number.isFinite(scrollTop) ? scrollTop : 0) / maxTop
  return Math.max(0, Math.min(1, ratio))
}

/**
 * v5 右侧分区滚动布局：左列 `.cdx-so-pane-scroll` 是独立滚动容器（隐藏原生滚动条、支持键盘滚动），
 * 右列 18px 细轨只保留底轨 `.cdx-so-rail-track` 与按滚动进度填充 `.cdx-so-rail-fill`（无圆球节点/脉冲/提示）。
 * 填充比例由 CSS 0.16s ease-out 平滑过渡（prefers-reduced-motion 关闭过渡），进度在 onScroll 里同步更新。
 */
export function ObservePaneBody({
  label,
  active = true,
  children,
}: {
  readonly label: string
  readonly active?: boolean
  readonly children: ReactNode
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const metricsRef = useRef({ top: 0, clientHeight: 0, scrollHeight: 0 })
  const [progress, setProgress] = useState(0)

  const syncProgress = useCallback((target?: HTMLDivElement | null) => {
    const el = target ?? scrollRef.current
    if (el !== null && el.clientHeight > 0) {
      metricsRef.current = {
        top: Number.isFinite(el.scrollTop) ? el.scrollTop : 0,
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight > 0 ? el.scrollHeight : el.clientHeight,
      }
    }
    const { top, clientHeight, scrollHeight } = metricsRef.current
    const next = computeScrollProgress(top, clientHeight, scrollHeight)
    setProgress((prev) => (Math.abs(prev - next) < 0.0005 ? prev : next))
  }, [])

  useEffect(() => {
    syncProgress(scrollRef.current)
  }, [active, syncProgress])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onResize = (): void => syncProgress(scrollRef.current)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [syncProgress])

  const onScroll = (event: ReactUIEvent<HTMLDivElement>): void => syncProgress(event.currentTarget ?? scrollRef.current)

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
      syncProgress(el)
    }
  }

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
      <div className="cdx-so-rail" aria-hidden="true">
        <div className="cdx-so-rail-track" />
        <div
          className="cdx-so-rail-fill"
          style={{ '--cdx-rail-fill': `${(progress * 100).toFixed(2)}%` } as CSSProperties}
        />
      </div>
    </>
  )
}
