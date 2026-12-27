// modules/context-domains/test/_client-harness.mjs
// 浏览器侧测试的最小运行时：在 node:vm 里跑**真实构建产物**（`packages/dsh-harness/dist/*.js`），
// 并把它们当成 DSH 的模块表来喂 —— 每块都是 `window.__ModuleLoader__.load({id, chunk?, deps?, factory})`，
// `factory(require)` 里的 `require` 由这里解析：
//   - `react` / `react/jsx-runtime` / `react-dom` 给本文件里的小 React 运行时；
//   - `./client.<名字>.js` 走同一套懒加载（按 `deps` 先加载依赖，再 materialize，块只跑一次）。
//
// 为什么要自己写小 React：页面交互（点开关 → POST、拉目录 → 列表）需要 useState / useEffect
// 真的生效。这里实现一个够用的 hooks 运行时（useState / useEffect / useMemo / useCallback /
// useRef / useId，外加 forwardRef / cloneElement / isValidElement —— ui-react 的 Input / Field /
// Tooltip / Checkbox 会用到），换页重渲染按「元素位置路径」保存 hook 状态 —— 对固定结构
//（也是页面实际结构）是稳定的。
//
// 假 DOM（DSG6 阶段 4 起）：`@dsh-harness/ui-react` 组件会挂 ref、`SkillReaderModal` 会做焦点
// 管理（`document.activeElement` / `addEventListener('keydown')` / `querySelectorAll` / `focus()`），
// 所以宿主节点带一组最小的 DOM 方法（属性读取、focus、contains、querySelector(All)、matches、
// getBoundingClientRect），document 上也挂事件监听与 activeElement。断言只依赖 DOM 形状、
// 焦点与网络调用，不依赖这个实现的具体内部结构。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

export const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const rootDir = path.resolve(moduleDir, '../..')
export const distDir = path.join(rootDir, 'packages/dsh-harness/dist')

/** 在渲染出来的树里找节点（宿主元素是 `{ type, props, children }`）。 */
export function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  if (node.children !== undefined) findAll(node.children, predicate, out)
  return out
}

/** 节点的纯文本（递归拼字符串子节点）。 */
export function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.children)
}

/** 一个假事件：组件里用到的字段都有（target / currentTarget / preventDefault / stopPropagation）。 */
export function fakeEvent(overrides = {}) {
  const target = overrides.target ?? {}
  return {
    target,
    currentTarget: overrides.currentTarget ?? target,
    preventDefault() {},
    stopPropagation() {},
    ...overrides,
  }
}

/* ---------------------------------------------------------- 假 DOM 节点 */

/** props → attribute 口径（`class` / `disabled` / `tabindex` / `data-*` 都按真 DOM 的读法）。 */
function attributeOf(node, name) {
  const props = node.props ?? {}
  if (name === 'class') return typeof props.className === 'string' ? props.className : null
  if (name === 'disabled') return props.disabled === true ? '' : null
  if (name === 'checked') return props.checked === true ? '' : null
  if (name === 'href') return typeof props.href === 'string' ? props.href : null
  if (name === 'tabindex') return props.tabIndex === undefined ? null : String(props.tabIndex)
  let value = props[name]
  if (value === undefined && name.startsWith('data-')) {
    const camel = name
      .slice(5)
      .replace(/-([a-z])/g, (_, char) => String(char).toUpperCase())
    value = props[camel]
  }
  if (value === undefined || value === null || value === false) return null
  if (value === true) return ''
  return String(value)
}

/** 宿主节点直接子元素（渲染树里的字符串 / 数组跳过）。 */
function elementChildrenOf(node) {
  const flat = []
  const push = (child) => {
    if (child === null || child === undefined || typeof child === 'boolean') return
    if (Array.isArray(child)) {
      for (const item of child) push(item)
      return
    }
    if (typeof child === 'object' && typeof child.type === 'string') flat.push(child)
  }
  push(node.children)
  return flat
}

/** 选择器里的一个复合选择器（tag / `[attr]` / `[attr="v"]` / `:not(...)` / `:disabled`）。 */
function matchSelectorPart(node, selector) {
  let rest = String(selector ?? '').trim()
  if (rest === '') return false
  const tagMatch = /^([a-zA-Z][\w-]*)/.exec(rest)
  if (tagMatch !== null) {
    if (String(node.type) !== tagMatch[1].toLowerCase()) return false
    rest = rest.slice(tagMatch[0].length)
  }
  while (rest.length > 0) {
    rest = rest.trim()
    if (rest === '') break
    const attr = /^\[([^\]=~^$*|]+)(?:([~^$*|]?=)"?([^"\]]*)"?)?\]/.exec(rest)
    if (attr !== null) {
      const actual = attributeOf(node, attr[1])
      if (actual === null) return false
      if (attr[2] !== undefined && actual !== attr[3]) return false
      rest = rest.slice(attr[0].length)
      continue
    }
    const not = /^:not\((.+?)\)/.exec(rest)
    if (not !== null) {
      if (matchSelectorPart(node, not[1])) return false
      rest = rest.slice(not[0].length)
      continue
    }
    if (rest.startsWith(':disabled')) {
      if (node.props?.disabled !== true) return false
      rest = rest.slice(':disabled'.length)
      continue
    }
    return false
  }
  return true
}

/** 逗号分组的选择器（假 DOM 只认这几种形状，够 `FOCUSABLE_SELECTOR` 与 `[data-*]` 用）。 */
function matchesSelector(node, selector) {
  return String(selector)
    .split(',')
    .some((part) => matchSelectorPart(node, part))
}

/** 子树里的宿主节点（不含 root 自身）。 */
function collectElements(node, out = []) {
  for (const child of elementChildrenOf(node)) {
    out.push(child)
    collectElements(child, out)
  }
  return out
}

function containsNode(root, other) {
  if (other === null || other === undefined) return false
  if (other === root) return true
  if (typeof other !== 'object') return false
  return collectElements(root).includes(other)
}

/** 把 ref 挂到假节点上（对象 ref → `.current`；回调 ref → 直接调）。 */
function attachRef(ref, node) {
  if (ref === null || ref === undefined) return
  if (typeof ref === 'function') ref(node)
  else if (typeof ref === 'object') ref.current = node
}

/**
 * 假 DOM 节点：保留渲染树的 `{ type, props, children }` 形状（findAll / textOf 照旧用），
 * 再补最小 DOM 方法供 ui-react 与阅读弹层使用。
 */
function createHostNode(tag, props, children, doc) {
  const node = {
    type: tag,
    props,
    children,
    tag,
    ownerDocument: doc,
    offsetTop: 0,
    scrollTop: 0,
  }
  node.getAttribute = (name) => attributeOf(node, name)
  node.hasAttribute = (name) => attributeOf(node, name) !== null
  node.focus = () => {
    doc.activeElement = node
  }
  node.blur = () => {
    if (doc.activeElement === node) doc.activeElement = null
  }
  node.contains = (other) => containsNode(node, other)
  node.querySelector = (selector) => collectElements(node).find((el) => matchesSelector(el, selector)) ?? null
  node.querySelectorAll = (selector) => collectElements(node).filter((el) => matchesSelector(el, selector))
  node.matches = (selector) => matchesSelector(node, selector)
  node.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0 })
  node.scrollIntoView = () => {}
  Object.defineProperty(node, 'className', {
    get: () => (typeof props.className === 'string' ? props.className : ''),
  })
  Object.defineProperty(node, 'disabled', {
    get: () => props.disabled === true,
  })
  Object.defineProperty(node, 'tabIndex', {
    get: () => {
      const value = props.tabIndex
      return typeof value === 'number' ? value : value === 0 ? 0 : -1
    },
  })
  return node
}

/** 小 React 运行时（hooks + 渲染；见文件头）。 */
function createMiniReact(document) {
  const instances = new Map()
  const pendingEffects = []
  let active = null
  let currentTree = null
  let root = null
  let requested = false
  let react = null
  let instanceSeq = 0

  const Fragment = Symbol('Fragment')
  const FORWARD_REF = Symbol('ForwardRef')

  function instanceOf(id, type) {
    let instance = instances.get(id)
    if (instance?.type !== type) {
      for (const hook of instance?.hooks ?? []) hook.cleanup?.()
      instanceSeq += 1
      instance = { id, type, uid: instanceSeq, hooks: [], cursor: 0 }
      instances.set(id, instance)
    }
    return instance
  }

  function depsChanged(previous, next) {
    if (previous === undefined || next === undefined) return true
    if (previous.length !== next.length) return true
    return next.some((value, index) => !Object.is(value, previous[index]))
  }

  function useState(initial) {
    const instance = active
    const slot = instance.cursor++
    if (instance.hooks[slot] === undefined) {
      instance.hooks[slot] = { value: typeof initial === 'function' ? initial() : initial }
    }
    const box = instance.hooks[slot]
    const setState = (next) => {
      const value = typeof next === 'function' ? next(box.value) : next
      if (!Object.is(value, box.value)) {
        box.value = value
        requested = true
      }
    }
    return [box.value, setState]
  }

  function useRef(initial) {
    const instance = active
    const slot = instance.cursor++
    if (instance.hooks[slot] === undefined) instance.hooks[slot] = { current: initial }
    return instance.hooks[slot]
  }

  function useMemo(factory, deps) {
    const instance = active
    const slot = instance.cursor++
    const box = instance.hooks[slot]
    if (box === undefined || depsChanged(box.deps, deps)) {
      instance.hooks[slot] = { value: factory(), deps }
      return instance.hooks[slot].value
    }
    return box.value
  }

  function useCallback(fn, deps) {
    return useMemo(() => fn, deps)
  }

  function useId() {
    const instance = active
    const slot = instance.cursor++
    if (instance.hooks[slot] === undefined) {
      instance.hooks[slot] = { value: `:r${String(instance.uid)}-${String(slot)}:` }
    }
    return instance.hooks[slot].value
  }

  function forwardRef(render) {
    return { $$typeof: FORWARD_REF, render }
  }

  function isValidElement(value) {
    return value !== null && typeof value === 'object' && 'type' in value && 'props' in value
  }

  function cloneElement(element, extraProps, ...children) {
    const nextProps = { ...(element.props ?? {}), ...(extraProps ?? {}) }
    if (children.length > 0) nextProps.children = children.length === 1 ? children[0] : children
    return { ...element, props: nextProps }
  }

  function useEffect(effect, deps) {
    const instance = active
    const slot = instance.cursor++
    let box = instance.hooks[slot]
    if (box === undefined) {
      box = { deps: undefined, cleanup: undefined }
      instance.hooks[slot] = box
    }
    if (depsChanged(box.deps, deps)) {
      box.deps = deps
      pendingEffects.push({ box, effect })
    }
  }

  function createElement(type, props, ...children) {
    const flat = children.length === 0 ? undefined : children.length === 1 ? children[0] : children
    const nextProps = { ...(props ?? {}) }
    if (flat !== undefined) nextProps.children = flat
    return { type, props: nextProps }
  }

  function renderNode(node, id) {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node === 'string' || typeof node === 'number') return node
    if (Array.isArray(node)) return node.map((child, index) => renderNode(child, `${id}.${String(index)}`))
    const { type, props } = node
    if (type === Fragment) return renderNode(props.children, `${id}.f`)
    if (typeof type === 'function') {
      const instance = instanceOf(id, type)
      instance.cursor = 0
      const previous = active
      active = instance
      const output = type(props)
      active = previous
      return renderNode(output, `${id}@${instance.uid}>`)
    }
    if (type !== null && typeof type === 'object' && type.$$typeof === FORWARD_REF) {
      const instance = instanceOf(id, type)
      instance.cursor = 0
      const previous = active
      active = instance
      const output = type.render(props, props.ref ?? null)
      active = previous
      return renderNode(output, `${id}@${instance.uid}>`)
    }
    const children = renderNode(props.children, `${id}>`)
    const host = createHostNode(type, props, children, document)
    attachRef(props.ref, host)
    return host
  }

  function renderCycle() {
    for (let round = 0; round < 30; round += 1) {
      requested = false
      pendingEffects.length = 0
      active = null
      currentTree = renderNode(createElement(root.component, root.props), '0')
      for (const { box, effect } of pendingEffects.splice(0)) {
        if (typeof box.cleanup === 'function') box.cleanup()
        const cleanup = effect()
        box.cleanup = typeof cleanup === 'function' ? cleanup : undefined
      }
      if (!requested) break
    }
    return currentTree
  }

  react = {
    createElement,
    Fragment,
    useState,
    useRef,
    useMemo,
    useCallback,
    useEffect,
    useId,
    forwardRef,
    isValidElement,
    cloneElement,
  }

  return {
    react,
    jsxRuntime: {
    // 自动 JSX 运行时：`key` 是 `jsx(type, props, key)` 的第三个参数（不在 props 里），
    // 不能转给 `createElement`（那会把 key 当成 children），直接合成一个元素。
      jsx: (type, props, key) => ({
        type,
        props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) },
      }),
      jsxs: (type, props, key) => ({
        type,
        props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) },
      }),
    },
    mount(component, props = {}) {
      instances.clear()
      root = { component, props }
      return renderCycle()
    },
    /** 让异步回调（fetch 的 then、setState）跑完，需要时重渲染。 */
    async flush(rounds = 6) {
      for (let index = 0; index < rounds; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        if (requested && root !== null) renderCycle()
      }
      return currentTree
    },
    get tree() {
      return currentTree
    },
  }
}

/** 最小 document：只提供页面与入口用到的东西（style 注入、body 容器、querySelector）。 */
function createDocument() {
  const styles = []
  const listeners = new Map()
  const body = { tag: 'body', children: [], appendChild() {} }
  const doc = {
    styles,
    body,
    /** 焦点所在元素（宿主节点 `focus()` 会写这里；阅读弹层用它做焦点进入 / 恢复）。 */
    activeElement: null,
    head: {
      appendChild(node) {
        styles.push(node)
        return node
      },
    },
    createElement(tag) {
      const node = {
        tag,
        textContent: '',
        dataset: {},
        attributes: {},
        setAttribute(key, value) {
          node.attributes[key] = value
          // 与真实 DOM 同口径：data-* 属性同时映到 dataset（`data-plugin-css` → `pluginCss`）
          const camel = String(key).replace(/^data-/, '').replace(/-([a-z])/g, (_, char) => char.toUpperCase())
          if (String(key).startsWith('data-')) node.dataset[camel] = String(value)
        },
        remove() {
          node.removed = true
        },
      }
      return node
    },
    querySelector(selector) {
      // 只支持本模块用到的形状：style[data-plugin-css="…"]
      const match = /^style\[data-plugin-css="([^"]+)"\]$/.exec(selector)
      if (match === null) return null
      return styles.find((node) => node.dataset?.pluginCss === match[1] && node.removed !== true) ?? null
    },
    querySelectorAll() {
      return []
    },
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set()
      set.add(listener)
      listeners.set(type, set)
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener)
    },
    /** document 上的监听计数（阅读弹层断言「打开装 1 个 keydown、关掉摘掉」）。 */
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0
    },
    /** 触发 document 上的事件（阅读弹层的 Escape / Tab）。 */
    dispatch(type, event = {}) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener(event)
    },
  }
  return doc
}

/**
 * 装好一套运行时：vm 沙箱 + 懒加载的块 + 假 fetch + 假 document/window。
 * `fetch` 默认回 `{ ok: true, value: undefined }`；用 `options.fetch(url, init)` 覆盖。
 */
export function createRuntime(options = {}) {
  const document = createDocument()
  const mini = createMiniReact(document)
  const listeners = new Map()
  const fetches = []
  const registrations = new Map()
  const loaded = new Map()
  const store = new Map(Object.entries(options.storage ?? {}))

  const fetchImpl =
    options.fetch ??
    (async () => ({ ok: true, status: 200, json: async () => ({ ok: true, value: null }) }))

  const window = {
    __ModuleLoader__: {
      load(entry) {
        registrations.set(entry.chunk ?? 'client.js', entry)
      },
    },
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set()
      set.add(listener)
      listeners.set(type, set)
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener)
    },
    innerWidth: 1280,
    confirm: options.confirm ?? (() => true),
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    },
  }

  const sandbox = {
    console,
    document,
    window,
    fetch: (url, init) => {
      fetches.push({ url: String(url), init })
      return fetchImpl(String(url), init)
    },
    AbortController,
    CustomEvent,
    DOMException,
    TextEncoder,
    URLSearchParams,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
  }
  vm.createContext(sandbox)

  const reactDom = {
    createPortal: (node, container) => mini.react.createElement('portal', { container }, node),
  }

  /**
   * 宿主 UI 原语的最小替身（`@dsh-harness/ui-react` 的 Dialog / Drawer / Menu / Popover 会从
   * `@deepseek-ai/dsh-client-ui-primitives` 取它们；本模块的页面不用弹层，但共享块
   * `client.src.js` 会顶层 require 这个包，所以键必须在）。语义照宿主：open 时把焦点移进
   * 容器、Escape 关、外部点击关、cleanup 把焦点还回去。
   */
  const primitives = {
    useModalLayer(rootRef, open, onClose) {
      mini.react.useEffect(() => {
        if (open !== true) return undefined
        const root = rootRef.current
        if (root === null || root === undefined) return undefined
        const previous = document.activeElement
        const focusable = root.querySelector('[data-modal-autofocus]') ?? root
        focusable.focus?.()
        const onKeyDown = (event) => {
          if (event.key === 'Escape') onClose?.()
        }
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('keydown', onKeyDown)
          previous?.focus?.()
        }
      }, [open])
    },
    useDismissOnOutsidePointer(rootRef, open, onDismiss) {
      mini.react.useEffect(() => {
        if (open !== true) return undefined
        const onDown = (event) => {
          if (rootRef.current?.contains(event.target) === true) return
          onDismiss?.()
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
      }, [open])
    },
    focusWithoutRing() {},
  }

  function runScript(fileName) {
    const file = path.join(distDir, fileName)
    if (!fs.existsSync(file)) {
      throw new Error(`缺少 dist/${fileName}；先跑 \`pnpm -s nx run dsh-harness:build\``)
    }
    vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: fileName })
  }

  /** 按 DSH 模块表的口径加载一个块：先加载它的 `deps`，再执行它的 factory。 */
  function loadFile(fileName) {
    if (loaded.has(fileName)) return loaded.get(fileName)
    if (!registrations.has(fileName)) runScript(fileName)
    const registration = registrations.get(fileName)
    if (registration === undefined) throw new Error(`${fileName} 没有调用 __ModuleLoader__.load`)
    if (fileName !== 'client.js' && registration.chunk !== fileName) {
      throw new Error(`${fileName} 的 chunk 字段是 ${String(registration.chunk)}`)
    }
    for (const dep of registration.deps ?? []) loadFile(String(dep).replace(/^\.\//, ''))
    const required = []
    const require = (specifier) => {
      required.push(specifier)
      if (specifier === 'react') return mini.react
      if (specifier === 'react/jsx-runtime') return mini.jsxRuntime
      if (specifier === 'react-dom') return reactDom
      if (specifier === '@deepseek-ai/dsh-client-ui-primitives') return primitives
      if (specifier.startsWith('./client.')) return loadFile(specifier.slice(2)).exports
      throw new Error(`unexpected require('${specifier}')`)
    }
    // DSH 模块表的按需通道：`require.async("./client.<名字>.js")` → 加载该块并交 exports。
    require.async = async (specifier) => {
      required.push(`async:${specifier}`)
      if (!specifier.startsWith('./client.')) throw new Error(`unexpected require.async('${specifier}')`)
      return loadFile(specifier.slice(2)).exports
    }
    const exports = registration.factory(require)
    const record = {
      fileName,
      id: registration.id,
      chunk: registration.chunk,
      deps: registration.deps ?? [],
      exports,
      required,
    }
    loaded.set(fileName, record)
    return record
  }

  return {
    mini,
    document,
    window,
    fetches,
    /** 沙箱全局（vm 里的 `globalThis`）：页面共享套件 `__dshContextDomainsKit` 挂在这里，不在宿主全局。 */
    sandbox,
    loadFile,
    /** 页面块：加载 `client.<名字>.js` 并把导出的组件挂起来。 */
    mountPage(chunkName, exportName) {
      const record = loadFile(chunkName)
      const component = record.exports[exportName]
      if (typeof component !== 'function') throw new Error(`${chunkName} 没有导出组件 ${exportName}`)
      const tree = mini.mount(component, {})
      return { record, tree }
    },
    /** 挂任意组件（例如入口登记进插槽的组件），可带 props。 */
    mountComponent(component, props = {}) {
      return mini.mount(component, props)
    },
    /** 已经 materialize 过的块（按需加载断言用）。 */
    loadedFiles() {
      return [...loaded.keys()]
    },
    /** 已经执行过的块脚本（含 vm 里 load 过但还没 materialize 的）。 */
    registeredFiles() {
      return [...registrations.keys()]
    },
    /** 触发 window 上的事件（页面用 focus 重拉目录）。 */
    dispatch(type, event = {}) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener(event)
    },
    /** 触发 document 上的事件（阅读弹层的 Escape / Tab 监听在 document 上）。 */
    dispatchDocument(type, event = {}) {
      document.dispatch(type, event)
    },
    /** document 上的监听计数（弹层打开装、关闭摘）。 */
    documentListenerCount(type) {
      return document.listenerCount(type)
    },
    /** 卸载：把 window 上的监听计数清掉，便于断言「卸载后不再监听」。 */
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0
    },
  }
}

/**
 * 跑浏览器入口 `dist/client.js` 的 `apply(ctx)`（假 ctx：只提供 slots / effect）。
 *
 * 页面块在真实运行时从入口发布的套件（`__dshContextDomainsKit`）取请求与阅读弹层，所以
 * 页面用例要先装入口 —— 这也正是 DSH 里的真实顺序（入口先 apply，页面块按需加载在后）。
 */
export function installEntry(runtime) {
  const entries = []
  const effects = []
  const slots = {
    register(options, component) {
      const entry = { options, component }
      entries.push(entry)
      return () => {
        const index = entries.indexOf(entry)
        if (index >= 0) entries.splice(index, 1)
      }
    },
    inject(_owner, callback) {
      return callback()
    },
    entriesOfSlot(name) {
      return entries.filter((entry) => entry.options?.name === name)
    },
    subscribe() {
      return () => {}
    },
  }
  const ctx = {
    effect(fn, label) {
      const cleanup = fn()
      effects.push({ label, cleanup })
      return () => {
        if (typeof cleanup === 'function') cleanup()
      }
    },
    slots,
  }
  const record = runtime.loadFile('client.js')
  record.exports.apply(ctx)
  return {
    entries,
    effects,
    slots,
    dispose() {
      for (const { cleanup } of [...effects].reverse()) if (typeof cleanup === 'function') cleanup()
      effects.length = 0
    },
  }
}

/** 取 `fetch` 调用的请求体（JSON 解析；GET 返回 undefined）。 */
export function bodyOf(call) {
  const body = call.init?.body
  return typeof body === 'string' ? JSON.parse(body) : undefined
}

/** 等待一组异步回调跑完（fetch 桩是立刻 resolve 的，一个宏任务够用）。 */
export async function settle(runtime, rounds = 4) {
  await runtime.mini.flush(rounds)
}
