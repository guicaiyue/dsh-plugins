import type { HTMLAttributes, ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  variant?: 'default' | 'raised' | 'glass'
  /** 卡片标题（h4.ds-card__title）。 */
  title?: ReactNode
  /** 自定义头部（右侧可放操作），渲染进 .ds-card__header。 */
  header?: ReactNode
  footer?: ReactNode
  children?: ReactNode
}

export function Card({ variant = 'default', title, header, footer, className, children, ...rest }: CardProps) {
  return (
    <div
      className={cx('ds-card', variant !== 'default' && `ds-card--${variant}`, className)}
      {...rest}
    >
      {header !== undefined && <div className="ds-card__header">{header}</div>}
      {title !== undefined && <h4 className="ds-card__title">{title}</h4>}
      {children}
      {footer !== undefined && <div className="ds-card__footer">{footer}</div>}
    </div>
  )
}
