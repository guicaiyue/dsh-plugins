/**
 * 驾驶舱页面清单的纯逻辑（不碰 DOM / React / fetch，单测直接 import 这份 TS）。
 *
 * 页面清单有**两个来源**（SH4 双来源）：
 *   1. **模块清单**：根行的匿名注册表 `GET /api/harness/registry` 带回生成的 `MODULES`
 *      （每个 `modules/<id>/module.json` 的 `pages`）与 `activeModules`，这里把两者合成
 *      标签栏要的列表（新模块页面，组件由入口按需块登记进 `cockpit.page`）；
 *   2. **运行期 `cockpit.page` 槽**：独立插件在 `apply` 里 `ctx.slots.register({ name:
 *      'cockpit.page', key, order, label }, Component)` 登记的页面。M2 期间旧插件与新模块
 *      并存，这条通道是那时接住旧页面的；ME4 删掉最后一个旧包后现役没有旧插件包，
 *      12 页全部来自模块清单（K13 的 12 页基线），通道留着给独立插件用。
 *
 * 两个来源按 `key` 去重、合并后统一排序（`order` 升序，同 `order` 按 `key`，见
 * `comparePages`）。同 key 冲突时**插槽/旧插件优先**（先注册者胜，与 DSH keyed 插槽的
 * 「一 key 一条目、先到先得」一致）；注册表那一半的同 key 页面记为 skip 并 warn
 * （入口在登记页面时做这件事，见 `packages/dsh-harness/src/client/entry/apply.ts`）。
 *
 * 排序的次键是 `key` 不是 `label`：`label` 是随 locale / 文案表变的展示串，同 `order` 的两页
 * 在 zh_CN 与 C.UTF-8 下会因 `localeCompare` 给出不同次序（K13 复核：`credentials-vaultwarden`
 * 与 `horon-maintenance` 都是 order 30，`shell.cockpit.test` 82/84 vs 84/84）。`key` 是清单里的
 * ASCII 标识，用它当次键后顺序与语言环境无关，且与 `packages/dsh-harness/tests/pages/baseline.json`
 * 的 12 页顺序一致（凭证库在 Horon 维护前）。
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

/** `cockpit.page` 槽里一个条目（旧插件形态：`entry.options` 里带 `key/order/label`）。 */
export interface SlotEntryLike {
  readonly options?: {
    readonly key?: unknown
    readonly label?: unknown
    readonly order?: unknown
  } | undefined
}

/** 标签栏上的一页。 */
export interface CockpitPage {
  readonly key: string
  readonly label: string
  readonly order: number
  readonly slot: string
  /** 模块页面的模块 id；旧插件通过 `cockpit.page` 槽登记的页面是空串（不属于任何模块）。 */
  readonly moduleId: string
}

/**
 * 标签栏页面的排序比较器：`order` 升序，同 `order` 按 `key`。
 *
 * 导出给测试复用（`shell.cockpit.test.mjs` 用同一比较器算期望顺序，不另写一套）。
 * `localeCompare` 只作用在纯 ASCII 的 `key` 上，因此结果不受 `LANG` / `LC_ALL` 影响；
 * 不拿 `label` 当次键（`label` 随 locale 变，是同 order 页面次序漂移的来源）。
 */
export function comparePages(a: CockpitPage, b: CockpitPage): number {
  return a.order - b.order || a.key.localeCompare(b.key)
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
  pages.sort(comparePages)
  return pages
}

/**
 * 从 `cockpit.page` 槽的条目读页面（旧插件来源）。
 *
 * 只认 `options.key` 是非空字符串的条目（旧驾驶舱 `readPages` 同一口径）；标签用同一个
 * 容错取值（`pageLabel`：thunk 抛错退回 key）；`order` 非有限数字按 0；同 `key` 只留第一条。
 * 这些页面的组件由登记方自己给（不经入口的按需块），`moduleId` 记空串。
 */
export function pagesFromSlotEntries(
  entries: readonly SlotEntryLike[] | undefined | null,
  defaultSlot: string = PAGE_SLOT,
): CockpitPage[] {
  const seen = new Set<string>()
  const pages: CockpitPage[] = []
  for (const entry of entries ?? []) {
    const options = entry?.options
    const key = typeof options?.key === 'string' ? options.key : ''
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    const order = typeof options?.order === 'number' && Number.isFinite(options.order) ? options.order : 0
    pages.push({
      key,
      label: pageLabel({ key, label: options?.label }),
      order,
      slot: defaultSlot,
      moduleId: '',
    })
  }
  return pages
}

/**
 * 合并两个来源的页面：**先来的优先**（`preferred` 在前，同 `key` 只留先来的），
 * 最后按 `comparePages`（`order`，同 `order` 按 `key`）排序。
 *
 * 调用方把「插槽/旧插件」放在前面、注册表模块页面放在后面（SH4 定的优先级）：
 * 旧插件先登记的同 key 页面（例如旧 `design-system`）保留，模块页面跳过并在入口侧 warn。
 */
export function mergePages(
  preferred: readonly CockpitPage[],
  fallback: readonly CockpitPage[],
): CockpitPage[] {
  const seen = new Set<string>()
  const merged: CockpitPage[] = []
  for (const page of [...preferred, ...fallback]) {
    if (page.key === '' || seen.has(page.key)) continue
    seen.add(page.key)
    merged.push(page)
  }
  merged.sort(comparePages)
  return merged
}

/** 页面标题的文案键：与内核共享文案表 `KERNEL_MESSAGES`、旧包的 `page.<key>.title` 同口径。 */
export function pageTitleKey(pageKey: string): string {
  return `page.${pageKey}.title`
}

/** 查一条页面标题文案（返回 null = 这个页面没有标题词条，用页面自己的 label）。 */
export type PageTitleLookup = (messageKey: string) => string | null

/**
 * 按 locale 本地化页面标签（SH4）：文案表里有这一页的标题就用它（中英随 locale），
 * 没有就保留页面原来的 label（例如 Memory 示例页在中英里都叫 Memory）。
 */
export function localizePageLabels(pages: readonly CockpitPage[], lookup: PageTitleLookup): CockpitPage[] {
  return pages.map((page) => {
    const title = lookup(pageTitleKey(page.key))
    if (title === null || title === '') return page
    return title === page.label ? page : { ...page, label: title }
  })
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
