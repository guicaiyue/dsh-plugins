import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export type AlertTone = 'info' | 'ok' | 'warn' | 'danger'

export interface StatusAlertProps {
  tone?: AlertTone
  title?: ReactNode
  children?: ReactNode
  /** 右侧动作（重试、查看详情）。 */
  action?: ReactNode
  /** 默认：danger → alert（立即播报），其余 → status（礼貌播报）。 */
  role?: 'status' | 'alert'
  className?: string | undefined
}

/**
 * 页内状态提示（`.ds-alert`）：加载失败、保存结果、权限不足等。
 * 不是瞬时提示（那用 Toast），也不是需要用户决策的弹层（那用 Dialog）。
 */
export function StatusAlert({ tone = 'info', title, children, action, role, className }: StatusAlertProps) {
  const resolvedRole = role ?? (tone === 'danger' ? 'alert' : 'status')
  return (
    <div className={cx('ds-alert', `ds-alert--${tone}`, className)} role={resolvedRole}>
      <div className="ds-alert__body">
        {title !== undefined && <p className="ds-alert__title">{title}</p>}
        {children !== undefined && <div className="ds-alert__text">{children}</div>}
      </div>
      {action !== undefined && <div className="ds-alert__action">{action}</div>}
    </div>
  )
}
