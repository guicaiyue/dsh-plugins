import { useEffect, useState, useSyncExternalStore } from 'react'
import { Tabs } from '@dsh-harness/ui-react'
import {
  DEFAULT_VIEW,
  PAGE_LEDE_FALLBACK,
  PAGE_MARKER,
  PAGE_TITLE_FALLBACK,
  VIEWS,
  type ViewId,
} from './design/constants.ts'
import { readThemeBridge, storeOf, translateOr } from './design/bridge.ts'
import { DESIGN_PAGE_CSS } from './design/styles.ts'
import { designName } from './design/tokens.ts'
import { ThemeView } from './design/views/ThemeView.tsx'
import { ComponentsView } from './design/views/ComponentsView.tsx'
import { LibraryView } from './design/views/LibraryView.tsx'
import { SpecView } from './design/views/SpecView.tsx'

/**
 * 驾驶舱「设计系统」页（`cockpit.page` key `design-system`，order 5）。
 *
 * 这是**按需块**（`dist/client.DesignSystemPage.js`）：只带页面模块与 `@dsh-harness/ui-react`。
 * 外观主题选择器与主题状态在浏览器入口里（设置项也用同一份），页面经 `globalThis` 上的
 * 运行时桥取同一个组件函数与状态——入口与页面**不能共享模块**（冻结的 entry.test 要求入口只
 * require react；共享模块会让入口多一条同步 require）。所以这里不 import `@dsh-harness/ui`
 * 根入口、也不 import 入口里的任何模块；桥的 key 与入口 `theme/constants.ts` 用同一个字面量。
 *
 * 四个视图（主题 / 组件 / 设计库 / 规范与检查）一次渲染、用 `hidden` 切换：切走再切回
 * 保留表单草稿、已打开的弹层与列表状态。只有设计库视图会发网络请求，且要等它第一次可见才
 * 拉 `/list`（首屏零资料库请求）；资料库绝不碰 `localStorage` 或 `html[data-ds-design]`。
 *
 * 可重入：组件没有模块级副作用；样式注入在 effect 里并清理。页面根保留
 * `.dsg-root[data-dsh-design-system]`（K13 页面基线）与 `data-harness-page="shell:design-system"`。
 */

/** 与 `modules/shell/src/client/theme/constants.ts` 的 THEME_BRIDGE_KEY 同值（不能共享模块）。 */
const THEME_BRIDGE_KEY = Symbol.for('dsh-harness.theme.bridge')

export function DesignSystemPage() {
  const [view, setView] = useState<ViewId>(DEFAULT_VIEW)
  const bridge = readThemeBridge(THEME_BRIDGE_KEY)
  const store = storeOf(bridge)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)

  useEffect(() => {
    if (typeof document === 'undefined' || !document.head) return undefined
    const style = document.createElement('style')
    style.setAttribute('data-dsh-design-system-page', '')
    style.textContent = DESIGN_PAGE_CSS
    document.head.appendChild(style)
    return () => style.remove()
  }, [])

  const title = translateOr(bridge, 'pageTitle', PAGE_TITLE_FALLBACK)
  const lede = translateOr(bridge, 'pageLede', PAGE_LEDE_FALLBACK)
  const schemeLabel = snapshot.colorScheme === 'dark' ? '深色' : '浅色'
  const hostLabel = snapshot.host === 'connected' ? '宿主主题服务已连接' : '宿主主题服务未连接（离线兜底）'
  const dotClass =
    snapshot.error !== null
      ? 'dsg-status-dot is-err'
      : snapshot.host === 'connected'
        ? 'dsg-status-dot'
        : 'dsg-status-dot is-off'

  return (
    <div
      className="dsh-ds dsg-root"
      data-dsh-design-system=""
      data-harness-page="shell:design-system"
      data-page-marker={PAGE_MARKER}
      data-dsg-view={view}
    >
      <header className="dsg-head">
        <div className="dsg-head-main">
          <h1 className="dsg-title">{title}</h1>
          <p className="dsg-lede">{lede}</p>
        </div>
        <div className="dsg-head-status" data-theme-status="">
          <span className="dsg-status-item" title={hostLabel}>
            <span className={dotClass} aria-hidden="true" />
            <span data-status-design="">{designName(snapshot.design)}</span>
          </span>
          <span className="dsg-status-item" data-status-scheme="">
            {schemeLabel}
          </span>
          <span className="dsg-status-item" data-status-host="">
            {snapshot.host === 'connected' ? '已连接' : '未连接'}
          </span>
        </div>
      </header>
      <div className="dsg-tabbar">
        <Tabs
          items={VIEWS.map((definition) => ({ value: definition.id, label: definition.label }))}
          value={view}
          onChange={(next) => setView(next as ViewId)}
          label="设计系统视图"
          panelId={(value) => `dsg-panel-${value}`}
        />
      </div>
      <div className="dsg-views">
        {VIEWS.map((definition) => (
          <section
            key={definition.id}
            id={`dsg-panel-${definition.id}`}
            className="dsg-view"
            role="tabpanel"
            aria-label={definition.label}
            hidden={view !== definition.id}
            data-dsg-panel={definition.id}
          >
            {definition.id === 'theme' ? <ThemeView bridge={bridge} /> : null}
            {definition.id === 'components' ? <ComponentsView bridge={bridge} /> : null}
            {definition.id === 'library' ? <LibraryView bridge={bridge} active={view === 'library'} /> : null}
            {definition.id === 'spec' ? <SpecView /> : null}
          </section>
        ))}
      </div>
    </div>
  )
}
