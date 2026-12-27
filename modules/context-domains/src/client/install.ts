/**
 * 环境调控模块的浏览器贡献入口（约定 `modules/<id>/src/client/install.ts` 导出 `install(ctx)`）。
 *
 * 搬自旧包 `packages/dsh-context-domains/client.js` 的 `apply(ctx)`，两处改动：
 *   1. **两个驾驶舱页面不再在这里登记**：合包后页面清单来自模块清单（`module.json` 的
 *      `pages` —— key `context-domains` / `context-domains-presets`，标签「技能」/「技能预设」，
 *      order 35 / 36），由 `dsh-harness` 的浏览器入口按活跃模块登记进 `cockpit.page`，
 *      并按需加载各页自己的块（`client.SkillsPage.js` / `client.SkillPresetManagerPage.js`）。
 *      入口里因此不含任何页面代码（`bundle.test.mjs` 守这条）。
 *   2. **样式与插槽登记都挂 `ctx.effect`**：入口可重入（M0 V1）—— 根行关掉时宿主清理上下文，
 *      样式标签、两处插槽登记一起摘掉，再打开重建。
 *
 * 这里只装三件模块自己的东西（标识与 order 对旧包冻结）：
 *   1. 样式（`<style data-plugin="context-domains" data-plugin-css="context-domains/plugin.css">`）；
 *   2. `conversation.hero.options` / id `context-domains.skill-preset` / order 20 —— 新会话 hero
 *      行的「技能预设」下拉（选后写 `session → preset`）；
 *   3. `conversation.session.header.utilities` / id `context-domains.skill-dock` / order -20 ——
 *      会话头右侧的项目技能弹窗（会话面板折叠按钮是 -10，这里再往前一格）。
 */

import type { ComponentType } from 'react'
import { SkillDock } from './SkillDock.tsx'
import { SkillPresetHeroOption } from './SkillPresetHeroOption.tsx'
import { CONTEXT_DOMAINS_KIT, publishKit } from './kit/index.ts'
import { installStyles } from './styles.ts'

/** `ctx.slots.register` 的选项（本模块用到的子集：hero / 会话头两处都按 id 认）。 */
export interface ContextDomainsSlotOptions {
  readonly name: string
  readonly id: string
  readonly order: number
}

/** DSH 的 `slots` 服务在本模块用到的子集。 */
export interface ContextDomainsSlots {
  inject(owner: string, install: () => unknown): unknown
  register(options: ContextDomainsSlotOptions, component: ComponentType<never>): unknown
}

/** 模块浏览器入口收到的 ctx（`dsh-harness` 入口的结构子集）。 */
export interface ContextDomainsClientCtx {
  readonly slots: ContextDomainsSlots
  effect(fn: () => (() => void) | void, label?: string): unknown
  inject?(services: string[], install: (scope: AgentClientServices) => void): unknown
}

interface AgentClientServices {
  readonly uiWorkspace?: { openSession(target: string | { childSessionId: string; parentSessionId: string; mode: 'unknown' }): void }
  readonly workspaces?: { list: { getSnapshot(): { items: readonly { workspaceId: string; title: string }[] } } }
  effect(fn: () => (() => void) | void, label?: string): unknown
}

/** 插槽登记返回的释放句柄（`slots.inject` 的返回值原样挂到 effect 清理上）。 */
function asCleanup(value: unknown): () => void {
  return typeof value === 'function' ? (value as () => void) : () => {}
}

/** 模块浏览器贡献安装器：样式 + 两个会话插槽（页面由模块清单懒加载）。 */
export function install(ctx: ContextDomainsClientCtx): void {
  ctx.effect(() => installStyles(), 'context-domains: styles')
  let workspace: AgentClientServices['uiWorkspace']
  let workspaces: AgentClientServices['workspaces']
  ctx.inject?.(['uiWorkspace'], (scope) => {
    scope.effect(() => {
      workspace = scope.uiWorkspace
      return () => { workspace = undefined }
    }, 'context-domains: session navigation')
  })
  ctx.inject?.(['workspaces'], (scope) => {
    scope.effect(() => {
      workspaces = scope.workspaces
      return () => { workspaces = undefined }
    }, 'context-domains: workspace options')
  })
  // 套件（请求 / 口径 / 阅读弹层）随入口发布，两个页面块在运行时从这里取（见 `kit/index.ts`）
  ctx.effect(() => {
    publishKit({
      ...CONTEXT_DOMAINS_KIT,
      openSession(id, parentSessionId) {
        if (!workspace) return false
        workspace.openSession(parentSessionId ? { childSessionId: id, parentSessionId, mode: 'unknown' } : id)
        return true
      },
      workspaces: () => workspaces?.list.getSnapshot().items ?? [],
      agentPageMemory: {},
    })
    return () => publishKit(null)
  }, 'context-domains: kit')
  // 新会话 hero 行：技能预设下拉（只限制 skill；选了之后写 session → preset）
  ctx.effect(
    () =>
      asCleanup(
        ctx.slots.inject('conversation.hero.options', () =>
          ctx.slots.register(
            { name: 'conversation.hero.options', id: 'context-domains.skill-preset', order: 20 },
            SkillPresetHeroOption as unknown as ComponentType<never>,
          ),
        ),
      ),
    'context-domains: hero skill preset option',
  )
  // 会话头右侧：项目技能弹窗（列表 + token 估算 + 阅读）
  ctx.effect(
    () =>
      asCleanup(
        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register(
            { name: 'conversation.session.header.utilities', id: 'context-domains.skill-dock', order: -20 },
            SkillDock as unknown as ComponentType<never>,
          ),
        ),
      ),
    'context-domains: session header skill dock',
  )
}
