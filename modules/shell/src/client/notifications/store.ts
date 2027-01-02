// Only the permanent shell owns timers. The lazy page consumes this store, never a second copy.
const key = 'dsh-harness:notification-center:v1'
export const lifetime = 3000
type Diagram = { projectId: string; diagramId: string; project: string; title: string; at: number }
export type Notice = { id: number; at: number; read: boolean; reminded: boolean; diagram?: Diagram }
export type Inbox = { rows: Notice[]; remind: boolean; seen?: string[] }

function valid(d: Diagram) {
  return d && Number.isSafeInteger(d.at) && d.at > 0 && d.at <= 8640000000000000 &&
    [d.projectId, d.diagramId, d.project, d.title].every(s => typeof s === 'string')
}
const identity = (d: Diagram) => JSON.stringify([d.projectId, d.diagramId, d.at])

function load(): Inbox {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (typeof data?.remind === 'boolean' && Array.isArray(data.rows)) {
      const rows = data.rows.filter((r: Notice) => Number.isSafeInteger(r?.at) && r.at > 0 &&
        r.at <= 8640000000000000 && typeof r.read === 'boolean' && typeof r.reminded === 'boolean').slice(0, 500)
      return { ...(Array.isArray(data.seen) ? { seen: data.seen } : {}), remind: data.remind, rows: rows.map((r: Notice, index: number) => ({
        ...r, id: Number.isSafeInteger(r.id) && r.id > 0 ? r.id : rows.length - index,
        ...(r.diagram && !valid(r.diagram) ? { diagram: undefined } : {}),
      })) }
    }
  } catch { /* 存储受限或旧数据损坏 */ }
  return { rows: [], remind: true }
}

export function createInbox(navigate?: (diagram: Diagram) => void) {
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
    if (persist && snapshot.seen && !data.seen) data = { ...data, seen: snapshot.seen }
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
  function mark(id?: number) {
    const { rows, remind } = snapshot
    update({ remind, rows: rows.map(row => id === undefined || row.id === id ? { ...row, read: true } : row) })
  }
  function notice(id: number, at: number): Notice {
    if (snapshot.remind) timers.set(id, setTimeout(() => expire(id), lifetime))
    return { id, at, read: false, reminded: snapshot.remind }
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getSnapshot: () => snapshot,
    sendTest() {
      const { rows, remind } = snapshot
      const id = (rows[0]?.id ?? 0) + 1
      update({ remind, rows: [notice(id, Date.now()), ...rows].slice(0, 500) })
    },
    receiveDiagrams(input: Diagram[]) {
      const diagrams = input.filter(valid).sort((a, b) => a.at - b.at)
      const seen = diagrams.map(identity)
      if (snapshot.seen?.length === seen.length && seen.every((key, i) => snapshot.seen?.[i] === key)) return
      const { rows, remind } = snapshot
      // 首次连接只建立基线；重画同一张图会得到新的生成时间。
      const known = new Set(snapshot.seen ?? seen)
      for (const row of rows) if (row.diagram) known.add(identity(row.diagram))
      let id = rows[0]?.id ?? 0
      const added = diagrams.filter(d => !known.has(identity(d))).slice(-500)
        .map(diagram => ({ ...notice(++id, diagram.at), diagram }))
      update({ seen, remind, rows: [...added.reverse(), ...rows].slice(0, 500) })
    },
    mark,
    title: (row: Notice) => row.diagram ? `${row.diagram.project} · ${row.diagram.title} 已生成` : `测试通知 #${row.id}`,
    jump(row: Notice) {
      if (!row.diagram) return
      if (!row.read) mark(row.id)
      navigate?.(row.diagram)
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
