/**
 * 一页的宿主组件：登记进 `cockpit.page` 的组件只负责「按需拉一次块，再渲染导出组件」。
 *
 * 块加载完成前显示加载中，失败时显示可读错误（不白屏）——与 K6 的占位同形
 * （`data-harness-page-loading` / `data-harness-page-error`；bundle.test 允许入口带这两个
 * 占位标记，页面 DOM 标记只许在各自块里）。
 */
import { useEffect, useState } from 'react'
import type { ComponentType } from 'react'
import type { PageLoader } from './types'

type PageComponent = ComponentType<Record<string, never>>

export interface PageHostProps {
  readonly loader: PageLoader
  readonly exportName: string
}

export function PageHost({ loader, exportName }: PageHostProps) {
  const [state, setState] = useState<{ Component: PageComponent | null; error: string | null }>({
    Component: null,
    error: null,
  })

  useEffect(() => {
    let cancelled = false
    loader()
      .then((module) => {
        if (cancelled) return
        const candidate = module[exportName]
        if (typeof candidate !== 'function') {
          throw new Error(`页面模块缺少导出 ${exportName}`)
        }
        setState({ Component: candidate as PageComponent, error: null })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setState({ Component: null, error: error instanceof Error ? error.message : String(error) })
      })
    return () => {
      cancelled = true
    }
  }, [loader, exportName])

  if (state.error !== null) {
    return (
      <div data-harness-page-error="">
        页面加载失败：{state.error}
      </div>
    )
  }
  if (state.Component === null) {
    return (
      <div data-harness-page-loading="">
        正在加载页面…
      </div>
    )
  }
  const Component = state.Component
  return <Component />
}
