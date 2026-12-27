/**
 * 主题桥的页面侧只读视图。
 *
 * 浏览器入口（`theme/install.ts`）把 `{ Selector, getSnapshot, subscribe, select, translate }`
 * 放到 `globalThis[Symbol.for('dsh-harness.theme.bridge')]`；设计页按需块通过桥拿到**同一个**
 * 选择器函数与**同一份**状态实例，不 import `@dsh-harness/ui/theme` 或入口模块。桥不在
 * （例如单元测试或入口尚未安装）时退回静态快照，页面照常可看，只显示「未连接」。
 */
import type { ComponentType } from 'react'

export type ThemeColorScheme = 'light' | 'dark'
export type ThemeHostStatus = 'connected' | 'disconnected'

/** 与入口 `theme/state.ts` 的 ThemeSnapshot 同形（页面不 import 它，只按结构读）。 */
export interface ThemeSnapshot {
  readonly design: string
  readonly designName: string
  readonly colorScheme: ThemeColorScheme
  readonly host: ThemeHostStatus
  readonly error: string | null
  readonly appliedDesign: string | null
  readonly storage: 'available' | 'unavailable'
}

export interface ThemeSelectorProps {
  readonly variant?: 'page' | 'settings'
}

/** 入口放到 `globalThis` 上的桥的页面侧结构（字段都可缺省，防入口版本差异）。 */
export interface ThemeBridge {
  readonly Selector?: ComponentType<ThemeSelectorProps>
  readonly getSnapshot?: () => ThemeSnapshot
  readonly subscribe?: (listener: () => void) => () => void
  readonly select?: (id: string) => boolean
  readonly translate?: (key: string, vars?: Readonly<Record<string, string | number>>) => string
}

/** 桥缺失时的静态快照（stone / 浅色 / 宿主未连接）。 */
export const FALLBACK_THEME_SNAPSHOT: ThemeSnapshot = Object.freeze({
  design: 'stone',
  designName: '暖石墨',
  colorScheme: 'light',
  host: 'disconnected',
  error: null,
  appliedDesign: null,
  storage: 'available',
})

/** 桥缺失时的 `useSyncExternalStore` 替身（永远返回同一份快照）。 */
export const FALLBACK_THEME_STORE = Object.freeze({
  subscribe: (_listener: () => void): (() => void) => () => {},
  getSnapshot: (): ThemeSnapshot => FALLBACK_THEME_SNAPSHOT,
})

/** 从 `globalThis`（或测试传入的宿主对象）读桥；结构不对按缺失处理。 */
export function readThemeBridge(
  key: symbol,
  scope: Record<PropertyKey, unknown> = globalThis as unknown as Record<PropertyKey, unknown>,
): ThemeBridge | null {
  try {
    const value = scope[key]
    if (value !== null && typeof value === 'object') return value as ThemeBridge
  } catch {
    // 取不到桥（沙箱/代理）时退回静态快照。
  }
  return null
}

/** 安全取桥上的文案；取不到或抛错时用页面内置中文。 */
export function translateOr(bridge: ThemeBridge | null, key: string, fallback: string): string {
  try {
    const text = bridge?.translate?.(key)
    if (typeof text === 'string' && text !== '') return text
  } catch {
    // 翻译失败退回内置文案。
  }
  return fallback
}

/** 可订阅的桥 store（桥不完整时用静态替身，避免条件调用 hooks）。 */
export function storeOf(bridge: ThemeBridge | null): {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => ThemeSnapshot
} {
  if (
    bridge !== null &&
    typeof bridge.subscribe === 'function' &&
    typeof bridge.getSnapshot === 'function'
  ) {
    return { subscribe: bridge.subscribe, getSnapshot: bridge.getSnapshot }
  }
  return FALLBACK_THEME_STORE
}
