import { useId, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { cx } from '../cx.ts'
import { rovingKeydown } from '../behavior/keyboard.ts'
import { useReducedMotion } from '../use-reduced-motion.ts'

export interface SegmentedOption {
  value: string
  label: string
  disabled?: boolean
  title?: string
}

export interface SegmentedControlProps {
  options: readonly SegmentedOption[]
  value: string
  onChange: (value: string) => void
  /** tablist 的可访问名称（必填）。 */
  label: string
  size?: 'sm' | 'md'
  panelId?: ((value: string) => string) | undefined
  className?: string | undefined
}

/**
 * 分段控件（`.ds-seg`，role=tablist/tab）。与宿主 SegmentedControl 同一套语义：
 * label 必填、箭头/Home/End 漫游、跳过 disabled；外观按 kit 尺寸阶梯。
 */
export function SegmentedControl({ options, value, onChange, label, size = 'md', panelId, className }: SegmentedControlProps) {
  const baseId = useId()
  const reduced = useReducedMotion()
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const current = options.findIndex((option) => option.value === value)
  const isDisabled = (index: number): boolean => options[index]?.disabled === true
  const fallbackIndex = current >= 0
    ? -1
    : options.findIndex((option) => option.disabled !== true)

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    rovingKeydown(event, {
      count: options.length,
      current: index,
      isDisabled,
      onMove: (next) => {
        const option = options[next]
        if (option === undefined) return
        if (option.value !== value) onChange(option.value)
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
      className={cx('ds-seg', size === 'sm' && 'ds-seg--sm', className)}
      role="tablist"
      aria-label={label}
    >
      {options.map((option, index) => {
        const selected = option.value === value
        const tabIndex = selected || (fallbackIndex === index) ? 0 : -1
        return (
          <button
            key={option.value}
            ref={(element) => { refs.current[index] = element }}
            type="button"
            role="tab"
            id={panelId === undefined ? undefined : `${baseId}-seg-${option.value}`}
            aria-controls={panelId?.(option.value)}
            aria-selected={selected}
            tabIndex={tabIndex}
            title={option.title}
            disabled={option.disabled === true}
            className={cx('ds-seg__item', selected && 'is-selected')}
            onClick={() => { if (option.disabled !== true && option.value !== value) onChange(option.value) }}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
