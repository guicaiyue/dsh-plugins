/**
 * dsh-harness/leftpanel —— 外壳模块的左侧面板宿主行（旧包 `@xirizhi/dsh-leftpanel` 的宿主半边）。
 *
 * 一行一件事：把 `/api/left-panel/state` 注册进 DSH 的认证栅栏（`auth: 'required'`），
 * 让浏览器半边读写 `$DSH_HOME/left-panel.json`。状态机、归一化与原子写都在
 * `leftpanel-state.ts`；这里只是 Loader 行的形状（`name` / `inject` / `apply`）。
 *
 * 单独一行（而不是并进 `harness-shell`）：旧包本来就是一个可以单独开关的插件，
 * 行 id `harness-leftpanel` 让用户能只关左栏收纳而不关外壳的其它东西。
 */
import { applyLeftpanel, type LeftpanelHostCtx } from './leftpanel-state.ts'

/** Loader 行 id（`cordis.patch.yml` 里的 `id:`；用户单行开关用它）。 */
export const name = 'harness-leftpanel'

/** 需要 webServer 才能注册路由。 */
export const inject = ['webServer']

/** 行入口：注册状态路由，返回是否注册成功（失败只 warn，不抛）。 */
export function apply(ctx: LeftpanelHostCtx): boolean {
  return applyLeftpanel(ctx)
}
