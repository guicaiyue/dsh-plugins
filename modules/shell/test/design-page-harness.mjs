// modules/shell/test/design-page-harness.mjs —— 设计系统页 jsdom 测试的共用装配（不是测试文件）。
//
// 为什么用 jsdom + 真 React：设计系统页是「真实组件 + 真实状态 + 真实构建产物」，
// 假 React 树测不到 hook、受控输入、portal 对话框与焦点恢复。这里：
//   - 在进程里起一份 jsdom，把 window/document 等挂到 globalThis（React 19 需要）；
//   - 用 `react` 的开发构建（act 只在开发构建里）；NODE_ENV 必须在 import react 前设置；
//   - 加载真实构建产物 `dist/client.DesignSystemPage.js` 与共享块 `dist/client.src.js`
//     （`window.__ModuleLoader__.load` 注册，factory 的 require 只允许宿主模块表里的名字）；
//   - `@deepseek-ai/dsh-client-ui-primitives` 用**行为等价的替身**：`useModalLayer`
//     （初始聚焦 data-modal-autofocus → 首个可聚焦 → 对话框；Escape 只关最上层；
//     Tab 在首尾回绕；关闭后焦点还给打开前的控件）与 `useDismissOnOutsidePointer`
//     照宿主源码语义实现。真实实现由浏览器 e2e 验证；这里不引宿主包（它的 lib 是
//     loader 懒加载块，Node 里 import 不了）。
//   - `createFakeLibrary()` 是宿主 `/api/harness/design-library` 的内存替身（list/get/
//     preview/guide/create/update/delete，含 409 冲突、401/503、墓碑 + 同 id 恢复），
//     让页面走真实的 fetch 客户端代码。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'

process.env.NODE_ENV = 'development'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
export const DIST_DIR = path.join(ROOT, 'packages/dsh-harness/dist')
export const PAGE_CHUNK = path.join(DIST_DIR, 'client.DesignSystemPage.js')
export const SHARED_CHUNK = path.join(DIST_DIR, 'client.src.js')
export const BUILD_HINT = '缺少 packages/dsh-harness/dist 产物；先跑 `pnpm -s nx run dsh-harness:build`'
export const BRIDGE_KEY = Symbol.for('dsh-harness.theme.bridge')
export const PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'"

export const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
})
export const win = dom.window
for (const key of [
  'window',
  'document',
  'HTMLElement',
  'HTMLIFrameElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLTextAreaElement',
  'HTMLSelectElement',
  'Element',
  'Node',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'CustomEvent',
  'MutationObserver',
  'DocumentFragment',
  'SVGElement',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'NodeFilter',
  'DOMParser',
  'HTMLDivElement',
]) {
  if (win[key] !== undefined) globalThis[key] = win[key]
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

export const React = await import('react')
export const jsxRuntime = await import('react/jsx-runtime')
const ReactDOM = await import('react-dom')
const { createRoot } = await import('react-dom/client')
export const act = React.act
export { createRoot }

// ---------------------------------------------------------------------------
// IntersectionObserver 替身：jsdom 没有布局，缩略图懒加载默认不触发，测试显式 `intersect`
// ---------------------------------------------------------------------------

export const intersectionObservers = new Set()

class FakeIntersectionObserver {
  constructor(callback) {
    this.callback = callback
    this.targets = new Set()
    intersectionObservers.add(this)
  }

  observe(target) {
    this.targets.add(target)
  }

  unobserve(target) {
    this.targets.delete(target)
  }

  disconnect() {
    this.targets.clear()
    intersectionObservers.delete(this)
  }
}

globalThis.IntersectionObserver = FakeIntersectionObserver
win.IntersectionObserver = FakeIntersectionObserver

/** 触发某个元素（例如卡片的 `[data-gallery-shot]`）进入 / 离开视口。 */
export async function intersect(element, isIntersecting = true) {
  assert.ok(element, '找不到要触发相交的元素')
  await act(async () => {
    for (const observer of [...intersectionObservers]) {
      if (!observer.targets.has(element)) continue
      observer.callback(
        [{ target: element, isIntersecting, intersectionRatio: isIntersecting ? 1 : 0 }],
        observer,
      )
    }
  })
  await settle()
}

/** 触发容器里全部画廊缩略图进入 / 离开视口。 */
export async function intersectAll(container, isIntersecting = true) {
  const targets = [...container.querySelectorAll('[data-gallery-shot]')]
  await act(async () => {
    for (const observer of [...intersectionObservers]) {
      const entries = [...observer.targets]
        .filter((target) => targets.includes(target))
        .map((target) => ({
          target,
          isIntersecting,
          intersectionRatio: isIntersecting ? 1 : 0,
        }))
      if (entries.length > 0) observer.callback(entries, observer)
    }
  })
  await settle()
}

// ---------------------------------------------------------------------------
// 宿主 primitives 的行为等价替身（见文件头）
// ---------------------------------------------------------------------------

function createPrimitives() {
  const layers = new WeakMap()
  const focusableSelector =
    'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]'
  const menuPopupSelector = '[data-menu-popup], [role="menu"]'
  const focusWithoutRing = (element) => {
    try {
      element.focus({ preventScroll: true })
    } catch {
      element.focus()
    }
  }
  function useModalLayer(dialog, open, onClose) {
    const close = React.useRef(onClose)
    const pendingRestore = React.useRef(undefined)
    close.current = onClose
    React.useLayoutEffect(() => {
      const target = pendingRestore.current
      pendingRestore.current = undefined
      const element = dialog.current
      if (
        !open &&
        element !== null &&
        element.contains(element.ownerDocument.activeElement) &&
        target?.isConnected &&
        !target.closest('[inert], [hidden]')
      ) {
        focusWithoutRing(target)
      }
      if (!open || element === null) return
      const doc = element.ownerDocument
      const previous = doc.activeElement
      const stack = layers.get(doc) ?? []
      layers.set(doc, stack)
      const layer = { element, close: () => close.current() }
      stack.push(layer)
      const initial =
        element.querySelector('[data-modal-autofocus]') ??
        element.querySelector(focusableSelector) ??
        element
      if (!element.contains(doc.activeElement)) focusWithoutRing(initial)
      const keydown = (event) => {
        if (
          stack.at(-1) !== layer ||
          event.defaultPrevented ||
          event.ctrlKey ||
          event.altKey ||
          event.metaKey
        ) {
          return
        }
        if (event.key === 'Escape' && !event.shiftKey) {
          event.preventDefault()
          if (!event.repeat) close.current()
        }
        if (event.key !== 'Tab') return
        if (doc.activeElement?.closest(menuPopupSelector)) return
        const items = [...element.querySelectorAll(focusableSelector)].filter(
          (item) => !item.closest('[inert], [hidden]'),
        )
        const first = items[0] ?? element
        const last = items.at(-1) ?? element
        const atEdge = event.shiftKey ? doc.activeElement === first : doc.activeElement === last
        if (
          doc.activeElement === element ||
          !element.contains(doc.activeElement) ||
          atEdge
        ) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
        }
      }
      doc.addEventListener('keydown', keydown)
      return () => {
        const wasTop = stack.at(-1) === layer
        stack.splice(stack.indexOf(layer), 1)
        doc.removeEventListener('keydown', keydown)
        if (stack.length === 0) layers.delete(doc)
        if (wasTop) {
          const target = previous instanceof win.HTMLElement && previous.isConnected ? previous : stack.at(-1)?.element
          if (target !== undefined) {
            pendingRestore.current = target
            focusWithoutRing(target)
          }
        }
      }
    }, [dialog, open])
  }
  function useDismissOnOutsidePointer(root, open, setOpen, portal) {
    React.useEffect(() => {
      if (!open) return
      const closeOutside = (event) => {
        if (
          event.target instanceof win.Node &&
          root.current?.contains(event.target) !== true &&
          portal?.current?.contains(event.target) !== true
        ) {
          setOpen(false)
        }
      }
      document.addEventListener('pointerdown', closeOutside)
      return () => document.removeEventListener('pointerdown', closeOutside)
    }, [root, open, setOpen, portal])
  }
  return {
    useModalLayer,
    useDismissOnOutsidePointer,
    closeTopModal() {},
    isBehindModal() {
      return false
    },
    modalSelector: '[role="dialog"][aria-modal="true"]',
    menuPopupSelector,
  }
}

// ---------------------------------------------------------------------------
// 加载真实构建产物
// ---------------------------------------------------------------------------

let cachedPage = null

export function loadPageChunk() {
  if (cachedPage !== null) return cachedPage
  assert.ok(fs.existsSync(PAGE_CHUNK), BUILD_HINT)
  assert.ok(fs.existsSync(SHARED_CHUNK), BUILD_HINT)
  const registrations = new Map()
  win.__ModuleLoader__ = {
    load(registration) {
      registrations.set(registration.chunk, registration)
    },
  }
  for (const file of [SHARED_CHUNK, PAGE_CHUNK]) {
    vm.runInThisContext(fs.readFileSync(file, 'utf8'), { filename: path.basename(file) })
  }
  const primitives = createPrimitives()
  const requiredShared = []
  const shared = registrations.get('client.src.js').factory((specifier) => {
    requiredShared.push(specifier)
    if (specifier === 'react') return React
    if (specifier === 'react/jsx-runtime') return jsxRuntime
    if (specifier === 'react-dom') return ReactDOM
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives') return primitives
    throw new Error(`共享块 require 了不允许的模块：${specifier}`)
  })
  const requiredPage = []
  const page = registrations.get('client.DesignSystemPage.js').factory((specifier) => {
    requiredPage.push(specifier)
    if (specifier === 'react') return React
    if (specifier === 'react/jsx-runtime') return jsxRuntime
    if (specifier === './client.src.js') return shared
    throw new Error(`页面块 require 了不允许的模块：${specifier}`)
  })
  cachedPage = { page, requiredPage, requiredShared }
  return cachedPage
}

// ---------------------------------------------------------------------------
// 事件与等待辅助
// ---------------------------------------------------------------------------

export async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

/** 等一拍真实计时（页面里的 requestAnimationFrame 回调：焦点转移、滚动到顶等）。 */
export async function settleFrame(delayMs = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  })
  await settle()
}

// ---------------------------------------------------------------------------
// 视口替身（jsdom 没有布局）：页面用 matchMedia 决定窄屏抽屉 / 紧凑分页，测试按查询注入命中值
// ---------------------------------------------------------------------------

const nativeMatchMedia = typeof win.matchMedia === 'function' ? win.matchMedia.bind(win) : null

/**
 * 按查询覆盖 `window.matchMedia` 的命中结果（未列出的查询走 jsdom 原生结果，通常是 false）。
 * 例：`stubMatchMedia({ '(max-width: 860px)': true, '(min-width: 1101px)': false })`。
 */
export function stubMatchMedia(overrides) {
  win.matchMedia = (query) => {
    const matches = Object.prototype.hasOwnProperty.call(overrides, query)
      ? overrides[query] === true
      : (nativeMatchMedia?.(query).matches ?? false)
    const listeners = new Set()
    return {
      media: query,
      matches,
      onchange: null,
      addEventListener: (type, listener) => {
        if (type === 'change') listeners.add(listener)
      },
      removeEventListener: (type, listener) => {
        listeners.delete(listener)
      },
      addListener: (listener) => listeners.add(listener),
      removeListener: (listener) => listeners.delete(listener),
      dispatchEvent: () => true,
    }
  }
}

/** 还原原生 `window.matchMedia`（mountPage 的 unmount 也会调它，防止跨用例串味）。 */
export function restoreMatchMedia() {
  if (nativeMatchMedia !== null) win.matchMedia = nativeMatchMedia
  else delete win.matchMedia
}

export async function click(element, label = '元素') {
  assert.ok(element, `找不到可点击的${label}`)
  await act(async () => {
    element.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  await settle()
}

export async function setInput(element, value, label = '输入框') {
  assert.ok(element, `找不到${label}`)
  const proto = element.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
  await act(async () => {
    setter.call(element, value)
    element.dispatchEvent(new win.Event('input', { bubbles: true }))
  })
  await settle()
}

export async function selectOption(element, value, label = '下拉框') {
  assert.ok(element, `找不到${label}`)
  const setter = Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype, 'value').set
  await act(async () => {
    setter.call(element, value)
    element.dispatchEvent(new win.Event('change', { bubbles: true }))
  })
  await settle()
}

export async function pressKey(key, options = {}) {
  await act(async () => {
    document.dispatchEvent(
      new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }),
    )
  })
  await settle()
}

export function jsonResponse(body, status = 200, contentType = 'application/json') {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': contentType },
  })
}

export function textResponse(body, status) {
  return new Response(body, { status, headers: { 'content-type': 'text/plain' } })
}

/** 查找根视图的标签按钮（限定在设计系统视图标签栏，避免与页面内 SegmentedControl 的 tab 混）。 */
export function rootTabs(container) {
  return [...container.querySelectorAll('[role="tablist"][aria-label="设计系统视图"] [role="tab"]')]
}

/** 点击某个根视图标签。 */
export async function switchView(container, label) {
  const tab = rootTabs(container).find((item) => item.textContent === label)
  assert.ok(tab, `找不到视图标签「${label}」`)
  await click(tab, `视图标签「${label}」`)
}

/** 「组件与规范」内的二级目录项（组件浏览 / 基础规范 / 页面检查）。 */
export function componentNavItems(container) {
  return [...container.querySelectorAll('[data-components-nav] [data-components-nav-item]')]
}

/** 点开「组件与规范」的某个二级分段（browser / rules / usage）。 */
export async function openComponentsSection(container, id) {
  const item = componentNavItems(container).find((entry) => entry.getAttribute('data-components-nav-item') === id)
  assert.ok(item, `找不到二级目录项「${id}」`)
  await click(item, `二级目录「${id}」`)
}

/** 当前选中的契约行（`aria-current="true"`）。 */
export function selectedComponentItem(container) {
  return container.querySelector('[data-component-list] [data-component-item][aria-current="true"]')
}

/** 契约目录里当前渲染的行（分页后只有一页）。 */
export function componentItems(container) {
  return [...container.querySelectorAll('[data-component-list] [data-component-item]')]
}

/** 按契约名找目录行。 */
export function componentByName(container, name) {
  return container.querySelector(
    `[data-component-list] [data-component-item][data-component-name="${name}"]`,
  )
}

/**
 * 选中某个契约：目录每页 `CONTRACT_PAGE_SIZE` 项，非首页的契约要先检索再点，
 * 点完把检索词清掉（需要保留检索词的用例自己 setInput，不要用这个）。
 */
export async function pickContract(container, name) {
  const search = container.querySelector('input[aria-label="搜索组件"]')
  assert.ok(search, '组件检索框')
  await setInput(search, name, '组件检索')
  const row = componentByName(container, name)
  assert.ok(row, `检索「${name}」后目录里应出现该项`)
  await click(row, `契约 ${name}`)
  await setInput(search, '', '组件检索')
}

/** 当前契约详情里某个字段容器。 */
export function contractField(container, field) {
  return container.querySelector(`[data-contract-detail] [data-contract-field="${field}"]`)
}

// ---------------------------------------------------------------------------
// 运行时桥替身
// ---------------------------------------------------------------------------

export function createBridge(options = {}) {
  const listeners = new Set()
  const state = {
    design: options.design ?? 'stone',
    colorScheme: options.colorScheme ?? 'light',
    host: options.host ?? 'connected',
    storage: options.storage ?? 'available',
    error: options.error ?? null,
  }
  let snapshot = { ...state }
  const selectCalls = []
  const notify = () => {
    snapshot = { ...state }
    for (const listener of [...listeners]) listener()
  }
  const bridge = {
    Selector: function StubSelector({ variant }) {
      return React.createElement(
        'div',
        { 'data-stub-selector': variant ?? 'default' },
        `选择器：${snapshot.design}`,
      )
    },
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    select: (id) => {
      selectCalls.push(id)
      if (options.rejectSelect === true) return false
      state.design = id
      notify()
      return true
    },
    translate: options.translate ?? (() => undefined),
  }
  return {
    bridge,
    selectCalls,
    get design() {
      return state.design
    },
    get colorScheme() {
      return state.colorScheme
    },
    get host() {
      return state.host
    },
    setColorScheme(mode) {
      state.colorScheme = mode
      notify()
    },
    setHost(status) {
      state.host = status
      notify()
    },
    setError(message) {
      state.error = message
      notify()
    },
  }
}

// ---------------------------------------------------------------------------
// 挂载 / 卸载页面
// ---------------------------------------------------------------------------

const nativeFetch = globalThis.fetch

/**
 * 挂载真实页面块。`bridge` 为 null 时不安装运行时桥（测「桥未安装」提示）。
 * `fetchImpl` 是页面全局 fetch 的替身（通常是 createFakeLibrary().fetchImpl）。
 */
export async function mountPage(options = {}) {
  const { page, requiredPage, requiredShared } = loadPageChunk()
  if (options.bridge === null || options.bridge === undefined) {
    delete globalThis[BRIDGE_KEY]
  } else {
    globalThis[BRIDGE_KEY] = options.bridge
  }
  const fetchCalls = []
  globalThis.fetch =
    options.fetchImpl ??
    (async (input) => {
      fetchCalls.push(String(input))
      return jsonResponse({ ok: false, error: { code: 'not-found', message: '没有 fetch 替身' } }, 404)
    })
  const container = document.createElement('div')
  container.setAttribute('data-test-mount', '')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(React.createElement(page.DesignSystemPage))
  })
  await settle()
  return {
    container,
    root,
    requiredPage,
    requiredShared,
    fetchCalls,
    async unmount() {
      await act(async () => {
        root.unmount()
      })
      container.remove()
      delete globalThis[BRIDGE_KEY]
      globalThis.fetch = nativeFetch
      restoreMatchMedia()
    },
  }
}

// ---------------------------------------------------------------------------
// 宿主资料库路由的内存替身（与 modules/shell/src/host/design-library 语义一致的部分）
// ---------------------------------------------------------------------------

export const DESIGN_PAPER = {
  id: 'paper',
  name: '纸本',
  tags: ['按钮'],
  aliases: ['paper'],
  summary: '暖纸色、大圆角',
  usage: '适合内容型页面',
  caution: '',
  hint: '',
  inspiration: '纸本手帐',
  related: ['stone'],
  createdAt: 1000,
  updatedAt: 1000,
}

export const DESIGN_MINE = {
  id: 'mine',
  name: '我的条目',
  tags: ['弹窗'],
  aliases: [],
  summary: '个人条目摘要',
  usage: '',
  caution: '仅个人使用',
  hint: '提示',
  inspiration: '',
  related: ['paper'],
  createdAt: 2000,
  updatedAt: 3000,
}

export const PAPER_DEMO_HTML =
  '<!doctype html><html><head><title>纸本示例</title></head><body><button>纸本按钮</button></body></html>'
export const MINE_DEMO_HTML = '<div class="mine-demo">未审示例（不应执行）</div>'

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

/**
 * 创建资料库替身。返回 `fetchImpl` 与可观察的 `calls`，以及 `setDeny/setUnavailable/setConflictNext`。
 * 初始：内置已审 `paper`（rev 0）与个人未审 `mine`（rev 2）。
 */
export function createFakeLibrary(options = {}) {
  const records = new Map()
  const calls = []
  let deny = options.deny === true
  let unavailable = options.unavailable === true
  let previewUnavailable = options.previewUnavailable === true
  let conflictNext = 0
  let sequence = 0
  const initial = options.initial ?? [
    { design: DESIGN_PAPER, prompt: '纸本提示词：暖纸色、大圆角。', demoHtml: PAPER_DEMO_HTML, reviewed: true, origin: 'builtin', revision: 0 },
    { design: DESIGN_MINE, prompt: '我的提示词：弹窗示例。', demoHtml: MINE_DEMO_HTML, reviewed: false, origin: 'user', revision: 2 },
  ]
  for (const entry of initial) records.set(entry.design.id, clone(entry))

  const viewOf = (record) => ({
    ...record.design,
    origin: record.origin,
    source: record.origin,
    reviewStatus: record.reviewed ? 'reviewed' : 'unreviewed',
    edited: record.origin === 'builtin' && record.revision > 0,
    revision: record.revision,
  })
  const visible = () => [...records.values()].filter((record) => record.deleted !== true)
  const isVisible = (id) => {
    const record = records.get(id)
    return record !== undefined && record.deleted !== true
  }
  const tags = () => {
    const counts = new Map()
    for (const record of visible()) {
      for (const tag of record.design.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
    return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
  }
  const previewOf = (record) => {
    const id = record.design.id
    const base = {
      id,
      name: record.design.name,
      revision: record.revision,
      origin: record.origin,
      source: record.origin,
      reviewStatus: record.reviewed ? 'reviewed' : 'unreviewed',
    }
    const signals = {
      hasScript: /<script/i.test(record.demoHtml),
      hasForm: /<form/i.test(record.demoHtml),
      hasIframe: /<iframe/i.test(record.demoHtml),
      hasInlineHandler: /\son[a-z]+\s*=/i.test(record.demoHtml),
      hasJavascriptUrl: /javascript:/i.test(record.demoHtml),
      externalUrls: [],
    }
    if (record.reviewed) {
      return {
        ...base,
        executable: true,
        mode: 'sandboxed-iframe',
        html: record.demoHtml,
        sourceText: null,
        sandbox: 'allow-scripts',
        csp: PREVIEW_CSP,
        bytes: record.demoHtml.length,
        signals,
      }
    }
    return {
      ...base,
      executable: false,
      mode: 'source',
      html: null,
      sourceText: record.demoHtml,
      sandbox: null,
      csp: null,
      bytes: record.demoHtml.length,
      signals,
    }
  }

  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input), 'http://localhost')
    const pathName = url.pathname.replace('/api/harness/design-library', '')
    const method = init.method ?? 'GET'
    const query = Object.fromEntries(url.searchParams)
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null
    calls.push({ path: pathName, method, query, body })
    if (deny) return textResponse('unauthorized', 401)
    if (unavailable) return textResponse('authentication unavailable', 503)
    if (previewUnavailable && pathName === '/preview') return textResponse('preview unavailable', 503)

    const err = (status, code, message) => jsonResponse({ ok: false, error: { code, message } }, status)
    const find = (key) => {
      const raw = String(key ?? '').trim()
      if (isVisible(raw)) return records.get(raw)
      return visible().find((record) => record.design.name === raw) ?? null
    }
    const assertNameFree = (name, exceptId) => {
      for (const record of visible()) {
        if (record.design.id !== exceptId && record.design.name === name) {
          return err(409, 'duplicate-name', `已有一个同名的设计：${name}`)
        }
      }
      return null
    }
    const fieldsOf = (source, base) => {
      const pick = (key, fallback) => (source[key] === undefined ? fallback : source[key])
      return {
        name: pick('name', base?.name ?? ''),
        tags: pick('tags', base?.tags ?? []),
        aliases: pick('aliases', base?.aliases ?? []),
        related: pick('related', base?.related ?? []),
        summary: pick('summary', base?.summary ?? ''),
        usage: pick('usage', base?.usage ?? ''),
        caution: pick('caution', base?.caution ?? ''),
        hint: pick('hint', base?.hint ?? ''),
        inspiration: pick('inspiration', base?.inspiration ?? ''),
      }
    }

    if (method === 'GET' && pathName === '/list') {
      const q = String(query.q ?? '').trim().toLowerCase()
      const tag = String(query.tag ?? '').trim()
      const offset = Math.max(0, Number(query.offset ?? 0) || 0)
      const limit = Math.max(1, Number(query.limit ?? 24) || 24)
      const all = visible()
      const filtered = all.filter((record) => {
        if (tag !== '' && !(record.design.tags ?? []).includes(tag)) return false
        if (q === '') return true
        const haystack = [record.design.id, record.design.name, record.design.summary, ...(record.design.tags ?? []), ...(record.design.aliases ?? [])]
          .join(' ')
          .toLowerCase()
        return haystack.includes(q)
      })
      return jsonResponse({
        ok: true,
        value: {
          designs: filtered.slice(offset, offset + limit).map(viewOf),
          total: filtered.length,
          libraryTotal: all.length + 973,
          offset,
          limit,
          mode: q === '' ? 'all' : 'keyword',
          tags: tags(),
        },
      })
    }
    if (method === 'GET' && pathName === '/get') {
      const record = find(query.id)
      if (record === null) return err(404, 'not-found', `没找到设计「${String(query.id ?? '')}」`)
      return jsonResponse({
        ok: true,
        value: {
          design: viewOf(record),
          prompt: record.prompt,
          related: (record.design.related ?? []).map((ref) => {
            const target = find(ref)
            return target === null ? { ref, resolved: false } : { ref, resolved: true, id: target.design.id, name: target.design.name }
          }),
        },
      })
    }
    if (method === 'GET' && pathName === '/preview') {
      const record = find(query.id)
      if (record === null) return err(404, 'not-found', `没找到设计「${String(query.id ?? '')}」`)
      return jsonResponse({ ok: true, value: previewOf(record) })
    }
    if (method === 'GET' && pathName === '/guide') {
      return jsonResponse({ ok: true, value: { text: '设计库使用指南：先检索，再看详情，预览在沙箱里执行。', available: true } })
    }
    if (method === 'POST' && pathName === '/create') {
      if (String(body?.name ?? '').trim() === '' || String(body?.prompt ?? '').trim() === '' || String(body?.demoHtml ?? '').trim() === '') {
        return err(400, 'invalid', 'name、prompt、demoHtml 必填')
      }
      const requestedId = String(body.id ?? '').trim()
      let id
      if (requestedId !== '') {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(requestedId)) return err(400, 'invalid-id', `id 不合法：${requestedId}`)
        if (isVisible(requestedId)) return err(409, 'id-exists', `id 已存在：${requestedId}`)
        id = requestedId
      } else {
        sequence += 1
        id = `user-${String(sequence)}`
        while (records.has(id)) {
          sequence += 1
          id = `user-${String(sequence)}`
        }
      }
      const duplicate = assertNameFree(String(body.name).trim(), id)
      if (duplicate !== null) return duplicate
      const existing = records.get(id)
      const revision = (existing?.revision ?? 0) + 1
      const now = 5000 + calls.length
      const design = {
        id,
        ...fieldsOf(body, null),
        createdAt: existing?.design.createdAt ?? now,
        updatedAt: now,
      }
      design.name = design.name.trim()
      const record = {
        design,
        prompt: String(body.prompt),
        demoHtml: String(body.demoHtml),
        reviewed: false,
        origin: existing?.origin ?? 'user',
        revision,
      }
      records.set(id, record)
      return jsonResponse({ ok: true, value: { design: viewOf(record), revision } })
    }
    if (method === 'POST' && pathName === '/update') {
      const id = String(body?.id ?? '').trim()
      const record = find(id)
      if (record === null) return err(404, 'not-found', `没找到设计「${id}」`)
      const expected = body?.expectedRevision
      const conflict = conflictNext > 0 || expected !== record.revision
      if (conflictNext > 0) conflictNext -= 1
      if (conflict) {
        return err(409, 'revision-conflict', `版本冲突：期望 revision ${String(expected)}，当前是 ${String(record.revision)}；请刷新后重试`)
      }
      if (String(body.name ?? '').trim() === '' || String(body.prompt ?? '').trim() === '' || String(body.demoHtml ?? '').trim() === '') {
        return err(400, 'invalid', 'name、prompt、demoHtml 必填')
      }
      const duplicate = assertNameFree(String(body.name).trim(), record.design.id)
      if (duplicate !== null) return duplicate
      const now = 6000 + calls.length
      const baseDesign = record.design
      const updated = { ...record, design: { ...baseDesign, ...fieldsOf(body, baseDesign), name: String(body.name).trim(), updatedAt: now }, prompt: String(body.prompt), demoHtml: String(body.demoHtml), revision: record.revision + 1 }
      records.set(record.design.id, updated)
      return jsonResponse({ ok: true, value: { design: viewOf(updated), revision: updated.revision } })
    }
    if (method === 'POST' && pathName === '/delete') {
      const id = String(body?.id ?? '').trim()
      const record = find(id)
      if (record === null) return err(404, 'not-found', `没找到设计「${id}」`)
      if (body?.expectedRevision !== record.revision) {
        return err(409, 'revision-conflict', `版本冲突：期望 revision ${String(body?.expectedRevision)}，当前是 ${String(record.revision)}；请刷新后重试`)
      }
      const revision = record.revision + 1
      records.set(record.design.id, { ...record, deleted: true, revision })
      return jsonResponse({ ok: true, value: { deleted: [{ id: record.design.id, name: record.design.name, revision }], missing: [], conflicts: [] } })
    }
    return err(404, 'not-found', `没有替身处理 ${method} ${pathName}`)
  }

  return {
    fetchImpl,
    calls,
    records,
    setDeny(value) {
      deny = value === true
    },
    setUnavailable(value) {
      unavailable = value === true
    },
    setPreviewUnavailable(value) {
      previewUnavailable = value === true
    },
    setConflictNext(count = 1) {
      conflictNext = count
    },
    design(id) {
      const record = records.get(id)
      return record === undefined || record.deleted === true ? null : viewOf(record)
    },
  }
}
