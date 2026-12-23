/**
 * 左侧面板浏览器半边的类型面（只被 client/leftpanel/** 用）。
 *
 * 拆文件的边界：宿主/Cordis 服务、状态模型、DOM 操作、文案、样式各自一个文件，
 * 这里只放跨文件共享的结构，不 import 任何实现。
 */

/** 上次读写宿主失败的那一半；`null` = 一切正常。 */
export type ErrorKind = 'load' | 'save' | null

/** 集合设置（与宿主文档里的 `collection` 同形）。 */
export interface CollectionSetting {
  readonly enabled: boolean
  readonly selectedId: string | null
}

/** 面板入口投影（与 `sidebar.panellist` 的排序结果同序）。 */
export interface PanelEntry {
  readonly id: string
  readonly label: string
}

/** 设置页读的那份快照（useSyncExternalStore 的 getSnapshot 返回值）。 */
export interface LeftpanelSnapshot {
  readonly panels: readonly PanelEntry[]
  readonly hidden: readonly string[]
  readonly collection: CollectionSetting
  readonly error: ErrorKind
}

/** 设置页订阅的那份视图。 */
export interface LeftpanelView {
  getSnapshot(): LeftpanelSnapshot
  subscribe(listener: () => void): () => void
}

/** 设置页与快捷键调的动作（每个都只改自己那一半，然后落盘）。 */
export interface LeftpanelActions {
  toggle(id: string): void
  resetAll(): void
  toggleCollection(): void
  clearStale(): void
  choose(id: string): void
}

/** 浏览器侧 Cordis 的 `slots` 服务（只列这里用到的面）。 */
export interface SlotsService {
  entriesOfSlot?(slot: string): readonly unknown[]
  inject?(owner: string, install: () => unknown): unknown
  register?(options: Record<string, unknown>, component: unknown): unknown
  subscribe?(slot: string, listener: () => void): () => void
}

/** 浏览器侧 Cordis 的 `locale` 服务（只列这里用到的面）。 */
export interface LocaleService {
  register?(namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }): unknown
  bind?(namespace: string): (key: string, params?: Record<string, string | number>) => string
  subscribe?(listener: () => void): () => void
}

/** 浏览器侧 Cordis 的 `layout` 服务（可选：拿不到时退回到点击真实行）。 */
export interface LayoutService {
  selectPanel?(id: string): unknown
}

/** 宿主行挂载时拿到的浏览器侧 ctx（全部按可缺省写，测试里只给需要的那几个）。 */
export interface LeftpanelClientCtx {
  readonly slots?: SlotsService
  readonly locale?: LocaleService
  readonly layout?: LayoutService
  get?(service: string): unknown
  effect?(factory: () => (() => void) | void, label?: string): unknown
  readonly logger?: { warn?(message: string): void }
}

/** 文案函数：`t('title')`，占位符 `{n}` / `{m}`。 */
export type Translate = (key: string, params?: Record<string, string | number>) => string

/** 挂载句柄：动作 + 视图 + 清理。 */
export interface LeftpanelController {
  readonly view: LeftpanelView
  readonly actions: LeftpanelActions
  dispose(): void
}
