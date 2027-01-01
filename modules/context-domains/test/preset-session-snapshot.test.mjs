import assert from 'node:assert/strict'
import test from 'node:test'
import { AgentError } from '../src/host/agents/errors.ts'
import { createAgentHandlers } from '../src/host/http/agents.ts'
import { readPresetSessionSnapshot } from '../src/host/agents/session-snapshot.ts'

let seq = 0
const ev = (type, time, data) => ({ type, seq: ++seq, time, data })

function makeSessionEvents({ initial = 'standard', selected, requestTimes = [], toolsPerRequest = 2, skillNames = ['alpha', 'beta'] }) {
  const events = []
  if (selected !== undefined) events.push(ev('agent-preset/selected', requestTimes[0] ?? 1, { agentPreset: selected }))
  for (let turn = 0; turn < requestTimes.length; turn += 1) {
    const t = requestTimes[turn]
    if (turn === 0) {
      events.push(ev('system/message', t - 5, {
        message: {
          role: 'system', content: [{ type: 'text', text: 'Persona body' }, { type: 'text', text: 'Horon policy' }],
          source: { kind: 'system-prompt', reset: true, sections: [
            { name: 'persona:prefix', contentIndex: 0, order: 100 },
            { name: 'horon:memory-policy', contentIndex: 1, order: 200 },
          ] },
        },
      }))
      events.push(ev('user/message', t - 4, {
        message: { role: 'user', content: [{ type: 'text', text: 'skills' }], source: { kind: 'skill-catalog', entries: skillNames.map((name) => ({ name, description: `${name} desc` })) } },
      }))
      events.push(ev('user/message', t - 3, { message: { role: 'user', content: [{ type: 'text', text: 'time1' }], source: { kind: 'time-context' } } }))
      events.push(ev('turn/start', t - 2, {}))
    } else {
      events.push(ev('user/message', t - 1, { message: { role: 'user', content: [{ type: 'text', text: 'time2' }], source: { kind: 'time-context' } } }))
    }
    const names = Array.from({ length: toolsPerRequest }, (_, i) => `tool_${i}`)
    events.push(ev('request/header', t, { header: { config: { provider: 'self', model: 'deepseek/deepseek-v4.1-flash' }, tools: names.map((name) => ({ name, description: `${name} desc`, parameters: { type: 'object' } })) }, reason: 'step' }))
  }
  return events
}

function makeFixture() {
  seq = 0
  const tools37 = [
    'agent_config', 'apply_patch', 'ask_user_question', 'bash', 'cordis_inspect', 'create_goal', 'design_library',
    'edit', 'get_goal', 'glob', 'grep', 'harness_diagnostics', 'horon', 'job_kill', 'job_list', 'job_output', 'list_agents',
    'list_subagent_models', 'plugin_manager', 'plugin_updater', 'present', 'preset_subagent', 'read', 'read_image',
    'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_view', 'send_message', 'skill', 'subagent',
    'subagent_fork', 'todo_write', 'update_goal', 'wait_agent', 'web_fetch', 'write',
  ]
  const skills13 = [
    'douyin-interact-bridge-skill', 'dsh-design', 'dsh-doc', 'dsh-upgrade-plugin', 'horon-cli', 'horon-memory',
    'horon-project', 'hv-analysis', 'imgurl', 'leader', 'neat-freak', 'project-owner', 'reverse-engineer-anything',
  ]
  const headers = {
    's-switched': { id: 's-switched', agentPreset: 'cordis', createdAt: 100, cwd: '/workspace/dsh-plugins' },
    's-older': { id: 's-older', agentPreset: 'standard', createdAt: 50, cwd: '/workspace/other' },
    's-blank-recent': { id: 's-blank-recent', agentPreset: 'standard', createdAt: 900, cwd: '/workspace/newer' },
    's-other-preset': { id: 's-other-preset', agentPreset: 'standard', createdAt: 800, cwd: '/workspace/chat' },
    's-no-request': { id: 's-no-request', agentPreset: 'minimal', createdAt: 10 },
  }
  const store = {
    's-switched': makeSessionEvents({
      initial: 'cordis', selected: 'standard', requestTimes: [3000],
      toolsPerRequest: 37, skillNames: skills13,
    }).map((e) => e.type === 'request/header'
      ? { ...e, data: { ...e.data, header: { ...e.data.header, tools: tools37.map((name) => ({ name, description: `${name} desc`, parameters: {} })) } } }
      : e),
    's-older': makeSessionEvents({ requestTimes: [1000, 1200], toolsPerRequest: 3 }),
    's-blank-recent': makeSessionEvents({ requestTimes: [] }),
    's-other-preset': makeSessionEvents({ requestTimes: [5000], toolsPerRequest: 9 }).map((e) =>
      e.type === 'system/message' ? e : e.type === 'agent-preset/selected' ? { ...e, data: { agentPreset: 'chat' } } : e),
    's-no-request': [],
  }
  // 让 s-other-preset 的 currentPreset 变成 chat（首轮前显式切换）
  store['s-other-preset'] = [
    { type: 'agent-preset/selected', seq: 1, time: 1, data: { agentPreset: 'chat' } },
    ...store['s-other-preset'],
  ]
  const controllerItems = [
    { sessionId: 's-blank-recent', updatedAt: 9000, running: false, projections: { values: { agentPreset: 'standard', title: '空白但更新更近' } } },
    { sessionId: 's-other-preset', updatedAt: 8000, running: true, projections: { values: { agentPreset: 'chat' } } },
    { sessionId: 's-switched', updatedAt: 3000, running: true, cwd: '/workspace/dsh-plugins', projections: { values: { agentPreset: 'standard', title: '切换后的标准会话' } } },
    { sessionId: 's-older', updatedAt: 1000, running: false, projections: { values: { agentPreset: 'standard' } } },
  ]
  const state = { assembleCalls: 0, acquireScopeCalls: 0, readIds: [] }
  const ctx = {
    get(name) {
      if (name === 'sessionController') return { async list() { return controllerItems } }
      if (name === 'sessionQuery') return {
        async readSession(id) {
          state.readIds.push(id)
          if (!(id in store)) throw new Error(`session ${id} not found`)
          return { session: headers[id], events: store[id], inheritedEventCount: 0 }
        },
      }
      if (name === 'systemPrompt') return { async assemble() { state.assembleCalls += 1; throw new Error('forbidden') } }
      if (name === 'agentPresets') return { async acquireScope() { state.acquireScopeCalls += 1; throw new Error('forbidden') } }
      if (name === 'mcpManager') return { list() { return [{ name: 'desk', configured: true, status: { state: 'connected', toolCount: 1 } }] } }
      return undefined
    },
    on() {},
  }
  return { ctx, store, headers, controllerItems, state }
}

test('Preset 会话快照取 currentPreset 匹配且最近发过请求会话的真实折叠，不加载插件组装', async () => {
  const { ctx, state } = makeFixture()
  const snap = await readPresetSessionSnapshot(ctx, { presetId: 'standard' })
  assert.equal(state.assembleCalls, 0)
  assert.equal(state.acquireScopeCalls, 0)
  assert.ok(snap.session !== undefined)
  assert.equal(snap.session.sessionId, 's-switched')
  assert.equal(snap.session.presetId, 'standard')
  assert.equal(snap.session.initialPresetId, 'cordis')
  assert.equal(snap.session.title, '切换后的标准会话')
  assert.equal(snap.session.lastRequestAt, 3000)
  assert.deepEqual(snap.session.model, { provider: 'self', model: 'deepseek/deepseek-v4.1-flash' })
  assert.equal(snap.session.cwd, '/workspace/dsh-plugins')
  // 最近有活动但没发过请求的会话、以及当前已切到 chat 的会话都不进候选
  assert.ok(!snap.sessions.some((item) => item.sessionId === 's-blank-recent'))
  assert.ok(!snap.sessions.some((item) => item.sessionId === 's-other-preset'))
  assert.ok(snap.sessions.some((item) => item.sessionId === 's-older'))

  assert.equal(snap.detail.tools.items.length, 37)
  assert.ok(snap.detail.tools.items.some((tool) => tool.name === 'preset_subagent'))
  assert.ok(snap.detail.tools.items.some((tool) => tool.name === 'web_fetch'))
  assert.equal(snap.detail.skills.items.length, 13)
  assert.equal(snap.detail.systemPrompt.activeCount, 2)
  // 「查看组成」走同一个 foldSessionEvents：同样带上 userMessages，且这些注入消息不会重复计入。
  assert.equal(snap.detail.userMessages.complete, true)
  assert.deepEqual(snap.detail.userMessages.items, [], '只有注入消息的会话，用户消息分区为空')
  // 两轮会话的自动注入累计计数（time-context 两条不合并），证明没有用 kind 去重冒充当前条数
  const snapOlder = await readPresetSessionSnapshot(ctx, { presetId: 'standard', sessionId: 's-older' })
  assert.equal(snapOlder.session.sessionId, 's-older')
  assert.equal(snapOlder.detail.tools.items.length, 3)
  assert.equal(snapOlder.detail.injections.groupMessageCounts.context, 3)
  assert.equal(snapOlder.detail.injections.messages.filter((m) => m.kind === 'time-context').length, 2)
})

test('查看组成保留父子关系，用 origin 区分子会话、侧会话与普通分叉', async () => {
  const { ctx, headers } = makeFixture()
  headers['s-older'].parentSession = 's-switched'
  for (const [origin, kind] of [['subagent', 'subagent'], ['side', 'side'], [undefined, 'main']]) {
    headers['s-older'].origin = origin
    const snap = await readPresetSessionSnapshot(ctx, { presetId: 'standard', sessionId: 's-older' })
    const row = snap.sessions.find((s) => s.sessionId === 's-older')
    assert.equal(row.parentSessionId, 's-switched')
    assert.equal(row.kind, kind)
    assert.equal(row.main, kind === 'main')
    assert.equal(snap.session.main, row.main)
    assert.equal(snap.session.kind, kind)
  }
})

test('降级到 sessionQuery.listSessions 时，无投影也能把 header 初始预设不同的会话正确归到当前 Preset', async () => {
  const { ctx, store, headers } = makeFixture()
  const minimalCtx = {
    get(name) {
      if (name === 'sessionQuery') return {
        async listSessions() { return Object.values(headers).map((header) => ({ header })) },
        async readSession(id) { return { session: headers[id], events: store[id], inheritedEventCount: 0 } },
      }
      return undefined
    },
  }
  const snap = await readPresetSessionSnapshot(minimalCtx, { presetId: 'standard' })
  assert.equal(snap.session?.sessionId, 's-switched')
})

test('显式 sessionId 切换校验归属，不存在与不匹配给出对应错误码', async () => {
  const { ctx } = makeFixture()
  await assert.rejects(
    readPresetSessionSnapshot(ctx, { presetId: 'standard', sessionId: 's-other-preset' }),
    (error) => error.status === 400 && error.code === 'session-preset-mismatch',
  )
  await assert.rejects(
    readPresetSessionSnapshot(ctx, { presetId: 'standard', sessionId: 'missing-session' }),
    (error) => error.status === 404 && error.code === 'session-not-found',
  )
})

test('该 Preset 没有任何发出过请求的会话时如实返回未采集，HTTP 路由校验鉴权与参数', async () => {
  const { ctx } = makeFixture()
  const empty = await readPresetSessionSnapshot(ctx, { presetId: 'minimal' })
  assert.equal(empty.session, undefined)
  assert.equal(empty.detail, undefined)
  assert.equal(empty.complete, false)
  assert.ok(empty.reasons.length > 0)

  const calls = []
  const get = createAgentHandlers({}, {
    sessionSnapshot(input) {
      calls.push(input)
      if (input.sessionId === 's-other-preset') {
        throw new AgentError(400, 'session-preset-mismatch', '所选会话记录的当前 Preset 不是此 Preset。')
      }
      return { presetId: input.presetId, observedAt: '', complete: false, reasons: [], sessions: [] }
    },
  })['GET /agents/session-snapshot']
  const response = () => ({ status: 200, body: null, writeHead(s) { this.status = s }, end(b) { this.body = b ? JSON.parse(b) : null } })
  const owner = { principal: { kind: 'owner' } }
  const req = { method: 'GET', headers: {} }

  const okRes = response()
  await get(req, okRes, new URL('http://localhost/context-domains/api/agents/session-snapshot?presetId=standard&sessionId=s-older'), {}, owner)
  assert.equal(okRes.status, 200)
  assert.deepEqual(calls[0], { presetId: 'standard', sessionId: 's-older' })

  const denied = response()
  await get(req, denied, new URL('http://localhost/context-domains/api/agents/session-snapshot?presetId=standard'), {}, { principal: { kind: 'share-viewer' } })
  assert.equal(denied.status, 403)

  const invalidPreset = response()
  await get(req, invalidPreset, new URL('http://localhost/context-domains/api/agents/session-snapshot?presetId=bad%20id'), {}, owner)
  assert.equal(invalidPreset.status, 400)

  const mismatch = response()
  await get(req, mismatch, new URL('http://localhost/context-domains/api/agents/session-snapshot?presetId=standard&sessionId=s-other-preset'), {}, owner)
  assert.equal(mismatch.status, 400)
  assert.equal(mismatch.body.error.code, 'session-preset-mismatch')
})
