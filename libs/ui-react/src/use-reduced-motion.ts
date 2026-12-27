import { useEffect, useState } from 'react'
import { prefersReducedMotion, subscribeReducedMotion } from './behavior/motion.ts'

/** React 侧读取/订阅 prefers-reduced-motion；组件用它决定是否跳过平滑滚动等 JS 动效。 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => prefersReducedMotion())
  useEffect(() => subscribeReducedMotion(setReduced), [])
  return reduced
}
