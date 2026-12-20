/**
 * 客户端入口。
 *
 * 产物里的 `exports.apply` / `exports.inject` 就是 `window.__ModuleLoader__` 要的
 * Cordis 插件面；`load({ id, factory })` 的壳由 tsdown 的 banner/footer 生成
 * （见 tsdown.config.ts），这里只管导出。
 *
 * 页面只登记到 `dsh-cockpit` 的 `cockpit.page` 子插槽；本插件不再
 * 注册自己的 `sidebar.panellist` / `main`，统一由驾驶舱管理入口。
 */

import { StudioPage } from './page.js'
import { DICT, LOCALE_NS } from './locale.js'
import { installStyles } from './styles.js'

/** 面板 id：侧栏入口与主面板共用的唯一标识。 */
export const PANEL_ID = 'archify-projects'

/** 需要客户端服务：插槽注册表 + 文案目录。 */
export const inject = ['slots', 'locale']

/** 绑好的 `t`。 */
export type Translate = (key: string, vars?: Record<string, string | number>) => string

/** 客户端需要的最小 ctx 面。 */
export interface ClientCtx {
  readonly slots: {
    inject: (owner: string, install: () => unknown) => void
    register: (options: Record<string, unknown>, component: unknown) => unknown
  }
  readonly locale: {
    register: (ns: string, dict: Record<string, Record<string, string>>) => () => void
    bind: (ns: string) => Translate
  }
  effect: (fn: () => (() => void) | void, label?: string) => unknown
}

/** 插件入口。 */
export function apply(ctx: ClientCtx): void {
  // 文案目录必须先注册：侧栏 label 在 slot 注册时求值一次，
  // 目录还没挂上时 t() 会退回返回原始 key，界面上就出现 "panel.title"。
  ctx.effect(() => ctx.locale.register(LOCALE_NS, DICT), 'dsh-archify-projects: dictionaries')
  const t = ctx.locale.bind(LOCALE_NS)

  // 组件里要拿 t，但 slot 的 props 由框架决定。
  // 在 apply 里包一层得到稳定身份，不在渲染期新建组件类型。
  const Page = (): ReturnType<typeof StudioPage> => <StudioPage t={t} />

  // 页面只登记到驾驶舱；驾驶舱未安装时子插槽不存在，这个注入保持休眠。
  ctx.slots.inject('cockpit.page', () =>
    ctx.slots.register(
      {
        name: 'cockpit.page',
        key: PANEL_ID,
        order: 16,
        label: () => t('panel.title'),
        locale: LOCALE_NS,
      },
      Page,
    ),
  )

  // 样式随插件生命周期装卸，HMR 重挂不会叠标签。
  ctx.effect(installStyles, 'dsh-archify-projects: styles')
}
