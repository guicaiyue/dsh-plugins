import { cloneElement, isValidElement, useId } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { cx } from '../cx.ts'
import { fieldAria, fieldIds } from '../behavior/aria.ts'
import type { FieldControlAria } from '../behavior/aria.ts'

interface FieldChildProps {
  id?: string
  'aria-invalid'?: true
  'aria-describedby'?: string
  'aria-required'?: true
  'aria-disabled'?: true
}

export interface FieldProps {
  /** 可见标签；没有可见标签时必须由控件自带 aria-label。 */
  label?: ReactNode
  /** 辅助说明（出错时由 kit CSS 隐藏，并被 aria-describedby 换成错误文案）。 */
  hint?: ReactNode
  /** 错误文案；存在即为出错态（aria-invalid + role=alert 文案）。 */
  error?: ReactNode
  /** 控件 id；不传时用子元素已有 id，否则自动生成。 */
  id?: string | undefined
  required?: boolean
  disabled?: boolean
  className?: string | undefined
  /** 子控件（Input/Textarea/Select/Checkbox…），或渲染函数 `(aria) => <Input {...aria} />`。 */
  children: ReactNode | ((control: FieldControlAria) => ReactNode)
}

function hasValue(value: ReactNode): boolean {
  return value !== undefined && value !== null && value !== false && value !== ''
}

/**
 * 表单字段外壳（`.ds-field`）：负责 label 关联、错误与 hint 的 id 派生，
 * 并把 id / aria-invalid / aria-describedby / aria-required 注入唯一子控件。
 *
 * 错误优先：出错时 aria-describedby 只指向错误文案（hint 被 CSS 隐藏），
 * 不出错时指向 hint；子控件已有的 aria-describedby 会追加在后并去重。
 */
export function Field({
  label,
  hint,
  error,
  id,
  required = false,
  disabled = false,
  className,
  children,
}: FieldProps) {
  const autoId = useId()
  const childElement = typeof children === 'function'
    ? null
    : isValidElement(children)
      ? children as ReactElement<FieldChildProps>
      : null
  const controlId = id ?? childElement?.props.id ?? autoId
  const ids = fieldIds(controlId)
  const invalid = hasValue(error)
  const aria = fieldAria({
    id: controlId,
    invalid,
    hint: hasValue(hint),
    error: invalid,
    required,
    describedBy: childElement?.props['aria-describedby'],
  })
  const control = typeof children === 'function'
    ? children(aria)
    : childElement !== null
      ? cloneElement(childElement, aria)
      : children
  return (
    <div
      className={cx('ds-field', invalid && 'is-invalid', disabled && 'is-disabled', className)}
      aria-invalid={invalid ? true : undefined}
      aria-disabled={disabled ? true : undefined}
    >
      {label !== undefined && (
        <label className="ds-field__label" htmlFor={controlId}>
          {label}
          {required && <span aria-hidden="true"> *</span>}
        </label>
      )}
      {control}
      {hasValue(hint) && (
        <span id={ids.hint} className="ds-field__hint">{hint}</span>
      )}
      {invalid && (
        <span id={ids.error} className="ds-field__error" role="alert">{error}</span>
      )}
    </div>
  )
}
