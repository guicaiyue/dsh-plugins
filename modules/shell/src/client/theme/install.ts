/**
 * 浏览器入口的全局主题安装器（阶段 1 · DSG1）。
 *
 * 安装四件事：
 *   1. 常驻基础样式：`<style data-dsh-design-base>` = 作用域 token CSS + 限定到 `.dsh-ds` 的
 *      kit CSS + 外观主题选择行 CSS。根入口一开始就装上，所以直接进业务页（不经设计系统页）
 *      也拿到设计。
 *   2. 主题运行时状态：偏好读取、宿主 `overrideTokens('dsh-harness', HOST_TOKENS[id])`、
 *      `theme/change` 同步明暗、设置项与设计页共用同一份快照（`./state.ts`）。
 *   3. locale 字典（宿主 locale 服务可用时）与「设置 → 通用」的外观主题设置项
 *      （`settings.general.item` / id `dsh-design-theme` / order 9 / 命名空间 `dsh-harness:theme`）。
 *   4. 运行时桥：把选择器组件、快照订阅与切换函数放到 `globalThis[Symbol.for(...)]`，
 *      让**不能共享模块**的设计系统页按需块取到同一个组件与同一份状态。
 *
 * 全部副作用都在 `ctx.effect` 里，清理时释放（不删用户存储、不清内存选择）。
 */
import type { ComponentType } from 'react'
import { DESIGN_CSS, THEME_ROW_CSS } from '@dsh-harness/ui/theme'
import { UI_REACT_CSS } from '@dsh-harness/ui-react/styles'
import {
  THEME_BASE_STYLE_ATTR,
  THEME_BRIDGE_KEY,
  THEME_LOCALE_NS,
  THEME_SETTINGS_ID,
  THEME_SETTINGS_ORDER,
  THEME_SETTINGS_SLOT,
} from './constants.ts'
import { DesignThemeSelector, ThemeSettingsRow } from './DesignThemeSelector.tsx'
import type { DesignThemeSelectorProps } from './DesignThemeSelector.tsx'
import { flatThemeDictionaries, translateTheme } from './messages.ts'
import type { FlatThemeDictionaries, Translate } from './messages.ts'
import { getThemeSnapshot, installThemeState, selectDesign, subscribeTheme } from './state.ts'
import type { ThemeClientCtx, ThemeSnapshot } from './state.ts'

/** 宿主 locale 服务的最小面（与驾驶舱一致：register / bind）。 */
export interface ThemeLocaleService {
  register(namespace: string, dictionaries: FlatThemeDictionaries): (() => void) | void
  bind?: (namespace: string) => Translate
}

/** 槽位注册选项（`settings.general.item` 的列表项）。 */
export interface ThemeSlotOptions {
  readonly name: string
  readonly id?: string
  readonly order?: number
  readonly locale?: string
  readonly inject?: () => Record<string, unknown>
}

/** 槽位服务的最小面。 */
export interface ThemeSlots {
  inject(owner: string, install: () => unknown): unknown
  register(options: ThemeSlotOptions, component: ComponentType<never>): unknown
}

/** 主题安装器需要的客户端上下文（`dsh-harness` 入口的 ctx 结构上满足）。 */
export interface ThemeInstallCtx extends ThemeClientCtx {
  readonly slots: ThemeSlots
  readonly locale?: ThemeLocaleService
  readonly effect: (fn: () => (() => void) | void, label?: string) => unknown
}

/**
 * 入口 ↔ 设计页按需块的桥。
 * 页面块只用 `Selector` / `translate`（取同一个组件与文案）；`getSnapshot` / `subscribe` /
 * `select` 供页面需要显示状态或触发切换时用。
 */
export interface ThemeBridge {
  readonly Selector: ComponentType<DesignThemeSelectorProps>
  readonly getSnapshot: () => ThemeSnapshot
  readonly subscribe: (listener: () => void) => () => void
  readonly select: (id: string) => boolean
  readonly translate: (key: string, vars?: Readonly<Record<string, string | number>>) => string
}

const bridge: ThemeBridge = Object.freeze({
  Selector: DesignThemeSelector,
  getSnapshot: getThemeSnapshot,
  subscribe: subscribeTheme,
  select: selectDesign,
  translate: translateTheme,
})

/** 把主题桥写到 `globalThis`；返回只删除自己那一个引用的清理函数。 */
export function installThemeBridge(): () => void {
  const store = globalThis as unknown as Record<PropertyKey, unknown>
  store[THEME_BRIDGE_KEY] = bridge
  return () => {
    if (store[THEME_BRIDGE_KEY] === bridge) delete store[THEME_BRIDGE_KEY]
  }
}

/** 读当前主题桥（页面按需块内联同样的 key 读取；这里供测试与内部使用）。 */
export function getThemeBridge(): ThemeBridge | null {
  const store = globalThis as unknown as Record<PropertyKey, unknown>
  const value = store[THEME_BRIDGE_KEY]
  if (value && typeof value === 'object' && typeof (value as ThemeBridge).Selector === 'function') {
    return value as ThemeBridge
  }
  return null
}

/** 安装全局主题（基础样式 + 状态 + locale + 设置项 + 桥）。 */
export function installTheme(ctx: ThemeInstallCtx): void {
  ctx.effect(() => {
    if (typeof document === 'undefined' || !document.head) return undefined
    const style = document.createElement('style')
    // 入口属性不能写成设计系统页根元素那个标记名：bundle.test 要求入口产物不含页面标记字符串。
    style.setAttribute(THEME_BASE_STYLE_ATTR, '')
    // 三份常驻样式：作用域 token + 限定到 `.dsh-ds` 的 kit、外观主题选择行、ui-react 补充组件类。
    // ui-react 补充样式只从 `@dsh-harness/ui-react/styles`（纯字符串、零 import）取，不把组件库
    // 或 React 拉进入口，也不与页面块共享模块。
    style.textContent = `${DESIGN_CSS}\n${THEME_ROW_CSS}\n${UI_REACT_CSS}`
    document.head.appendChild(style)
    return () => style.remove()
  }, 'harness-shell: design system base styles')

  ctx.effect(() => installThemeState(ctx), 'harness-shell: theme state')

  ctx.effect(() => {
    if (typeof ctx.locale?.register !== 'function') return undefined
    try {
      const dispose = ctx.locale.register(THEME_LOCALE_NS, flatThemeDictionaries())
      return typeof dispose === 'function' ? dispose : undefined
    } catch (error) {
      ctx.logger?.warn?.('[dsh-harness] theme dictionaries not registered', error)
      return undefined
    }
  }, 'harness-shell: theme dictionaries')

  ctx.effect(() => {
    if (typeof ctx.slots?.inject !== 'function' || typeof ctx.slots?.register !== 'function') return undefined
    const handle = ctx.slots.inject(THEME_SETTINGS_SLOT, () =>
      ctx.slots.register(
        {
          name: THEME_SETTINGS_SLOT,
          id: THEME_SETTINGS_ID,
          order: THEME_SETTINGS_ORDER,
          locale: THEME_LOCALE_NS,
          inject: () => ({}),
        },
        ThemeSettingsRow as unknown as ComponentType<never>,
      ),
    )
    return typeof handle === 'function' ? (handle as () => void) : undefined
  }, 'harness-shell: theme settings item')

  ctx.effect(() => installThemeBridge(), 'harness-shell: theme bridge')
}
