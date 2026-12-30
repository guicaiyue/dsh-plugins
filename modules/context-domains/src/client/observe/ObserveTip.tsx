import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'

/** 设计库 dmw7y89qghvh3「悬停提示」延迟（指针停 400ms 才出气泡）。 */
export const OBSERVE_TIP_DELAY_MS = 400

const EDGE_MARGIN = 8
const POINTER_GAP = 8
const TIP_MAX_WIDTH = 384

interface TipPos {
  readonly x: number
  readonly y: number
  readonly place: 'top' | 'bottom'
  readonly arrow: number
}

function rectOf(node: unknown, fallback: { left: number; top: number; width: number; height: number }) {
  const target = node as { getBoundingClientRect?: () => DOMRect } | null
  if (typeof target?.getBoundingClientRect !== 'function') return fallback
  const rect = target.getBoundingClientRect()
  if (rect.width > 0 || rect.height > 0) return rect
  return fallback
}

/**
 * 轨道圆球节点用的悬停/聚焦提示触发器（设计库「悬停提示」dmw7y89qghvh3）：深色气泡 + 箭头，固定定位层 position: fixed。
 * 节点本体为 role="button" + tabIndex=0 的精确小圆球命中区（避免 24px 共享按钮在密集节点轨道里互相遮挡点击），支持 Enter/Space 触发点击。
 * 固定定位相对视口绘制、不被内容区 overflow 裁掉（祖先无 transform），且不 import react-dom 保持页面块只 require 宿主 React。
 * 触发按钮不写原生 title；悬停 400ms 后出气泡，mouseleave 即收；focus 立即显示、blur 收起；window Escape、resize、任意滚动（捕获）都收起。
 * 气泡锚在节点上方居中（节点小，箭头正对节点中心）；左右贴边 clamp 到视口内、上方放不下翻到下方。
 */
export function TipButton({
  tip,
  className,
  children,
  onClick,
  ariaLabel,
  extraStyle,
}: {
  readonly tip: string
  readonly className?: string
  readonly children?: ReactNode
  readonly onClick?: () => void
  readonly ariaLabel?: string
  readonly extraStyle?: CSSProperties
}) {
  const tipId = useId()
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const tipRef = useRef<HTMLDivElement | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [pos, setPos] = useState<TipPos | null>(null)

  const clearTimer = (): void => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
  }

  const computePos = (): TipPos => {
    const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1024
    const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800
    const anchorRect = rectOf(anchorRef.current, { left: 160, top: 160, width: 18, height: 12 })
    const estW = Math.min(TIP_MAX_WIDTH, vw - EDGE_MARGIN * 2)
    const bubbleRect = rectOf(tipRef.current, { left: 0, top: 0, width: estW, height: 32 })
    const bw = Math.min(estW, bubbleRect.width > 0 ? bubbleRect.width : estW)
    const bh = bubbleRect.height > 0 ? bubbleRect.height : 32
    const ax = anchorRect.left + anchorRect.width / 2
    const place: TipPos['place'] = anchorRect.top - POINTER_GAP - bh >= EDGE_MARGIN ? 'top' : 'bottom'
    const anchorBottom = anchorRect.top + anchorRect.height
    const y = place === 'top'
      ? anchorRect.top - POINTER_GAP - bh
      : Math.max(EDGE_MARGIN, Math.min(vh - bh - EDGE_MARGIN, anchorBottom + POINTER_GAP))
    const x = Math.max(EDGE_MARGIN, Math.min(vw - bw - EDGE_MARGIN, ax - bw / 2))
    const arrow = Math.max(12, Math.min(bw - 12, ax - x))
    return { x: Math.round(x), y: Math.round(y), place, arrow: Math.round(arrow) }
  }

  useEffect(() => () => {
    if (timerRef.current !== undefined) clearTimeout(timerRef.current)
  }, [])

  useEffect(() => {
    if (pos === null) return undefined
    setPos((prev) => {
      if (prev === null) return prev
      const next = computePos()
      return next.x === prev.x && next.y === prev.y && next.place === prev.place ? prev : next
    })
    const hide = (): void => setPos(null)
    const onKeyDown = (event: { key?: string }): void => {
      if (event.key === 'Escape') setPos(null)
    }
    window.addEventListener('resize', hide)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('resize', hide)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [pos !== null])

  const onMouseEnter = (_event: ReactMouseEvent<HTMLElement>): void => {
    clearTimer()
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined
      setPos(computePos())
    }, OBSERVE_TIP_DELAY_MS)
  }

  const hideNow = (): void => {
    clearTimer()
    setPos(null)
  }

  return (
    <>
      <span
        ref={anchorRef}
        className={className}
        style={extraStyle}
        role="button"
        tabIndex={0}
        data-tip={tip}
        aria-label={ariaLabel ?? tip}
        aria-describedby={pos !== null ? tipId : undefined}
        onClick={() => onClick?.()}
        onMouseEnter={onMouseEnter}
        onMouseLeave={hideNow}
        onKeyDown={(event: { key?: string; preventDefault?: () => void }) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault?.()
            onClick?.()
          }
        }}
        onFocus={() => {
          clearTimer()
          setPos(computePos())
        }}
        onBlur={hideNow}
      >
        {children}
      </span>
      {pos !== null && (
        <div
          id={tipId}
          ref={tipRef}
          role="tooltip"
          className="dsh-ds cdx-so-tip-pop"
          data-placement={pos.place}
          style={{
            '--cdx-tip-x': `${pos.x}px`,
            '--cdx-tip-y': `${pos.y}px`,
            '--cdx-arrow-x': `${pos.arrow}px`,
          } as CSSProperties}
        >
          {tip}
        </div>
      )}
    </>
  )
}
