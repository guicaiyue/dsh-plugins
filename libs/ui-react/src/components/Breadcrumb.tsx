import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface BreadcrumbItem {
  label: ReactNode
  href?: string
  onClick?: () => void
  /** 当前页（最后一项）：渲染为 aria-current="page" 的文本。 */
  current?: boolean
}

export interface BreadcrumbProps {
  items: readonly BreadcrumbItem[]
  /** nav 的可访问名称；默认「面包屑」。 */
  label?: string
  className?: string | undefined
}

/** 面包屑（`.ds-breadcrumb`）：父级用链接，当前页用 aria-current="page"。 */
export function Breadcrumb({ items, label = '面包屑', className }: BreadcrumbProps) {
  const explicitCurrent = items.some((item) => item.current === true)
  return (
    <nav className={cx('ds-breadcrumb', className)} aria-label={label}>
      {items.map((item, index) => {
        const last = index === items.length - 1
        // 显式标了 current 就只认它；否则默认最后一项是当前页。
        const current = item.current === true || (last && !explicitCurrent)
        return (
          <span key={index} className="ds-breadcrumb__part">
            {index > 0 && <span className="ds-breadcrumb__sep" aria-hidden="true">/</span>}
            {current
              ? <span className="ds-breadcrumb__item ds-breadcrumb__item--current" aria-current="page">{item.label}</span>
              : item.href !== undefined
                ? <a className="ds-breadcrumb__item" href={item.href} onClick={item.onClick}>{item.label}</a>
                : <button type="button" className="ds-breadcrumb__item ds-breadcrumb__item--link" onClick={item.onClick}>{item.label}</button>}
          </span>
        )
      })}
    </nav>
  )
}
