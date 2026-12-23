/**
 * 外壳模块的浏览器贡献入口。
 *
 * 约定（M2 装配链）：`modules/<id>/src/client/install.ts` 导出 `install(ctx)`，
 * 构建期由 `packages/dsh-harness/tsdown.client.config.mjs` 的虚拟模块
 * `virtual:harness-client-modules` 收进唯一浏览器入口 `dist/client.js`；
 * `packages/dsh-harness/src/client/entry.tsx` 在 `apply` 里按生成的 `MODULES` 顺序调用
 * 各模块的 `install(ctx)`。
 *
 * 为什么不是「页面」：清单的 `pages` 每项都会拆成一个按需块（`client.<名字>.js`），
 * 而驾驶舱是页面容器（它自己声明 `cockpit.page` 子插槽并登记侧栏入口），不是页；
 * 它必须随入口一起加载。
 *
 * 外壳模块的浏览器贡献目前就是驾驶舱（`src/client/cockpit/`）；SH3 的左侧面板接进来时
 * 在这里再装一份即可。
 */
import { installCockpit } from './cockpit/install.ts'
import type { CockpitCtx } from './cockpit/install.ts'

export type ShellClientCtx = CockpitCtx

/** 外壳模块的浏览器安装器：装驾驶舱（侧栏入口 + `main` 面板 + 模块清单驱动的标签栏）。 */
export function install(ctx: ShellClientCtx): void {
  installCockpit(ctx)
}
