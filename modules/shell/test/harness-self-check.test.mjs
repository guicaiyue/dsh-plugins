// modules/shell/test/harness-self-check.test.mjs —— 宿主自检（node --test，不启动 DSH）。
//
// 覆盖：假 harness 的 rows/pages → 两条都 ok；根行不活跃 → 失败；页面数为 0 → 失败；
// 没有 harness 服务 → skipped 且不抛错；apply 的假 harness 登记（captured.id === 'shell'）。
// 不依赖 locale；apply 中的索引监听配置固定走隔离环境。
import assert from 'node:assert/strict'
import test from 'node:test'

import { registerHarnessSelfCheck } from '@dsh-harness/kernel'
import {
  PAGES_ITEM,
  ROOT_ROW_ID,
  ROOT_ROW_ITEM,
  SELF_CHECK_ID,
  SELF_CHECK_NAME,
  shellSelfCheck,
} from '../src/host/harness-self-check.ts'
import { apply } from '../src/host/index.ts'
import { isolateWatchEnv } from './isolated-watch-env.mjs'

isolateWatchEnv(test)

const DEFAULT_ROWS = [
  { id: ROOT_ROW_ID, moduleId: 'shell', present: true, active: true, fiberState: 'ACTIVE' },
  { id: 'harness-leftpanel', moduleId: 'shell', present: true, active: true, fiberState: 'ACTIVE' },
]

const DEFAULT_MODULES = [
  { id: 'shell', pages: [{ key: 'design-system' }] },
  { id: 'archify', pages: [{ key: 'archify-projects' }] },
]

/** 假根行 kernel 服务（形状与 packages/dsh-harness/src/kernel.ts 的 HarnessKernel 一致）。 */
function makeHarness(options = {}) {
  const rows = options.rows ?? DEFAULT_ROWS
  const modules = options.modules ?? DEFAULT_MODULES
  return {
    getRegistry() {
      if (options.registry === false) return undefined
      return { rows, modules }
    },
    ...(options.exposeModules === false ? {} : { modules }),
    registerSelfCheck(contributor) {
      if (options.capture !== undefined) options.capture.current = contributor
      return () => {}
    },
  }
}

function makeCtx(harness) {
  const calls = { effects: [], captured: { current: undefined } }
  const ctx = {
    get(name) {
      if (name !== 'harness') return undefined
      return harness
    },
    webServer: {
      register() {
        return () => {}
      },
    },
    effect(fn, label) {
      const dispose = fn()
      calls.effects.push({ label, dispose })
      return dispose
    },
  }
  return { ctx, calls }
}

function itemOf(result, name) {
  return result.items.find((entry) => entry.name === name)
}

test('正常：假 harness 有 rows 与 pages → 两条都 ok（根行 ACTIVE、页面数 > 0）', () => {
  const harness = makeHarness()
  const result = shellSelfCheck({ get: (name) => (name === 'harness' ? harness : undefined) }).check()

  assert.equal(result.ok, true)
  assert.equal(result.items.length, 2)

  const root = itemOf(result, ROOT_ROW_ITEM)
  assert.equal(root.ok, true)
  assert.equal(root.skipped, undefined)
  assert.match(root.detail, /ACTIVE/)

  const pages = itemOf(result, PAGES_ITEM)
  assert.equal(pages.ok, true)
  assert.equal(pages.skipped, undefined)
  assert.match(pages.detail, /2 页/, '页面数是所有模块 pages 的总和')
})

test('失败：根行不 active → root-row ok:false（整体不通过），detail 带 fiber 状态', () => {
  const harness = makeHarness({
    rows: [
      { id: ROOT_ROW_ID, moduleId: 'shell', active: false, fiberState: 'DISPOSED' },
      { id: 'harness-leftpanel', moduleId: 'shell', active: true, fiberState: 'ACTIVE' },
    ],
  })
  const result = shellSelfCheck({ get: () => harness }).check()

  assert.equal(result.ok, false)
  const root = itemOf(result, ROOT_ROW_ITEM)
  assert.equal(root.ok, false)
  assert.match(root.detail, /未活跃/)
  assert.match(root.detail, /DISPOSED/)
  assert.equal(itemOf(result, PAGES_ITEM).ok, true, '页面那条仍按自己的事实判定')
})

test('失败：驾驶舱页面数为 0 → cockpit-pages ok:false', () => {
  const harness = makeHarness({ modules: [{ id: 'shell', pages: [] }] })
  const result = shellSelfCheck({ get: () => harness }).check()

  assert.equal(result.ok, false)
  const pages = itemOf(result, PAGES_ITEM)
  assert.equal(pages.ok, false)
  assert.match(pages.detail, /注册数为 0/)
})

test('skipped：没有 harness 服务 / 没有 rows / 没有 modules → 跳过，不算失败也不抛错', () => {
  for (const ctx of [
    undefined,
    {},
    { get: () => undefined },
    {
      get() {
        throw new Error('harness service missing')
      },
    },
  ]) {
    const result = shellSelfCheck(ctx).check()
    assert.equal(result.ok, true, '全 skipped 算通过')
    assert.equal(result.items.length, 2)
    for (const entry of result.items) {
      assert.equal(entry.skipped, true)
      assert.match(entry.detail, /^skipped：/)
    }
  }

  const noRows = makeHarness({ registry: false, exposeModules: false })
  const noRowsResult = shellSelfCheck({ get: () => noRows }).check()
  for (const entry of noRowsResult.items) {
    assert.equal(entry.skipped, true, 'read 不到 rows / modules 时跳过，而不是报失败')
  }

  const dispose = registerHarnessSelfCheck(undefined, shellSelfCheck(undefined))
  assert.equal(typeof dispose, 'function')
  dispose()
})

test('假 harness 若有行列表但没有模块清单：只跳过页面那条，根行照常判定', () => {
  const rowsOnly = {
    getRegistry: () => ({ rows: DEFAULT_ROWS }),
  }
  const result = shellSelfCheck({ get: () => rowsOnly }).check()
  assert.equal(itemOf(result, ROOT_ROW_ITEM).ok, true)
  const pages = itemOf(result, PAGES_ITEM)
  assert.equal(pages.skipped, true)
  assert.equal(result.ok, true)
})

test('假 harness 登记：apply 后 captured.id === shell，check() 形状合法且能跑出结果', () => {
  const captured = { current: undefined }
  const harness = makeHarness({ capture: captured })
  const { ctx, calls } = makeCtx(harness)

  apply(ctx)
  assert.equal(captured.current.id, SELF_CHECK_ID)
  assert.equal(captured.current.id, 'shell')
  assert.equal(captured.current.name, SELF_CHECK_NAME)
  assert.equal(captured.current.name, 'Shell')
  assert.equal(typeof captured.current.check, 'function')

  const result = captured.current.check()
  assert.equal(typeof result.ok, 'boolean')
  assert.ok(Array.isArray(result.items))
  assert.equal(result.items.length, 2)
  for (const entry of result.items) {
    assert.equal(typeof entry.name, 'string')
    assert.ok(entry.name.length > 0)
    assert.equal(typeof entry.ok, 'boolean')
    assert.equal(typeof entry.detail, 'string')
  }
  assert.equal(result.ok, true)

  assert.deepEqual(
    calls.effects.slice(0, 3).map((entry) => entry.label),
    ['harness-shell: info route', 'harness-shell: self-check', 'harness-shell: design-library routes'],
    '自检登记是第二条 effect，设计资料库路由是第三条（信息路由不变）',
  )
  for (const entry of calls.effects) {
    if (typeof entry.dispose === 'function') entry.dispose()
  }
})

test('没有 get / inject 的 ctx（只测路由的桩）：apply 不抛错，自检登记静默跳过', () => {
  const effects = []
  const ctx = {
    webServer: {
      register() {
        return () => {}
      },
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return dispose
    },
  }
  assert.doesNotThrow(() => apply(ctx))
  assert.deepEqual(
    effects.slice(0, 3).map((entry) => entry.label),
    ['harness-shell: info route', 'harness-shell: self-check', 'harness-shell: design-library routes'],
    '自检登记仍走 effect（拿不到 harness 时 registerHarnessSelfCheck 自己静默跳过）；没有 inject 时资料库只注册路由',
  )
  for (const entry of effects) entry.dispose?.()
})

test('moduleId 兜底：id 不是 harness-shell 时按 moduleId=shell 找到根行', () => {
  const harness = makeHarness({
    rows: [{ id: 'renamed-row', moduleId: 'shell', active: true, fiberState: 'ACTIVE' }],
  })
  const result = shellSelfCheck({ get: () => harness }).check()
  const root = itemOf(result, ROOT_ROW_ITEM)
  assert.equal(root.ok, true)
  assert.match(root.detail, /renamed-row/)
})
