import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from 'react'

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
 * 段级悬停/聚焦提示（设计库「悬停提示」dmw7y89qghvh3）：深色气泡 + 箭头，固定定位层 position: fixed。
 * 固定定位相对视口绘制、不被 .dwc-content 的 overflow:hidden 裁掉（祖先无 transform），且不 import react-dom 保持页面块只 require 宿主 React。
 * 触发文字不写原生 title；悬停 400ms 后出气泡，mouseleave 即收；focus 立即显示、blur 收起；Escape、窗口 resize、任意滚动（捕获阶段）都收起。
 * 气泡按指针位置定位（多行长文本不能按整框顶部居中），键盘 focus 时锚到段第一行顶部居中；左右贴边 clamp 到视口内、上方放不下翻到下方。
 */
export function TipSegment({ text, tip, retired = false }: { text: string; tip: string; retired?: boolean }) {
  const tipId = useId()
  const anchorRef = useRef<HTMLSpanElement | null>(null)
  const tipRef = useRef<HTMLDivElement | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pointerRef = useRef<{ x: number; y: number } | null>(null)
  const modeRef = useRef<'mouse' | 'focus'>('mouse')
  const [pos, setPos] = useState<TipPos | null>(null)

  const clearTimer = (): void => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
  }

  const computePos = (mode: 'mouse' | 'focus'): TipPos => {
    const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1024
    const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800
    const anchorRect = rectOf(anchorRef.current, { left: 160, top: 160, width: 260, height: 20 })
    const estW = Math.min(TIP_MAX_WIDTH, vw - EDGE_MARGIN * 2)
    const bubbleRect = rectOf(tipRef.current, { left: 0, top: 0, width: estW, height: 44 })
    const bw = Math.min(estW, bubbleRect.width > 0 ? bubbleRect.width : estW)
    const bh = bubbleRect.height > 0 ? bubbleRect.height : 44
    const usePointer = mode === 'mouse' && pointerRef.current !== null
    const ax = usePointer && pointerRef.current !== null ? pointerRef.current.x : anchorRect.left + anchorRect.width / 2
    const anchorTop = usePointer && pointerRef.current !== null ? pointerRef.current.y : anchorRect.top
    const anchorBottom = usePointer && pointerRef.current !== null ? pointerRef.current.y : Math.min(anchorRect.top + anchorRect.height, anchorRect.top + 24)
    const place: TipPos['place'] = anchorTop - POINTER_GAP - bh >= EDGE_MARGIN ? 'top' : 'bottom'
    const y = place === 'top'
      ? anchorTop - POINTER_GAP - bh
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
      const next = computePos(modeRef.current)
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

  const onMouseEnter = (event: ReactMouseEvent<HTMLSpanElement>): void => {
    modeRef.current = 'mouse'
    pointerRef.current = Number.isFinite(event?.clientX) && Number.isFinite(event?.clientY)
      ? { x: event.clientX, y: event.clientY }
      : null
    clearTimer()
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined
      setPos(computePos('mouse'))
    }, OBSERVE_TIP_DELAY_MS)
  }

  const onMouseMove = (event: ReactMouseEvent<HTMLSpanElement>): void => {
    if (modeRef.current === 'mouse' && Number.isFinite(event?.clientX) && Number.isFinite(event?.clientY)) {
      pointerRef.current = { x: event.clientX, y: event.clientY }
    }
  }

  const hideNow = (): void => {
    clearTimer()
    setPos(null)
  }

  return (
    <>
      <span
        ref={anchorRef}
        className={retired ? 'cdx-so-seg cdx-so-seg-retired' : 'cdx-so-seg'}
        tabIndex={0}
        data-tip={tip}
        aria-describedby={pos !== null ? tipId : undefined}
        onMouseEnter={onMouseEnter}
        onMouseMove={onMouseMove}
        onMouseLeave={hideNow}
        onFocus={() => {
          modeRef.current = 'focus'
          clearTimer()
          setPos(computePos('focus'))
        }}
        onBlur={hideNow}
      >
        {text}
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
