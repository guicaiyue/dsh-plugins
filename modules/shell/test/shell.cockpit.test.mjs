// modules/shell/test/shell.cockpit.test.mjs —— 驾驶舱（搬自旧包 packages/dsh-cockpit）在新实现下的行为。
//
// 两组用例：
//   1. 纯逻辑（直接 import `src/client/cockpit/*.ts`）：模块清单 + 活跃模块 → 标签栏页面、
//      标签兜底、当前页解析、可订阅快照、注册表载荷解析；
//   2. 真实构建产物（`packages/dsh-harness/dist/client.js`，在 node:vm 里跑）：驾驶舱真的被装进
//      唯一浏览器入口、标签栏来自模块清单、关掉模块行后它的标签消失、点开能渲染、
//      记住的标签页生效、locale 生效、卸载干净。
//
// 对应旧包 `packages/dsh-cockpit/test/{console,pages}.test.mjs`（15 条）的每条行为：
// 插槽协议换成清单协议，断言强度只升（旧包自己的 15 条仍然原样跑，旧包本轮不动）。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'
import {
  KERNEL_MESSAGES,
  readActiveModules,
  readModules,
  readRootActive,
} from '@dsh-harness/kernel/browser'

import {
  ACTIVE_KEY,
  LOCALE_NAMESPACE,
  PANEL_ID,
  PANEL_ORDER,
  PAGE_SLOT,
  REGISTRY_PATH,
} from '../src/client/cockpit/constants.ts'
import { COCKPIT_MESSAGES, flatDictionaries } from '../src/client/cockpit/messages.ts'
import {
  createCockpitStore,
  COCKPIT_LOADING,
} from '../src/client/cockpit/store.ts'
import {
  comparePages,
  declaredPageKeys,
  mergePageSources,
  pageLabel,
  pagesFromModules,
  readStoredActive,
  resolveActiveKey,
  storeActive,
} from '../src/client/cockpit/pages.ts'

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = path.resolve(moduleDir, '../..')
const distFile = path.join(rootDir, 'packages/dsh-harness/dist/client.js')
const modulesDir = path.join(rootDir, 'modules')

/** 仓库里所有模块清单（单一真源；期望值从这里推导，不写死页面清单）。 */
function readManifests() {
  return fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(modulesDir, name, 'module.json')))
    .sort()
    .map((name) => JSON.parse(fs.readFileSync(path.join(modulesDir, name, 'module.json'), 'utf8')))
}

/** 一份注册表载荷，形状与 `packages/dsh-harness/src/kernel.ts` 的 `getRegistry()` 一致。 */
function registryPayload(options = {}) {
  const manifests = readManifests()
  const rootActive = options.rootActive !== false
  const activeModules = options.activeModules ?? manifests.map((manifest) => manifest.id)
  return {
    package: 'dsh-harness',
    rootRow: { id: 'dsh-harness', name: 'dsh-harness' },
    registryPath: REGISTRY_PATH,
    loaderAvailable: true,
    rows: [
      {
        id: 'dsh-harness',
        name: 'dsh-harness',
        moduleId: null,
        present: true,
        disabled: !rootActive,
        fiberState: rootActive ? 'ACTIVE' : 'DISPOSED',
        active: rootActive,
      },
      ...manifests.flatMap((manifest) =>
        manifest.hostRows.map((row) => ({
          id: row.id,
          name: `dsh-harness/${row.subpath}`,
          moduleId: manifest.id,
          present: true,
          disabled: false,
          fiberState: 'ACTIVE',
          active: true,
        })),
      ),
    ],
    activeModules,
    missingRowNames: [],
    modules: manifests.map((manifest) => ({
      id: manifest.id,
      name: manifest.name,
      description: manifest.description ?? '',
      dir: `modules/${manifest.id}`,
      rows: manifest.hostRows.map((row) => row.id),
      rowNames: manifest.hostRows.map((row) => `dsh-harness/${row.subpath}`),
      pages: manifest.pages.map((page) => ({
        slot: manifest.client?.slot ?? PAGE_SLOT,
        key: page.key,
        label: page.label,
        order: page.order ?? 0,
        component: page.component,
        export: page.export ?? 'default',
      })),
    })),
  }
}

/**
 * 期望的页面顺序（独立于实现再算一遍：order 升序，同 order 按 `key`，用实现导出的
 * `comparePages` 同一比较器）。次键是 ASCII `key` 而不是随 locale 变的 `label`。
 */
function expectedPages(payload) {
  const active = new Set(payload.activeModules)
  const pages = []
  for (const module of payload.modules) {
    if (!active.has(module.id)) continue
    for (const page of module.pages) pages.push({ ...page, moduleId: module.id, order: page.order ?? 0 })
  }
  return pages.sort(comparePages)
}

function expectedKeys(payload) {
  return expectedPages(payload).map((page) => page.key)
}

/** 期望的页面标签（en 下内核文案表有词条取 en 标题；没有的退回 module.json 的 label）。 */
function expectedLabelsFor(payload, lang) {
  return expectedPages(payload).map(
    (page) => KERNEL_MESSAGES[`page.${page.key}.title`]?.[lang] ?? page.label,
  )
}

function expectedPresentedPages(payload) {
  const pages = expectedPages(payload).filter((page) => page.moduleId !== 'context-domains' || page.key === 'context-domains-agents' || page.key === 'session-observe')
  if (!pages.some((page) => page.moduleId === 'memory' && page.key === 'dsh-horon')) {
    return pages
  }
  return pages.filter((page) => page.moduleId !== 'memory' || page.key === 'dsh-horon')
}

function expectedPresentedKeys(payload) {
  return expectedPresentedPages(payload).map((page) => page.key)
}

function expectedPresentedLabelsFor(payload, lang) {
  return expectedPresentedPages(payload).map(
    (page) => KERNEL_MESSAGES[`page.${page.key}.title`]?.[lang] ?? page.label,
  )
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

function toChildren(value) {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

/** node:vm 里的对象带着另一个 realm 的原型，跨 realm 断言前先转成本地普通值。 */
const plain = (value) => JSON.parse(JSON.stringify(value))

/**
 * 在 node:vm 里跑真实构建产物 `dist/client.js`（唯一浏览器入口，驾驶舱已被打进去）。
 *
 * 桩：React（createElement / jsx-runtime / hooks）、document、localStorage、fetch、
 * slots（含 keyed 子插槽的声明与 `inject` 排队）、locale 服务、ctx.effect。
 */
function loadBundle(options = {}) {
  assert.ok(
    fs.existsSync(distFile),
    '缺少 packages/dsh-harness/dist/client.js；先跑 `pnpm -s nx run dsh-harness:build`',
  )
  const source = fs.readFileSync(distFile, 'utf8')
  const payload = options.registry === undefined ? registryPayload() : options.registry
  const consoleWarns = []
  const styles = []
  const entries = []
  const effects = []
  const declarations = new Set(['main', 'sidebar.panellist', 'settings.section'])
  const pendingInject = new Map()
  const listeners = new Map()
  const dictionaries = new Map()
  const localeListeners = new Set()
  const componentEffects = []
  const fetches = []
  const storage = new Map()

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: (initial) => ({ current: initial }),
    useCallback: (callback) => callback,
    useMemo: (create) => create(),
    useEffect: (effect) => {
      const dispose = effect()
      if (typeof dispose === 'function') componentEffects.push(dispose)
    },
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  const jsx = (type, props, key) => ({
    type,
    props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) },
    children: toChildren(props?.children),
  })
  const jsxRuntime = { jsx, jsxs: jsx, Fragment: React.Fragment }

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
    getItem(key) {
      if (options.storageThrows === true) throw new Error('storage unavailable')
      return storage.has(key) ? storage.get(key) : null
    },
    setItem(key, value) {
      if (options.storageThrows === true) throw new Error('storage unavailable')
      storage.set(key, String(value))
    },
  }
  if (options.stored !== undefined) storage.set(ACTIVE_KEY, options.stored)

  const fetchImpl = async (url, init) => {
    fetches.push({ url, init })
    if (options.fetchError !== undefined) throw options.fetchError
    if (options.httpStatus !== undefined) return { ok: false, status: options.httpStatus, json: async () => ({}) }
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

  const required = []
  const plugin = loaded.factory((specifier) => {
    required.push(specifier)
    if (specifier === 'react') return React
    if (specifier === 'react/jsx-runtime') return jsxRuntime
    throw new Error(`unexpected require('${specifier}')`)
  })
  plugin.apply(ctx)

  const main = entries.find((entry) => entry.options.name === 'main' && entry.options.key === PANEL_ID)
  return {
    entries,
    effects,
    styles,
    storage,
    dictionaries,
    consoleWarns,
    fetches,
    required,
    main,
    declarations,
    /** 模拟旧插件（第三方）往 `cockpit.page` 槽登记一页：走真实 `slots.register`，默认 priority 0。 */
    registerSlotPage(page) {
      return slots.register(
        { name: PAGE_SLOT, key: page.key, order: page.order, label: () => page.label },
        function LegacySlotPage() {
          return null
        },
      )
    },
    /** 驾驶舱注册的 `main` 面板的注入面（`{ t, store }`）。 */
    face: () => {
      assert.ok(main, '驾驶舱必须注册 main 面板')
      return main.options.inject()
    },
    /** 直接渲染驾驶舱面板（宿主 slot 渲染器调组件的方式）。 */
    render(renderSlot) {
      assert.ok(main, '驾驶舱必须注册 main 面板')
      const face = main.options.inject()
      return main.component({ ...face, renderSlot })
    },
    disposeAll() {
      for (const effect of effects) {
        if (typeof effect.dispose === 'function') effect.dispose()
      }
    },
    notifyLocale() {
      for (const listener of [...localeListeners]) listener()
    },
  }
}

/** 等注册表那次 fetch 的整条 promise 链（fetch → json 的 await 与 then/catch）跑完。 */
async function settle() {
  for (let index = 0; index < 3; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

/** 类名单词判定：migrate-shell 之后冻结钩子（`.dwc-*`）与共享 kit 类名（`.ds-*`）同挂一个元素。 */
function hasClass(node, name) {
  return String(node.props?.className ?? '').split(' ').includes(name)
}

function tabsOf(tree) {
  return findAll(tree, (node) => hasClass(node, 'dwc-tab'))
}

// ── 纯逻辑：页面清单来自模块清单 ────────────────────────────────────────────────

test('pagesFromModules：只留活跃模块的页面；顺序 = order 升序、同 order 按 key', () => {
  const payload = registryPayload()
  const pages = pagesFromModules(payload.modules, payload.activeModules)
  assert.deepEqual(pages.map((page) => page.key), expectedKeys(payload))
  assert.equal(pages[0]?.key, 'design-system', '设计系统 order 5 排第一（K13 冻结顺序）')
  for (const page of pages) {
    const manifest = readManifests().find((item) => item.pages.some((entry) => entry.key === page.key))
    const declared = manifest.pages.find((entry) => entry.key === page.key)
    assert.equal(page.label, declared.label, `${page.key} 的标签来自 module.json`)
    assert.equal(page.order, declared.order ?? 0, `${page.key} 的顺序来自 module.json`)
    assert.equal(page.moduleId, manifest.id)
    assert.equal(page.slot, PAGE_SLOT)
  }

  // 关掉一个模块行 → 它的页面消失，其它模块照常
  const withoutShell = pagesFromModules(payload.modules, payload.activeModules.filter((id) => id !== 'shell'))
  assert.deepEqual(withoutShell.map((page) => page.key), expectedKeys({ ...payload, activeModules: payload.activeModules.filter((id) => id !== 'shell') }))
  assert.ok(!withoutShell.some((page) => page.moduleId === 'shell'), 'shell 行的页面不该出现')
})

test('pagesFromModules：坏形状的清单只丢坏项，不抛错（key 空 / 重复 / order 非有限数 / 非活跃）', () => {
  const pages = pagesFromModules(
    [
      { id: 'b', pages: [{ key: 'second', label: '乙', order: 2 }, { key: '', label: '空 key' }, { key: 'second', label: '重复 key' }] },
      { id: 'a', pages: [{ key: 'alpha', label: '甲', order: Number.NaN }, { key: 'beta', label: '乙乙', order: 2 }, { label: '没 key' }] },
      { id: 'c', pages: [{ key: 'inactive', label: '停用', order: -1 }] },
      null,
      { id: '', pages: [{ key: 'no-module', label: '无模块' }] },
    ],
    ['a', 'b'],
  )
  // 同 order 2 的两页按 key 排：beta（模块 a）在 second（模块 b）前，与 label 的中文次序无关。
  assert.deepEqual(pages.map((page) => page.key), ['alpha', 'beta', 'second'])
  assert.deepEqual(pages.map((page) => page.label), ['甲', '乙乙', '乙'])
  assert.deepEqual(pages.map((page) => page.order), [0, 2, 2])

  // 没有 slot 字段时用默认插槽；有就用清单里的
  const withSlot = pagesFromModules([{ id: 'a', pages: [{ key: 'x', label: 'X', slot: 'other.slot' }] }], ['a'])
  assert.equal(withSlot[0]?.slot, 'other.slot')
})

test('排序确定性：order 30 的凭证库与 Horon 维护相对次序与语言环境无关', () => {
  // 真起子进程换 LANG/LC_ALL 跑实现导出的同一个比较器（不是在同一进程里假定 locale 变过）：
  // 旧实现用 `label.localeCompare` 当次键，zh_CN 与 C.UTF-8 下这两页会互换（G3 复核 82/84）。
  const pagesModule = path.resolve(moduleDir, 'src/client/cockpit/pages.ts')
  const script = [
    `const { comparePages } = await import(${JSON.stringify(pathToFileURL(pagesModule).href)})`,
    'const pages = [',
    "  { key: 'horon-maintenance', label: 'Horon 维护', order: 30 },",
    "  { key: 'credentials-vaultwarden', label: '凭证库', order: 30 },",
    "  { key: 'design-system', label: '设计系统', order: 5 },",
    ']',
    "process.stdout.write(JSON.stringify(pages.sort(comparePages).map((page) => page.key)))",
  ].join('\n')
  const orderUnder = (lang) => {
    const env = { ...process.env, LANG: lang, LC_ALL: lang }
    const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env,
    })
    return JSON.parse(stdout)
  }
  const underC = orderUnder('C.UTF-8')
  const underZh = orderUnder('zh_CN.UTF-8')
  const underEn = orderUnder('en_US.UTF-8')
  assert.deepEqual(
    underC,
    ['design-system', 'credentials-vaultwarden', 'horon-maintenance'],
    'order 30 同序号按 ASCII key：credentials-vaultwarden 在 horon-maintenance 前',
  )
  assert.deepEqual(underZh, underC, 'zh_CN.UTF-8 与 C.UTF-8 下顺序必须一致')
  assert.deepEqual(underEn, underC, 'en_US.UTF-8 与 C.UTF-8 下顺序必须一致')
})

test('pageLabel：字符串就用它，空白 / 非字符串 / 取不到 / 抛错的 thunk 一律退回 key（K12a 的既有 bug）', () => {
  assert.equal(pageLabel({ key: 'a', label: '标签' }), '标签')
  assert.equal(pageLabel({ key: 'a', label: '   ' }), 'a')
  assert.equal(pageLabel({ key: 'a', label: 42 }), 'a')
  assert.equal(pageLabel({ key: 'a' }), 'a')
  assert.equal(pageLabel({ key: 'a', label: () => 'thunk' }), 'thunk')
  assert.equal(pageLabel({ key: 'a', label: () => 7 }), 'a')
  assert.equal(
    pageLabel({
      key: 'a',
      label: () => {
        throw new Error('label blew up')
      },
    }),
    'a',
    '标签取值抛错时用 key 兜底，绝不让标签栏挂掉',
  )
  // 整条页面清单里一条坏标签不影响其它页
  const pages = pagesFromModules(
    [
      {
        id: 'a',
        pages: [
          { key: 'boom', label: () => { throw new Error('x') } },
          { key: 'fine', label: '正常' },
        ],
      },
    ],
    ['a'],
  )
  // 同 order（缺省 0）按 key 排：boom 在 fine 前（不再受 label 的中文次序 / LANG 影响）。
  assert.deepEqual(pages.map((page) => [page.key, page.label]), [['boom', 'boom'], ['fine', '正常']])
})

test('当前标签：记住的 key 还在清单里就用它，否则第一页；一页都没有时 null', () => {
  const pages = pagesFromModules(registryPayload().modules, registryPayload().activeModules)
  assert.equal(resolveActiveKey(pages, null), pages[0].key)
  assert.equal(resolveActiveKey(pages, 'gone'), pages[0].key)
  assert.equal(resolveActiveKey(pages, pages[pages.length - 1].key), pages[pages.length - 1].key)
  assert.equal(resolveActiveKey([], 'anything'), null)

  assert.equal(ACTIVE_KEY, 'dsh-cockpit:active', '对外存储键是冻结的契约值')
  const saved = globalThis.localStorage
  try {
    const store = new Map()
    globalThis.localStorage = {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
    }
    storeActive('memory-key')
    assert.equal(readStoredActive(), 'memory-key', '写入并读回 dsh-cockpit:active')
    assert.deepEqual([...store.keys()], [ACTIVE_KEY], '只写这一个键')
  } finally {
    if (saved === undefined) delete globalThis.localStorage
    else globalThis.localStorage = saved
  }
})

test('storage 不可用时读回 null、写入不抛；全局没有 localStorage 也不抛', () => {
  const saved = globalThis.localStorage
  try {
    globalThis.localStorage = {
      getItem() {
        throw new Error('blocked')
      },
      setItem() {
        throw new Error('blocked')
      },
    }
    assert.equal(readStoredActive(), null)
    assert.doesNotThrow(() => storeActive('x'))
    delete globalThis.localStorage
    assert.equal(readStoredActive(), null)
    assert.doesNotThrow(() => storeActive('x'))
  } finally {
    if (saved === undefined) delete globalThis.localStorage
    else globalThis.localStorage = saved
  }
})

test('可订阅快照：内容相同的设置不通知；一个坏订阅者不拖垮其它订阅者', () => {
  const store = createCockpitStore()
  assert.deepEqual(store.getSnapshot(), COCKPIT_LOADING)
  assert.equal(store.getSnapshot().status, 'loading')

  let calls = 0
  store.subscribe(() => {
    calls += 1
  })
  store.subscribe(() => {
    throw new Error('subscriber failed')
  })
  store.subscribe(() => {
    calls += 1
  })

  const pages = pagesFromModules(registryPayload().modules, registryPayload().activeModules)
  store.set({ pages, status: 'ready', detail: '' })
  assert.equal(calls, 2, '两个正常订阅者各收到一次')
  store.set({ pages: [...pages], status: 'ready', detail: '' })
  assert.equal(calls, 2, '同样的页面列表再设一次是 no-op')
  store.set({ pages: [], status: 'error', detail: 'boom' })
  assert.equal(calls, 4, '状态变化会通知')
  assert.equal(store.getSnapshot().status, 'error')
})

test('注册表载荷解析：activeModules / 根行活跃 / modules 的容错', () => {
  const payload = registryPayload()
  assert.deepEqual(readActiveModules(payload), payload.activeModules)
  assert.equal(readRootActive(payload), true)
  // 根行不活跃：真实载荷（`getRegistry()`）里 `disabled` / `fiberState` 与布尔 `active` 一致，
  // 这里按真实形状把根行标成停用（停用的行 fiber 可能仍是 ACTIVE，`isRowActive` 判 false）。
  assert.equal(
    readRootActive({
      ...payload,
      rows: payload.rows.map((row) => (row.moduleId === null ? { ...row, disabled: true, fiberState: 'ACTIVE', active: false } : row)),
    }),
    false,
  )
  // 原始状态字段优先：根行 disabled=false / fiberState=ACTIVE 时，即使布尔 active 是 false 也按活跃
  // （活跃判定只有 loader-state.ts 一份，`readRootActive` 不读手写布尔）。
  assert.equal(
    readRootActive({
      ...payload,
      rows: payload.rows.map((row) => (row.moduleId === null ? { ...row, disabled: false, fiberState: 'ACTIVE', active: false } : row)),
    }),
    true,
  )
  assert.equal(readRootActive({}), true, '没有 rows 时按活跃处理（读不到行状态不该让页面全空）')
  assert.equal(readActiveModules({ activeModules: ['a', 1, '', null] }).length, 1)
  assert.deepEqual(readActiveModules({}), [])
  assert.equal(readModules(payload).length, payload.modules.length)
  assert.deepEqual(readModules({}), [])

  // 模块里抄的注册表路由必须和生成的单一真源一致（模块不许 import 装配包，靠这条守住）
  const generated = fs.readFileSync(path.join(rootDir, 'packages/dsh-harness/src/generated/modules.ts'), 'utf8')
  assert.ok(
    generated.includes(`REGISTRY_PATH = ${JSON.stringify(REGISTRY_PATH)}`),
    `src/generated/modules.ts 的 REGISTRY_PATH 必须与 cockpit 的 ${REGISTRY_PATH} 一致`,
  )
})

// ── 构建产物：驾驶舱真的装在唯一浏览器入口里 ─────────────────────────────────────

test('构建产物：驾驶舱装进入口，登记侧栏入口 cockpit（order 10）与声明 cockpit.page 的 main 面板', () => {
  const bundle = loadBundle()
  assert.deepEqual(bundle.required.sort(), ['react', 'react/jsx-runtime'], '入口只从宿主模块表取 react')

  const sidebar = bundle.entries.find((entry) => entry.options.name === 'sidebar.panellist' && entry.options.id === PANEL_ID)
  assert.ok(sidebar, '缺少侧栏入口 cockpit')
  assert.equal(PANEL_ID, 'cockpit', '侧栏入口 id 是冻结的契约值')
  assert.equal(sidebar.options.order, PANEL_ORDER)
  assert.equal(sidebar.options.locale, LOCALE_NAMESPACE)
  assert.equal(sidebar.options.label(), COCKPIT_MESSAGES.nav.zh, '默认中文标签是「驾驶舱」')

  const main = bundle.main
  assert.ok(main, '缺少 main 面板')
  assert.equal(main.options.key, PANEL_ID)
  assert.equal(main.options.children[PAGE_SLOT].kind, 'keyed', '声明 keyed 子插槽 cockpit.page')
  assert.equal(main.options.children[PAGE_SLOT].scope, 'root')
  assert.equal(typeof main.component, 'function')

  // SH4 起入口同时挂左侧面板（SH3），所以入口注入两个 <style>：驾驶舱一个、左侧面板一个。
  // 这里按注入标记各断言恰好一个（不是「合计 1 个」）。
  const cockpitStyles = bundle.styles.filter((style) => style['data-dsh-harness-cockpit'] === '')
  assert.equal(cockpitStyles.length, 1, '驾驶舱只注入一个 style 元素')
  assert.equal(cockpitStyles[0].tag, 'style')
  assert.match(cockpitStyles[0].textContent, /\.dwc-root/)
  assert.doesNotMatch(cockpitStyles[0].textContent, /--dsw-/, '驾驶舱样式只认角色变量与阶梯，不再依赖宿主 token')
  assert.match(cockpitStyles[0].textContent, /\.dwc-tab\{flex:none;\}/, '模块样式只留布局；页签外观来自 kit')
  assert.doesNotMatch(cockpitStyles[0].textContent, /\.dwc-tab\{[^}]*background/, '页签的底色/下划线由 .ds-tabs__tab 提供')
  const leftpanelStyles = bundle.styles.filter((style) => style['data-plugin'] === 'dsh-leftpanel')
  assert.equal(leftpanelStyles.length, 1, '左侧面板也各自只注入一个 style（由入口挂载）')

  assert.ok(bundle.dictionaries.has(LOCALE_NAMESPACE), '注册了驾驶舱文案命名空间')
  assert.deepEqual(plain(bundle.dictionaries.get(LOCALE_NAMESPACE).zh), flatDictionaries(COCKPIT_MESSAGES).zh)
})

test('构建产物：标签栏来自模块清单（不是旧包的字符串插槽）', async () => {
  const bundle = loadBundle()
  const face = bundle.face()
  assert.equal(face.store.getSnapshot().status, 'loading', '注册表回来之前是 loading')

  await settle()
  assert.equal(bundle.fetches.length >= 1, true, '读了根行的匿名注册表')
  assert.equal(bundle.fetches[0].url, REGISTRY_PATH)
  assert.equal(bundle.fetches[0].init.cache, 'no-store', '不能吃缓存的旧行状态')
  assert.equal(
    bundle.fetches.filter((call) => call.url === REGISTRY_PATH).length,
    1,
    '入口与驾驶舱共用一次注册表读取（F1b 合流，不再各读一次）',
  )

  const snapshot = face.store.getSnapshot()
  assert.equal(snapshot.status, 'ready')
  assert.deepEqual(plain(snapshot.pages).map((page) => page.key), expectedKeys(registryPayload()))

  const tree = bundle.render((_slot, _owner, options) => ({ type: 'page', options }))
  const tabs = tabsOf(tree)
  assert.deepEqual(tabs.map((tab) => tab.props.key), expectedPresentedKeys(registryPayload()))
  assert.equal(tabs[0].props['aria-selected'], 'true', '默认选中第一页（设计系统）')
  assert.equal(tabs[0].children.join(''), '设计系统')
  // K6 占位页「Memory」已被四个 Horon 页面替换（ME2）：按本测试自己的注册表载荷推导，
  // 断言「至少有一个非 design-system 的模块页面也在标签栏上」，不写死任何标签。
  const expectedAll = expectedPresentedKeys(registryPayload())
  assert.ok(
    tabs.some((tab) => tab.props.key !== 'design-system' && expectedAll.includes(tab.props.key)),
    '至少有一个非 design-system 的模块页面也在标签栏上',
  )

  // 同一份清单重复读注册表不通知订阅者（内容去重）
  let notified = 0
  face.store.subscribe(() => {
    notified += 1
  })
  await settle()
  assert.equal(notified, 0)
})

test('构建产物：入口按模块清单把页面登记进 cockpit.page（组件仍由入口按需加载）', async () => {
  const bundle = loadBundle()
  await settle()
  const pages = bundle.entries.filter((entry) => entry.options.name === PAGE_SLOT)
  assert.deepEqual(
    plain(pages.map((entry) => entry.options.key)).sort(),
    expectedKeys(registryPayload()).sort(),
    '入口登记的页面集合与清单一致（顺序由驾驶舱按 order 排）',
  )
  for (const entry of pages) {
    assert.equal(typeof entry.component, 'function', `${entry.options.key} 有组件（按需块的占位）`)
    assert.equal(typeof entry.options.label, 'function')
    assert.equal(entry.options.order, registryPayload().modules.flatMap((module) => module.pages).find((page) => page.key === entry.options.key).order)
  }
})

test('构建产物：点开标签用 renderSlot 按 entryKey 渲染；记住的标签页优先生效', async () => {
  const payload = registryPayload()
  const lastKey = expectedKeys(payload).at(-1)
  const bundle = loadBundle({ registry: payload, stored: lastKey })
  await settle()
  const rendered = []
  const tree = bundle.render((slot, owner, options) => {
    rendered.push({ slot, owner, options })
    return { type: 'page', props: { options } }
  })
  const tabs = tabsOf(tree)
  const selected = tabs.filter((tab) => tab.props['aria-selected'] === 'true')
  assert.equal(selected.length, 1, '只有一个标签被选中')
  assert.equal(selected[0].props.key, lastKey, '记住的 dsh-cockpit:active 优先生效')
  assert.equal(rendered.length, 1)
  assert.equal(rendered[0].slot, PAGE_SLOT)
  assert.equal(rendered[0].options.entryKey, lastKey)
  assert.deepEqual(plain(rendered[0].owner), {}, 'owner 是空对象（与旧包一致）')
  assert.ok(findAll(tree, (node) => node.props?.className === 'dwc-content').length === 1)

  const child = loadBundle({ registry: payload, stored: 'horon-graph' })
  await settle()
  const active = tabsOf(child.render(() => null)).find(tab => tab.props['aria-selected'] === 'true')
  assert.equal(active.props['data-cockpit-page'], 'dsh-horon', '旧图谱标签进入 Horon 工作台')
  assert.equal(child.storage.get(ACTIVE_KEY), 'horon-graph', '工作台挂载前保留原子页 key')

  for (const key of ['context-domains', 'context-domains-presets']) {
    const legacy = loadBundle({ registry: payload, stored: key })
    await settle()
    const slots = []
    const tree = legacy.render((_slot, _owner, options) => slots.push(options.entryKey))
    const selectedPreset = tabsOf(tree).find((tab) => tab.props['aria-selected'] === 'true')
    assert.equal(selectedPreset.props['data-cockpit-page'], 'context-domains-agents')
    assert.deepEqual(slots, [key], '只加载旧 key 指定的管理页面')
    assert.equal(legacy.storage.get(ACTIVE_KEY), key)
  }

  // 记住的 key 不在清单里 → 退回第一页
  const stale = loadBundle({ registry: payload, stored: 'gone' })
  await settle()
  const staleTabs = tabsOf(stale.render(() => null))
  assert.equal(staleTabs[0].props['aria-selected'], 'true')
  assert.equal(staleTabs[0].props.key, expectedKeys(payload)[0])
})

test('构建产物：点标签把 key 写进 dsh-cockpit:active（唯一的存储键）', async () => {
  const bundle = loadBundle()
  await settle()
  const tabs = tabsOf(bundle.render(() => null))
  tabs[1].props.onClick()
  assert.equal(bundle.storage.get(ACTIVE_KEY), tabs[1].props.key)
  // 驾驶舱只写自己的键；左侧面板（SH3，由入口挂载）的两个镜像键是另一个贡献写的，显式允许。
  const leftpanelKeys = ['dsh-leftpanel:hidden', 'dsh-leftpanel:collection']
  const cockpitKeys = [...bundle.storage.keys()].filter((key) => !leftpanelKeys.includes(key))
  assert.deepEqual(cockpitKeys, [ACTIVE_KEY], '驾驶舱只写 dsh-cockpit:active（不写别的键）')

  tabs[0].props.onClick()
  assert.equal(bundle.storage.get(ACTIVE_KEY), tabs[0].props.key)
})

test('构建产物：标签栏用共享 kit 的页签（ds-tabs / ds-tabs__tab），键盘左右/Home/End 切页并跟焦点', async () => {
  const bundle = loadBundle()
  await settle()
  const tree = bundle.render(() => null)
  const tabs = tabsOf(tree)
  assert.ok(tabs.length >= 2, '至少两页才能验键盘')
  const tablist = findAll(tree, (node) => hasClass(node, 'ds-tabs'))[0]
  assert.ok(tablist, '标签栏挂 ds-tabs')
  assert.equal(tablist.props.role, 'tablist')
  assert.ok(hasClass(tablist, 'dwc-tabs'), '冻结的 .dwc-tabs 钩子还在')
  for (const tab of tabs) {
    assert.ok(hasClass(tab, 'dwc-tab'), '冻结的 .dwc-tab 钩子还在（页面基线 / 视觉脚本）')
    assert.ok(hasClass(tab, 'ds-tabs__tab'), '页签外观来自共享 kit')
    assert.equal(tab.props.role, 'tab')
  }
  assert.equal(tabs[0].props.tabIndex, 0, '只有当前页进 Tab 序（roving tabindex）')
  assert.ok(tabs.slice(1).every((tab) => tab.props.tabIndex === -1))

  // 键盘：→ 切到下一页并跟着聚焦（WAI-ARIA tabs 自动激活模式）
  const focused = []
  for (const tab of tabs) {
    const element = { key: tab.props.key, focus: () => focused.push(tab.props.key) }
    tab.props.ref(element)
  }
  let prevented = 0
  const press = (tab, key) => tab.props.onKeyDown({ key, preventDefault: () => { prevented += 1 } })

  press(tabs[0], 'ArrowRight')
  assert.equal(prevented, 1, '已接管的键要 preventDefault（别让页面滚动）')
  assert.equal(bundle.storage.get(ACTIVE_KEY), tabs[1].props.key)
  assert.deepEqual(focused, [tabs[1].props.key], '焦点跟着切页走')

  const last = tabs.length - 1
  press(tabs[0], 'End')
  assert.equal(bundle.storage.get(ACTIVE_KEY), tabs[last].props.key)
  press(tabs[last], 'ArrowRight')
  assert.equal(bundle.storage.get(ACTIVE_KEY), tabs[0].props.key, '→ 到末页回绕到首页')
  press(tabs[0], 'ArrowLeft')
  assert.equal(bundle.storage.get(ACTIVE_KEY), tabs[last].props.key, '← 到首页回绕到末页')
  press(tabs[last], 'Home')
  assert.equal(bundle.storage.get(ACTIVE_KEY), tabs[0].props.key)

  // 无关键不接管、不写存储
  const before = bundle.storage.get(ACTIVE_KEY)
  tabs[0].props.onKeyDown({ key: 'a', preventDefault: () => { throw new Error('无关键不该 preventDefault') } })
  assert.equal(bundle.storage.get(ACTIVE_KEY), before)
  assert.equal(prevented, 5, '五次方向/首尾键都被接管')

  // 重渲染后 roving tabindex 跟着选中页
  const next = tabsOf(bundle.render(() => null))
  assert.equal(next[0].props.tabIndex, 0)
  assert.ok(next.slice(1).every((tab) => tab.props.tabIndex === -1))
})

test('构建产物：关掉模块行后它的标签消失（含根行关掉 → 一页都不显示）', async () => {
  // 关掉 shell 行：活着的模块只剩其它模块
  const withoutShell = registryPayload({ activeModules: registryPayload().activeModules.filter((id) => id !== 'shell') })
  const bundle = loadBundle({ registry: withoutShell })
  await settle()
  const keys = tabsOf(bundle.render(() => null)).map((tab) => tab.props.key)
  assert.deepEqual(keys, expectedPresentedKeys(withoutShell))
  assert.ok(!keys.includes('design-system'), 'shell 行的设计系统页随行消失')
  // 入口按 MODULES 顺序登记页面；驾驶舱显示时才按 order 排。多页模块（memory 六页 20/22/25/30/31/32）
  // 让「入口登记顺序」不再等于「标签栏显示顺序」（单页占位时代只是巧合），所以这里比集合：
  // 上方 `keys` 已断言标签栏显示顺序按 order；这里断言入口登记的 key 集合与期望一致。
  const entryKeys = plain(
    bundle.entries.filter((entry) => entry.options.name === PAGE_SLOT).map((entry) => entry.options.key),
  )
  assert.deepEqual(
    entryKeys.slice().sort(),
    expectedKeys(withoutShell).slice().sort(),
    '入口登记的页面集合与期望一致（顺序由标签栏按 order 排）',
  )

  // 根行关掉：模块仍算活跃，但根行自己不活跃 → 页面一律不显示
  const rootOff = registryPayload({ rootActive: false })
  const rootBundle = loadBundle({ registry: rootOff })
  await settle()
  const snapshot = rootBundle.face().store.getSnapshot()
  assert.equal(snapshot.status, 'ready')
  assert.deepEqual(plain(snapshot.pages), [], '根行关掉时不显示任何页面')
  assert.equal(snapshot.detail, 'root-row-inactive')
  const tree = rootBundle.render(() => null)
  assert.equal(tabsOf(tree).length, 0)
  assert.equal(findAll(tree, (node) => node.props?.['data-dsh-cockpit-status'] === 'empty').length, 1, '显示空状态')
  const emptyBox = findAll(tree, (node) => node.props?.['data-dsh-cockpit-status'] === 'empty')[0]
  assert.ok(hasClass(emptyBox, 'dwc-empty'), '冻结的 .dwc-empty 钩子还在（视觉脚本等它或 .dwc-tab）')
  assert.ok(hasClass(emptyBox, 'ds-empty'), '空态外观来自共享 kit 的 ds-empty')
  assert.equal(emptyBox.props.role, 'status')
  assert.equal(emptyBox.children[0].props.className, 'ds-empty__title')
  assert.equal(emptyBox.children[1].props.className, 'ds-empty__text')
})

test('构建产物：注册表读不到 → 可读的失败状态，不抛错、不白屏（入口与驾驶舱各 warn 一次）', async () => {
  const bundle = loadBundle({ fetchError: new Error('network down') })
  await settle()
  const snapshot = bundle.face().store.getSnapshot()
  assert.equal(snapshot.status, 'error')
  assert.match(snapshot.detail, /network down/)
  // 入口与驾驶舱共用一次注册表读取（F1b 合流），失败时各自警告一次：驾驶舱这条带自己的前缀。
  assert.equal(bundle.consoleWarns.length, 2, '入口与驾驶舱各警告一次')
  assert.ok(
    bundle.consoleWarns.some((args) => /驾驶舱读取模块注册表失败/.test(String(args[0]))),
    '驾驶舱的警告带自己的前缀',
  )

  const tree = bundle.render(() => null)
  const box = findAll(tree, (node) => node.props?.['data-dsh-cockpit-status'] === 'error')
  assert.equal(box.length, 1, '显示失败状态')
  assert.equal(box[0].props.role, 'alert', '读屏要立刻播报失败状态')
  assert.ok(hasClass(box[0], 'ds-empty'))
  assert.equal(box[0].children[0].props.className, 'ds-empty__title', '第一行是标题（读屏与旧 DOM 结构一致）')
  assert.equal(box[0].children[1].props.className, 'ds-empty__text')
  assert.equal(box[0].children[0].children.join(''), COCKPIT_MESSAGES.loadFailed.zh)

  // HTTP 非 2xx 也走失败状态
  const http = loadBundle({ httpStatus: 500 })
  await settle()
  assert.equal(http.face().store.getSnapshot().status, 'error')
  assert.match(http.face().store.getSnapshot().detail, /HTTP 500/)
})

test('构建产物：清单说页面在、但入口还没登记组件时给可读占位（不是一块空白）', async () => {
  const bundle = loadBundle()
  await settle()
  const tree = bundle.render(() => null)
  const missing = findAll(tree, (node) => typeof node.props?.['data-dsh-cockpit-missing'] === 'string')
  assert.equal(missing.length, 1, '当前页没内容时给占位')
  const key = expectedKeys(registryPayload())[0]
  assert.equal(missing[0].props['data-dsh-cockpit-missing'], key)
  assert.equal(missing[0].children.join(''), COCKPIT_MESSAGES.pageMissing.zh.replace('{key}', key))
})

test('构建产物：locale 生效（中文 / 英文）；模块页标签走 locale（内核文案表），没有的退回清单 label', async () => {
  const zh = loadBundle()
  await settle()
  const zhTree = zh.render(() => null)
  assert.equal(findAll(zhTree, (node) => node.props?.className === 'dwc-title')[0].props['aria-label'], COCKPIT_MESSAGES.title.zh)
  const header = findAll(zhTree, (node) => hasClass(node, 'dwc-header'))[0]
  assert.equal(tabsOf(header).length, expectedPresentedKeys(registryPayload()).length)
  assert.equal(findAll(header, node => hasClass(node, 'dwc-count') || hasClass(node, 'dwc-sub')).length, 0)

  const en = loadBundle({ locale: 'en' })
  await settle()
  const enTree = en.render(() => null)
  assert.equal(findAll(enTree, (node) => node.props?.className === 'dwc-title')[0].props['aria-label'], COCKPIT_MESSAGES.title.en)
  const enSidebar = en.entries.find((entry) => entry.options.name === 'sidebar.panellist' && entry.options.id === PANEL_ID)
  assert.equal(enSidebar.options.label(), COCKPIT_MESSAGES.nav.en)
  // SH4：模块页面的标签由入口按 locale 取（内核文案表 `page.<key>.title`）。
  // K6 占位页「Memory」已被四个 Horon 页面替换（ME2），现在所有真实模块页在内核文案表里都有词条：
  // en 期望值按「内核表有词条取 en，没有的退回 module.json 的 label」从载荷推导，不写死标签。
  const zhTabs = tabsOf(zhTree).map((tab) => tab.children.join(''))
  const enTabs = tabsOf(enTree).map((tab) => tab.children.join(''))
  assert.ok(zhTabs.includes(KERNEL_MESSAGES['page.design-system.title'].zh), 'zh 下是内核文案表的中文标签')
  assert.ok(enTabs.includes(KERNEL_MESSAGES['page.design-system.title'].en), 'en 下标签走 locale（不写死中文）')
  assert.deepEqual(
    enTabs,
    expectedPresentedLabelsFor(registryPayload(), 'en'),
    'en 下所有模块页标签走内核文案表（内核表没有的页退回 module.json 的 label）',
  )
  assert.ok(
    enTabs.every((label) => typeof label === 'string' && label.length > 0),
    'en 下每个模块页都有非空 label',
  )
})

test('构建产物：storage 不可用时照常渲染、点标签不抛（隐私模式）', async () => {
  const bundle = loadBundle({ storageThrows: true })
  await settle()
  const tabs = tabsOf(bundle.render(() => null))
  assert.equal(tabs[0].props['aria-selected'], 'true', '退回第一页')
  assert.doesNotThrow(() => tabs[1].props.onClick())
  assert.doesNotThrow(() => bundle.render(() => null))
})

test('构建产物：卸载把样式、文案、两处插槽登记都清干净（入口可重入）', async () => {
  const bundle = loadBundle()
  await settle()
  const registered = bundle.entries.length
  assert.ok(registered >= 3, '侧栏入口 + main 面板 + 页面')
  const labels = bundle.effects.map((effect) => effect.label)
  for (const label of [
    'harness-shell: cockpit styles',
    'harness-shell: cockpit dictionaries',
    'harness-shell: cockpit registry',
    'harness-shell: cockpit sidebar entry',
    'harness-shell: cockpit main panel',
  ]) {
    assert.ok(labels.includes(label), `缺少 effect「${label}」`)
  }

  bundle.disposeAll()
  assert.equal(bundle.styles[0].removed, true, '卸载时移除 style')
  assert.ok(!bundle.dictionaries.has(LOCALE_NAMESPACE), '卸载时注销文案命名空间')
  assert.equal(
    bundle.entries.filter((entry) => entry.options.name === 'main' && entry.options.key === PANEL_ID).length,
    0,
    '卸载时撤掉 main 面板',
  )
  assert.equal(
    bundle.entries.filter((entry) => entry.options.name === 'sidebar.panellist' && entry.options.id === PANEL_ID).length,
    0,
    '卸载时撤掉侧栏入口',
  )
})


test('注册表是唯一真源：同 key 槽页被忽略（注册表优先）、停用模块的槽页不残留、其它 key 的扩展页可登记', () => {
  const payload = registryPayload()
  const modules = payload.modules
  const active = pagesFromModules(modules, payload.activeModules)
  const declared = declaredPageKeys(modules)
  const shellPage = active.find((page) => page.moduleId === 'shell')
  assert.ok(shellPage, 'shell 有内置页（设计系统，来自 module.json）')

  // 1) 同 key 冲突：槽页（moduleId 为空）被忽略，注册表页胜出
  const slotSameKey = { key: shellPage.key, label: '旧槽页', order: shellPage.order, slot: 'cockpit.page', moduleId: '' }
  const outcome = mergePageSources({ registryPages: active, slotPages: [slotSameKey], declaredKeys: declared })
  const winner = outcome.pages.find((page) => page.key === shellPage.key)
  assert.equal(winner.moduleId, shellPage.moduleId, '同 key 胜出的是注册表页')
  assert.equal(outcome.pages.filter((page) => page.key === shellPage.key).length, 1)
  assert.deepEqual(outcome.conflicts.map((c) => [c.key, c.kind]), [[shellPage.key, 'registry-wins-over-slot']])

  // 2) 停用某模块后：注册表页消失，同 key 的槽页算残留 → 不显示（不残留）
  const otherModule = modules.find((module) => module.id !== 'shell' && module.pages.length > 0)
  assert.ok(otherModule, '至少还有一个带页面的模块')
  const otherPage = pagesFromModules(modules, payload.activeModules).find((page) => page.moduleId === otherModule.id)
  const inactive = mergePageSources({
    registryPages: active.filter((page) => page.moduleId !== otherModule.id),
    slotPages: [{ ...otherPage, label: '残留槽页', moduleId: '' }],
    declaredKeys: declared,
  })
  assert.ok(!inactive.pages.some((page) => page.key === otherPage.key), '停用模块的槽页残留要清掉')
  assert.deepEqual(inactive.conflicts.map((c) => [c.key, c.kind]), [[otherPage.key, 'inactive-module']])

  // 3) 注册表没声明的 key：槽页作为兼容扩展照常登记
  const extension = { key: 'third-party-ext', label: '扩展页', order: 90, slot: 'cockpit.page', moduleId: '' }
  const extended = mergePageSources({ registryPages: active, slotPages: [extension], declaredKeys: declared })
  assert.ok(extended.pages.some((page) => page.key === 'third-party-ext'), '扩展页要在标签栏里')
  assert.deepEqual(extended.conflicts, [], '扩展页不算冲突')
  // 排序与 comparePages 口径一致
  assert.deepEqual(
    extended.pages.map((page) => page.key),
    [...active, extension].sort(comparePages).map((page) => page.key),
  )
})

test('跨包耦合：入口以低于槽默认 0 的 priority 遮蔽同 key 槽页；停用模块的槽页残留屏蔽；仅扩展 key 保留', async () => {
  const payload = registryPayload()
  const modules = payload.modules
  const active = pagesFromModules(modules, payload.activeModules)
  const shellPage = active.find((page) => page.moduleId === 'shell')
  const otherModule = modules.find((module) => module.id !== 'shell' && module.pages.length > 0)
  assert.ok(shellPage, 'shell 有内置页')
  assert.ok(otherModule, '至少还有一个带页面的模块')
  const otherPage = active.find((page) => page.moduleId === otherModule.id)
  assert.ok(otherPage, '另一个模块有页面')

  // 停用 otherModule：它的页面在注册表里不活跃，槽里的同 key 页就是残留。
  const registry = registryPayload({
    activeModules: payload.activeModules.filter((id) => id !== otherModule.id),
  })
  const bundle = loadBundle({ registry })
  // 旧形态第三方插件在注册表回来之前先往 cockpit.page 登记三种页：
  //   同 key（活跃模块）、停用模块的残留、注册表没声明的仅扩展 key。
  bundle.registerSlotPage({ key: shellPage.key, order: shellPage.order, label: '旧槽页' })
  bundle.registerSlotPage({ key: otherPage.key, order: otherPage.order, label: '残留槽页' })
  bundle.registerSlotPage({ key: 'third-party-ext', order: 90, label: '扩展页' })
  await settle()

  // 1) keyed 槽同 key 按 priority 升序取最低者渲染：注册表页 < 槽页默认 0
  //    （入口的 `PAGE_REPLACES_SLOT_PRIORITY`；槽页是 `pagesFromSlotEntries` 读到的那些）。
  const pageEntries = bundle.entries.filter((entry) => entry.options.name === PAGE_SLOT)
  const sameKey = pageEntries.filter((entry) => entry.options.key === shellPage.key)
  const registryEntry = sameKey.find(
    (entry) => typeof entry.options.priority === 'number' && entry.options.priority < 0,
  )
  const legacyEntry = sameKey.find((entry) => (entry.options.priority ?? 0) === 0)
  assert.ok(registryEntry, '注册表页以低于槽默认 0 的 priority 登记')
  assert.ok(legacyEntry, '同 key 槽页仍在槽上（默认 priority 0）')
  const lowest = [...sameKey].sort((a, b) => (a.options.priority ?? 0) - (b.options.priority ?? 0))[0]
  assert.equal(lowest, registryEntry, 'keyed 槽最低 priority 渲染 = 注册表页（槽页被遮蔽）')

  // 2) 停用模块的槽页残留不进标签栏，并 warn 一次（含 key）。
  const snapshot = plain(bundle.face().store.getSnapshot().pages)
  assert.ok(!snapshot.some((page) => page.key === otherPage.key), '停用模块的槽页残留被屏蔽')
  assert.ok(
    bundle.consoleWarns.some(
      (args) => String(args[0]).includes('残留页') && String(args[0]).includes(otherPage.key),
    ),
    '残留页被屏蔽时记一条含 key 的诊断',
  )

  // 3) 同 key 只留注册表页；仅扩展 key 的槽页照常进标签栏。
  assert.equal(snapshot.filter((page) => page.key === shellPage.key).length, 1, '同 key 只留一条')
  assert.equal(
    snapshot.find((page) => page.key === shellPage.key).moduleId,
    shellPage.moduleId,
    '同 key 胜出的是注册表页',
  )
  assert.ok(snapshot.some((page) => page.key === 'third-party-ext'), '仅扩展 key 的槽页保留')
  assert.equal(
    snapshot.find((page) => page.key === 'third-party-ext').moduleId,
    '',
    '扩展页不属于任何模块',
  )
})
