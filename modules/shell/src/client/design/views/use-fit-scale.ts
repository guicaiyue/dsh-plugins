/**
 * 固定设计视口的等比缩放（缩略图与详情弹窗共用）。
 *
 * 把 `designWidth × designHeight` 的渲染结果按容器尺寸等比缩放到「完整可见」：
 * `scale = min(容器宽 / 设计宽, 容器高 / 设计高)`，可大于 1（左栏比设计视口大时放大）。
 * 结果写到容器元素的 CSS 自定义属性（默认 `--dsg-fit-scale`），容器尺寸变化由 ResizeObserver
 * 重算；jsdom 等没有布局的环境里 `clientWidth/Height` 为 0，跳过写入，CSS 兜底为 1。
 *
 * `active` 用于「容器元素晚一拍才出现」的场景（详情弹窗先显示加载态，演示就绪后才挂 iframe）。
 */
import { useEffect } from 'react'
import type { RefObject } from 'react'

export function useFitScale(
  ref: RefObject<HTMLElement | null>,
  designWidth: number,
  designHeight: number,
  variable = '--dsg-fit-scale',
  active = true,
): void {
  useEffect(() => {
    if (!active) return undefined
    const element = ref.current
    if (element === null) return undefined
    const apply = (): void => {
      const width = element.clientWidth
      const height = element.clientHeight
      if (width <= 0 || height <= 0) return
      const scale = Math.min(width / designWidth, height / designHeight)
      element.style.setProperty(variable, String(scale))
    }
    apply()
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(apply)
      observer.observe(element)
      return () => observer.disconnect()
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', apply)
      return () => window.removeEventListener('resize', apply)
    }
    return undefined
  }, [active, ref, designWidth, designHeight, variable])
}
