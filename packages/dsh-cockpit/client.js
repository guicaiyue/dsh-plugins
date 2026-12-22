// dsh-cockpit — Client half.
//
// One sidebar entry and one `main` panel. The panel is a tabbed hub: other
// plugins register their page component into the keyed `cockpit.page`
// child slot declared by this plugin. The hub reads the slot's live entries
// (labels, order) and renders the selected page through `renderSlot`.
//
// A plugin integrates by adding:
//
//   ctx.slots.inject('cockpit.page', () =>
//     ctx.slots.register(
//       { name: 'cockpit.page', key: 'my-page', order: 20, label: () => t('nav') },
//       MyPage,
//     ),
//   )
//
// If this plugin is not installed the slot is never declared, so the
// registration stays dormant and the plugin's own sidebar/main entry keeps
// working exactly as before.
window.__ModuleLoader__.load({
  id: 'dsh-cockpit',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-cockpit'
    const PANEL_ID = 'cockpit'
    const PAGE_SLOT = 'cockpit.page'
    const ACTIVE_KEY = 'dsh-cockpit:active'

    const zh = {
      nav: '驾驶舱',
      title: '驾驶舱',
      eyebrow: '工作台',
      subtitle: '各插件的页面集中在这里；点标签切换，页面保持独立。',
      tabsLabel: '驾驶舱页面',
      emptyTitle: '还没有可显示的页面',
      emptyHint: '安装带页面的插件后会自动出现在这里，例如 Horon 记忆、架构建模、凭证库、插件更新。',
      pageCount: '{count} 个页面',
    }

    const en = {
      nav: 'Cockpit',
      title: 'Cockpit',
      eyebrow: 'Workspace',
      subtitle: 'Plugin pages collected in one place; switch tabs without leaving the cockpit.',
      tabsLabel: 'Cockpit pages',
      emptyTitle: 'No pages to show yet',
      emptyHint: 'Pages appear here automatically when a plugin registers one, such as Horon memory, Archify projects, the credential vault, or plugin updates.',
      pageCount: '{count} pages',
    }

    const CSS = `
.dwc-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:13px/1.5 var(--dsw-font-family,inherit);}
.dwc-header{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;padding:24px 28px 20px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-surface);flex:none;}
.dwc-heading{min-width:0;}
.dwc-eyebrow{margin:0 0 5px;font-size:var(--fs-2xs);font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary);}
.dwc-title{margin:0;font-size:var(--fs-xl);font-weight:650;letter-spacing:-.025em;line-height:1.15;}
.dwc-sub{max-width:620px;margin-top:7px;font-size:var(--fs-xs);color:var(--dsw-alias-label-secondary);}
.dwc-count{flex:none;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--r-pill);padding:4px 9px;font-size:var(--fs-2xs);font-weight:600;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-base);}
.dwc-tabs{display:flex;gap:2px;padding:8px 20px 0;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-surface);flex:none;overflow-x:auto;scrollbar-width:none;}
.dwc-tabs::-webkit-scrollbar{height:0;}
.dwc-tab{appearance:none;border:none;border-bottom:2px solid transparent;background:none;color:var(--dsw-alias-label-secondary);padding:8px 13px 9px;cursor:pointer;font:inherit;font-size:var(--fs-xs);white-space:nowrap;border-radius:var(--r-sm) var(--r-sm) 0 0;transition:background-color 120ms ease,color 120ms ease;}
.dwc-tab:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.dwc-tab:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-alias-state-business-primary);outline-offset:-2px;}
.dwc-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600;}
.dwc-content{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);}
.dwc-content>*{flex:1;min-height:0;}
.dwc-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;flex:1;padding:40px 24px;text-align:center;color:var(--dsw-alias-label-secondary);}
.dwc-empty-title{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary);}
.dwc-empty-hint{max-width:420px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary);}
@media (max-width:640px){.dwc-header{align-items:flex-start;padding:18px 18px 16px;gap:12px}.dwc-sub{max-width:none}.dwc-tabs{padding-left:12px;padding-right:12px}.dwc-count{margin-top:2px}}
`

    function samePages(a, b) {
      return (
        a.length === b.length &&
        a.every((page, index) => page.key === b[index].key && page.label === b[index].label && page.order === b[index].order)
      )
    }

    function createPageStore() {
      let value = []
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        set(next) {
          if (samePages(value, next)) return
          value = next
          for (const listener of [...listeners]) {
            try {
              listener()
            } catch {
              // One broken subscriber must not stop the rest.
            }
          }
        },
      }
    }

    function pageLabel(options) {
      const label = typeof options.label === 'function' ? options.label() : options.label
      return typeof label === 'string' && label.trim() !== '' ? label : String(options.key ?? '')
    }

    function readPages(ctx) {
      return ctx.slots
        .entriesOfSlot(PAGE_SLOT)
        .filter((entry) => typeof entry?.options?.key === 'string' && entry.options.key !== '')
        .map((entry) => ({
          key: entry.options.key,
          label: pageLabel(entry.options),
          order: Number.isFinite(entry.options.order) ? entry.options.order : 0,
        }))
        .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
    }

    function readStoredActive() {
      try {
        return typeof localStorage === 'undefined' ? null : localStorage.getItem(ACTIVE_KEY)
      } catch {
        return null
      }
    }

    function storeActive(key) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(ACTIVE_KEY, key)
      } catch {
        // Private mode or a sandboxed page: the selection still works for this mount.
      }
    }

    function PanelIcon(owner = {}) {
      const size = owner.size ?? 18
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 36 36',
          fill: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('rect', { x: 5.5, y: 7.5, width: 25, height: 21, rx: 3.5, stroke: 'currentColor', strokeWidth: 1.8 }),
        h('path', { d: 'M5.5 13.5h25', stroke: 'currentColor', strokeWidth: 1.8 }),
        h('path', { d: 'M12 7.5v21', stroke: 'currentColor', strokeWidth: 1.8, opacity: 0.55 }),
        h('rect', { x: 16.5, y: 17, width: 4.5, height: 4.5, rx: 1, fill: 'currentColor', opacity: 0.8 }),
        h('rect', { x: 22.5, y: 17, width: 4.5, height: 4.5, rx: 1, fill: 'currentColor', opacity: 0.45 }),
        h('rect', { x: 16.5, y: 23, width: 10.5, height: 2.2, rx: 1.1, fill: 'currentColor', opacity: 0.45 }),
      )
    }

    function ConsolePage(props) {
      const t = typeof props.t === 'function' ? props.t : (key, vars) => (vars ? `${key}(${JSON.stringify(vars)})` : key)
      const pages = React.useSyncExternalStore(
        props.pagesStore.subscribe,
        props.pagesStore.getSnapshot,
        props.pagesStore.getSnapshot,
      )
      const [stored, setStored] = React.useState(() => readStoredActive())
      const active = pages.some((page) => page.key === stored) ? stored : (pages[0]?.key ?? null)

      React.useEffect(() => {
        if (active !== null && active !== stored) setStored(active)
      }, [active, stored])

      const select = (key) => {
        setStored(key)
        storeActive(key)
      }

      const renderPage = () =>
        active === null || typeof props.renderSlot !== 'function'
          ? null
          : props.renderSlot(PAGE_SLOT, {}, { entryKey: active })

      return h(
        'div',
        { className: 'dwc-root dsh-ds', 'data-dsh-cockpit': '' },
        h(
          'header',
          { className: 'dwc-header' },
          h(
            'div',
            { className: 'dwc-heading' },
            h('div', { className: 'dwc-eyebrow' }, t('eyebrow')),
            h('h1', { className: 'dwc-title' }, t('title')),
            h('div', { className: 'dwc-sub' }, t('subtitle')),
          ),
          h('span', { className: 'dwc-count' }, t('pageCount', { count: pages.length })),
        ),
        pages.length === 0
          ? h(
              'div',
              { className: 'dwc-empty' },
              h('div', { className: 'dwc-empty-title' }, t('emptyTitle')),
              h('div', { className: 'dwc-empty-hint' }, t('emptyHint')),
            )
          : [
              h(
                'div',
                { className: 'dwc-tabs', role: 'tablist', 'aria-label': t('tabsLabel') },
                ...pages.map((page) =>
                  h(
                    'button',
                    {
                      key: page.key,
                      type: 'button',
                      role: 'tab',
                      className: 'dwc-tab',
                      'aria-selected': page.key === active ? 'true' : 'false',
                      onClick: () => select(page.key),
                    },
                    page.label,
                  ),
                ),
              ),
              h('div', { className: 'dwc-content', role: 'tabpanel' }, renderPage()),
            ],
      )
    }

    return {
      name: 'dsh-cockpit',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style')
          style.setAttribute('data-dsh-cockpit', '')
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'dsh-cockpit: styles')
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-cockpit: dictionaries')
        const t = ctx.locale.bind(NS)
        const pagesStore = createPageStore()
        const syncPages = () => pagesStore.set(readPages(ctx))

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 10, label: () => t('nav'), locale: NS },
            PanelIcon,
          ),
        )

        ctx.slots.inject('main', () =>
          ctx.slots.register(
            {
              name: 'main',
              key: PANEL_ID,
              locale: NS,
              children: { [PAGE_SLOT]: { kind: 'keyed', scope: 'root' } },
              inject: () => ({ t, pagesStore }),
            },
            ConsolePage,
          ),
        )

        ctx.effect(() => ctx.slots.subscribe(PAGE_SLOT, syncPages), 'dsh-cockpit: page entries')
        ctx.effect(() => ctx.locale.subscribe(syncPages), 'dsh-cockpit: page labels')
        syncPages()
      },
    }
  },
})
