/**
 * 驾驶舱页面的可订阅快照（给 `React.useSyncExternalStore` 用）。
 *
 * 快照 = 页面列表 + 读取状态：
 *   - `loading`：还没拿到注册表（首屏，标签栏显示「正在读取页面清单…」）；
 *   - `ready`：拿到了（页面可能为空 → 显示旧包的空状态）；
 *   - `error`：注册表读不到（显示可读的失败文案，不白屏）。
 *
 * `set` 用内容比较做去重：同一份清单重复设置不会通知订阅者（旧包 `samePages` 的语义，
 * 现在连 status / detail 一起比）。某个订阅者抛错不影响其它订阅者。
 */
import type { CockpitPage } from './pages.ts'

export type CockpitStatus = 'loading' | 'ready' | 'error'

export interface CockpitSnapshot {
  readonly pages: readonly CockpitPage[]
  readonly status: CockpitStatus
  readonly detail: string
}

export interface CockpitStore {
  getSnapshot: () => CockpitSnapshot
  subscribe: (listener: () => void) => () => void
  set: (next: CockpitSnapshot) => void
}

/** 首屏快照：还没读注册表。 */
export const COCKPIT_LOADING: CockpitSnapshot = Object.freeze({
  pages: Object.freeze([]),
  status: 'loading',
  detail: '',
})

function samePages(a: readonly CockpitPage[], b: readonly CockpitPage[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (page, index) =>
        page.key === b[index]?.key &&
        page.label === b[index]?.label &&
        page.order === b[index]?.order &&
        page.slot === b[index]?.slot &&
        page.moduleId === b[index]?.moduleId,
    )
  )
}

function sameSnapshot(a: CockpitSnapshot, b: CockpitSnapshot): boolean {
  return a.status === b.status && a.detail === b.detail && samePages(a.pages, b.pages)
}

export function createCockpitStore(initial: CockpitSnapshot = COCKPIT_LOADING): CockpitStore {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set(next) {
      if (sameSnapshot(value, next)) return
      value = next
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch {
          // 一个坏订阅者不能拖垮其它订阅者。
        }
      }
    },
  }
}
