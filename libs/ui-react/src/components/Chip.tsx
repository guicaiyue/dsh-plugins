import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface ChipProps {
  label: ReactNode
  size?: 'sm' | 'md'
  /** 选中态（aria-pressed + .is-selected）。 */
  selected?: boolean
  accent?: boolean
  disabled?: boolean
  onClick?: (() => void) | undefined
  /** 传了就在尾部加一个移除按钮（外层改为 span，避免按钮嵌套）。 */
  onRemove?: (() => void) | undefined
  /** 移除按钮的可访问名称；默认「移除」。 */
  removeLabel?: string
  className?: string | undefined
}

/**
 * 胶囊标签。可点击时是 `<button>`（aria-pressed 表选中）；可移除时外层是 `<span>`，
 * 内部 body 与 remove 两个按钮（kit 的 `.ds-chip__body` / `.ds-chip__remove` 结构）。
 */
export function Chip({
  label,
  size = 'md',
  selected = false,
  accent = false,
  disabled = false,
  onClick,
  onRemove,
  removeLabel = '移除',
  className,
}: ChipProps) {
  const classes = cx(
    'ds-chip',
    size === 'sm' && 'ds-chip--sm',
    accent && 'ds-chip--accent',
    selected && 'is-selected',
    onRemove !== undefined && 'ds-chip--removable',
    disabled && 'is-disabled',
    className,
  )
  if (onRemove !== undefined) {
    return (
      <span className={classes}>
        <button
          type="button"
          className="ds-chip__body"
          aria-pressed={onClick !== undefined ? selected : undefined}
          disabled={disabled}
          onClick={onClick}
        >
          <span className="ds-chip__label">{label}</span>
        </button>
        <button
          type="button"
          className="ds-chip__remove"
          aria-label={removeLabel}
          disabled={disabled}
          onClick={onRemove}
        >
          <span aria-hidden="true">×</span>
        </button>
      </span>
    )
  }
  if (onClick !== undefined) {
    return (
      <button
        type="button"
        className={classes}
        aria-pressed={selected}
        disabled={disabled}
        onClick={onClick}
      >
        <span className="ds-chip__label">{label}</span>
      </button>
    )
  }
  return (
    <span className={classes}>
      <span className="ds-chip__label">{label}</span>
    </span>
  )
}
