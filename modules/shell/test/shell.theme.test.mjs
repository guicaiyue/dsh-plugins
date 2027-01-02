// modules/shell/test/shell.theme.test.mjs —— 全局主题（DSG1）在唯一浏览器入口里的行为。
//
// 在 node:vm 里跑真实构建产物 `packages/dsh-harness/dist/client.js`，断言：
//   - 入口一启动就装常驻基础样式（`<style data-dsh-design-base>`：作用域 token + 限域 kit +
//     外观主题选择行 + ui-react 补充样式），直接进业务页也有设计；
//   - 偏好读取、宿主 `overrideTokens('dsh-harness', HOST_TOKENS[id])`、`theme/change` 同步明暗；
//   - 设置 → 通用的外观主题项（`settings.general.item` / id `dsh-design-theme` / order 9）与
//     运行时桥（页面按需块从这里取同一个选择器与同一份状态）；
//   - 应用失败保留旧覆盖层与旧选择；缺 theme 服务时仍启动；跨窗口同步只采用不写回；
//   - 卸载 / 宿主服务重连的清理（不删用户存储、不清内存选择）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { DESIGN_ACTIVE, DESIGN_META, HOST_TOKENS } from '@dsh-harness/ui/theme'
import {
  THEME_BASE_STYLE_ATTR,
  THEME_BRIDGE_KEY,
  THEME_LOCALE_NS,
  THEME_SETTINGS_ID,
  THEME_SETTINGS_ORDER,
  THEME_SETTINGS_SLOT,
  THEME_SOURCE,
} from '../src/client/theme/constants.ts'

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')
const distFile = path.join(rootDir, 'packages/dsh-harness/dist/client.js')
const STORAGE_KEY = 'dsh-design-system:design'
const BRIDGE_KEY = THEME_BRIDGE_KEY
const DESIGN_NAMES = { stone: '暖石墨', mist: '冷雾', paper: '纸本' }

/** 跨 realm（vm 里的生成物）比较：转成普通 JSON 值再比，避免 vm 对象的原型/引用差异。 */
const plain = (value) => JSON.parse(JSON.stringify(value))
const sameTokens = (tokens, id) => JSON.stringify(plain(tokens)) === JSON.stringify(plain(HOST_TOKENS[id]))

function toChildren(value) {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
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

/** 在 node:vm 里跑真实入口，桩：React、document、localStorage、window、slots、locale、ctx、宿主 theme 服务。 */
function loadBundle(options = {}) {
  assert.ok(
    fs.existsSync(distFile),
    '缺少 packages/dsh-harness/dist/client.js；先跑 `pnpm -s nx run dsh-harness:build`',
  )
  const source = fs.readFileSync(distFile, 'utf8')
  const styles = []
  const entries = []
  const effects = []
  const consoleWarns = []
  const fetches = []
  const dictionaries = new Map()
  const componentEffects = []
  const storage = new Map()
  const storageWrites = []
  const declarations = new Set(['main', 'sidebar.panellist', 'settings.section', THEME_SETTINGS_SLOT])
  const pendingInject = new Map()
  const listeners = new Map()
  const windowListeners = new Map()
  const injectCalls = []
  const overrideCalls = []
  const layers = []
  const layersBySource = new Map()
  let scopeEffects = []
  let hostEventListeners = new Set()
  let injectCallback = null
  let dark = options.dark === true

  if (options.stored !== undefined) storage.set(STORAGE_KEY, options.stored)

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: (effect) => {
      const dispose = effect()
      if (typeof dispose === 'function') componentEffects.push(dispose)
    },
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    useMemo: (factory) => factory(),
  }
  const jsx = (type, props, key) => ({
    type,
    props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) },
    children: toChildren(props?.children),
  })
  const jsxRuntime = { jsx, jsxs: jsx, Fragment: React.Fragment }

  const document = {
    documentElement: { dataset: {}, lang: options.lang ?? 'zh' },
    body: { hasAttribute: (name) => name === 'data-ds-dark-theme' && dark },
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
    getItem(key) {
      if (options.storageThrows === true) throw new Error('storage unavailable')
      return storage.has(key) ? storage.get(key) : null
    },
    setItem(key, value) {
      if (options.storageThrows === true) throw new Error('storage unavailable')
      storageWrites.push([key, String(value)])
      storage.set(key, String(value))
    },
  }

  const fetchImpl = async (url) => {
    fetches.push({ url: String(url) })
    if (String(url).includes('/api/left-panel/state')) {
      return { ok: true, status: 200, json: async () => ({ version: 1, hidden: [], collection: { enabled: false, selectedId: null } }) }
    }
    return { ok: true, status: 200, json: async () => ({ activeModules: [], modules: [], rootActive: true }) }
  }

  const windowStub = {
    __ModuleLoader__: {
      load(entry) {
        loaded = entry
      },
    },
    localStorage,
    addEventListener(type, listener) {
      const set = windowListeners.get(type) ?? new Set()
      set.add(listener)
      windowListeners.set(type, set)
    },
    removeEventListener(type, listener) {
      windowListeners.get(type)?.delete(listener)
    },
  }

  let loaded
  const sandbox = {
    console: { warn: (...args) => consoleWarns.push(args), error: () => {}, log: () => {}, info: () => {} },
    document,
    localStorage,
    fetch: fetchImpl,
    AbortController,
    DOMException,
    setTimeout,
    clearTimeout,
    React,
    window: windowStub,
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.js' })
  assert.ok(loaded, '浏览器入口必须调用 window.__ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-harness')

  const notify = (name) => {
    for (const listener of [...(listeners.get(name) ?? [])]) listener()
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
      if (registerOptions.name === 'main' && registerOptions.children?.['cockpit.page']) {
        declarations.add('cockpit.page')
        flush('cockpit.page')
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
      return entries.filter((entry) => entry.options?.name === name)
    },
    subscribe(name, listener) {
      const set = listeners.get(name) ?? new Set()
      set.add(listener)
      listeners.set(name, set)
      return () => set.delete(listener)
    },
  }

  const locale = {
    register(namespace, dictionary) {
      dictionaries.set(namespace, dictionary)
      return () => dictionaries.delete(namespace)
    },
    bind(namespace) {
      return (key, vars) => {
        let value = dictionaries.get(namespace)?.[options.locale ?? 'zh']?.[key] ?? key
        if (vars) {
          for (const [name, replacement] of Object.entries(vars)) value = value.replaceAll(`{${name}}`, String(replacement))
        }
        return value
      }
    },
    subscribe() {
      return () => {}
    },
  }

  const makeScope = () => {
    const scope = {
      theme: {
        overrideTokens(source, tokens) {
          overrideCalls.push({ kind: 'override', source, tokens })
          if (typeof options.failOverride === 'function' && options.failOverride(tokens) === true) {
            throw new Error('overrideTokens rejected')
          }
          const layer = { source, tokens, active: true }
          const previous = layersBySource.get(source)
          if (previous) previous.active = false
          layers.push(layer)
          layersBySource.set(source, layer)
          return () => {
            if (layersBySource.get(source) !== layer) {
              overrideCalls.push({ kind: 'dispose-noop', source })
              return
            }
            layersBySource.delete(source)
            layer.active = false
            overrideCalls.push({ kind: 'dispose', source })
          }
        },
        getTheme() {
          return { active: { colorScheme: options.hostColorScheme ?? 'light' } }
        },
      },
      effect(fn, label) {
        const dispose = fn()
        scopeEffects.push({ label, dispose })
        return dispose
      },
      on(event, listener) {
        if (event !== 'theme/change') return () => {}
        hostEventListeners.add(listener)
        return () => hostEventListeners.delete(listener)
      },
    }
    return {
      scope,
      dispose() {
        for (const effect of [...scopeEffects].reverse()) {
          if (typeof effect.dispose === 'function') effect.dispose()
        }
        scopeEffects = []
      },
    }
  }

  const ctx = {
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    slots,
    locale,
    logger: { warn: (...args) => consoleWarns.push(args) },
  }
  let currentScope = null
  if (options.inject !== false) {
    ctx.inject = (deps, callback) => {
      injectCalls.push([...deps])
      if (options.injectThrows === true) throw new Error('inject failed')
      injectCallback = callback
      if (options.themeMissing === true) {
        const empty = { effect() {}, on() {} }
        currentScope = { scope: empty, dispose() {} }
        callback(empty)
      } else {
        currentScope = makeScope()
        callback(currentScope.scope)
      }
      return {
        dispose() {
          currentScope?.dispose()
        },
      }
    }
  }

  const required = []
  const plugin = loaded.factory((specifier) => {
    required.push(specifier)
    if (specifier === 'react') return React
    if (specifier === 'react/jsx-runtime') return jsxRuntime
    throw new Error(`unexpected require('${specifier}')`)
  })
  plugin.apply(ctx)

  const baseStyle = () => styles.find((style) => style[THEME_BASE_STYLE_ATTR] === '')
  const settingsEntry = () => entries.find((entry) => entry.options?.name === THEME_SETTINGS_SLOT)
  // 桥写在 vm 的 globalThis 上；symbol 属性不会回写到 context 对象上，所以在同一 context 里读。
  const bridge = () => vm.runInContext('globalThis[Symbol.for("dsh-harness.theme.bridge")]', sandbox)
  const translateIn = (lang) => {
    const dictionary = dictionaries.get(THEME_LOCALE_NS)?.[lang] ?? {}
    return (key, vars) => {
      let value = dictionary[key] ?? key
      if (vars) {
        for (const [name, replacement] of Object.entries(vars)) value = value.replaceAll(`{${name}}`, String(replacement))
      }
      return value
    }
  }
  const renderSelector = (lang = options.locale ?? 'zh', variant = 'settings') => {
    const t = translateIn(lang)
    if (variant === 'page') {
      const instance = bridge()
      assert.ok(instance, '运行时桥必须已安装')
      return instance.Selector({ variant: 'page', t })
    }
    const entry = settingsEntry()
    assert.ok(entry, '外观主题设置项必须已登记')
    const row = entry.component({ t })
    return row.type(row.props)
  }
  const selectedCard = (lang) => {
    const tree = renderSelector(lang)
    const radios = findAll(tree, (node) => node.props?.role === 'radio')
    return radios.filter((node) => node.props['aria-checked'] === 'true')
  }
  const card = (id, lang) => {
    const tree = renderSelector(lang)
    return findAll(tree, (node) => node.props?.role === 'radio' && node.props['data-design-id'] === id)[0]
  }
  const statusText = (lang) => {
    const tree = renderSelector(lang)
    const status = findAll(tree, (node) => typeof node.props?.className === 'string' && node.props.className.startsWith('dsg-set-status'))[0]
    assert.ok(status, '状态行在')
    return { text: toChildren(status.children).join(''), node: status }
  }

  return {
    sandbox,
    ctx,
    required,
    entries,
    effects,
    styles,
    storage,
    storageWrites,
    dictionaries,
    injectCalls,
    overrideCalls,
    layers,
    layersBySource,
    componentEffects,
    consoleWarns,
    fetches,
    dataset: document.documentElement.dataset,
    windowStub,
    baseStyle,
    settingsEntry,
    bridge,
    renderSelector,
    selectedCard,
    card,
    statusText,
    translateIn,
    /** 模拟 Cordis 的宿主服务变化：先释放旧 scope 的 effect，再用新 scope 重跑 inject 回调。 */
    reconnectHost() {
      currentScope?.dispose()
      currentScope = makeScope()
      injectCallback?.(currentScope.scope)
    },
    /** 模拟宿主主题变化事件。 */
    emitThemeChange(snapshot) {
      for (const listener of [...hostEventListeners]) listener(snapshot)
    },
    /** 模拟另一窗口改存储（storage 事件）。 */
    emitStorage(key, newValue) {
      for (const listener of [...(windowListeners.get('storage') ?? [])]) listener({ key, newValue })
    },
    subscriptions() {
      return {
        storage: windowListeners.get('storage')?.size ?? 0,
        themeChange: hostEventListeners.size,
      }
    },
    disposeAll() {
      for (const effect of [...effects].reverse()) {
        if (typeof effect.dispose === 'function') effect.dispose()
      }
    },
  }
}

void test('入口产物：入口不含页面标记字符串；常驻样式带 data-dsh-design-base', () => {
  const source = fs.readFileSync(distFile, 'utf8')
  assert.ok(!source.includes('data-dsh-design-system'), '入口产物不含设计系统页根标记（bundle.test 禁串）')
  assert.ok(!source.includes('data-harness-page": "'), '入口产物不含页面包裹标记（bundle.test 禁串）')
  assert.ok(source.includes(`data-dsh-design-base`), '入口含常驻基础样式属性')
  assert.ok(source.includes('require.async('), '页面块仍走按需 require.async')
})

void test('装好全局主题：基础样式 + 默认设计 + 宿主覆盖层 + 设置项 + 桥', () => {
  const bundle = loadBundle()
  assert.deepEqual(bundle.required.sort(), ['react', 'react/jsx-runtime'], '入口仍只 require react')

  const base = bundle.baseStyle()
  assert.ok(base, '入口装了一个 <style data-dsh-design-base>')
  assert.equal(base[THEME_BASE_STYLE_ATTR], '')
  assert.equal(base['data-dsh-design-system'], undefined, '基础样式不用页面根属性')
  const css = base.textContent
  assert.match(css, /\.dsh-ds \.ds-btn/, 'kit 限定到 .dsh-ds 子树')
  assert.match(css, /@keyframes dsh-ds-spin/, 'kit 动画名带前缀')
  assert.doesNotMatch(css, /(?<![A-Za-z0-9_-])ds-spin\b/, '没有未加前缀的动画引用')
  assert.match(css, /\.dsh-ds \.dsg-set-card/, '外观主题选择行样式常驻（设置项离开设计页也有样式）')
  assert.match(css, /\.dsh-ds \.ds-alert/, 'ui-react 补充样式也常驻并限定到 .dsh-ds')
  assert.match(css, /--dsw-alias-bg-base: var\(--bg\)/, '宿主别名映射在')

  assert.equal(bundle.dataset.dsDesign, DESIGN_ACTIVE, '默认设计落到 html[data-ds-design]')
  const applied = bundle.layersBySource.get(THEME_SOURCE)
  assert.ok(applied, '宿主覆盖层已装（source = dsh-harness）')
  assert.ok(sameTokens(applied.tokens, DESIGN_ACTIVE), '覆盖层 token 是当前设计的 HOST_TOKENS')
  assert.equal(bundle.overrideCalls[0].kind, 'override')
  assert.equal(bundle.overrideCalls[0].source, THEME_SOURCE)

  assert.ok(bundle.dictionaries.has(THEME_LOCALE_NS), '注册了外观主题文案命名空间')
  assert.equal(bundle.dictionaries.get(THEME_LOCALE_NS).zh.themeRowTitle, '外观主题')
  assert.equal(bundle.dictionaries.get(THEME_LOCALE_NS).en.themeRowTitle, 'Appearance theme')

  const entry = bundle.settingsEntry()
  assert.ok(entry, '设置 → 通用登记了外观主题项')
  assert.equal(entry.options.id, THEME_SETTINGS_ID)
  assert.equal(entry.options.order, THEME_SETTINGS_ORDER)
  assert.equal(entry.options.locale, THEME_LOCALE_NS)
  assert.equal(entry.options.name, THEME_SETTINGS_SLOT)

  const bridge = bundle.bridge()
  assert.ok(bridge, '运行时桥已安装')
  assert.equal(typeof bridge.Selector, 'function')
  assert.equal(typeof bridge.getSnapshot, 'function')
  assert.equal(typeof bridge.subscribe, 'function')
  assert.equal(typeof bridge.select, 'function')
  assert.equal(typeof bridge.translate, 'function')
  assert.equal(bridge.getSnapshot().design, DESIGN_ACTIVE)
  assert.equal(bridge.getSnapshot().host, 'connected')

  const status = bundle.statusText()
  assert.match(status.text, new RegExp(`当前主题：${DESIGN_NAMES[DESIGN_ACTIVE]}`))
  assert.match(status.text, /浅色/)
  assert.match(status.text, /深浅色跟随 DSH 主题/)
  assert.ok(sameTokens(bundle.overrideCalls[0].tokens, DESIGN_ACTIVE), '覆盖层是当前设计的 HOST_TOKENS')
})

void test('偏好读取：存储里是 paper 时直接进业务页也拿到 paper（不需要先打开设计页）', () => {
  const bundle = loadBundle({ stored: 'paper' })
  assert.equal(bundle.dataset.dsDesign, 'paper')
  assert.ok(sameTokens(bundle.layersBySource.get(THEME_SOURCE).tokens, 'paper'))
  assert.deepEqual(bundle.selectedCard().map((node) => node.props['data-design-id']), ['paper'])
  assert.match(bundle.statusText().text, /当前主题：纸本/)
  assert.deepEqual(bundle.storageWrites, [], '启动读偏好不写存储')
})

void test('未知偏好 / 没存：回退默认设计，不覆盖用户存储', () => {
  const unknown = loadBundle({ stored: 'not-a-design' })
  assert.equal(unknown.dataset.dsDesign, DESIGN_ACTIVE)
  assert.ok(sameTokens(unknown.layersBySource.get(THEME_SOURCE).tokens, DESIGN_ACTIVE))
  assert.deepEqual(unknown.storageWrites, [])
  assert.equal(unknown.storage.get(STORAGE_KEY), 'not-a-design', '不把默认值写回存储')

  const missing = loadBundle()
  assert.equal(missing.dataset.dsDesign, DESIGN_ACTIVE)
  assert.deepEqual(missing.storageWrites, [])
  assert.equal(missing.storage.get(STORAGE_KEY), undefined)
})

void test('存储不可用（沙箱 / 隐私模式）：仍启动，选择只在本次挂载生效', () => {
  const bundle = loadBundle({ storageThrows: true })
  assert.equal(bundle.dataset.dsDesign, DESIGN_ACTIVE)
  assert.equal(bundle.bridge().getSnapshot().storage, 'unavailable')
  assert.ok(sameTokens(bundle.layersBySource.get(THEME_SOURCE).tokens, DESIGN_ACTIVE))

  assert.doesNotThrow(() => bundle.card('paper').props.onClick())
  assert.equal(bundle.dataset.dsDesign, 'paper')
  assert.ok(sameTokens(bundle.layersBySource.get(THEME_SOURCE).tokens, 'paper'))
  assert.deepEqual(bundle.storageWrites, [], '写存储失败被吞掉，不影响本次挂载')
  assert.match(bundle.statusText().text, /当前主题：纸本/)
})

void test('切换：先装新宿主层再释放旧层，写存储 + html 属性 + 快照', () => {
  const bundle = loadBundle()
  assert.deepEqual(bundle.overrideCalls.map((call) => call.kind), ['override'])
  bundle.card('paper').props.onClick()

  assert.equal(bundle.dataset.dsDesign, 'paper')
  assert.deepEqual(bundle.storageWrites, [[STORAGE_KEY, 'paper']])
  assert.equal(bundle.storage.get(STORAGE_KEY), 'paper')
  assert.deepEqual(
    bundle.overrideCalls.map((call) => call.kind),
    ['override', 'override', 'dispose-noop'],
    '先 override 新层，再调用旧层 disposer（新层已接管，旧 disposer 在宿主侧是 no-op）',
  )
  const active = bundle.layersBySource.get(THEME_SOURCE)
  assert.ok(sameTokens(active.tokens, 'paper'))
  assert.equal(bundle.layers.filter((layer) => layer.active).length, 1, '同时只有一层活跃')
  assert.equal(bundle.bridge().getSnapshot().design, 'paper')
  assert.equal(bundle.bridge().getSnapshot().appliedDesign, 'paper')
  assert.deepEqual(bundle.selectedCard().map((node) => node.props['data-design-id']), ['paper'])
  assert.match(bundle.statusText().text, /当前主题：纸本/)

  // 点到已选中的卡片不再换层（不产生多余 override）。
  const before = bundle.overrideCalls.length
  bundle.card('paper').props.onClick()
  assert.equal(bundle.overrideCalls.length, before, '重选当前设计不重新装层')
})

void test('应用失败：保留旧覆盖层与旧选择，报错且不写存储；下次成功清除错误', () => {
  const bundle = loadBundle()
  const fail = (tokens) => sameTokens(tokens, 'mist')
  bundle.failOverride = fail
  // 重新加载一次带 failOverride，避免在 apply 前未生效
  const failing = loadBundle({ failOverride: fail, stored: 'paper' })
  assert.ok(sameTokens(failing.layersBySource.get(THEME_SOURCE).tokens, 'paper'))
  failing.card('mist').props.onClick()

  assert.equal(failing.dataset.dsDesign, 'paper', '失败保留旧选择')
  assert.equal(failing.storage.get(STORAGE_KEY), 'paper', '失败不写存储')
  assert.deepEqual(failing.storageWrites, [], '失败不产生存储写入')
  assert.ok(sameTokens(failing.layersBySource.get(THEME_SOURCE).tokens, 'paper'), '旧覆盖层还在')
  assert.equal(failing.layers.filter((layer) => layer.active).length, 1)
  assert.equal(failing.bridge().getSnapshot().error, 'apply-failed')
  const status = failing.statusText()
  assert.match(status.text, /主题应用失败，已保留上一有效选择/)
  assert.match(status.node.props.className, /\bis-error\b/)
  assert.equal(status.node.props.role, 'alert')
  assert.deepEqual(failing.selectedCard().map((node) => node.props['data-design-id']), ['paper'])

  // 换成可应用的设计：错误清除、新层换上、旧层释放。
  failing.failOverride = undefined
  failing.card('stone').props.onClick()
  assert.equal(failing.dataset.dsDesign, 'stone')
  assert.equal(failing.storage.get(STORAGE_KEY), 'stone')
  assert.ok(sameTokens(failing.layersBySource.get(THEME_SOURCE).tokens, 'stone'))
  assert.equal(failing.bridge().getSnapshot().error, null)
  assert.doesNotMatch(failing.statusText().text, /主题应用失败/)

  // 未加载失败选项的 bundle 不受影响（同一文件里互相独立）。
  assert.equal(bundle.bridge().getSnapshot().error, null)
})

void test('theme/change：同步明暗；选择器按明暗显示状态与取色', () => {
  const bundle = loadBundle({ hostColorScheme: 'dark' })
  assert.match(bundle.statusText().text, /深色/)
  const stone = DESIGN_META.designs.find((design) => design.id === DESIGN_ACTIVE)
  const selectedSwatch = (tree) => {
    const selected = findAll(tree, (node) => node.props?.role === 'radio' && node.props['aria-checked'] === 'true')[0]
    assert.ok(selected, '选中的卡片在')
    return findAll(selected, (node) => node.props?.className === 'dsg-set-swatch')[0]
  }
  const swatch = selectedSwatch(bundle.renderSelector())
  assert.ok(swatch, 'swatch 在')
  assert.match(swatch.props.style.background, new RegExp(stone.swatch.dark[0]))

  bundle.emitThemeChange({ active: { colorScheme: 'light' } })
  assert.match(bundle.statusText().text, /浅色/)
  const lightSwatch = selectedSwatch(bundle.renderSelector())
  assert.match(lightSwatch.props.style.background, new RegExp(stone.swatch.light[0]))
  assert.equal(bundle.bridge().getSnapshot().colorScheme, 'light')
  assert.equal(bundle.overrideCalls.filter((call) => call.kind === 'override').length, 1, '事件回调不反向写覆盖层')
})

void test('缺 theme 服务 / ctx.inject 不可用：业务页照常启动，显示仅插件内生效，切换只写本地', () => {
  for (const options of [{ themeMissing: true }, { inject: false }]) {
    const bundle = loadBundle(options)
    assert.ok(bundle.baseStyle(), '基础样式仍装上')
    assert.equal(bundle.dataset.dsDesign, DESIGN_ACTIVE)
    assert.equal(bundle.overrideCalls.length, 0, '没有宿主覆盖层调用')
    assert.equal(bundle.bridge().getSnapshot().host, 'disconnected')
    const status = bundle.statusText().text
    assert.match(status, new RegExp(`当前主题：${DESIGN_NAMES[DESIGN_ACTIVE]}`))
    assert.match(status, /仅插件内生效（宿主主题服务不可用）/)

    bundle.card('paper').props.onClick()
    assert.equal(bundle.dataset.dsDesign, 'paper')
    assert.equal(bundle.storage.get(STORAGE_KEY), 'paper')
    assert.equal(bundle.overrideCalls.length, 0)
    assert.match(bundle.statusText().text, /当前主题：纸本/)
  }

  const throwing = loadBundle({ injectThrows: true })
  assert.equal(throwing.bridge().getSnapshot().host, 'disconnected')
  assert.equal(throwing.overrideCalls.length, 0)
})

void test('跨窗口：storage 事件采用合法新值（不写回），非法值回默认，别的键忽略', () => {
  const bundle = loadBundle()
  assert.equal(bundle.subscriptions().storage, 2, '主题和通知中心各监听一次 storage 事件')

  bundle.emitStorage('other-key', 'mist')
  assert.equal(bundle.dataset.dsDesign, DESIGN_ACTIVE, '别的键忽略')

  bundle.emitStorage(STORAGE_KEY, 'mist')
  assert.equal(bundle.dataset.dsDesign, 'mist')
  assert.ok(sameTokens(bundle.layersBySource.get(THEME_SOURCE).tokens, 'mist'))
  assert.deepEqual(bundle.storageWrites, [], '跨窗口同步不写回（避免 storage 事件循环）')
  assert.match(bundle.statusText().text, /当前主题：冷雾/)

  bundle.emitStorage(STORAGE_KEY, 'bogus')
  assert.equal(bundle.dataset.dsDesign, DESIGN_ACTIVE, '非法新值回到默认设计')
  assert.ok(sameTokens(bundle.layersBySource.get(THEME_SOURCE).tokens, DESIGN_ACTIVE))
  assert.deepEqual(bundle.storageWrites, [])
})

void test('无宿主时 body[data-ds-dark-theme] 仍决定明暗显示', () => {
  const bundle = loadBundle({ inject: false, dark: true })
  assert.match(bundle.statusText().text, /深色/)
  assert.match(bundle.statusText().text, /仅插件内生效/)
})

void test('卸载：样式 / 文案 / 设置项 / 覆盖层 / 桥 / 监听都清干净；用户存储与内存选择保留', () => {
  const bundle = loadBundle({ stored: 'paper' })
  assert.ok(bundle.baseStyle())
  assert.ok(bundle.settingsEntry())
  assert.ok(bundle.bridge())
  assert.equal(bundle.subscriptions().storage, 2, '主题和通知中心各监听一次 storage 事件')
  assert.equal(bundle.layers.filter((layer) => layer.active).length, 1)

  bundle.disposeAll()
  assert.equal(bundle.baseStyle()?.removed, true, '基础样式卸载时移除')
  assert.ok(!bundle.dictionaries.has(THEME_LOCALE_NS), '文案命名空间注销')
  assert.equal(bundle.settingsEntry(), undefined, '外观主题设置项撤掉')
  assert.equal(bundle.bridge(), undefined, '运行时桥撤掉')
  assert.equal(bundle.layers.filter((layer) => layer.active).length, 0, '宿主覆盖层释放')
  assert.equal(bundle.subscriptions().storage, 0, 'storage 监听移除')
  assert.equal(bundle.subscriptions().themeChange, 0, 'theme/change 监听移除')
  assert.equal(bundle.dataset.dsDesign, 'paper', '卸载不重置 html 属性')
  assert.equal(bundle.storage.get(STORAGE_KEY), 'paper', '卸载不删用户存储')
})

void test('宿主服务重连（服务替换）：旧层释放、重连后按当前设计重新装层', () => {
  const bundle = loadBundle({ stored: 'mist' })
  assert.ok(sameTokens(bundle.layersBySource.get(THEME_SOURCE).tokens, 'mist'))
  const overridesBefore = bundle.overrideCalls.filter((call) => call.kind === 'override').length

  bundle.reconnectHost()
  assert.equal(bundle.overrideCalls.filter((call) => call.kind === 'override').length, overridesBefore + 1, '重连重新装层')
  assert.ok(bundle.overrideCalls.some((call) => call.kind === 'dispose'), '旧层被释放')
  assert.equal(bundle.layers.filter((layer) => layer.active).length, 1)
  assert.ok(sameTokens(bundle.layersBySource.get(THEME_SOURCE).tokens, 'mist'))
  assert.equal(bundle.bridge().getSnapshot().host, 'connected')
  assert.equal(bundle.bridge().getSnapshot().design, 'mist')
})

void test('英文文案：设置项用宿主 locale 绑定的 t（已注册 en 字典）', () => {
  const bundle = loadBundle({ locale: 'en' })
  const selector = bundle.renderSelector('en')
  const radio = findAll(selector, (node) => node.props?.role === 'radio')[0]
  assert.ok(radio, 'radio 在')
  const title = findAll(selector, (node) => node.props?.className === 'dsg-set-title')[0]
  assert.equal(title.children.join(''), 'Appearance theme')
  const status = findAll(selector, (node) => node.props?.className === 'dsg-set-status')[0]
  assert.match(status.children.join(''), /Current theme:/)
  assert.match(status.children.join(''), /Light/)
})
