import type { HTMLAttributes, ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface KbdProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode
}

export function Kbd({ className, children, ...rest }: KbdProps) {
  return (
    <kbd className={cx('ds-kbd', className)} {...rest}>
      {children}
    </kbd>
  )
}
