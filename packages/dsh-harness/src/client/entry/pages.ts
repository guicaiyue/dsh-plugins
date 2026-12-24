/**
 * 入口的纯逻辑（不碰 DOM / React / fetch）：注册表载荷 → 该登记哪些页面。
 *
 * 注册表载荷的解析（`readActiveModules` / `readRootActive` / `readModules`）与
 * 「活跃模块 → 页面」的遍历（`activePagesOf`）在共享内核
 * `@dsh-harness/kernel/browser`（`libs/kernel/src/registry-payload.ts`）里只有一份，
 * 入口与驾驶舱都用它（F1b 收敛）。语义：
 *   - `activeModules`：行开着且 fiber ACTIVE 的模块；关掉某个模块行后它就不在这里；
 *   - 根行（`rows` 里 `moduleId === null` 那条）是浏览器侧总开关：它不活跃时页面一律不登记。
 *
 * 这里只留入口自己的产物形状（带按需块 `export` 的 `HarnessSelectedPage`）与加载器键。
 * 抽出来单测：`packages/dsh-harness/test/entry.test.mjs` 直接 import 这份 TS。
 */
import { activePagesOf } from '@dsh-harness/kernel/browser'
import type { HarnessModuleLike } from './types'

/** 该登记的页面：来自活跃模块、按 key 去重（keyed 插槽「一 key 一条目」）。 */
export interface HarnessSelectedPage {
  readonly moduleId: string
  readonly slot: string
  readonly key: string
  readonly label: string
  readonly order: number
  readonly export: string
}

/**
 * 该登记的页面：共享内核 `activePagesOf` 的遍历（只留活跃模块、key 非空、同 key 只留第一条、
 * 保持清单顺序），再把清单原值摊成入口要的字段。
 */
export function selectPages(
  modules: readonly HarnessModuleLike[] | undefined | null,
  activeModules: Iterable<string>,
): HarnessSelectedPage[] {
  return activePagesOf(modules, activeModules).map(({ moduleId, page }) => ({
    moduleId,
    slot: page.slot,
    key: page.key,
    label: page.label,
    order: page.order,
    export: page.export,
  }))
}

/** 按需块的索引键（`virtual:harness-client-pages` 用「模块 id:页面 key」）。 */
export function pageLoaderKey(moduleId: string, pageKey: string): string {
  return `${moduleId}:${pageKey}`
}
