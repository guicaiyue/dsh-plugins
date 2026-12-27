import { cx } from '../cx.ts'

export interface PaginationProps {
  /** 当前页（1 起）。 */
  page: number
  /** 总页数（至少 1）。 */
  pageCount: number
  onChange: (page: number) => void
  /** nav 的可访问名称；默认「分页」。 */
  label?: string
  className?: string | undefined
}

type PageItem = number | 'gap'

/** 页数多时保留首尾与当前页邻域，中间用省略号连接。 */
export function pageItems(page: number, pageCount: number): PageItem[] {
  const total = Math.max(1, Math.floor(pageCount))
  const current = Math.min(Math.max(1, Math.floor(page)), total)
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1)
  const wanted = new Set<number>([1, total, current - 1, current, current + 1])
  if (current <= 3) [2, 3, 4].forEach((value) => wanted.add(value))
  if (current >= total - 2) [total - 3, total - 2, total - 1].forEach((value) => wanted.add(value))
  const sorted = [...wanted].filter((value) => value >= 1 && value <= total).sort((a, b) => a - b)
  const items: PageItem[] = []
  for (const value of sorted) {
    const previous = items[items.length - 1]
    if (typeof previous === 'number' && value - previous > 1) items.push('gap')
    items.push(value)
  }
  return items
}

/**
 * 分页条（`.ds-pagination`）：上一页/页码/下一页。当前页带 aria-current="page"；
 * 边界页禁用上一页/下一页；页数多时折叠为「1 … 4 5 6 … 12」。
 */
export function Pagination({ page, pageCount, onChange, label = '分页', className }: PaginationProps) {
  const total = Math.max(1, Math.floor(pageCount))
  const current = Math.min(Math.max(1, Math.floor(page)), total)
  const go = (next: number): void => {
    if (next < 1 || next > total || next === current) return
    onChange(next)
  }
  return (
    <nav className={cx('ds-pagination', className)} aria-label={label}>
      <button
        type="button"
        className="ds-pagination__btn"
        aria-label="上一页"
        disabled={current <= 1}
        onClick={() => go(current - 1)}
      >
        <span aria-hidden="true">‹</span>
      </button>
      {pageItems(current, total).map((item, index) => item === 'gap'
        ? <span key={`gap-${index}`} className="ds-pagination__gap" aria-hidden="true">…</span>
        : (
          <button
            key={item}
            type="button"
            className="ds-pagination__btn"
            aria-current={item === current ? 'page' : undefined}
            aria-label={`第 ${item} 页`}
            onClick={() => go(item)}
          >
            {item}
          </button>
        ))}
      <button
        type="button"
        className="ds-pagination__btn"
        aria-label="下一页"
        disabled={current >= total}
        onClick={() => go(current + 1)}
      >
        <span aria-hidden="true">›</span>
      </button>
    </nav>
  )
}
