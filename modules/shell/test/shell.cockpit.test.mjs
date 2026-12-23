// modules/shell/test/shell.cockpit.test.mjs —— 驾驶舱搬进外壳模块后的行为（node --test，不启动 DSH）。
//
// 这一步是「搬」：旧包 `packages/dsh-cockpit/test/{console,pages}.test.mjs` 的 15 条行为
// 原样搬过来，跑的是**真实构建产物** `packages/dsh-harness/dist/client.js`（驾驶舱已被
// 打进入口），只是把「独立插件的 `client.js`」换成「唯一浏览器入口里的驾驶舱」。
// 页面清单仍来自运行时的 `cockpit.page` 字符串插槽（与旧包一致）；改成模块清单是下一步。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')
const distFile = path.join(rootDir, 'packages/dsh-harness/dist/client.js')
const PAGE_SLOT = 'cockpit.page'
const ACTIVE_KEY = 'dsh-cockpit:active'
const PANEL_ID = 'cockpit'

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

function toChildren(value) {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

/** 在 node:vm 里跑唯一浏览器入口；驾驶舱在入口里，页面登记走插槽协议。 */
function makeHarness(options = {}) {
  assert.ok(fs.existsSync(distFile), '缺少 packages/dsh-harness/dist/client.js；先跑 `pnpm -s nx run dsh-harness:build`')
  const source = fs.readFileSync(distFile, 'utf8')
  const entries = []
  const declarations = new Set(['main', 'sidebar.panellist', 'settings.section'])
  const pendingInject = new Map()
  const listeners = new Map()
  const localeListeners = new Set()
  const styles = []
  const effects = []
  const dictionaries = new Map()
  const storage = new Map()
  if (options.stored !== undefined) storage.set(ACTIVE_KEY, options.stored)

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  const jsx = (type, props, key) => ({
    type,
    props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) },
    children: toChildren(props?.children),
  })
  const jsxRuntime = { jsx, jsxs: jsx, Fragment: React.Fragment }

  const document = {
    head: { appendChild(node) { styles.push(node) } },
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
      storage.set(key, String(value))
    },
  }

  let loaded
  const sandbox = {
    console: { warn: () => {}, error: () => {}, log: () => {}, info: () => {} },
    document,
    localStorage,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ activeModules: [], modules: [], rows: [] }) }),
    AbortController,
    DOMException,
    setTimeout,
    clearTimeout,
    React,
    window: { __ModuleLoader__: { load(entry) { loaded = entry } }, localStorage },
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
      // keyed 插槽投影成一 key 一条目（DSH SlotCore.entriesOfSlot 的语义）
      const seen = new Set()
      return list.filter((entry) => {
        const key = entry.options?.key
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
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
    subscribe(listener) {
      localeListeners.add(listener)
      return () => localeListeners.delete(listener)
    },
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
  }
  const plugin = loaded.factory((specifier) => {
    if (specifier === 'react') return React
    if (specifier === 'react/jsx-runtime') return jsxRuntime
    throw new Error(`unexpected require('${specifier}')`)
  })
  plugin.apply(ctx)

  const main = entries.find((entry) => entry.options.name === 'main' && entry.options.key === PANEL_ID)
  assert.ok(main, '驾驶舱必须注册 main 面板')
  return {
    entries,
    effects,
    styles,
    storage,
    dictionaries,
    main,
    face: () => main.options.inject(),
    addPage: (registerOptions) => {
      entries.push({ options: registerOptions })
      notify(PAGE_SLOT)
    },
    notifySlot: (name) => notify(name),
    notifyLocale: () => {
      for (const listener of [...localeListeners]) listener()
    },
    disposeAll: () => {
      for (const effect of effects) if (typeof effect.dispose === 'function') effect.dispose()
    },
  }
}

const page = (options) => ({ name: PAGE_SLOT, ...options })
const tabsOf = (tree) => findAll(tree, (node) => node.props?.className === 'dwc-tab')

function render(h, renderSlot = () => null) {
  const face = h.face()
  return h.main.component({ t: face.t, pagesStore: face.pagesStore, renderSlot })
}

function keys(h) {
  return Array.from(h.face().pagesStore.getSnapshot(), (entry) => entry.key)
}

test('构建产物：驾驶舱装进入口，登记侧栏入口 cockpit 与声明 cockpit.page 的 main 面板', () => {
  const h = makeHarness()
  const sidebar = h.entries.find((entry) => entry.options.name === 'sidebar.panellist' && entry.options.id === PANEL_ID)
  assert.ok(sidebar, '侧栏入口')
  assert.equal(sidebar.options.order, 10)
  assert.equal(sidebar.options.label(), '驾驶舱')
  assert.equal(h.main.options.key, PANEL_ID)
  assert.equal(h.main.options.children[PAGE_SLOT].kind, 'keyed')
  assert.equal(h.main.options.children[PAGE_SLOT].scope, 'root')
  assert.equal(typeof h.main.component, 'function')
  assert.equal(h.styles.length, 1)
  assert.equal(h.styles[0].tag, 'style')
  assert.ok(h.dictionaries.has('dsh-cockpit'))
})

test('只有带非空字符串 key 的条目成为页面', () => {
  const h = makeHarness()
  h.addPage(page({ key: undefined, order: 1, label: 'no key' }))
  h.addPage(page({ key: '', order: 2, label: 'empty key' }))
  h.addPage(page({ key: 42, order: 3, label: 'numeric key' }))
  h.addPage(page({ key: 'horon', order: 10, label: 'Horon' }))
  h.addPage(page({ key: 'vault', order: 20, label: 'Vault' }))
  assert.deepEqual(keys(h), ['horon', 'vault'])
  const tree = render(h)
  assert.deepEqual(tabsOf(tree).map((tab) => tab.children[0]), ['Horon', 'Vault'])
})

test('按 order 升序排；缺失 / 非有限数按 0；同 order 按标签排', () => {
  const h = makeHarness()
  for (const entry of [
    page({ key: 'z', order: undefined, label: 'Zed' }),
    page({ key: 'a', order: Number.NaN, label: 'Alpha' }),
    page({ key: 'm', order: 5, label: 'Mid' }),
    page({ key: 'n', order: -3, label: 'Neg' }),
    page({ key: 'b', order: 5, label: 'Beta' }),
    page({ key: 's', order: '5', label: 'Str' }),
    page({ key: 'i', order: Number.POSITIVE_INFINITY, label: 'Inf' }),
  ]) {
    h.addPage(entry)
  }
  assert.deepEqual(keys(h), ['n', 'a', 'i', 's', 'z', 'b', 'm'])
  assert.deepEqual(tabsOf(render(h)).map((tab) => tab.props.key), ['n', 'a', 'i', 's', 'z', 'b', 'm'])
})

test('标签可以是 thunk；取不到时退回 key；locale 变化会重新读标签', () => {
  let label = 'Horon 记忆'
  let calls = 0
  const h = makeHarness()
  h.addPage(page({ key: 'thunk', order: 1, label: () => { calls += 1; return label } }))
  h.addPage(page({ key: 'blank', order: 2, label: '   ' }))
  h.addPage(page({ key: 'missing', order: 3 }))
  h.addPage(page({ key: 'numeric', order: 4, label: 42 }))
  h.addPage(page({ key: 'thunk-num', order: 5, label: () => 7 }))
  h.addPage(page({ key: 'plain', order: 6, label: 'Vault' }))
  const snapshot = () => Array.from(h.face().pagesStore.getSnapshot(), (entry) => [entry.key, entry.label])
  assert.deepEqual(snapshot(), [
    ['thunk', 'Horon 记忆'],
    ['blank', 'blank'],
    ['missing', 'missing'],
    ['numeric', 'numeric'],
    ['thunk-num', 'thunk-num'],
    ['plain', 'Vault'],
  ])
  assert.ok(calls >= 1)
  label = 'Horon memory'
  h.notifyLocale()
  assert.deepEqual(snapshot()[0], ['thunk', 'Horon memory'], 'locale 变化后重新读 thunk')
})

test('标签 thunk 抛错时退回 key，不拖垮整个标签栏（K12a 复现的既有 bug 已修）', () => {
  const h = makeHarness()
  h.addPage(page({ key: 'boom', order: 1, label: () => { throw new Error('label blew up') } }))
  h.addPage(page({ key: 'fine', order: 2, label: '正常' }))
  assert.doesNotThrow(() => keys(h))
  assert.deepEqual(keys(h), ['boom', 'fine'])
  const tabs = tabsOf(render(h))
  assert.deepEqual(tabs.map((tab) => tab.children[0]), ['boom', '正常'])
})

test('keyed 插槽一 key 一条目，标签栏不重复 key', () => {
  const h = makeHarness({ keyedProjection: true })
  h.addPage(page({ key: 'horon', order: 10, label: 'Horon (shadowed)' }))
  h.addPage(page({ key: 'horon', order: 10, label: 'Horon' }))
  h.addPage(page({ key: 'vault', order: 20, label: 'Vault' }))
  assert.deepEqual(keys(h), ['horon', 'vault'])
  const tabs = tabsOf(render(h))
  assert.equal(tabs.length, 2)
  assert.equal(new Set(tabs.map((tab) => tab.props.key)).size, tabs.length)
})

test('页面清单没变时不通知订阅者；新增一页只通知一次', () => {
  const h = makeHarness()
  h.addPage(page({ key: 'horon', order: 10, label: 'Horon' }))
  let calls = 0
  h.face().pagesStore.subscribe(() => { calls += 1 })
  h.notifySlot(PAGE_SLOT)
  assert.equal(calls, 0, '重读同一份清单是 no-op')
  h.addPage(page({ key: 'vault', order: 20, label: 'Vault' }))
  assert.equal(calls, 1)
  assert.deepEqual(keys(h), ['horon', 'vault'])
})

test('一个坏订阅者不影响其它订阅者', () => {
  const h = makeHarness()
  h.addPage(page({ key: 'horon', order: 10, label: 'Horon' }))
  let calls = 0
  h.face().pagesStore.subscribe(() => { throw new Error('subscriber failed') })
  h.face().pagesStore.subscribe(() => { calls += 1 })
  h.addPage(page({ key: 'vault', order: 20, label: 'Vault' }))
  assert.doesNotThrow(() => h.notifySlot(PAGE_SLOT))
  assert.equal(calls, 1)
})

test('dsh-cockpit:active 选中记住的页，renderSlot 收到它的 key', () => {
  const h = makeHarness({ stored: 'vault' })
  h.addPage(page({ key: 'horon', order: 10, label: 'Horon' }))
  h.addPage(page({ key: 'vault', order: 20, label: 'Vault' }))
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

test('记住的 key 不在清单里时退回第一页', () => {
  for (const stored of ['gone', undefined]) {
    const h = makeHarness({ stored })
    h.addPage(page({ key: 'horon', order: 10, label: 'Horon' }))
    h.addPage(page({ key: 'vault', order: 20, label: 'Vault' }))
    const rendered = []
    const tree = render(h, (_name, _owner, opts) => {
      rendered.push(opts.entryKey)
      return null
    })
    const tabs = tabsOf(tree)
    assert.equal(tabs[0].props['aria-selected'], 'true')
    assert.equal(tabs[1].props['aria-selected'], 'false')
    assert.deepEqual(rendered, ['horon'])
  }
})

test('选中的页被撤掉时当前页跟着清单走', () => {
  const h = makeHarness({ stored: 'vault' })
  h.addPage(page({ key: 'horon', order: 10, label: 'Horon' }))
  h.addPage(page({ key: 'vault', order: 20, label: 'Vault' }))
  assert.equal(tabsOf(render(h))[1].props['aria-selected'], 'true')
  const vaultIndex = h.entries.findIndex((entry) => entry.options?.key === 'vault')
  h.entries.splice(vaultIndex, 1)
  h.notifySlot(PAGE_SLOT)
  const tabs = tabsOf(render(h))
  assert.equal(tabs.length, 1)
  assert.equal(tabs[0].props['aria-selected'], 'true')
  assert.equal(tabs[0].props.key, 'horon')
})

test('点标签把 key 写进 dsh-cockpit:active（唯一存储键）', () => {
  const h = makeHarness()
  h.addPage(page({ key: 'horon', order: 10, label: 'Horon' }))
  h.addPage(page({ key: 'vault', order: 20, label: 'Vault' }))
  const tabs = tabsOf(render(h))
  tabs[1].props.onClick()
  assert.equal(h.storage.get(ACTIVE_KEY), 'vault')
  assert.deepEqual([...h.storage.keys()], [ACTIVE_KEY])
  tabs[0].props.onClick()
  assert.equal(h.storage.get(ACTIVE_KEY), 'horon')
})

test('storage 不可用时照常渲染、点标签不抛（隐私模式）', () => {
  const h = makeHarness({ storageThrows: true })
  h.addPage(page({ key: 'horon', order: 10, label: 'Horon' }))
  h.addPage(page({ key: 'vault', order: 20, label: 'Vault' }))
  const tabs = tabsOf(render(h))
  assert.equal(tabs[0].props['aria-selected'], 'true')
  assert.doesNotThrow(() => tabs[1].props.onClick())
  assert.doesNotThrow(() => render(h))
})

test('没有页面时显示空状态', () => {
  const h = makeHarness()
  const tree = render(h)
  assert.equal(findAll(tree, (node) => node.props?.className === 'dwc-empty').length, 1)
  assert.equal(tabsOf(tree).length, 0)
})

test('卸载干净：移除 style、注销文案、撤掉两处插槽登记', () => {
  const h = makeHarness()
  const before = h.entries.length
  assert.ok(before >= 2)
  h.disposeAll()
  assert.equal(h.styles[0].removed, true)
  assert.ok(!h.dictionaries.has('dsh-cockpit'), 'locale 字典被注销')
  assert.equal(h.entries.filter((entry) => entry.options?.name === 'main' && entry.options.key === PANEL_ID).length, 0)
  assert.equal(
    h.entries.filter((entry) => entry.options?.name === 'sidebar.panellist' && entry.options.id === PANEL_ID).length,
    0,
  )
})
