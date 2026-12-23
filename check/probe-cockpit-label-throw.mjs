/**
 * K12a 检查探针 3：cockpit 的 pageLabel() 没有 try/catch，label thunk 抛错会走多远。
 *
 * 桩的语义按 DSH 0.3.0-rc.1 实现对齐：
 *   - slots 通知（SlotCore.flush）：for (const fn of [...rec.listeners]) fn() —— 不隔离异常；
 *   - locale 通知（LocaleRuntime.publish）：try { fn() } catch —— 隔离并 console.error。
 * 只读跑 packages/dsh-cockpit/client.js，不写业务文件。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const CLIENT = fileURLToPath(new URL('../packages/dsh-cockpit/client.js', import.meta.url))
const PAGE_SLOT = 'cockpit.page'

const page = (options) => ({ options })

function build(initialEntries) {
  let loaded
  const entries = [...initialEntries]
  const listeners = new Map()
  const localeListeners = new Set()
  const styles = []

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useMemo: (factory) => factory(),
    useCallback: (fn) => fn,
    useRef: (initial) => ({ current: initial }),
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  const document = {
    head: { appendChild: (node) => styles.push(node) },
    createElement: (tag) => ({ tag, textContent: '', setAttribute(key, value) { this[key] = value }, remove() {} }),
  }
  const localStorage = {
    store: new Map(),
    getItem(key) { return this.store.has(key) ? this.store.get(key) : null },
    setItem(key, value) { this.store.set(key, String(value)) },
  }
  const notify = (name) => {
    // 与 SlotCore.flush 相同：监听器循环没有 try/catch。
    for (const fn of [...(listeners.get(name) ?? [])]) fn()
  }
  const notifyLocale = () => {
    // 与 LocaleRuntime.publish 相同：每个监听器单独 try/catch。
    for (const fn of [...localeListeners]) {
      try {
        fn()
      } catch (error) {
        console.error('locale subscriber crashed:', error.message)
      }
    }
  }
  const slots = {
    register(registerOptions) {
      const entry = { options: registerOptions }
      entries.push(entry)
      notify(registerOptions.name)
      return () => {
        const index = entries.indexOf(entry)
        if (index >= 0) entries.splice(index, 1)
        notify(registerOptions.name)
      }
    },
    inject(_owner, callback) { return callback() },
    entriesOfSlot(name) { return entries.filter((entry) => entry.options?.name === name) },
    subscribe(name, fn) {
      const set = listeners.get(name) ?? new Set()
      set.add(fn)
      listeners.set(name, set)
      return () => set.delete(fn)
    },
  }
  const locale = {
    register: () => () => {},
    bind: () => (key) => key,
    subscribe(fn) { localeListeners.add(fn); return () => localeListeners.delete(fn) },
  }
  const ctx = {
    effect(fn) { const dispose = fn(); return () => dispose?.() },
    slots,
    locale,
  }
  const sandbox = {
    React,
    console,
    document,
    localStorage,
    setTimeout,
    clearTimeout,
    window: { __ModuleLoader__: { load(entry) { loaded = entry } } },
  }
  sandbox.window.localStorage = localStorage
  vm.createContext(sandbox)
  vm.runInContext(readFileSync(CLIENT, 'utf8'), sandbox, { filename: 'client.js' })
  const plugin = loaded.factory((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected require: ${id}`)
  })
  const main = () => entries.find((entry) => entry.options.name === 'main')
  return {
    entries,
    plugin,
    apply: () => plugin.apply(ctx),
    notifySlot: () => notify(PAGE_SLOT),
    addSlotListener: (fn) => slots.subscribe(PAGE_SLOT, fn),
    notifyLocale,
    addLocaleListener: (fn) => locale.subscribe(fn),
    keys: () => {
      const info = main()
      if (info === undefined) throw new Error('no main entry registered')
      return Array.from(info.options.inject().pagesStore.getSnapshot(), (entry) => entry.key)
    },
  }
}

const bad = () => page({ name: PAGE_SLOT, key: 'bad', order: 1, label: () => { throw new Error('label boom') } })
const good = () => page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon' })

// A. 坏 thunk 在 apply 时就已登记：apply 直接抛。
{
  const h = build([bad(), good()])
  try {
    h.apply()
    console.log('A. apply with a throwing label: did NOT throw')
  } catch (error) {
    console.log('A. apply with a throwing label threw:', error.message)
  }
}

// B. apply 时只有好页面；之后坏页面登记，走 slot 通知。
{
  const h = build([good()])
  h.apply()
  console.log('B. pages before:', JSON.stringify(h.keys()))
  h.entries.push(bad())
  let other = 0
  h.addSlotListener(() => { other += 1 })
  try {
    h.notifySlot()
    console.log('B. slot notify with a throwing label: did NOT throw; other listener calls =', other)
  } catch (error) {
    console.log('B. slot notify with a throwing label threw:', error.message, '; other listener calls =', other)
  }
  console.log('B. pages after:', JSON.stringify(h.keys()))
}

// C. 同一坏页面走 locale 通知（真实 LocaleRuntime 会隔离）。
{
  const h = build([good()])
  h.apply()
  h.entries.push(bad())
  let other = 0
  h.addLocaleListener(() => { other += 1 })
  h.notifyLocale()
  console.log('C. locale notify with a throwing label: other listener calls =', other, '(isolated by LocaleRuntime)')
  console.log('C. pages after:', JSON.stringify(h.keys()))
}
