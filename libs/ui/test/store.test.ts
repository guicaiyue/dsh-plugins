/**
 * 当前设计 id 的读写（store.ts）：`probeStoredDesign` / `adoptDesign` 与缺全局对象时的兜底。
 *
 * 浏览器入口（shell 主题状态）靠这两个函数区分「存储读不了（保留会话选择）」与
 * 「存储里没存（用默认设计）」；这里把语义钉住。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DESIGN_STORAGE_KEY,
  adoptDesign,
  applyDesignAttribute,
  getDesignId,
  probeStoredDesign,
  resetDesignState,
  setDesignId,
  subscribeDesign,
} from '../src/store.ts'
import { DESIGN_ACTIVE } from '../src/theme.ts'

function setGlobal(name: 'localStorage' | 'document', value: unknown): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
  const had = descriptor !== undefined
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  return () => {
    if (!had) {
      Reflect.deleteProperty(globalThis, name)
      return
    }
    Object.defineProperty(globalThis, name, descriptor)
  }
}

function withStorage(get: (key: string) => string | null, set: (key: string, value: string) => void = () => {}): () => void {
  return setGlobal('localStorage', { getItem: get, setItem: set })
}

void test('存储可用：读出已知 id；空值 / 未知 id 给出 id=null 且 available=true', () => {
  resetDesignState()
  let restore = withStorage(() => 'paper')
  assert.deepEqual(probeStoredDesign(), { available: true, id: 'paper' })
  assert.equal(getDesignId(), 'paper')
  restore()

  restore = withStorage(() => 'unknown-design')
  assert.deepEqual(probeStoredDesign(), { available: true, id: null })
  assert.equal(getDesignId(), DESIGN_ACTIVE)
  restore()

  restore = withStorage(() => null)
  assert.deepEqual(probeStoredDesign(), { available: true, id: null })
  restore()
  resetDesignState()
})

void test('存储抛错 / 不存在：available=false，不抛错', () => {
  resetDesignState()
  let restore = withStorage(() => {
    throw new Error('storage unavailable')
  })
  assert.deepEqual(probeStoredDesign(), { available: false, id: null })
  restore()

  const restoreMissing = setGlobal('localStorage', undefined)
  assert.deepEqual(probeStoredDesign(), { available: false, id: null })
  restoreMissing()
  restore()
  resetDesignState()
})

void test('setDesignId 写存储；adoptDesign 只改内存与 html 属性、不写存储', () => {
  resetDesignState()
  const written: Array<[string, string]> = []
  const dataset: Record<string, unknown> = {}
  const restoreStorage = withStorage(
    () => null,
    (key, value) => {
      written.push([key, value])
    },
  )
  const restoreDocument = setGlobal('document', { documentElement: { dataset } })

  let notified = 0
  const unsubscribe = subscribeDesign(() => {
    notified++
  })

  assert.equal(adoptDesign('mist'), 'mist')
  assert.equal(getDesignId(), 'mist')
  assert.equal(dataset.dsDesign, 'mist')
  assert.equal(written.length, 0, 'adoptDesign 不写存储')
  assert.equal(notified, 1)

  assert.equal(adoptDesign('not-a-design'), DESIGN_ACTIVE, '未知 id 回退到默认设计')
  assert.equal(dataset.dsDesign, DESIGN_ACTIVE)

  setDesignId('paper')
  assert.deepEqual(written, [[DESIGN_STORAGE_KEY, 'paper']])
  assert.equal(dataset.dsDesign, 'paper')
  assert.ok(notified >= 3)

  unsubscribe()
  resetDesignState()
  restoreDocument()
  restoreStorage()
})

void test('缺 document / documentElement / dataset 时 applyDesignAttribute 不抛错', () => {
  let restore = setGlobal('document', undefined)
  assert.doesNotThrow(() => applyDesignAttribute('stone'))
  restore()
  restore = setGlobal('document', {})
  assert.doesNotThrow(() => applyDesignAttribute('stone'))
  restore()
  restore = setGlobal('document', { documentElement: {} })
  assert.doesNotThrow(() => applyDesignAttribute('stone'))
  restore()
})
