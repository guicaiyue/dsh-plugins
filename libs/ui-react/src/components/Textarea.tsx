import { forwardRef } from 'react'
import type { TextareaHTMLAttributes } from 'react'
import { cx } from '../cx.ts'

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean
  modalAutofocus?: boolean
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid = false, className, modalAutofocus = false, rows = 3, disabled = false, ...rest },
  ref,
) {
  const restObj = rest as Record<string, unknown>
  const isInvalid = invalid || restObj['aria-invalid'] === true || restObj['aria-invalid'] === 'true'
  return (
    <textarea
      ref={ref}
      rows={rows}
      className={cx('ds-textarea', isInvalid && 'is-invalid', className)}
      aria-invalid={isInvalid ? true : undefined}
      disabled={disabled}
      data-modal-autofocus={modalAutofocus ? '' : undefined}
      {...rest}
    />
  )
})
