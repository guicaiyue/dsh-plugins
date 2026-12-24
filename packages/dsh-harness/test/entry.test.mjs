// 浏览器入口行为测试（建在 build 产物上，`node --test`）：
//   - 纯逻辑：注册表载荷 → 活跃模块 / 根行状态 / 该登记哪些页面；
//   - 首屏只加载入口：入口块只从宿主模块表取 react，`apply` 之后不请求任何页面块；
//   - 页面块按需：只有渲染某一页的登记组件时才 `require.async` 它自己的块；
//   - 关行消失：注册表说某模块不活跃 → 它的页面不被登记、它的块不会被请求；根行不活跃 → 一页都不登记；
//   - 可重入：dispose 后页面登记清空，再 apply 一次（同一份入口产物）不会重复注入、状态重建，
//     左侧面板也只挂一次（`settings.section` 只有一条）。
//
// 期望值一律从 `src/generated/modules.ts`（模块清单生成）推导，不写死页面 key 与块名。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { MODULES } from '../src/generated/modules.ts'
import { pageLoaderKey, selectPages } from '../src/client/entry/pages.ts'
import { readActiveModules, readRootActive } from '@dsh-harness/kernel/browser'

const pkgDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(pkgDir, 'dist')
const ENTRY_FILE = path.join(distDir, 'client.js')
const REGISTRY_PATH = '/api/harness/registry'
const LEFT_PANEL_STATE_PATH = '/api/left-panel/state'
const LEFT_PANEL_SECTION_ID = 'left-panel'

const ALL_MODULES = MODULES.map((module) => module.id)
const ALL_PAGES = MODULES.flatMap((module) =>
  module.pages.map((page) => ({
    moduleId: module.id,
    key: page.key,
    order: page.order,
    label: page.label,
    chunk: `client.${path.basename(page.component).replace(/\.[^.]+$/, '')}.js`,
    exportName: page.export,
  })),
)

/** 某模块的页面块名 / 导出名（从清单推导，不写死）。 */
function pagesOf(moduleId) {
  return ALL_PAGES.filter((page) => page.moduleId === moduleId)
}

function chunkToExport(file) {
  const page = ALL_PAGES.find((candidate) => file.endsWith(`/${candidate.chunk}`))
  return page?.exportName ?? null
}

function toChildren(value) {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

/** 注册表载荷（与 kernel.getRegistry 同形；`rows` 决定根行活跃与否）。 */
function registryPayload({ activeModules = ALL_MODULES, rootActive = true } = {}) {
  return {
    package: 'dsh-harness',
    rootRow: { id: 'dsh-harness', name: 'dsh-harness' },
    registryPath: REGISTRY_PATH,
    loaderAvailable: true,
    rows: [
      { id: 'dsh-harness', name: 'dsh-harness', moduleId: null, present: true, disabled: !rootActive, fiberState: rootActive ? 'ACTIVE' : 'PENDING', active: rootActive },
    ],
    activeRowNames: rootActive ? ['dsh-harness'] : [],
    activeModules,
    missingRowNames: [],
    modules: JSON.parse(JSON.stringify(MODULES)),
  }
}

function createElementStub(tag) {
  return {
    tag,
    tagName: String(tag).toUpperCase(),
    textContent: '',
    innerHTML: '',
    children: [],
    firstElementChild: null,
    parentElement: null,
    attributes: new Map(),
    removed: false,
    setAttribute(name, value) {
      this.attributes.set(name, String(value))
    },
    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null
    },
    removeAttribute(name) {
      this.attributes.delete(name)
    },
    remove() {
      this.removed = true
    },
    append() {},
    appendChild() {},
    insertBefore() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect: () => ({ width: 240 }),
    focus() {},
  }
}

/**
 * 在 node:vm 里跑真实产物 `dist/client.js`（唯一浏览器入口）。
 *
 * 桩：React（createElement / jsx-runtime / 四个 hook）、document（够驾驶舱与左侧面板挂载即可，
 * 行列表为空）、localStorage、fetch（按 URL 路由注册表与左侧面板宿主状态）、slots（提供
 * `cockpit.page` keyed 子插槽的声明 / inject 排队 / entriesOfSlot / subscribe）、locale、ctx.effect。
 */
function loadEntry(options = {}) {
  assert.ok(fs.existsSync(ENTRY_FILE), '缺少 packages/dsh-harness/dist/client.js；先跑 `pnpm -s nx run dsh-harness:build`')
  const source = fs.readFileSync(ENTRY_FILE, 'utf8')
  const payload = options.registry === undefined ? registryPayload() : options.registry
  const consoleWarns = []
  const styles = []
  const entries = []
  const effects = []
  const required = []
  const asyncChunks = []
  const fetches = []
  const storage = new Map()
  const declarations = new Set(['main', 'sidebar.panellist', 'settings.section'])
  const pendingInject = new Map()
  const listeners = new Map()
  const dictionaries = new Map()
  const localeListeners = new Set()
  const componentEffects = []
  const stateSetters = []

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => {
      const state = typeof initial === 'function' ? initial() : initial
      return [state, (next) => stateSetters.push(next)]
    },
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
    documentElement: { dataset: {} },
    body: { hasAttribute: () => false, append() {}, dispatchEvent() {} },
    head: {
      appendChild(node) {
        styles.push(node)
      },
    },
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    createElement: createElementStub,
  }

  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
  }

  const fetchImpl = async (url, init) => {
    fetches.push({ url, init })
    if (options.fetchError !== undefined && String(url).includes(REGISTRY_PATH)) throw options.fetchError
    if (String(url).includes(LEFT_PANEL_STATE_PATH)) {
      return { ok: true, status: 200, json: async () => ({ version: 1, hidden: [], collection: { enabled: false, selectedId: null } }) }
    }
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(payload)) }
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
    window: { __ModuleLoader__: { load(entry) { loaded = entry } }, localStorage },
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.js' })
  assert.ok(loaded, '浏览器入口必须调用 window.__ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-harness')
  assert.equal(loaded.chunk, undefined, '入口不带 chunk 字段')

  const notify = (name) => {
    for (const listener of [...(listeners.get(name) ?? [])]) listener()
  }
  const flush = (name) => {
    const queue = pendingInject.get(name)
    if (!queue || !declarations.has(name)) return
    pendingInject.delete(name)
    for (const entry of queue) {
      entry.active = true
      const dispose = entry.callback()
      entry.dispose = typeof dispose === 'function' ? dispose : () => {}
    }
  }
  const slots = {
    register(registerOptions, component) {
      if (options.registerThrowsForKey !== undefined && registerOptions.key === options.registerThrowsForKey) {
        throw new Error(`keyed slot "${String(registerOptions.name)}" already has an entry for key "${String(registerOptions.key)}"`)
      }
      const entry = { options: registerOptions, component, disposed: false }
      entries.push(entry)
      if (registerOptions.name === 'main' && registerOptions.children?.['cockpit.page']) {
        declarations.add('cockpit.page')
        flush('cockpit.page')
      }
      notify(registerOptions.name)
      return () => {
        if (entry.disposed) return
        entry.disposed = true
        const index = entries.indexOf(entry)
        if (index >= 0) entries.splice(index, 1)
        notify(registerOptions.name)
      }
    },
    inject(owner, callback) {
      if (declarations.has(owner)) {
        const dispose = callback()
        return typeof dispose === 'function' ? dispose : () => {}
      }
      const entry = { callback, active: false, dispose: () => {} }
      const queue = pendingInject.get(owner) ?? []
      queue.push(entry)
      pendingInject.set(owner, queue)
      return () => {
        const list = pendingInject.get(owner) ?? []
        const index = list.indexOf(entry)
        if (index >= 0) list.splice(index, 1)
        entry.dispose()
      }
    },
    entriesOfSlot(name) {
      // 与 DSH 的 `entriesOfSlot` 同口径：keyed 插槽按 `key` 只留第一条（head）。
      const seen = new Set()
      const heads = []
      for (const entry of entries) {
        if (entry.options?.name !== name) continue
        const key = entry.options.key
        if (key !== undefined) {
          if (seen.has(key)) continue
          seen.add(key)
        }
        heads.push(entry)
      }
      return heads
    },
    subscribe(name, listener) {
      const set = listeners.get(name) ?? new Set()
      set.add(listener)
      listeners.set(name, set)
      return () => set.delete(listener)
    },
  }

  const localeTag = options.locale ?? 'zh'
  const locale = {
    register(namespace, dictionary) {
      dictionaries.set(namespace, dictionary)
      return () => dictionaries.delete(namespace)
    },
    bind(namespace) {
      return (key) => dictionaries.get(namespace)?.[localeTag]?.[key] ?? key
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
    ...(options.noLocale === true ? {} : { locale }),
  }

  const requireFn = (specifier) => {
    required.push(specifier)
    if (specifier === 'react') return React
    if (specifier === 'react/jsx-runtime') return jsxRuntime
    throw new Error(`unexpected require('${specifier}')`)
  }
  requireFn.async = (file) => {
    asyncChunks.push(file)
    const exportName = chunkToExport(file)
    const module = exportName === null ? {} : { [exportName]: function Page() { return null } }
    return Promise.resolve(module)
  }

  const plugin = loaded.factory(requireFn)

  return {
    plugin,
    ctx,
    slots,
    required,
    asyncChunks,
    styles,
    entries,
    effects,
    fetches,
    storage,
    dictionaries,
    consoleWarns,
    componentEffects,
    stateSetters,
    /** 入口登记进 `cockpit.page` 的条目（按登记顺序）。 */
    pageEntries() {
      return entries.filter((entry) => entry.options?.name === 'cockpit.page')
    },
    /**
     * 渲染某页的登记组件（宿主 slot 渲染器会这么做）：返回 PageHost 的渲染树。
     * keyed 槽同 key 多条时按 `priority` 升序取最低者（与 DSH `SlotCore` 的渲染规则一致）。
     */
    renderPage(key) {
      const matches = entries.filter(
        (candidate) => candidate.options?.name === 'cockpit.page' && candidate.options.key === key,
      )
      const entry = matches.sort(
        (a, b) => (a.options?.priority ?? 0) - (b.options?.priority ?? 0),
      )[0]
      assert.ok(entry, `缺少 ${key} 的页面登记`)
      const host = entry.component()
      assert.equal(typeof host.type, 'function', '登记组件返回 PageHost 元素')
      return host.type(host.props)
    },
    /** 释放这次 `apply` 的全部 effect（模拟根行关掉）。 */
    disposeAll() {
      for (const effect of [...effects].reverse()) {
        if (typeof effect.dispose === 'function') effect.dispose()
      }
    },
    apply() {
      plugin.apply(this.ctx)
    },
  }
}

async function settle() {
  for (let index = 0; index < 5; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

/** 跨 realm 断言前先转成本地普通值（node:vm 的对象带另一个 realm 的原型）。 */
const plain = (value) => JSON.parse(JSON.stringify(value))

// ── 纯逻辑：注册表载荷与页面选择 ────────────────────────────────────────────────

test('纯逻辑：readActiveModules / readRootActive 容错（缺字段按活跃、根行不活跃可识别）', () => {
  assert.deepEqual(readActiveModules({ activeModules: ['b', '', 42, 'a'] }), ['b', 'a'])
  assert.deepEqual(readActiveModules(null), [])
  assert.deepEqual(readActiveModules({}), [])
  assert.equal(readRootActive({}), true, '没有 rows 时按活跃处理')
  assert.equal(readRootActive({ rows: [{ moduleId: null, active: false }] }), false)
  assert.equal(readRootActive({ rows: [{ moduleId: null, active: true }] }), true)
  assert.equal(readRootActive(registryPayload({ rootActive: false })), false)
  assert.equal(readRootActive({ rows: [{ moduleId: 'shell', active: false }] }), true, '没有根行那条时按活跃')
})

test('纯逻辑：selectPages 只留活跃模块的页面，按 key 去重，键是「模块 id:页面 key」', () => {
  const all = selectPages(MODULES, ALL_MODULES)
  assert.deepEqual(
    all.map((page) => `${page.moduleId}:${page.key}`),
    ALL_PAGES.map((page) => `${page.moduleId}:${page.key}`),
  )
  const withoutShell = selectPages(MODULES, ALL_MODULES.filter((id) => id !== 'shell'))
  assert.ok(withoutShell.every((page) => page.moduleId !== 'shell'), '关掉的模块一页都不选')
  assert.deepEqual(
    withoutShell.map((page) => page.key),
    ALL_PAGES.filter((page) => page.moduleId !== 'shell').map((page) => page.key),
  )
  // 同 key 重复只留第一条
  const deduped = selectPages(
    [{ id: 'shell', pages: [{ slot: 'cockpit.page', key: 'x', label: 'X', order: 1, export: 'X' }] }],
    ['shell'],
  )
  assert.equal(deduped.length, 1)
  assert.equal(pageLoaderKey('shell', 'x'), 'shell:x')
})

// ── 真实产物：首屏只引入口，页面块按需 ────────────────────────────────────────────

test('首屏只引入口：入口块只取 react；apply 之后一个页面块都没请求', async () => {
  const run = loadEntry()
  assert.deepEqual(run.required.sort(), ['react', 'react/jsx-runtime'], '入口只从宿主模块表取 react')
  assert.deepEqual(run.fetches, [], 'factory 阶段不发请求（顶层只注册）')

  run.apply()
  await settle()
  assert.equal(run.fetches[0].url, REGISTRY_PATH, 'apply 后只读根行的匿名注册表')
  assert.equal(
    run.fetches.filter((call) => call.url === REGISTRY_PATH).length,
    1,
    '入口与驾驶舱共用一次注册表读取（F1b 合流，不再各读一次）',
  )
  assert.deepEqual(run.asyncChunks, [], '登记页面 ≠ 加载页面代码：首屏不请求任何页面块')
  assert.equal(run.pageEntries().length, ALL_PAGES.length, '活跃模块的页面都登记了')
  assert.ok(run.styles.length >= 1, '入口的贡献（驾驶舱 / 左侧面板）随入口加载')
  assert.ok(run.dictionaries.size >= 1, '文案随入口注册')
})

test('页面块按需：只有渲染某页时才知道它自己的块（一次一页）', async () => {
  const run = loadEntry()
  run.apply()
  await settle()
  const [first, second] = ALL_PAGES
  assert.ok(first && second, '清单里至少两页（design-system / Memory）')

  run.renderPage(first.key)
  await settle()
  assert.deepEqual(run.asyncChunks, [`./${first.chunk}`], `渲染 ${first.key} 只请求它自己的块`)

  run.renderPage(second.key)
  await settle()
  assert.deepEqual(
    [...run.asyncChunks].sort(),
    [`./${first.chunk}`, `./${second.chunk}`].sort(),
    '再渲染另一页才请求另一个块',
  )
})

test('登记组件只渲染 PageHost：块没回来前显示加载占位，不出现页面 DOM', async () => {
  const run = loadEntry()
  run.apply()
  await settle()
  const entry = run.pageEntries()[0]
  const host = entry.component()
  const tree = host.type(host.props)
  assert.equal(tree.type, 'div')
  assert.equal(tree.props['data-harness-page-loading'], '')
})

// ── 关行消失 ─────────────────────────────────────────────────────────────────

test('关掉模块行：它的页面不被登记、块不被请求；其它模块照常', async () => {
  const activeModules = ALL_MODULES.filter((id) => id !== 'shell')
  const run = loadEntry({ registry: registryPayload({ activeModules }) })
  run.apply()
  await settle()
  const keys = run.pageEntries().map((entry) => entry.options.key)
  const shellPages = pagesOf('shell')
  assert.ok(shellPages.length > 0, 'shell 模块有页面')
  for (const page of shellPages) {
    assert.ok(!keys.includes(page.key), `关掉 shell 行后 ${page.key} 不应登记`)
  }
  assert.deepEqual(
    keys.sort(),
    ALL_PAGES.filter((page) => page.moduleId !== 'shell')
      .map((page) => page.key)
      .sort(),
    '只剩其它模块的页面（与模块数无关：所有非 shell 模块的并集）',
  )

  // 渲染所有已登记的页：只会请求还登记着的块，shell 的块一个都不请求
  for (const key of keys) run.renderPage(key)
  await settle()
  for (const page of shellPages) {
    assert.ok(!run.asyncChunks.some((file) => file.endsWith(page.chunk)), `${page.chunk} 不应被请求`)
  }
  assert.ok(run.asyncChunks.length > 0, '其它模块的块照常按需请求')
})

test('根行不活跃：一页都不登记、一个页面块都不请求', async () => {
  const run = loadEntry({ registry: registryPayload({ activeModules: ALL_MODULES, rootActive: false }) })
  run.apply()
  await settle()
  assert.deepEqual(run.pageEntries(), [], '根行不是活跃行 → 不登记任何页面')
  assert.deepEqual(run.asyncChunks, [])
})

test('注册表读不到：不抛错、不登记页面，只 warn', async () => {
  const run = loadEntry({ fetchError: new Error('network down') })
  run.apply()
  await settle()
  assert.deepEqual(run.pageEntries(), [])
  assert.deepEqual(run.asyncChunks, [])
  assert.ok(run.consoleWarns.some((args) => String(args[0]).includes('读取模块注册表失败')), 'warn 出可读原因')
})

// ── 双来源：注册表模块页 + 运行期 cockpit.page 槽页（旧插件形态）────────────────────

/** 模拟一个旧插件：`apply` 里往 `cockpit.page` 登记一页（不等插槽声明，走 inject 排队）。 */
function registerLegacyPage(run, page) {
  run.slots.inject('cockpit.page', () =>
    run.slots.register(
      { name: 'cockpit.page', key: page.key, order: page.order, label: () => page.label },
      function LegacyPage() {
        return null
      },
    ),
  )
}

function cockpitSnapshot(run) {
  const main = run.entries.find((entry) => entry.options?.name === 'main' && entry.options?.key === 'cockpit')
  assert.ok(main, '驾驶舱 main 面板必须登记')
  return main.options.inject().store.getSnapshot()
}

test('注册表页与兼容扩展槽页同时进标签栏（按 order 排）；关模块行只掉模块页', async () => {
  const legacy = { key: 'legacy-plugin', order: 40, label: '旧插件页' }
  const run = loadEntry()
  registerLegacyPage(run, legacy)
  run.apply()
  await settle()

  // 排序与驾驶舱合并页面时同口径（`modules/shell/src/client/cockpit/pages.ts` 的 `comparePages`）：
  // order 升序，同 order 按 ASCII key —— 不按随 locale 变的 label（N1：zh/C 下同序号页面次序漂移）。
  const expected = [
    ...ALL_PAGES.map((page) => ({ key: page.key, order: page.order, label: page.label })),
    legacy,
  ]
    .sort((a, b) => a.order - b.order || a.key.localeCompare(b.key))
    .map((page) => page.key)
  assert.deepEqual(
    plain(cockpitSnapshot(run).pages.map((page) => page.key)),
    expected,
    '标签栏 = 注册表模块页 + 运行期 cockpit.page 槽页',
  )
  const keys = run.pageEntries().map((entry) => entry.options.key)
  assert.ok(keys.includes('legacy-plugin'), '旧插件的页仍登记在同一个 cockpit.page 槽上')

  // 关掉 shell 模块行：模块页面消失，旧插件页与其它模块页仍在
  const off = loadEntry({ registry: registryPayload({ activeModules: ALL_MODULES.filter((id) => id !== 'shell') }) })
  registerLegacyPage(off, legacy)
  off.apply()
  await settle()
  const offPages = plain(cockpitSnapshot(off).pages.map((page) => page.key))
  const shellPageKeys = pagesOf('shell').map((page) => page.key)
  for (const key of shellPageKeys) assert.ok(!offPages.includes(key), `关 shell 行后模块页 ${key} 消失`)
  assert.ok(offPages.includes(legacy.key), '旧插件页面不受模块行影响')
  // K6 占位页 `harness-memory` 已被四个 Horon 页面替换（ME2）：这里改为按生成表逐个断言
  // 「所有非 shell 模块页面都还在」（不写死任何一页的 key）。
  const otherModulePages = ALL_PAGES.filter((page) => page.moduleId !== 'shell').map((page) => page.key)
  assert.ok(otherModulePages.length >= 2, '至少还有两个非 shell 模块页面')
  for (const key of otherModulePages) assert.ok(offPages.includes(key), `其它模块页面 ${key} 照常`)
})

test('注册表优先：同 key 时槽页被忽略（标签与渲染都用模块页）并 warn，其余页面照常登记', async () => {
  const shellPage = pagesOf('shell')[0]
  assert.ok(shellPage, 'shell 模块有页面')
  const run = loadEntry()
  registerLegacyPage(run, { key: shellPage.key, order: shellPage.order, label: '旧设计系统' })
  run.apply()
  await settle()

  // 标签栏：注册表是唯一真源，同 key 保留模块页（槽页被忽略）
  const snapshot = plain(cockpitSnapshot(run).pages)
  const winner = snapshot.find((page) => page.key === shellPage.key)
  assert.equal(winner.moduleId, shellPage.moduleId, '胜出的是注册表里的模块页')
  assert.notEqual(winner.label, '旧设计系统', '槽页的标签不抢占注册表页')
  assert.equal(snapshot.filter((page) => page.key === shellPage.key).length, 1, '同 key 只留一条')

  // 渲染：入口照常登记模块页，并给它比槽默认 priority 0 更低的优先级 → keyed 槽最低者渲染 = 模块页
  const registryEntry = run.pageEntries().find(
    (entry) => entry.options.key === shellPage.key && typeof entry.options.priority === 'number' && entry.options.priority < 0,
  )
  assert.ok(registryEntry, '入口给注册表页一个低于槽默认 0 的 priority')
  const legacyEntry = run.pageEntries().find(
    (entry) => entry.options.key === shellPage.key && (entry.options.priority ?? 0) === 0,
  )
  assert.ok(legacyEntry, '槽里的旧页仍在槽上（被遮蔽但不移除别人的登记）')
  const rendered = run.renderPage(shellPage.key)
  assert.ok(rendered !== null && rendered !== undefined, '同 key 渲染出的是注册表页（PageHost）')

  // 入口没有因为同 key 冲突中断登记：其它模块页面照常登记
  const keys = run.pageEntries().map((entry) => entry.options.key)
  const other = ALL_PAGES.find((page) => page.moduleId !== 'shell' && page.key !== shellPage.key)
  assert.ok(other, '至少还有一个别的模块页面用来验证继续登记')
  assert.ok(keys.includes(other.key), `其它页面 ${other.key} 照常登记`)
  assert.equal(
    keys.filter((key) => key === shellPage.key).length,
    2,
    '这个 key 有两条登记：槽里的旧页（被遮蔽）+ 注册表页（更低 priority，胜出）',
  )
  assert.ok(
    run.consoleWarns.some(
      (args) => String(args[0]).includes('注册表优先覆盖') && String(args[0]).includes(shellPage.key),
    ),
    '同 key 冲突要记一条诊断（含 key 与「注册表优先」结论）',
  )
  assert.ok(
    !run.consoleWarns.some((args) => String(args[0]).includes('读取模块注册表失败')),
    '同 key 冲突不能被误报成注册表读取失败',
  )
})

test('跨包耦合：同 key 槽页（默认 priority 0）被入口更低 priority 遮蔽；停用模块的槽页残留被驾驶舱屏蔽；仅扩展 key 保留', async () => {
  const shellPage = pagesOf('shell')[0]
  const otherModule = ALL_MODULES.find((id) => id !== 'shell' && pagesOf(id).length > 0)
  assert.ok(shellPage && otherModule, '至少两个带页面的模块')
  const otherPage = pagesOf(otherModule)[0]
  const activeModules = ALL_MODULES.filter((id) => id !== otherModule)
  const run = loadEntry({ registry: registryPayload({ activeModules }) })

  // 三种槽页：同 key（活跃模块）、停用模块的残留、注册表没声明的扩展页。
  const extension = { key: 'ext-only', order: 99, label: '扩展页' }
  registerLegacyPage(run, { key: shellPage.key, order: shellPage.order, label: '旧槽页' })
  registerLegacyPage(run, { key: otherPage.key, order: otherPage.order, label: '残留槽页' })
  registerLegacyPage(run, extension)
  run.apply()
  await settle()

  // 1) 入口登记的 priority：注册表页 < 槽默认 0（`PAGE_REPLACES_SLOT_PRIORITY`），槽页仍是 0。
  //    这是「`pagesFromSlotEntries` 读到的槽页」与「入口登记遮蔽它」之间的耦合点。
  const sameKey = run.pageEntries().filter((entry) => entry.options.key === shellPage.key)
  const registryEntry = sameKey.find((entry) => typeof entry.options.priority === 'number' && entry.options.priority < 0)
  const legacyEntry = sameKey.find((entry) => (entry.options.priority ?? 0) === 0)
  assert.ok(registryEntry, '注册表页以低于槽默认 0 的 priority 登记')
  assert.ok(legacyEntry, '同 key 槽页仍在槽上（默认 priority 0）')

  // 2) 停用模块：入口不登记它的页面（槽里的残留页是别人登记的，入口不动它）；
  //    驾驶舱合并时按「已声明 key」把残留页屏蔽，并 warn 一次（含 key）。
  const otherEntries = run.pageEntries().filter((entry) => entry.options.key === otherPage.key)
  assert.equal(otherEntries.length, 1, '停用模块的页面只有槽里那条残留登记')
  assert.equal(otherEntries[0].options.priority ?? 0, 0, '残留页仍是槽默认 priority')
  const snapshot = plain(cockpitSnapshot(run).pages)
  assert.ok(!snapshot.some((page) => page.key === otherPage.key), '停用模块的槽页残留不进标签栏')
  assert.ok(
    run.consoleWarns.some(
      (args) => String(args[0]).includes('残留页') && String(args[0]).includes(otherPage.key),
    ),
    '残留页被屏蔽时记一条含 key 的诊断',
  )

  // 3) 同 key：标签栏只留注册表页（moduleId 是模块的）；渲染取最低 priority = 注册表页。
  const winner = snapshot.find((page) => page.key === shellPage.key)
  assert.equal(winner.moduleId, shellPage.moduleId, '同 key 胜出的是注册表页')
  assert.equal(snapshot.filter((page) => page.key === shellPage.key).length, 1, '同 key 只留一条')
  const rendered = run.renderPage(shellPage.key)
  assert.ok(rendered !== null && rendered !== undefined, '同 key 渲染出的是注册表页（PageHost）')

  // 4) 仅扩展 key：注册表没声明 → 槽页照常进标签栏（兼容扩展不受影响）。
  assert.ok(snapshot.some((page) => page.key === extension.key), '扩展 key 的槽页保留在标签栏')
  assert.equal(
    snapshot.find((page) => page.key === extension.key).moduleId,
    '',
    '扩展页不属于任何模块',
  )
})

test('单页登记抛错不中断其余页面（每页各自 try/catch；故意让**第一个**页面抛错，后面还有页面）', async () => {
  // 抛错页必须是登记顺序里的前面那个（MODULES 顺序），否则「后面的页面照常登记」测不出来：
  // 检查方实测把 try/catch 去掉后，抛错页是最后一页时这条仍然绿。
  const withPages = ALL_MODULES.filter((id) => pagesOf(id).length > 0)
  const firstId = withPages[0]
  const laterId = withPages[1]
  const firstPage = pagesOf(firstId)[0]
  const laterPage = pagesOf(laterId)[0]
  assert.ok(firstPage && laterPage, '至少两个模块各有一个页面')
  const run = loadEntry({ registerThrowsForKey: firstPage.key })
  run.apply()
  await settle()
  const keys = run.pageEntries().map((entry) => entry.options.key)
  assert.ok(!keys.includes(firstPage.key), '抛错的那一页没登记上')
  assert.ok(keys.includes(laterPage.key), `后面登记的页面 ${laterPage.key} 照常登记（循环没被打断）`)
  assert.ok(
    run.consoleWarns.some((args) => String(args[0]).includes('登记页面') && String(args[0]).includes(firstPage.key)),
    '失败的单页记一条诊断',
  )
  assert.ok(
    !run.consoleWarns.some((args) => String(args[0]).includes('读取模块注册表失败')),
    '单页失败不能被误报成注册表读取失败',
  )
  // 其余页面仍然按需加载
  run.renderPage(laterPage.key)
  await settle()
  assert.ok(run.asyncChunks.some((file) => file.endsWith(laterPage.chunk)), '剩下的页面按需块照常请求')
})

test('页面标签走 locale（驾驶舱合并页面时本地化）：en 下是 Design system，内核表没有的退回 label', async () => {
  const shellPage = pagesOf('shell')[0]
  assert.ok(shellPage, 'shell 模块有页面')
  const zh = loadEntry()
  zh.apply()
  await settle()
  assert.equal(
    plain(cockpitSnapshot(zh).pages.find((page) => page.key === shellPage.key).label),
    '设计系统',
    '默认中文标签',
  )

  const en = loadEntry({ locale: 'en' })
  en.apply()
  await settle()
  assert.equal(
    plain(cockpitSnapshot(en).pages.find((page) => page.key === shellPage.key).label),
    'Design system',
    'en 下标签不写死中文（驾驶舱合并时走 locale / 内核文案表）',
  )
  assert.ok(en.dictionaries.has('dsh-harness:pages'), '页面标题字典注册进 DSH locale 的独立命名空间')
  // K6 占位页 `harness-memory` 已被四个 Horon 页面替换（ME2），而四个 Horon 页现在都在内核
  // 文案表里（`page.<key>.title`）：en 下取内核 en 标题；内核表没有的页退回 module.json 的 label。
  // 期望值按内核表推导，不写死。
  const { KERNEL_MESSAGES } = await import('@dsh-harness/kernel/browser')
  const other = ALL_PAGES.find((page) => page.moduleId !== 'shell' && page.key !== shellPage.key)
  assert.ok(other, '至少还有一个别的模块页面用来验证标签')
  const otherTitle = KERNEL_MESSAGES[`page.${other.key}.title`]
  const expectedOtherLabel = otherTitle?.en ?? other.label
  assert.equal(
    plain(cockpitSnapshot(en).pages.find((page) => page.key === other.key).label),
    expectedOtherLabel,
    '内核文案表有词条的页取 en 标题；没有的退回 module.json 的 label',
  )
  // 「内核表没有的页退回清单 label」这条原意用入口同一个 labeler 对一个不在内核表里的
  // 页面 key 直接验（当前所有真实模块页都在内核文案表里，没有现成的真实缺词条页）。
  const { createPageLabeler } = await import('../src/client/entry/labels.ts')
  const labelFor = createPageLabeler(en.ctx)
  assert.equal(
    labelFor({ key: 'not-in-kernel-table', label: 'Fallback Label' }),
    'Fallback Label',
    '内核表没有的页退回清单 label',
  )
  // 入口登记进插槽的 label thunk 也走同一个 locale 命名空间（`dsh-harness:pages`，由驾驶舱注册）；
  // 命名空间对不上时会退回清单 label，这条断言同时守住两边常量一致。
  assert.equal(
    en.pageEntries().find((entry) => entry.options.key === shellPage.key).options.label(),
    'Design system',
    '入口登记的 label thunk 从驾驶舱注册的 locale 命名空间取 en 标签',
  )

  // 没有 locale 服务时退回内核 translator（默认中文），不抛错
  const fallback = loadEntry({ noLocale: true })
  fallback.apply()
  await settle()
  assert.equal(
    plain(cockpitSnapshot(fallback).pages.find((page) => page.key === shellPage.key).label),
    '设计系统',
    '无 locale 服务时用内核 translator 兜底',
  )
})

// ── 可重入 ───────────────────────────────────────────────────────────────────

test('可重入：dispose 后登记清空；再次 apply 不重复注入、状态重建、左侧面板只挂一次', async () => {
  const run = loadEntry()
  run.apply()
  await settle()

  const firstKeys = run.pageEntries().map((entry) => entry.options.key)
  assert.equal(firstKeys.length, ALL_PAGES.length)
  const firstStyles = run.styles.length
  assert.equal(
    run.entries.filter((entry) => entry.options?.name === 'settings.section' && entry.options?.id === LEFT_PANEL_SECTION_ID).length,
    1,
    '左侧面板由入口挂载一次（settings.section 一条）',
  )
  const firstPanelCount = run.entries.filter(
    (entry) => entry.options?.name === 'settings.section' && entry.options?.id === LEFT_PANEL_SECTION_ID,
  ).length

  // 模拟根行关掉：清掉本上下文的所有 effect
  run.disposeAll()
  assert.deepEqual(run.pageEntries(), [], 'dispose 后页面登记全部撤销')
  assert.equal(
    run.entries.filter((entry) => entry.options?.name === 'settings.section' && entry.options?.id === LEFT_PANEL_SECTION_ID).length,
    0,
    'dispose 后左侧面板设置 section 也撤销',
  )
  const removedStyles = run.styles.filter((style) => style.removed === true).length
  assert.equal(removedStyles, firstStyles, 'dispose 后入口注入的 style 全部移除')

  // 再打开（同一份模块产物再 apply 一次）：全新上下文
  const second = loadEntry()
  second.apply()
  await settle()
  assert.deepEqual(
    second.pageEntries().map((entry) => entry.options.key).sort(),
    [...firstKeys].sort(),
    '再打开后页面集合重建，和第一次一样',
  )
  assert.equal(
    second.entries.filter((entry) => entry.options?.name === 'settings.section' && entry.options?.id === LEFT_PANEL_SECTION_ID).length,
    firstPanelCount,
    '左侧面板仍然只挂一次（不重复注入）',
  )
  assert.equal(
    second.entries.filter((entry) => entry.options?.name === 'main' && entry.options?.key === 'cockpit').length,
    1,
    '驾驶舱 main 面板只有一条',
  )
  assert.equal(
    second.entries.filter((entry) => entry.options?.name === 'sidebar.panellist' && entry.options?.id === 'cockpit').length,
    1,
    '驾驶舱侧栏入口只有一条',
  )
  assert.deepEqual(second.asyncChunks, [], '再打开后的首屏仍然只引入口')
  assert.deepEqual(second.consoleWarns, [], '重新 apply 不产生新的 warn')
})
