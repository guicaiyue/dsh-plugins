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
 * 两份贡献都在这里装（SH4 收口）：驾驶舱（`src/client/cockpit/`，页面容器 + 侧栏入口 +
 * 标签栏）与左侧面板（`src/client/leftpanel/`，集合行 / 折叠 / 设置页）。左侧面板的
 * `mountLeftpanel(ctx)` 由这里**调一次**，返回句柄的 `dispose()` 挂到 `ctx.effect` 上：
 * 根行关掉时上下文销毁会把样式、插槽登记、注入的行与卡片一起摘掉，再打开时重建。
 *
 * 为什么不由入口直接 import 左侧面板：`type:app` 不许静态 import `modules/*`（边界规则），
 * 入口只能走 `virtual:harness-client-modules` 这条构建期通道调用各模块的 `install(ctx)`。
 */
import { installCockpit } from './cockpit/install.ts'
import { installNotifications } from './notifications/install.tsx'
import type { CockpitCtx } from './cockpit/install.ts'
import { mountLeftpanel } from './leftpanel/index.ts'
import type { LeftpanelClientCtx } from './leftpanel/index.ts'
import { installTheme } from './theme/install.ts'
import type { ThemeInstallCtx } from './theme/install.ts'

export type ShellClientCtx = CockpitCtx & LeftpanelClientCtx & ThemeInstallCtx

/**
 * 外壳模块的浏览器安装器：全局主题（DSG1）→ 驾驶舱（侧栏入口 + `main` 面板 + 双来源标签栏）
 * → 左侧面板。主题先装：根入口一启动就有基础样式（直接进业务页也拿到设计），
 * 设置 → 通用的「外观主题」项与设计系统页页头共用同一份状态。
 */
export function install(ctx: ShellClientCtx): void {
  installTheme(ctx)
  installCockpit(ctx)
  installNotifications(ctx)
  ctx.effect(
    () => {
      const handle = mountLeftpanel(ctx)
      return () => {
        handle.dispose()
      }
    },
    'harness-shell: left panel mount',
  )
}
