/**
 * 侧栏入口的图标（搬自旧包 `packages/dsh-cockpit/client.js` 的 `PanelIcon`）。
 * 纯函数组件：无状态、无副作用，`size` 由 DSH 的侧栏按自己的尺寸传进来。
 */
export interface PanelIconProps {
  readonly size?: number | undefined
}

export function PanelIcon({ size = 18 }: PanelIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="5.5" y="7.5" width="25" height="21" rx="3.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M5.5 13.5h25" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 7.5v21" stroke="currentColor" strokeWidth="1.8" opacity="0.55" />
      <rect x="16.5" y="17" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.8" />
      <rect x="22.5" y="17" width="4.5" height="4.5" rx="1" fill="currentColor" opacity="0.45" />
      <rect x="16.5" y="23" width="10.5" height="2.2" rx="1.1" fill="currentColor" opacity="0.45" />
    </svg>
  )
}
