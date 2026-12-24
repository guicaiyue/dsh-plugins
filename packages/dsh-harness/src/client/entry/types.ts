/**
 * 唯一浏览器入口用到的类型面（只被 `src/client/**` 用）。
 *
 * 入口只依赖 DSH 宿主给的几样东西：`slots`（登记页面与读插槽）、`effect`（可清理的副作用）、
 * 可选的 `locale`（文案）与 `get`（左侧面板用它解析 `layout`）。这里按最小面声明，
 * 结构上满足 `modules/shell` 的 `CockpitCtx` / `LeftpanelClientCtx`。
 */

/** 登记一个页面进 `cockpit.page`（keyed 插槽）时传的选项。 */
export interface HarnessSlotOptions {
  readonly name: string
  readonly key: string
  readonly order: number
  /**
   * keyed 槽同 key 的排序位（DSH `SlotCore.register` 的 `priority`，升序、最低者渲染）。
   * 入口给注册表页一个比槽默认 0 更低的值，保证同 key 的既有槽页被遮蔽（E3 注册表优先）。
   */
  readonly priority?: number
  readonly label: () => string
}

/** DSH 的 `slots` 服务在入口用到的子集。 */
export interface HarnessSlots {
  inject(slot: string, install: () => unknown): unknown
  register(options: HarnessSlotOptions, component: () => unknown): unknown
  entriesOfSlot?: (slot: string) => readonly unknown[]
  subscribe?: (slot: string, listener: () => void) => () => void
}

/** DSH 的 `locale` 服务在入口用到的子集（`ctx.locale` 可缺省）。 */
export interface HarnessLocale {
  register?: (namespace: string, dictionaries: unknown) => unknown
  bind?: (namespace: string) => (key: string, params?: Record<string, string | number>) => string
  subscribe?: (listener: () => void) => () => void
}

/** 入口 `apply(ctx)` 收到的客户端上下文（Cordis ctx 的最小面）。 */
export interface HarnessClientContext {
  readonly slots: HarnessSlots
  effect(fn: () => (() => void) | void, label?: string): unknown
  readonly locale?: HarnessLocale | undefined
  get?: (service: string) => unknown
  readonly logger?: { warn?: (...args: unknown[]) => void }
}

/** 清单里的一页（生成的 `MODULES[*].pages[*]` 的最小结构子集）。 */
export interface HarnessPageLike {
  readonly slot: string
  readonly key: string
  readonly label: string
  readonly order: number
  readonly export: string
}

/** 清单里的一个模块（生成的 `MODULES[*]` 的最小结构子集）。 */
export interface HarnessModuleLike {
  readonly id: string
  readonly pages: readonly HarnessPageLike[]
}

/** 一个页面块的按需加载器（`virtual:harness-client-pages` 的值形状）。 */
export type PageLoader = () => Promise<Record<string, unknown>>

/** 各模块的非页面浏览器贡献（`virtual:harness-client-modules` 的值形状）。 */
export interface HarnessClientModuleLike {
  readonly install?: (ctx: unknown) => void
}
