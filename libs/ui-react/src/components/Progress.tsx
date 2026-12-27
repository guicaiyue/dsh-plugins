import type { CSSProperties } from 'react'
import { cx } from '../cx.ts'

export interface ProgressProps {
  /** 0..max 的进度；indeterminate 时忽略。 */
  value?: number
  max?: number
  indeterminate?: boolean
  /** 可访问名称（进度条没有可见标签时必填）。 */
  label?: string
  className?: string | undefined
}

export function Progress({ value = 0, max = 100, indeterminate = false, label, className }: ProgressProps) {
  const clamped = Math.min(Math.max(value, 0), max)
  const percent = max > 0 ? Math.round((clamped / max) * 100) : 0
  const style = { '--ds-progress-val': `${percent}%` } as CSSProperties
  return (
    <div
      className={cx('ds-progress', indeterminate && 'ds-progress--indeterminate', className)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={indeterminate ? undefined : clamped}
      style={indeterminate ? undefined : style}
    >
      <div className="ds-progress__bar" />
    </div>
  )
}
