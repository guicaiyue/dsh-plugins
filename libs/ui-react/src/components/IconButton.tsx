import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from '../cx.ts'
import { Tooltip } from './Tooltip.tsx'

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-label' | 'children'> {
  /** 可访问名称（必填）；同时作为默认悬停提示。 */
  label: string
  icon: ReactNode
  variant?: 'ghost' | 'neutral'
  size?: 'sm' | 'md'
  loading?: boolean
  disabled?: boolean
  /** 悬停/聚焦提示文案；false 关闭提示（不推荐）。 */
  tooltip?: string | false
  type?: 'button' | 'submit' | 'reset'
  modalAutofocus?: boolean
}

/**
 * 只有图标的按钮：强制 aria-label，并默认带悬停/聚焦提示（Tooltip）。
 * 尺寸与按钮同一套 ctl 阶梯；loading 时禁用并 aria-busy。
 */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    icon,
    variant = 'ghost',
    size = 'md',
    loading = false,
    disabled = false,
    tooltip,
    className,
    type = 'button',
    modalAutofocus = false,
    ...rest
  },
  ref,
) {
  const busy = loading
  const button = (
    <button
      ref={ref}
      type={type}
      className={cx(
        'ds-icon-btn',
        variant === 'neutral' && 'ds-icon-btn--neutral',
        size === 'sm' && 'ds-icon-btn--sm',
        busy && 'is-loading',
        className,
      )}
      aria-label={label}
      disabled={disabled || busy}
      aria-busy={busy ? true : undefined}
      data-loading={busy ? '' : undefined}
      data-modal-autofocus={modalAutofocus ? '' : undefined}
      {...rest}
    >
      <span className="ds-icon-btn__icon" aria-hidden="true">{icon}</span>
    </button>
  )
  if (tooltip === false) return button
  return <Tooltip label={tooltip ?? label}>{button}</Tooltip>
})
