/** prefers-reduced-motion 的 JS 侧判据；样式侧由 kit 的 reduced-motion 规则兜底。 */

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export interface MediaQueryLike {
  matches: boolean
  addEventListener?: (type: 'change', listener: (event: { matches: boolean }) => void) => void
  removeEventListener?: (type: 'change', listener: (event: { matches: boolean }) => void) => void
}

/** 只依赖 matchMedia 的最小视图（真实 window 与测试替身都能传）。 */
export interface MotionView {
  matchMedia(query: string): MediaQueryLike
}

/** 读取当前是否要求减少动效；无 window/matchMedia（SSR、纯 DOM 测试）时按 false。 */
export function prefersReducedMotion(view?: MotionView | null): boolean {
  const target = view ?? (typeof window === 'undefined' ? null : window)
  if (target === null || typeof target.matchMedia !== 'function') return false
  return target.matchMedia(REDUCED_MOTION_QUERY).matches === true
}

/** 订阅系统「减少动效」偏好的变化，返回退订函数。 */
export function subscribeReducedMotion(listener: (reduced: boolean) => void, view?: MotionView | null): () => void {
  const target = view ?? (typeof window === 'undefined' ? null : window)
  if (target === null || typeof target.matchMedia !== 'function') return () => {}
  const query = target.matchMedia(REDUCED_MOTION_QUERY)
  const onChange = (event: { matches: boolean }): void => listener(event.matches === true)
  query.addEventListener?.('change', onChange)
  return () => query.removeEventListener?.('change', onChange)
}

/** 给定设计时长，按用户偏好折算成实际时长（减少动效时 0）。 */
export function motionDurationMs(durationMs: number, view?: MotionView | null): number {
  return prefersReducedMotion(view) ? 0 : durationMs
}
