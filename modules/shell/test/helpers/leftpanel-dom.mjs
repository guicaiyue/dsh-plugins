/**
 * 左侧面板浏览器半边的测试夹具（`node --test`，不启动 DSH）。
 *
 * 模块源码是 TypeScript（Node 直接剥类型跑），所以这里直接 import 源码，而不是像
 * 旧包那样把 `client/client.js` 塞进 `node:vm`。代价是要自己装一份最小 DOM：
 * 侧栏行列表（0.1.x 裸按钮 / 0.2.x 包裹式两代形状 + 外壳的「更多」启动器）、浮层
 * 卡片、`localStorage` 镜像、事件冒泡、以及 `fetch` / `layout` 两个缝。
 *
 * 它住在 `test/helpers/` 下，所以 `node --test modules/shell/test` 不会把它当测试文件。
 */
import assert from 'node:assert/strict'

import { mountLeftpanel } from '../../src/client/leftpanel/index.ts'

export const HIDE_ATTR = 'data-dsh-leftpanel-hidden'
export const COLLECTION_ATTR = 'data-dsh-leftpanel-collection'
export const CARD_ATTR = 'data-dsh-leftpanel-card'
export const MORE_HIDE_ATTR = 'data-dsh-leftpanel-more-hidden'
export const PIN_ATTR = 'data-dsh-leftpanel-pinned'
export const MIRROR_KEY = 'dsh-leftpanel:hidden'
export const COLLECTION_MIRROR_KEY = 'dsh-leftpanel:collection'
export const STATE_PATH = '/api/left-panel/state'

/**
 * 最小选择器匹配：逗号列表、属性、类、标签，加上 `:not(...)` 与 `:disabled`
 * —— 够 `behavior.ts` 的可聚焦元素判定（`button:not(:disabled)` 那一串）在这份
 * 夹具里按真实浏览器语义走。
 */
function matchesSelector(element, selector) {
  return String(selector)
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .some((part) => matchesSimple(element, part))
}

function matchesSimple(element, selector) {
  let rest = selector
  let match
  // 先摘掉 `:not(...)`（可嵌套 `:not(:disabled)` 这种一层）。
  const nots = []
  const notPattern = /:not\(([^()]*)\)/g
  while ((match = notPattern.exec(rest)) !== null) nots.push(match[1])
  rest = rest.replace(notPattern, '')
  const attrPattern = /\[([a-zA-Z0-9_-]+)(?:=["']?([^"'\]]*)["']?)?\]/g
  while ((match = attrPattern.exec(rest)) !== null) {
    const value = element.getAttribute(match[1])
    if (match[2] === undefined) {
      if (value === null) return false
    } else if (value !== match[2]) {
      return false
    }
  }
  rest = rest.replace(attrPattern, '')
  for (const inner of nots) {
    if (matchesSelector(element, inner)) return false
  }
  // 剩下的伪类只认 `:disabled`（有 disabled 属性即命中）；别的伪类不在这份夹具的范围里。
  const pseudos = []
  const pseudoPattern = /:([a-zA-Z-]+)/g
  while ((match = pseudoPattern.exec(rest)) !== null) pseudos.push(match[1])
  rest = rest.replace(pseudoPattern, '')
  for (const name of pseudos) {
    if (name === 'disabled') {
      if (!element.hasAttribute('disabled')) return false
    } else {
      return false
    }
  }
  if (rest.startsWith('.')) {
    const own = String(element.className ?? '').split(/\s+/).filter(Boolean)
    return rest.slice(1).split('.').every((name) => own.includes(name))
  }
  if (rest === '') return true
  return element.tagName.toLowerCase() === rest.toLowerCase()
}

/** 最小元素：标签、属性、孩子、事件（带冒泡）、几何。 */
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
  /** 冒泡派发：先在目标上跑，再逐级往上（`stopPropagation` 停住）。 */
  dispatchEvent(event) {
    const original = event ?? { type: '' }
    const effective = {
      preventDefault() {},
      stopPropagation() {},
      ...original,
      target: original.target ?? this,
      currentTarget: this,
      _stopped: false,
    }
    effective.stopPropagation = () => {
      effective._stopped = true
    }
    let current = this
    while (current !== null && current !== undefined) {
      effective.currentTarget = current
      for (const listener of [...(current.listeners?.get(effective.type) ?? [])]) listener(effective)
      if (effective._stopped) break
      current = current.parentElement
    }
    return true
  }
  click() {
    this.dispatchEvent({ type: 'click' })
  }
  focus() {
    // 真浏览器里 `focus()` 会改 `document.activeElement`；行为层（焦点进入/归还、
    // Tab 循环）靠它判断焦点在不在浮层里，所以夹具必须跟上。
    if (this.ownerDocument !== null && this.ownerDocument !== undefined) this.ownerDocument.activeElement = this
    this.dispatchEvent({ type: 'focus' })
  }
  /** 记录滚动（`reveal()` 只在有它时滚动；测试看有没有传 behavior）。 */
  scrollIntoView(options) {
    this.scrollCalls = this.scrollCalls ?? []
    this.scrollCalls.push(options ?? null)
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
 * 建侧栏的行列表。
 *
 * `wrapped` 选 0.2.x 的包裹形状（`<div class="panelEntry"><button aria-label=…></button>
 * <button class="panelUnpin"></button></div>`），`launcher` 加外壳自己的「更多」启动器。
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
    unpin.setAttribute('aria-label', `Unpin ${label}`)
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

/** 装一份最小 document（`nav` + `body` + `head` + 查询 + 事件）。 */
function createDocument(nav, options) {
  const body = new Element('BODY')
  const documentElement = new Element('HTML')
  const styles = []
  const head = new Element('HEAD')
  head.appendChild = (node) => {
    styles.push(node)
    node.parentElement = head
    head.children.push(node)
    return node
  }
  const docListeners = new Map()
  const menuItems = options.menuItems ?? []
  const documentStub = {
    body,
    documentElement,
    head,
    // 初始焦点：不是任何控件（`focusQuietly` / `restore` 之前的捕获目标）。
    activeElement: body,
    createElement(tag) {
      const node = new Element(tag, documentStub)
      node.ownerDocument = documentStub
      return node
    },
    querySelectorAll(selector) {
      if (selector === 'nav') return [nav]
      if (selector === '[role="menuitem"]') return menuItems
      return body.querySelectorAll(selector)
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null
    },
    addEventListener(type, listener) {
      const set = docListeners.get(type) ?? new Set()
      set.add(listener)
      docListeners.set(type, set)
    },
    removeEventListener(type, listener) {
      docListeners.get(type)?.delete(listener)
    },
    dispatchEvent(event) {
      const effective = {
        preventDefault() {},
        stopPropagation() {},
        ...event,
      }
      for (const listener of [...(docListeners.get(effective.type) ?? [])]) listener(effective)
      return true
    },
    __listeners: docListeners,
    __menuItems: menuItems,
  }
  // 外壳侧栏是宿主文档里的节点：`focus()` 要靠 ownerDocument 记 activeElement。
  const attach = (node) => {
    node.ownerDocument = documentStub
    for (const child of node.children) attach(child)
  }
  attach(nav)
  return { documentStub, body, documentElement, styles, docListeners }
}

function createStorage(options) {
  const store = new Map()
  if (options.rawHidden !== undefined) store.set(MIRROR_KEY, options.rawHidden)
  else if (options.hidden !== undefined) store.set(MIRROR_KEY, JSON.stringify(options.hidden))
  if (options.rawCollection !== undefined) store.set(COLLECTION_MIRROR_KEY, options.rawCollection)
  else if (options.collection !== undefined) store.set(COLLECTION_MIRROR_KEY, JSON.stringify(options.collection))
  return {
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
}

const okJson = (doc) => ({ ok: true, status: 200, json: async () => doc })

/** React 桩：`createElement` 造树、`useMemo` 直接算、`useSyncExternalStore` 读快照。 */
function createReactStub() {
  const stub = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useMemo: (factory) => factory(),
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  return stub
}

/**
 * 起一份环境并挂载左侧面板。
 *
 * 全局 `document` / `window` / `fetch` / `MutationObserver` 都在这里装上，`restore()`
 * 会卸掉并清理所有句柄 —— 测试用 `withLeftpanel()` 包着跑，不怕泄漏到下一个用例。
 */
export function createEnv(options = {}) {
  const rows = options.rows ?? (options.entries ?? []).map((entry) => entry.label ?? entry.id)
  const nav = options.nav ?? buildSidebar(rows, { wrapped: options.wrapped, launcher: options.launcher })
  const { documentStub, body, documentElement, styles, docListeners } = createDocument(nav, options)
  const storage = createStorage(options)
  const fetchCalls = []
  const fetchImpl = options.fetchImpl ?? (() => Promise.reject(new Error('no host in this test')))
  const handles = []
  const effects = []
  const slotRegistrations = []
  const localeRegistrations = []
  const slotListeners = []
  const localeListeners = []
  const layoutCalls = []
  const observers = []

  const windowStub = {
    localStorage: storage,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: undefined,
    innerWidth: 1440,
    innerHeight: 900,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  if (options.reducedMotion === true) {
    windowStub.matchMedia = (query) => ({ matches: query === '(prefers-reduced-motion: reduce)', media: query })
  }
  if (options.rail === true) {
    nav.getBoundingClientRect = () => ({ x: 0, y: 100, width: 64, height: 36, top: 100, right: 64, bottom: 136, left: 0 })
  }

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

  let localeApi
  if (options.locale !== false) {
    const dictionary = options.dictionary ?? {}
    localeApi = {
      register(namespace, dictionaries) {
        localeRegistrations.push({ namespace, dictionaries })
        return () => {}
      },
      bind(namespace) {
        return (key) => (key in dictionary ? dictionary[key] : `${namespace}.${key}`)
      },
      subscribe(listener) {
        localeListeners.push(listener)
        return () => {}
      },
    }
  }

  const layout = {
    selectPanel(id) {
      layoutCalls.push(id)
      if (options.layoutThrows === true) throw new Error('no layout')
    },
  }

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.target = null
      this.disconnected = false
      observers.push(this)
    }
    observe(target, init) {
      this.target = target
      this.init = init
      this.disconnected = false
    }
    disconnect() {
      this.disconnected = true
    }
  }

  const ctx = {
    slots: slotApi,
    ...(localeApi === undefined ? {} : { locale: localeApi }),
    layout,
    effect(factory, label) {
      effects.push(label ?? 'unnamed')
      const dispose = factory()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    logger: { warn: () => {} },
  }

  const globals = {
    document: globalThis.document,
    window: globalThis.window,
    fetch: globalThis.fetch,
    MutationObserver: globalThis.MutationObserver,
  }
  globalThis.document = documentStub
  globalThis.window = windowStub
  globalThis.fetch = (url, init) => {
    fetchCalls.push({ url, init })
    return fetchImpl(url, init)
  }
  if (options.observer !== false) globalThis.MutationObserver = FakeMutationObserver

  function mount(overrides = {}) {
    const handle = mountLeftpanel({ ...ctx, ...overrides }, { react: createReactStub() })
    handles.push(handle)
    return handle
  }

  const handle = mount()

  const collectionRow = () => nav.children.find((node) => node.getAttribute(COLLECTION_ATTR) !== null) ?? null
  const card = () => body.children.find((node) => node.getAttribute(CARD_ATTR) !== null) ?? null

  const run = {
    nav,
    body,
    documentStub,
    documentElement,
    docListeners,
    styles,
    localStorage: storage,
    slotRegistrations,
    localeRegistrations,
    slotListeners,
    localeListeners,
    effects,
    layoutCalls,
    fetchCalls,
    observers,
    handle,
    mount,
    collectionRow,
    card,
    snapshot: () => handle.view.getSnapshot(),
    renderSection: (t) => {
      const section = slotRegistrations.find((entry) => entry.options.name === 'settings.section')
      assert.ok(section, 'the plugin must register its settings section')
      return section.component(t === undefined ? {} : { t })
    },
    bumpSlots: () => {
      for (const listener of [...slotListeners]) listener()
    },
    bumpLocale: () => {
      for (const listener of [...localeListeners]) listener()
    },
    flush: () => new Promise((resolve) => setTimeout(resolve, 0)),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    restore() {
      for (const item of handles) {
        try {
          item.dispose()
        } catch {
          // 测试里已经 dispose 过就不再管。
        }
      }
      for (const [key, value] of Object.entries(globals)) {
        if (value === undefined) delete globalThis[key]
        else globalThis[key] = value
      }
    },
  }
  return run
}

/** 跑一段测试体，结束后一定还原全局与句柄。 */
export async function withLeftpanel(options, body) {
  const run = createEnv(options)
  try {
    await body(run)
  } finally {
    run.restore()
  }
}

/** 侧栏行现在的样子（排除注入的集合行与「更多」启动器）。 */
export function reportRows(nav, { includeLauncher = false } = {}) {
  return [...nav.children]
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
    .map(({ label, hidden }) => ({ label, hidden }))
}

/** 在 React 桩树里深搜（`createElement` 造的节点）。 */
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

export { okJson }
