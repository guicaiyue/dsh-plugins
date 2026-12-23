/**
 * dsh-harness 唯一的浏览器模块（挂在包根行 `name: dsh-harness` 上）。
 *
 * 顶层只做注册：导出模块身份（`name` / `inject`）与 Cordis 的 `apply`。
 * 所有初始化与副作用都在 `applyHarness` 里，并经 `ctx.effect` 清理（可重入，M0 V1）：
 *   - 各模块的非页面浏览器贡献（驾驶舱 / 左侧面板）由 `virtual:harness-client-modules`
 *     静态收进入口，按生成的 `MODULES` 顺序 `install(ctx)`；
 *   - 页面组件各在一个按需块（`client.<名字>.js`）里，由虚拟模块 `virtual:harness-client-pages`
 *     懒加载，入口本身不含任何页面代码或页面 DOM 标记；
 *   - 页面清单由根行匿名注册表 `GET /api/harness/registry` 的 `activeModules` 决定：
 *     模块行关掉 → 它的标签消失、块也不再被请求；根行关掉 → 入口整个卸载，再打开可重建。
 *
 * 实现分在 `src/client/entry/`：`pages.ts`（纯逻辑）、`page-host.tsx`（按需加载的页面宿主）、
 * `apply.ts`（初始化）、`types.ts`（类型面）。
 */
import { CLIENT_INJECT, MODULES } from '../generated/modules'
import { moduleClients } from 'virtual:harness-client-modules'
import { pageLoaders } from 'virtual:harness-client-pages'
import { applyHarness } from './entry/apply'
import type { HarnessClientContext } from './entry/types'

export const name = 'dsh-harness'

/** 浏览器端需要的 Cordis 服务（取自清单里各模块 client.inject 的并集）。 */
export const inject = CLIENT_INJECT

/** 挂载入口：先装各模块的浏览器贡献，再按注册表登记页面（全部可清理）。 */
export function apply(ctx: HarnessClientContext): void {
  applyHarness(ctx, { modules: MODULES, moduleClients, pageLoaders })
}
