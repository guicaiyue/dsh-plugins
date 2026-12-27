import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface TableColumn<Row> {
  key: string
  header: ReactNode
  render: (row: Row, index: number) => ReactNode
  align?: 'left' | 'center' | 'right'
}

export interface TableProps<Row> {
  columns: readonly TableColumn<Row>[]
  rows: readonly Row[]
  rowKey: (row: Row, index: number) => string
  /** 表格的可访问名称。 */
  label: string
  /** 没有数据时渲染的内容（通常是 EmptyState）；不传则渲染空表体。 */
  empty?: ReactNode
  className?: string | undefined
}

function alignClass(align: TableColumn<unknown>['align']): string | undefined {
  return align === undefined ? undefined : `ds-table__align-${align}`
}

/**
 * 数据表格（`.ds-table`，原生 table 语义）。窄屏横向滚动由 `.ds-table-wrap` 负责；
 * 空态由调用方传 empty（建议 EmptyState）；行内操作放 render 返回的按钮里。
 */
export function Table<Row>({ columns, rows, rowKey, label, empty, className }: TableProps<Row>) {
  if (rows.length === 0 && empty !== undefined) return <>{empty}</>
  return (
    <div className={cx('ds-table-wrap', className)}>
      <table className="ds-table" aria-label={label}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={alignClass(column.align)}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={rowKey(row, index)}>
              {columns.map((column) => (
                <td key={column.key} className={alignClass(column.align)}>
                  {column.render(row, index)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
