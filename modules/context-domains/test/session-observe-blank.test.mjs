// N1 冷会话空白核实的缓存、时间预算、并发上限、缓存失效与 LRU 淘汰单测（假时钟，不 sleep）。

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BLANK_CACHE_MAX_ENTRIES,
  BLANK_VERIFY_BUDGET_MS,
  BLANK_VERIFY_CONCURRENCY,
  BlankVerificationCache,
  filterBlankColdSessions,
  sessionHasTurn,
} from '../src/host/observe/blank-check.ts'

const ctxWithQuery = (query, agents) => ({
  get(name) {
    if (name === 'sessionQuery') return query
    if (name === 'agents') return agents
    return undefined
  },
})

const rowsOf = (n, prefix = 'cold-') => Array.from({ length: n }, (_, i) => ({
  summary: { sessionId: `${prefix}${i}`, kind: 'main', running: false, updatedAt: 1000 - i },
  running: false,
  blankKnown: false,
  blank: false,
}))

test('N1 优先用更轻的 observeSession 分段早停扫描 turn/start 并释放租约；失败回退 readSession', async () => {
  const calls = []
  let disposed = 0
  let readSessionCalls = 0
  const query = {
    async observeSession(id) {
      calls.push(id)
      return {
        data: {
          seq: 500,
          readEvents: async (from, to) => {
            // 只有第 2 段（128..255）里 seq=150 是 turn/start。
            const arr = Array.from({ length: to - from }, (_, k) => ({ type: from + k === 150 ? 'turn/start' : 'log-only' }))
            return arr
          },
        },
        [Symbol.dispose]: () => { disposed += 1 },
      }
    },
    readSession: async () => { readSessionCalls += 1; return { events: [] } },
  }
  assert.equal(await sessionHasTurn(ctxWithQuery(query), 's1'), true)
  assert.equal(calls.length, 1)
  assert.equal(disposed, 1, '观察租约每次核实后都释放')
  assert.equal(readSessionCalls, 0, '有 observeSession 时不走重量级 readSession')

  // 全程无 turn/start：扫到末尾后返回 false（确认空白），段长 128 共 4 段（seq<500）。
  const chunks = []
  const query2 = {
    observeSession: async () => ({
      data: { seq: 300, readEvents: async (f, t) => { chunks.push([f, t]); return [] } },
      dispose: () => { disposed += 1 },
    }),
  }
  assert.equal(await sessionHasTurn(ctxWithQuery(query2), 's-empty'), false)
  assert.deepEqual(chunks, [[0, 128], [128, 256], [256, 300]])
  assert.equal(disposed, 2)

  // observeSession 抛错时回退 readSession 成功。
  const query3 = {
    observeSession: async () => { throw new Error('sessionData missing') },
    readSession: async () => ({ events: [{ type: 'turn/start' }] }),
  }
  assert.equal(await sessionHasTurn(ctxWithQuery(query3), 's-fb'), true)
})

test('N1 第二次请求命中缓存不重复读已核实会话（含确认空白的冷会话不重读）', async () => {
  let readCalls = 0
  const readIds = []
  const query = {
    readSession: async (id) => {
      readCalls += 1
      readIds.push(id)
      // s-blank 无轮次（确认空白），其余有轮次
      return { events: id === 'cold-1' ? [] : [{ type: 'turn/start' }] }
    },
  }
  const ctx = ctxWithQuery(query)
  const cache = new BlankVerificationCache()
  const first = await filterBlankColdSessions(ctx, rowsOf(5), { cache })
  assert.equal(readCalls, 5)
  assert.equal(first.unverifiedCount, 0)
  assert.equal(first.kept.length, 4, 'cold-1 确认空白被滤掉')
  assert.ok(!first.kept.some((r) => r.summary.sessionId === 'cold-1'))

  const second = await filterBlankColdSessions(ctx, rowsOf(5), { cache })
  assert.equal(readCalls, 5, '第二次请求不再调用 readSession')
  assert.equal(second.cacheHits, 5)
  assert.equal(second.kept.length, 4)
  assert.equal(second.verifiedCount, 5)
})

test('N1 时间预算用假时钟控制：预算耗尽即停、并发不超过 4，剩余标未核实且下一次接着核实收敛', async () => {
  let clock = 0
  let wave = 0
  let inFlight = 0
  let maxInFlight = 0
  const perSessionReads = new Map()
  const query = {
    readSession: async (id) => {
      const myWave = wave
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      perSessionReads.set(id, (perSessionReads.get(id) ?? 0) + 1)
      // 模拟并发 I/O：同波 4 个一起结束后整波时钟推进 60ms（按代际推进一次，绝不真 sleep、不受恢复顺序影响）。
      await new Promise((resolve) => setImmediate(resolve))
      if (wave === myWave) {
        clock += 60
        wave += 1
      }
      inFlight -= 1
      return { events: [{ type: 'turn/start' }] }
    },
  }
  const ctx = ctxWithQuery(query)
  const cache = new BlankVerificationCache()
  const now = () => clock
  assert.ok(BLANK_VERIFY_CONCURRENCY <= 4)
  assert.equal(BLANK_VERIFY_BUDGET_MS, 400)

  const r1 = await filterBlankColdSessions(ctx, rowsOf(40), { cache, budgetMs: 100, now })
  // 预算 100ms：4 并发第一波结束 clock 到 60，第二波结束 clock 到 120 超预算停止 → 共读 8 个。
  assert.equal(r1.missingMetaTotal, 40)
  assert.equal(r1.verifiedCount, 8)
  assert.equal(r1.unverifiedCount, 32)
  assert.equal(r1.verifiedCount + r1.unverifiedCount, r1.missingMetaTotal, '核实数与未核实数相加等于缺元数据总数')
  assert.ok(r1.kept.filter((r) => r.summary.blankUnverified).length === 32)
  assert.ok(r1.kept.length === 40, '未核实的 32 个照常列在 kept 里')
  assert.ok(maxInFlight <= 4, `并发峰值 ${maxInFlight} 不超过 4`)

  // 连续刷新直到收敛，已核实的绝不重读。
  let last = r1
  let rounds = 1
  while (last.unverifiedCount > 0 && rounds < 20) {
    last = await filterBlankColdSessions(ctx, rowsOf(40), { cache, budgetMs: 100, now })
    rounds += 1
  }
  assert.equal(last.unverifiedCount, 0)
  assert.equal(last.kept.length, 40)
  assert.ok(last.kept.every((r) => r.summary.blankUnverified !== true))
  assert.ok([...perSessionReads.values()].every((count) => count === 1), '每个会话全程只读过 1 次')

  // 极小预算（0ms）立即返回不读任何会话。
  const cold = await filterBlankColdSessions(ctx, rowsOf(5, 'fresh-'), { cache: new BlankVerificationCache(), budgetMs: 0, now })
  assert.equal(cold.unverifiedCount, 5)
  assert.ok(cold.kept.every((r) => r.summary.blankUnverified === true))
})

test('N1 确认空白缓存失效：会话变运行中、agents.get 有值或已有已知空白元数据时丢弃 false 缓存', async () => {
  const cache = new BlankVerificationCache()
  let readCount = 0
  const query = { readSession: async () => { readCount += 1; return { events: [] } } }
  let liveAgentPresent = false
  const agents = { get: (id) => (liveAgentPresent ? { id } : undefined) }
  const ctx = ctxWithQuery(query, agents)
  const coldRow = {
    summary: { sessionId: 's-cold', kind: 'main', running: false },
    running: false, blankKnown: false, blank: false,
  }
  const r1 = await filterBlankColdSessions(ctx, [coldRow], { cache })
  assert.equal(r1.kept.length, 0, '确认空白冷会话被滤掉')
  assert.equal(cache.get('s-cold'), false)
  assert.equal(readCount, 1)

  // 1) 仍在冷会话：false 缓存继续有效（不重读、继续滤掉）。
  await filterBlankColdSessions(ctx, [coldRow], { cache })
  assert.equal(readCount, 1)

  // 2) 出现在 agents.get 里（运行中会话）但 summary.running 标志未及时更新：丢弃 false 缓存。
  liveAgentPresent = true
  const rAgents = await filterBlankColdSessions(ctx, [coldRow], { cache })
  assert.equal(cache.get('s-cold'), undefined, 'agents.get 有值后 false 缓存被丢弃')
  // 按运行中/活跃会话规则直接列出（不标未核实、不重读旧快照）。
  assert.equal(rAgents.kept.length, 1)
  assert.equal(rAgents.unverifiedCount, 0)

  // 3) 清单项带 running=true：false 缓存作废，按宿主元数据处理保留。
  const rRunning = await filterBlankColdSessions(ctx, [{ ...coldRow, summary: { ...coldRow.summary, running: true }, running: true }], { cache })
  assert.equal(rRunning.kept.length, 1)

  // 4) 已有已知非空白元数据（metaBlank=false）：不作未核实标记、直接按宿主元数据保留。
  const rMeta = await filterBlankColdSessions(ctx, [{ ...coldRow, blankKnown: true, blank: false }], { cache })
  assert.equal(rMeta.kept.length, 1)
  assert.equal(rMeta.kept[0].summary.blankUnverified, undefined)
  assert.equal(rMeta.missingMetaTotal, 0)
})

test('N1 缓存容量上限与最久未用淘汰：默认 2000，小容量 LRU 行为准确，clear 清空', () => {
  assert.equal(BLANK_CACHE_MAX_ENTRIES, 2000)
  const small = new BlankVerificationCache(3)
  small.set('a', true)
  small.set('b', false)
  small.set('c', true)
  assert.equal(small.get('a'), true, '访问 a 使 a 变成最近使用')
  small.set('d', true)
  assert.equal(small.get('b'), undefined, '最久未用的 b 被淘汰')
  assert.deepEqual([small.get('a'), small.get('c'), small.get('d')], [true, true, true])
  assert.equal(small.size, 3)

  const big = new BlankVerificationCache()
  for (let i = 0; i < 2010; i++) big.set(`s-${i}`, true)
  assert.equal(big.size, 2000)
  assert.equal(big.get('s-0'), undefined)
  assert.equal(big.get('s-9'), undefined)
  assert.equal(big.get('s-10'), true)
  big.clear()
  assert.equal(big.size, 0)
})

test('N1 标题补读也有预算与缓存：分批读取不拖慢清单、缓存命中不再重读、预算耗尽不留警告', async () => {
  const { TitleCache, TITLE_FILL_BUDGET_MS } = await import('../src/host/observe/title-fill.ts')
  const { fillMissingTitles } = await import('../src/host/observe/title-fill.ts')
  assert.equal(TITLE_FILL_BUDGET_MS, 200)
  const idReads = new Map()
  let clock = 0
  const querySlow = {
    readTitleSnapshots: async (ids) => {
      for (const id of ids) idReads.set(id, (idReads.get(id) ?? 0) + 1)
      clock += 150
      return ids.map((sessionId) => ({ status: 'fulfilled', sessionId, value: { title: { title: `标题-${sessionId}` } } }))
    },
  }
  const ctxSlow = ctxWithQuery(querySlow)
  const cache = new TitleCache(100)
  const sessions = Array.from({ length: 12 }, (_, i) => ({ sessionId: `t-${i}`, kind: 'main', running: false }))
  const warnings = []

  // 每次批次耗时 150ms（假时钟），预算 200ms：第 1 批(0ms起)和第 2 批(150ms起)执行，第 3 批(300ms起)超预算跳过。
  const r1 = await fillMissingTitles(ctxSlow, sessions, undefined, warnings, { cache, budgetMs: 200, now: () => clock })
  assert.equal(r1.filter((s) => s.title !== undefined).length, 8, '预算内补读前 8 个标题')
  assert.equal(warnings.length, 0, '预算耗尽跳过不报错、不写 warning')

  // 第 2 次请求：前 8 个走缓存不重读，只补剩余 4 个，最终 12 个全有标题。
  clock = 0
  const r2 = await fillMissingTitles(ctxSlow, sessions, undefined, warnings, { cache, budgetMs: 200, now: () => clock })
  assert.ok(r2.every((s) => s.title === `标题-${s.sessionId}`))
  assert.ok([...idReads.values()].every((n) => n === 1), '每个会话标题只从快照读一次，其余走缓存')

  // 第 3 次请求：全命中缓存，0 次新读取（数批次调用次数）。
  let batchCalls = 0
  const queryCount = { readTitleSnapshots: async (ids) => { batchCalls += 1; return ids.map((sessionId) => ({ status: 'fulfilled', sessionId, value: { title: 'x' } })) } }
  await fillMissingTitles(ctxWithQuery(queryCount), sessions, undefined, [], { cache, budgetMs: 200 })
  assert.equal(batchCalls, 0)

  const tiny = new TitleCache(2)
  tiny.set('a', 'A')
  tiny.set('b', 'B')
  tiny.set('c', 'C')
  assert.equal(tiny.get('a'), undefined)
  assert.equal(tiny.size, 2)
  tiny.clear()
  assert.equal(tiny.size, 0)
})

test('O1 确认空白缓存 30 秒内再次请求不重读该会话', async () => {
  let clock = 10_000
  let reads = 0
  const ctx = ctxWithQuery({ readSession: async () => { reads += 1; return { events: [] } } })
  const cache = new BlankVerificationCache()
  const row = rowsOf(1, 'ttl-a-')[0]

  const r1 = await filterBlankColdSessions(ctx, [row], { cache, now: () => clock })
  assert.equal(reads, 1)
  assert.equal(r1.kept.length, 0)
  assert.equal(cache.getEntry('ttl-a-0')?.checkedAt, 10_000)

  clock += 29_999
  const r2 = await filterBlankColdSessions(ctx, [row], { cache, now: () => clock })
  assert.equal(reads, 1, '未满 30 秒不重读')
  assert.equal(r2.kept.length, 0, '仍按空白不列')
})

test('O1 超过 30 秒重读后发现有轮次则改记有轮次并列出，之后永久缓存不再重读', async () => {
  let clock = 1000
  let onDiskHasTurn = false
  let reads = 0
  const ctx = ctxWithQuery({
    readSession: async () => {
      reads += 1
      return { events: onDiskHasTurn ? [{ type: 'turn/start' }] : [] }
    },
  })
  const cache = new BlankVerificationCache()
  const row = rowsOf(1, 'disk-chg-')[0]

  const r1 = await filterBlankColdSessions(ctx, [row], { cache, now: () => clock })
  assert.equal(r1.kept.length, 0)
  assert.equal(reads, 1)

  clock += 31_000
  onDiskHasTurn = true
  const r2 = await filterBlankColdSessions(ctx, [row], { cache, now: () => clock })
  assert.equal(reads, 2, '过期后触发重读')
  assert.deepEqual(r2.kept.map((r) => r.summary.sessionId), ['disk-chg-0'], '有轮次后本次响应就列出')
  assert.equal(r2.unverifiedCount, 0)
  assert.notEqual(r2.kept[0].summary.blankUnverified, true)
  assert.equal(cache.get('disk-chg-0'), true)

  clock += 120_000
  const r3 = await filterBlankColdSessions(ctx, [row], { cache, now: () => clock })
  assert.equal(reads, 2, '有轮次缓存永不过期、不再重读')
  assert.equal(r3.kept.length, 1)
})

test('O1 超过 30 秒后仍为空白仍不列且核实时间被刷新（再过 10 秒不重读）', async () => {
  let clock = 5_000
  let reads = 0
  const ctx = ctxWithQuery({ readSession: async () => { reads += 1; return { events: [] } } })
  const cache = new BlankVerificationCache()
  const row = rowsOf(1, 'still-blank-')[0]

  await filterBlankColdSessions(ctx, [row], { cache, now: () => clock })
  assert.equal(reads, 1)
  clock += 31_000
  const secondAt = clock
  const r2 = await filterBlankColdSessions(ctx, [row], { cache, now: () => clock })
  assert.equal(reads, 2)
  assert.equal(r2.kept.length, 0, '仍为空白仍不列')
  assert.equal(cache.getEntry('still-blank-0')?.checkedAt, secondAt, '核实时间刷新为本次时间')

  clock += 10_000
  const r3 = await filterBlankColdSessions(ctx, [row], { cache, now: () => clock })
  assert.equal(reads, 2, '刷新后 10 秒仍在新 TTL 内，不重读')
  assert.equal(r3.kept.length, 0)
})

test('O1 过期条目排在从未核实会话之前被核实（小预算验证顺序）', async () => {
  let clock = 31_000
  const readOrder = []
  const ctx = ctxWithQuery({
    readSession: async (id) => { readOrder.push(id); clock += 60; return { events: [] } },
  })
  const cache = new BlankVerificationCache()
  cache.set('old-1', false, 0)
  cache.set('old-2', false, 0)
  // 输入顺序里 new-a 在最前，验证优先级重排把两个过期项排到了 new-a 前面。
  const rows = ['new-a', 'old-1', 'new-b', 'old-2'].map((id) => ({
    summary: { sessionId: id, kind: 'main', running: false },
    running: false, blankKnown: false, blank: false,
  }))
  const r = await filterBlankColdSessions(ctx, rows, { cache, budgetMs: 100, now: () => clock, concurrency: 1 })
  assert.deepEqual(readOrder, ['old-1', 'old-2'], '两个过期项先被读，从未核实的排在后面本次未轮到')
  assert.deepEqual(r.kept.map((x) => x.summary.sessionId), ['new-a', 'new-b'])
  assert.equal(r.unverifiedCount, 2, '未轮到的新会话标未核实')
})

test('O1 过期且预算已用完时沿用旧结论不列，也不计入未核实数量', async () => {
  let reads = 0
  const ctx = ctxWithQuery({ readSession: async () => { reads += 1; return { events: [{ type: 'turn/start' }] } } })
  const cache = new BlankVerificationCache()
  cache.set('exp-a', false, 0)
  cache.set('exp-b', false, 0)
  const rows = ['exp-a', 'new-x', 'exp-b'].map((id) => ({
    summary: { sessionId: id, kind: 'main', running: false },
    running: false, blankKnown: false, blank: false,
  }))
  const r = await filterBlankColdSessions(ctx, rows, { cache, budgetMs: 0, now: () => 60_000 })
  assert.equal(reads, 0)
  assert.deepEqual(r.kept.map((x) => x.summary.sessionId), ['new-x'], '两个过期项沿用旧空白结论不列，只有未核实新会话列出')
  assert.equal(r.kept[0].summary.blankUnverified, true)
  assert.equal(r.unverifiedCount, 1, '未核实数只含未轮到的新会话，不含过期沿用旧结论的条目')
  assert.equal(r.verifiedCount + r.unverifiedCount, r.missingMetaTotal)
})
