/**
 * 外观主题的文案（中英）。
 *
 * 与驾驶舱同一套做法：文案表用共享内核的 `MessageCatalog` 形状，既能注册到宿主 locale 服务
 * （设置项通过 `t` 标准席位取），也能在没有 locale 服务时用内核 `createTranslator` 兜底。
 * 旧包 `designSystem` 的键名（themeRowTitle / themeRowDesc / currentTheme / dark / light）
 * 保留，另加降级与错误提示。
 */
import { KERNEL_MESSAGES, createTranslator, mergeCatalogs } from '@dsh-harness/kernel/browser'
import type { MessageCatalog } from '@dsh-harness/kernel/browser'

/** 绑定后的翻译函数（`t(key, vars)`），与驾驶舱 `Translate` 同形。 */
export type Translate = (key: string, vars?: Readonly<Record<string, string | number>>) => string

export const THEME_MESSAGES: MessageCatalog = Object.freeze({
  themeRowTitle: { zh: '外观主题', en: 'Appearance theme' },
  themeRowDesc: {
    zh: '直接选择一套主题；选择写入 dsh-design-system:design',
    en: 'Pick a theme directly; the choice is stored in dsh-design-system:design',
  },
  currentTheme: { zh: '当前主题', en: 'Current theme' },
  dark: { zh: '深色', en: 'Dark' },
  light: { zh: '浅色', en: 'Light' },
  hostFollow: { zh: '深浅色跟随 DSH 主题', en: 'Light/dark follows DSH' },
  pluginOnly: {
    zh: '仅插件内生效（宿主主题服务不可用）',
    en: 'Plugin pages only (host theme service unavailable)',
  },
  applyFailed: {
    zh: '主题应用失败，已保留上一有效选择',
    en: 'Could not apply the theme; the previous valid choice was kept',
  },
  statusLine: {
    zh: '当前主题：{name} · {mode} · {host}',
    en: 'Current theme: {name} · {mode} · {host}',
  },
  pageTitle: { zh: '设计系统', en: 'Design system' },
  pageLede: {
    zh: '规范定「有什么」，设计定「长什么样」。页面根元素加 .dsh-ds 就继承当前设计；这里陈列颜色角色、阶梯、组件与三套设计。',
    en: 'The spec says what exists; a design says what it looks like. A page root with .dsh-ds inherits the current design; this page shows the color roles, scales, components, and the three designs.',
  },
})

/** 外观主题文案的扁平字典（DSH `ctx.locale.register(ns, { zh, en })` 的形状）。 */
export interface FlatThemeDictionaries {
  readonly zh: Record<string, string>
  readonly en: Record<string, string>
}

export function flatThemeDictionaries(catalog: MessageCatalog = THEME_MESSAGES): FlatThemeDictionaries {
  const zh: Record<string, string> = {}
  const en: Record<string, string> = {}
  for (const [key, entry] of Object.entries(catalog)) {
    zh[key] = entry.zh
    en[key] = entry.en
  }
  return { zh, en }
}

/** 当前文档语言（宿主 locale 同步会写 `<html lang>`）；缺失时退回 navigator / zh。 */
export function resolveThemeLocale(): string {
  try {
    if (typeof document !== 'undefined' && document.documentElement?.lang) return document.documentElement.lang
  } catch {
    // 忽略：无 document 的环境
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.language === 'string' && navigator.language !== '') {
      return navigator.language
    }
  } catch {
    // 忽略：无 navigator 的环境
  }
  return 'zh'
}

/** 没有宿主 locale 服务时的翻译器（合并内核常用词 + 外观主题文案）。 */
export function createThemeTranslator(locale: string = resolveThemeLocale()): Translate {
  const translator = createTranslator({
    catalog: mergeCatalogs(KERNEL_MESSAGES, THEME_MESSAGES),
    locale,
  })
  return (key, vars) => translator.t(key, vars === undefined ? undefined : { params: vars })
}

const translatorCache = new Map<string, Translate>()

/**
 * 按当前文档语言翻译（带缓存）。
 * 浏览器入口的桥把它交给设计页按需块用：页面不 import 本模块（否则入口与页面共模块）。
 */
export function translateTheme(key: string, vars?: Readonly<Record<string, string | number>>): string {
  const locale = resolveThemeLocale()
  let translate = translatorCache.get(locale)
  if (!translate) {
    translate = createThemeTranslator(locale)
    translatorCache.set(locale, translate)
  }
  return translate(key, vars)
}
