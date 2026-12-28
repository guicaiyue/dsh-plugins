/** Browser entry for context-domains. Its cockpit pages are registered from module.json. */
import type { ComponentType } from 'react'
import { SkillDock } from './SkillDock.tsx'
import { CONTEXT_DOMAINS_KIT, publishKit } from './kit/index.ts'
import { installStyles } from './styles.ts'

/** `ctx.slots.register` 的选项（本模块用到的会话头插槽子集）。 */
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

/** 模块浏览器贡献安装器：样式与会话头插槽（页面由模块清单懒加载）。 */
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
