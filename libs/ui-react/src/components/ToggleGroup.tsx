import { useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { cx } from '../cx.ts'
import { rovingKeydown } from '../behavior/keyboard.ts'

export interface ToggleOption {
  value: string
  label: ReactNode
  disabled?: boolean
}

interface ToggleGroupBase {
  label: string
  options: readonly ToggleOption[]
  size?: 'sm' | 'md'
  className?: string | undefined
}

export type ToggleGroupProps = ToggleGroupBase & (
  | { multiple?: false; value: string; onChange: (value: string) => void }
  | { multiple: true; value: readonly string[]; onChange: (value: string[]) => void }
)

/**
 * 工具栏式切换组（`.ds-toggle-group`，role=toolbar + aria-pressed）。
 * 箭头键只移动焦点（roving focus），Enter/空格走原生按钮点击；单选保留当前项，
 * 多选按数组增删。
 */
export function ToggleGroup(props: ToggleGroupProps) {
  const { label, options, size = 'md', className, value, onChange } = props
  const multiple = props.multiple === true
  const selected: readonly string[] = Array.isArray(value) ? value : [value]
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const isDisabled = (index: number): boolean => options[index]?.disabled === true

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    rovingKeydown(event, {
      count: options.length,
      current: index,
      isDisabled,
      orientation: 'horizontal',
      onMove: (next) => { refs.current[next]?.focus() },
    })
  }

  const toggle = (optionValue: string): void => {
    if (multiple) {
      const next = selected.includes(optionValue)
        ? selected.filter((entry) => entry !== optionValue)
        : [...selected, optionValue]
      ;(onChange as (value: string[]) => void)(next)
      return
    }
    if (optionValue === value) return
    ;(onChange as (value: string) => void)(optionValue)
  }

  return (
    <div
      className={cx('ds-toggle-group', size === 'sm' && 'ds-toggle-group--sm', className)}
      role="toolbar"
      aria-label={label}
    >
      {options.map((option, index) => {
        const pressed = selected.includes(option.value)
        return (
          <button
            key={option.value}
            ref={(element) => { refs.current[index] = element }}
            type="button"
            className={cx('ds-toggle-group__item', pressed && 'is-selected')}
            aria-pressed={pressed}
            tabIndex={pressed || (selected.length === 0 && index === 0) ? 0 : -1}
            disabled={option.disabled === true}
            onClick={() => { if (option.disabled !== true) toggle(option.value) }}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
