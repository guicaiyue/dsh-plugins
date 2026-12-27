import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface FilterProps {
  /** 筛选区（role=search）的可访问名称。 */
  label: string
  /** 筛选控件（Field/Input/Select/ToggleGroup…）。 */
  children: ReactNode
  /** 右侧动作（重置、应用等）。 */
  actions?: ReactNode
  className?: string | undefined
}

/**
 * 筛选条（role=search）：横向排列筛选控件与右侧动作，窄屏自动换行。
 * 只负责布局与语义；条件状态、提交与重置由调用方管理。
 */
export function Filter({ label, children, actions, className }: FilterProps) {
  return (
    <div className={cx('ds-filter', className)} role="search" aria-label={label}>
      <div className="ds-filter__fields">{children}</div>
      {actions !== undefined && <div className="ds-filter__actions">{actions}</div>}
    </div>
  )
}
