/**
 * 组件目录（「组件浏览」左列）：搜索 + 状态筛选 + 分类筛选 + 分页列表。
 *
 * 这个文件是**纯展示**：过滤、页码、选中都由 `ComponentsView` 持有，因为窄屏（≤860px）目录
 * 会被搬进共享 Drawer —— Drawer 关闭时子树会卸载，状态留在父级才能「关掉抽屉、重新打开时
 * 搜索词与页码都还在」。
 *
 * - 目录项优先展示中文名，副行展示英文导出名 / 契约名，保留英文查找能力；
 * - 状态筛选保留「全部 51 / 可直接使用 43 / 待实现 8」；分类筛选按 tier（核心/扩展/布局）；
 * - 分页两种形态：目录列够宽时用共享 `Pagination`（数字页码）；列窄（≤1100px 视口）时用
 *   `compact` 紧凑条「‹ 第 N / M 页 ›」—— 不是 CSS 藏按钮，而是真正的窄列排版；
 * - 控件全部来自 `@dsh-harness/ui-react`，本文件只负责目录的呈现与回调。
 */
import { useMemo } from 'react'
import { Badge, Button, Input, Pagination, SegmentedControl, Select } from '@dsh-harness/ui-react'
import {
  CONTRACT_TIER_OPTIONS,
  CONTRACT_ZH_NAMES,
  contractZhName,
  type ContractTierFilter,
} from '../constants.ts'
import { CONTRACT_TOTALS, type ContractItem } from '../tokens.ts'

export type CatalogStatus = 'all' | 'ready' | 'planned'

export interface CatalogFilter {
  readonly query: string
  readonly status: CatalogStatus
  readonly tier: ContractTierFilter
}

export interface ComponentCatalogProps {
  /** 当前页的行。 */
  readonly rows: readonly ContractItem[]
  /** 过滤后的总数（计数与「无匹配」判定用它，不是当前页行数）。 */
  readonly total: number
  readonly query: string
  readonly status: CatalogStatus
  readonly tier: ContractTierFilter
  readonly page: number
  readonly pageCount: number
  readonly selectedName: string
  readonly pager: 'full' | 'compact'
  readonly onQueryChange: (value: string) => void
  readonly onStatusChange: (value: CatalogStatus) => void
  readonly onTierChange: (value: ContractTierFilter) => void
  readonly onPageChange: (page: number) => void
  readonly onReset: () => void
  readonly onSelect: (name: string) => void
  readonly inDrawer?: boolean
}

export const CATALOG_STATUS_OPTIONS: readonly { value: CatalogStatus; label: string }[] = [
  { value: 'all', label: `全部 ${String(CONTRACT_TOTALS.total)}` },
  { value: 'ready', label: `可直接使用 ${String(CONTRACT_TOTALS.ready)}` },
  { value: 'planned', label: `待实现 ${String(CONTRACT_TOTALS.planned)}` },
]

const TIER_SELECT_OPTIONS = CONTRACT_TIER_OPTIONS.map((option) => ({ value: option.value, label: option.label }))

/** 组件目录的过滤规则（中文名 / 契约名 / 导出名 / kit 类都能搜到）。 */
export function filterContracts(
  contracts: readonly ContractItem[],
  { query, status, tier }: CatalogFilter,
): readonly ContractItem[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return contracts.filter((row) => {
    if (status === 'ready' && row.status !== 'ready') return false
    if (status === 'planned' && row.status !== 'planned') return false
    if (tier !== 'all' && row.tier !== tier) return false
    if (tokens.length === 0) return true
    const haystack = [contractZhName(row.name), row.name, row.export, `.${row.class}`, CONTRACT_ZH_NAMES[row.name] ?? '']
      .join(' ')
      .toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

/** 目录行的副行文字：英文导出名（多导出名只取第一个）或契约名。 */
function exportLabel(row: ContractItem): string {
  if (row.export === '') return row.name
  return row.export.split(',')[0]?.trim() ?? row.name
}

export function ComponentCatalog({
  rows,
  total,
  query,
  status,
  tier,
  page,
  pageCount,
  selectedName,
  pager,
  onQueryChange,
  onStatusChange,
  onTierChange,
  onPageChange,
  onReset,
  onSelect,
  inDrawer = false,
}: ComponentCatalogProps) {
  const hasActiveFilter = query.trim() !== '' || status !== 'all' || tier !== 'all'
  const pageRows = useMemo(() => rows, [rows])

  return (
    <aside
      className="dsg-cb-catalog"
      aria-label="组件契约目录"
      data-component-catalog=""
      data-in-drawer={inDrawer ? '' : undefined}
    >
      <div className="dsg-cb-cat-controls">
        <div className="dsg-cb-cat-title-row">
          <h3 className="dsg-cb-cat-heading">{inDrawer ? '筛选结果' : '组件目录'}</h3>
          <span className="dsg-cb-cat-count" data-component-count={total}>
            {total} 项
          </span>
        </div>
        <div className="dsg-cb-cat-search">
          <Input
            size="sm"
            className="dsg-cb-search-input"
            value={query}
            placeholder="中文名 / 英文名 / 导出名"
            aria-label="搜索组件"
            data-component-search=""
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </div>
        <div className="dsg-cb-cat-filters">
          <div data-component-filter="">
            <SegmentedControl
              label="契约状态筛选"
              size="sm"
              options={CATALOG_STATUS_OPTIONS}
              value={status}
              onChange={(value) => onStatusChange(value as CatalogStatus)}
            />
          </div>
          <Select
            size="sm"
            aria-label="契约分类筛选"
            data-tier-filter=""
            value={tier}
            options={TIER_SELECT_OPTIONS}
            onChange={(event) => onTierChange(event.target.value as ContractTierFilter)}
          />
        </div>
      </div>

      <div className="dsg-cb-cat-list" data-component-list="" role="group" aria-label="组件契约列表">
        {pageRows.length === 0 ? (
          <div className="dsg-cb-cat-empty">
            <Badge tone="neutral">无匹配</Badge>
            <span className="dsg-note">没有符合当前筛选的组件</span>
            <Button size="sm" variant="ghost" onClick={onReset}>
              清除筛选
            </Button>
          </div>
        ) : (
          pageRows.map((row) => {
            const active = row.name === selectedName
            const zh = contractZhName(row.name)
            return (
              <Button
                key={row.name}
                type="button"
                variant={active ? 'neutral' : 'ghost'}
                size="sm"
                className="dsg-cb-cat-item"
                data-component-item=""
                data-component-name={row.name}
                data-component-row={row.name}
                aria-current={active ? 'true' : undefined}
                onClick={() => onSelect(row.name)}
              >
                <span className="dsg-cb-item-text">
                  <span className="dsg-cb-item-zh">{zh}</span>
                  <span className="dsg-cb-item-en">{exportLabel(row)}</span>
                </span>
                {row.status === 'planned' ? <span className="dsg-cb-dot" title="待实现" aria-label="待实现" /> : null}
              </Button>
            )
          })
        )}
      </div>

      <div className="dsg-cb-cat-foot" data-component-pagination="">
        {pager === 'full' ? (
          <Pagination
            page={page}
            pageCount={pageCount}
            onChange={onPageChange}
            label="组件目录分页"
            className="dsg-cb-pager"
          />
        ) : (
          <div className="dsg-cb-pager-compact" data-pager-compact="">
            <Button
              size="sm"
              variant="ghost"
              aria-label="上一页"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
            >
              ‹
            </Button>
            <span className="dsg-cb-pager-text">
              第 {page} / {pageCount} 页
            </span>
            <Button
              size="sm"
              variant="ghost"
              aria-label="下一页"
              disabled={page >= pageCount}
              onClick={() => onPageChange(page + 1)}
            >
              ›
            </Button>
          </div>
        )}
        {hasActiveFilter ? (
          <Button size="sm" variant="ghost" onClick={onReset}>
            重置筛选
          </Button>
        ) : null}
      </div>
    </aside>
  )
}
