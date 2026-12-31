import { useEffect, useRef, useState, type CSSProperties } from 'react'

const POP_WIDTH_PX = 212
const POP_GAP_PX = 8
const EDGE_MARGIN_PX = 12
const ARROW_SIZE_PX = 9
const DIALOG_ROLE_PROPS = { role: 'dialog' } as const

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}

interface PopPos {
  readonly left: number
  readonly top: number
  readonly arrowLeft: number
  readonly place: 'bottom' | 'top'
}

/**
 * 设计库 dmw6udp7ku4pt「说明气泡」：每段正文前的圆形段号按钮，
 * 悬停/聚焦/点击在其下方 8px 弹出说明气泡（212px 白底、1px 边框、圆角、阴影、9px 旋转 45° 箭头），
 * 点气泡外部 / Escape 关闭，`aria-haspopup="dialog"` + `aria-expanded`，气泡 `role="dialog"`，0.18s ease-out 打开动画。
 * 用 position: fixed 相对视口定位，不被内容区 overflow 裁掉；左右夹在视口内、上方放不下时翻到上方。
 */
export function SegmentExplain({ text, number }: { readonly text: string; readonly number: number }) {
  const wrapRef = useRef<HTMLSpanElement | null>(null)
  const btnRef = useRef<HTMLSpanElement | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)
  const pinnedRef = useRef(false)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<PopPos | null>(null)

  const closeAll = (): void => {
    pinnedRef.current = false
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return undefined
    const computePos = (): PopPos => {
      const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1024
      const vh = typeof window !== 'undefined' && typeof window.innerHeight === 'number' && window.innerHeight > 0 ? window.innerHeight : 800
      const anchor = btnRef.current
      const ar = typeof anchor?.getBoundingClientRect === 'function' ? anchor.getBoundingClientRect() : null
      const rect = ar !== null && (ar.width > 0 || ar.height > 0 || ar.bottom > 0)
        ? ar
        : { left: 160, top: 40, bottom: 58, width: 18, height: 18 }
      const pr = typeof popRef.current?.getBoundingClientRect === 'function' ? popRef.current.getBoundingClientRect() : null
      const bw = pr !== null && pr.width > 0 ? pr.width : POP_WIDTH_PX
      const bh = pr !== null && pr.height > 0 ? pr.height : 72
      const anchorCenterX = rect.left + rect.width / 2
      const left = Math.round(Math.max(EDGE_MARGIN_PX, Math.min(anchorCenterX - bw / 2, vw - bw - EDGE_MARGIN_PX)))
      const belowY = rect.bottom + POP_GAP_PX
      const fitsBelow = belowY + bh <= vh - EDGE_MARGIN_PX
      const place: PopPos['place'] = fitsBelow ? 'bottom' : 'top'
      const top = Math.round(fitsBelow ? belowY : Math.max(EDGE_MARGIN_PX, rect.top - POP_GAP_PX - bh))
      const arrowLeft = Math.round(Math.max(10, Math.min(bw - 10 - ARROW_SIZE_PX, rect.left + rect.width / 2 - left - ARROW_SIZE_PX / 2)))
      return { left, top, arrowLeft, place }
    }
    setPos(computePos())

    const pop = popRef.current
    if (pop !== null && typeof pop.animate === 'function' && !prefersReducedMotion()) {
      pop.animate(
        [{ opacity: 0, transform: 'translateY(-4px) scale(.97)' }, { opacity: 1, transform: 'none' }],
        { duration: 180, easing: 'ease-out' },
      )
    }

    const onOutsideDown = (event: { target?: EventTarget | null }): void => {
      const target = event.target
      if (target !== undefined && target !== null && wrapRef.current?.contains(target as Node) === true) return
      closeAll()
    }
    const onKeyDown = (event: { key?: string }): void => {
      if (event.key === 'Escape') closeAll()
    }
    document.addEventListener('mousedown', onOutsideDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onOutsideDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const togglePinned = (): void => {
    if (pinnedRef.current) closeAll()
    else {
      pinnedRef.current = true
      setOpen(true)
    }
  }

  const onKeyActivate = (event: { key?: string; preventDefault?: () => void }): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault?.()
      togglePinned()
    }
  }

  return (
    <span ref={wrapRef} className="cdx-so-explain-wrap">
      <span
        ref={btnRef}
        role="button"
        tabIndex={0}
        className="cdx-so-explain"
        aria-label={`第 ${number} 段：${text}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onMouseEnter={() => { if (!pinnedRef.current) setOpen(true) }}
        onMouseLeave={() => { if (!pinnedRef.current) setOpen(false) }}
        onFocus={() => { if (!pinnedRef.current) setOpen(true) }}
        onBlur={() => { if (!pinnedRef.current) setOpen(false) }}
        onKeyDown={onKeyActivate}
        onClick={(event: { stopPropagation?: () => void }) => { event.stopPropagation?.(); togglePinned() }}
      >
        {number}
      </span>
      {open && (
        <div
          {...DIALOG_ROLE_PROPS}
          aria-label={`第 ${number} 段来源`}
          ref={popRef}
          data-placement={pos?.place ?? 'bottom'}
          className="dsh-ds cdx-so-explain-bubble"
          style={{
            '--cdx-pop-left': `${pos?.left ?? 160}px`,
            '--cdx-pop-top': `${pos?.top ?? 80}px`,
          } as CSSProperties}
        >
          <span
            className="cdx-so-explain-arrow"
            aria-hidden="true"
            style={{ left: `${pos?.arrowLeft ?? 10}px` } as CSSProperties}
          />
          <p className="cdx-so-explain-text">{text}</p>
        </div>
      )}
    </span>
  )
}
