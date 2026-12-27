import { useId, useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { cx } from '../cx.ts'
import { rovingKeydown } from '../behavior/keyboard.ts'
import { useReducedMotion } from '../use-reduced-motion.ts'

export interface TabItem {
  value: string
  label: ReactNode
  disabled?: boolean
}

export interface TabsProps {
  items: readonly TabItem[]
  /** 当前选中项的 value（受控）。 */
  value: string
  onChange: (value: string) => void
  /** tablist 的可访问名称。 */
  label: string
  variant?: 'line' | 'pill'
  /** 面板 id 生成器；提供时给 tab 补 aria-controls。 */
  panelId?: ((value: string) => string) | undefined
  className?: string | undefined
}

/**
 * 标签栏（`.ds-tabs`，role=tablist/tab，自动激活）。
 * 键盘：左右/上下箭头、Home/End 移动选中并聚焦（跳过 disabled、到边界回绕）。
 */
export function Tabs({ items, value, onChange, label, variant = 'line', panelId, className }: TabsProps) {
  const baseId = useId()
  const reduced = useReducedMotion()
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const current = items.findIndex((item) => item.value === value)
  const isDisabled = (index: number): boolean => items[index]?.disabled === true
  const fallbackIndex = current >= 0
    ? -1
    : items.findIndex((item) => item.disabled !== true)

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    rovingKeydown(event, {
      count: items.length,
      current: index,
      isDisabled,
      onMove: (next) => {
        const item = items[next]
        if (item === undefined) return
        if (item.value !== value) onChange(item.value)
        const element = refs.current[next]
        element?.focus()
        if (element !== null && element !== undefined && reduced === false) {
          element.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
        }
      },
    })
  }

  return (
    <div
      className={cx('ds-tabs', variant === 'pill' && 'ds-tabs--pill', className)}
      role="tablist"
      aria-label={label}
    >
      {items.map((item, index) => {
        const selected = item.value === value
        const tabIndex = selected || (fallbackIndex === index) ? 0 : -1
        return (
          <button
            key={item.value}
            ref={(element) => { refs.current[index] = element }}
            type="button"
            role="tab"
            id={panelId === undefined ? undefined : `${baseId}-tab-${item.value}`}
            aria-controls={panelId?.(item.value)}
            aria-selected={selected}
            tabIndex={tabIndex}
            disabled={item.disabled === true}
            className={cx('ds-tabs__tab', selected && 'is-selected')}
            onClick={() => { if (item.disabled !== true && item.value !== value) onChange(item.value) }}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}
