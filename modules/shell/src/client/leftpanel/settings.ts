/**
 * 设置页的「左栏菜单」section（旧包 `LeftPanelSection` + `Switch` + 两个图标）。
 *
 * 用 `React.createElement` 而不是 JSX：这份文件要能被 `node --test` 直接跑（Node 只
 * 剥类型、不转 JSX），而视觉结果由 `mod-shell:verify` 的组件测试与隔离 DSH 实测守。
 *
 * 页面形状与旧包一致：面板表在上且不变，集合模式只在它顶上多一行（一个开关，不是
 * 独立小节）；失效记录、固定控件、说明依次在后。
 *
 * DSG6 阶段 4（migrate-shell）：重复皮肤改用共享 kit 的类名（`ds-switch` 替
 * `lp-switch/lp-knob`、`ds-btn` 替 `.lp-act` 的按钮外观、`ds-badge` 替 `.lp-state`、
 * `ds-card` 替 `.lp-panel` / `.lp-note`、`ds-alert` 替 `.lp-err` 的提示条、`ds-empty`
 * 替 `.lp-empty`）。入口块不能 import `@dsh-harness/ui-react`，所以这些是手写的原生
 * 元素 + kit 类名，结构照组件源码（Button / Switch / Badge / Card / StatusAlert /
 * EmptyState）。本模块自己的类名（`.lp-root` / `.lp-row` / `.lp-h1` …）都保留，
 * 布局与排版仍归 `styles.ts`。
 */
import type { LeftpanelActions, LeftpanelView, Translate } from './types.ts'

/** 组件用到的 React 面（注入进来，测试可以给桩）。 */
export interface ReactLike {
  createElement: (type: any, props?: Record<string, unknown> | null, ...children: any[]) => any
  useMemo: <T>(factory: () => T, deps: readonly unknown[]) => T
  useSyncExternalStore: <T>(subscribe: (onChange: () => void) => () => void, getSnapshot: () => T) => T
}

/** 只列、不给开关的固定座位（侧栏外壳自己的控件）。 */
const FIXED: readonly { key: string; labelKey: string; seat: string }[] = [
  { key: 'new-session', labelKey: 'fixedNewSession', seat: 'sidebar / New Session' },
  { key: 'workspaces', labelKey: 'fixedWorkspaces', seat: 'sidebar.workspaces' },
  { key: 'settings', labelKey: 'fixedSettings', seat: 'sidebar.settings' },
  { key: 'footer', labelKey: 'fixedFooter', seat: 'sidebar.footer.action' },
  { key: 'brand', labelKey: 'fixedBrand', seat: 'sidebar.brand.mark / .name' },
]

export interface SettingsProps {
  readonly t?: Translate
}

/**
 * 造设置页 section 组件。
 *
 * `t` 由插槽的 locale 座位传进来（`locale: NS`）；没传时用控制器自己的兜底译者
 * （`@dsh-harness/kernel/browser` 的 createTranslator），页面不会因为缺一条文案白屏。
 */
export function createSettingsSection(
  react: ReactLike,
  view: LeftpanelView,
  actions: LeftpanelActions,
  fallbackTranslate: Translate,
): (props?: SettingsProps) => unknown {
  const h = react.createElement

  function Switch(props: { checked: boolean; label: string; onToggle: () => void }): unknown {
    return h(
      'button',
      {
        type: 'button',
        role: 'switch',
        className: 'ds-switch',
        'data-state': props.checked ? 'checked' : 'unchecked',
        'aria-checked': props.checked ? 'true' : 'false',
        'aria-label': props.label,
        title: props.label,
        onClick: props.onToggle,
      },
      h('span', { className: 'ds-switch__thumb', 'aria-hidden': 'true' }),
    )
  }

  function icon(size: number, children: unknown[]): unknown {
    return h(
      'svg',
      {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        focusable: 'false',
        'aria-hidden': 'true',
        className: 'lp-ico',
      },
      ...children,
    )
  }

  /** 集合字形，与注入侧栏的行一致。 */
  function CollectionIcon(props: { size?: number }): unknown {
    const size = typeof props.size === 'number' && props.size > 0 ? props.size : 16
    return icon(size, [
      h('rect', { key: 'a', x: 1.8, y: 2.2, width: 12.4, height: 3.2, rx: 1.3, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('rect', { key: 'b', x: 1.8, y: 6.6, width: 12.4, height: 3.2, rx: 1.3, stroke: 'currentColor', strokeWidth: 1.3, opacity: 0.62 }),
      h('rect', { key: 'c', x: 1.8, y: 11, width: 12.4, height: 3.2, rx: 1.3, stroke: 'currentColor', strokeWidth: 1.3, opacity: 0.34 }),
    ])
  }

  /** 左栏字形：一个带行的侧栏面板。 */
  function MenuIcon(props: { size?: number }): unknown {
    const size = typeof props.size === 'number' && props.size > 0 ? props.size : 16
    return icon(size, [
      h('rect', { key: 'a', x: 1.6, y: 2.2, width: 12.8, height: 11.6, rx: 2.2, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('path', { key: 'b', d: 'M6.2 2.6v10.8', stroke: 'currentColor', strokeWidth: 1.3 }),
      h('path', { key: 'c', d: 'M3.5 5.4h1.3M3.5 7.9h1.3M3.5 10.4h1.3', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', opacity: 0.75 }),
      h('path', { key: 'd', d: 'M8.5 5.6h3.6M8.5 8h3.6', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
    ])
  }

  return function LeftPanelSection(props?: SettingsProps): unknown {
    const tFn: Translate = typeof props?.t === 'function' ? props.t : fallbackTranslate
    const current = react.useSyncExternalStore(view.subscribe, view.getSnapshot)

    const hiddenSet = react.useMemo(() => new Set(current.hidden), [current.hidden])
    const panelIds = react.useMemo(() => new Set(current.panels.map((panel) => panel.id)), [current.panels])
    const hiddenCount = current.panels.filter((panel) => hiddenSet.has(panel.id)).length
    const stale = current.hidden.filter((id) => !panelIds.has(id))

    const rows = current.panels.map((panel) => {
      const isHidden = hiddenSet.has(panel.id)
      return h(
        'div',
        {
          key: panel.id,
          className: 'lp-row',
          'data-hidden': isHidden ? 'true' : 'false',
        },
        h('span', { className: 'lp-glyph', 'aria-hidden': 'true' }, h(MenuIcon, { size: 15 })),
        h(
          'span',
          { className: 'lp-main' },
          h('span', { className: 'lp-name' }, panel.label),
          h('span', { className: 'lp-sub' }, panel.id),
        ),
        h(
          'span',
          {
            className: isHidden ? 'lp-state ds-badge ds-badge--warn' : 'lp-state ds-badge',
            'data-tone': isHidden ? 'hidden' : 'shown',
          },
          isHidden ? tFn('hiddenTag') : tFn('shownTag'),
        ),
        h(Switch, {
          checked: !isHidden,
          label: `${panel.label} — ${isHidden ? tFn('hiddenTag') : tFn('shownTag')}`,
          onToggle: () => actions.toggle(panel.id),
        }),
      )
    })

    return h(
      'div',
      { className: 'lp-root dsh-ds' },
      h(
        'div',
        { className: 'lp-head' },
        h(
          'div',
          { className: 'lp-head-main' },
          h('h1', { className: 'lp-h1' }, tFn('title')),
          h('p', { className: 'lp-lede' }, tFn('lede')),
          h(
            'div',
            { className: 'lp-meta' },
            h('span', null, tFn('count', { n: current.panels.length, m: hiddenCount })),
            stale.length > 0 ? h('span', { className: 'lp-sep', 'aria-hidden': 'true' }) : null,
            stale.length > 0 ? h('span', null, `${tFn('staleTitle')}: ${String(stale.length)}`) : null,
          ),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'lp-act ds-btn ds-btn--sm ds-btn--neutral',
            disabled: hiddenCount === 0 && stale.length === 0,
            onClick: actions.resetAll,
          },
          tFn('reset'),
        ),
      ),

      current.error === null
        ? null
        : h(
            'div',
            { className: 'lp-err ds-alert ds-alert--danger', role: 'alert' },
            h(
              'div',
              { className: 'ds-alert__body' },
              h('div', { className: 'ds-alert__text' }, current.error === 'save' ? tFn('errorSave') : tFn('errorLoad')),
            ),
          ),

      // 页面保持原来的形状：面板表先出现且不变，集合模式只在它顶上多一行 —— 一个开关，
      // 不是独立的小节。
      h(
        'section',
        { className: 'lp-section', 'data-section': 'panels' },
        h(
          'div',
          { className: 'lp-section-head' },
          h('h2', { className: 'lp-h2' }, tFn('panelsTitle')),
          h('span', { className: 'lp-hint' }, tFn('panelsHint')),
        ),
        h(
          'div',
          { className: 'lp-panel ds-card' },
          h(
            'div',
            { className: 'lp-row', 'data-row': 'collection', title: tFn('collectionHint') },
            h('span', { className: 'lp-glyph', 'aria-hidden': 'true' }, h(CollectionIcon, { size: 15 })),
            h(
              'span',
              { className: 'lp-main' },
              h('span', { className: 'lp-name' }, tFn('collectionName')),
              h('span', { className: 'lp-sub' }, tFn('collectionSub')),
            ),
            h(
              'span',
              {
                className: current.collection.enabled ? 'lp-state ds-badge' : 'lp-state ds-badge ds-badge--warn',
                'data-tone': current.collection.enabled ? 'shown' : 'hidden',
              },
              current.collection.enabled ? tFn('collectionOn') : tFn('collectionOff'),
            ),
            h(Switch, {
              checked: current.collection.enabled,
              label: `${tFn('collectionName')} — ${current.collection.enabled ? tFn('collectionOn') : tFn('collectionOff')}`,
              onToggle: actions.toggleCollection,
            }),
          ),
          rows.length === 0
            ? h('div', { className: 'lp-empty ds-empty' }, h('p', { className: 'ds-empty__text' }, tFn('empty')))
            : rows,
        ),
      ),

      stale.length > 0
        ? h(
            'section',
            { className: 'lp-section', 'data-section': 'stale' },
            h(
              'div',
              { className: 'lp-section-head' },
              h('h2', { className: 'lp-h2' }, tFn('staleTitle')),
              h('span', { className: 'lp-hint' }, tFn('staleHint')),
              h(
                'button',
                { type: 'button', className: 'lp-act ds-btn ds-btn--sm ds-btn--neutral', onClick: actions.clearStale },
                tFn('staleClear'),
              ),
            ),
            h(
              'div',
              { className: 'lp-panel ds-card' },
              stale.map((id) =>
                h(
                  'div',
                  { key: id, className: 'lp-row', 'data-hidden': 'true' },
                  h('span', { className: 'lp-glyph', 'aria-hidden': 'true' }, h(MenuIcon, { size: 15 })),
                  h(
                    'span',
                    { className: 'lp-main' },
                    h('span', { className: 'lp-name' }, id),
                    h('span', { className: 'lp-sub' }, id),
                  ),
                ),
              ),
            ),
          )
        : null,

      h(
        'section',
        { className: 'lp-section', 'data-section': 'fixed' },
        h(
          'div',
          { className: 'lp-section-head' },
          h('h2', { className: 'lp-h2' }, tFn('fixedTitle')),
          h('span', { className: 'lp-hint' }, tFn('fixedHint')),
        ),
        h(
          'div',
          { className: 'lp-panel ds-card' },
          FIXED.map((item) =>
            h(
              'div',
              { key: item.key, className: 'lp-row' },
              h('span', { className: 'lp-glyph', 'aria-hidden': 'true' }, h(MenuIcon, { size: 15 })),
              h(
                'span',
                { className: 'lp-main' },
                h('span', { className: 'lp-name' }, tFn(item.labelKey)),
                h('span', { className: 'lp-sub' }, item.seat),
              ),
              h('span', { className: 'lp-state ds-badge' }, tFn('shownTag')),
            ),
          ),
        ),
      ),

      h(
        'div',
        { className: 'lp-note ds-card' },
        h('b', { className: 'lp-note-title' }, tFn('helpTitle')),
        h('span', { className: 'lp-note-body' }, tFn('helpBody')),
      ),
    )
  }
}
