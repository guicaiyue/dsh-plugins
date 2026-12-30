// P1 读取失败缓存（10 分钟不重试、过期重试排最后）与 blankReadFailed 独立标记、分情况 warning 单测（假时钟，不 sleep）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { BlankVerificationCache, BLANK_READ_FAILED_TTL_MS, filterBlankColdSessions } from '../src/host/observe/blank-check.ts'
import { listObserveSessions } from '../src/host/observe/read.ts'

function makeRows(ids) {
  return ids.map((id) => ({ summary: { sessionId: id, kind: 'main', running: false }, running: false, blankKnown: false, blank: false }))
}

function makeCtx(readSessionImpl) {
  return { get: (name) => (name === 'sessionQuery' ? { readSession: readSessionImpl } : undefined) }
}

test('P1 读取失败后 10 分钟内不重试、照常列出并带 blankReadFailed 独立标记与单独 warning', async () => {
  assert.equal(BLANK_READ_FAILED_TTL_MS, 600_000)
  let clock = 1_000
  const reads = new Map()
  const ctx = makeCtx(async (id) => {
    reads.set(id, (reads.get(id) ?? 0) + 1)
    if (id === 'bad-1') throw new Error('SessionFormatError: seq gap')
    return { events: [{ type: 'turn/start' }] }
  })
  const cache = new BlankVerificationCache()
  const items = [
    { sessionId: 'good-1', kind: 'main', running: false, updatedAt: 10 },
    { sessionId: 'bad-1', kind: 'main', running: false, updatedAt: 20 },
  ]
  const hostCtx = { get: (n) => n === 'sessionController' ? { list: async () => ({ items }) } : ctx.get(n) }

  const l1 = await listObserveSessions(hostCtx, undefined, { cache, now: () => clock })
  assert.equal(reads.get('bad-1'), 1, '首次尝试读取失败一次')
  assert.deepEqual(l1.sessions.map((s) => s.sessionId).sort(), ['bad-1', 'good-1'])
  const badItem = l1.sessions.find((s) => s.sessionId === 'bad-1')
  assert.equal(badItem.blankReadFailed, true, '失败会话带独立标记')
  assert.notEqual(badItem.blankUnverified, true, '失败会话不共用 blankUnverified')
  assert.deepEqual(l1.warnings, ['有 1 个会话的日志读取失败，无法确认是否为空白，照常列出。'])
  assert.ok(!l1.warnings.join('').includes('再次刷新') && !l1.warnings.join('').includes('未核实'))

  // 10 分钟内两次请求：不再重读失败会话，也不进入未核实告警。
  clock += 5 * 60_000
  const l2 = await listObserveSessions(hostCtx, undefined, { cache, now: () => clock })
  assert.equal(reads.get('bad-1'), 1, '5 分钟后仍不重读失败会话')
  assert.equal(l2.sessions.find((s) => s.sessionId === 'bad-1')?.blankReadFailed, true)

  clock += (4 * 60_000) + 59_999
  const r3 = await filterBlankColdSessions(ctx, makeRows(['bad-1']), { cache, now: () => clock })
  assert.equal(reads.get('bad-1'), 1, '距失败 9分59.999秒 仍不重读')
  assert.equal(r3.readFailedCount, 1)
  assert.equal(r3.unverifiedCount, 0)
  assert.equal(r3.kept[0].summary.blankReadFailed, true)
})

test('P1 超过 10 分钟重试且排在从未核实会话之后：重试成功正常列出或滤掉、仍失败继续标失败', async () => {
  let clock = 10_000
  const readOrder = []
  let diskFixedMode = 'none'
  const ctx = makeCtx(async (id) => {
    readOrder.push(id)
    clock += 50 // 每次读取推进假时钟 50ms，用于预算截止顺序验证
    if (diskFixedMode === 'none' || id.startsWith('still-bad')) throw new Error('still corrupt')
    if (diskFixedMode === 'mixed') {
      if (id === 'recover-turn') return { events: [{ type: 'turn/start' }] }
      return { events: [] }
    }
    return { events: [] }
  })
  const cache = new BlankVerificationCache()
  // 先用足够预算让 fail-a、fail-b 各尝试一次并失败进入失败缓存。
  const initRows = makeRows(['fail-a', 'fail-b'])
  const rInit = await filterBlankColdSessions(ctx, initRows, { cache, budgetMs: 1000, now: () => clock, concurrency: 1 })
  assert.equal(rInit.readFailedCount, 2)
  assert.equal(readOrder.length, 2)

  // 过期（10 分钟 + 1ms）后：队列顺序验证——从未核实的新会话排在失败重试之前。
  readOrder.length = 0
  diskFixedMode = 'mixed'
  clock += BLANK_READ_FAILED_TTL_MS + 1
  const rowsOrder = makeRows(['fail-a', 'new-mid', 'fail-b'])
  const rOrder = await filterBlankColdSessions(ctx, rowsOrder, { cache, budgetMs: 120, now: () => clock, concurrency: 1 })
  // 预算 120ms、每读推进 50ms：第 1 次(0ms)读 new-mid，第 2 次(50ms)读 fail-a，第 3 次(100ms)读 fail-b（100 < 120 也执行）
  assert.equal(readOrder[0], 'new-mid', '从未核实的排在失败重试之前')
  assert.deepEqual(readOrder, ['new-mid', 'fail-a', 'fail-b'])
  void rOrder

  // 精确测预算只够新会话时的跳过行为：每读推进 80ms，预算 50ms → 只读 1 个（new-early），失败项排最后没轮到沿用失败标记列出
  let stepClock = 1_000_000 // 从 10 分钟以上之后起步，确保 setFailed(..., 0) 确已过期
  const readOrder2 = []
  const ctx2 = makeCtx(async (id) => { readOrder2.push(id); stepClock += 80; return { events: [{ type: 'turn/start' }] } })
  const cache2 = new BlankVerificationCache()
  cache2.setFailed('exp-fail', 0)
  const rSkip = await filterBlankColdSessions(ctx2, makeRows(['exp-fail', 'new-early']), { cache: cache2, budgetMs: 50, now: () => stepClock, concurrency: 1 })
  assert.deepEqual(readOrder2, ['new-early'], '预算只够从未核实项，过期失败项排最后没轮到不重试')
  assert.equal(rSkip.unverifiedCount, 0)
  assert.equal(rSkip.readFailedCount, 1)
  assert.equal(rSkip.kept.find((k) => k.summary.sessionId === 'exp-fail')?.summary.blankReadFailed, true)

  // 三种重试结果同场验证：recover-turn 重读出轮次正常列出（无失败标），recover-blank 重读无轮次正常滤掉，still-bad 仍失败标失败列出。
  const cache3 = new BlankVerificationCache()
  cache3.setFailed('recover-turn', 0)
  cache3.setFailed('recover-blank', 0)
  cache3.setFailed('still-bad-1', 0)
  const rMixed = await filterBlankColdSessions(ctx, makeRows(['recover-turn', 'recover-blank', 'still-bad-1']), { cache: cache3, now: () => clock })
  assert.ok(cache3.get('recover-blank') === false)
  assert.deepEqual(rMixed.kept.map((k) => k.summary.sessionId).sort(), ['recover-turn', 'still-bad-1'])
  assert.equal(rMixed.kept.find((k) => k.summary.sessionId === 'recover-turn')?.summary.blankReadFailed, undefined)
  assert.equal(rMixed.kept.find((k) => k.summary.sessionId === 'still-bad-1')?.summary.blankReadFailed, true)
  assert.equal(rMixed.readFailedCount, 1)
})

test('P1 warning 两种情况分别断言：同时存在时两条都给，只有失败时不出现未核实句', async () => {
  let clock = 1000
  const items = [
    { sessionId: 'bad-log', kind: 'main', running: false, updatedAt: 30 },
    { sessionId: 'new-cold-a', kind: 'main', running: false, updatedAt: 20 },
    { sessionId: 'new-cold-b', kind: 'main', running: false, updatedAt: 10 },
  ]
  const ctx = {
    get(name) {
      if (name === 'sessionController') return { list: async () => ({ items }) }
      if (name === 'sessionQuery') return {
        readSession: async (id) => {
          clock += 30
          if (id === 'bad-log') throw new Error('broken')
          return { events: [] }
        },
      }
      return undefined
    },
  }
  const cache = new BlankVerificationCache()
  // budgetMs 给到能读 bad-log 但读不了后面两个新会话（bad-log 排在后？最近活动顺序 updatedAt 排序在 list-controller 内按 updatedAt：bad-log 最前！）。
  // updatedAt 30/20/10 → 队列 [bad-log, new-cold-a, new-cold-b]，预算 20ms：bad-log 花 30ms，剩余 2 个新会话预算外未轮到。
  const lBoth = await listObserveSessions(ctx, undefined, { cache, now: () => clock, budgetMs: 20, concurrency: 1 })
  assert.ok(lBoth.warnings.some((w) => w === '有 1 个会话的日志读取失败，无法确认是否为空白，照常列出。'))
  assert.ok(lBoth.warnings.some((w) => w.startsWith('缺空白元数据的会话共 3 个') && w.includes('还有 2 个未核实，照常列出。')))
  const badSummary = lBoth.sessions.find((s) => s.sessionId === 'bad-log')
  assert.equal(badSummary.blankReadFailed, true)
  assert.notEqual(badSummary.blankUnverified, true)

  // 再过 5 秒（失败缓存 10 分钟内）：3 个新会话已在上次标未核实或本次核实——预算给足（正常 400ms 但失败项不重读）让未核实收敛为 0，只剩失败 warning。
  clock += 5000
  const lOnlyFail = await listObserveSessions(ctx, undefined, { cache, now: () => clock, budgetMs: 400, concurrency: 1 })
  assert.deepEqual(lOnlyFail.warnings, ['有 1 个会话的日志读取失败，无法确认是否为空白，照常列出。'])
  assert.equal(lOnlyFail.sessions.find((s) => s.sessionId === 'bad-log')?.blankReadFailed, true)
})
