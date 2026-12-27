import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface CheckboxProps {
  checked: boolean
  onChange: (next: boolean) => void
  /** 可见标签（同时是可访问名称）。 */
  label: ReactNode
  disabled?: boolean
  /** 部分选中（原生 indeterminate 语义）。 */
  indeterminate?: boolean
  /** 作为弹层初始焦点（宿主 useModalLayer 认 `data-modal-autofocus`）。 */
  modalAutofocus?: boolean
  title?: string | undefined
  className?: string | undefined
  id?: string | undefined
}

/** 提交型勾选（原生 input 语义）。即时生效的开关用 Switch。 */
export function Checkbox({
  checked,
  onChange,
  label,
  disabled = false,
  indeterminate = false,
  modalAutofocus = false,
  title,
  className,
  id,
}: CheckboxProps) {
  return (
    <label
      className={cx('ds-checkbox', disabled && 'is-disabled', checked && 'is-checked', className)}
      title={title}
      aria-disabled={disabled ? true : undefined}
    >
      <input
        id={id}
        type="checkbox"
        className="ds-checkbox__input"
        checked={checked}
        disabled={disabled}
        aria-checked={indeterminate ? 'mixed' : undefined}
        data-modal-autofocus={modalAutofocus ? '' : undefined}
        ref={(element) => { if (element !== null) element.indeterminate = indeterminate }}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="ds-checkbox__box" aria-hidden="true" />
      <span className="ds-checkbox__label">{label}</span>
    </label>
  )
}
