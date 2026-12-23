/**
 * 当前设计 id 的读写：持久化键、回退、切换、沙箱存储。
 *
 * 从 `packages/dsh-design-system/test/design-switch.test.mjs` 的存储与切换用例搬来，
 * 但不再用 `node:vm` 跑生成出来的 bundle：这里直接测 `src/store.ts` 的函数，断言同一批语义
 * （唯一存储键、非法值回退、沙箱存储仍可切换、订阅通知、html 属性）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DESIGN_ACTIVE,
  DESIGN_META,
  DESIGN_STORAGE_KEY,
  designIds,
  getDesignId,
  initDesign,
  isKnownDesign,
  readStoredDesign,
  resetDesignState,
  setDesignId,
  subscribeDesign,
} from '../src/index.ts'

interface FakeEnv {
  store: Map<string, string>
  dataset: Record<string, string>
  localStorage: Record<string, unknown>
  document: Record<string, unknown>
}

/** 装一个假的 localStorage + document（只实现 store.ts 用到的那几个成员）。 */
function installEnv(options: { seeds?: Record<string, string>; throws?: boolean } = {}): FakeEnv {
  const store = new Map<string, string>(Object.entries(options.seeds ?? {}))
  const dataset: Record<string, string> = {}
  const localStorage = {
    getItem: (key: string) => {
      if (options.throws === true) throw new Error('storage unavailable')
      return store.has(key) ? (store.get(key) as string) : null
    },
    setItem: (key: string, value: string) => {
      if (options.throws === true) throw new Error('storage unavailable')
      store.set(key, String(value))
    },
  }
  const document = { documentElement: { dataset } }
  ;(globalThis as any).localStorage = localStorage
  ;(globalThis as any).document = document
  resetDesignState()
  return { store, dataset, localStorage, document }
}

function uninstallEnv(env: FakeEnv): void {
  delete (globalThis as any).localStorage
  delete (globalThis as any).document
  resetDesignState()
  void env
}

void test('唯一持久化键：dsh-design-system:design（对外契约，改名会让用户已选主题重置）', () => {
  assert.equal(DESIGN_STORAGE_KEY, 'dsh-design-system:design')
  const env = installEnv()
  try {
    assert.equal(initDesign(), DESIGN_ACTIVE)
    setDesignId('mist')
    assert.deepEqual([...env.store.keys()], ['dsh-design-system:design'], '不写别的键')
  } finally {
    uninstallEnv(env)
  }
})

void test('存了合法设计就用它；空的 / 未知的 / 大小写不对的 / 别的键都回退到默认设计', () => {
  for (const id of designIds()) {
    const env = installEnv({ seeds: { 'dsh-design-system:design': id } })
    try {
      assert.equal(readStoredDesign(), id)
      assert.equal(initDesign(), id)
      assert.equal(env.dataset.dsDesign, id, 'html[data-ds-design] 跟着变')
    } finally {
      uninstallEnv(env)
    }
  }

  for (const seeds of [
    {},
    { 'dsh-design-system:design': 'neon' },
    { 'dsh-design-system:design': '' },
    { 'dsh-design-system:design': 'STONE' },
    { 'dsh-design-system:design': 'stone ' },
    { 'dsh-design-system:theme': 'mist' },
  ]) {
    const env = installEnv({ seeds })
    try {
      const before = new Map(env.store)
      assert.equal(initDesign(), DESIGN_ACTIVE, `seeds=${JSON.stringify(seeds)} 回退到 ${DESIGN_ACTIVE}`)
      assert.deepEqual([...env.store.entries()], [...before.entries()], '回退时不会顺手写存储')
    } finally {
      uninstallEnv(env)
    }
  }
})

void test('切换设计：html 属性 + 存储 + 订阅者都更新，非法 id 被忽略', () => {
  const env = installEnv({ seeds: { 'dsh-design-system:design': 'stone' } })
  try {
    assert.equal(initDesign(), 'stone')
    let switches = 0
    const unsubscribe = subscribeDesign(() => {
      switches += 1
    })

    for (const id of ['mist', 'paper', 'stone']) {
      setDesignId(id)
      assert.equal(getDesignId(), id)
      assert.equal(env.dataset.dsDesign, id, 'html[data-ds-design] 立即更新')
      assert.equal(env.store.get('dsh-design-system:design'), id)
      assert.equal(switches, ['mist', 'paper', 'stone'].indexOf(id) + 1, '每次切换通知一次订阅者')
    }

    for (const bad of ['neon', '', 'STONE', 'stone ']) {
      setDesignId(bad)
      assert.equal(getDesignId(), 'stone', `非法 id ${JSON.stringify(bad)} 不改当前设计`)
      assert.equal(env.dataset.dsDesign, 'stone')
    }
    assert.equal(switches, 3, '非法 id 也不通知订阅者')

    unsubscribe()
    setDesignId('mist')
    assert.equal(switches, 3, '取消订阅后不再收到通知')
  } finally {
    uninstallEnv(env)
  }
})

void test('沙箱存储：读不了也写不进，但本次挂载仍然能切', () => {
  const env = installEnv({ throws: true })
  try {
    assert.equal(initDesign(), DESIGN_ACTIVE, '读不到就用默认设计')
    assert.equal(env.store.size, 0)

    setDesignId('paper')
    assert.equal(getDesignId(), 'paper', '内存里的切换生效')
    assert.equal(env.dataset.dsDesign, 'paper')
    assert.equal(env.store.size, 0, '写失败被吞掉，不会抛')
  } finally {
    uninstallEnv(env)
  }
})

void test('没有 document / localStorage 时也不炸（宿主侧 import 不会产生副作用）', () => {
  resetDesignState()
  assert.equal(readStoredDesign(), DESIGN_ACTIVE)
  assert.equal(initDesign(), DESIGN_ACTIVE)
  setDesignId('mist')
  assert.equal(getDesignId(), 'mist')
})

void test('isKnownDesign / designIds 只认三套设计', () => {
  assert.deepEqual(designIds(), DESIGN_META.designs.map((design) => design.id))
  for (const id of ['stone', 'mist', 'paper']) assert.equal(isKnownDesign(id), true, id)
  for (const id of ['', 'stone ', 'STONE', 'neon']) assert.equal(isKnownDesign(id), false, JSON.stringify(id))
})
