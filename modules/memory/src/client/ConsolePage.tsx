/** Horon 工作台。各工具沿用清单中的独立页面块，首次打开时加载。 */
import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { Badge, Button, Drawer, IconButton, Loading, StatusAlert } from '@dsh-harness/ui-react'
import type { HoronKit, LocalState, StatusPayload, WorkspaceRuntime } from './kit/types.ts'
import { LocalStatus } from './kit/atoms.tsx'
import { Glyph } from './kit/icons.tsx'
import { Overview } from './Overview.tsx'

const views = [
  ['dsh-horon', 'workspaceOverview', 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
  ['horon-graph', 'workspaceGraph', 'M9 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M2 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M16 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M10 8l-4 7 M14 8l4 7 M8 18h8'],
  ['horon-dissection', 'workspaceDissection', 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M15 15l6 6 M7 10h6 M10 7v6'],
  ['horon-review', 'workspaceReview', 'M6 3h12v18H6z M9 8h6 M9 14l2 2 4-5'],
  ['horon-maintenance', 'workspaceMaintenance', 'M21 9a6 6 0 0 1-8 6l-6 6a3 3 0 0 1-4-4l6-6a6 6 0 0 1 7-8l-4 4 5 5 4-4z'],
  ['horon-settings', 'workspaceSettings', 'M3 6h4m4 0h10 M7 4h4v4H7z M3 17h10m4 0h4 M13 15h4v4h-4z'],
] as const
type View = typeof views[number][0]
type Destination = { view: View; id?: number | undefined }
type Navigate = (view: View, id?: number) => void

function initialDestination(): Destination {
  try {
    const stored = localStorage.getItem('dsh-cockpit:active')
    return { view: views.find(([key]) => key === stored)?.[0] ?? 'dsh-horon' }
  } catch {
    return { view: 'dsh-horon' }
  }
}

type RenderPage = (go: Navigate, runtime: WorkspaceRuntime, id?: number) => ReactElement
async function loadPage(view: Exclude<View, 'dsh-horon'>): Promise<RenderPage> {
  switch (view) {
    case 'horon-graph': {
      const { GraphPage } = await import('./GraphPage.tsx')
      return (go, _, id) => <GraphPage initialId={id} onInspect={node => go('horon-dissection', node)} />
    }
    case 'horon-dissection': {
      const { DissectionPage } = await import('./DissectionPage.tsx')
      return (go, _, id) => <DissectionPage initialId={id} onGraph={node => go('horon-graph', node)} />
    }
    case 'horon-review': {
      const { ReviewPage } = await import('./ReviewPage.tsx')
      return (_, _runtime, id) => <ReviewPage {...(id === undefined ? {} : { initialId: id })} />
    }
    case 'horon-maintenance': {
      const { MaintenancePage } = await import('./MaintenancePage.tsx')
      return (_, runtime) => <MaintenancePage runtime={runtime} />
    }
    case 'horon-settings': {
      const { SettingsPage } = await import('./SettingsPage.tsx')
      return (_, runtime) => <SettingsPage runtime={runtime} />
    }
  }
}

function Tool({ view, id, go, t, runtime }: Destination & { runtime: WorkspaceRuntime; go: Navigate; t: HoronKit['t'] }) {
  const [render, setRender] = useState<RenderPage>()
  const [error, setError] = useState<string>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (view === 'dsh-horon') return
    let active = true
    setError(undefined)
    void loadPage(view).then(page => {
      if (active) setRender(() => page)
    }).catch((err: unknown) => {
      if (active) setError(String(err))
    })
    return () => { active = false }
  }, [view, retry])
  if (error) return <>
    <StatusAlert tone="danger">{t('error', { message: error })}</StatusAlert>
    <Button onClick={() => setRetry(retry + 1)}>{t('graphRetry')}</Button>
  </>
  return render ? render(go, runtime, id) : <Loading>{t('workspaceLoading')}</Loading>
}

export function ConsolePage(): ReactElement {
  const kit = (globalThis as unknown as { __dshMemoryKit: HoronKit }).__dshMemoryKit
  if (!kit) throw new Error('[memory] __dshMemoryKit 缺失')
  const { t, api } = kit
  const [status, setStatus] = useState<StatusPayload>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [destination, setDestination] = useState(initialDestination)
  const [menu, setMenu] = useState(false)
  const [details, setDetails] = useState(false)
  const { view } = destination
  const go: Navigate = (next, id) => {
    setDestination({ view: next, id })
    setMenu(false)
    setDetails(false)
    try { localStorage.setItem('dsh-cockpit:active', next) } catch { /* private browsing */ }
  }

  useEffect(() => {
    if (busy) return
    let cancelled = false
    let reading = false
    const tick = async (): Promise<void> => {
      if (reading) return
      reading = true
      try {
        const payload = await api<StatusPayload>('/status')
        if (!cancelled) {
          setStatus(payload)
          setError(undefined)
        }
      } catch (caught) {
        if (!cancelled) setError((caught as Error).message)
      } finally {
        reading = false
      }
    }
    if (!status) void tick()
    const timer = setInterval(() => { void tick() }, 2000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [busy])

  const update = (local: LocalState): void => setStatus((current) => ({ ...(current ?? {}), local }))
  const prepare = async (): Promise<void> => {
    setBusy(true)
    try {
      const local = await api<LocalState>('/prepare', { method: 'POST', body: {} })
      update(local)
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const local = status?.local
  const missing = local?.available === false
  const failed = local?.state === 'failed'
  const ready = !missing && !failed && local?.ready === true
  const runtime = error ? 'workspaceUnknown' : missing ? 'workspaceMissing' : failed ? 'workspaceFailed'
    : ready ? 'localReadyShort' : local ? 'localPreparingShort' : 'workspaceLoading'
  const showRuntime = details || (view === 'dsh-horon' && !ready)
  const navigation = (
    <nav className="dshhw-workspace-nav" aria-label={t('workspaceNavLabel')}>
      {views.map(([key, label, icon]) => (
        <Button key={key} data-horon-view={key} className="dshhw-workspace-nav-item"
          aria-current={view === key ? 'page' : undefined} variant={view === key ? 'neutral' : 'ghost'}
          onClick={() => go(key)}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"><path d={icon} /></svg>
          {t(label)}
        </Button>
      ))}
    </nav>
  )
  return (
    <div className="dshhw-page dsh-ds" data-harness-page="memory:dsh-horon">
      <div className="dshhw-workspace">
        <header className="dshhw-workspace-header">
          <div className="dshhw-menu-trigger">
            <IconButton data-horon-menu="" label={t('workspaceMenu')} icon={<Glyph name="menu" />}
              aria-haspopup="dialog" aria-expanded={menu} onClick={() => setMenu(true)} />
          </div>
          <h3>{t('title')}</h3>
          <IconButton label={t(runtime) + ' · ' + t('workspaceRuntime')} aria-expanded={showRuntime}
            disabled={view === 'dsh-horon' && !ready} onClick={() => setDetails(!details)}
            icon={<Badge className="dshhw-workspace-status" tone={error || failed ? 'danger' : ready ? 'ok' : 'warn'}>
              <Glyph name={error || failed || missing ? 'warning' : ready ? 'check' : 'clock'} />
            </Badge>} />
        </header>
        {menu && <Drawer open side="left" width="sm" title={t('workspaceNavLabel')} closeLabel={t('graphDetailClose')} onClose={() => setMenu(false)}>{navigation}</Drawer>}
        <div className="dshhw-workspace-body">
          <aside className="dshhw-rail">{navigation}</aside>
          <main key={view} className="dshhw-workspace-main">
            {error && <StatusAlert tone="danger">{t('error', { message: error })}</StatusAlert>}
            {showRuntime && <div className="dshhw-runtime">
              {!error && <LocalStatus local={local} t={t} />}
              {view !== 'horon-settings' && <Button size="sm" loading={busy} disabled={busy} onClick={() => void prepare()}>{t('localPrepare')}</Button>}
            </div>}
            {view === 'dsh-horon'
              ? ready && <Overview kit={kit} go={go} />
              : <Tool {...destination} go={go} t={t} runtime={{ status, update }} />}
          </main>
        </div>
      </div>
    </div>
  )
}
