/**
 * 把驾驶舱装进宿主客户端（搬自旧包 `packages/dsh-cockpit/client.js` 的 `apply`）。
 *
 * 做四件事，全部经 `ctx.effect` 注册、可被清理（浏览器入口可重入，M0 V1）：
 *   1. 注入驾驶舱样式（一个 `<style data-dsh-harness-cockpit>`，卸载时移除）；
 *   2. 注册驾驶舱文案（`zh` / `en`；宿主没有 locale 服务时退回内核的 `createTranslator`）；
 *   3. 读根行的匿名注册表（`GET /api/harness/registry`），把「生成的 MODULES + 活跃模块」
 *      算成标签栏页面清单放进可订阅快照；
 *   4. 登记左侧栏入口（`sidebar.panellist`，id `cockpit`，order 10）与 `main` 面板
 *      （key `cockpit`，声明 keyed 子插槽 `cockpit.page`）。
 *
 * 页面组件不在这里：`dsh-harness` 的浏览器入口把每个活跃模块的页面登记进
 * `cockpit.page`（按需块），驾驶舱只按当前页的 key 让宿主渲染。
 */
import {
  createTranslator,
  fetchRegistryPayload,
  readActiveModules,
  readModules,
  readRootActive,
} from '@dsh-harness/kernel/browser'
import type { ComponentType } from 'react'
import { LOCALE_NAMESPACE, PANEL_ID, PANEL_ORDER, PAGE_SLOT, REGISTRY_PATH } from './constants.ts'
import { COCKPIT_MESSAGES, flatDictionaries } from './messages.ts'
import type { FlatDictionaries } from './messages.ts'
import { declaredPageKeys, pagesFromModules } from './pages.ts'
import type { ManifestModuleLike } from './pages.ts'
import { COCKPIT_LOADING, createCockpitStore } from './store.ts'
import { createCockpitSources } from './registry.ts'
import { COCKPIT_CSS } from './styles.ts'
import { CockpitPanel } from './CockpitPanel.tsx'
import type { Translate } from './CockpitPanel.tsx'
import { PanelIcon } from './PanelIcon.tsx'

/** DSH 的 locale 服务（`@deepseek-ai/dsh-client-locale`）在本模块用到的子集。 */
export interface CockpitLocaleService {
  register(namespace: string, dictionaries: FlatDictionaries): unknown
  bind(namespace: string): Translate
}

/** `ctx.slots.register` 的选项（本模块用到的子集，覆盖侧栏入口与 `main` 面板）。 */
export interface CockpitSlotOptions {
  readonly name: string
  readonly id?: string
  readonly key?: string
  readonly order?: number
  readonly label?: () => string
  readonly locale?: string
  readonly children?: Readonly<Record<string, { readonly kind: string; readonly scope?: string }>>
  readonly inject?: () => Readonly<Record<string, unknown>>
}

/** DSH 的 slots 服务在本模块用到的子集。 */
export interface CockpitSlots {
  inject(owner: string, install: () => unknown): unknown
  register(options: CockpitSlotOptions, component: ComponentType<never>): unknown
}

/** 驾驶舱安装器需要的客户端上下文（`dsh-harness` 浏览器入口的 ctx 结构上满足它）。 */
export interface CockpitCtx {
  readonly slots: CockpitSlots
  effect(fn: () => (() => void) | void, label?: string): unknown
  readonly locale?: CockpitLocaleService | undefined
}

/** 绑定翻译函数：优先宿主 locale 服务，没有就退回内核翻译器（默认中文）。 */
export function bindCockpitTranslator(ctx: CockpitCtx): Translate {
  const locale = ctx.locale
  if (locale !== undefined && typeof locale.register === 'function' && typeof locale.bind === 'function') {
    ctx.effect(
      () => locale.register(LOCALE_NAMESPACE, flatDictionaries(COCKPIT_MESSAGES)) as (() => void) | void,
      'harness-shell: cockpit dictionaries',
    )
    return locale.bind(LOCALE_NAMESPACE)
  }
  const translator = createTranslator({ catalog: COCKPIT_MESSAGES, locale: 'zh' })
  return (key, vars) => translator.t(key, vars === undefined ? undefined : { params: vars })
}

/**
 * 安装驾驶舱。可重入：所有副作用都包在 `ctx.effect` 里（样式、文案、注册表读取、
 * 两处插槽登记），宿主卸载模块时按注册顺序清理。
 */
export function installCockpit(ctx: CockpitCtx): void {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-dsh-harness-cockpit', '')
    style.textContent = COCKPIT_CSS
    document.head.appendChild(style)
    return () => style.remove()
  }, 'harness-shell: cockpit styles')

  const t = bindCockpitTranslator(ctx)
  const store = createCockpitStore(COCKPIT_LOADING)
  const sources = createCockpitSources(ctx, store)
  ctx.effect(() => {
    const abort = new AbortController()
    // 注册表读取走共享实现：与入口同路径的并发读取共用一次 `no-store` 请求（F1b）。
    fetchRegistryPayload({ path: REGISTRY_PATH, signal: abort.signal })
      .then((payload) => {
        if (abort.signal.aborted) return
        // 注册表是唯一真源：这里交「活跃模块页面 + 根行状态 + 已声明页面 key」；
        // `cockpit.page` 槽里的扩展页由 sources 订阅槽变化合并进同一份 store，
        // 注册表已声明的 key 一律以注册表为准（槽页不抢占、停用模块后不残留）。
        const rootActive = readRootActive(payload)
        const modules = readModules<ManifestModuleLike>(payload)
        sources.setRegistry({
          rootActive,
          pages: pagesFromModules(modules, readActiveModules(payload)),
          declaredKeys: declaredPageKeys(modules),
        })
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return
        const detail = error instanceof Error ? error.message : String(error)
        sources.setError(detail)
        console.warn(`[dsh-harness] 驾驶舱读取模块注册表失败：${detail}`)
      })
    return () => abort.abort()
  }, 'harness-shell: cockpit registry')

  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: PANEL_ORDER,
            label: () => t('nav'),
            locale: LOCALE_NAMESPACE,
          },
          PanelIcon as unknown as ComponentType<never>,
        ),
      ) as (() => void) | void,
    'harness-shell: cockpit sidebar entry',
  )

  ctx.effect(
    () =>
      ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: PANEL_ID,
            locale: LOCALE_NAMESPACE,
            children: { [PAGE_SLOT]: { kind: 'keyed', scope: 'root' } },
            inject: () => ({ t, store }),
          },
          CockpitPanel as unknown as ComponentType<never>,
        ),
      ) as (() => void) | void,
    'harness-shell: cockpit main panel',
  )
}
