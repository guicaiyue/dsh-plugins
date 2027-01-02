/**
 * archify 模块的浏览器贡献入口（约定 `modules/<id>/src/client/install.ts` 导出 `install(ctx)`）。
 *
 * 搬自旧包 `packages/dsh-archify-projects/src/client/entry.tsx` 的 `apply`，但页面登记
 * 不再由这里做：合包后页面清单来自模块清单（`module.json` 的 pages，key `archify-projects`，
 * 标签「架构建模」，order 16），由 dsh-harness 的浏览器入口按活跃模块登记进 `cockpit.page`
 * 并懒加载 `src/client/ArchifyPage.tsx`（按需块）。
 *
 * 这里只装两件模块自己的东西，全部经 `ctx.effect` 可清理（入口可重入，M0 V1）：
 *   1. 页面文案字典（`ctx.locale.register(LOCALE_NS, DICT)`，并把绑好的 `t` 发布到全局键，
 *      供按需块里的页面取用；卸载时摘掉）；
 *   2. 页面样式（`<style data-plugin="dsh-archify-projects">`，卸载时摘掉，HMR 重挂不叠标签）。
 */

import { DICT, LOCALE_NS } from './locale.js'
import { fallbackTranslate, publishTranslate } from './i18n.js'
import type { Translate } from './i18n.js'
import { installStyles } from './styles.js'
import { watchCompletions } from './completions.js'

/** DSH 的 locale 服务在本模块用到的子集。 */
export interface ArchifyLocaleService {
  register(namespace: string, dictionaries: Record<string, Record<string, string>>): unknown
  bind(namespace: string): Translate
}

/** 半包后模块浏览器入口收到的 ctx（dsh-harness 入口的结构子集）。 */
export interface ArchifyClientCtx {
  readonly locale?: ArchifyLocaleService | undefined
  effect(fn: () => (() => void) | void, label?: string): unknown
}

/** 模块浏览器贡献安装器：文案 + 样式（页面由模块清单懒加载）。 */
export function installArchifyClient(ctx: ArchifyClientCtx): void {
  let t: Translate = fallbackTranslate
  const locale = ctx.locale
  if (locale !== undefined && typeof locale.register === 'function' && typeof locale.bind === 'function') {
    ctx.effect(
      () => locale.register(LOCALE_NS, DICT as unknown as Record<string, Record<string, string>>) as (() => void) | void,
      'archify: dictionaries',
    )
    t = locale.bind(LOCALE_NS)
  }
  ctx.effect(() => {
    publishTranslate(t)
    return () => publishTranslate(null)
  }, 'archify: translator')
  ctx.effect(() => installStyles(), 'archify: styles')
  ctx.effect(watchCompletions, 'archify: completion notifications')
}

/** 模块浏览器贡献入口名（`virtual:harness-client-modules` 调用的就是 `install`）。 */
export const install = installArchifyClient
