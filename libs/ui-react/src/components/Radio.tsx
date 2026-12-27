import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface RadioProps {
  /** 同一组的 name；原生 radio 组键盘语义由浏览器负责。 */
  name: string
  value: string
  checked: boolean
  onChange: (value: string) => void
  label: ReactNode
  disabled?: boolean
  className?: string | undefined
  id?: string | undefined
}

export function Radio({ name, value, checked, onChange, label, disabled = false, className, id }: RadioProps) {
  return (
    <label className={cx('ds-radio', disabled && 'is-disabled', checked && 'is-checked', className)}>
      <input
        id={id}
        type="radio"
        className="ds-radio__input"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(value)}
      />
      <span className="ds-radio__dot" aria-hidden="true" />
      <span className="ds-radio__label">{label}</span>
    </label>
  )
}
