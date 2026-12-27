/**
 * 设计页的纯状态辅助：生成物过期判定、分页边界、表单冲突后的版本对齐。
 *
 * 视图组件只做渲染与请求编排，这些可单测的判断放这里。
 */
import { LIBRARY_PAGE_SIZE, USAGE_STALE_AFTER_MS } from './constants.ts'
import { CONTRACTS } from './tokens.ts'

export interface UsageFreshness {
  /** 生成时间距现在超过阈值（或时间不可解析）→ true，页面显示「可能过期」提示。 */
  readonly stale: boolean
  readonly ageMs: number | null
  readonly ageDays: number | null
}

/** 生成物时间戳是否已超过「可能过期」阈值；时间不可解析按过期处理（提示重新生成）。 */
export function usageFreshness(
  generatedAt: string,
  now: number,
  maxAgeMs: number = USAGE_STALE_AFTER_MS,
): UsageFreshness {
  const time = Date.parse(generatedAt)
  if (!Number.isFinite(time)) return { stale: true, ageMs: null, ageDays: null }
  const ageMs = Math.max(0, now - time)
  return { stale: ageMs > maxAgeMs, ageMs, ageDays: Math.floor(ageMs / (24 * 60 * 60 * 1000)) }
}

/** 生成物时间戳的人读格式（固定为 `YYYY-MM-DD HH:mm`，不依赖运行环境时区差异过大的本地化）。 */
export function formatGeneratedAt(generatedAt: string): string {
  const time = Date.parse(generatedAt)
  if (!Number.isFinite(time)) return generatedAt
  return formatTimestamp(time)
}

/** 毫秒时间戳 → `YYYY-MM-DD HH:mm`（固定格式，测试不依赖本地化）。 */
export function formatTimestamp(ms: number): string {
  const time = Number.isFinite(ms) ? ms : 0
  const date = new Date(time)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 列表总页数（空列表也算 1 页，避免出现「第 1 / 0 页」）。 */
export function pageCount(total: number, limit: number = LIBRARY_PAGE_SIZE): number {
  const size = limit > 0 ? limit : LIBRARY_PAGE_SIZE
  return Math.max(1, Math.ceil(Math.max(0, total) / size))
}

/** 第 n 页（1 起）的 offset。 */
export function pageOffset(page: number, limit: number = LIBRARY_PAGE_SIZE): number {
  return Math.max(0, (Math.max(1, page) - 1) * limit)
}

/** 当前 offset 落在第几页（1 起）。 */
export function pageOfOffset(offset: number, limit: number = LIBRARY_PAGE_SIZE): number {
  const size = limit > 0 ? limit : LIBRARY_PAGE_SIZE
  return Math.floor(Math.max(0, offset) / size) + 1
}

/** 把 offset 夹到列表范围内（删除/筛选后总数变小时回到最后一页）。 */
export function clampOffset(offset: number, total: number, limit: number = LIBRARY_PAGE_SIZE): number {
  if (total <= 0) return 0
  const last = pageOffset(pageCount(total, limit), limit)
  return Math.min(Math.max(0, offset), last)
}

/** 冲突后表单保留草稿，只把 expectedRevision 对齐到新版本（用户确认后再提交一次）。 */
export function alignRevision(current: number, latest: number): number {
  return Number.isFinite(latest) && latest >= 0 ? latest : current
}

/**
 * 从 409 文案里读宿主当前版本号（`revision-conflict` 的 message 形如「…当前是 N…」）。
 * 宿主不返回结构化 details，读不到就返回 null（视图会重新 GET 详情拿最新 revision）。
 */
export function currentRevisionFromMessage(message: string): number | null {
  const match = /当前是\s*(\d+)/.exec(message)
  if (match === null) return null
  const value = Number(match[1])
  return Number.isFinite(value) ? value : null
}

/** 草稿是否相对基线有改动（未改动时不弹「放弃修改」确认）。 */
export function isDirty(baseline: Record<string, string>, draft: Record<string, string>): boolean {
  return Object.keys({ ...baseline, ...draft }).some((key) => (baseline[key] ?? '') !== (draft[key] ?? ''))
}

/**
 * 上游资料库的标签 → 最接近的生产组件（`libs/ui-react` 的 51 项契约）。
 *
 * 资料库的分类标签是中文场景词（按钮、表单、弹窗…），不是契约名；这里给一份人工映射，
 * 只用于详情里的「可能是这些生产组件」提示，不自动改写任何数据。映射不到时页面显示
 * 「暂无对应生产组件」，不硬凑。
 */
export const TAG_TO_CONTRACTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  按钮: ['button', 'icon-button', 'toggle-group'],
  表单: ['text-field', 'textarea', 'select', 'checkbox', 'radio', 'switch', 'slider', 'segmented-control', 'form-field'],
  选择: ['select', 'combobox', 'checkbox', 'radio', 'switch', 'segmented-control', 'toggle-group', 'slider'],
  弹窗: ['dialog', 'drawer', 'popover', 'context-menu', 'command-palette', 'hover-card'],
  对话: ['dialog', 'drawer'],
  提示: ['tooltip', 'toast', 'alert', 'badge'],
  加载: ['spinner', 'skeleton', 'progress'],
  进度: ['progress'],
  分页: ['pagination'],
  筛选: ['combobox', 'toggle-group', 'text-field'],
  导航: ['tabs', 'breadcrumb', 'dropdown-menu', 'pagination', 'link'],
  切换: ['switch', 'toggle-group', 'tabs', 'segmented-control'],
  展开: ['collapsible', 'dropdown-menu'],
  遮罩: ['dialog', 'drawer', 'popover'],
  搜索: ['text-field', 'combobox', 'command-palette'],
  数据: ['list', 'table', 'sortable-list'],
  布局: ['stack', 'row', 'grid', 'split', 'surface', 'scroll-area', 'spacer', 'divider'],
  拖拽: ['sortable-list'],
  日期: ['date-picker'],
  对话气泡: ['hover-card'],
  媒体: [],
  评分: [],
  目录: ['breadcrumb', 'list'],
  配色方案: [],
  动画: [],
  层级: [],
})

export interface InferredContracts {
  readonly ready: readonly string[]
  readonly planned: readonly string[]
}

/** 按标签推断可能对应的生产组件（去重、排序；分 ready / planned 两档）。 */
export function inferContracts(tags: readonly string[]): InferredContracts {
  const names = new Set<string>()
  for (const tag of tags) {
    for (const name of TAG_TO_CONTRACTS[tag] ?? []) names.add(name)
  }
  const known = new Map(CONTRACTS.map((contract) => [contract.name, contract] as const))
  const ready: string[] = []
  const planned: string[] = []
  for (const name of [...names].sort()) {
    const contract = known.get(name)
    if (contract === undefined) continue
    if (contract.status === 'ready') ready.push(name)
    else planned.push(name)
  }
  return { ready, planned }
}
