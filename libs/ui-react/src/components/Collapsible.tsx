import { useId } from 'react'
import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface CollapsibleProps {
  title: ReactNode
  open: boolean
  onToggle: (next: boolean) => void
  children?: ReactNode
  disabled?: boolean
  className?: string | undefined
}

/** 受控折叠面板：trigger 带 aria-expanded/aria-controls，面板 role=region + aria-labelledby。 */
export function Collapsible({ title, open, onToggle, children, disabled = false, className }: CollapsibleProps) {
  const baseId = useId()
  const triggerId = `${baseId}-trigger`
  const panelId = `${baseId}-panel`
  return (
    <div
      className={cx('ds-collapsible', open && 'is-open', disabled && 'is-disabled', className)}
      data-state={open ? 'open' : 'closed'}
    >
      <button
        type="button"
        id={triggerId}
        className="ds-collapsible__trigger"
        aria-expanded={open}
        aria-controls={panelId}
        disabled={disabled}
        onClick={() => onToggle(!open)}
      >
        <span>{title}</span>
        <span className="ds-collapsible__chevron" aria-hidden="true" />
      </button>
      <div id={panelId} className="ds-collapsible__panel" role="region" aria-labelledby={triggerId} hidden={!open}>
        {children}
      </div>
    </div>
  )
}
