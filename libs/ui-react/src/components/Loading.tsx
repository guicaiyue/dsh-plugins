import type { ReactNode } from 'react'
import { cx } from '../cx.ts'
import { Spinner } from './Spinner.tsx'

export interface LoadingProps {
  /** 可见文字；默认「加载中…」。 */
  children?: ReactNode
  size?: 'sm' | 'md'
  className?: string | undefined
}

/** 行内/区块加载态（role=status + spinner + 文案）。整页骨架屏用 Skeleton。 */
export function Loading({ children = '加载中…', size = 'md', className }: LoadingProps) {
  return (
    <div className={cx('ds-loading', className)} role="status">
      <Spinner size={size} label="" />
      <span className="ds-loading__text">{children}</span>
    </div>
  )
}
