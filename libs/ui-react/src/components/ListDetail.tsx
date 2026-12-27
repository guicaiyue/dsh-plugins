import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface ListDetailProps {
  /** 侧栏（列表/导航）。 */
  sidebar: ReactNode
  /** 主内容区（选中项详情）。 */
  children: ReactNode
  side?: 'left' | 'right'
  /** 侧栏的可访问名称（aside 的 aria-label）。 */
  sidebarLabel?: string
  /** 窄屏折叠侧栏（kit 的 .ds-split--collapse-medium）。 */
  collapseMedium?: boolean
  className?: string | undefined
}

/**
 * 列表-详情双栏（`.ds-split`）。窄屏（<600px）时 kit 默认隐藏侧栏；
 * 需要展开时由页面给根加 `is-open` 并自备触发按钮。
 */
export function ListDetail({ sidebar, children, side = 'left', sidebarLabel, collapseMedium = false, className }: ListDetailProps) {
  return (
    <div
      className={cx(
        'ds-split',
        side === 'right' && 'ds-split--end',
        collapseMedium && 'ds-split--collapse-medium',
        className,
      )}
    >
      <aside className="ds-split__side" aria-label={sidebarLabel}>{sidebar}</aside>
      <main className="ds-split__main">{children}</main>
    </div>
  )
}
