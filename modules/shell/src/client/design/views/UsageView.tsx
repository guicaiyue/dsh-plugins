/**
 * 「页面检查」二级页（`SpecView section="usage"`）：扫描快照的统计、按问题类别筛选、
 * 分页的逐页列表与每页详情弹窗。
 *
 * 数据全部来自生成物 `generated/usage.ts`（`tools/design/system/inventory.mjs` 扫描各模块
 * `src/client` 页面源码得到）：共享组件引用、自造控件、样式注入、旧皮肤线索、迁移建议。
 * 页面不手写数字，也不做第二套推断：
 *   - 顶部关键数字直接用生成物的 `totals`（页面数、引用数、各线索的「条数 / 涉及页数」）；
 *   - 逐页项与详情直接用每页的 `sharedComponents` / `customControls` / `styleInjections` /
 *     `legacySignals` / `migration`（含 `file:line`），不截断、不改写；
 *   - 生成时间与 `gitHead` 只用于「快照是否可能过期」的提示，**不代表检查通过**：
 *     快照新鲜只说明生成时间在 7 天内，线索是否要处理、生成物是否与源码一致，都要看线索本身
 *     与 `--check` 退出码。命令与扫描口径放在页末「检查与重新生成」折叠里，不占首屏。
 *
 * 线索≠错误：这些是源码扫描线索，不是运行时错误；列表里线索为 0 的页面显示「无快照线索」，
 * 不写成「通过」。详情弹窗（`Dialog size="xl"`，portal 到 body）在父级 `active=false`
 * （外层把这个分段 hidden 掉）时自动关闭，避免切走后浮层还挂在页面上。
 *
 * 首屏顺序按「有线索的页先出现」：`ORDERED_PAGES` 稳定分区（有线索的页保持来源顺序在前、
 * 无快照线索的页在后），翻页仍覆盖全部页面。详情里共享组件引用按 `file:line` 归并（同一处
 * 导入的组件名并列），行号逐个保留，避免同一个路径重复打印几十遍；零值类别不占徽章位置。
 */
import { useEffect, useState } from 'react'
import {
  Badge,
  Button,
  Chip,
  Collapsible,
  Dialog,
  EmptyState,
  Pagination,
  StatusAlert,
} from '@dsh-harness/ui-react'
import { USAGE, USAGE_CHECK_COMMAND, USAGE_GENERATED_AT, USAGE_GIT_HEAD } from '../../generated/usage.ts'
import { USAGE_STALE_AFTER_MS } from '../constants.ts'
import { formatGeneratedAt, pageCount, pageOffset, usageFreshness } from '../state.ts'

export interface UsageViewProps {
  /** 当前时间（毫秒）；默认取系统时间。只用于判断快照是否超过 7 天。 */
  readonly now?: number | undefined
  /** 外层是否正显示本分段；false 时关掉详情弹窗（hidden 关不掉 portal）。默认 true。 */
  readonly active?: boolean | undefined
}

interface UsageSignal {
  readonly signal: string
  readonly detail?: string
  readonly file: string
  readonly line: number
}

interface UsageShared {
  readonly name: string
  readonly file: string
  readonly line: number
}

interface UsagePage {
  readonly module: string
  readonly moduleName: string
  readonly key: string
  readonly label: string
  readonly order: number
  readonly component: string
  readonly marker: string
  readonly entry: string
  readonly files: readonly string[]
  readonly fileCount: number
  readonly sharedComponents: readonly UsageShared[]
  readonly sharedComponentCount: number
  readonly customControls: readonly UsageSignal[]
  readonly customControlCount: number
  readonly styleInjections: readonly UsageSignal[]
  readonly styleInjectionCount: number
  readonly legacySignals: readonly UsageSignal[]
  readonly legacySignalCount: number
  readonly migration: readonly string[]
}

interface UsageTotals {
  readonly pages: number
  readonly sharedComponentRefs: number
  readonly pagesWithSharedComponents: number
  readonly pagesWithoutSharedComponents: readonly string[]
  readonly customControlCount: number
  readonly pagesWithCustomControls: number
  readonly styleInjectionCount: number
  readonly pagesWithStyleInjection: number
  readonly legacySignalCount: number
  readonly pagesWithLegacySignals: number
  readonly migrationPageCount: number
  readonly migrationItemCount: number
}

interface UsageShape {
  readonly pages: readonly UsagePage[]
  readonly totals: UsageTotals
}

const USAGE_DATA: UsageShape = USAGE as unknown as UsageShape
const PAGES: readonly UsagePage[] = USAGE_DATA.pages
const TOTALS: UsageTotals = USAGE_DATA.totals

/** 重新生成命令（与生成物文件头注释里的命令同源）。 */
const USAGE_WRITE_COMMAND =
  'node tools/design/system/inventory.mjs --write-usage modules/shell/src/client/generated/usage.ts --write-catalog modules/shell/src/client/generated/catalog.ts'

/** 逐页列表每页条数（13 页 → 3 页，窄屏也能一屏读到几页）。 */
const USAGE_PAGE_SIZE = 6

type IssueFilter = 'all' | 'custom' | 'style' | 'legacy' | 'migration'

interface IssueOption {
  readonly value: IssueFilter
  readonly label: string
  readonly count: number
}

const ISSUE_OPTIONS: readonly IssueOption[] = [
  { value: 'all', label: '全部', count: TOTALS.pages },
  { value: 'custom', label: '自造控件', count: TOTALS.pagesWithCustomControls },
  { value: 'style', label: '样式注入', count: TOTALS.pagesWithStyleInjection },
  { value: 'legacy', label: '旧皮肤线索', count: TOTALS.pagesWithLegacySignals },
  { value: 'migration', label: '迁移建议', count: TOTALS.migrationPageCount },
]

type SignalKind = 'custom-control' | 'style-injection' | 'legacy-signal'

interface SignalGroup {
  readonly kind: SignalKind
  readonly label: string
  readonly items: readonly UsageSignal[]
}

function signalGroups(page: UsagePage): readonly SignalGroup[] {
  return [
    { kind: 'custom-control', label: '自造控件', items: page.customControls },
    { kind: 'style-injection', label: '样式注入', items: page.styleInjections },
    { kind: 'legacy-signal', label: '旧皮肤线索', items: page.legacySignals },
  ]
}

function pageKey(page: UsagePage): string {
  return `${page.module}:${page.key}`
}

function pageIssueCount(page: UsagePage): number {
  return (
    page.customControlCount +
    page.styleInjectionCount +
    page.legacySignalCount +
    page.migration.length
  )
}

function pageMatches(page: UsagePage, filter: IssueFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'custom') return page.customControlCount > 0
  if (filter === 'style') return page.styleInjectionCount > 0
  if (filter === 'legacy') return page.legacySignalCount > 0
  return page.migration.length > 0
}

/** 有线索的页排前面（稳定分区：两组内部都保持生成物里的顺序，翻页仍覆盖全部页面）。 */
const ORDERED_PAGES: readonly UsagePage[] = [...PAGES].sort(
  (left, right) => (pageIssueCount(left) > 0 ? 0 : 1) - (pageIssueCount(right) > 0 ? 0 : 1),
)

interface SharedLocation {
  readonly file: string
  readonly line: number
  readonly names: readonly string[]
}

/**
 * 共享组件引用按 `file:line` 归并：同一处 import 的多个组件并列，行号一个都不丢；
 * 同一个文件的多处 import 保持行号顺序。这样 47 条引用只占 3 行，而不是把同一路径打印几十遍。
 */
function groupSharedRefs(refs: readonly UsageShared[]): readonly SharedLocation[] {
  const map = new Map<string, { file: string; line: number; names: string[] }>()
  for (const ref of refs) {
    const key = `${ref.file}:${String(ref.line)}`
    const entry = map.get(key)
    if (entry === undefined) map.set(key, { file: ref.file, line: ref.line, names: [ref.name] })
    else if (!entry.names.includes(ref.name)) entry.names.push(ref.name)
  }
  return [...map.values()]
    .sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line)
    .map((entry) => ({ file: entry.file, line: entry.line, names: entry.names }))
}

function signalKey(kind: string, signal: UsageSignal): string {
  return `${kind}:${signal.file}:${String(signal.line)}:${signal.signal}`
}

export function UsageView({ now, active = true }: UsageViewProps) {
  const stamp = now ?? Date.now()
  const freshness = usageFreshness(USAGE_GENERATED_AT, stamp, USAGE_STALE_AFTER_MS)

  const [filter, setFilter] = useState<IssueFilter>('all')
  const [page, setPage] = useState(1)
  const [detailKey, setDetailKey] = useState<string | null>(null)
  const [filesOpen, setFilesOpen] = useState(false)
  const [commandsOpen, setCommandsOpen] = useState(false)

  // 分段被外层 hidden 掉时关掉 portal 弹窗；筛选、分页与折叠状态保留，切回来接着看。
  useEffect(() => {
    if (!active) setDetailKey(null)
  }, [active])

  const filtered = ORDERED_PAGES.filter((entry) => pageMatches(entry, filter))
  const pagesTotal = pageCount(filtered.length, USAGE_PAGE_SIZE)
  const currentPage = Math.min(page, pagesTotal)
  const start = pageOffset(currentPage, USAGE_PAGE_SIZE)
  const visible = filtered.slice(start, start + USAGE_PAGE_SIZE)
  const detail = detailKey === null ? null : (PAGES.find((entry) => pageKey(entry) === detailKey) ?? null)
  const detailOpen = detail !== null && active

  function chooseFilter(next: IssueFilter): void {
    setFilter(next)
    setPage(1)
  }

  function openDetail(entry: UsagePage): void {
    setDetailKey(pageKey(entry))
    setFilesOpen(false)
  }

  function clearFilters(): void {
    setFilter('all')
    setPage(1)
  }

  const groupedRefs = detail === null ? [] : groupSharedRefs(detail.sharedComponents)
  const groups = detail === null ? [] : signalGroups(detail)

  return (
    <>
      <header className="dsg-spec-head">
        <div className="dsg-spec-head-top">
          <div className="dsg-spec-head-main">
            <h2 className="dsg-spec-title" id="dsg-spec-usage-title">
              页面检查
            </h2>
            <p className="dsg-spec-desc">
              {'由各模块页面源码扫描得到的快照线索，不是运行时错误；快照新鲜也不代表检查通过。'}
            </p>
          </div>
          <div className="dsg-spec-meta">
            <Badge
              tone={freshness.stale ? 'warn' : 'neutral'}
              data-usage-stale={freshness.stale ? 'true' : 'false'}
              data-spec-stale={freshness.stale ? 'true' : 'false'}
            >
              {freshness.stale ? '快照可能过期' : '快照新鲜'}
            </Badge>
            <span className="dsg-spec-note" data-usage-generated-at={USAGE_GENERATED_AT}>
              扫描于 {formatGeneratedAt(USAGE_GENERATED_AT)}
            </span>
          </div>
        </div>
      </header>

      {freshness.stale ? (
        <StatusAlert tone="warn" title="扫描快照可能过期">
          {`生成时间超过 ${String(Math.floor(USAGE_STALE_AFTER_MS / (24 * 60 * 60 * 1000)))} 天，页面源码可能已经变化。重新生成后再看这里的线索。`}
        </StatusAlert>
      ) : null}

      <section className="dsg-spec-section" aria-labelledby="dsg-spec-usage-title">
        <div className="dsg-spec-stats" data-usage-totals="" data-spec-totals="">
          <div className="dsg-spec-stat" data-spec-total="pages">
            <span className="dsg-spec-stat-value">{TOTALS.pages}</span>
            <span className="dsg-spec-stat-label">页面 · {TOTALS.sharedComponentRefs} 处引用</span>
          </div>
          <div className="dsg-spec-stat" data-spec-total="custom">
            <span className="dsg-spec-stat-value">{TOTALS.customControlCount}</span>
            <span className="dsg-spec-stat-label">自造控件 · {TOTALS.pagesWithCustomControls} 页</span>
          </div>
          <div className="dsg-spec-stat" data-spec-total="style">
            <span className="dsg-spec-stat-value">{TOTALS.styleInjectionCount}</span>
            <span className="dsg-spec-stat-label">样式注入 · {TOTALS.pagesWithStyleInjection} 页</span>
          </div>
          <div className="dsg-spec-stat" data-spec-total="legacy">
            <span className="dsg-spec-stat-value">{TOTALS.legacySignalCount}</span>
            <span className="dsg-spec-stat-label">旧皮肤线索 · {TOTALS.pagesWithLegacySignals} 页</span>
          </div>
          <div className="dsg-spec-stat" data-spec-total="migration">
            <span className="dsg-spec-stat-value">{TOTALS.migrationItemCount}</span>
            <span className="dsg-spec-stat-label">迁移建议 · {TOTALS.migrationPageCount} 页</span>
          </div>
        </div>

        <div className="dsg-spec-toolbar">
          <div className="dsg-spec-chips" role="group" aria-label="问题筛选">
            {ISSUE_OPTIONS.map((option) => (
              <Chip
                key={option.value}
                size="sm"
                label={`${option.label} ${String(option.count)}`}
                selected={filter === option.value}
                onClick={() => chooseFilter(option.value)}
              />
            ))}
          </div>
          <p className="dsg-spec-count" data-spec-usage-count="">
            匹配 {filtered.length} / 共 {PAGES.length} 页
          </p>
        </div>

        {filtered.length === 0 ? (
          <div data-spec-usage-empty="">
            <EmptyState
              title="没有匹配的页面"
              description="换个问题类别，或清空筛选看全部页面。"
              action={
                <Button size="sm" data-action="clear-issue-filter" onClick={clearFilters}>
                  清空筛选
                </Button>
              }
            />
          </div>
        ) : (
          <ul className="dsg-spec-pages" data-usage-pages="" data-spec-usage-list="">
            {visible.map((entry) => (
              <li
                className="dsg-spec-page"
                key={pageKey(entry)}
                data-page-item=""
                data-page-key={pageKey(entry)}
                data-spec-page={pageKey(entry)}
                data-page-issues={String(pageIssueCount(entry))}
              >
                <div className="dsg-spec-page-main">
                  <div className="dsg-spec-page-title">
                    <span className="dsg-spec-strong">{entry.label}</span>
                    <span className="dsg-spec-mono">{pageKey(entry)}</span>
                  </div>
                  <div className="dsg-spec-badges">
                    {entry.customControlCount > 0 ? (
                      <Badge tone="neutral">自造控件 {entry.customControlCount}</Badge>
                    ) : null}
                    {entry.styleInjectionCount > 0 ? (
                      <Badge tone="neutral">样式注入 {entry.styleInjectionCount}</Badge>
                    ) : null}
                    {entry.legacySignalCount > 0 ? (
                      <Badge tone="neutral">旧皮肤线索 {entry.legacySignalCount}</Badge>
                    ) : null}
                    {entry.migration.length > 0 ? (
                      <Badge tone="neutral">迁移建议 {entry.migration.length}</Badge>
                    ) : null}
                    {pageIssueCount(entry) === 0 ? <Badge tone="neutral">无快照线索</Badge> : null}
                  </div>
                </div>
                <div className="dsg-spec-page-actions">
                  <span className="dsg-spec-note">{entry.fileCount} 个文件</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    data-action="open-issue-detail"
                    aria-label={`查看 ${entry.moduleName} · ${entry.label} 的检查详情`}
                    onClick={() => openDetail(entry)}
                  >
                    详情
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {filtered.length > 0 ? (
          <div
            className="dsg-spec-pagebar"
            data-usage-pagination=""
            data-spec-usage-pagination=""
            data-page-size={String(USAGE_PAGE_SIZE)}
            data-page-count={String(pagesTotal)}
            data-page-of={`${String(currentPage)}/${String(pagesTotal)}`}
          >
            <span className="dsg-spec-note">
              第 {currentPage} / {pagesTotal} 页 · 每页 {USAGE_PAGE_SIZE} 条
            </span>
            {pagesTotal > 1 ? (
              <Pagination
                page={currentPage}
                pageCount={pagesTotal}
                onChange={setPage}
                label="页面检查分页"
              />
            ) : null}
          </div>
        ) : null}
      </section>

      <div className="dsg-spec-folds" data-spec-fold="usage-commands">
        <Collapsible
          title="检查与重新生成"
          open={commandsOpen}
          onToggle={(next) => setCommandsOpen(next)}
        >
          <dl className="dsg-spec-kv">
            <dt>检查</dt>
            <dd className="dsg-spec-mono" data-usage-commands="">
              {USAGE_CHECK_COMMAND}
            </dd>
            <dt>重新生成</dt>
            <dd className="dsg-spec-mono">{USAGE_WRITE_COMMAND}</dd>
            <dt>生成物</dt>
            <dd className="dsg-spec-mono">
              modules/shell/src/client/generated/usage.ts · modules/shell/src/client/generated/catalog.ts
            </dd>
            <dt>快照来源</dt>
            <dd className="dsg-spec-mono">
              {USAGE_GIT_HEAD} · 生成于 {formatGeneratedAt(USAGE_GENERATED_AT)}
            </dd>
          </dl>
          <p className="dsg-spec-note" data-usage-criteria="">
            {'扫描口径：共享组件 = 从 @dsh-harness/ui-react 根入口导入的标识符；自造控件 = 源码里手写的 button/input/select/textarea 与 role=dialog；旧皮肤线索 = 旧 gallery 导入、宿主 token、dangerouslySetInnerHTML、local-storage 等。逐页问题与 file:line 在每页详情里，完整数据在 generated/usage.ts。'}
          </p>
        </Collapsible>
      </div>

      <Dialog
        open={detailOpen}
        onClose={() => setDetailKey(null)}
        title={detail === null ? '检查详情' : `${detail.moduleName} · ${detail.label}`}
        size="xl"
      >
        {detail === null ? null : (
          <div
            className="dsg-spec-detail"
            data-usage-detail=""
            data-spec-usage-detail=""
            data-issue-detail=""
            data-issue-page={pageKey(detail)}
          >
            <div className="dsg-spec-detail-meta">
              <span className="dsg-spec-mono">{detail.entry}</span>
              <span className="dsg-spec-note">{detail.fileCount} 个文件</span>
            </div>
            <div className="dsg-spec-badges">
              <Badge tone="neutral">{detail.sharedComponentCount} 处共享组件引用</Badge>
              {detail.customControlCount > 0 ? (
                <Badge tone="neutral">{detail.customControlCount} 自造控件</Badge>
              ) : null}
              {detail.styleInjectionCount > 0 ? (
                <Badge tone="neutral">{detail.styleInjectionCount} 样式注入</Badge>
              ) : null}
              {detail.legacySignalCount > 0 ? (
                <Badge tone="neutral">{detail.legacySignalCount} 旧皮肤线索</Badge>
              ) : null}
              {detail.migration.length > 0 ? (
                <Badge tone="neutral">{detail.migration.length} 迁移建议</Badge>
              ) : null}
            </div>

            {groups.map((group) =>
              group.items.length === 0 ? null : (
                <section className="dsg-spec-detail-block" key={group.kind} data-issue-group={group.kind}>
                  <h3 className="dsg-spec-block-title">
                    {group.label}（{group.items.length}）
                  </h3>
                  <ul className="dsg-spec-signals">
                    {group.items.map((signal) => (
                      <li
                        className="dsg-spec-signal"
                        key={signalKey(group.kind, signal)}
                        data-issue-item=""
                        data-issue-kind={group.kind}
                      >
                        <span className="dsg-spec-strong">{signal.signal}</span>
                        {signal.detail === undefined ? null : (
                          <span className="dsg-spec-note">{signal.detail}</span>
                        )}
                        <span className="dsg-spec-path" data-issue-path="">
                          {signal.file}:{signal.line}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              ),
            )}

            {detail.migration.length === 0 ? null : (
              <section className="dsg-spec-detail-block" data-issue-group="migration">
                <h3 className="dsg-spec-block-title">迁移建议（{detail.migration.length}）</h3>
                <ul className="dsg-spec-migrations">
                  {detail.migration.map((item) => (
                    <li className="dsg-spec-migration" key={item} data-issue-item="" data-issue-kind="migration">
                      {item}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {pageIssueCount(detail) === 0 ? (
              <p className="dsg-spec-note" data-issue-empty="">
                这一页没有自造控件、样式注入或旧皮肤线索；快照线索为 0 不代表评审通过。
              </p>
            ) : null}

            <section className="dsg-spec-detail-block" data-issue-group="shared">
              <h3 className="dsg-spec-block-title">共享组件引用（{detail.sharedComponentCount}）</h3>
              {groupedRefs.length === 0 ? (
                <p className="dsg-spec-note">未引用 @dsh-harness/ui-react。</p>
              ) : (
                <div data-issue-refs="">
                  {groupedRefs.map((location) => (
                    <div
                      className="dsg-spec-ref-row"
                      key={`${location.file}:${String(location.line)}`}
                    >
                      <span className="dsg-spec-path" data-issue-ref-path="">
                        {location.file}:{location.line}
                      </span>
                      <span className="dsg-spec-note">{location.names.join('、')}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <div data-spec-fold="files">
              <Collapsible
                title={`扫描范围（${detail.fileCount} 个文件）`}
                open={filesOpen}
                onToggle={(next) => setFilesOpen(next)}
              >
                <ul className="dsg-spec-files" data-issue-files="">
                  {detail.files.map((file) => (
                    <li className="dsg-spec-mono" key={file}>
                      {file}
                    </li>
                  ))}
                </ul>
              </Collapsible>
            </div>
          </div>
        )}
      </Dialog>
    </>
  )
}
