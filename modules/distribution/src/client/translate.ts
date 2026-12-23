/**
 * 页面译者：按当前界面语言从 `src/shared/messages.ts` 的文案表取词。
 *
 * 为什么不引 `@dsh-harness/kernel/browser`（事实口径，检查方实测过）：
 * - DSH 的浏览器模块表**支持共享块**（产物带 `deps`，共享块在隔离 DSH 里照常加载、页面 PASS）；
 * - 真正不允许共享块的是**我们自己的 harness 测试**：`tools/harness-manifest/test/bundle.test.mjs`
 *   要求每个产物（含共享块）都必须 `require("react"|"react/jsx-runtime")`，
 *   `packages/dsh-harness/test/entry.test.mjs` 的假加载器只认 `react` / `react/jsx-runtime`，
 *   遇到 `require('./client.messages.js')` 直接抛 `unexpected require`；而这两处本轮不在 DS1 地界。
 * 所以页面这边不引 kernel、用同一形状的极简译者（取词/插值/未知 key 规则与 kernel
 * `createTranslator` 一致），产物只 require react。共享块这件事已记进
 * `docs/plan/worklog/ds1/BLOCKED.md` 交 M3/R1 决定（是否放开那两个测试）。
 *
 * 与外壳页面的区别：模块页面组件拿不到 `ctx.locale`（`cockpit.page` 的页面宿主不传 props），
 * 所以语言从 `<html lang>` / `navigator.language` 读，缺省中文。DSH 的语言切换会改
 * `<html lang>` 并重渲染页面，下一次渲染就换语言。
 */

import { UPDATER_MESSAGES } from '../shared/messages.ts'
import type { Translate } from './view.ts'

export type UpdaterLocale = 'zh' | 'en'

/** 把任意 locale 标识归一成内置两语之一；无法识别时用 `fallback`。 */
export function normalizeLocale(input: string | undefined | null, fallback: UpdaterLocale = 'zh'): UpdaterLocale {
  if (typeof input !== 'string') return fallback
  const tag = input.trim().toLowerCase()
  if (tag.startsWith('zh')) return 'zh'
  if (tag.startsWith('en')) return 'en'
  return fallback
}

/** 读当前界面语言：`<html lang>` 优先，其次 `navigator.language`，都不行用中文。 */
export function detectLocale(): UpdaterLocale {
  if (typeof document !== 'undefined') {
    const lang = document.documentElement?.lang
    if (typeof lang === 'string' && lang.trim() !== '') return normalizeLocale(lang)
  }
  if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
    return normalizeLocale(navigator.language)
  }
  return 'zh'
}

/** 插值：`{name}` → `String(params.name)`；缺的占位符原样保留。 */
function interpolate(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{([A-Za-z0-9_.-]+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

/** 造一个页面用的译者 `t(key, params)`；未知 key 返回 key 本身，不抛错。 */
export function createUpdaterTranslate(locale?: string): Translate {
  const wanted = normalizeLocale(locale ?? detectLocale())
  const other: UpdaterLocale = wanted === 'zh' ? 'en' : 'zh'
  return (key, params) => {
    const entry = UPDATER_MESSAGES[key]
    if (entry === undefined) return key
    const chosen = entry[wanted] !== '' ? entry[wanted] : entry[other]
    return interpolate(chosen, params)
  }
}
