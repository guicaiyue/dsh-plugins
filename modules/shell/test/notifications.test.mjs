import assert from 'node:assert/strict'
import test from 'node:test'
import { createInbox } from '../src/client/notifications/store.ts'

function setup(t) {
  const data = new Map()
  globalThis.window = new EventTarget()
  globalThis.localStorage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10000 })
  const store = createInbox()
  t.after(() => {
    store.dispose()
    delete globalThis.window
    delete globalThis.localStorage
  })
  return store
}

test('通知逐条精确计时，点击中间一条不影响另外两条，过期不算已读', t => {
  const store = setup(t)
  const ids = () => store.getSnapshot().active.map(row => row.id)
  store.sendTest()
  t.mock.timers.tick(800)
  store.sendTest()
  t.mock.timers.tick(800)
  store.sendTest()
  assert.deepEqual(ids(), [3, 2, 1])
  store.mark(2)
  t.mock.timers.tick(1399)
  assert.deepEqual(ids(), [3, 1])
  t.mock.timers.tick(1)
  assert.deepEqual(ids(), [3])
  t.mock.timers.tick(1599)
  assert.deepEqual(ids(), [3])
  t.mock.timers.tick(1)
  assert.deepEqual(ids(), [])
  assert.deepEqual(store.getSnapshot().rows.map(r => r.read), [false, true, false])
})

test('静默只影响新通知，全部已读清空提醒，重载不重放，卸载撤销计时', t => {
  const store = setup(t)
  store.sendTest()
  store.setRemind(false)
  store.sendTest()
  assert.equal(store.getSnapshot().active.length, 1)
  store.mark()
  assert.equal(store.getSnapshot().active.length, 0)
  const restored = createInbox()
  assert.equal(restored.getSnapshot().remind, false)
  assert.deepEqual(restored.getSnapshot().rows.map(r => [r.read, r.reminded]), [[true, false], [true, true]])
  restored.dispose()
  store.setRemind(true)
  store.sendTest()
  store.dispose()
  const before = store.getSnapshot()
  t.mock.timers.tick(4000)
  assert.equal(store.getSnapshot(), before)
})
