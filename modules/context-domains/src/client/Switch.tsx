/**
 * 开关原子（搬自旧包 `client.js` 的 `Switch`）：一个 `.ds-switch` 按钮。
 *
 * 为什么单独一个文件：用户级 / 插件级 / 预设级三种行都用它，且它只包一层 `button`
 * 的 role / aria / 事件语义 —— 页面与预设页共用，不重复写 `role="switch"` 那套。
 * 类名与旧包一致：`ds-switch ds-switch--sm` + `ds-switch__thumb`。
 */

import type { ReactElement } from 'react'

/** 开关的 props（旧包同形；`busy` 与 `disabled` 都置灰但语义分开）。 */
export interface SwitchProps {
  readonly checked: boolean
  readonly disabled?: boolean | undefined
  readonly busy?: boolean | undefined
  readonly label: string
  readonly onChange: (next: boolean) => void
}

/** 一行里的开关。点击只切状态，不冒泡到整行（行本身可能有 hover / 点击语义）。 */
export function Switch({ checked, disabled, busy, label, onChange }: SwitchProps): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      className="ds-switch ds-switch--sm"
      aria-checked={checked ? 'true' : 'false'}
      aria-label={label}
      title={label}
      disabled={disabled === true || busy === true}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onChange(!checked)
      }}
    >
      <span className="ds-switch__thumb" />
    </button>
  )
}
