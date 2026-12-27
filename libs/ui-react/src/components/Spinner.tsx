import { cx } from '../cx.ts'

export interface SpinnerProps {
  size?: 'sm' | 'md'
  /** 可访问名称；默认「加载中」。 */
  label?: string
  className?: string | undefined
}

export function Spinner({ size = 'md', label = '加载中', className }: SpinnerProps) {
  // 空 label 表示纯装饰（由外层 Loading 的 role=status 播报），不再嵌套第二个 status。
  const decorative = label === ''
  return (
    <span
      className={cx('ds-spinner', size === 'sm' && 'ds-spinner--sm', className)}
      role={decorative ? undefined : 'status'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
    />
  )
}
