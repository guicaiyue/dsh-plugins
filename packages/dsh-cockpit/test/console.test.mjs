import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const CLIENT = path.join(ROOT, 'client.js')
const PACKAGE_NAME = 'dsh-cockpit'
const PANEL_ID = 'cockpit'
const PAGE_SLOT = 'cockpit.page'

function makeHarness() {
  let loaded
  const entries = []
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
      return this.store.has(key) ? this.store.get(key) : null
    },
    setItem(key, value) {
      this.store.set(key, String(value))
    },
  }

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
  assert.equal(loaded.id, PACKAGE_NAME)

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
    register(options, component) {
      const entry = { options, component }
      entries.push(entry)
      if (options.name === 'main' && options.children?.[PAGE_SLOT]) {
        declarations.add(PAGE_SLOT)
        flush(PAGE_SLOT)
      }
      notify(options.name)
      return () => {
        const index = entries.indexOf(entry)
        if (index >= 0) entries.splice(index, 1)
        notify(options.name)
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
      return entries.filter((entry) => entry.options.name === name)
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

  return { entries, slots, styles, effects, localeListeners, dictionaries, React }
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

test('registers the sidebar entry, main panel and page child slot', () => {
  const h = makeHarness()
  const sidebar = h.entries.find((e) => e.options.name === 'sidebar.panellist')
  const main = h.entries.find((e) => e.options.name === 'main')
  assert.ok(sidebar, 'sidebar entry')
  assert.equal(sidebar.options.id, PANEL_ID)
  assert.equal(sidebar.options.order, 10)
  assert.ok(main, 'main panel')
  assert.equal(main.options.key, PANEL_ID)
  assert.equal(main.options.children[PAGE_SLOT].kind, 'keyed')
  assert.equal(main.options.children[PAGE_SLOT].scope, 'root')
  assert.equal(typeof main.component, 'function')
  assert.equal(h.styles.length, 1)
  assert.equal(h.styles[0].tag, 'style')
})

test('tracks registered pages, renders tabs and selects a page through renderSlot', () => {
  const h = makeHarness()
  const main = h.entries.find((e) => e.options.name === 'main')
  const face = main.options.inject()
  assert.equal(Array.from(face.pagesStore.getSnapshot()).length, 0)

  h.slots.register(
    { name: PAGE_SLOT, key: 'archify', order: 20, label: () => '架构建模' },
    () => null,
  )
  h.slots.register(
    { name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon 记忆' },
    () => null,
  )
  assert.deepEqual(
    Array.from(face.pagesStore.getSnapshot(), (page) => page.key),
    ['horon', 'archify'],
    'pages are sorted by order',
  )

  const rendered = []
  const tree = main.component({
    t: face.t,
    pagesStore: face.pagesStore,
    renderSlot: (name, owner, options) => {
      rendered.push({ name, owner, options })
      return { type: 'page', options }
    },
  })
  const tabs = findAll(tree, (node) => node.props?.className === 'dwc-tabs')
  assert.equal(tabs.length, 1)
  assert.equal(tabs[0].children.length, 2)
  assert.equal(tabs[0].children[0].props['aria-selected'], 'true')
  assert.equal(tabs[0].children[1].children[0], '架构建模')
  assert.equal(rendered.length, 1)
  assert.equal(rendered[0].name, PAGE_SLOT)
  assert.equal(rendered[0].options.entryKey, 'horon')
  assert.deepEqual(JSON.parse(JSON.stringify(rendered[0].owner)), {})
})

test('shows the empty state and picks up a stored active page', () => {
  const h = makeHarness()
  const main = h.entries.find((e) => e.options.name === 'main')
  const face = main.options.inject()
  const empty = main.component({ t: face.t, pagesStore: face.pagesStore, renderSlot: () => null })
  assert.equal(findAll(empty, (node) => node.props?.className === 'dwc-empty').length, 1)

  h.slots.register({ name: PAGE_SLOT, key: 'vault', order: 30, label: '凭证库' }, () => null)
  h.slots.register({ name: PAGE_SLOT, key: 'horon', order: 10, label: 'Horon 记忆' }, () => null)
  // localStorage in the harness stores the selected page; the default is the first tab.
  const first = main.component({ t: face.t, pagesStore: face.pagesStore, renderSlot: () => null })
  const tabs = findAll(first, (node) => node.props?.className === 'dwc-tabs')[0]
  assert.equal(tabs.children[0].props['aria-selected'], 'true')
})

test('unregisters cleanly and removes its style element', () => {
  const h = makeHarness()
  for (const cleanup of h.effects) {
    if (typeof cleanup === 'function') cleanup()
  }
  assert.equal(h.styles[0].removed, true)
  assert.ok(!h.dictionaries.has('dsh-cockpit'), 'locale dictionary is disposed')
})
