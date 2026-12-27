import { forwardRef } from 'react'
import type { AnchorHTMLAttributes } from 'react'
import { cx } from '../cx.ts'

export interface LinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: 'inline' | 'subtle'
  /** 外部链接：新窗口打开并补 rel="noreferrer noopener"。 */
  external?: boolean
}

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { variant = 'inline', external = false, className, children, target, rel, ...rest },
  ref,
) {
  return (
    <a
      ref={ref}
      className={cx('ds-link', variant === 'subtle' && 'ds-link--subtle', className)}
      target={external ? '_blank' : target}
      rel={external ? 'noreferrer noopener' : rel}
      {...rest}
    >
      {children}
    </a>
  )
})
