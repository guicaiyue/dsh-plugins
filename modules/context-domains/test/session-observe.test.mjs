// 会话观测读取降级与两条只读路由单测（node --test，不起 DSH、不读写真实 ~/.dsh）。

import assert from 'node:assert/strict'
import test from 'node:test'
import { foldSessionEvents } from '../src/host/observe/fold.ts'
import { listObserveSessions, readObserveSession } from '../src/host/observe/read.ts'
import { createObserveHandlers } from '../src/host/http/observe.ts'
import { callRoute, makeHome, makeRoute } from './_http-harness.mjs'
import { header, sys } from './_observe-fixtures.mjs'

const OWNER = { principal: { kind: 'owner' } }

test('单会话读取：优先 sessionQuery.readSession（含 inheritedEventCount 与前缀事件）；无 sessionQuery 时 await 0.4 Promise readEvents 且不跳过前缀', async () => {
  const events = [
    sys([{ name: 'inherited:sec', order: 1, state: 'active', contentIndex: 0 }], ['from parent'], 1),
    header('initial', [{ name: 'read', description: 'r', parameters: {} }], 2),
  ]
  const ctx1 = {
    get(name) {
      if (name === 'sessionQuery') return { readSession: async (id) => ({ session: { id, agentPreset: 'standard', isSeeded: true }, inheritedEventCount: 2, events }) }
      if (name === 'mcpManager') return { list: () => [] }
      return undefined
    },
  }
  const r1 = await readObserveSession(ctx1, 'seeded-1')
  assert.equal(r1.found, true)
  assert.equal(r1.detail.readSource, 'sessionQuery.readSession')
  assert.equal(r1.detail.inheritedEventCount, 2)
  assert.equal(r1.detail.session.isSeeded, true)
  assert.equal(r1.detail.systemPrompt.items[0].text, 'from parent')

  let calledArgs = null
  const ctx2 = {
    get(name) {
      if (name === 'agents') {
        return { get: (id) => id === 'child-0' ? { id, session: {
          header: { agentPreset: 'hc-1', cwd: '/tmp/ws', parentSession: 'parent-1', origin: 'subagent' },
          inheritedEventCount: 2,
          readEvents: async (...args) => { calledArgs = args; return events },
        } } : undefined }
      }
      return undefined
    },
  }
  const r2 = await readObserveSession(ctx2, 'child-0')
  assert.equal(r2.found, true)
  assert.equal(r2.detail.readSource, 'agents.get.session.readEvents')
  assert.deepEqual(calledArgs, [], '不跳过继承前缀（不传 inheritedEventCount 作起点）')
  assert.equal(r2.detail.inheritedEventCount, 2)
  assert.equal(r2.detail.session.kind, 'subagent')
  assert.equal(r2.detail.session.preset, 'hc-1')
  assert.equal(r2.detail.session.cwd, '/tmp/ws')
  assert.equal(r2.detail.systemPrompt.items[0].text, 'from parent')

  const missing = await readObserveSession(ctx2, 'does-not-exist')
  assert.equal(missing.found, false)
})

test('会话在清单中但事件不可读时返回降级详情，各分区 complete=false', async () => {
  const ctx = {
    get(name) {
      if (name === 'sessionQuery') return {
        readSession: async () => { throw new Error('corrupt zstd') },
        listSessions: async () => [{ header: { id: 'broken-1', createdAt: 1, cwd: '/x' }, live: false }],
      }
      return undefined
    },
  }
  const result = await readObserveSession(ctx, 'broken-1')
  assert.equal(result.found, true)
  assert.equal(result.detail.readSource, 'unreadable')
  for (const key of ['systemPrompt', 'injections', 'userMessages', 'tools', 'mcp', 'skills']) {
    assert.equal(result.detail[key].complete, false, key)
    assert.ok(result.detail[key].reasons.length > 0)
  }
  assert.match(result.detail.userMessages.reasons.join('；'), /六个分区均未读到内容/, '读取降级原因写明六个分区')
})

test('会话清单：sessionController.list 过滤未运行空白会话、按最近活动倒序、300 条截断并带 total', async () => {
  const items = [
    { sessionId: 's-blank', blank: true, running: false, updatedAt: 999999 },
    { sessionId: 's-blank-live', blank: true, running: true, updatedAt: 10305 },
    ...Array.from({ length: 310 }, (_, i) => ({
      sessionId: `s-${String(i).padStart(4, '0')}`,
      blank: false,
      running: i === 0,
      updatedAt: 10000 + i,
      cwd: '/repo',
      projections: { values: { title: `标题 ${i}` } },
    })),
  ]
  const ctx = { get: (name) => name === 'sessionController' ? { list: async (req) => { assert.deepEqual(req, {}); return { items } } } : undefined }
  const list = await listObserveSessions(ctx)
  assert.equal(list.source, 'sessionController.list')
  assert.equal(list.degraded, false)
  assert.equal(list.total, 311, '未运行的空白会话被过滤，运行中的空白会话保留')
  assert.equal(list.sessions.length, 300)
  assert.equal(list.truncated, true)
  assert.equal(list.sessions[0].sessionId, 's-0309')
  assert.equal(list.sessions[0].title, '标题 309')
  assert.ok(list.sessions.some((s) => s.sessionId === 's-blank-live'))
  assert.ok(!list.sessions.some((s) => s.sessionId === 's-blank'))

  // 未超 300 条时 truncated=false。
  const small = await listObserveSessions({ get: () => ({ list: async () => ({ items: items.slice(0, 3) }) }) })
  assert.equal(small.total, 2)
  assert.equal(small.truncated, false)
})

test('预设筛选优先取当前投影，显式无预设不继承，仅为缺投影的候选批量补读会话头', async () => {
  const items = [
    { sessionId: 'parent', agentPreset: 'standard', projections: { values: { agentPreset: 'hc-review' } } },
    { sessionId: 'child', origin: 'subagent', parentSessionId: 'parent', projections: { values: { agentPreset: null } } },
    { sessionId: 'cold' },
    { sessionId: 'blank', blank: true },
  ]
  const queries = []
  const services = {
    sessionController: { list: async () => ({ items }) },
    sessionQuery: { filterSessions: async (filters) => {
      queries.push(filters)
      return [{ header: { id: 'cold', agentPreset: 'chat' } }]
    } },
    agentPresets: { list: async () => [{ id: 'hc-review', name: '代码评审' }] },
  }
  const ctx = { get: (name) => services[name] }
  const result = await listObserveSessions(ctx)
  assert.deepEqual(queries, [[{ kind: 'id', values: ['cold'] }]])
  assert.deepEqual(result.sessions.map((s) => [s.sessionId, s.agentPreset, s.presetName, s.parentSessionId]), [
    ['child', undefined, undefined, 'parent'], ['cold', 'chat', '聊天模式', undefined], ['parent', 'hc-review', '代码评审', undefined],
  ])
  assert.match(result.warnings.join(''), /创建时预设/)
  services.sessionQuery.filterSessions = async () => { throw new Error('不可读') }
  services.agentPresets.list = async () => { throw new Error('不可读') }
  const partial = await listObserveSessions(ctx)
  assert.equal(partial.sessions.length, 3)
  assert.equal(partial.sessions.find((s) => s.sessionId === 'parent').agentPreset, 'hc-review')
  assert.match(partial.warnings.join(''), /暂归入「其它（无预设）」.*预设名称读取失败/)
})

test('会话清单降级：sessionController.list 抛错退到 sessionQuery.listSessions + readTitleSnapshots；全缺退到 agents.list', async () => {
  const ctx = {
    get(name) {
      if (name === 'sessionController') return { list: async () => { throw new Error('remoteAccess denied') } }
      if (name === 'sessionQuery') return {
        listSessions: async () => [
          { header: { id: 'q-1', createdAt: 100, parentSession: 'p', origin: 'subagent' }, live: true },
          { header: { id: 'q-2', createdAt: 200 }, live: false },
        ],
        readTitleSnapshots: async (ids) => ids.map((id) => ({ sessionId: id, status: 'fulfilled', value: { session: {}, title: { title: `T-${id}` } } })),
      }
      return undefined
    },
  }
  const list = await listObserveSessions(ctx)
  assert.equal(list.source, 'sessionQuery.listSessions+readTitleSnapshots')
  assert.equal(list.degraded, true)
  assert.deepEqual(list.sessions.map((s) => [s.sessionId, s.title, s.kind, s.running]), [
    ['q-2', 'T-q-2', 'main', false],
    ['q-1', 'T-q-1', 'subagent', true],
  ])
  assert.ok(list.warnings.length >= 2)

  const agentsOnly = await listObserveSessions({ get: (name) => name === 'agents' ? {
    list: () => [{ id: 'live-1', session: { header: { cwd: '/a', agentPreset: 'standard' } } }],
  } : undefined })
  assert.equal(agentsOnly.source, 'agents.list')
  assert.equal(agentsOnly.degraded, true)
  assert.deepEqual(agentsOnly.sessions, [{ sessionId: 'live-1', kind: 'main', running: true, cwd: '/a', agentPreset: 'standard' }])

  const none = await listObserveSessions({ get: () => undefined })
  assert.equal(none.source, 'none')
  assert.equal(none.degraded, true)
  assert.deepEqual(none.sessions, [])
})

function routeFixture(services = {}) {
  const home = makeHome('cdx-observe-test-')
  const route = makeRoute({
    services: {
      sessionQuery: {
        readSession: async (id) => {
          if (id === 'missing-session') {
            const err = new Error(`session "${id}" not found`)
            err.code = 'SESSION_QUERY_SESSION_NOT_FOUND'
            throw err
          }
          return {
            session: { id, createdAt: 1, agentPreset: 'standard' },
            inheritedEventCount: 0,
            events: [sys([{ name: 'a', order: 1, state: 'active', contentIndex: 0 }], ['正文'])],
          }
        },
      },
      mcpManager: { list: () => [{ name: 'gitnexus', status: { state: 'connected', toolCount: 5 } }] },
      ...services,
    },
  })
  return { home, route }
}

test('HTTP 路由：非所有者 403、非法 sessionId 400、找不到 404、所有者 200 且信封正确', async () => {
  const { home, route } = routeFixture()
  try {
    const anon = await callRoute(route, { method: 'GET', url: '/context-domains/api/observe/sessions', peer: { principal: { kind: 'share-viewer' } } })
    assert.equal(anon.status, 403)
    assert.equal(anon.payload.ok, false)
    assert.equal(anon.payload.error.code, 'agent-owner-required')

    const listOk = await callRoute(route, { method: 'GET', url: '/context-domains/api/observe/sessions', peer: OWNER })
    assert.equal(listOk.status, 200)
    assert.equal(listOk.payload.ok, true)
    assert.equal(listOk.payload.value.degraded, true, '无 sessionController 与 agents 时清单降级并在页面说明')
    assert.ok(Array.isArray(listOk.payload.value.warnings))

    for (const bad of ['bad/id', '', 'a'.repeat(161), 'a b']) {
      const r = await callRoute(route, { method: 'GET', url: `/context-domains/api/observe/session?sessionId=${encodeURIComponent(bad)}`, peer: OWNER })
      assert.equal(r.status, 400, bad)
      assert.equal(r.payload.error.code, 'bad-request')
    }
    const noParam = await callRoute(route, { method: 'GET', url: '/context-domains/api/observe/session', peer: OWNER })
    assert.equal(noParam.status, 400)

    const notFound = await callRoute(route, { method: 'GET', url: '/context-domains/api/observe/session?sessionId=missing-session', peer: OWNER })
    assert.equal(notFound.status, 404)
    assert.equal(notFound.payload.error.code, 'not-found')

    const okRes = await callRoute(route, { method: 'GET', url: '/context-domains/api/observe/session?sessionId=good_1-x', peer: OWNER })
    assert.equal(okRes.status, 200)
    assert.equal(okRes.payload.ok, true)
    assert.equal(okRes.payload.value.session.sessionId, 'good_1-x')
    assert.equal(okRes.payload.value.systemPrompt.items[0].text, '正文')

    // 直接在 handler 层也校验 isAgentOwner（不依赖 router 外层分发）。
    const handlers = createObserveHandlers({ get: () => undefined })
    const res = { headersSent: false, statusCode: 0, writeHead(s) { this.statusCode = s; this.headersSent = true }, end() {} }
    await handlers['GET /observe/sessions']({ method: 'GET' }, res, new URL('http://x/context-domains/api/observe/sessions'), {}, { id: 'not-owner' })
    assert.equal(res.statusCode, 403)
  } finally {
    home.restore()
  }
})


test('Y2 冷会话缺 sessionListMetadata 时 blank=false 不轻信：核实无轮次不列、有轮次列出', async () => {
  const ctx = {
    get(name) {
      if (name === 'sessionController') return {
        list: async () => ({ items: [
          { sessionId: 'cold-blank', blank: false, running: false, updatedAt: 100, projections: { values: {} } },
          { sessionId: 'cold-turns', blank: false, running: false, updatedAt: 90, projections: { values: {} } },
          { sessionId: 'meta-blank-false', blank: false, running: false, updatedAt: 80, projections: { values: { sessionListMetadata: { blank: false, lastPromptAt: 1 }, title: '有元数据' } } },
        ] }),
      }
      if (name === 'sessionQuery') return {
        readSession: async (id) => ({ session: { id }, inheritedEventCount: 0, events: id === 'cold-blank' ? [{ type: 'permission/preset' }, { type: 'session/end-seed' }] : [{ type: 'turn/start' }] }),
        readTitleSnapshots: async () => [],
      }
      return undefined
    },
  }
  const list = await listObserveSessions(ctx)
  assert.equal(list.source, 'sessionController.list')
  assert.equal(list.degraded, false)
  assert.deepEqual(list.sessions.map((s) => [s.sessionId, s.title]), [
    ['cold-turns', undefined],
    ['meta-blank-false', '有元数据'],
  ])
  assert.ok(!list.sessions.some((s) => s.sessionId === 'cold-blank'))
  assert.ok(list.sessions.every((s) => s.blankUnverified !== true))

  // 运行中的空白会话即便缺元数据未核实也保留。
  const withRunning = await listObserveSessions({
    get(name) {
      if (name === 'sessionController') return { list: async () => ({ items: [
        { sessionId: 'live-blank', blank: true, running: true, updatedAt: 200 },
      ] }) }
      return undefined
    },
  })
  assert.deepEqual(withRunning.sessions.map((s) => s.sessionId), ['live-blank'])
})

test('Y2/N1 预算耗尽标未核实并按新措辞警告；后续带预算刷新经缓存收敛且免重读', async () => {
  let readCalls = 0
  const items = Array.from({ length: 45 }, (_, i) => ({
    sessionId: `cold-${String(i).padStart(2, '0')}`,
    blank: false,
    running: false,
    updatedAt: 10000 - i,
    projections: { values: { title: `T${i}` } },
  }))
  const ctx = {
    get(name) {
      if (name === 'sessionController') return { list: async () => ({ items }) }
      if (name === 'sessionQuery') return {
        readSession: async (id) => {
          readCalls += 1
          return { session: { id }, inheritedEventCount: 0, events: [{ type: 'turn/start' }] }
        },
      }
      return undefined
    },
  }
  const { BlankVerificationCache } = await import('../src/host/observe/blank-check.ts')
  const cache = new BlankVerificationCache()
  // 预算为 0：一次也不读、立即返回，全部 45 个标未核实，warnings 数字准确。
  const zero = await listObserveSessions(ctx, undefined, { cache, budgetMs: 0 })
  assert.equal(readCalls, 0)
  assert.equal(zero.sessions.length, 45)
  assert.ok(zero.sessions.every((s) => s.blankUnverified === true))
  assert.ok(zero.warnings.includes('缺空白元数据的会话共 45 个，本次已核实 0 个，还有 45 个未核实，照常列出。'))

  // 给正常预算：本例 mock 立即返回，本次把剩余 45 个全部核实并写入缓存。
  const second = await listObserveSessions(ctx, undefined, { cache, budgetMs: 400 })
  assert.equal(readCalls, 45)
  assert.ok(second.sessions.every((s) => s.blankUnverified !== true))
  assert.ok(!second.warnings.some((w) => w.includes('未核实')))

  // 第三次请求：全部命中缓存，0 次新读取。
  const third = await listObserveSessions(ctx, undefined, { cache, budgetMs: 400 })
  assert.equal(readCalls, 45)
  assert.equal(third.sessions.length, 45)
})
test('J6-3 详情回退：sessionQuery.readSession 抛非 404 错误时回退 agents.get().session.readEvents 成功', async () => {
  const events = [
    sys([{ name: 'fallback:sec', order: 1, state: 'active', contentIndex: 0 }], ['fallback body'], 5),
    header('initial', [{ name: 'read', description: 'r', parameters: {} }], 6),
  ]
  let readEventsCalled = false
  const ctx = {
    get(name) {
      if (name === 'sessionQuery') return {
        readSession: async () => { const err = new Error('permission denied reading corpus'); err.code = 'CORRUPT'; throw err },
      }
      if (name === 'agents') return {
        get: (id) => id === 'live-fallback-1' ? { id, session: {
          header: { id, origin: 'side', parentSession: 'parent-x' },
          inheritedEventCount: 3,
          readEvents: () => { readEventsCalled = true; return Promise.resolve(events) },
        } } : undefined,
      }
      return undefined
    },
  }
  const result = await readObserveSession(ctx, 'live-fallback-1')
  assert.equal(result.found, true)
  assert.equal(readEventsCalled, true)
  assert.equal(result.detail.readSource, 'agents.get.session.readEvents')
  assert.equal(result.detail.session.kind, 'side')
  assert.equal(result.detail.inheritedEventCount, 3)
  assert.equal(result.detail.systemPrompt.items[0].text, 'fallback body')
  assert.ok(result.detail.readWarnings.some((w) => w.includes('sessionQuery.readSession 读取失败')))
})

test('会话清单标题补读：sessionController.list 冷缓存缺 projections.title 时用 readTitleSnapshots 补齐', async () => {
  const ctx = {
    get(name) {
      if (name === 'sessionController') return {
        list: async () => ({ items: [
          { sessionId: 'no-title-1', blank: false, running: false, updatedAt: 10, projections: { values: {} } },
          { sessionId: 'has-title', blank: false, running: false, updatedAt: 20, projections: { values: { title: '已有标题' } } },
        ] }),
      }
      if (name === 'sessionQuery') return {
        readTitleSnapshots: async (ids) => {
          assert.deepEqual(ids, ['no-title-1'], '只补缺标题的会话')
          return [{ sessionId: 'no-title-1', status: 'fulfilled', value: { session: {}, title: { title: '补读标题' } } }]
        },
      }
      return undefined
    },
  }
  const list = await listObserveSessions(ctx)
  assert.equal(list.source, 'sessionController.list')
  assert.equal(list.degraded, false)
  assert.deepEqual(list.sessions.map((s) => [s.sessionId, s.title]), [['has-title', '已有标题'], ['no-title-1', '补读标题']])
})
