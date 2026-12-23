/**
 * 驾驶舱面板（搬自旧包 `packages/dsh-cockpit/client.js` 的 `ConsolePage`）。
 *
 * 一个标签栏 + 一块内容区：
 *   - 标签列表来自**模块清单**（`store` 里的页面快照：由根行注册表的 `modules` +
 *     `activeModules` 算出来），不再读运行时的 `cockpit.page` 字符串插槽；
 *   - 页面组件仍然由 `dsh-harness` 的唯一浏览器入口登记进 `cockpit.page` 这个 keyed
 *     子插槽（组件按需加载的块在那里），这里只按当前页的 `key` 让宿主渲染它
 *     （`renderSlot(page.slot, {}, { entryKey: key })`）；
 *   - 当前页记在 `localStorage['dsh-cockpit:active']`（冻结的对外键）；记住的 key
 *     不在清单里时退回第一页。
 *
 * DOM 结构与旧包一致（`.dwc-root` / `.dwc-tabs` / `.dwc-tab` / `.dwc-content` /
 * `.dwc-empty`），K13 页面基线的入口选择器描述的正是这套结构。
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { CockpitStore } from './store.ts'
import { readStoredActive, resolveActiveKey, storeActive } from './pages.ts'
import type { CockpitPage } from './pages.ts'

/** 翻译函数（`ctx.locale.bind(ns)` 的形状）。 */
export type Translate = (key: string, vars?: Readonly<Record<string, string | number>>) => string

/** 宿主传给 slot 组件的渲染函数：按 key 渲染子插槽里的条目。 */
export type RenderSlot = (
  slot: string,
  owner: Readonly<Record<string, unknown>>,
  options: { readonly entryKey?: string },
) => ReactNode

export interface CockpitPanelProps {
  readonly t?: Translate | undefined
  readonly store: CockpitStore
  readonly renderSlot?: RenderSlot | undefined
}

function fallbackTranslate(key: string, vars?: Readonly<Record<string, string | number>>): string {
  return vars === undefined ? key : `${key}(${JSON.stringify(vars)})`
}

export function CockpitPanel(props: CockpitPanelProps) {
  const t = typeof props.t === 'function' ? props.t : fallbackTranslate
  const store = props.store
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const pages = snapshot.pages
  const [stored, setStored] = useState<string | null>(() => readStoredActive())
  const active = resolveActiveKey(pages, stored)

  useEffect(() => {
    if (active !== null && active !== stored) setStored(active)
  }, [active, stored])

  const select = (key: string) => {
    setStored(key)
    storeActive(key)
  }

  const activePage: CockpitPage | undefined = pages.find((page) => page.key === active)

  const renderPage = (): ReactNode => {
    if (activePage === undefined) return null
    const rendered = typeof props.renderSlot === 'function' ? props.renderSlot(activePage.slot, {}, { entryKey: activePage.key }) : null
    if (rendered !== null && rendered !== undefined) return rendered
    // 清单说这页在，但入口还没把它的组件登记进子插槽（或块还没加载完）：
    // 给一条可读的占位，而不是一块空白。
    return (
      <div className="dwc-missing" data-dsh-cockpit-missing={activePage.key}>
        {t('pageMissing', { key: activePage.key })}
      </div>
    )
  }

  const body = (() => {
    if (snapshot.status === 'loading') {
      return (
        <div className="dwc-empty" data-dsh-cockpit-status="loading">
          <div className="dwc-empty-title">{t('loading')}</div>
        </div>
      )
    }
    if (snapshot.status === 'error') {
      return (
        <div className="dwc-empty" data-dsh-cockpit-status="error">
          <div className="dwc-empty-title">{t('loadFailed')}</div>
          <div className="dwc-empty-hint">{t('loadFailedHint')}</div>
        </div>
      )
    }
    if (pages.length === 0) {
      return (
        <div className="dwc-empty" data-dsh-cockpit-status="empty">
          <div className="dwc-empty-title">{t('emptyTitle')}</div>
          <div className="dwc-empty-hint">{t('emptyHint')}</div>
        </div>
      )
    }
    return [
      <div className="dwc-tabs" role="tablist" aria-label={t('tabsLabel')} key="tabs">
        {pages.map((page) => (
          <button
            key={page.key}
            type="button"
            role="tab"
            className="dwc-tab"
            aria-selected={page.key === active ? 'true' : 'false'}
            onClick={() => select(page.key)}
          >
            {page.label}
          </button>
        ))}
      </div>,
      <div className="dwc-content" role="tabpanel" key="content">
        {renderPage()}
      </div>,
    ]
  })()

  return (
    <div className="dwc-root dsh-ds" data-dsh-cockpit="">
      <header className="dwc-header">
        <div className="dwc-heading">
          <div className="dwc-eyebrow">{t('eyebrow')}</div>
          <h1 className="dwc-title">{t('title')}</h1>
          <div className="dwc-sub">{t('subtitle')}</div>
        </div>
        <span className="dwc-count">{t('pageCount', { count: pages.length })}</span>
      </header>
      {body}
    </div>
  )
}
