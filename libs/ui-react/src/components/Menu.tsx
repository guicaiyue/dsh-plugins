import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives'
import { cx } from '../cx.ts'
import { rovingKeydown } from '../behavior/keyboard.ts'
import { Button } from './Button.tsx'

export interface MenuItem {
  value: string
  label: ReactNode
  disabled?: boolean
  /** 危险动作（红色）。 */
  danger?: boolean
}

export interface MenuProps {
  /** 触发按钮与菜单的可访问名称。 */
  label: string
  trigger: ReactNode
  items: readonly MenuItem[]
  onSelect: (value: string) => void
  align?: 'start' | 'end'
  variant?: 'neutral' | 'ghost'
  size?: 'sm' | 'md'
  disabled?: boolean
  className?: string | undefined
  menuClassName?: string | undefined
}

/**
 * 下拉菜单（`.ds-menu`，role=menu/menuitem）。
 *
 * 行为：打开时聚焦首个可用项；上下箭头/Home/End 漫游（跳过 disabled、回绕）；
 * Escape 关闭并把焦点还给触发按钮；Tab 关闭并让焦点继续前进；点击外部关闭
 * （复用宿主 `useDismissOnOutsidePointer`）；选中后先归还焦点再回调 onSelect。
 * 菜单是模态层的前台（role=menu 在宿主 modalSelector 里），不会连带关掉背后对话框。
 */
export function Menu({
  label,
  trigger,
  items,
  onSelect,
  align = 'start',
  variant = 'neutral',
  size = 'md',
  disabled = false,
  className,
  menuClassName,
}: MenuProps) {
  const [open, setOpen] = useState(false)
  const baseId = useId()
  const menuId = `${baseId}-menu`
  const rootRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const itemsRef = useRef(items)
  itemsRef.current = items

  useDismissOnOutsidePointer(rootRef, open, setOpen)

  // 只在「打开」这一刻聚焦首个可用项；items 每次渲染换数组不应重新抢焦点。
  useEffect(() => {
    if (!open) return
    const first = itemsRef.current.findIndex((item) => item.disabled !== true)
    if (first >= 0) itemRefs.current[first]?.focus()
  }, [open])

  const closeAndFocusTrigger = (): void => {
    setOpen(false)
    triggerRef.current?.focus()
  }

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeAndFocusTrigger()
      return
    }
    if (event.key === 'Tab') {
      setOpen(false)
      return
    }
    const active = document.activeElement
    const current = itemRefs.current.findIndex((element) => element === active)
    rovingKeydown(event, {
      count: items.length,
      current: current >= 0 ? current : -1,
      orientation: 'vertical',
      isDisabled: (index) => items[index]?.disabled === true,
      onMove: (next) => { itemRefs.current[next]?.focus() },
    })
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
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        iconAfter={<span aria-hidden="true">▾</span>}
        onClick={() => setOpen((value) => !value)}
      >
        {trigger}
      </Button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          className={cx('ds-menu', menuClassName)}
          data-state="open"
          onKeyDown={onMenuKeyDown}
        >
          {items.map((item, index) => (
            <button
              key={item.value}
              ref={(element) => { itemRefs.current[index] = element }}
              type="button"
              role="menuitem"
              className={cx('ds-menu__item', item.danger === true && 'ds-menu__item--danger')}
              disabled={item.disabled === true}
              aria-disabled={item.disabled === true ? true : undefined}
              onClick={() => {
                if (item.disabled === true) return
                triggerRef.current?.focus()
                setOpen(false)
                onSelect(item.value)
              }}
            >
              <span className="ds-menu__label">{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
