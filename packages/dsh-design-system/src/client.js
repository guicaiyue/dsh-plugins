/**
 * dsh-design-system — browser half.
 *
 * 把 cosyee 的设计系统（规范 + 三套设计 + 组件样式）带进 DSH：
 *   1. 注入 .dsh-ds 作用域的 token 与 .ds-* 组件样式，并把宿主 --dsw-alias-* 映射到本设计系统；
 *   2. 向 dsh-cockpit 的 cockpit.page 注册「设计系统」页面：颜色 / 阶梯 / 组件 / 设计四段陈列；
 *   3. 主题切换卡片注册在 DSH 设置 → 通用 → 外观主题；选择写 html[data-ds-design] 并叠加宿主 token 层，整站换装。
 *
 * 设计数据与 CSS 由 scripts/build.mjs 从 design/ 与 spec/ 生成，不要手改生成后的 client/client.js。
 */

window.__ModuleLoader__.load({
  id: 'dsh-design-system',
  factory(require) {
    'use strict'

    const React = require('react')
    const h = React.createElement
    const NS = 'designSystem'
    const DESIGN_KEY = 'dsh-design-system:design'

    const DESIGN_CSS = "__DESIGN_CSS__"
    const META = "__DESIGN_META__"
    const GALLERY = "__GALLERY_HTML__"
    const HOST_TOKENS = "__HOST_TOKENS__"

    const zh = {
      nav: '设计系统',
      title: '设计系统',
      lede: '规范定「有什么」，设计定「长什么样」。在 DSH 设置 → 通用 → 外观主题 里切换三套设计；页面加 .dsh-ds 后自动继承。',
      themeRowTitle: '外观主题',
      themeRowDesc: '直接选择一套主题',
      currentTheme: '当前主题',
      followMode: '深浅色跟随 DSH 主题',
      dark: '深色',
      light: '浅色',
      tokens: '颜色、阶梯与组件都来自 design/ui-spec.json 与 design/designs/*.json；改 JSON 后跑 spec gen 与 build。',
    }

    const en = {
      nav: 'Design system',
      title: 'Design system',
      lede: 'The spec says what exists; a design says what it looks like. Switch the three designs in DSH Settings → General → Appearance theme; pages with .dsh-ds inherit it.',
      themeRowTitle: 'Appearance theme',
      themeRowDesc: 'Pick a theme directly',
      currentTheme: 'Current theme',
      followMode: 'Light / dark follows the DSH theme',
      dark: 'Dark',
      light: 'Light',
      tokens: 'Colors, scales and components come from design/ui-spec.json and design/designs/*.json; run spec gen and build after editing them.',
    }

    const GALLERY_CSS = `
.dsg-root{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--bg);color:var(--text);font:13px/1.55 var(--font-sans);}
.dsg-head{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;padding:24px 28px 20px;border-bottom:1px solid var(--border);background:var(--bg-elev);flex:none;flex-wrap:wrap;}
.dsg-head-main{min-width:0;}
.dsg-title{margin:0;font-size:var(--fs-xl);font-weight:650;letter-spacing:-.025em;line-height:1.15;color:var(--text);}
.dsg-lede{margin:8px 0 0;max-width:680px;font-size:var(--fs-xs);line-height:1.6;color:var(--text-2);}
.dsg-switch{display:flex;align-items:center;gap:8px;flex:none;padding:6px 10px;border:1px solid var(--border);border-radius:var(--r-pill);background:var(--bg);}
.dsg-switch-label{font-size:11px;color:var(--text-3);}
.dsg-mode{font-size:var(--fs-2xs);font-weight:500;color:var(--text-2);white-space:nowrap;}
.dsg-body{flex:1;min-height:0;overflow:auto;padding:28px 28px 48px;}
.dsg-body>div{max-width:1080px;margin:0 auto;}
.dsg-sec{margin:0 0 40px;}
.dsg-sec>h2{margin:0 0 6px;font-size:var(--fs-md);font-weight:650;letter-spacing:-.01em;color:var(--text);}
.dsg-sec>h3{margin:0 0 8px;font-size:13px;font-weight:600;color:var(--text);}
.dsg-sec>p{margin:0 0 16px;font-size:var(--fs-xs);color:var(--text-2);}
.dsg-sws{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px;}
.dsg-sw{display:flex;align-items:center;gap:8px;min-width:0;padding:6px 8px;border:1px solid var(--border);border-radius:var(--r-sm);font-size:11px;color:var(--text-2);}
.dsg-sw i{flex:none;width:22px;height:22px;border-radius:var(--r-xs);border:1px solid var(--border);}
.dsg-sw b{color:var(--text);font-weight:500;font-size:11px;white-space:nowrap;}
.dsg-sw span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.dsg-steps{display:flex;flex-wrap:wrap;gap:10px;}
.dsg-step{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-width:64px;padding:6px 8px;border:1px dashed var(--border);border-radius:var(--r-sm);font-size:11px;color:var(--text-3);}
.dsg-step b{color:var(--text-2);font-weight:500;font-size:10.5px;white-space:nowrap;}
.dsg-radius{display:block;width:36px;height:20px;background:var(--bg-elev);border:1px solid var(--border-strong);}
.dsg-space{display:block;background:var(--accent);border-radius:2px;}
.dsg-ctl{display:block;width:56px;background:var(--bg-hover);border:1px solid var(--border);border-radius:var(--r-sm);}
.dsg-comp{margin:0 0 20px;padding:16px;border:1px solid var(--border);border-radius:var(--r-md);background:var(--bg-elev);box-shadow:0 1px 2px color-mix(in srgb,var(--text) 4%,transparent);}
.dsg-comp>h3{margin:0 0 10px;font-size:12.5px;font-weight:600;color:var(--text);display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;}
.dsg-comp>h3 code{font:11px/1.4 var(--font-mono,ui-monospace,monospace);color:var(--text-3);}
.dsg-comp>h3 span{font-weight:400;font-size:11px;color:var(--text-3);}
.dsg-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;}
.dsg-cell{min-width:0;padding:8px;border:1px dashed var(--border);border-radius:var(--r-sm);overflow:hidden;}
.dsg-label{margin-bottom:6px;font-size:10.5px;color:var(--text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsg-demo{min-width:0;}
.dsg-themes{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;}
.dsg-theme{min-width:0;border:1px solid var(--border);border-radius:var(--r-lg);padding:12px;background:var(--bg-elev);color:var(--text);}
.dsg-theme-head{display:flex;align-items:baseline;gap:8px;margin-bottom:10px;}
.dsg-theme-head b{font-size:13px;color:var(--text);}
.dsg-theme-head span{font-size:11px;color:var(--text-3);}
.dsg-theme-body{display:flex;flex-wrap:wrap;align-items:center;gap:8px;}
.dsg-theme-body .ds-card{width:100%;margin-top:4px;}
.dsg-set-row{container:dsg-set/inline-size;display:flex;flex-direction:column;gap:8px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2);}
.dsg-set-head{display:flex;flex-direction:column;gap:2px;}
.dsg-set-title{font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);}
.dsg-set-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);}
.dsg-set-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;}
@container dsg-set (max-width:359px){.dsg-set-cards{grid-template-columns:minmax(0,1fr);}}
.dsg-set-card{position:relative;box-sizing:border-box;min-width:0;display:flex;align-items:center;gap:10px;padding:10px 24px 10px 12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);font:inherit;font-size:13px;line-height:18px;color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer;}
@media (hover:hover){.dsg-set-card:hover:not(.is-selected){background:var(--dsw-alias-interactive-bg-hover);}}
.dsg-set-card.is-selected{border-color:var(--dsw-alias-appearance-selected-border);background:var(--dsw-alias-appearance-selected-fill);}
.dsg-set-swatch{flex:none;width:36px;height:36px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);box-sizing:border-box;}
.dsg-set-card-main{min-width:0;display:flex;flex-direction:column;gap:2px;}
.dsg-set-card-name{font-size:13px;line-height:18px;font-weight:500;}
.dsg-set-card-desc{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsg-set-check{position:absolute;top:8px;right:8px;width:16px;height:16px;border-radius:999px;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-primary-foreground);font-size:11px;line-height:16px;text-align:center;}
@media (max-width:640px){.dsg-head{align-items:flex-start;padding:20px 18px 16px;gap:16px}.dsg-switch{max-width:100%;overflow:hidden}.dsg-mode{overflow:hidden;text-overflow:ellipsis}.dsg-body{padding:20px 18px 36px}.dsg-sec{margin-bottom:32px}}
`

    function readDesignId() {
      try {
        const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem(DESIGN_KEY)
        if (stored && META.designs.some((d) => d.id === stored)) return stored
      } catch {
        // Sandboxed page: fall back to the default design.
      }
      return META.active
    }

    let hostApply = null
    let hostDispose = null
    let currentDesign = null
    const designListeners = new Set()

    function getDesign() {
      return currentDesign || readDesignId()
    }

    function subscribeDesign(listener) {
      designListeners.add(listener)
      return () => designListeners.delete(listener)
    }

    function setDesign(id) {
      if (!META.designs.some((d) => d.id === id)) return
      currentDesign = id
      applyDesign(id)
      if (typeof hostApply === 'function') hostApply(id)
      for (const listener of designListeners) listener()
    }

    function useDesign() {
      const [design, setDesignState] = React.useState(getDesign)
      React.useEffect(() => {
        setDesignState(getDesign())
        return subscribeDesign(() => setDesignState(getDesign()))
      }, [])
      return design
    }

    function applyDesign(id) {
      if (typeof document === 'undefined') return
      document.documentElement.dataset.dsDesign = id
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(DESIGN_KEY, id)
      } catch {
        // Private mode: the attribute still applies for this mount.
      }
    }

    function useDarkMode() {
      const [dark, setDark] = React.useState(() => Boolean(document.body?.hasAttribute('data-ds-dark-theme')))
      React.useEffect(() => {
        if (typeof MutationObserver === 'undefined') return undefined
        const observer = new MutationObserver(() => setDark(Boolean(document.body?.hasAttribute('data-ds-dark-theme'))))
        observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
        return () => observer.disconnect()
      }, [])
      return dark
    }

    function DesignPage(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const design = useDesign()
      const dark = useDarkMode()
      const designName = (id) => {
        const found = META.designs.find((d) => d.id === id)
        return found ? found.name : id
      }

      return h(
        'div',
        { className: 'dsh-ds dsg-root', 'data-dsh-design-system': '' },
        h(
          'header',
          { className: 'dsg-head' },
          h(
            'div',
            { className: 'dsg-head-main' },
            h('h1', { className: 'dsg-title' }, t('title')),
            h('p', { className: 'dsg-lede' }, t('lede')),
          ),
          h(
            'div',
            { className: 'dsg-switch' },
            h('span', { className: 'dsg-mode' }, `${t('currentTheme')}：${designName(design)} · ${dark ? t('dark') : t('light')} · ${t('followMode')}`),
          ),
        ),
        h('div', { className: 'dsg-body' }, h('div', { dangerouslySetInnerHTML: { __html: GALLERY } })),
      )
    }

    function ThemeRow(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const design = useDesign()
      const dark = useDarkMode()
      const mode = dark ? 'dark' : 'light'
      return h(
        'div',
        { className: 'dsg-set-row' },
        h(
          'div',
          { className: 'dsg-set-head' },
          h('div', { className: 'dsg-set-title' }, t('themeRowTitle')),
          h('div', { className: 'dsg-set-desc' }, t('themeRowDesc')),
        ),
        h(
          'div',
          { className: 'dsg-set-cards', role: 'radiogroup', 'aria-label': t('themeRowTitle') },
          ...META.designs.map((d) => {
            const sw = (d.swatch && d.swatch[mode]) || ['#ffffff', '#ffffff', '#000000']
            const selected = d.id === design
            return h(
              'button',
              {
                key: d.id,
                type: 'button',
                className: 'dsg-set-card' + (selected ? ' is-selected' : ''),
                role: 'radio',
                'aria-checked': selected ? 'true' : 'false',
                onClick: () => setDesign(d.id),
              },
              h('span', {
                className: 'dsg-set-swatch',
                'aria-hidden': 'true',
                style: {
                  background: `linear-gradient(135deg, ${sw[0]} 0 58%, ${sw[2]} 58% 100%)`,
                  borderColor: sw[1],
                },
              }),
              h(
                'span',
                { className: 'dsg-set-card-main' },
                h('span', { className: 'dsg-set-card-name' }, d.name),
                h('span', { className: 'dsg-set-card-desc' }, d.desc),
              ),
              selected ? h('span', { className: 'dsg-set-check', 'aria-hidden': 'true' }, '✓') : null,
            )
          }),
        ),
      )
    }

    function installStyles() {
      const style = document.createElement('style')
      style.setAttribute('data-dsh-design-system', '')
      style.textContent = `${DESIGN_CSS}\n${GALLERY_CSS}`
      document.head.appendChild(style)
      return () => style.remove()
    }

    return {
      name: 'dsh-design-system',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(installStyles, 'dsh-design-system: styles')
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-design-system: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.effect(() => {
          applyDesign(readDesignId())
        }, 'dsh-design-system: initial design')
        ctx.inject(['theme'], (scope) => {
          hostApply = (id) => {
            if (hostDispose) {
              hostDispose()
              hostDispose = null
            }
            hostDispose = scope.theme.overrideTokens('dsh-design-system', HOST_TOKENS[id] ?? HOST_TOKENS[META.active])
          }
          ctx.effect(() => {
            const id = getDesign()
            currentDesign = id
            applyDesign(id)
            hostApply(id)
            return () => {
              if (hostDispose) {
                hostDispose()
                hostDispose = null
              }
              hostApply = null
            }
          }, 'dsh-design-system: host tokens')
        }, 'dsh-design-system: theme')

        ctx.slots.inject('settings.general.item', () =>
          ctx.slots.register(
            { name: 'settings.general.item', id: 'dsh-design-theme', order: 9, locale: NS, inject: () => ({}) },
            ThemeRow,
          ),
        )

        ctx.slots.inject('cockpit.page', () =>
          ctx.slots.register(
            { name: 'cockpit.page', key: 'design-system', order: 5, label: () => t('nav'), locale: NS, inject: () => ({ t }) },
            DesignPage,
          ),
        )
      },
    }
  },
})
