/**
 * 环境调控的浏览器侧「套件」：请求、口径常量、SKILL.md 解析与阅读弹层。
 *
 * 为什么走 `globalThis` 发布而不是让页面块 `import` 这里：浏览器产物按「谁用到」拆块，
 * 而两条冻结的检查把跨块共享值这条路封死了 ——
 *   1. `packages/dsh-harness/test/entry.test.mjs`：浏览器入口（`dist/client.js`）的 `require`
 *      只许出现 `react` / `react/jsx-runtime`（入口静态 require 任何 `client.<名字>.js` 都会红）；
 *   2. `tools/harness-manifest/test/bundle.test.mjs`：**每个**产物块都必须从宿主模块表取 React，
 *      所以两个页面块共用一个纯函数模块也会拆出一个不含 React 的块，那条断言同样红。
 * 于是：套件只放进口块（入口本来就要用：技能弹窗要读正文、hero 下拉要读预设），
 * 页面块在运行时从 `globalThis.__dshContextDomainsKit` 取（入口 `install(ctx)` 里发布、
 * 卸载时摘掉）。同一套路子在外壳模块里已有先例（`modules/archify` 的 `__dshArchifyTranslate`）。
 *
 * 顺序保证：`dsh-harness` 的浏览器入口先按 `MODULES` 顺序调各模块 `install(ctx)`（这里发布套件），
 * 之后才登记页面；页面块只在页面真的被渲染时按需加载 —— 页面拿到套件时它一定已经发布。
 * 类型面在 `kit/types.ts`（`import type` 不进产物，页面与入口共用同一份声明）。
 */

import {
  EMPTY_CATALOG,
  LEVEL_FILTERS,
  LEVEL_LABELS,
  isStandardVisible,
  keepOf,
  levelCount,
  levelLabel,
  tokensOf,
} from './constants.ts'
import { call, describeCause } from './request.ts'
import { SkillReaderModal } from './SkillReaderModal.tsx'

/** 入口发布的套件形状（页面块按这个类型读；值都是入口块里的那一份）。 */
export interface ContextDomainsKit {
  readonly call: typeof call
  readonly describeCause: typeof describeCause
  readonly tokensOf: typeof tokensOf
  readonly levelLabel: typeof levelLabel
  readonly levelCount: typeof levelCount
  readonly isStandardVisible: typeof isStandardVisible
  readonly keepOf: typeof keepOf
  readonly LEVEL_LABELS: typeof LEVEL_LABELS
  readonly LEVEL_FILTERS: typeof LEVEL_FILTERS
  readonly EMPTY_CATALOG: typeof EMPTY_CATALOG
  readonly SkillReaderModal: typeof SkillReaderModal
  readonly openSession?: (id: string, parentSessionId?: string) => boolean
  readonly workspaces?: () => readonly { workspaceId: string; title: string }[]
  readonly agentPageMemory?: {
    readonly filters?: { readonly tab: string; readonly query: string; readonly usage: string; readonly status: string }
    readonly editor?: unknown
  }
}

/** 套件挂在 `globalThis` 上的键（页面块的桥里写字面量，值 import 会造出块间依赖）。 */
export const KIT_GLOBAL = '__dshContextDomainsKit'

/** 入口块里的那一份套件（唯一一份实现）。 */
export const CONTEXT_DOMAINS_KIT: ContextDomainsKit = {
  call,
  describeCause,
  tokensOf,
  levelLabel,
  levelCount,
  isStandardVisible,
  keepOf,
  LEVEL_LABELS,
  LEVEL_FILTERS,
  EMPTY_CATALOG,
  SkillReaderModal,
}

/** 发布 / 摘除套件（传 `null` 摘除；入口 `ctx.effect` 的清理用）。 */
export function publishKit(next: ContextDomainsKit | null): void {
  const holder = globalThis as unknown as Record<string, unknown>
  if (next === null) delete holder[KIT_GLOBAL]
  else holder[KIT_GLOBAL] = next
}

/** 读入口发布的套件（没发布就是入口没装好，直接报错而不是静默降级）。 */
export function readKit(): ContextDomainsKit {
  const candidate = (globalThis as unknown as Record<string, unknown>)[KIT_GLOBAL]
  if (candidate === undefined || candidate === null) {
    throw new Error('[context-domains] 浏览器入口尚未发布套件（__dshContextDomainsKit）')
  }
  return candidate as ContextDomainsKit
}
