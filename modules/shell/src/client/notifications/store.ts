// Only the permanent shell owns timers. The lazy page consumes this store, never a second copy.
const key = 'dsh-harness:notification-center:v1'
export const lifetime = 3000
export type Notice = { id: number; at: number; read: boolean; reminded: boolean }
export type Inbox = { rows: Notice[]; remind: boolean }

function load(): Inbox {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (typeof data?.remind === 'boolean' && Array.isArray(data.rows)) {
      const rows = data.rows.filter((r: Notice) => Number.isSafeInteger(r?.at) && r.at > 0 &&
        r.at <= 8640000000000000 && typeof r.read === 'boolean' && typeof r.reminded === 'boolean').slice(0, 500)
      return { remind: data.remind, rows: rows.map((r: Notice, index: number) => ({
        ...r, id: Number.isSafeInteger(r.id) && r.id > 0 ? r.id : rows.length - index,
      })) }
    }
  } catch { /* 存储受限或旧数据损坏 */ }
  return { rows: [], remind: true }
}

export function createInbox() {
  let snapshot = { ...load(), temporary: false, active: [] as Notice[] }
  const listeners = new Set<() => void>()
  const timers = new Map<number, ReturnType<typeof setTimeout>>()
  function publish(next: typeof snapshot) {
    snapshot = next
    for (const listener of listeners) listener()
  }
  function expire(id: number) {
    clearTimeout(timers.get(id))
    timers.delete(id)
    publish({ ...snapshot, active: snapshot.active.filter(row => row.id !== id) })
  }
  function update(data: Inbox, persist = true) {
    let temporary = false
    if (persist) {
      try { localStorage.setItem(key, JSON.stringify(data)) } catch { temporary = true }
    }
    const active = data.rows.filter(row => !row.read && timers.has(row.id))
    for (const id of timers.keys()) {
      if (active.some(row => row.id === id)) continue
      clearTimeout(timers.get(id))
      timers.delete(id)
    }
    publish({ ...data, temporary, active })
  }
  function sync(event: StorageEvent) {
    if (event.key === key || event.key === null) update(load(), false)
  }
  window.addEventListener?.('storage', sync)
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getSnapshot: () => snapshot,
    sendTest() {
      const { rows, remind } = snapshot
      const id = (rows[0]?.id ?? 0) + 1
      const notice = { id, at: Date.now(), read: false, reminded: remind }
      if (remind) timers.set(id, setTimeout(() => expire(id), lifetime))
      update({ remind, rows: [notice, ...rows].slice(0, 500) })
    },
    mark(id?: number) {
      const { rows, remind } = snapshot
      update({ remind, rows: rows.map(row => id === undefined || row.id === id ? { ...row, read: true } : row) })
    },
    setRemind(remind: boolean) { update({ remind, rows: snapshot.rows }) },
    dispose() {
      window.removeEventListener?.('storage', sync)
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      listeners.clear()
    },
  }
}

export type InboxStore = ReturnType<typeof createInbox>
