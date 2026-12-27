import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface EmptyStateProps {
  title: ReactNode
  description?: ReactNode
  /** 引导动作（新建、刷新）。 */
  action?: ReactNode
  /** 装饰图标（aria-hidden）。 */
  icon?: ReactNode
  className?: string | undefined
}

/** 空态（role=status）：说明为什么空 + 下一步能做什么。 */
export function EmptyState({ title, description, action, icon, className }: EmptyStateProps) {
  return (
    <div className={cx('ds-empty', className)} role="status">
      {icon !== undefined && <div className="ds-empty__icon" aria-hidden="true">{icon}</div>}
      <p className="ds-empty__title">{title}</p>
      {description !== undefined && <p className="ds-empty__text">{description}</p>}
      {action !== undefined && <div className="ds-empty__action">{action}</div>}
    </div>
  )
}
