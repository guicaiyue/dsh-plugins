/**
 * 一页的宿主组件：按需拉取页面块，再渲染导出组件。
 *
 * 块加载完成前显示加载中，失败时显示可读错误（不白屏）——与 K6 的占位同形
 * （`data-harness-page-loading` / `data-harness-page-error`；bundle.test 允许入口带这两个
 * 占位标记，页面 DOM 标记只许在各自块里）。
 */
import { useEffect, useState } from 'react'
import type { ComponentType } from 'react'
import type { PageLoader } from './types'

// 宿主重启时脚本请求可能短暂中断。只重试传输错误，不重放模块初始化或导出错误。
const retryDelays = [500, 1500, 3000, 5000]
const scriptFailure = /client-modules: bundle script .+ failed to load$/

type PageComponent = ComponentType<Record<string, unknown>>

export interface PageHostProps {
  readonly loader: PageLoader
  readonly exportName: string
  readonly componentProps?: Record<string, unknown>
}

export function PageHost({ loader, exportName, componentProps }: PageHostProps) {
  const [state, setState] = useState<{ Component: PageComponent | null; error: string | null }>({
    Component: null,
    error: null,
  })

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function load(index: number) {
      try {
        const module = await loader()
        if (cancelled) return
        const candidate = module[exportName]
        if (typeof candidate !== 'function') {
          throw new Error(`页面模块缺少导出 ${exportName}`)
        }
        setState({ Component: candidate as PageComponent, error: null })
      } catch (error) {
        if (cancelled) return
        const message = error instanceof Error ? error.message : String(error)
        const delay = retryDelays[index]
        if (delay !== undefined && scriptFailure.test(message)) {
          timer = setTimeout(() => void load(index + 1), delay)
          return
        }
        setState({ Component: null, error: message })
      }
    }
    void load(0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [loader, exportName])

  if (state.error !== null) {
    return (
      <div data-harness-page-error="">
        页面加载失败：{state.error}
        {scriptFailure.test(state.error) && <p>已重试 4 次，请在连接恢复后刷新页面。</p>}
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
  return <Component {...componentProps} />
}
