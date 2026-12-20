'use strict'
// 2026-12-19：Tailscale-only 收口后只保留全局「手机来过」时间戳，不再有按设备凭据的交互记账。

const test = require('node:test')
const assert = require('node:assert/strict')

const activity = require('../lib/mobile/activity.cjs')

test('note() 更新全局 lastMobileAt，snapshot() 带出；不再暴露旧设备凭据交互入口', () => {
  const before = activity.snapshot().lastMobileAt
  activity.note()
  const after = activity.snapshot()
  assert.ok(after.lastMobileAt >= before)
  assert.ok(after.lastMobileAt > 0)
  assert.deepEqual(Object.keys(after), ['lastMobileAt'], '不再带按 deviceId 的 interactions')
  assert.equal(typeof activity.withInteractionNote, 'undefined')
  assert.equal(typeof activity.noteInteraction, 'undefined')
})

test('configure 保留为空兼容口，不依赖凭据库', () => {
  assert.doesNotThrow(() => activity.configure({ credentials: null, instanceId: () => 'x' }))
  assert.equal(activity.snapshot().lastMobileAt > 0, true)
})
