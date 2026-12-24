/**
 * 驾驶舱页面清单的纯逻辑（不碰 DOM / React / fetch，单测直接 import 这份 TS）。
 *
 * 页面清单的真源是**模块注册表**；运行期 `cockpit.page` 槽只是**显式兼容扩展**
 * （E3 收敛，取代 SH4 的「双来源同权」）：
 *   1. **注册表**（唯一真源）：根行的匿名注册表 `GET /api/harness/registry` 带回生成的
 *      `MODULES`（每个 `modules/<id>/module.json` 的 `pages`）与 `activeModules`，这里把
 *      两者合成标签栏要的列表。内置页（设计系统等）也在 `module.json` 里，客户端不硬编码。
 *   2. **`cockpit.page` 槽（兼容扩展）**：第三方插件在 `apply` 里
 *      `ctx.slots.register({ name: 'cockpit.page', key, order, label }, Component)` 登记的
 *      页面。**注册表已声明的 key，槽页一律不抢占**：模块活跃时以注册表页为准（换行渲染
 *      也由入口登记以更低 priority 覆盖，见 `packages/dsh-harness/src/client/entry/apply.ts`）；
 *      模块被停用后，同 key 的槽页是**残留**，一并屏蔽（不会「关掉模块后旧页面又冒出来」）。
 *      只有注册表没声明的 key 才作为扩展页显示。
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
 * 注册表里**所有已声明页面**的 key（含停用模块的页面）。
 *
 * 用来判定「槽里的这一页是不是模块页的残留」：槽页的 key 只要被任何一个模块声明过，
 * 就不能作为兼容扩展显示——模块活跃时注册表页已经在列表里，模块停用时这一页必须消失。
 */
export function declaredPageKeys(
  modules: readonly ManifestModuleLike[] | undefined | null,
): string[] {
  const keys: string[] = []
  for (const module of modules ?? []) {
    for (const page of Array.isArray(module?.pages) ? module.pages : []) {
      const key = typeof page?.key === 'string' ? page.key : ''
      if (key !== '' && !keys.includes(key)) keys.push(key)
    }
  }
  return keys
}

/** 一条被忽略的槽页：`registry-wins-over-slot`（模块活跃）或 `inactive-module`（模块停用残留）。 */
export interface PageConflict {
  readonly key: string
  readonly kind: 'registry-wins-over-slot' | 'inactive-module'
  /** 声明该 key 的模块 id（注册表页里有；停用模块的残留页从 `declaredKeys` 判出来时为空）。 */
  readonly moduleId: string
}

export interface PageMergeInput {
  /** 注册表页（只含活跃模块的页面），**胜出方**。 */
  readonly registryPages: readonly CockpitPage[]
  /** `cockpit.page` 槽里的页面（兼容扩展 + 可能残留的模块页）。 */
  readonly slotPages: readonly CockpitPage[]
  /** 注册表里已声明的全部页面 key（`declaredPageKeys(modules)`）。 */
  readonly declaredKeys: readonly string[]
}

export interface PageMergeOutcome {
  readonly pages: readonly CockpitPage[]
  readonly conflicts: readonly PageConflict[]
}

/**
 * 合并注册表页与槽页（E3「注册表为唯一真源」）：
 *
 * - 注册表页全部保留（同 key 只留第一条，清单生成器已拒重复）；
 * - 槽页的 key 已在注册表页里 → **忽略**（注册表优先），记 `registry-wins-over-slot`；
 * - 槽页的 key 被某个模块声明过、但模块现在不活跃 → **屏蔽**（停用模块不残留），
 *   记 `inactive-module`；
 * - 其余槽页 = 兼容扩展页，照常保留（第三方插件的页面仍能登记）。
 *
 * 最后统一按 `comparePages`（`order` 升序、同 order 按 key）排序。冲突列表交给调用方
 * 决定怎么记日志（驾驶舱只对 `inactive-module` warn；同 key 覆盖由入口在登记时 warn，
 * 避免同一条冲突打两遍）。
 */
export function mergePageSources(input: PageMergeInput): PageMergeOutcome {
  const pages: CockpitPage[] = []
  const seen = new Set<string>()
  const ownerOf = new Map<string, string>()
  for (const page of input.registryPages) {
    if (page.key === '' || seen.has(page.key)) continue
    seen.add(page.key)
    ownerOf.set(page.key, page.moduleId)
    pages.push(page)
  }

  const declared = new Set<string>()
  for (const key of input.declaredKeys) if (key !== '') declared.add(key)

  const conflicts: PageConflict[] = []
  for (const page of input.slotPages) {
    if (page.key === '') continue
    if (seen.has(page.key)) {
      conflicts.push({ key: page.key, kind: 'registry-wins-over-slot', moduleId: ownerOf.get(page.key) ?? '' })
      continue
    }
    if (declared.has(page.key)) {
      conflicts.push({ key: page.key, kind: 'inactive-module', moduleId: '' })
      continue
    }
    seen.add(page.key)
    pages.push(page)
  }

  pages.sort(comparePages)
  return { pages, conflicts }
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
