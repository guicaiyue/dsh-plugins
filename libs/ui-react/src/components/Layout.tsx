import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface StackProps extends HTMLAttributes<HTMLDivElement> {
  align?: 'start' | 'center' | 'end' | 'stretch'
  children?: ReactNode
}

/** 纵向堆叠（`.ds-stack`，gap 走 kit 的 --sp-3）。 */
export function Stack({ align, className, children, ...rest }: StackProps) {
  return (
    <div className={cx('ds-stack', align !== undefined && `ds-stack--${align}`, className)} {...rest}>
      {children}
    </div>
  )
}

export interface RowProps extends HTMLAttributes<HTMLDivElement> {
  wrap?: boolean
  align?: 'start' | 'center' | 'end' | 'baseline'
  justify?: 'start' | 'center' | 'end' | 'between'
  /** 窄屏（<600px）折成纵向（.ds-row--collapse）。 */
  collapse?: boolean
  children?: ReactNode
}

/** 横向排列（`.ds-row`）：默认换行；align/justify 走 kit 修饰类。 */
export function Row({ wrap = true, align, justify, collapse = false, className, children, ...rest }: RowProps) {
  return (
    <div
      className={cx(
        'ds-row',
        wrap === false && 'ds-row--nowrap',
        align !== undefined && `ds-row--align-${align}`,
        justify !== undefined && `ds-row--justify-${justify}`,
        collapse && 'ds-row--collapse',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  )
}

export interface GridProps extends HTMLAttributes<HTMLDivElement> {
  /** 最小列宽（CSS 长度，如 '220px'）；默认用 kit 的 220px。 */
  minColumnWidth?: string
  /** 固定列数（.ds-grid--fixed + --ds-grid-cols）。 */
  columns?: number
  children?: ReactNode
}

/** 自适应网格（`.ds-grid`）：默认 auto-fill minmax(220px, 1fr)，columns 固定列数。 */
export function Grid({ minColumnWidth, columns, className, children, style, ...rest }: GridProps) {
  const custom = {
    ...(minColumnWidth !== undefined ? { '--ds-grid-min': minColumnWidth } : {}),
    ...(columns !== undefined ? { '--ds-grid-cols': String(columns) } : {}),
  } as CSSProperties
  return (
    <div
      className={cx('ds-grid', columns !== undefined && 'ds-grid--fixed', className)}
      style={{ ...custom, ...style }}
      {...rest}
    >
      {children}
    </div>
  )
}

export interface SplitProps extends HTMLAttributes<HTMLDivElement> {
  sidebar: ReactNode
  side?: 'left' | 'right'
  sidebarLabel?: string
  /** 中屏（<1024px）隐藏侧栏（.ds-split--collapse-medium）。 */
  collapseMedium?: boolean
  children?: ReactNode
}

/** 通用双栏（`.ds-split`）；列表-详情场景优先用 ListDetail。 */
export function Split({ sidebar, side = 'left', sidebarLabel, collapseMedium = false, className, children, ...rest }: SplitProps) {
  return (
    <div
      className={cx(
        'ds-split',
        side === 'right' && 'ds-split--end',
        collapseMedium && 'ds-split--collapse-medium',
        className,
      )}
      {...rest}
    >
      <aside className="ds-split__side" aria-label={sidebarLabel}>{sidebar}</aside>
      <main className="ds-split__main">{children}</main>
    </div>
  )
}

export interface SurfaceProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'raised' | 'glass'
  children?: ReactNode
}

/** 底面容器（`.ds-surface`）。 */
export function Surface({ variant = 'default', className, children, ...rest }: SurfaceProps) {
  return (
    <div
      className={cx('ds-surface', variant !== 'default' && `ds-surface--${variant}`, className)}
      {...rest}
    >
      {children}
    </div>
  )
}

export interface ScrollAreaProps extends HTMLAttributes<HTMLDivElement> {
  axis?: 'y' | 'x' | 'both'
  /** 最大高度档位：sm=120px / md=200px / lg=360px。 */
  height?: 'sm' | 'md' | 'lg'
  /** 可访问名称；提供时 role=region。 */
  label?: string
  /** 让滚动区可被键盘聚焦（长内容建议 true）。 */
  focusable?: boolean
  children?: ReactNode
}

/** 滚动区域（`.ds-scroll`）。 */
export function ScrollArea({ axis = 'y', height = 'md', label, focusable = false, className, children, ...rest }: ScrollAreaProps) {
  return (
    <div
      className={cx(
        'ds-scroll',
        axis === 'x' && 'ds-scroll--x',
        axis === 'both' && 'ds-scroll--both',
        `ds-scroll--${height}`,
        className,
      )}
      role={label !== undefined ? 'region' : undefined}
      aria-label={label}
      tabIndex={focusable ? 0 : undefined}
      {...rest}
    >
      {children}
    </div>
  )
}

export interface SpacerProps extends HTMLAttributes<HTMLDivElement> {}

/** 弹性留白（`.ds-spacer`），在 Row 里把两侧内容推开。 */
export function Spacer({ className, ...rest }: SpacerProps) {
  return <div className={cx('ds-spacer', className)} aria-hidden="true" {...rest} />
}
