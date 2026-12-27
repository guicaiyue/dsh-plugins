/**
 * 外观主题选择器：设置 → 通用 的外观主题行与设计系统页页头**共用同一个组件、同一份状态**。
 *
 * 组件只在浏览器入口里实例化一次；设计系统页的按需块通过 `globalThis` 上的桥取到这个
 * 组件函数（见 `constants.ts` 的 THEME_BRIDGE_KEY），所以两边看到的是同一份 `useSyncExternalStore`
 * 订阅与同一个 `selectDesign`。设置项由宿主槽位传 `t`；没有 `t` 时（设计页）用文档语言兜底。
 */
import { useSyncExternalStore } from 'react'
import { DESIGN_META } from '@dsh-harness/ui/theme'
import type { Translate } from './messages.ts'
import { createThemeTranslator } from './messages.ts'
import { getThemeSnapshot, selectDesign, subscribeTheme } from './state.ts'
import type { ThemeSelectorVariant } from './constants.ts'

export interface DesignThemeSelectorProps {
  readonly variant?: ThemeSelectorVariant
  readonly t?: Translate | undefined
}

/** 设置项与设计页共用的主题选择卡片（三张设计卡 + 当前主题状态行）。 */
export function DesignThemeSelector({ variant = 'settings', t }: DesignThemeSelectorProps) {
  const snapshot = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getThemeSnapshot)
  const translate = t ?? createThemeTranslator()
  const hostText = snapshot.host === 'connected' ? translate('hostFollow') : translate('pluginOnly')
  const modeText = snapshot.colorScheme === 'dark' ? translate('dark') : translate('light')
  const status = translate('statusLine', {
    name: snapshot.designName,
    mode: modeText,
    host: hostText,
  })

  return (
    <div className="dsh-ds">
      <div className="dsg-set-row" data-dsh-theme-row={variant}>
        <div className="dsg-set-head">
          <div className="dsg-set-title">{translate('themeRowTitle')}</div>
          <div className="dsg-set-desc">{translate('themeRowDesc')}</div>
        </div>
        <div className="dsg-set-cards" role="radiogroup" aria-label={translate('themeRowTitle')}>
          {DESIGN_META.designs.map((design) => {
            const selected = design.id === snapshot.design
            const swatch = snapshot.colorScheme === 'dark' ? design.swatch.dark : design.swatch.light
            return (
              <button
                key={design.id}
                type="button"
                role="radio"
                aria-checked={selected ? 'true' : 'false'}
                className={`dsg-set-card${selected ? ' is-selected' : ''}`}
                data-design-id={design.id}
                onClick={() => {
                  selectDesign(design.id)
                }}
              >
                <span
                  className="dsg-set-swatch"
                  aria-hidden="true"
                  style={{
                    background: `linear-gradient(135deg, ${swatch[0]} 0 58%, ${swatch[2]} 58% 100%)`,
                    borderColor: swatch[1],
                  }}
                />
                <span className="dsg-set-card-main">
                  <span className="dsg-set-card-name">{design.name}</span>
                  <span className="dsg-set-card-desc">{design.desc}</span>
                </span>
                {selected ? (
                  <span className="dsg-set-check" aria-hidden="true">
                    ✓
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
        <div
          className={`dsg-set-status${snapshot.error ? ' is-error' : ''}`}
          role={snapshot.error ? 'alert' : 'status'}
          aria-live="polite"
        >
          {snapshot.error ? translate('applyFailed') : status}
        </div>
      </div>
    </div>
  )
}

/** 设置 → 通用里的外观主题行（宿主槽位传入 `t`）。 */
export interface ThemeSettingsRowProps {
  readonly t?: Translate | undefined
}

export function ThemeSettingsRow({ t }: ThemeSettingsRowProps) {
  return <DesignThemeSelector variant="settings" t={t} />
}
