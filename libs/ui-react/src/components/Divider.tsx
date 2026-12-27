import type { HTMLAttributes } from 'react'
import { cx } from '../cx.ts'

export interface DividerProps extends HTMLAttributes<HTMLHRElement> {
  orientation?: 'horizontal' | 'vertical'
}

export function Divider({ orientation = 'horizontal', className, ...rest }: DividerProps) {
  const vertical = orientation === 'vertical'
  return (
    <hr
      className={cx('ds-divider', vertical && 'ds-divider--vertical', className)}
      aria-orientation={vertical ? 'vertical' : undefined}
      {...rest}
    />
  )
}
