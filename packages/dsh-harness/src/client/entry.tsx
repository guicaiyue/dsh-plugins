/**
 * dsh-harness 唯一的浏览器模块（挂在包根行 `name: dsh-harness` 上）。
 *
 * 它不注册自己的侧栏入口或主面板：页面只登记到驾驶舱的 `cockpit.page` 子插槽。
 * 关键约束（M0 V1 / V3）：
 *   - 根行是浏览器侧总开关；入口顶层只做 `__ModuleLoader__.load` 注册（由 tsdown 套壳），
 *     初始化与副作用全在 apply 里，并通过 ctx.effect 清理；
 *   - 浏览器端要知道各模块行开没开，只能问根行的匿名路由 `/api/harness/registry`；
 *     页面缓存不会自动更新，所以每次加载都重新取，且响应带 no-store；
 *   - 页面组件各在一个按需块里（`client.<名字>.js`），由虚拟模块动态 import，
 *     构建插件把它改写成 `require.async(...)`。
 */
import { useEffect, useState } from 'react'
import type { ComponentType } from 'react'
import { CLIENT_INJECT, MODULES, REGISTRY_PATH } from '../generated/modules'
import { moduleClients } from 'virtual:harness-client-modules'
import { pageLoaders } from 'virtual:harness-client-pages'

export const name = 'dsh-harness'

/** 浏览器端需要的 Cordis 服务（取自清单里各模块 client.inject 的并集）。 */
export const inject = CLIENT_INJECT

type PageComponent = ComponentType<Record<string, never>>
type PageLoader = () => Promise<Record<string, unknown>>

interface SlotRegisterOptions {
  readonly name: string
  readonly key: string
  readonly order: number
  readonly label: () => string
}

interface ClientContext {
  readonly slots: {
    inject: (slot: string, install: () => unknown) => unknown
    register: (options: SlotRegisterOptions, component: ComponentType) => unknown
  }
  effect: (fn: () => (() => void) | void, label?: string) => unknown
}

interface RegistryPayload {
  readonly activeModules?: unknown
}

/** 每个页面的占位/错误状态：块加载完成前显示加载中，失败时显示可读错误。 */
function PageHost({ loader, exportName }: { readonly loader: PageLoader; readonly exportName: string }) {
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

function readActiveModules(payload: RegistryPayload): Set<string> {
  const raw = payload.activeModules
  if (!Array.isArray(raw)) return new Set()
  return new Set(raw.filter((item): item is string => typeof item === 'string'))
}

export function apply(ctx: ClientContext): void {
  let disposed = false
  // 模块的非页面浏览器贡献（外壳模块的驾驶舱：侧栏入口 + `main` 面板 + 模块清单驱动的标签栏）。
  // 它先声明 `cockpit.page` 子插槽，下面登记的页面才有地方落；`ctx.slots.inject` 会等插槽出现。
  for (const module of MODULES) {
    const client = moduleClients[module.id]
    if (typeof client?.install === 'function') client.install(ctx)
  }
  ctx.effect(() => {
    const abort = new AbortController()
    fetch(REGISTRY_PATH, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal: abort.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`registry HTTP ${String(response.status)}`)
        return (await response.json()) as RegistryPayload
      })
      .then((payload) => {
        if (disposed) return
        const active = readActiveModules(payload)
        for (const module of MODULES) {
          if (!active.has(module.id)) continue
          for (const page of module.pages) {
            const loader = pageLoaders[`${module.id}:${page.key}`]
            if (loader === undefined) {
              console.warn(`[dsh-harness] 缺少按需块加载器：${module.id}:${page.key}`)
              continue
            }
            ctx.slots.inject(page.slot, () =>
              ctx.slots.register(
                {
                  name: page.slot,
                  key: page.key,
                  order: page.order,
                  label: () => page.label,
                },
                function HarnessPage() {
                  return <PageHost loader={loader} exportName={page.export} />
                },
              ),
            )
          }
        }
      })
      .catch((error: unknown) => {
        if (disposed) return
        if (error instanceof DOMException && error.name === 'AbortError') return
        console.warn(`[dsh-harness] 读取模块注册表失败：${error instanceof Error ? error.message : String(error)}`)
      })
    return () => {
      disposed = true
      abort.abort()
    }
  }, 'dsh-harness: page registration')
}
