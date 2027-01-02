import { PageHost } from './page-host'
import type { HarnessClientContext, PageLoader } from './types'

interface SidebarScope {
  sidebarRightTabs: { register(definition: object): () => void }
  slots: {
    inject(name: string, setup: () => () => void): () => void
    register(options: object, body: (props: Record<string, unknown>) => React.ReactElement): () => void
  }
  layout: { selectPanel(key: string): void }
  effect(setup: () => () => void, label: string): unknown
}

// Right tabs are an optional host capability. Keep the studio usable without them.
export function attachArchitectureTab(ctx: HarnessClientContext & {
  inject?: (services: string[], setup: (scope: SidebarScope) => void) => { dispose(): void } | (() => void)
}, loader: PageLoader) {
  const id = 'dsh-harness/archify'
  const slot = 'sidebar.right.pane.tab'
  const t = ctx.locale?.bind?.('dsh-archify-projects')
  const title = () => t?.('rail.title') ?? '架构'
  const scope = ctx.inject?.(['sidebarRightTabs', 'slots', 'layout'], (child) => {
    child.effect(() => child.sidebarRightTabs.register({
      id, kind: 'harness-architecture', title,
      guide: [{ id: 'architecture', order: 35, title, description: () => t?.('rail.description') ?? '查看当前工作区的架构图' }],
    }), 'harness: architecture tab')
    function openStudio() {
      try {
        localStorage.setItem('dsh-cockpit:active', 'archify-projects')
      } catch {
        // Navigation still works when the browser disallows preference storage.
      }
      child.layout.selectPanel('cockpit')
    }
    child.effect(() => child.slots.inject(slot, () => child.slots.register({ name: slot, key: id },
      (props) => <PageHost loader={loader} exportName="ArchitectureRail" componentProps={{ ...props, openStudio }} />,
    )), 'harness: architecture body')
  })
  return typeof scope === 'function' ? scope : scope && (() => scope.dispose())
}
