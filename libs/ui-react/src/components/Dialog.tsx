import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives'
import { cx } from '../cx.ts'
import { IconButton } from './IconButton.tsx'

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl'

export interface DialogProps {
  open: boolean
  /** 请求关闭（Escape、遮罩点击、右上角关闭按钮）。busy 时不会被调用。 */
  onClose: () => void
  /** 对话框标题（可见；同时是 aria-labelledby 的目标）。 */
  title: string
  /** 标题下的一句说明。 */
  description?: ReactNode
  size?: DialogSize
  /** 右上角关闭按钮的可访问名称；默认「关闭」。 */
  closeLabel?: string
  /** 是否显示右上角关闭按钮（默认显示）。 */
  showClose?: boolean
  /** 异步进行中：忽略 Escape / 遮罩 / 关闭按钮并 aria-busy，防重复关闭。 */
  busy?: boolean
  /** 去掉内置标题栏（自带标题区时用），名称改由 aria-label 提供。 */
  headless?: boolean
  /** 渲染到 document.body（默认 true）；false 时原地渲染。 */
  portal?: boolean
  children?: ReactNode
  footer?: ReactNode
  className?: string | undefined
  bodyClassName?: string | undefined
}

/**
 * 模态对话框（`.ds-dialog`）。
 *
 * 键盘与焦点生命周期**复用宿主 `useModalLayer`**（同一份代码，不重造）：
 * 打开时聚焦 `[data-modal-autofocus]`，否则首个可聚焦控件，否则对话框本身；
 * Tab 在对话框内循环；Escape 只由最顶层模态接收（嵌套菜单/对话框自动让位）；
 * 关闭后把焦点还给打开前的控件（`data-dsh-automatic-focus` 抑制自动聚焦描边）。
 * 外观（尺寸阶梯、遮罩、标题/正文/页脚布局）按 `.ds-dialog*` kit 类。
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  size = 'md',
  closeLabel = '关闭',
  showClose = true,
  busy = false,
  headless = false,
  portal = true,
  children,
  footer,
  className,
  bodyClassName,
}: DialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  // busy 时把 onClose 换成空操作；useModalLayer 每次渲染更新 close ref，所以 Escape 立即受控。
  const requestClose = (): void => {
    if (!busy) onClose()
  }
  useModalLayer(dialogRef, open, requestClose)
  if (!open) return null

  const content = (
    <div
      className="ds-dialog__scrim"
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <div
        ref={dialogRef}
        className={cx('ds-dialog', `ds-dialog--${size}`, className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headless ? undefined : titleId}
        aria-label={headless ? title : undefined}
        aria-busy={busy ? true : undefined}
        tabIndex={-1}
        data-state="open"
      >
        {!headless && (
          <div className="ds-dialog__head">
            <h2 id={titleId} className="ds-dialog__title">{title}</h2>
            {showClose && (
              <IconButton
                className="ds-dialog__x"
                label={closeLabel}
                size="sm"
                icon={<span aria-hidden="true">×</span>}
                tooltip={false}
                disabled={busy}
                onClick={requestClose}
              />
            )}
          </div>
        )}
        <div className={cx('ds-dialog__body', bodyClassName)}>
          {description !== undefined && <p className="ds-dialog__note">{description}</p>}
          {children}
        </div>
        {footer !== undefined && <div className="ds-dialog__foot">{footer}</div>}
      </div>
    </div>
  )
  // portal 到 body 时必须自己带上 `.dsh-ds` 作用域根：token 与限定版 kit 都只作用于
  // `.dsh-ds` 子树（`.dsh-ds .ds-dialog` / `.dsh-ds .ds-dialog__scrim`）。包一层而不是把
  // `dsh-ds` 加在 scrim 自身上，是因为限定版选择器是后代组合符 `.dsh-ds .ds-dialog__scrim`。
  const scoped = <div className="dsh-ds" data-ds-portal={portal ? '' : undefined}>{content}</div>
  return portal ? createPortal(scoped, document.body) : scoped
}
