import type { HTMLAttributes } from 'react'
import { cx } from '../cx.ts'

export interface SkeletonProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'line' | 'block' | 'circle'
}

export function Skeleton({ variant = 'line', className, ...rest }: SkeletonProps) {
  return (
    <span
      className={cx(
        'ds-skeleton',
        variant === 'block' && 'ds-skeleton--block',
        variant === 'circle' && 'ds-skeleton--circle',
        className,
      )}
      aria-hidden="true"
      {...rest}
    />
  )
}
