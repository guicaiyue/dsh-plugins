/**
 * 页面文案的取值桥（合包后的新接线）。
 *
 * 旧包里 `StudioPage` 的 `t` 由 `entry.tsx` 的 `apply` 绑好后当 props 传进来；合包后
 * 页面组件由 dsh-harness 的按需块直接渲染，拿不到 props，所以：
 *   - `install.ts`（入口块）注册 `DICT` 并 `bind(LOCALE_NS)`，把绑好的翻译函数挂到
 *     `globalThis[TRANSLATE_GLOBAL]`（卸载时清掉，入口可重入）；
 *   - `ArchifyPage.tsx`（按需块）从同一个全局键取；没有宿主 locale 服务时退回中文字典。
 *
 * 为什么走全局键而不是共享模块：页面各占一个按需块，入口块 + 页面块若共享一个模块，
 * rolldown 会多拆一个 `client.*.js` 公共块，而 DSH 的模块表只认「每页一个块」的布局
 * （`tools/harness-manifest/test/bundle.test.mjs` 按页面数断言块）。
 * 组件测试显式传 `t`，不依赖这里的全局状态。
 */

import { DICT } from './locale.js'

/** 文案取值函数（与 panel.tsx / page.tsx 的 Translate 同形）。 */
export type Translate = (key: string, vars?: Record<string, string | number>) => string

/** 入口块把绑好的翻译函数挂在这个全局键上；页面块从它取。 */
export const TRANSLATE_GLOBAL = '__dshArchifyTranslate'

/** 中文字典兜底（宿主没有 locale 服务时用）。未知 key 原样返回，不抛错。 */
export function fallbackTranslate(key: string, vars?: Record<string, string | number>): string {
  const template = DICT.zh[key] ?? key
  if (vars === undefined) return template
  return Object.entries(vars).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    template,
  )
}

/** 把翻译函数挂到全局键（传 null 摘除）。 */
export function publishTranslate(next: Translate | null): void {
  const holder = globalThis as unknown as Record<string, unknown>
  if (next === null) delete holder[TRANSLATE_GLOBAL]
  else holder[TRANSLATE_GLOBAL] = next
}

/** 页面块读取入口块发布的翻译函数；没有时返回「原样返回 key」的最小实现。 */
export function readPublishedTranslate(): Translate {
  const candidate = (globalThis as unknown as Record<string, unknown>)[TRANSLATE_GLOBAL]
  if (typeof candidate === 'function') return candidate as Translate
  return (key: string) => key
}
