// SH4 检查用 vm 探测（不需要 DSH）：
//   1. 反向证明 entry.test 的「同 key 冲突不中断后续页面登记 / 单页抛错不中断」真的被覆盖：
//      把冲突页 / 抛错页放到**第一页**（memory），后面的 shell 页是否照常登记。
//      （开发子代理的测试用的是 shell 页的 key，而 shell 是 MODULES 顺序里的最后一页——
//      即使循环被打断也检查不出来。）
//   2. module.json 的 client.inject 加 `layout` 是否必要：用 Cordis 风格的 ctx 代理
//      （访问未声明服务抛 `cannot get property "X" without inject`）跑真实 dist/client.js，
//      对比 plugin.inject 里有没有 layout 两种情况。
// 期望值从 src/generated/modules.ts 推导，不写死块名。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'

const REPO = process.env.SH4_CHECK_REPO ?? '/home/xirizhi/work/tmp/2026-12-23/chk-sh4/repo'
const { MODULES } = await import(pathToFileURL(path.join(REPO, 'packages/dsh-harness/src/generated/modules.ts')).href)
const ENTRY_FILE = path.join(REPO, 'packages/dsh-harness/dist/client.js')
const REGISTRY_PATH = '/api/harness/registry'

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
const ALL_MODULES = MODULES.map((module) => module.id)
const memoryPage = ALL_PAGES.find((page) => page.moduleId === 'memory')
const shellPage = ALL_PAGES.find((page) => page.moduleId === 'shell')
assert.ok(memoryPage && shellPage, '清单里应有 memory 与 shell 两页')
console.log(`第一页 = ${memoryPage.moduleId}:${memoryPage.key}，最后一页 = ${shellPage.moduleId}:${shellPage.key}`)

function toChildren(value) {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}
function createElementStub(tag) {
  return {
    tag,
    textContent: '',
    setAttribute() {},
    remove() {},
    append() {},
    appendChild() {},
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect: () => ({ width: 240 }),
  }
}
function registryPayload({ activeModules = ALL_MODULES } = {}) {
  return {
    package: 'dsh-harness',
    rootRow: { id: 'dsh-harness', name: 'dsh-harness' },
    registryPath: REGISTRY_PATH,
    loaderAvailable: true,
    rows: [{ id: 'dsh-harness', name: 'dsh-harness', moduleId: null, present: true, disabled: false, fiberState: 'ACTIVE', active: true }],
    activeRowNames: ['dsh-harness'],
    activeModules,
    missingRowNames: [],
    modules: JSON.parse(JSON.stringify(MODULES)),
  }
}

function loadEntry(options = {}) {
  assert.ok(fs.existsSync(ENTRY_FILE), `缺少 ${ENTRY_FILE}`)
  const source = fs.readFileSync(ENTRY_FILE, 'utf8')
  const payload = registryPayload()
  const consoleWarns = []
  const entries = []
  const effects = []
  const required = []
  const dictionaries = new Map()
  const listeners = new Map()
  const declarations = new Set(['main', 'sidebar.panellist', 'settings.section'])
  const pendingInject = new Map()

  const React = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: (effect) => { effect() },
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    useMemo: (factory) => factory(),
  }
  const jsx = (type, props, key) => ({ type, props: { ...(props ?? {}), ...(key === undefined ? {} : { key }) }, children: toChildren(props?.children) })
  const jsxRuntime = { jsx, jsxs: jsx, Fragment: React.Fragment }
  const document = {
    documentElement: { dataset: {} },
    body: { hasAttribute: () => false, append() {}, dispatchEvent() {} },
    head: { appendChild() {} },
    querySelectorAll: () => [],
    querySelector: () => null,
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    createElement: createElementStub,
  }
  const storage = new Map()
  const localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
  }
  const fetchImpl = async (url) => {
    if (String(url).includes('/api/left-panel/state')) {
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
  assert.ok(loaded, '入口必须调用 window.__ModuleLoader__.load')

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
  const locale = {
    register(namespace, dictionary) {
      dictionaries.set(namespace, dictionary)
      return () => dictionaries.delete(namespace)
    },
    bind(namespace) {
      return (key) => dictionaries.get(namespace)?.zh?.[key] ?? key
    },
    subscribe() {
      return () => {}
    },
  }

  const requireFn = (specifier) => {
    required.push(specifier)
    if (specifier === 'react') return React
    if (specifier === 'react/jsx-runtime') return jsxRuntime
    throw new Error(`unexpected require('${specifier}')`)
  }
  requireFn.async = (file) => Promise.resolve({})
  const plugin = loaded.factory(requireFn)

  // 真实 Cordis 的 ctx 代理：访问未声明的服务属性会抛错（reflect.ts: cannot get property ... without inject）。
  function makeCtx(allowed) {
    const base = {
      effect(fn, label) {
        const dispose = fn()
        effects.push({ label, dispose })
        return () => { if (typeof dispose === 'function') dispose() }
      },
      slots,
      locale,
      get(name) { return name === 'layout' ? undefined : undefined },
      logger: { warn: (...args) => consoleWarns.push(args) },
    }
    const allowedSet = new Set(['effect', 'get', 'logger', 'slots', 'locale', ...allowed])
    return new Proxy(base, {
      get(target, prop) {
        if (typeof prop === 'symbol') return target[prop]
        if (!allowedSet.has(prop)) throw new Error(`cannot get property "${String(prop)}" without inject`)
        return target[prop]
      },
    })
  }
  return { plugin, makeCtx, slots, entries, consoleWarns, dictionaries }
}

const settle = async () => {
  for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}
const plain = (value) => JSON.parse(JSON.stringify(value))
function cockpitSnapshot(run) {
  const main = run.entries.find((entry) => entry.options?.name === 'main' && entry.options?.key === 'cockpit')
  assert.ok(main, '驾驶舱 main 面板必须登记')
  return main.options.inject().store.getSnapshot()
}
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

const failures = []
let passCount = 0
function check(label, condition, detail = '') {
  if (condition) {
    passCount += 1
    console.log(`PASS ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  } else {
    failures.push(label)
    console.log(`FAIL ${label}${detail === '' ? '' : ` —— ${detail}`}`)
  }
}

// ── 1. 同 key 冲突发生在第一页：后面的页必须照常登记 ───────────────────────────
{
  const run = loadEntry()
  registerLegacyPage(run, { key: memoryPage.key, order: memoryPage.order, label: '旧 Memory 页' })
  // loadEntry 的 slots 没暴露到返回值上，借 makeCtx 拿（同一闭包里的 slots）
  const ctx = run.makeCtx(run.plugin.inject)
  run.plugin.apply(ctx)
  await settle()
  const keys = run.entries.filter((e) => e.options?.name === 'cockpit.page').map((e) => e.options.key)
  console.log(`\n同 key 冲突在第一页（${memoryPage.key}）：已登记的 cockpit.page key = ${JSON.stringify(keys)}`)
  check('第一页冲突被跳过后，后面的 shell 页照常登记', keys.includes(shellPage.key), JSON.stringify(keys))
  const snapshot = plain(cockpitSnapshot(run).pages)
  check('标签栏里第一页是旧插件页、最后一页是模块页', snapshot.some((p) => p.key === memoryPage.key && p.label === '旧 Memory 页') && snapshot.some((p) => p.key === shellPage.key), JSON.stringify(snapshot))
  check('冲突页记了「跳过模块页面」诊断', run.consoleWarns.some((args) => String(args[0]).includes('跳过模块页面') && String(args[0]).includes(memoryPage.key)), JSON.stringify(run.consoleWarns.map((a) => a[0])))
  check('没有被误报成「读取模块注册表失败」', !run.consoleWarns.some((args) => String(args[0]).includes('读取模块注册表失败')))
}

// ── 2. 单页登记抛错发生在第一页：后面的页必须照常登记 ─────────────────────────
{
  const run = loadEntry({ registerThrowsForKey: memoryPage.key })
  const ctx = run.makeCtx(run.plugin.inject)
  run.plugin.apply(ctx)
  await settle()
  const keys = run.entries.filter((e) => e.options?.name === 'cockpit.page').map((e) => e.options.key)
  console.log(`\n第一页登记抛错（${memoryPage.key}）：已登记的 cockpit.page key = ${JSON.stringify(keys)}`)
  check('第一页抛错后，后面的 shell 页照常登记（循环没被打断）', keys.includes(shellPage.key), JSON.stringify(keys))
  check('抛错页记了带 key 的诊断', run.consoleWarns.some((args) => String(args[0]).includes('登记页面') && String(args[0]).includes(memoryPage.key)), JSON.stringify(run.consoleWarns.map((a) => a[0])))
  check('没有抛错页登记', !keys.includes(memoryPage.key), JSON.stringify(keys))
}

// ── 3. 入口声明的 inject 与 layout 必要性 ─────────────────────────────────────
{
  const run = loadEntry()
  const inject = Array.isArray(run.plugin.inject) ? [...run.plugin.inject] : null
  console.log(`\n入口导出的 inject = ${JSON.stringify(inject)}`)
  check('入口 inject 是数组且含 layout', inject !== null && inject.includes('layout'), JSON.stringify(inject))
  check('入口 inject 含 slots / locale', inject !== null && inject.includes('slots') && inject.includes('locale'), JSON.stringify(inject))

  // 按真实 inject 声明访问：不应该有「模块 shell 安装失败」
  const full = loadEntry()
  const fullCtx = full.makeCtx(full.plugin.inject)
  full.plugin.apply(fullCtx)
  await settle()
  const fullWarns = full.consoleWarns.map((args) => String(args[0]))
  check('按声明（含 layout）apply：模块贡献没有安装失败', !fullWarns.some((w) => w.includes('浏览器贡献安装失败')), JSON.stringify(fullWarns))

  // 把 layout 从声明里拿掉（= module.json 不写 layout 时的入口 inject）：
  const noLayout = loadEntry()
  const noLayoutInject = noLayout.plugin.inject.filter((name) => name !== 'layout')
  const noLayoutCtx = noLayout.makeCtx(noLayoutInject)
  noLayout.plugin.apply(noLayoutCtx)
  await settle()
  const noLayoutWarns = noLayout.consoleWarns.map((args) => String(args[0]))
  console.log(`去掉 layout 后 apply 的 warn = ${JSON.stringify(noLayoutWarns)}`)
  check('不声明 layout 时 ctx.layout 访问会抛（被入口捕获成安装失败 warn）', noLayoutWarns.some((w) => w.includes('浏览器贡献安装失败') && w.includes('layout')), JSON.stringify(noLayoutWarns))
  check('不声明 layout 时驾驶舱仍然装上（只有左侧面板失败）', noLayout.entries.some((e) => e.options?.name === 'main' && e.options?.key === 'cockpit'))
}

console.log(`\nSH4 vm probes: ${passCount} PASS / ${failures.length} FAIL`)
if (failures.length > 0) {
  console.log(`FAILURES: ${JSON.stringify(failures)}`)
  process.exit(1)
}
