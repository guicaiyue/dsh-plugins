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
 *
 * DSG6 阶段 4（migrate-shell）：入口块不能 import `@dsh-harness/ui-react`（会拆出额外
 * 公共块并破冻结的入口 require 测试），所以共享外观用 `.ds-*` kit 类名 + 原生元素
 * 拿（`ds-tabs` / `ds-tabs__tab` / `ds-empty`），行为（标签栏的 roving
 * tabindex 与左右键切换）在本文件里按 WAI-ARIA tabs 模式实现；页面特有自己的排版与
 * 布局仍在 `styles.ts`。冻结的 `.dwc-*` 类名保留为钩子。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { PanelIcon } from './PanelIcon.tsx'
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

const PRESET_KEY = 'context-domains-agents'
const PRESET_MANAGEMENT_KEYS = new Set(['context-domains', 'context-domains-presets'])
const PRESET_VIEW_EVENT = 'dsh-cockpit:profile-view'

function presentedPages(pages: readonly CockpitPage[], presetViews: readonly CockpitPage[]): CockpitPage[] {
  const hasHoronWorkspace = pages.some((page) => page.moduleId === 'memory' && page.key === 'dsh-horon')
  return pages.filter((page) => !presetViews.includes(page)
    && (!hasHoronWorkspace || page.moduleId !== 'memory' || page.key === 'dsh-horon'))
}

function fallbackTranslate(key: string, vars?: Readonly<Record<string, string | number>>): string {
  return vars === undefined ? key : `${key}(${JSON.stringify(vars)})`
}

export function CockpitPanel(props: CockpitPanelProps) {
  const t = typeof props.t === 'function' ? props.t : fallbackTranslate
  const store = props.store
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const preset = snapshot.pages.find((page) => page.moduleId === 'context-domains' && page.key === PRESET_KEY)
  const presetViews = useMemo(() => preset === undefined ? [] : snapshot.pages.filter(
    (page) => page.moduleId === preset.moduleId && PRESET_MANAGEMENT_KEYS.has(page.key),
  ), [preset, snapshot.pages])
  const pages = presentedPages(snapshot.pages, presetViews)
  const [stored, setStored] = useState<string | null>(() => readStoredActive())
  const presetView = presetViews.find((page) => page.key === stored)
  const horonChild = snapshot.pages.some((page) => page.moduleId === 'memory' && page.key === stored)
    && !pages.some((page) => page.key === stored)
  const active = resolveActiveKey(pages, presetView ? PRESET_KEY : horonChild ? 'dsh-horon' : stored)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (presetView === undefined && active !== null && active !== stored) setStored(active)
  }, [active, presetView, stored])

  const select = useCallback((key: string) => {
    setStored(key)
    storeActive(key)
  }, [])

  useEffect(() => {
    const navigate = (event: Event) => {
      const key = (event as CustomEvent<string>).detail
      if (snapshot.pages.some(page => page.key === key)) select(key)
    }
    window.addEventListener?.('dsh-cockpit:select', navigate)
    return () => window.removeEventListener?.('dsh-cockpit:select', navigate)
  }, [snapshot.pages, select])

  useEffect(() => {
    const root = rootRef.current
    if (root === null || preset === undefined || active !== preset.key) return
    const navigate = (event: Event): void => {
      const key: unknown = (event as CustomEvent<unknown>).detail
      if (typeof key === 'string' && (key === preset.key || presetViews.some((page) => page.key === key))) {
        root.querySelector<HTMLButtonElement>('[data-cockpit-page="context-domains-agents"]')?.focus({ preventScroll: true })
        select(key)
      }
    }
    root.addEventListener(PRESET_VIEW_EVENT, navigate)
    return () => root.removeEventListener(PRESET_VIEW_EVENT, navigate)
  }, [active, preset, presetViews, select])

  /**
   * 标签栏键盘：左右/上下箭头移到相邻页、Home/End 到首尾（到边界回绕），自动激活
   * 并把焦点跟着带过去 —— WAI-ARIA tabs 的自动激活模式，与 `@dsh-harness/ui-react`
   * 的 Tabs（`rovingKeydown`）同语义。
   */
  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const count = pages.length
    if (count === 0) return
    let next = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % count
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + count) % count
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = count - 1
    if (next < 0) return
    const target = pages[next]
    if (target === undefined) return
    event.preventDefault()
    select(target.key)
    tabRefs.current[next]?.focus()
  }

  const activePage = presetView ?? pages.find((page) => page.key === active)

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
        <div className="dwc-empty ds-empty" data-dsh-cockpit-status="loading" role="status">
          <p className="ds-empty__title">{t('loading')}</p>
        </div>
      )
    }
    if (snapshot.status === 'error') {
      return (
        <div className="dwc-empty ds-empty" data-dsh-cockpit-status="error" role="alert">
          <p className="ds-empty__title">{t('loadFailed')}</p>
          <p className="ds-empty__text">{t('loadFailedHint')}</p>
        </div>
      )
    }
    if (pages.length === 0) {
      return (
        <div className="dwc-empty ds-empty" data-dsh-cockpit-status="empty" role="status">
          <p className="ds-empty__title">{t('emptyTitle')}</p>
          <p className="ds-empty__text">{t('emptyHint')}</p>
        </div>
      )
    }
    return [
      <header className="dwc-header" key="tabs">
        <h1 className="dwc-title" aria-label={t('title')} title={t('title')}><PanelIcon size={21} /></h1>
        <div className="dwc-tabs ds-tabs" role="tablist" aria-label={t('tabsLabel')}>
          {pages.map((page, index) => (
            <button
              key={page.key}
              ref={(element) => {
                tabRefs.current[index] = element
              }}
              type="button"
              role="tab"
              className="dwc-tab ds-tabs__tab"
              data-cockpit-page={page.key}
              aria-selected={page.key === active ? 'true' : 'false'}
              tabIndex={page.key === active ? 0 : -1}
              onClick={() => select(page.key)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
            >
              {page.label}
            </button>
          ))}
        </div>
      </header>,
      <div className="dwc-content" role="tabpanel" key="content">
        {renderPage()}
      </div>,
    ]
  })()

  return (
    <div ref={rootRef} className="dwc-root dsh-ds" aria-label={t('title')} role="region" data-dsh-cockpit="">
      {body}
    </div>
  )
}
