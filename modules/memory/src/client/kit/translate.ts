/**
 * 文案解析：优先 DSH 的 `ctx.locale` 服务（旧包 `ctx.locale.bind('dsh-horon')`），
 * 没有 locale 服务时退回内置中文表。与旧包一致：字典在 `ctx.locale.register(NS, { zh, en })`
 * 注册，参数插值形如 `{python}` / `{code}` / `{message}`（旧包的 `t(key, params)` 同形）。
 */
import { EN_MESSAGES } from './messages-en.ts'
import { ZH_MESSAGES } from './messages-zh.ts'
import type { Translate } from './types.ts'

/** 文案命名空间（旧包同值：`const NS = 'dsh-horon'`）。 */
export const NS = 'dsh-horon'

/** DSH `locale` 服务在本模块用到的子集。 */
export interface MemoryLocaleLike {
  register?(namespace: string, dictionaries: unknown): unknown
  bind?(namespace: string): (key: string, params?: Record<string, string | number>) => string
}

/** 文案表（交给 `ctx.locale.register` 的扁平字典）。 */
export const MESSAGES = { zh: ZH_MESSAGES, en: EN_MESSAGES }

/** `{name}` 参数插值（locale 服务的兜底实现；旧包的 `t` 由宿主做同样的事）。 */
export function interpolate(template: string, params?: Record<string, string | number>): string {
  if (params === undefined) return template
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

/** 内置中文兜底：key 不存在时返回 key（与旧包 `props.t ?? ((key) => key)` 同形）。 */
export function fallbackTranslate(key: string, params?: Record<string, string | number>): string {
  const template = (ZH_MESSAGES as Record<string, string>)[key]
  if (template === undefined) return key
  return interpolate(template, params)
}

/**
 * 建翻译函数：`ctx.locale` 有 `bind` 就用它（注册后的字典随宿主语言切换），
 * 否则退回中文兜底。`bind` 返回 key 本身（或 `dsh-horon.<key>`）时同样退回兜底。
 */
export function createTranslate(locale?: MemoryLocaleLike | undefined): Translate {
  let bound: ((key: string, params?: Record<string, string | number>) => string) | null = null
  if (locale !== undefined && typeof locale.bind === 'function') {
    try {
      bound = locale.bind(NS)
    } catch {
      bound = null
    }
  }
  return (key, params) => {
    if (bound !== null) {
      try {
        const value = bound(key, params)
        if (
          typeof value === 'string' &&
          value !== '' &&
          value !== key &&
          !value.startsWith(`${NS}.`)
        ) {
          return value
        }
      } catch {
        // 翻译器异常不该让页面挂掉：退回中文兜底。
      }
    }
    return fallbackTranslate(key, params)
  }
}
