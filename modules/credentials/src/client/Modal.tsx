/**
 * 对话框外壳（旧包 `client/client.js` 的 `Modal` 原样搬入）。
 *
 * 行为契约（测试会查）：
 *   - 遮罩层点击与 `Escape` 都调用 `onClose`（`Escape` 先 `preventDefault`）；
 *   - 打开时把焦点移到 `[data-autofocus]`（没有就第一个 input/textarea/button，再没有就对话框本身），
 *     关闭时还给打开它的元素；
 *   - `Tab` 在对话框内循环聚焦（首尾回绕）；
 *   - `role="dialog"` + `aria-modal="true"` + `aria-labelledby` 指向标题。
 */
import { useCallback, useEffect, useRef } from 'react'
import type { KeyboardEventHandler, ReactNode } from 'react'
import type { Translate } from './translate.ts'

export interface ModalProps {
  readonly title: string
  readonly labelledBy: string
  readonly t: Translate
  readonly onClose: () => void
  readonly footer?: ReactNode
  readonly children?: ReactNode
}

/** 焦点候选（与旧客户端的 querySelectorAll 选择器一致）。 */
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function Modal(props: ModalProps) {
  const t = props.t
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const openerRef = useRef<Element | null>(null)

  useEffect(() => {
    openerRef.current = typeof document !== 'undefined' ? document.activeElement : null
    const node = dialogRef.current
    if (node && typeof node.focus === 'function') {
      const target =
        typeof node.querySelector === 'function'
          ? (node.querySelector('[data-autofocus]') ?? node.querySelector('input, textarea, button'))
          : null
      if (target && typeof (target as HTMLElement).focus === 'function') (target as HTMLElement).focus()
      else node.focus()
    }
    return () => {
      const opener = openerRef.current
      if (opener && typeof (opener as HTMLElement).focus === 'function') (opener as HTMLElement).focus()
    }
  }, [])

  const onKeyDown: KeyboardEventHandler<HTMLDivElement> = useCallback(
    (event) => {
      if (event.key === 'Escape') {
        if (typeof event.preventDefault === 'function') event.preventDefault()
        if (typeof event.stopPropagation === 'function') event.stopPropagation()
        props.onClose()
        return
      }
      if (event.key !== 'Tab') return
      const node = dialogRef.current
      if (!node || typeof node.querySelectorAll !== 'function') return
      const items = Array.from(node.querySelectorAll(FOCUSABLE)) as HTMLElement[]
      if (items.length === 0) {
        if (typeof event.preventDefault === 'function') event.preventDefault()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = typeof document !== 'undefined' ? document.activeElement : null
      if (event.shiftKey) {
        if (active === first || !node.contains(active)) {
          if (typeof event.preventDefault === 'function') event.preventDefault()
          if (last && typeof last.focus === 'function') last.focus()
        }
      } else if (active === last) {
        if (typeof event.preventDefault === 'function') event.preventDefault()
        if (first && typeof first.focus === 'function') first.focus()
      }
    },
    [props.onClose],
  )

  return (
    <div className="dsh-cv-overlay" role="presentation">
      <div className="dsh-cv-mask" aria-hidden="true" onClick={props.onClose} />
      <div
        className="dsh-cv-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={props.labelledBy}
        tabIndex={-1}
        ref={dialogRef}
        onKeyDown={onKeyDown}
      >
        <div className="dsh-cv-dialog-head">
          <h2 className="dsh-cv-dialog-title" id={props.labelledBy}>
            {props.title}
          </h2>
          <button type="button" className="ds-btn dsh-cv-compact" aria-label={t('close')} onClick={props.onClose}>
            ×
          </button>
        </div>
        <div className="dsh-cv-dialog-body">{props.children}</div>
        {props.footer === undefined || props.footer === null ? null : <div className="dsh-cv-dialog-foot">{props.footer}</div>}
      </div>
    </div>
  )
}
