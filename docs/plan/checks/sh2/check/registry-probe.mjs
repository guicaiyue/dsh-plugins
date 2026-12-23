/**
 * SH2 检查 · 注册表驱动探针（独立于开发测试的 vm 桩）。
 *
 * 只读地跑构建产物 `packages/dsh-harness/dist/client.js`，用桩替换 React/DOM/slots/locale，
 * 直接喂 `GET /api/harness/registry` 的载荷，验证驾驶舱标签页真的由 `modules` +
 * `activeModules`（+ 根行状态）算出来，而不是偷看 `cockpit.page` 插槽：
 *   1. 清单自带两页（设计系统 + Memory）→ 标签按 order 排；
 *   2. 改载荷里的 label / 加一页 → 标签跟着载荷变（证明不是读被打进产物的 MODULES）；
 *   3. 载荷里 modules 顺序颠倒 → 标签顺序不变；
 *   4. 同 key 去重（先出现者胜）、同 order 按 label、非活跃模块不出现；
 *   5. rootActive:false → 一页不显示（空状态 visual）；
 *   6. 没有 activeModules → 一页不显示；
 *   7. 插槽里预先塞一条清单外的页面 → 标签栏不出现它；产物里没有 entriesOfSlot 读法；
 *   8. 没有 rows 时按根行活跃处理。
 *
 * 用法：node registry-probe.mjs <repo-root>
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const repo = process.argv[2]
if (!repo) {
  console.error('用法：node registry-probe.mjs <repo-root>')
  process.exit(2)
}
const distFile = path.join(repo, 'packages/dsh-harness/dist/client.js')
const modulesDir = path.join(repo, 'modules')
if (!fs.existsSync(distFile)) {
  console.error(`缺少 ${distFile}；先构建 dsh-harness`)
  process.exit(2)
}
const source = fs.readFileSync(distFile, 'utf8')

function readManifests() {
  return fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(modulesDir, name, 'module.json')))
    .sort()
    .map((name) => JSON.parse(fs.readFileSync(path.join(modulesDir, name, 'module.json'), 'utf8')))
}

/** 与真实 kernel 同形的载荷（modules 来自 module.json，行状态全活跃）。 */
function realPayload({ rootActive = true } = {}) {
  const manifests = readManifests()
  return {
    package: 'dsh-harness',
    rootRow: { id: 'dsh-harness', name: 'dsh-harness' },
    loaderAvailable: true,
    rows: [
      { id: 'dsh-harness', name: 'dsh-harness', moduleId: null, present: true, disabled: !rootActive, active: rootActive },
      ...manifests.flatMap((manifest) =>
        manifest.hostRows.map((row) => ({
          id: row.id,
          name: `dsh-harness/${row.subpath}`,
          moduleId: manifest.id,
          present: true,
          disabled: false,
          active: true,
        })),
      ),
    ],
    activeModules: manifests.map((manifest) => manifest.id),
    modules: manifests.map((manifest) => ({
      id: manifest.id,
      name: manifest.name,
      dir: `modules/${manifest.id}`,
      pages: manifest.pages.map((page) => ({
        slot: manifest.client?.slot ?? 'cockpit.page',
        key: page.key,
        label: page.label,
        order: page.order ?? 0,
        component: page.component,
        export: page.export ?? 'default',
      })),
    })),
  }
}

const plain = (value) => JSON.parse(JSON.stringify(value))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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

/**
 * 在 vm 里跑入口产物。`phantomSlotEntry: true` 时在 apply 之前直接往 `cockpit.page`
 * 塞一条清单里没有的页面（旧包协议：谁登记谁出现），用来证明新驾驶舱不读插槽条目。
 */
async function load(payload, { phantomSlotEntry = false, locale = 'zh' } = {}) {
  const entries = []
  const effects = []
  const styles = []
  const storage = new Map()
  const dictionaries = new Map()
  const pendingInject = new Map()
  const declarations = new Set(['main', 'sidebar.panellist'])
  const componentEffects = []

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: (effect) => {
      const dispose = effect()
      if (typeof dispose === 'function') componentEffects.push(dispose)
    },
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  const toChildren = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value])
  const jsx = (type, props, key) => ({ type, props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) }, children: toChildren(props?.children) })
  const jsxRuntime = { jsx, jsxs: jsx, Fragment: React.Fragment }

  const document = {
    head: { appendChild: (node) => styles.push(node) },
    createElement: (tag) => ({
      tag,
      textContent: '',
      setAttribute(key, value) {
        this[key] = value
      },
      remove() {
        this.removed = true
      },
    }),
  }
  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
  }

  const slots = {
    register(options, component) {
      entries.push({ options, component })
      if (options.name === 'main' && options.children?.['cockpit.page']) {
        declarations.add('cockpit.page')
        const queue = pendingInject.get('cockpit.page')
        if (queue) {
          pendingInject.delete('cockpit.page')
          for (const callback of queue) callback()
        }
      }
      return () => {}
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
    subscribe() {
      return () => {}
    },
  }
  if (phantomSlotEntry) {
    slots.register({ name: 'cockpit.page', key: 'phantom-slot-only', order: 0, label: () => 'Phantom' }, () => null)
  }

  const localeService = {
    register(namespace, dictionary) {
      dictionaries.set(namespace, dictionary)
      return () => dictionaries.delete(namespace)
    },
    bind(namespace) {
      return (key, vars) => {
        let value = dictionaries.get(namespace)?.[locale]?.[key] ?? key
        if (vars) for (const [name, replacement] of Object.entries(vars)) value = value.replaceAll(`{${name}}`, String(replacement))
        return value
      }
    },
    subscribe() {
      return () => {}
    },
  }

  let loaded
  const sandbox = {
    console: { warn: () => {}, error: () => {}, log: () => {}, info: () => {} },
    document,
    localStorage,
    fetch: async () => ({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(payload)) }),
    AbortController,
    DOMException,
    setTimeout,
    clearTimeout,
    React,
    window: { __ModuleLoader__: { load(entry) { loaded = entry } }, localStorage },
  }
  vm.createContext(sandbox)
  vm.runInContext(source, sandbox, { filename: 'client.js' })
  assert.ok(loaded, '入口必须调用 window.__ModuleLoader__.load')

  const ctx = {
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return () => {}
    },
    slots,
    locale: localeService,
  }
  const plugin = loaded.factory((specifier) => {
    if (specifier === 'react') return React
    if (specifier === 'react/jsx-runtime') return jsxRuntime
    throw new Error(`unexpected require(${specifier})`)
  })
  plugin.apply(ctx)
  for (let index = 0; index < 3; index += 1) await sleep(0)

  const main = entries.find((entry) => entry.options.name === 'main' && entry.options.key === 'cockpit')
  assert.ok(main, '没有登记 main 面板 cockpit')
  const face = main.options.inject()
  const render = () =>
    main.component({ ...face, renderSlot: (slot, owner, options) => ({ type: 'page', slot, owner, options }) })
  return {
    face,
    entries,
    effects,
    styles,
    storage,
    render,
    tabs() {
      const tree = render()
      return findAll(tree, (node) => node.props?.className === 'dwc-tab').map((node) => ({
        key: node.props.key,
        label: node.children.join(''),
        selected: node.props['aria-selected'],
      }))
    },
    emptyBoxes() {
      return findAll(render(), (node) => node.props?.['data-dsh-cockpit-status'] === 'empty')
    },
  }
}

const failures = []
let passes = 0
function check(label, fn) {
  try {
    const detail = fn()
    passes += 1
    console.log(`PASS ${label}${detail === undefined || detail === '' ? '' : ` —— ${detail}`}`)
  } catch (error) {
    failures.push(label)
    console.log(`FAIL ${label} —— ${error.message}`)
  }
}

// 1. 清单自带两页
{
  const payload = realPayload()
  const expected = payload.modules
    .flatMap((module) => (payload.activeModules.includes(module.id) ? module.pages : []))
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
  const bundle = await load(payload)
  check('标签栏按 order 升序显示清单里的页面（设计系统 order5 在 Memory order91 前）', () => {
    const tabs = bundle.tabs()
    assert.deepEqual(tabs.map((tab) => tab.key), expected.map((page) => page.key))
    assert.deepEqual(tabs.map((tab) => tab.label), expected.map((page) => page.label))
    assert.equal(tabs[0].key, 'design-system')
    assert.equal(tabs[0].selected, 'true')
    return `${JSON.stringify(tabs.map((tab) => [tab.key, tab.label]))}`
  })
}

// 2. 标签来自注册表载荷，不是被打进产物的 MODULES
{
  const payload = realPayload()
  const shell = payload.modules.find((module) => module.id === 'shell')
  shell.pages[0].label = '改过的标签'
  shell.pages.push({ slot: 'cockpit.page', key: 'probe-page', label: '探针页', order: 3 })
  const bundle = await load(payload)
  check('改载荷里的 label / 加一页 → 标签栏跟着载荷变（不是读产物里写死的 MODULES）', () => {
    const tabs = bundle.tabs()
    assert.deepEqual(tabs.map((tab) => tab.key), ['probe-page', 'design-system', 'harness-memory'])
    assert.deepEqual(tabs.map((tab) => tab.label), ['探针页', '改过的标签', 'Memory'])
    assert.equal(bundle.face.store.getSnapshot().pages.length, 3)
    return JSON.stringify(tabs.map((tab) => tab.label))
  })
}

// 3. 载荷里 modules 顺序不影响标签顺序
{
  const payload = realPayload()
  payload.modules.reverse()
  const bundle = await load(payload)
  check('载荷 modules 顺序颠倒 → 标签仍按 order 排', () => {
    assert.deepEqual(bundle.tabs().map((tab) => tab.key), ['design-system', 'harness-memory'])
    return 'design-system, harness-memory'
  })
}

// 4. 同 key 去重 / 同 order 按 label / 非活跃模块不出现
{
  const payload = {
    rows: [{ moduleId: null, active: true }],
    activeModules: ['zed', 'alpha'],
    modules: [
      { id: 'zed', pages: [{ key: 'dup', label: 'Z', order: 1 }, { key: 'tie-b', label: 'B', order: 5 }] },
      { id: 'alpha', pages: [{ key: 'dup', label: 'A', order: 1 }, { key: 'tie-a', label: 'A', order: 5 }] },
      { id: 'off', pages: [{ key: 'offpage', label: 'Off', order: -1 }] },
    ],
  }
  const bundle = await load(payload)
  check('同 key 只留一条（先出现者胜）、同 order 按 label、非活跃模块不出页', () => {
    const tabs = bundle.tabs()
    assert.deepEqual(tabs.map((tab) => tab.key), ['dup', 'tie-a', 'tie-b'])
    assert.deepEqual(tabs.map((tab) => tab.label), ['Z', 'A', 'B'])
    assert.equal(tabs.filter((tab) => tab.key === 'dup').length, 1)
    const pages = plain(bundle.face.store.getSnapshot().pages)
    assert.equal(pages.find((page) => page.key === 'dup').moduleId, 'zed')
    assert.ok(!tabs.some((tab) => tab.key === 'offpage'))
    return JSON.stringify(tabs.map((tab) => [tab.key, tab.label]))
  })
}

// 5. rootActive:false
{
  const payload = realPayload({ rootActive: false })
  const bundle = await load(payload)
  check('rootActive:false → 一页都不显示（status ready、detail root-row-inactive、空状态）', () => {
    const snapshot = bundle.face.store.getSnapshot()
    assert.equal(snapshot.status, 'ready')
    assert.deepEqual(plain(snapshot.pages), [])
    assert.equal(snapshot.detail, 'root-row-inactive')
    assert.equal(bundle.tabs().length, 0)
    assert.equal(bundle.emptyBoxes().length, 1)
    return JSON.stringify({ detail: snapshot.detail, tabs: 0, empty: 1 })
  })
}

// 6. 没有 activeModules
{
  const payload = realPayload()
  delete payload.activeModules
  const bundle = await load(payload)
  check('载荷缺 activeModules → 一页都不显示（不猜活跃）', () => {
    const snapshot = bundle.face.store.getSnapshot()
    assert.equal(snapshot.status, 'ready')
    assert.deepEqual(plain(snapshot.pages), [])
    assert.equal(bundle.tabs().length, 0)
    return 'pages=0'
  })
}

// 7. 旧协议：槽里多一条清单外的页面
{
  const payload = realPayload()
  const bundle = await load(payload, { phantomSlotEntry: true })
  check('cockpit.page 插槽里多一条清单外页面 → 标签栏不出现它；产物不读 entriesOfSlot', () => {
    const tabs = bundle.tabs()
    assert.deepEqual(tabs.map((tab) => tab.key), ['design-system', 'harness-memory'])
    assert.ok(!tabs.some((tab) => tab.key === 'phantom-slot-only'))
    assert.ok(!source.includes('entriesOfSlot'), 'dist/client.js 仍含 entriesOfSlot')
    return 'phantom 未出现；dist 无 entriesOfSlot'
  })
}

// 8. 没有 rows 时按根行活跃处理
{
  const payload = realPayload()
  delete payload.rows
  const bundle = await load(payload)
  check('载荷缺 rows → 按根行活跃处理，页面照常显示', () => {
    assert.deepEqual(bundle.tabs().map((tab) => tab.key), ['design-system', 'harness-memory'])
    return 'design-system, harness-memory'
  })
}

// 9. 全空模块
{
  const bundle = await load({ rows: [{ moduleId: null, active: true }], activeModules: ['x'], modules: [] })
  check('模块清单为空 → 空状态（不白屏、不抛错）', () => {
    assert.equal(bundle.face.store.getSnapshot().status, 'ready')
    assert.equal(bundle.emptyBoxes().length, 1)
    return 'empty state'
  })
}

console.log(`\n结果：${passes} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  console.error(`失败：${failures.join(' | ')}`)
  process.exit(1)
}
