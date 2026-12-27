import type { HTMLAttributes, ReactNode } from 'react'
import { cx } from '../cx.ts'

export type BadgeTone = 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone
  children: ReactNode
}

export function Badge({ tone = 'neutral', className, children, ...rest }: BadgeProps) {
  return (
    <span className={cx('ds-badge', tone !== 'neutral' && `ds-badge--${tone}`, className)} {...rest}>
      {children}
    </span>
  )
}
