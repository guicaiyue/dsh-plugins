/**
 * 页面块读取入口套件的桥（技能预设页）。
 *
 * 每个页面块自带一份：两个页面块共用同一个桥模块会拆出不含 React 的公共块
 * （`bundle.test.mjs` 要求每个产物块都从宿主模块表取 React）。键名写死字面量，
 * 与 `kit/index.ts` 的 `KIT_GLOBAL` 同值 —— 值 import 就是块间依赖。
 */

import type { ContextDomainsKit } from './kit/index.ts'

const KIT_GLOBAL = '__dshContextDomainsKit'

/** 取入口块发布的套件；没发布就抛一条可读的错误（页面会显示成加载失败）。 */
export function presetKit(): ContextDomainsKit {
  const candidate = (globalThis as unknown as Record<string, unknown>)[KIT_GLOBAL]
  if (candidate === undefined || candidate === null) {
    throw new Error('[context-domains] 页面块拿到套件之前入口还没装好（__dshContextDomainsKit 缺失）')
  }
  return candidate as ContextDomainsKit
}
