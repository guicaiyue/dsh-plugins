/**
 * 入口的纯逻辑（不碰 DOM / React / fetch）：注册表载荷 → 该登记哪些页面。
 *
 * 语义对齐根行 `src/kernel.ts` 与驾驶舱 `modules/shell/src/client/cockpit/registry.ts`：
 *   - `activeModules`：行开着且 fiber ACTIVE 的模块；关掉某个模块行后它就不在这里；
 *   - 根行（`rows` 里 `moduleId === null` 那条）是浏览器侧总开关：它不活跃时页面一律不登记。
 *
 * 抽出来单测：`packages/dsh-harness/test/entry.test.mjs` 直接 import 这份 TS。
 */
import type { HarnessModuleLike } from './types'

/** 从注册表载荷读活跃模块 id（顺序保持载荷里的顺序；形状不对 → 空）。 */
export function readActiveModules(payload: unknown): string[] {
  const raw = (payload as { activeModules?: unknown } | null | undefined)?.activeModules
  if (!Array.isArray(raw)) return []
  return raw.filter((item): item is string => typeof item === 'string' && item !== '')
}

/**
 * 根行是否活跃。载荷里没有 `rows`（或没有根行那条）时按活跃处理——
 * 读不到行状态不应该让页面全空。
 */
export function readRootActive(payload: unknown): boolean {
  const rows = (payload as { rows?: unknown } | null | undefined)?.rows
  if (!Array.isArray(rows)) return true
  const root = rows.find(
    (row): row is { moduleId?: unknown; active?: unknown } =>
      (row as { moduleId?: unknown } | null | undefined)?.moduleId === null,
  )
  if (root === undefined) return true
  return root.active === true
}

/** 该登记的页面：来自活跃模块、在各自插槽里按 key 去重（keyed 插槽「一 key 一条目」）。 */
export interface HarnessSelectedPage {
  readonly moduleId: string
  readonly slot: string
  readonly key: string
  readonly label: string
  readonly order: number
  readonly export: string
}

export function selectPages(
  modules: readonly HarnessModuleLike[] | undefined | null,
  activeModules: Iterable<string>,
): HarnessSelectedPage[] {
  const active = new Set<string>()
  for (const id of activeModules ?? []) {
    if (typeof id === 'string' && id !== '') active.add(id)
  }
  const seen = new Set<string>()
  const pages: HarnessSelectedPage[] = []
  for (const module of modules ?? []) {
    const moduleId = typeof module?.id === 'string' ? module.id : ''
    if (moduleId === '' || !active.has(moduleId)) continue
    for (const page of module.pages ?? []) {
      if (typeof page?.key !== 'string' || page.key === '') continue
      const cell = `${page.slot}:${page.key}`
      if (seen.has(cell)) continue
      seen.add(cell)
      pages.push({
        moduleId,
        slot: page.slot,
        key: page.key,
        label: page.label,
        order: page.order,
        export: page.export,
      })
    }
  }
  return pages
}

/** 按需块的索引键（`virtual:harness-client-pages` 用「模块 id:页面 key」）。 */
export function pageLoaderKey(moduleId: string, pageKey: string): string {
  return `${moduleId}:${pageKey}`
}
