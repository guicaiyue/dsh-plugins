/**
 * 驾驶舱（cockpit）—— 外壳模块的浏览器贡献，**搬自旧包 `packages/dsh-cockpit/client.js`**。
 *
 * 这一步只搬不改：界面（标签栏、页面挂载、locale、样式）、侧栏入口与 `main` 面板的
 * 登记方式、页面清单的来源（运行时 `cockpit.page` keyed 子插槽的条目）都与旧包一致，
 * 只是从「一个独立插件的 `window.__ModuleLoader__.load` 模块」改成「外壳模块导出的
 * `applyCockpit(ctx)`」，由 `dsh-harness` 的唯一浏览器入口调用（见
 * `modules/shell/src/client/install.ts` 与 `packages/dsh-harness/src/client/entry.tsx`）。
 *
 * 与旧包**唯一**的差异是补上 K12a 复现的既有 bug：`pageLabel` 包了 try/catch，
 * 标签取值抛错时退回 key（旧包会让整个标签栏白屏）。
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ComponentType, ReactNode } from 'react'

/** 侧栏入口 id 与 `main` 面板 key（旧包的对外契约）。 */
export const PANEL_ID = 'cockpit'
/** 驾驶舱页面的 keyed 子插槽名。 */
export const PAGE_SLOT = 'cockpit.page'
/** 当前标签页的浏览器持久化键（`storage.cockpit.active`，冻结）。 */
export const ACTIVE_KEY = 'dsh-cockpit:active'
/** 驾驶舱自己的 locale 命名空间。 */
export const NS = 'dsh-cockpit'

const zh: Record<string, string> = {
  nav: '驾驶舱',
  title: '驾驶舱',
  eyebrow: '工作台',
  subtitle: '各插件的页面集中在这里；点标签切换，页面保持独立。',
  tabsLabel: '驾驶舱页面',
  emptyTitle: '还没有可显示的页面',
  emptyHint: '安装带页面的插件后会自动出现在这里，例如 Horon 记忆、架构建模、凭证库、插件更新。',
  pageCount: '{count} 个页面',
}

const en: Record<string, string> = {
  nav: 'Cockpit',
  title: 'Cockpit',
  eyebrow: 'Workspace',
  subtitle: 'Plugin pages collected in one place; switch tabs without leaving the cockpit.',
  tabsLabel: 'Cockpit pages',
  emptyTitle: 'No pages to show yet',
  emptyHint: 'Pages appear here automatically when a plugin registers one, such as Horon memory, Archify projects, the credential vault, or plugin updates.',
  pageCount: '{count} pages',
}

/** 样式（与旧包逐字节一致；颜色走宿主 token，字号 / 圆角走阶梯 token）。 */
export const COCKPIT_CSS = `
.dwc-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:var(--fs-sm,13px);line-height:1.5;font-family:var(--dsw-font-family,inherit);}
.dwc-header{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;padding:24px 28px 20px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-surface);flex:none;}
.dwc-heading{min-width:0;}
.dwc-eyebrow{margin:0 0 5px;font-size:var(--fs-2xs,11px);font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary);}
.dwc-title{margin:0;font-size:var(--fs-xl,20px);font-weight:650;letter-spacing:-.025em;line-height:1.15;}
.dwc-sub{max-width:620px;margin-top:7px;font-size:var(--fs-xs,12px);color:var(--dsw-alias-label-secondary);}
.dwc-count{flex:none;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--r-pill,999px);padding:4px 9px;font-size:var(--fs-2xs,11px);font-weight:600;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-base);}
.dwc-tabs{display:flex;gap:2px;padding:8px 20px 0;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-surface);flex:none;overflow-x:auto;scrollbar-width:none;}
.dwc-tabs::-webkit-scrollbar{height:0;}
.dwc-tab{appearance:none;border:none;border-bottom:2px solid transparent;background:none;color:var(--dsw-alias-label-secondary);padding:8px 13px 9px;cursor:pointer;font:inherit;font-size:var(--fs-xs,12px);white-space:nowrap;border-radius:var(--r-sm,6px) var(--r-sm,6px) 0 0;transition:background-color 120ms ease,color 120ms ease;}
.dwc-tab:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dwc-tab:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-alias-state-business-primary);outline-offset:-2px;}
.dwc-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600;}
.dwc-content{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);}
.dwc-content>*{flex:1;min-height:0;}
.dwc-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;flex:1;padding:40px 24px;text-align:center;color:var(--dsw-alias-label-secondary);}
.dwc-empty-title{font-size:var(--fs-md,14px);font-weight:600;color:var(--dsw-alias-label-primary);}
.dwc-empty-hint{max-width:420px;font-size:var(--fs-xs,12px);line-height:1.6;color:var(--dsw-alias-label-tertiary);}
@media (max-width:640px){.dwc-header{align-items:flex-start;padding:18px 18px 16px;gap:12px}.dwc-sub{max-width:none}.dwc-tabs{padding-left:12px;padding-right:12px}.dwc-count{margin-top:2px}}
`

/** 标签栏上的一页（旧包来自 `cockpit.page` 插槽条目）。 */
export interface CockpitPage {
  readonly key: string
  readonly label: string
  readonly order: number
}

export type Translate = (key: string, vars?: Readonly<Record<string, string | number>>) => string
export type RenderSlot = (
  slot: string,
  owner: Readonly<Record<string, unknown>>,
  options: { readonly entryKey?: string },
) => ReactNode

export interface PageStore {
  getSnapshot: () => readonly CockpitPage[]
  subscribe: (listener: () => void) => () => void
  set: (next: readonly CockpitPage[]) => void
}

export interface SlotEntryLike {
  readonly options?: {
    readonly key?: unknown
    readonly order?: unknown
    readonly label?: unknown
  }
}

export interface CockpitSlots {
  inject(owner: string, install: () => unknown): unknown
  register(options: Record<string, unknown>, component: ComponentType<never>): unknown
  entriesOfSlot(name: string): readonly SlotEntryLike[]
  subscribe(name: string, listener: () => void): () => void
}

export interface CockpitLocale {
  register(namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }): unknown
  bind(namespace: string): Translate
  subscribe(listener: () => void): () => void
}

export interface CockpitCtx {
  readonly slots: CockpitSlots
  effect(fn: () => (() => void) | void, label?: string): unknown
  readonly locale?: CockpitLocale | undefined
}

function samePages(a: readonly CockpitPage[], b: readonly CockpitPage[]): boolean {
  return (
    a.length === b.length &&
    a.every((page, index) => page.key === b[index]?.key && page.label === b[index]?.label && page.order === b[index]?.order)
  )
}

export function createPageStore(): PageStore {
  let value: readonly CockpitPage[] = []
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set(next) {
      if (samePages(value, next)) return
      value = next
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch {
          // 一个坏订阅者不能拖垮其它订阅者。
        }
      }
    },
  }
}

/**
 * 页面标签：字符串就用它，空白 / 非字符串 / 取不到就退回 key。
 * 旧包这里没有 try/catch（K12a 复现的既有 bug）——标签 thunk 抛错会让整个驾驶舱白屏。
 */
export function pageLabel(options: { readonly key?: unknown; readonly label?: unknown }): string {
  try {
    const label = typeof options.label === 'function' ? (options.label as () => unknown)() : options.label
    return typeof label === 'string' && label.trim() !== '' ? label : String(options.key ?? '')
  } catch {
    return String(options.key ?? '')
  }
}

function readPages(ctx: CockpitCtx): CockpitPage[] {
  return ctx.slots
    .entriesOfSlot(PAGE_SLOT)
    .filter((entry) => typeof entry?.options?.key === 'string' && entry.options.key !== '')
    .map((entry) => ({
      key: String(entry.options?.key),
      label: pageLabel(entry.options ?? {}),
      order: typeof entry.options?.order === 'number' && Number.isFinite(entry.options.order) ? entry.options.order : 0,
    }))
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
}

function readStoredActive(): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(ACTIVE_KEY)
  } catch {
    return null
  }
}

function storeActive(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(ACTIVE_KEY, key)
  } catch {
    // 隐私模式 / 沙箱：选择仍在本挂载内生效。
  }
}

function PanelIcon({ size = 18 }: { readonly size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true" focusable="false">
      <rect x="5.5" y="7.5" width="25" height="21" rx="3.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M5.5 13.5h25" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 7.5v21" stroke="currentColor" strokeWidth="1.8" opacity="0.55" />
      <rect x="16.5" y="17" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.8" />
      <rect x="22.5" y="17" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.45" />
      <rect x="16.5" y="23" width="10.5" height="2.2" rx="1.1" fill="currentColor" opacity="0.45" />
    </svg>
  )
}

interface ConsolePageProps {
  readonly t?: Translate | undefined
  readonly pagesStore: PageStore
  readonly renderSlot?: RenderSlot | undefined
}

function ConsolePage(props: ConsolePageProps) {
  const t: Translate =
    typeof props.t === 'function'
      ? props.t
      : (key, vars) => (vars === undefined ? key : `${key}(${JSON.stringify(vars)})`)
  const pages = useSyncExternalStore(props.pagesStore.subscribe, props.pagesStore.getSnapshot, props.pagesStore.getSnapshot)
  const [stored, setStored] = useState<string | null>(() => readStoredActive())
  const active = pages.some((page) => page.key === stored) ? stored : (pages[0]?.key ?? null)

  useEffect(() => {
    if (active !== null && active !== stored) setStored(active)
  }, [active, stored])

  const select = (key: string) => {
    setStored(key)
    storeActive(key)
  }

  const renderPage = () =>
    active === null || typeof props.renderSlot !== 'function' ? null : props.renderSlot(PAGE_SLOT, {}, { entryKey: active })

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
      {pages.length === 0 ? (
        <div className="dwc-empty">
          <div className="dwc-empty-title">{t('emptyTitle')}</div>
          <div className="dwc-empty-hint">{t('emptyHint')}</div>
        </div>
      ) : (
        [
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
      )}
    </div>
  )
}

/** 把驾驶舱装进宿主客户端（旧包 `apply` 的搬迁版）。可重入：副作用全在 `ctx.effect` 里。 */
export function applyCockpit(ctx: CockpitCtx): void {
  ctx.effect(() => {
    const style = document.createElement('style')
    style.setAttribute('data-dsh-cockpit', '')
    style.textContent = COCKPIT_CSS
    document.head.appendChild(style)
    return () => style.remove()
  }, 'harness-shell: cockpit styles')

  const t = bindTranslator(ctx)
  const pagesStore = createPageStore()
  const syncPages = () => pagesStore.set(readPages(ctx))

  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 10, label: () => t('nav'), locale: NS },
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
            locale: NS,
            children: { [PAGE_SLOT]: { kind: 'keyed', scope: 'root' } },
            inject: () => ({ t, pagesStore }),
          },
          ConsolePage as unknown as ComponentType<never>,
        ),
      ) as (() => void) | void,
    'harness-shell: cockpit main panel',
  )

  ctx.effect(() => ctx.slots.subscribe(PAGE_SLOT, syncPages), 'harness-shell: cockpit page entries')
  ctx.effect(() => ctx.locale?.subscribe(syncPages), 'harness-shell: cockpit page labels')
  syncPages()
}

function bindTranslator(ctx: CockpitCtx): Translate {
  const locale = ctx.locale
  if (locale !== undefined && typeof locale.register === 'function' && typeof locale.bind === 'function') {
    ctx.effect(() => locale.register(NS, { zh, en }) as (() => void) | void, 'harness-shell: cockpit dictionaries')
    return locale.bind(NS)
  }
  return (key, vars) => {
    let value = zh[key] ?? key
    if (vars) {
      for (const [name, replacement] of Object.entries(vars)) value = value.replaceAll(`{${name}}`, String(replacement))
    }
    return value
  }
}
