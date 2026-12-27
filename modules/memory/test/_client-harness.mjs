// modules/memory/test/_client-harness.mjs
// 浏览器侧测试的最小运行时：在 node:vm 里跑**真实构建产物**（`packages/dsh-harness/dist/*.js`），
// 并把它们当成 DSH 的模块表来喂 —— 每块都是 `window.__ModuleLoader__.load({id, chunk?, deps?, factory})`，
// `factory(require)` 里的 `require` 由这里解析：
//   - `react` / `react/jsx-runtime` / `react-dom` 给本文件里的小 React 运行时；
//   - `./client.<名字>.js` 走同一套懒加载（按 `deps` 先加载依赖，再 materialize，块只跑一次）。
//
// 为什么要自己写小 React：页面交互（点开关 → POST、拉目录 → 列表）需要 useState / useEffect
// 真的生效。这里实现一个够用的 hooks 运行时（useState / useEffect / useMemo / useCallback /
// useRef / useId + forwardRef / cloneElement / isValidElement），换页重渲染按「元素位置路径」
// 保存 hook 状态 —— 对固定结构（也是页面实际结构）是稳定的。
// 断言只依赖 DOM 形状与网络调用，不依赖这个实现的具体内部结构。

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

/** 小 React 运行时（hooks + 渲染；见文件头）。 */
function createMiniReact() {
  const instances = new Map()
  const pendingEffects = []
  let active = null
  let currentTree = null
  let root = null
  let requested = false
  let react = null

  const Fragment = Symbol('Fragment')
  const FORWARD_REF = Symbol.for('react.forward_ref')

  function instanceOf(id) {
    let instance = instances.get(id)
    if (instance === undefined) {
      instance = { hooks: [], cursor: 0, id }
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

  function useId() {
    const instance = active
    // 同一个实例路径 → 同一个 id（跨重渲染稳定；Field 的 label htmlFor / aria 关联靠它）。
    return `dsh-${String(instance?.id ?? '0').replace(/[^a-zA-Z0-9]+/g, '-')}`
  }

  function isForwardRef(type) {
    return (
      type !== null &&
      typeof type === 'object' &&
      type.$$typeof !== undefined &&
      type.$$typeof === FORWARD_REF
    )
  }

  function forwardRef(render) {
    return { $$typeof: FORWARD_REF, render }
  }

  function cloneElement(element, extraProps, ...children) {
    const nextProps = { ...(element?.props ?? {}), ...(extraProps ?? {}) }
    if (children.length === 1) nextProps.children = children[0]
    else if (children.length > 1) nextProps.children = children
    return { type: element.type, props: nextProps, key: element.key }
  }

  function isValidElement(value) {
    return value !== null && typeof value === 'object' && 'type' in value && 'props' in value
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
    if (typeof type === 'function' || isForwardRef(type)) {
      const instance = instanceOf(id)
      instance.cursor = 0
      const previous = active
      active = instance
      // forwardRef 的 ref 参数这里给 null：页面/共享组件不靠真实 DOM 引用做断言。
      const output = isForwardRef(type) ? type.render(props, null) : type(props)
      active = previous
      return renderNode(output, `${id}>`)
    }
    const children = renderNode(props.children, `${id}>`)
    return { type, props, children }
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
    cloneElement,
    isValidElement,
  }

  return {
    react,
    // 自动 JSX 运行时：`key` 是 `jsx(type, props, key)` 的第三个参数（不在 props 里），
    // 不能转给 `createElement`（那会把 key 当成 children），直接合成一个元素。
    jsxRuntime: {
      Fragment,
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
    /** 卸载：跑掉所有 effect 的 cleanup（清掉页面里的 setInterval 等定时器）。 */
    unmount() {
      for (const instance of instances.values()) {
        for (const box of instance.hooks) {
          if (box && typeof box.cleanup === 'function') {
            box.cleanup()
            box.cleanup = undefined
          }
        }
      }
      root = null
      requested = false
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
  const body = { tag: 'body', children: [], appendChild() {} }
  return {
    styles,
    body,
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
  }
}

/**
 * 装好一套运行时：vm 沙箱 + 懒加载的块 + 假 fetch + 假 document/window。
 * `fetch` 默认回 `{ ok: true, value: undefined }`；用 `options.fetch(url, init)` 覆盖。
 */
export function createRuntime(options = {}) {
  const mini = createMiniReact()
  const document = createDocument()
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
    DOMException,
    setTimeout,
    clearTimeout,
    // 页面里的轮询定时器让测试进程活着没意义：unref 掉（cleanup 里仍然照常 clearInterval）。
    setInterval: (fn, ms, ...args) => {
      const timer = setInterval(fn, ms, ...args)
      if (typeof timer.unref === 'function') timer.unref()
      return timer
    },
    clearInterval,
  }
  vm.createContext(sandbox)

  const reactDom = {
    createPortal: (node, container) => mini.react.createElement('portal', { container }, node),
  }

  // ui-react 的共享块静态 require 宿主 primitives（Dialog/Drawer 的 useModalLayer、Menu/Popover
  // 的 useDismissOnOutsidePointer）。memory 六页没有弹层；这里给无副作用的桩，避免 require 报错。
  const primitives = {
    useModalLayer: () => {},
    useDismissOnOutsidePointer: () => {},
    focusWithoutRing: (element) => element?.focus?.(),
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
    /** 卸载当前页面（跑 effect cleanup，释放页面定时器）。 */
    unmountPage() {
      mini.unmount()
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
    /** 卸载：把 window 上的监听计数清掉，便于断言「卸载后不再监听」。 */
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0
    },
  }
}

/**
 * 跑浏览器入口 `dist/client.js` 的 `apply(ctx)`（假 ctx：只提供 slots / effect）。
 *
 * 页面块在真实运行时从入口发布的套件（`__dshMemoryKit`）取请求层/共享原子/文案，所以
 * 页面用例要先装入口 —— 这也正是 DSH 里的真实顺序（入口先 apply，页面块按需加载在后）。
 */
export function installEntry(runtime, extras = {}) {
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
    locale: extras.locale,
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
