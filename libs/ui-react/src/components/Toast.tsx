import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export type ToastTone = 'neutral' | 'ok' | 'warn' | 'danger'

export interface ToastAction {
  label: ReactNode
  onClick: () => void
}

export interface ToastProps {
  tone?: ToastTone
  children: ReactNode
  action?: ToastAction | undefined
  className?: string | undefined
}

/**
 * 一条状态提示（role=status，polite）。显示/隐藏与自动消失由调用方的消息队列控制；
 * 本组件只负责外观与可访问性，不自己起定时器（避免组件卸载后的孤儿定时器）。
 */
export function Toast({ tone = 'neutral', children, action, className }: ToastProps) {
  return (
    <div className={cx('ds-toast', tone !== 'neutral' && `ds-toast--${tone}`, className)} role="status">
      <span className="ds-toast__dot" aria-hidden="true" />
      <span className="ds-toast__text">{children}</span>
      {action !== undefined && (
        <button type="button" className="ds-toast__action" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  )
}
