import type { ElementType, HTMLAttributes, ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface TextProps extends HTMLAttributes<HTMLElement> {
  as?: 'span' | 'p' | 'div' | 'h1' | 'h2' | 'h3' | 'h4'
  variant?: 'body' | 'title' | 'heading' | 'caption'
  muted?: boolean
  truncate?: boolean
  children?: ReactNode
}

export function Text({ as = 'span', variant, muted = false, truncate = false, className, children, ...rest }: TextProps) {
  const Tag = as as ElementType
  return (
    <Tag
      className={cx(
        'ds-text',
        variant !== undefined && `ds-text--${variant}`,
        muted && 'ds-text--muted',
        truncate && 'ds-text--truncate',
        className,
      )}
      {...rest}
    >
      {children}
    </Tag>
  )
}
