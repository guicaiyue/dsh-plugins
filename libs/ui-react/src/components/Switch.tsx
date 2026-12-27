import { useId } from 'react'
import type { ReactNode } from 'react'
import { cx } from '../cx.ts'

export interface SwitchProps {
  checked: boolean
  /** 请求的新状态（即时生效语义）。 */
  onChange: (next: boolean) => void
  /** 可访问名称（必填）；开关本身没有可见文字时用。 */
  label: string
  size?: 'sm' | 'md'
  /** tone="ok" 用成功绿表示「开着就在生效」的开关。 */
  tone?: 'default' | 'ok'
  disabled?: boolean
  /** 提交中：禁用点击并 aria-busy。 */
  busy?: boolean
  describedBy?: string | undefined
  title?: string | undefined
  className?: string | undefined
  id?: string | undefined
  /** 开关旁的可见说明（可选；label 仍是 aria 名称）。 */
  children?: ReactNode
}

/**
 * 即时生效的开关（role="switch"）。需要「提交表单才生效」的语义请用 Checkbox。
 * 行为对齐宿主 Switch：点击/空格请求 onChange(!checked)；busy 时不接受变更。
 */
export function Switch({
  checked,
  onChange,
  label,
  size = 'md',
  tone = 'default',
  disabled = false,
  busy = false,
  describedBy,
  title,
  className,
  id,
  children,
}: SwitchProps) {
  const autoId = useId()
  const buttonId = id ?? autoId
  const blocked = disabled || busy
  const button = (
    <button
      type="button"
      id={buttonId}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      aria-busy={busy ? true : undefined}
      aria-disabled={blocked ? true : undefined}
      disabled={blocked}
      title={title}
      className={cx(
        'ds-switch',
        size === 'sm' && 'ds-switch--sm',
        tone === 'ok' && 'ds-switch--ok',
        checked && 'is-checked',
        blocked && 'is-disabled',
        className,
      )}
      data-state={checked ? 'checked' : 'unchecked'}
      onClick={() => onChange(!checked)}
    >
      <span className="ds-switch__thumb" aria-hidden="true" />
    </button>
  )
  if (children === undefined) return button
  return (
    <label className="ds-switch-field" htmlFor={buttonId}>
      {button}
      <span className="ds-switch-field__label">{children}</span>
    </label>
  )
}
