import { cloneElement, useId, useState } from 'react'
import type { FocusEvent, KeyboardEvent, MouseEvent, ReactElement, ReactNode } from 'react'
import { cx } from '../cx.ts'
import { mergeDescribedBy } from '../behavior/aria.ts'

interface TooltipChildProps {
  'aria-describedby'?: string | undefined
  onMouseEnter?: (event: MouseEvent<HTMLElement>) => void
  onMouseLeave?: (event: MouseEvent<HTMLElement>) => void
  onFocus?: (event: FocusEvent<HTMLElement>) => void
  onBlur?: (event: FocusEvent<HTMLElement>) => void
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void
}

export interface TooltipProps {
  /** 悬停/聚焦时显示的一句说明。 */
  label: ReactNode
  /** 单个可交互子元素（按钮、链接、图标）；会被补上 aria-describedby 与事件。 */
  children: ReactElement
  className?: string | undefined
  id?: string | undefined
}

/**
 * 轻量的悬停/聚焦提示：补 aria-describedby、Escape 收起，气泡用 `.ds-tooltip`。
 * 只做提示，不承载唯一信息；不负责视口边缘定位（气泡贴在锚点下方，由 CSS 负责）。
 */
export function Tooltip({ label, children, className, id }: TooltipProps) {
  const autoId = useId()
  const tooltipId = id ?? `${autoId}-tooltip`
  const [open, setOpen] = useState(false)
  const child = children as ReactElement<TooltipChildProps>
  const childProps = child.props
  const show = (): void => { setOpen(true) }
  const hide = (): void => { setOpen(false) }
  const anchor = cloneElement(child, {
    // 气泡未渲染时不挂指向不存在 id 的 describedby（避免悬空引用）。
    'aria-describedby': open
      ? mergeDescribedBy(childProps['aria-describedby'], tooltipId)
      : childProps['aria-describedby'],
    onMouseEnter: (event: MouseEvent<HTMLElement>) => {
      childProps.onMouseEnter?.(event)
      show()
    },
    onMouseLeave: (event: MouseEvent<HTMLElement>) => {
      childProps.onMouseLeave?.(event)
      hide()
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      childProps.onFocus?.(event)
      show()
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      childProps.onBlur?.(event)
      hide()
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      childProps.onKeyDown?.(event)
      if (event.key === 'Escape') hide()
    },
  })
  return (
    <span className={cx('ds-tooltip-anchor', className)} onMouseLeave={hide}>
      {anchor}
      {open && (
        <span id={tooltipId} role="tooltip" className="ds-tooltip">
          {label}
        </span>
      )}
    </span>
  )
}
