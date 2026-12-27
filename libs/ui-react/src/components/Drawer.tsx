import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives'
import { cx } from '../cx.ts'
import { IconButton } from './IconButton.tsx'

export type DrawerSide = 'left' | 'right'
export type DrawerWidth = 'sm' | 'md' | 'lg'

export interface DrawerProps {
  open: boolean
  onClose: () => void
  title: string
  description?: ReactNode
  side?: DrawerSide
  width?: DrawerWidth
  closeLabel?: string
  showClose?: boolean
  busy?: boolean
  portal?: boolean
  children?: ReactNode
  footer?: ReactNode
  className?: string | undefined
  bodyClassName?: string | undefined
}

/**
 * 侧边抽屉（`.ds-drawer`）：从左侧/右侧滑出的模态面板，用于承载不离开当前页的详情与编辑。
 * 键盘/焦点与 Dialog 同一套宿主 `useModalLayer` 语义；遮罩点击、Escape、关闭按钮都请求 onClose。
 */
export function Drawer({
  open,
  onClose,
  title,
  description,
  side = 'right',
  width = 'md',
  closeLabel = '关闭',
  showClose = true,
  busy = false,
  portal = true,
  children,
  footer,
  className,
  bodyClassName,
}: DrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const requestClose = (): void => {
    if (!busy) onClose()
  }
  useModalLayer(panelRef, open, requestClose)
  if (!open) return null

  const content = (
    <div
      className="ds-drawer__scrim"
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <div
        ref={panelRef}
        className={cx(
          'ds-drawer',
          `ds-drawer--${side}`,
          `ds-drawer--${width}`,
          className,
        )}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy ? true : undefined}
        tabIndex={-1}
        data-state="open"
      >
        <div className="ds-drawer__head">
          <h2 id={titleId} className="ds-drawer__title">{title}</h2>
          {showClose && (
            <IconButton
              label={closeLabel}
              size="sm"
              icon={<span aria-hidden="true">×</span>}
              tooltip={false}
              disabled={busy}
              onClick={requestClose}
            />
          )}
        </div>
        <div className={cx('ds-drawer__body', bodyClassName)}>
          {description !== undefined && <p className="ds-dialog__note">{description}</p>}
          {children}
        </div>
        {footer !== undefined && <div className="ds-drawer__foot">{footer}</div>}
      </div>
    </div>
  )
  // 同 Dialog：portal 根自带 `.dsh-ds`，让 token 与 `.dsh-ds .ds-drawer*` 限定选择器生效。
  const scoped = <div className="dsh-ds" data-ds-portal={portal ? '' : undefined}>{content}</div>
  return portal ? createPortal(scoped, document.body) : scoped
}
