// O1 真机复现根因回归单测：宿主 sessionController.list 自身缓存了陈旧 sessionListMetadata.blank=true 的场景。

import assert from 'node:assert/strict'
import test from 'node:test'
import { BlankVerificationCache } from '../src/host/observe/blank-check.ts'
import { listObserveSessions } from '../src/host/observe/read.ts'

test('O1 根因回归：宿主 sessionListMetadata.blank=true 陈旧快照下，30s 内沿用不列，过期重读磁盘有轮次后列出', async () => {
  let clock = 50_000
  let diskHasTurn = false
  let diskReads = 0
  const sessionId = 'shell-blank-host-meta-1'
  const hostItem = {
    sessionId,
    blank: true,
    running: false,
    updatedAt: 1000,
    // 模拟宿主投影缓存持久化了旧 blank=true，即使磁盘日志已变也一直返回这份元数据。
    projections: { values: { sessionListMetadata: { blank: true, lastPromptAt: null }, title: '空壳标题' } },
  }
  const ctx = {
    get(name) {
      if (name === 'sessionController') return { list: async () => ({ items: [hostItem] }) }
      if (name === 'sessionQuery') return {
        readSession: async () => {
          diskReads += 1
          return { events: diskHasTurn ? [{ type: 'turn/start' }] : [] }
        },
      }
      return undefined
    },
  }
  const cache = new BlankVerificationCache()

  // 步骤 1：首次见到宿主报 blank=true 的冷会话——直接按空白不列并种入 TTL 缓存（0 次额外磁盘读取）。
  const l1 = await listObserveSessions(ctx, undefined, { cache, now: () => clock })
  assert.equal(l1.sessions.length, 0)
  assert.equal(l1.total, 0)
  assert.equal(diskReads, 0)
  assert.deepEqual(cache.getEntry(sessionId), { value: false, checkedAt: clock })

  // 磁盘被外部进程替换成含 turn/start 的版本（宿主元数据仍是旧 blank=true）：
  // 30 秒内请求——沿用缓存旧结论不列、不重读磁盘。
  diskHasTurn = true
  clock += 20_000
  const l2 = await listObserveSessions(ctx, undefined, { cache, now: () => clock })
  assert.equal(l2.sessions.length, 0)
  assert.equal(diskReads, 0, '30 秒内不重读')

  // 超过 30 秒后请求——过期重读磁盘发现 turn/start，本次响应列出，之后永久有轮次缓存。
  clock += 11_000
  const l3 = await listObserveSessions(ctx, undefined, { cache, now: () => clock })
  assert.equal(diskReads, 1, '过期后重读磁盘一次')
  assert.equal(l3.sessions.length, 1)
  assert.equal(l3.total, 1)
  assert.equal(l3.sessions[0].sessionId, sessionId)
  assert.notEqual(l3.sessions[0].blankUnverified, true)
  assert.equal(l3.warnings.length, 0)
  assert.equal(cache.get(sessionId), true)

  clock += 300_000
  const l4 = await listObserveSessions(ctx, undefined, { cache, now: () => clock })
  assert.equal(diskReads, 1, '有轮次缓存永不过期，之后不再重读')
  assert.equal(l4.sessions.length, 1)
})

test('O1 宿主 blank=true 冷会话重读后仍为空白则刷新 checkedAt 继续不列', async () => {
  let clock = 1000
  let diskReads = 0
  const item = { sessionId: 'still-host-blank-1', blank: true, running: false, updatedAt: 100 }
  const ctx = {
    get(name) {
      if (name === 'sessionController') return { list: async () => ({ items: [item] }) }
      if (name === 'sessionQuery') return { readSession: async () => { diskReads += 1; return { events: [{ type: 'permission/preset' }] } } }
      return undefined
    },
  }
  const cache = new BlankVerificationCache()
  await listObserveSessions(ctx, undefined, { cache, now: () => clock })
  clock += 31_000
  const l2 = await listObserveSessions(ctx, undefined, { cache, now: () => clock })
  assert.equal(diskReads, 1)
  assert.equal(l2.sessions.length, 0)
  assert.equal(cache.getEntry('still-host-blank-1')?.checkedAt, clock)
  clock += 5_000
  await listObserveSessions(ctx, undefined, { cache, now: () => clock })
  assert.equal(diskReads, 1, '刷新后 5 秒在 30 秒 TTL 内不重读')
})
