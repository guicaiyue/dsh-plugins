import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives'
import { cx } from '../cx.ts'
import { getFocusable } from '../behavior/focus.ts'
import { Button } from './Button.tsx'

export interface PopoverProps {
  /** 触发按钮与面板的可访问名称。 */
  label: string
  trigger: ReactNode
  children: ReactNode
  variant?: 'neutral' | 'ghost'
  size?: 'sm' | 'md'
  align?: 'start' | 'end'
  disabled?: boolean
  className?: string | undefined
  panelClassName?: string | undefined
}

/**
 * 非模态锚定面板（`.ds-popover`，role=dialog 但不设 aria-modal、不锁焦点）。
 * 打开时聚焦面板内首个可聚焦元素（没有就聚焦面板）；Escape 关闭并归还焦点到触发按钮；
 * 点击外部关闭（宿主 `useDismissOnOutsidePointer`）。定位由 `.ds-menu-anchor` 的 CSS 负责。
 */
export function Popover({
  label,
  trigger,
  children,
  variant = 'neutral',
  size = 'md',
  align = 'start',
  disabled = false,
  className,
  panelClassName,
}: PopoverProps) {
  const [open, setOpen] = useState(false)
  const baseId = useId()
  const panelId = `${baseId}-popover`
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const childrenRef = useRef(children)
  childrenRef.current = children

  useDismissOnOutsidePointer(rootRef, open, setOpen)

  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (panel === null) return
    const first = getFocusable(panel)[0] ?? panel
    first.focus()
  }, [open])

  const closeAndFocusTrigger = (): void => {
    setOpen(false)
    triggerRef.current?.focus()
  }

  const onPanelKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeAndFocusTrigger()
    }
  }

  return (
    <div
      ref={rootRef}
      className={cx('ds-menu-anchor', align === 'end' && 'ds-menu-anchor--end', className)}
    >
      <Button
        ref={triggerRef}
        variant={variant}
        size={size}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        {trigger}
      </Button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label={label}
          className={cx('ds-popover', panelClassName)}
          data-state="open"
          tabIndex={-1}
          onKeyDown={onPanelKeyDown}
        >
          {children}
        </div>
      )}
    </div>
  )
}
