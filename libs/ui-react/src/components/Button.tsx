import { forwardRef } from 'react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from '../cx.ts'

export type ButtonVariant = 'neutral' | 'ghost' | 'primary' | 'danger'
export type ButtonSize = 'sm' | 'md'

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  variant?: ButtonVariant
  /** md = 契约默认 28px（--ctl-md）；sm = 24px（--ctl-sm）。 */
  size?: ButtonSize
  /** 异步进行中：禁用点击、aria-busy、显示 spinner（`.ds-btn.is-loading`）。 */
  loading?: boolean
  disabled?: boolean
  /** 前缀图标（装饰性，aria-hidden）。 */
  icon?: ReactNode
  /** 后缀图标（如展开箭头）。 */
  iconAfter?: ReactNode
  /** 撑满容器宽度。 */
  block?: boolean
  type?: 'button' | 'submit' | 'reset'
  /** 弹层打开时作为初始焦点（宿主 useModalLayer 认 `data-modal-autofocus`）。 */
  modalAutofocus?: boolean
}

/**
 * 主按钮。外观走 `.ds-btn` + `--variant` / `--sm`（cosyee 尺寸阶梯），
 * 行为对齐宿主 Button：默认 type="button"、loading 时 aria-busy + 禁用防重复提交。
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'neutral',
    size = 'md',
    loading = false,
    disabled = false,
    icon,
    iconAfter,
    block = false,
    className,
    children,
    type = 'button',
    modalAutofocus = false,
    ...rest
  },
  ref,
) {
  const busy = loading
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        'ds-btn',
        `ds-btn--${variant}`,
        size === 'sm' && 'ds-btn--sm',
        busy && 'is-loading',
        block && 'ds-btn--block',
        className,
      )}
      disabled={disabled || busy}
      aria-busy={busy ? true : undefined}
      data-loading={busy ? '' : undefined}
      data-modal-autofocus={modalAutofocus ? '' : undefined}
      {...rest}
    >
      {icon !== undefined && <span className="ds-btn__icon" aria-hidden="true">{icon}</span>}
      {children}
      {iconAfter !== undefined && <span className="ds-btn__icon" aria-hidden="true">{iconAfter}</span>}
    </button>
  )
})
