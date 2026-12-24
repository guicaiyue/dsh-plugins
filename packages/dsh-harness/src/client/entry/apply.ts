/**
 * 唯一浏览器入口的初始化（从 `entry.tsx` 拆出来，入口只做注册）。
 *
 * 做两件事（全部可清理，M0 V1 的可重入要求）：
 *   1. 按 `MODULES` 顺序调用各模块的非页面浏览器贡献 `install(ctx)`（驾驶舱先声明
 *      `cockpit.page` 子插槽与侧栏入口，左侧面板在这里挂载）；
 *   2. 读根行匿名注册表 `GET /api/harness/registry`，把**活跃模块**的页面登记进
 *      `cockpit.page`；每个页面只登记一个 `PageHost`，真正的页面代码在它自己的按需块里
 *      （`virtual:harness-client-pages` 的 `require.async`），首屏不请求任何页面块。
 *
 * 关行消失：注册表说某个模块不活跃 → 不登记它的页面，标签栏（驾驶舱双来源里的注册表半边）
 * 也就没有它，块自然不会被请求；根行不是活跃行 → 一页都不登记。
 *
 * 同 key 冲突（E3 收敛，取代 SH4 的「插槽优先」）：`cockpit.page` 是 keyed 插槽，第三方
 * 插件可能先登记了同 key 的页面（例如旧的 `design-system`）。注册表是唯一真源，所以入口
 * **照常登记**模块页面，并给它一个比槽默认 `priority: 0` 更低的优先级
 * （`PAGE_REPLACES_SLOT_PRIORITY`）——keyed 槽同 key 的多个条目按优先级升序、最低者渲染，
 * 于是渲染出来的是注册表页；旧槽页被遮蔽（忽略），入口记一条含 key 的 warn。槽里**其它**
 * key 的扩展页不受影响，照常显示。每个页面的登记各自 try/catch，单页失败只 warn、继续登记。
 *
 * 可重入：页面的登记发生在 fetch 的异步回调里，所以这里自己记下每个 `slots.inject` 的
 * 释放句柄，并在 effect 清理时（abort + `alive=false` + 逐个 dispose）摘干净；再 `apply`
 * 一次就是全新的一套登记，不会重复注入。
 */
import { createElement } from 'react'
import { PageHost } from './page-host'
import { createPageLabeler } from './labels'
import { pageLoaderKey, readActiveModules, readRootActive, selectPages } from './pages'
import type { HarnessClientContext, HarnessClientModuleLike, HarnessModuleLike, PageLoader } from './types'

/** 根行注册的匿名只读注册表路由（与 `src/generated/modules.ts` 的 `REGISTRY_PATH` 一致）。 */
export const REGISTRY_PATH = '/api/harness/registry'

export interface HarnessApplyDeps {
  readonly modules: readonly HarnessModuleLike[]
  readonly moduleClients: Readonly<Record<string, HarnessClientModuleLike | undefined>>
  readonly pageLoaders: Readonly<Record<string, PageLoader | undefined>>
}

/**
 * 注册表页在 keyed `cockpit.page` 槽里的优先级：**低于**槽默认的 0。
 *
 * DSH keyed 槽的语义（`@deepseek-ai/dsh-client-ui-slots` `SlotCore.register`）：同 key 的条目
 * 以不同 priority 共存、按升序排列，**最低的存活条目渲染**；同 priority 再注册会抛「已占用」。
 * 所以更低的优先级 = 注册表页赢，旧槽页被遮蔽但不影响槽里其它 key 的扩展页。
 */
export const PAGE_REPLACES_SLOT_PRIORITY = -1

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function warn(ctx: HarnessClientContext, message: string): void {
  try {
    ctx.logger?.warn?.(`[dsh-harness] ${message}`)
  } catch {
    // 日志失败不该影响入口。
  }
  console.warn(`[dsh-harness] ${message}`)
}

/** 装各模块的非页面浏览器贡献（驾驶舱先声明 `cockpit.page`，左侧面板在这里挂载）。 */
export function installModuleClients(ctx: HarnessClientContext, deps: HarnessApplyDeps): void {
  for (const module of deps.modules) {
    const client = deps.moduleClients[module.id]
    if (typeof client?.install !== 'function') continue
    try {
      client.install(ctx)
    } catch (error) {
      warn(ctx, `模块 ${module.id} 的浏览器贡献安装失败：${describe(error)}`)
    }
  }
}

/** `cockpit.page` 槽里是否已经有同 key 的登记（兼容扩展先到）；读不到就当作没有。 */
function slotHasKey(ctx: HarnessClientContext, slot: string, key: string): boolean {
  try {
    const entries = ctx.slots.entriesOfSlot?.(slot) ?? []
    return entries.some(
      (entry) => (entry as { options?: { key?: unknown } } | null | undefined)?.options?.key === key,
    )
  } catch {
    return false
  }
}

/**
 * 把活跃模块的页面登记进各自的插槽（每页一个按需块），返回释放句柄。
 * 每页各自 try/catch：同 key 已有兼容扩展登记 → 以更低 priority 覆盖并 warn（不跳过）；
 * 登记抛错 → warn 后继续下一页。
 */
export type PageLabeler = (page: { readonly key: string; readonly label: string }) => string

export function registerPages(
  ctx: HarnessClientContext,
  deps: HarnessApplyDeps,
  activeModules: Iterable<string>,
  labelPage: PageLabeler,
): Array<() => void> {
  const disposers: Array<() => void> = []
  for (const page of selectPages(deps.modules, activeModules)) {
    const name = pageLoaderKey(page.moduleId, page.key)
    const loader = deps.pageLoaders[name]
    if (loader === undefined) {
      warn(ctx, `缺少按需块加载器：${name}`)
      continue
    }
    const shadowed = slotHasKey(ctx, page.slot, page.key)
    try {
      const dispose = ctx.slots.inject(page.slot, () => {
        try {
          if (shadowed) {
            // 注册表优先：同 key 的槽页被遮蔽（含 key 与来源），渲染仍用注册表页。
            warn(
              ctx,
              `页面 ${name} 与 cockpit.page 槽里已有的同 key 登记冲突（key=${page.key}）：按注册表优先覆盖，槽页被忽略`,
            )
          }
          return ctx.slots.register(
            {
              name: page.slot,
              key: page.key,
              order: page.order,
              priority: PAGE_REPLACES_SLOT_PRIORITY,
              label: () => labelPage(page),
            },
            function HarnessPage() {
              return createElement(PageHost, { loader, exportName: page.export })
            },
          )
        } catch (error) {
          // 槽的登记（例如并发的同 key 占用）失败只影响这一页，不中断其余页面。
          warn(ctx, `登记页面 ${name} 失败：${describe(error)}`)
          return undefined
        }
      })
      if (typeof dispose === 'function') disposers.push(dispose as () => void)
    } catch (error) {
      warn(ctx, `登记页面 ${name} 失败：${describe(error)}`)
    }
  }
  return disposers
}

/** 入口的初始化：装模块贡献 + 读注册表登记页面。所有副作用都在 `ctx.effect` 里。 */
export function applyHarness(ctx: HarnessClientContext, deps: HarnessApplyDeps): void {
  installModuleClients(ctx, deps)
  // 驾驶舱（installCockpit）已把页面标题字典注册进 `dsh-harness:pages`；这里绑定同一个
  // 命名空间，让登记进 `cockpit.page` 的标签 thunk 随当前语言取值。
  const labelPage = createPageLabeler(ctx)

  ctx.effect(() => {
    let alive = true
    const abort = typeof AbortController === 'function' ? new AbortController() : undefined
    const disposers: Array<() => void> = []

    const release = (): void => {
      for (const dispose of disposers.splice(0).reverse()) {
        try {
          dispose()
        } catch {
          // 一个释放失败不挡后面的释放。
        }
      }
    }

    const doFetch = typeof fetch === 'function' ? fetch : undefined
    if (doFetch === undefined) {
      warn(ctx, '浏览器环境没有 fetch：页面无法按模块行状态登记')
      return release
    }

    doFetch(REGISTRY_PATH, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      ...(abort === undefined ? {} : { signal: abort.signal }),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`registry HTTP ${String(response.status)}`)
        return (await response.json()) as unknown
      })
      .then((payload) => {
        if (!alive) return
        if (!readRootActive(payload)) {
          warn(ctx, '根行不是活跃行：不登记任何页面')
          return
        }
        try {
          disposers.push(...registerPages(ctx, deps, readActiveModules(payload), labelPage))
        } catch (error) {
          if (alive) warn(ctx, `登记页面失败：${describe(error)}`)
        }
      })
      .catch((error: unknown) => {
        if (!alive) return
        if (error instanceof DOMException && error.name === 'AbortError') return
        warn(ctx, `读取模块注册表失败：${describe(error)}`)
      })

    return () => {
      alive = false
      abort?.abort()
      release()
    }
  }, 'dsh-harness: page registration')
}
