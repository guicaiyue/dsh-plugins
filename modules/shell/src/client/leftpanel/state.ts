/**
 * 左侧面板的纯逻辑与共享状态模型（没有 DOM、没有 React）。
 *
 * 搬自旧包 `client/client.js` 的 `normalizeCollection` / `resolveLabel` /
 * `projectPanels` / `normalizeIds` / `sameIds` 与那组 `hidden` / `collection` /
 * `panels` / `error` 状态；行为与旧包一致，只是拆出来能被单独测。
 */
import type { CollectionSetting, ErrorKind, LeftpanelSnapshot, LeftpanelView, PanelEntry } from './types.ts'

/** 集合设置的默认值（与宿主半边 `COLLECTION_DEFAULT` 同值）。 */
export const COLLECTION_DEFAULT: CollectionSetting = Object.freeze({ enabled: true, selectedId: null })

/**
 * 把任何东西强制成集合设置。与宿主半边的 `normalizeCollection` 同规则：首屏镜像
 * 和手改的 `localStorage` 不能把页面放进宿主永远不会写的状态。
 */
export function normalizeCollection(value: unknown): CollectionSetting {
  const source = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const enabled = source.enabled === undefined ? COLLECTION_DEFAULT.enabled : source.enabled === true
  const raw = typeof source.selectedId === 'string' ? source.selectedId.trim() : ''
  const selectedId = raw === '' || raw.length > 120 || /\s/.test(raw) ? null : raw
  return { enabled, selectedId }
}

/**
 * 把任何东西强制成 id 列表：短、可打印、不带空白，去重并排序。
 */
export function normalizeIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const ids = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const id = entry.trim()
    if (id === '' || id.length > 120 || /\s/.test(id)) continue
    ids.add(id)
  }
  return [...ids].sort()
}

export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false
  return true
}

/**
 * 解析插槽标签的方式与外壳一致：`resolveSlotLabel` 会调 thunk，侧栏只在
 * `null` / `undefined` 时退回 id。逐字镜像，行序与名字才不会分叉。
 */
export function resolveLabel(label: unknown, id: string): string {
  try {
    const value = typeof label === 'function' ? (label as () => unknown)() : label
    if (value === null || value === undefined) return id
    return typeof value === 'string' ? value : String(value)
  } catch {
    return id
  }
}

/**
 * 把 `sidebar.panellist` 的条目投影成外壳渲染的行列表。
 *
 * `entriesOfSlot` 已经按 id 去过重，侧栏外壳只按 `order` 排序 —— 这里逐字镜像，
 * 因为位置匹配安全与否全靠「顺序完全一致」。
 */
export function projectPanels(entries: readonly unknown[]): PanelEntry[] {
  const seen = new Set<string>()
  const out: { id: string; order: number; label: string }[] = []
  for (const raw of Array.isArray(entries) ? entries : []) {
    if (raw === null || typeof raw !== 'object') continue
    const options = (raw as { options?: Record<string, unknown> }).options
    const id = typeof options?.id === 'string' ? options.id : ''
    if (id === '' || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      order: Number(options?.order) || 0,
      label: resolveLabel(options?.label, id),
    })
  }
  out.sort((a, b) => a.order - b.order)
  return out.map((panel) => ({ id: panel.id, label: panel.label }))
}

/** 两个投影是否相同（长度、id、label 都算）。 */
export function samePanels(a: readonly PanelEntry[], b: readonly PanelEntry[]): boolean {
  if (a.length !== b.length) return false
  return a.every((panel, index) => panel.id === b[index]?.id && panel.label === b[index]?.label)
}

export interface LeftpanelModel {
  readonly view: LeftpanelView
  hidden(): readonly string[]
  collection(): CollectionSetting
  panels(): readonly PanelEntry[]
  error(): ErrorKind
  setPanels(next: readonly PanelEntry[]): boolean
  setHidden(next: unknown, error?: ErrorKind): boolean
  setCollection(next: unknown): boolean
  /** 把缓存快照作废并通知订阅者（设置页重画 + 侧栏重刷）。 */
  emit(): void
}

/**
 * 共享状态模型：`hidden` / `collection` / `panels` / `error` 的单一来源。
 *
 * 视图（`view`）就是设置页 `useSyncExternalStore` 订阅的东西：快照按需构造并缓存，
 * 任何一处改动都 `emit()` 作废缓存并逐个通知订阅者（一个订阅者抛错不影响其它人）。
 */
export function createModel(seeds: { hidden?: readonly string[]; collection?: CollectionSetting } = {}): LeftpanelModel {
  let hidden: string[] = normalizeIds(seeds.hidden ?? [])
  let collection: CollectionSetting = normalizeCollection(seeds.collection ?? null)
  let error: ErrorKind = null
  let panels: PanelEntry[] = []

  const listeners = new Set<() => void>()
  let snapshot: LeftpanelSnapshot | null = null

  const emit = (): void => {
    snapshot = null
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // 一个抛错的订阅者不能挡住其它人。
      }
    }
  }

  return {
    view: {
      getSnapshot(): LeftpanelSnapshot {
        if (snapshot === null) {
          snapshot = {
            panels: panels.map((panel) => ({ id: panel.id, label: panel.label })),
            hidden: [...hidden],
            collection: { enabled: collection.enabled, selectedId: collection.selectedId },
            error,
          }
        }
        return snapshot
      },
      subscribe(listener: () => void): () => void {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    },
    hidden: () => hidden,
    collection: () => collection,
    panels: () => panels,
    error: () => error,
    setPanels(next) {
      if (samePanels(panels, next)) return false
      panels = next.map((panel) => ({ id: panel.id, label: panel.label }))
      return true
    },
    setHidden(next, nextError = null) {
      const clean = normalizeIds(next)
      const changed = !sameIds(clean, hidden)
      const errorChanged = nextError !== error
      if (!changed && !errorChanged) return false
      hidden = clean
      error = nextError
      emit()
      return changed
    },
    setCollection(next) {
      const clean = normalizeCollection(next)
      if (clean.enabled === collection.enabled && clean.selectedId === collection.selectedId) return false
      collection = clean
      emit()
      return true
    },
    emit,
  }
}
