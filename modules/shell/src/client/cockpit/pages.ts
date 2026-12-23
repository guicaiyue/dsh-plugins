/**
 * 驾驶舱页面清单的纯逻辑（不碰 DOM / React / fetch，单测直接 import 这份 TS）。
 *
 * 旧包的页面清单来自运行时的 `cockpit.page` 字符串插槽：谁登记了一条带 `key` 的条目，
 * 谁就出现在标签栏上。M2 之后清单来自**模块清单**：根行的匿名注册表
 * `GET /api/harness/registry` 带回生成的 `MODULES`（每个 `modules/<id>/module.json` 的
 * `pages`）与 `activeModules`，这里把两者合成标签栏要的列表。
 *
 * 排序与旧包一致：`order` 升序，同 `order` 按 `label` 排序（`localeCompare`），
 * 仍相同再按 `key` 兜底保证结果稳定。
 */

import { ACTIVE_KEY, PAGE_SLOT } from './constants.ts'

/** 清单里的一个页面（`module.json` 的 `pages[]` + 生成的 `slot`）。 */
export interface ManifestPageLike {
  readonly key?: unknown
  readonly label?: unknown
  readonly order?: unknown
  readonly slot?: unknown
}

/** 清单里的一个模块（生成的 `MODULES` 元素的最小结构子集）。 */
export interface ManifestModuleLike {
  readonly id?: unknown
  readonly pages?: readonly ManifestPageLike[] | undefined
}

/** 标签栏上的一页。 */
export interface CockpitPage {
  readonly key: string
  readonly label: string
  readonly order: number
  readonly slot: string
  readonly moduleId: string
}

/**
 * 取页面标签：字符串就用它，空白 / 非字符串 / 取不到（含抛错的 thunk）一律退回 key。
 *
 * 旧包的 `pageLabel` 没有 try/catch（K12a 检查复现的既有 bug）：某个插件的
 * `label: () => t('…')` 抛错会让整个驾驶舱渲染白屏。新实现把整个取值过程包进
 * try/catch，标签取不到时用 key 兜底，绝不让标签栏因为一条标签挂掉。
 */
export function pageLabel(page: { readonly key?: unknown; readonly label?: unknown }): string {
  const key = typeof page?.key === 'string' ? page.key : String(page?.key ?? '')
  try {
    const candidate = typeof page?.label === 'function' ? (page.label as () => unknown)() : page?.label
    return typeof candidate === 'string' && candidate.trim() !== '' ? candidate : key
  } catch {
    return key
  }
}

/**
 * 由模块清单 + 活跃模块算标签栏页面。
 *
 * - 只保留 `activeModules` 里的模块（被关掉 / 非 ACTIVE 的模块页面不显示）；
 * - 页面 `key` 必须是非空字符串；同一个 `key` 只留第一条（keyed 插槽的「一 key 一条目」语义，
 *   清单生成器已经拒绝重复 key，这里再兜一层）；
 * - `order` 不是有限数字时按 0（与旧包一致）。
 */
export function pagesFromModules(
  modules: readonly ManifestModuleLike[] | undefined | null,
  activeModules: Iterable<string>,
  defaultSlot: string = PAGE_SLOT,
): CockpitPage[] {
  const active = new Set<string>()
  for (const id of activeModules ?? []) {
    if (typeof id === 'string' && id !== '') active.add(id)
  }
  const seen = new Set<string>()
  const pages: CockpitPage[] = []
  for (const module of modules ?? []) {
    const moduleId = typeof module?.id === 'string' ? module.id : ''
    if (moduleId === '' || !active.has(moduleId)) continue
    const list = Array.isArray(module.pages) ? module.pages : []
    for (const page of list) {
      const key = typeof page?.key === 'string' ? page.key : ''
      if (key === '' || seen.has(key)) continue
      seen.add(key)
      const order = typeof page.order === 'number' && Number.isFinite(page.order) ? page.order : 0
      const slot = typeof page.slot === 'string' && page.slot !== '' ? page.slot : defaultSlot
      pages.push({ key, label: pageLabel(page), order, slot, moduleId })
    }
  }
  pages.sort((a, b) => a.order - b.order || a.label.localeCompare(b.label) || a.key.localeCompare(b.key))
  return pages
}

/** 读浏览器里记住的当前标签页；storage 不可用（隐私模式 / 沙箱）时返回 null。 */
export function readStoredActive(): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(ACTIVE_KEY)
  } catch {
    return null
  }
}

/** 记住当前标签页；写失败（隐私模式 / 沙箱）不影响本次挂载内的切换。 */
export function storeActive(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(ACTIVE_KEY, key)
  } catch {
    // 忽略：选择仍然在本次挂载内生效。
  }
}

/**
 * 当前标签：记住的 key 还在清单里就用它，否则退回第一页；一页都没有时是 null。
 */
export function resolveActiveKey(pages: readonly CockpitPage[], stored: string | null): string | null {
  if (pages.length === 0) return null
  if (stored !== null && pages.some((page) => page.key === stored)) return stored
  return pages[0]?.key ?? null
}
