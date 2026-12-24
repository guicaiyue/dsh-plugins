/**
 * 入口登记页面时的标签 thunk（SH4 页面标签 i18n）。
 *
 * 模块清单（`module.json`）的 `label` 是单语字符串（SH1 的设计系统页写死中文「设计系统」），
 * 而旧包的标签走 `ctx.locale` 的文案表（en = "Design system"）。驾驶舱在 `installCockpit` 时
 * 把内核共享文案表的 `page.<页面 key>.title` 注册进 DSH locale 命名空间
 * `dsh-harness:pages`；这里 `bind` 同一个命名空间，按当前语言取标签（标签是 thunk，切语言时
 * 驾驶舱会重新求值）。没有 locale 服务 / 命名空间里没有这一页时退回清单里的 `label`。
 *
 * 命名空间与文案键和驾驶舱同口径（`modules/shell/src/client/cockpit/constants.ts` 的
 * `PAGE_TITLES_NAMESPACE` 与 `pages.ts` 的 `pageTitleKey`）；这里不 import 内核文案表
 * （`packages/dsh-harness` 现在允许 `.ts` 后缀 import，不再有 tsconfig 限制），标签取值只走
 * DSH locale 服务，没有 locale 时退回清单里的 `label`。
 */
import type { HarnessClientContext } from './types'

/** 与 `modules/shell/src/client/cockpit/constants.ts` 的 `PAGE_TITLES_NAMESPACE` 一致（测试校验）。 */
export const PAGE_TITLES_NAMESPACE = 'dsh-harness:pages'

/** 页面标题的文案键（与内核共享文案表、旧包的 `page.<key>.title` 同口径）。 */
export function pageTitleKey(pageKey: string): string {
  return `page.${pageKey}.title`
}

/** 建页面标签解析器：优先 DSH locale 的 `dsh-harness:pages` 命名空间，否则退回清单 label。 */
export function createPageLabeler(ctx: HarnessClientContext): (page: { readonly key: string; readonly label: string }) => string {
  let bound: ((key: string) => string) | null = null
  const locale = ctx.locale
  if (locale !== undefined && typeof locale.bind === 'function') {
    try {
      bound = locale.bind(PAGE_TITLES_NAMESPACE)
    } catch {
      bound = null
    }
  }
  const translate = bound
  return (page) => {
    if (translate !== null) {
      const key = pageTitleKey(page.key)
      try {
        const value = translate(key)
        // 没译到：有的实现回 key、有的回 `namespace.key`；两种都当没译到。
        if (typeof value === 'string' && value !== '' && value !== key && !value.startsWith(`${PAGE_TITLES_NAMESPACE}.`)) {
          return value
        }
      } catch {
        // 翻译器异常不该让标签栏挂掉。
      }
    }
    return page.label
  }
}
