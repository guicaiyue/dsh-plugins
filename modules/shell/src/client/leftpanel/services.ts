/**
 * 挂载时的环境解析：Cordis 服务、`localStorage`、locale 标签与 React 三件。
 *
 * 抽出来有两个原因：一是 `mount.ts` 已经贴着 400 行上限；二是这些「从外面拿东西」
 * 的缝正好是测试要替身的地方（注入 React 桩、没有 `locale` 服务、私有模式拿不到
 * `localStorage`）。
 */
import { createElement, useMemo, useSyncExternalStore } from 'react'

import type { StorageLike } from './mirror.ts'
import type { LeftpanelClientCtx, LocaleService } from './types.ts'
import type { ReactLike } from './settings.ts'

/** React 的三件（测试可注入桩；浏览器里就是宿主给的那一份 React）。 */
export const REACT: ReactLike = {
  createElement,
  useMemo,
  useSyncExternalStore,
}

/** 先看 ctx 上的直挂面，再看 `ctx.get(name)`；都没有就是 undefined。 */
export function resolveService<T>(ctx: LeftpanelClientCtx, name: string, direct: T | undefined): T | undefined {
  if (direct !== undefined) return direct
  try {
    return ctx.get?.(name) as T | undefined
  } catch {
    return undefined
  }
}

/** `window.localStorage`；私有模式/被禁用时拿不到就返回 null（镜像写失败不抛）。 */
export function resolveStorage(win: Window | null): StorageLike | null {
  try {
    return (win?.localStorage as StorageLike | undefined) ?? null
  } catch {
    return null
  }
}

/** 从 locale 服务上读当前语言标签（有的实现叫 `locale`、有的叫 `current`）。 */
export function localeTag(locale: LocaleService | undefined): string | undefined {
  const candidate = locale as { locale?: unknown; current?: unknown } | undefined
  for (const value of [candidate?.locale, candidate?.current]) {
    if (typeof value === 'string' && value !== '') return value
  }
  return undefined
}
