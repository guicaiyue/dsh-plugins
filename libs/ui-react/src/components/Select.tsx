import { forwardRef } from 'react'
import type { SelectHTMLAttributes } from 'react'
import { cx } from '../cx.ts'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  /** md = 28px（--ctl-md），sm = 24px（--ctl-sm）。 */
  size?: 'sm' | 'md'
  invalid?: boolean
  /** 便捷选项列表；也可以用 children 写 <option>。 */
  options?: readonly SelectOption[]
  /** 可选占位项（空 value）；配合受控 value="" 使用。 */
  placeholder?: string
  modalAutofocus?: boolean
}

/**
 * 原生下拉选择（`.ds-select`）：系统级键盘、移动端选择器和表单提交语义都保留；
 * 选项多、需要搜索时用（待实现的）Combobox，不要用它硬扛。
 */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { size = 'md', invalid = false, options, placeholder, className, modalAutofocus = false, disabled = false, children, ...rest },
  ref,
) {
  const restObj = rest as Record<string, unknown>
  const isInvalid = invalid || restObj['aria-invalid'] === true || restObj['aria-invalid'] === 'true'
  return (
    <select
      ref={ref}
      className={cx(
        'ds-select',
        size === 'sm' && 'ds-select--sm',
        isInvalid && 'is-invalid',
        className,
      )}
      aria-invalid={isInvalid ? true : undefined}
      disabled={disabled}
      data-modal-autofocus={modalAutofocus ? '' : undefined}
      {...rest}
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options !== undefined
        ? options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled === true}>
            {option.label}
          </option>
        ))
        : children}
    </select>
  )
})
