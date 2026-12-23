/**
 * Page-registration protocol and the `dsh-cockpit:active` key.
 *
 * `console.test.mjs` pins the shell shape (one sidebar row, one `main` panel,
 * one `cockpit.page` child slot). This file pins the protocol other plugins
 * rely on when they register a page, and the browser-local selection:
 *
 *   - only entries with a non-empty string `key` become pages;
 *   - `order` sorts ascending, missing/non-finite order means 0, ties sort by
 *     label;
 *   - `label` may be a string or a thunk, falls back to the key when missing,
 *     blank or not a string, and is re-read when the locale changes;
 *   - the keyed slot projection hands over one entry per key, so the tab strip
 *     never repeats a key;
 *   - `localStorage['dsh-cockpit:active']` is read on mount and written on
 *     selection, and a stored key that no longer names a live page falls back
 *     to the first page.
 *
 * React is stubbed (no DOM, no renderer): the tree is inspected as plain
 * objects, the same way `console.test.mjs` does.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLIENT = path.join(HERE, '..', 'client.js')
const PAGE_SLOT = 'cockpit.page'
const ACTIVE_KEY = 'dsh-cockpit:active'

/** A slot entry as the renderer ledger stores it. */
const page = (options) => ({ options })

/**
 * Run the bundle in a stubbed browser and return the live harness.
 *
 * @param {{
 *   entries?: Array<{ options: any }>,
 *   stored?: string,
 *   storageThrows?: boolean,
 *   keyedProjection?: boolean,
 * }} [options]
 */
function makeHarness(options = {}) {
  let loaded
  const entries = [...(options.entries ?? [])]
  const declarations = new Set(['main', 'sidebar.panellist', 'settings.section'])
  const pendingInject = new Map()
  const listeners = new Map()
  const localeListeners = new Set()
  const styles = []
  const effects = []
  const dictionaries = new Map()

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
    head: {
      appendChild(node) {
        styles.push(node)
      },
    },
    createElement(tag) {
      return {
        tag,
        textContent: '',
        setAttribute(key, value) {
          this[key] = value
        },
        remove() {
          this.removed = true
        },
      }
    },
  }

  const localStorage = {
    store: new Map(),
    getItem(key) {
      if (options.storageThrows === true) throw new Error('storage unavailable')
      return this.store.has(key) ? this.store.get(key) : null
    },
    setItem(key, value) {
      if (options.storageThrows === true) throw new Error('storage unavailable')
      this.store.set(key, String(value))
    },
  }
  if (options.stored !== undefined) localStorage.store.set(ACTIVE_KEY, options.stored)

  const sandbox = {
    React,
    console,
    document,
    localStorage,
    setTimeout,
    clearTimeout,
    window: {
      __ModuleLoader__: {
        load(entry) {
          loaded = entry
        },
      },
    },
  }
  sandbox.window.localStorage = localStorage
  vm.createContext(sandbox)
  vm.runInContext(readFileSync(CLIENT, 'utf8'), sandbox, { filename: 'client.js' })
  assert.ok(loaded, 'client must call window.__ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-cockpit')

  const notify = (name) => {
    for (const fn of [...(listeners.get(name) ?? [])]) fn()
  }
  const flush = (name) => {
    const queue = pendingInject.get(name)
    if (!queue || !declarations.has(name)) return
    pendingInject.delete(name)
    for (const callback of queue) callback()
  }

  const slots = {
    register(registerOptions, component) {
      const entry = { options: registerOptions, component }
      entries.push(entry)
      if (registerOptions.name === 'main' && registerOptions.children?.[PAGE_SLOT]) {
        declarations.add(PAGE_SLOT)
        flush(PAGE_SLOT)
      }
      notify(registerOptions.name)
      return () => {
        const index = entries.indexOf(entry)
        if (index >= 0) entries.splice(index, 1)
        notify(registerOptions.name)
      }
    },
    inject(owner, callback) {
      if (declarations.has(owner)) return callback()
      const queue = pendingInject.get(owner) ?? []
      queue.push(callback)
      pendingInject.set(owner, queue)
      return () => {}
    },
    entriesOfSlot(name) {
      const list = entries.filter((entry) => entry.options?.name === name)
      if (options.keyedProjection !== true || name !== PAGE_SLOT) return list
      // The real slot core projects a keyed slot to its shadowing winners:
      // one entry per key (see DSH `SlotCore.entriesOfSlot`). A duplicate key
      // therefore never reaches the cockpit as two entries.
      const seen = new Set()
      return list.filter((entry) => {
        const key = entry.options?.key
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    },
    subscribe(name, fn) {
      const set = listeners.get(name) ?? new Set()
      set.add(fn)
      listeners.set(name, set)
      return () => set.delete(fn)
    },
  }

  const locale = {
    register(ns, dict) {
      dictionaries.set(ns, dict)
      return () => dictionaries.delete(ns)
    },
    bind(ns) {
      return (key, vars) => {
        let value = dictionaries.get(ns)?.[key] ?? key
        if (vars) {
          for (const [name, replacement] of Object.entries(vars)) {
            value = value.replaceAll(`{${name}}`, String(replacement))
          }
        }
        return value
      }
    },
    subscribe(fn) {
      localeListeners.add(fn)
      return () => localeListeners.delete(fn)
    },
  }

  const ctx = {
    effect(fn) {
      const cleanup = fn()
      effects.push(cleanup)
      return () => cleanup?.()
    },
    slots,
    locale,
  }

  const plugin = loaded.factory((id) => {
    if (id === 'react') return React
    throw new Error(`unexpected require: ${id}`)
  })
  plugin.apply(ctx)

  const main = entries.find((entry) => entry.options.name === 'main')
  assert.ok(main, 'the cockpit must register its main panel')
  const face = main.options.inject()

  return {
    entries,
    face,
    main,
    slots,
    styles,
    effects,
    localStorage,
    dictionaries,
    notifySlot: (name) => notify(name),
    notifyLocale: () => {
      for (const fn of [...localeListeners]) fn()
    },
    addPage: (registerOptions) => entries.push(page(registerOptions)),
  }
}

function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out)
  } else if (node.children) {
    for (const child of node.children) findAll(child, predicate, out)
  }
  return out
}

function render(h, renderSlot = () => null) {
  return h.main.component({
    t: h.face.t,
    pagesStore: h.face.pagesStore,
    renderSlot,
  })
}

function tabsOf(tree) {
  return findAll(tree, (node) => node.props?.className === 'dwc-tab')
}

function keys(h) {
  return Array.from(h.face.pagesStore.getSnapshot(), (entry) => entry.key)
}

test('only entries with a non-empty string key become pages', () => {
  const h = makeHarness({
    entries: [
      page({ name: PAGE_SLOT, order: 1, label: 'no key' }),
      page({ name: PAGE_SLOT, key: '', order: 2, label: 'empty key' }),
      page({ name: PAGE_SLOT, key: 42, order: 3, label: 'numeric key' }),
      page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon' }),
      page({ name: PAGE_SLOT, key: 'vault', order: 20, label: 'Vault' }),
    ],
  })
  assert.deepEqual(keys(h), ['horon', 'vault'])
  const tree = render(h)
  assert.deepEqual(tabsOf(tree).map((tab) => tab.children[0]), ['Horon', 'Vault'])
})

test('pages sort by order, missing or non-finite order is 0, ties sort by label', () => {
  const h = makeHarness({
    entries: [
      page({ name: PAGE_SLOT, key: 'z', order: undefined, label: 'Zed' }),
      page({ name: PAGE_SLOT, key: 'a', order: Number.NaN, label: 'Alpha' }),
      page({ name: PAGE_SLOT, key: 'm', order: 5, label: 'Mid' }),
      page({ name: PAGE_SLOT, key: 'n', order: -3, label: 'Neg' }),
      page({ name: PAGE_SLOT, key: 'b', order: 5, label: 'Beta' }),
      page({ name: PAGE_SLOT, key: 's', order: '5', label: 'Str' }),
      page({ name: PAGE_SLOT, key: 'i', order: Number.POSITIVE_INFINITY, label: 'Inf' }),
    ],
  })
  // `'5'` and `Infinity` are not finite numbers: both default to 0 like a
  // missing order, and the three order-0 pages tie-break by label.
  assert.deepEqual(keys(h), ['n', 'a', 'i', 's', 'z', 'b', 'm'])
  const tree = render(h)
  assert.deepEqual(tabsOf(tree).map((tab) => tab.props.key), ['n', 'a', 'i', 's', 'z', 'b', 'm'])
})

test('a label may be a thunk, falls back to the key when unusable, and is re-read on locale change', () => {
  let label = 'Horon 记忆'
  let calls = 0
  const h = makeHarness({
    entries: [
      page({ name: PAGE_SLOT, key: 'thunk', order: 1, label: () => { calls += 1; return label } }),
      page({ name: PAGE_SLOT, key: 'blank', order: 2, label: '   ' }),
      page({ name: PAGE_SLOT, key: 'missing', order: 3 }),
      page({ name: PAGE_SLOT, key: 'numeric', order: 4, label: 42 }),
      page({ name: PAGE_SLOT, key: 'thunk-num', order: 5, label: () => 7 }),
      page({ name: PAGE_SLOT, key: 'plain', order: 6, label: 'Vault' }),
    ],
  })
  const snapshot = () => Array.from(h.face.pagesStore.getSnapshot(), (entry) => [entry.key, entry.label])
  assert.deepEqual(snapshot(), [
    ['thunk', 'Horon 记忆'],
    ['blank', 'blank'],
    ['missing', 'missing'],
    ['numeric', 'numeric'],
    ['thunk-num', 'thunk-num'],
    ['plain', 'Vault'],
  ])
  assert.ok(calls >= 1, 'the thunk is what supplied the label')

  label = 'Horon memory'
  h.notifyLocale()
  assert.deepEqual(snapshot()[0], ['thunk', 'Horon memory'], 'a locale change re-reads the label thunk')
})

test('a keyed slot hands over one entry per key, so the tab strip never repeats a key', () => {
  const h = makeHarness({
    keyedProjection: true,
    entries: [
      page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon (shadowed)' }),
      page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon' }),
      page({ name: PAGE_SLOT, key: 'vault', order: 20, label: 'Vault' }),
    ],
  })
  assert.deepEqual(keys(h), ['horon', 'vault'])
  const tree = render(h)
  const tabs = tabsOf(tree)
  assert.equal(tabs.length, 2)
  assert.equal(new Set(tabs.map((tab) => tab.props.key)).size, tabs.length)
})

test('an unchanged page list does not notify store subscribers', () => {
  const h = makeHarness({
    entries: [page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon' })],
  })
  let calls = 0
  h.face.pagesStore.subscribe(() => {
    calls += 1
  })

  h.notifySlot(PAGE_SLOT)
  assert.equal(calls, 0, 're-reading the same pages is a no-op')

  h.addPage({ name: PAGE_SLOT, key: 'vault', order: 20, label: 'Vault' })
  h.notifySlot(PAGE_SLOT)
  assert.equal(calls, 1, 'a new page notifies once')
  assert.deepEqual(keys(h), ['horon', 'vault'])
})

test('a broken store subscriber does not stop the others', () => {
  const h = makeHarness({
    entries: [page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon' })],
  })
  let calls = 0
  h.face.pagesStore.subscribe(() => {
    throw new Error('subscriber failed')
  })
  h.face.pagesStore.subscribe(() => {
    calls += 1
  })
  h.addPage({ name: PAGE_SLOT, key: 'vault', order: 20, label: 'Vault' })
  assert.doesNotThrow(() => h.notifySlot(PAGE_SLOT))
  assert.equal(calls, 1)
})

test('dsh-cockpit:active selects the stored page and renderSlot receives its key', () => {
  const h = makeHarness({
    stored: 'vault',
    entries: [
      page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon' }),
      page({ name: PAGE_SLOT, key: 'vault', order: 20, label: 'Vault' }),
    ],
  })
  const rendered = []
  const tree = render(h, (name, owner, opts) => {
    rendered.push({ name, owner, opts })
    return null
  })
  const tabs = tabsOf(tree)
  assert.equal(tabs[0].props['aria-selected'], 'false')
  assert.equal(tabs[1].props['aria-selected'], 'true')
  assert.equal(rendered.length, 1)
  assert.equal(rendered[0].name, PAGE_SLOT)
  assert.equal(rendered[0].opts.entryKey, 'vault')
  assert.deepEqual(JSON.parse(JSON.stringify(rendered[0].owner)), {})
})

test('a stored key that no longer names a live page falls back to the first page', () => {
  const options = [
    page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon' }),
    page({ name: PAGE_SLOT, key: 'vault', order: 20, label: 'Vault' }),
  ]
  for (const stored of ['gone', undefined]) {
    const h = makeHarness({ stored, entries: options })
    const rendered = []
    const tree = render(h, (name, _owner, opts) => {
      rendered.push(opts.entryKey)
      return null
    })
    const tabs = tabsOf(tree)
    assert.equal(tabs[0].props['aria-selected'], 'true', `stored=${String(stored)} falls back to the first page`)
    assert.equal(tabs[1].props['aria-selected'], 'false')
    assert.deepEqual(rendered, ['horon'])
  }
})

test('the active page follows the live registry when the selected page unregisters', () => {
  const h = makeHarness({
    stored: 'vault',
    entries: [
      page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon' }),
      page({ name: PAGE_SLOT, key: 'vault', order: 20, label: 'Vault' }),
    ],
  })
  assert.equal(tabsOf(render(h))[1].props['aria-selected'], 'true')

  h.entries.splice(1, 1)
  h.notifySlot(PAGE_SLOT)
  const tabs = tabsOf(render(h))
  assert.equal(tabs.length, 1)
  assert.equal(tabs[0].props['aria-selected'], 'true')
  assert.equal(tabs[0].props.key, 'horon')
})

test('clicking a tab writes its key to dsh-cockpit:active', () => {
  const h = makeHarness({
    entries: [
      page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon' }),
      page({ name: PAGE_SLOT, key: 'vault', order: 20, label: 'Vault' }),
    ],
  })
  const tabs = tabsOf(render(h))
  tabs[1].props.onClick()
  assert.equal(h.localStorage.getItem(ACTIVE_KEY), 'vault')
  assert.deepEqual([...h.localStorage.store.keys()], [ACTIVE_KEY])

  tabs[0].props.onClick()
  assert.equal(h.localStorage.getItem(ACTIVE_KEY), 'horon')
})

test('when localStorage is unavailable the cockpit still renders and selecting does not throw', () => {
  const h = makeHarness({
    storageThrows: true,
    entries: [
      page({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon' }),
      page({ name: PAGE_SLOT, key: 'vault', order: 20, label: 'Vault' }),
    ],
  })
  const tabs = tabsOf(render(h))
  assert.equal(tabs[0].props['aria-selected'], 'true', 'the first page is the fallback selection')
  assert.doesNotThrow(() => tabs[1].props.onClick())
  assert.doesNotThrow(() => render(h))
})
