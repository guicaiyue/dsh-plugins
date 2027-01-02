import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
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
  const tray = useRef<HTMLDialogElement>(null)
  const unread = rows.filter(row => !row.read).length
  return <div className="dsh-ds hn-dock">
    <button type="button" className="ds-icon-btn ds-icon-btn--sm" title="通知" aria-label={`通知（${unread} 条未读）`}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => { tray.current?.showModal(); setOpen(true) }}>
      {glyph(bell)}
      {!!unread && <span className="hn-counter" key={unread}>{unread > 99 ? '99+' : unread}</span>}
    </button>
    <dialog ref={tray} className="hn-tray" aria-label="通知" onClose={() => setOpen(false)}
      onClick={event => { if (event.target === event.currentTarget) tray.current?.close() }}>
      <header><strong>通知</strong>
        <button type="button" className="ds-btn ds-btn--ghost ds-btn--sm" disabled={!unread} onClick={() => store.mark()}>全部已读</button>
        <button type="button" className="ds-icon-btn ds-icon-btn--sm" aria-label="关闭通知" onClick={() => tray.current?.close()}>×</button>
      </header>
      <div className="hn-messages">
        {!rows.length && <p>暂无通知</p>}
        {open && rows.map(row => <button key={row.id} type="button" className="hn-message" aria-disabled={row.read}
          aria-label={`测试通知 ${row.id}，${row.read ? '已读' : '未读'}`} onClick={() => !row.read && store.mark(row.id)}>
          <span className="hn-stamp">{glyph(row.read ? 'm5 12 4 4 10-10' : plane)}</span>
          <span>测试通知 #{row.id}</span><time title={new Date(row.at).toLocaleString()}>{relative(row.at)}</time><i />
        </button>)}
      </div>
      <footer>共 {rows.length} 条 · {unread} 条未读
        <button type="button" className="ds-btn ds-btn--ghost ds-btn--sm" onClick={() => { tray.current?.close(); openCenter() }}>通知中心 ↗</button>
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
    {active.map(row => <button key={row.id} type="button" className="hn-toast" onClick={() => store.mark(row.id)}>
      <span className="hn-stamp">{glyph(plane)}</span>
      <span><strong>测试通知 #{row.id}</strong><small>点击标为已读</small></span>
      <time>{new Date(row.at).toLocaleTimeString()}</time>
      <i style={{ animationDuration: `${lifetime}ms` }} />
    </button>)}
  </div>
}

export function installNotifications(ctx: CockpitCtx & Pick<LeftpanelClientCtx, 'layout' | 'get'>) {
  ctx.effect(() => {
    const store = createInbox()
    Reflect.set(globalThis, bridge, store)
    const style = document.createElement('style')
    style.textContent = notificationCss
    document.head.appendChild(style)
    function openCenter() {
      storeActive('notification-center')
      const layout = ctx.layout ?? ctx.get?.('layout') as LayoutService | undefined
      layout?.selectPanel?.('cockpit')
    }
    const header = 'conversation.session.header.utilities'
    const dock = ctx.slots.inject(header, () => ctx.slots.register(
      { name: header, id: 'harness-shell.notifications', order: -19 }, () => <Tray store={store} openCenter={openCenter} />))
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
