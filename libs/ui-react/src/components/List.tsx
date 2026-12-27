import { useRef } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { cx } from '../cx.ts'
import { rovingKeydown } from '../behavior/keyboard.ts'

export interface ListProps {
  children: ReactNode
  /** listbox 的可访问名称（selectable 时必填）。 */
  label?: string | undefined
  /** 行是可选项（ListRow 传了 onSelect）时设为 true：role=listbox + 上下箭头漫游。 */
  selectable?: boolean
  className?: string | undefined
}

/**
 * 列表容器（`.ds-list`）。selectable 时是 listbox：上下箭头/Home/End 在
 * `role="option"` 行之间移动焦点（跳过 disabled、回绕）；行内 Enter/空格由 ListRow 处理。
 */
export function List({ children, label, selectable = false, className }: ListProps) {
  const listRef = useRef<HTMLUListElement>(null)
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>): void => {
    if (!selectable) return
    const list = listRef.current
    if (list === null) return
    const options = Array.from(list.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child.getAttribute('role') === 'option',
    )
    const current = options.findIndex((option) => option === document.activeElement)
    rovingKeydown(event, {
      count: options.length,
      current,
      orientation: 'vertical',
      isDisabled: (index) => options[index]?.getAttribute('aria-disabled') === 'true',
      onMove: (next) => { options[next]?.focus() },
    })
  }
  return (
    <ul
      ref={listRef}
      className={cx('ds-list', className)}
      role={selectable ? 'listbox' : undefined}
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      {children}
    </ul>
  )
}

export interface ListRowProps {
  label: ReactNode
  /** 右侧的简短元信息（状态、数量、时间）。 */
  meta?: ReactNode
  /** 标签下的说明文字。 */
  description?: ReactNode
  selected?: boolean
  disabled?: boolean
  /** 提供时为可选项（role=option，Enter/空格/点击触发）。 */
  onSelect?: (() => void) | undefined
  className?: string | undefined
}

export function ListRow({
  label,
  meta,
  description,
  selected = false,
  disabled = false,
  onSelect,
  className,
}: ListRowProps) {
  const interactive = onSelect !== undefined
  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>): void => {
    if (!interactive || disabled) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onSelect()
    }
  }
  return (
    <li
      className={cx('ds-list__item', selected && 'is-selected', disabled && 'is-disabled', className)}
      role={interactive ? 'option' : undefined}
      aria-selected={interactive ? selected : undefined}
      aria-disabled={disabled ? true : undefined}
      tabIndex={interactive && !disabled ? 0 : undefined}
      onClick={interactive && !disabled ? onSelect : undefined}
      onKeyDown={onKeyDown}
    >
      <span className="ds-list__main">
        <span className="ds-list__text">{label}</span>
        {description !== undefined && <span className="ds-list__desc">{description}</span>}
      </span>
      {meta !== undefined && <span className="ds-list__meta">{meta}</span>}
    </li>
  )
}
