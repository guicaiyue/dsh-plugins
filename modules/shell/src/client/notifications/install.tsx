import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { CockpitCtx } from '../cockpit/install.ts'
import type { LeftpanelClientCtx, LayoutService } from '../leftpanel/types.ts'
import { storeActive } from '../cockpit/pages.ts'
import { createInbox, lifetime, type InboxStore } from './store.ts'
import { notificationCss } from './styles.ts'

const bridge = Symbol.for('dsh-harness.notifications')
const bell = 'M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M10 21q2 2 4 0'
const plane = 'M21 3 3 10l8 3 3 8 7-18ZM11 13 21 3'
function glyph(path: string) {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
}

function relative(at: number) {
  const min = Math.floor((Date.now() - at) / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  return min < 1440 ? `${Math.floor(min / 60)} 小时前` : `${Math.floor(min / 1440)} 天前`
}

function Tray({ store, openCenter }: { store: InboxStore; openCenter: () => void }) {
  const { rows } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [open, setOpen] = useState(false)
  const trayId = useId()
  const unread = rows.filter(row => !row.read).length
  return <div className="dsh-ds hn-dock">
    <button type="button" className="ds-icon-btn ds-icon-btn--sm" title="通知" aria-label={`通知（${unread} 条未读）`}
      aria-haspopup="dialog" aria-expanded={open} popoverTarget={trayId}>
      {glyph(bell)}
      {!!unread && <span className="hn-counter" key={unread}>{unread > 99 ? '99+' : unread}</span>}
    </button>
    <dialog id={trayId} popover="auto" className="hn-tray" aria-label="通知"
      onToggle={event => setOpen(event.newState === 'open')}>
      <header><strong>通知</strong>
        <button type="button" className="ds-btn ds-btn--ghost ds-btn--sm" disabled={!unread} onClick={() => store.mark()}>全部已读</button>
        <button type="button" className="ds-icon-btn ds-icon-btn--sm" aria-label="关闭通知" popoverTarget={trayId} popoverTargetAction="hide">×</button>
      </header>
      <div className="hn-messages">
        {!rows.length && <p>暂无通知</p>}
        {open && rows.map(row => <div className="hn-line" key={row.id}>
          <button type="button" className="hn-message" aria-disabled={row.read}
          aria-label={`${store.title(row)}，${row.read ? '已读' : '未读'}`} onClick={() => !row.read && store.mark(row.id)}>
          <span className="hn-stamp">{glyph(row.read ? 'm5 12 4 4 10-10' : plane)}</span>
          <span>{store.title(row)}</span><time title={new Date(row.at).toLocaleString()}>{relative(row.at)}</time><i />
          </button>
          {row.diagram && <button type="button" className="ds-btn ds-btn--ghost ds-btn--sm" popoverTarget={trayId} popoverTargetAction="hide" onClick={() => store.jump(row)}>跳转</button>}
        </div>)}
      </div>
      <footer>共 {rows.length} 条 · {unread} 条未读
        <button type="button" className="ds-btn ds-btn--ghost ds-btn--sm" popoverTarget={trayId} popoverTargetAction="hide" onClick={openCenter}>通知中心 ↗</button>
      </footer>
    </dialog>
  </div>
}

function Toasts({ store }: { store: InboxStore }) {
  const { active } = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const stack = useRef<HTMLDivElement>(null)
  const latest = active[0]?.id
  useEffect(() => { if (stack.current) stack.current.scrollTop = 0 }, [latest])
  return <div ref={stack} className="dsh-ds hn-toasts" aria-live="polite" aria-label="右下角短提醒">
    {active.map(row => <div key={row.id} className="hn-toast hn-line">
      <button type="button" className="hn-body" onClick={() => store.mark(row.id)}>
      <span className="hn-stamp">{glyph(plane)}</span>
      <span><strong>{store.title(row)}</strong><small>点击标为已读</small></span>
      {!row.diagram && <time>{new Date(row.at).toLocaleTimeString()}</time>}
      </button>
      {row.diagram && <button type="button" className="ds-btn ds-btn--sm" onClick={() => store.jump(row)}>跳转</button>}
      <i style={{ animationDuration: `${lifetime}ms` }} />
    </div>)}
  </div>
}

export function installNotifications(ctx: CockpitCtx & Pick<LeftpanelClientCtx, 'layout' | 'get'>) {
  ctx.effect(() => {
    const store = createInbox(({ projectId, diagramId }) => {
      Reflect.set(globalThis, Symbol.for('dsh-harness.archify.target'), { projectId, diagramId })
      openPage('archify-projects')
      window.dispatchEvent(new Event('archify:open'))
    })
    Reflect.set(globalThis, bridge, store)
    const style = document.createElement('style')
    style.textContent = notificationCss
    document.head.appendChild(style)
    function openPage(key: string) {
      storeActive(key)
      window.dispatchEvent(new window.CustomEvent('dsh-cockpit:select', { detail: key }))
      const layout = ctx.layout ?? ctx.get?.('layout') as LayoutService | undefined
      layout?.selectPanel?.('cockpit')
    }
    const header = 'conversation.session.header.utilities'
    const dock = ctx.slots.inject(header, () => ctx.slots.register(
      { name: header, id: 'harness-shell.notifications', order: -19 }, () => <Tray store={store} openCenter={() => openPage('notification-center')} />))
    const overlay = ctx.slots.inject('shell.overlay', () => ctx.slots.register(
      { name: 'shell.overlay', id: 'harness-shell.notification-toasts' }, () => <Toasts store={store} />))
    return () => {
      if (typeof overlay === 'function') overlay()
      if (typeof dock === 'function') dock()
      style.remove()
      store.dispose()
      if (Reflect.get(globalThis, bridge) === store) Reflect.deleteProperty(globalThis, bridge)
    }
  }, 'harness-shell: notifications')
}
