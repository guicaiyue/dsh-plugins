import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface SettingsGroupProps {
  title?: ReactNode
  description?: ReactNode
  children: ReactNode
  className?: string | undefined
}

/** 设置分组：标题 + 说明 + 若干 SettingsRow。 */
export function SettingsGroup({ title, description, children, className }: SettingsGroupProps) {
  return (
    <section className={cx('ds-settings-group', className)}>
      {title !== undefined && <h3 className="ds-settings-group__title">{title}</h3>}
      {description !== undefined && <p className="ds-settings-group__desc">{description}</p>}
      <div className="ds-settings-group__body">{children}</div>
    </section>
  )
}

export interface SettingsRowProps {
  label: ReactNode
  hint?: ReactNode
  /** 右侧控件（Switch/Select/Input/Button…）。 */
  children: ReactNode
  className?: string | undefined
}

/** 单条设置行：左侧标签 + 可选说明，右侧控件。用 kit 的 `.ds-setting-row`。 */
export function SettingsRow({ label, hint, children, className }: SettingsRowProps) {
  return (
    <div className={cx('ds-setting-row', 'ds-settings-row', className)}>
      <div className="ds-settings-row__main">
        <span className="ds-setting-row__label">{label}</span>
        {hint !== undefined && <span className="ds-settings-row__hint">{hint}</span>}
      </div>
      <div className="ds-settings-row__control">{children}</div>
    </div>
  )
}
