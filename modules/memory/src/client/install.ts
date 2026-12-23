/**
 * 记忆模块的浏览器贡献入口（约定 `modules/<id>/src/client/install.ts` 导出 `install(ctx)`）。
 *
 * 搬自旧包 `packages/dsh-horon/client.js` 的 `apply(ctx)`，三处改动：
 *   1. **六个驾驶舱页面不再在这里登记**：页面清单来自模块清单（`module.json` 的 `pages` ——
 *      key `dsh-horon` / `horon-graph` / `horon-settings` / `horon-maintenance` /
 *      `horon-review` / `horon-dissection`，标签「Horon 记忆」/「Horon 图谱」/「Horon 配置」/
 *      「Horon 维护」/「审核」/「解剖」，order 20 / 22 / 25 / 30 / 31 / 32），
 *      由 `dsh-harness` 的浏览器入口按活跃模块登记进 `cockpit.page`，并按需加载各页自己的块
 *      （`client.ConsolePage.js` / `client.GraphPage.js` / `client.SettingsPage.js` /
 *      `client.MaintenancePage.js` / `client.ReviewPage.js` / `client.DissectionPage.js`）。
 *      入口里因此不含任何页面代码（`bundle.test.mjs` 守这条）。
 *   2. **样式注入挂 `ctx.effect`**：旧包把 `<style>` 作为页面里的组件渲染，这里由入口注入一次、
 *      卸载时整块摘掉（入口可重入，M0 V1）。
 *   3. **文案字典挂 `ctx.effect`**：旧包 `apply` 里 `ctx.locale.register('dsh-horon', { zh, en })`
 *      原样保留；元素通过套件里的 `t` 取（见 `kit/index.ts`）。
 *
 * 这里只装三件模块自己的东西：样式、`dsh-horon` 文案字典、发布共享套件
 * （请求层 / 共享原子 / 维护口径 / 翻译函数）。
 */
import { createKit, publishKit } from './kit/index.ts'
import { MESSAGES, NS, createTranslate } from './kit/translate.ts'
import type { MemoryLocaleLike } from './kit/translate.ts'
import { installStyles } from './styles.ts'

/** 模块浏览器入口收到的 ctx（`dsh-harness` 入口的结构子集）。 */
export interface MemoryClientCtx {
  effect(fn: () => (() => void) | void, label?: string): unknown
  readonly locale?: MemoryLocaleLike | undefined
}

/** 模块浏览器贡献安装器：样式 + 文案字典 + 共享套件（页面由模块清单懒加载）。 */
export function install(ctx: MemoryClientCtx): void {
  ctx.effect(() => installStyles(), 'memory: styles')
  const locale = ctx.locale
  if (locale !== undefined && typeof locale.register === 'function') {
    const register = locale.register.bind(locale)
    ctx.effect(() => {
      const cleanup = register(NS, MESSAGES)
      return typeof cleanup === 'function' ? (cleanup as () => void) : undefined
    }, 'memory: dictionaries')
  }
  const t = createTranslate(locale)
  ctx.effect(
    () => {
      publishKit(createKit(t))
      return () => publishKit(null)
    },
    'memory: kit',
  )
}
