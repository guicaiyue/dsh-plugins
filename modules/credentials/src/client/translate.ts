/**
 * 页面译者：按当前界面语言从 `src/shared/messages.ts` 的文案表取词。
 *
 * 为什么不引 `@dsh-harness/kernel/browser`（与 modules/distribution 同一条事实口径）：
 * 我们的 harness 测试（`tools/harness-manifest/test/bundle.test.mjs`、`packages/dsh-harness/test/entry.test.mjs`）
 * 只认 `react` / `react/jsx-runtime` 两个 require；引共享块会让页面按需块多一个 require。
 * 所以页面这边不引 kernel，用同形状的极简译者（取词/插值/未知 key 规则一致）。
 *
 * 与旧包的区别：旧客户端从 `ctx.locale` 拿 `t`（插件行注册字典）；新架构的页面组件拿不到
 * `ctx.locale`（`cockpit.page` 的页面宿主不传 props），所以语言从 `<html lang>` /
 * `navigator.language` 读，缺省中文。DSH 切语言会改 `<html lang>` 并重渲染页面，下一次渲染就换语言。
 */
import { DICTIONARIES } from '../shared/messages.ts'
import type { CredentialsLocale } from '../shared/messages.ts'

/** 页面用译者：`t(key, params)`；未知 key 返回 key 本身，不抛错（与旧客户端一致）。 */
export type Translate = (key: string, params?: Readonly<Record<string, string | number>>) => string

export { type CredentialsLocale }

/** 把任意 locale 标识归一成内置两语之一；无法识别时用 `fallback`。 */
export function normalizeLocale(input: string | undefined | null, fallback: CredentialsLocale = 'zh'): CredentialsLocale {
  if (typeof input !== 'string') return fallback
  const tag = input.trim().toLowerCase()
  if (tag.startsWith('zh')) return 'zh'
  if (tag.startsWith('en')) return 'en'
  return fallback
}

/** 读当前界面语言：`<html lang>` 优先，其次 `navigator.language`，都不行用中文。 */
export function detectLocale(): CredentialsLocale {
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

/** 造一个页面用的译者 `t(key, params)`；`locale` 省略时按当前界面语言。 */
export function createCredentialsTranslate(locale?: string): Translate {
  const wanted = normalizeLocale(locale ?? detectLocale())
  const other: CredentialsLocale = wanted === 'zh' ? 'en' : 'zh'
  const own = DICTIONARIES[wanted]
  const back = DICTIONARIES[other]
  return (key, params) => {
    const text = own[key as keyof typeof own] ?? back[key as keyof typeof back]
    if (text === undefined) return key
    return interpolate(text, params)
  }
}
