import { forwardRef } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /** md = 28px（--ctl-md），sm = 24px（--ctl-sm）。 */
  size?: 'sm' | 'md'
  /** 出错态（aria-invalid + .is-invalid）。放在 Field 里时由 Field 自动传入。 */
  invalid?: boolean
  /** 前置图标（装饰性）。传了 icon/suffix 会渲染 `.ds-input-wrap` 外壳。 */
  icon?: ReactNode
  /** 后缀内容（如单位、清除按钮）。 */
  suffix?: ReactNode
  wrapClassName?: string | undefined
  modalAutofocus?: boolean
}

function declaredInvalid(rest: Record<string, unknown>): boolean {
  return rest['aria-invalid'] === true || rest['aria-invalid'] === 'true'
}

/**
 * 文本输入。默认渲染 `.ds-input`；带 icon/suffix 时用 kit 的 `.ds-input-wrap` 外壳。
 * aria 关联（id / aria-invalid / aria-describedby）由 Field 注入，也支持直接传。
 */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { size = 'md', invalid = false, icon, suffix, className, wrapClassName, modalAutofocus = false, disabled = false, ...rest },
  ref,
) {
  const restObj = rest as Record<string, unknown>
  const isInvalid = invalid || declaredInvalid(restObj)
  const input = (
    <input
      ref={ref}
      className={cx(
        icon !== undefined || suffix !== undefined
          ? 'ds-input-wrap__input'
          : cx('ds-input', size === 'sm' && 'ds-input--sm', isInvalid && 'is-invalid', className),
        icon !== undefined || suffix !== undefined ? className : undefined,
      )}
      aria-invalid={isInvalid ? true : undefined}
      disabled={disabled}
      data-modal-autofocus={modalAutofocus ? '' : undefined}
      {...rest}
    />
  )
  if (icon === undefined && suffix === undefined) return input
  return (
    <span
      className={cx(
        'ds-input-wrap',
        size === 'sm' && 'ds-input-wrap--sm',
        isInvalid && 'is-invalid',
        disabled && 'is-disabled',
        wrapClassName,
      )}
    >
      {icon !== undefined && <span className="ds-input-wrap__prefix" aria-hidden="true">{icon}</span>}
      {input}
      {suffix !== undefined && <span className="ds-input-wrap__suffix">{suffix}</span>}
    </span>
  )
})
