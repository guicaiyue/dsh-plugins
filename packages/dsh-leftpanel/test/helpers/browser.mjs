/**
 * Shared browser stub for the leftpanel client-boundary tests.
 *
 * The bundle is a plain script that registers with `window.__ModuleLoader__`,
 * so it is executed in a `node:vm` context against a minimal DOM. The stub
 * models only what the bundle touches: the sidebar `<nav>` row list (both the
 * 0.1.x bare-button shape and the 0.2.x wrapped shape), the floating card, a
 * `localStorage` mirror, event listeners, and the fetch/layout seams.
 *
 * It lives under `test/helpers/` so `node --test "test/*.mjs"` does not treat
 * it as a test file.
 */
import assert from 'node:assert/strict'
import * as fs from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const HERE = dirname(fileURLToPath(import.meta.url))
export const CLIENT = join(HERE, '..', '..', 'client', 'client.js')

export const HIDE_ATTR = 'data-dsh-leftpanel-hidden'
export const COLLECTION_ATTR = 'data-dsh-leftpanel-collection'
export const CARD_ATTR = 'data-dsh-leftpanel-card'
export const MORE_HIDE_ATTR = 'data-dsh-leftpanel-more-hidden'
export const PIN_ATTR = 'data-dsh-leftpanel-pinned'
export const MIRROR_KEY = 'dsh-leftpanel:hidden'
export const COLLECTION_MIRROR_KEY = 'dsh-leftpanel:collection'
export const STATE_PATH = '/api/left-panel/state'

function matchesSelector(element, selector) {
  let rest = String(selector).trim()
  const attrPattern = /\[([a-zA-Z0-9_-]+)(?:=["']?([^"'\]]*)["']?)?\]/g
  let match
  while ((match = attrPattern.exec(rest)) !== null) {
    const value = element.getAttribute(match[1])
    if (match[2] === undefined) {
      if (value === null) return false
    } else if (value !== match[2]) {
      return false
    }
  }
  rest = rest.replace(attrPattern, '')
  if (rest.startsWith('.')) {
    const own = String(element.className ?? '').split(/\s+/).filter(Boolean)
    return rest.slice(1).split('.').every((name) => own.includes(name))
  }
  if (rest === '') return true
  return element.tagName.toLowerCase() === rest.toLowerCase()
}

export class Element {
  constructor(tagName, ownerDocument = null) {
    this.tagName = String(tagName).toUpperCase()
    this.children = []
    this.parentElement = null
    this.ownerDocument = ownerDocument
    this.attributes = new Map()
    this.listeners = new Map()
    this.hidden = false
    this.style = {}
    this.className = ''
    this._textContent = undefined
    this._innerHTML = undefined
  }
  get parentNode() {
    return this.parentElement
  }
  get firstElementChild() {
    return this.children.length > 0 ? this.children[0] : null
  }
  get lastElementChild() {
    return this.children.length > 0 ? this.children[this.children.length - 1] : null
  }
  get firstChild() {
    return this.firstElementChild
  }
  set innerHTML(value) {
    this.children.length = 0
    this._innerHTML = String(value)
    this._textContent = undefined
  }
  get innerHTML() {
    return this._innerHTML ?? ''
  }
  set textContent(value) {
    this.children.length = 0
    this._textContent = String(value)
    this._innerHTML = undefined
  }
  get textContent() {
    if (this._textContent !== undefined) return this._textContent
    return this.children.map((child) => child.textContent).join('')
  }
  append(...nodes) {
    for (const node of nodes) this.appendChild(node)
  }
  appendChild(child) {
    child.parentElement = this
    this.children.push(child)
    return child
  }
  insertBefore(child, reference) {
    const at = reference === null || reference === undefined ? this.children.length : this.children.indexOf(reference)
    child.parentElement = this
    this.children.splice(at === -1 ? this.children.length : at, 0, child)
    return child
  }
  remove() {
    if (this.parentElement === null) return
    const at = this.parentElement.children.indexOf(this)
    if (at !== -1) this.parentElement.children.splice(at, 1)
    this.parentElement = null
  }
  contains(node) {
    let current = node
    while (current !== null && current !== undefined) {
      if (current === this) return true
      current = current.parentElement
    }
    return false
  }
  matches(selector) {
    return matchesSelector(this, selector)
  }
  closest(selector) {
    let current = this
    while (current !== null && current !== undefined) {
      if (current.matches(selector)) return current
      current = current.parentElement
    }
    return null
  }
  querySelectorAll(selector) {
    const found = []
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child)
        walk(child)
      }
    }
    walk(this)
    return found
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null
  }
  getBoundingClientRect() {
    return { x: 0, y: 100, width: 264, height: 36, top: 100, right: 272, bottom: 136, left: 0 }
  }
  get offsetHeight() {
    return 120
  }
  addEventListener(type, listener) {
    const set = this.listeners.get(type) ?? new Set()
    set.add(listener)
    this.listeners.set(type, set)
  }
  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener)
  }
  dispatchEvent(event) {
    const effective = { preventDefault() {}, stopPropagation() {}, ...event, target: event.target ?? this }
    for (const listener of [...(this.listeners.get(effective.type) ?? [])]) listener(effective)
    return true
  }
  click() {
    this.dispatchEvent({ type: 'click' })
  }
  focus() {
    this.dispatchEvent({ type: 'focus' })
  }
  setAttribute(key, value) {
    this.attributes.set(key, String(value))
  }
  removeAttribute(key) {
    this.attributes.delete(key)
  }
  getAttribute(key) {
    if (key === 'class') return this.className
    return this.attributes.has(key) ? this.attributes.get(key) : null
  }
  hasAttribute(key) {
    if (key === 'class') return this.className !== ''
    return this.attributes.has(key)
  }
}

/**
 * Build the sidebar's row list.
 *
 * @param {string[]} labels
 * @param {{ wrapped?: boolean, launcher?: boolean }} [options]
 */
export function buildSidebar(labels, options = {}) {
  const nav = new Element('NAV')
  for (const label of labels) {
    const button = new Element('BUTTON')
    button.setAttribute('aria-label', label)
    const glyph = button.appendChild(new Element('SPAN'))
    glyph.appendChild(new Element('SPAN'))
    if (options.wrapped !== true) {
      nav.appendChild(button)
      continue
    }
    const wrapper = new Element('DIV')
    wrapper.className = 'panelEntry'
    wrapper.appendChild(button)
    const unpin = new Element('BUTTON')
    unpin.setAttribute('aria-label', 'Unpin ' + label)
    wrapper.appendChild(unpin)
    nav.appendChild(wrapper)
  }
  if (options.launcher === true) {
    const wrapper = new Element('SPAN')
    wrapper.className = 'moreAnchor'
    const button = new Element('BUTTON')
    button.setAttribute('aria-label', 'More')
    button.setAttribute('aria-haspopup', 'menu')
    wrapper.appendChild(button)
    nav.appendChild(wrapper)
  }
  return nav
}

/**
 * Run the leftpanel client bundle with the given fixture.
 *
 * @param {{
 *   entries?: Array<{ id: string, label?: any, order?: any }>,
 *   rows?: string[],
 *   wrapped?: boolean,
 *   launcher?: boolean,
 *   hidden?: string[],
 *   rawHidden?: string,
 *   collection?: { enabled?: any, selectedId?: any },
 *   rawCollection?: string,
 *   fetchImpl?: (url: string, init: any) => Promise<any>,
 *   menuItems?: string[],
 * }} [options]
 */
export function runLeftpanel(options = {}) {
  const rows = options.rows ?? (options.entries ?? []).map((entry) => entry.label ?? entry.id)
  const nav = buildSidebar(rows, { wrapped: options.wrapped, launcher: options.launcher })
  const body = new Element('BODY')
  const documentElement = new Element('HTML')
  const styles = []
  const documentStub = {
    body,
    documentElement,
    head: { appendChild: (node) => styles.push(node) },
    createElement(tag) {
      const node = new Element(tag, documentStub)
      node.ownerDocument = documentStub
      return node
    },
    querySelectorAll(selector) {
      if (selector === 'nav') return [nav]
      if (selector === '[role="menuitem"]') return options.menuItems ?? []
      return body.querySelectorAll(selector)
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null
    },
    addEventListener(type, listener) {
      if (type === 'pointerdown') pointerdownListeners.add(listener)
    },
    removeEventListener(type, listener) {
      if (type === 'pointerdown') pointerdownListeners.delete(listener)
    },
    dispatchEvent() {
      return true
    },
  }
  const pointerdownListeners = new Set()

  const store = new Map()
  if (options.rawHidden !== undefined) store.set(MIRROR_KEY, options.rawHidden)
  else if (options.hidden !== undefined) store.set(MIRROR_KEY, JSON.stringify(options.hidden))
  if (options.rawCollection !== undefined) store.set(COLLECTION_MIRROR_KEY, options.rawCollection)
  else if (options.collection !== undefined) store.set(COLLECTION_MIRROR_KEY, JSON.stringify(options.collection))

  const localStorage = {
    store,
    getItem(key) {
      return store.has(key) ? store.get(key) : null
    },
    setItem(key, value) {
      store.set(key, String(value))
    },
    removeItem(key) {
      store.delete(key)
    },
  }

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useMemo: (factory) => factory(),
    useCallback: (fn) => fn,
    useRef: (initial) => ({ current: initial }),
    useSyncExternalStore: (subscribe, getSnapshot) => {
      capturedStore.subscribe = subscribe
      capturedStore.getSnapshot = getSnapshot
      return getSnapshot()
    },
  }
  const capturedStore = { subscribe: null, getSnapshot: null }

  const fetchCalls = []
  const fetchImpl =
    options.fetchImpl ??
    (() => Promise.reject(new Error('no host in this test')))

  let registration
  const windowStub = {
    __ModuleLoader__: {
      load(entry) {
        registration = entry
      },
    },
    localStorage,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: undefined,
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  const sandbox = {
    React,
    console,
    document: documentStub,
    localStorage,
    window: windowStub,
    setTimeout,
    clearTimeout,
    fetch: (url, init) => {
      fetchCalls.push({ url, init })
      return fetchImpl(url, init)
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(fs.readFileSync(CLIENT, 'utf8'), sandbox, { filename: 'client/client.js' })
  assert.ok(registration !== undefined, 'the bundle must register with the module loader')

  const slotRegistrations = []
  const localeRegistrations = []
  const effectLabels = []
  const layoutCalls = []
  const slotListeners = []
  const localeListeners = []

  const slotApi = {
    entriesOfSlot: () => (options.entries ?? []).map((entry) => ({ options: entry })),
    inject: (_owner, callback) => callback(),
    register: (registerOptions, component) => {
      slotRegistrations.push({ options: registerOptions, component })
      return () => {}
    },
    subscribe: (key, listener) => {
      if (key === 'sidebar.panellist') slotListeners.push(listener)
      return () => {}
    },
  }
  const localeApi = {
    register(namespace, dictionaries) {
      localeRegistrations.push({ namespace, dictionaries })
      return () => {}
    },
    bind(namespace) {
      return (key) => `${namespace}.${key}`
    },
    subscribe(listener) {
      localeListeners.push(listener)
      return () => {}
    },
  }
  const ctx = {
    slots: slotApi,
    locale: localeApi,
    layout: {
      selectPanel(id) {
        layoutCalls.push(id)
      },
    },
    effect(factory, label) {
      effectLabels.push(label ?? 'unnamed')
      const dispose = factory()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    get(name) {
      if (name === 'slots') return slotApi
      if (name === 'locale') return localeApi
      return undefined
    },
    logger: { warn: () => {} },
  }

  const plugin = registration.factory((specifier) => {
    if (specifier === 'react') return React
    throw new Error(`unexpected require('${specifier}')`)
  })
  plugin.apply(ctx)

  const collectionRow = () => nav.children.find((node) => node.getAttribute(COLLECTION_ATTR) !== null) ?? null
  const card = () => body.children.find((node) => node.getAttribute(CARD_ATTR) !== null) ?? null

  return {
    nav,
    body,
    documentStub,
    documentElement,
    styles,
    localStorage,
    slotRegistrations,
    localeRegistrations,
    effectLabels,
    layoutCalls,
    fetchCalls,
    pointerdownListeners,
    collectionRow,
    card,
    snapshot: () => {
      if (typeof capturedStore.getSnapshot !== 'function') {
        // The view is captured the first time the settings section renders;
        // do that lazily so tests can read the state without rendering a tree.
        const section = slotRegistrations.find((entry) => entry.options.name === 'settings.section')
        assert.ok(section, 'the plugin must register its settings section')
        section.component({ t: (key) => key })
      }
      assert.equal(typeof capturedStore.getSnapshot, 'function', 'the settings section must read the shared view')
      return capturedStore.getSnapshot()
    },
    renderSection(t = (key) => key) {
      const section = slotRegistrations.find((entry) => entry.options.name === 'settings.section')
      assert.ok(section, 'the plugin must register its settings section')
      return section.component({ t })
    },
    bumpSlots() {
      for (const listener of [...slotListeners]) listener()
    },
    bumpLocale() {
      for (const listener of [...localeListeners]) listener()
    },
    flush: () => new Promise((resolve) => setTimeout(resolve, 0)),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }
}

/** Rows of the sidebar as the hide pass leaves them. */
export function reportRows(nav, { includeLauncher = false } = {}) {
  const rows = [...nav.children]
    .filter((node) => node.getAttribute(COLLECTION_ATTR) === null)
    .map((node) => {
      const button = node.tagName === 'BUTTON' ? node : node.firstElementChild
      return {
        label: button.getAttribute('aria-label'),
        launcher: button.getAttribute('aria-haspopup') === 'menu',
        hidden: node.hasAttribute(HIDE_ATTR),
      }
    })
    .filter((row) => includeLauncher || !row.launcher)
  return rows.map(({ label, hidden }) => ({ label, hidden }))
}

/** Depth-first search over a React-stubbed tree. */
export function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out)
  } else if (node.children) {
    for (const child of node.children) findAll(child, predicate, out)
  }
  return out
}
