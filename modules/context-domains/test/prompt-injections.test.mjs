// 「提示词注入」观测：从运行中会话的已提交事件里取系统提示词段落与请求前置消息。
// 只读、不组装；读不到就说读不到（complete=false），不用配置推断冒充模型收到的正文。

import assert from 'node:assert/strict'
import test from 'node:test'
import { readPromptInjections } from '../src/host/agents/prompt-injections.ts'
import { createAgentHandlers } from '../src/host/http/agents.ts'

function agent(id, presetId, events, { parent, scope } = {}) {
  return {
    id,
    ctx: scope ?? { id, presetId },
    session: {
      header: { ...(parent === undefined ? {} : { parentSession: parent }), agentPreset: presetId },
      readEvents: () => events,
    },
  }
}

function ctxWith(agents) {
  const presets = new Map(agents.map((row) => [row.ctx, row.session.header.agentPreset]))
  return {
    get(name) {
      if (name === 'agents') return { list: () => agents }
      if (name === 'agentPresets') return { composedPreset: (scope) => presets.get(scope) ?? null }
      return undefined
    },
  }
}

const system = (sections, content, extra = {}) => ({
  type: 'system/message',
  time: 1000,
  data: { message: { content: content.map((text) => ({ type: 'text', text })), source: { kind: 'system-prompt', ...extra, sections } } },
})

const user = (source, content, time = 3000) => ({ type: 'user/message', time, data: { role: 'user', content, source } })

test('提示词注入读系统提示词段落与请求前置消息，最新注入覆盖旧的', async () => {
  const events = [
    system([
      { name: 'tool:read', order: 1100, state: 'active', contentIndex: 0 },
      { name: 'horon:memory-policy', order: 1800, state: 'active', contentIndex: 1 },
    ], ['read instructions', 'Horon policy v1']),
    // 同段落的后一次提交只带变化的那一段，正文替换掉旧值。
    system([{ name: 'horon:memory-policy', order: 1800, state: 'active', contentIndex: 0 }], ['Horon policy v2']),
    user({ kind: 'skill-catalog', entries: [] }, [{ type: 'text', text: 'old catalog' }]),
    user({ kind: 'skill-catalog', update: true }, [{ type: 'text', text: 'new catalog' }], 3001),
    // 用户消息与 agent 转述不是提示词注入。
    user({ kind: 'agent-message', senderSessionId: 'session-lead' }, [{ type: 'text', text: 'lead message' }], 3002),
    user({ kind: 'time-context', sections: [{ name: 'time-context', text: 'Time sampled' }] },
      [{ type: 'text', text: '<system-reminder>\nTime sampled\n</system-reminder>' }], 3003),
    user({ kind: 'runtime-context', sections: [
      { name: 'working-directory:current', text: 'Current working directory: "/private/project"' },
      { name: 'sandbox:policy', text: 'sandbox rules' },
    ] }, [{ type: 'text', text: 'runtime context' }], 3004),
    user({ kind: 'horon', form: 'notice', summary: 'ready' }, [], 3005),
  ]
  const value = await readPromptInjections(ctxWith([
    agent('session-child', 'standard', [], { parent: 'session-main' }),
    agent('session-main', 'standard', events),
    agent('session-other', 'chat', [system([], [])]),
  ]), { presetId: 'standard' })

  assert.equal(value.presetId, 'standard')
  assert.equal(value.sessionId, 'session-main')
  assert.equal(value.complete, true)
  assert.deepEqual(value.sessions, [
    { sessionId: 'session-main', parentSessionId: null, main: true },
    { sessionId: 'session-child', parentSessionId: 'session-main', main: false },
  ])
  assert.deepEqual(value.sections.map(({ name, state, source }) => [name, state, source]), [
    ['tool:read', 'active', '@deepseek-ai/dsh-tools'],
    ['horon:memory-policy', 'active', 'dsh-harness/memory'],
  ])
  assert.equal(value.sections[1].text, 'Horon policy v2')
  assert.equal(value.sections[1].order, 1800)
  assert.deepEqual(value.messages.map(({ name }) => name), [
    'horon', 'sandbox:policy', 'skill-catalog', 'time-context', 'working-directory:current',
  ])
  assert.equal(value.messages.find(({ name }) => name === 'skill-catalog').text, 'new catalog')
  assert.equal(value.messages.find(({ name }) => name === 'skill-catalog').origin, 'skill-catalog')
  assert.equal(value.messages.find(({ name }) => name === 'time-context').text, 'Time sampled')
  assert.equal(value.messages.find(({ name }) => name === 'horon').state, 'empty')
  assert.equal(value.messages.find(({ name }) => name === 'time-context').source, '@deepseek-ai/dsh-time-context')
  // 时间取会话事件里的最新时间，不取服务器当前时间。
  assert.equal(value.observedAt, new Date(3005).toISOString())
})

test('整段替换（reset）丢掉更早的段落，退役段落如实标注', async () => {
  const value = await readPromptInjections(ctxWith([
    agent('session-main', 'standard', [
      system([{ name: 'persona:prefix', order: 100, state: 'active', contentIndex: 0 }], ['old persona']),
      system([{ name: 'persona:prefix', order: 100, state: 'active', contentIndex: 0 }], ['new persona'], { reset: true }),
      system([{ name: 'tool:grep', order: 1500, state: 'retired' }], []),
    ]),
  ]), { presetId: 'standard' })
  assert.deepEqual(value.sections.map(({ name, state, text }) => [name, state, text]), [
    ['persona:prefix', 'active', 'new persona'],
    ['tool:grep', 'retired', ''],
  ])
  assert.match(value.sections[1].detail, /退役/)
})

test('指定会话、会话不存在与没有运行会话各自给出准确结论', async () => {
  const child = await readPromptInjections(ctxWith([
    agent('session-main', 'standard', [system([{ name: 'tool:read', order: 1100, state: 'active', contentIndex: 0 }], ['read'])], { scope: { id: 'a' } }),
    // 子会话不注入主会话的 Horon 策略：段落存在但正文为空。
    agent('session-child', 'standard', [system([{ name: 'horon:memory-policy', order: 1800, state: 'active', contentIndex: 0 }], [''])],
      { parent: 'session-main', scope: { id: 'b' } }),
  ]), { presetId: 'standard', sessionId: 'session-child' })
  assert.equal(child.sessionId, 'session-child')
  assert.equal(child.sections[0].state, 'empty')

  const missing = await readPromptInjections(ctxWith([agent('session-main', 'standard', [])]), { presetId: 'standard', sessionId: 'session-gone' })
  assert.equal(missing.sessionId, undefined)
  assert.equal(missing.complete, false)
  assert.deepEqual(missing.sections, [])

  const none = await readPromptInjections(ctxWith([]), { presetId: 'standard' })
  assert.equal(none.sessionId, undefined)
  assert.equal(none.complete, false)
  assert.match(none.observedAt, /^\d{4}-/)
  assert.deepEqual(none.sessions, [])
  assert.ok(Array.isArray(none.staticSources))
})

test('静态来源按目标 Preset 与宿主插件区分，不需要会话或装配', async () => {
  const row = (name, enabled = true) => ({ moduleName: `@deepseek-ai/dsh-${name}`, enabled })
  let assembled = false
  const services = {
    systemPrompt: { assemble() { assembled = true } },
    agents: { list: () => [] },
    agentPresets: { compositionInventory: async () => [
      { id: 'other', rows: [row('persona')] },
      { id: 'standard', rows: [row('time-context'), row('tool-skill', 'conditional'), row('agent-instructions', false)] },
    ] },
    pluginManager: { listPlugins: async () => [{ entryId: 'harness-memory', enabled: true }] },
  }
  const ctx = { get: name => services[name] }
  const value = await readPromptInjections(ctx, { presetId: 'standard' })
  assert.deepEqual(Object.fromEntries(value.staticSources.map(item => [item.source, item.status])), {
    'time-context': 'configured', 'skill-catalog': 'possible', 'skill-invocation': 'possible', horon: 'possible',
  })
  assert.equal(value.complete, false)
  assert.deepEqual(value.messages, [])
  services.pluginManager.listPlugins = async () => [{ entryId: 'harness-memory', enabled: false }]
  const custom = await readPromptInjections(ctx, { presetId: 'other' }, {
    persona: { prefix: '主要指令', suffix: '' }, context: { optionalRuntime: false },
  })
  assert.deepEqual(custom.staticSources.map(item => item.source), ['persona:prefix', 'persona:suffix'])
  assert.equal(custom.staticSources[0].template, '主要指令')
  assert.equal(assembled, false)
})

test('正文超过 16 KiB 只截断展示，字节数仍是原文大小', async () => {
  const text = 'x'.repeat(20 * 1024)
  const value = await readPromptInjections(ctxWith([
    agent('session-main', 'standard', [user({ kind: 'skill-catalog' }, [{ type: 'text', text }])]),
  ]), { presetId: 'standard' })
  const part = value.messages[0]
  assert.equal(part.truncated, true)
  assert.equal(part.bytes, 20 * 1024)
  assert.equal(part.text.length, 16 * 1024)
})

test('会话事件读不出来时如实降级，不抛错', async () => {
  const broken = { id: 'session-main', ctx: {}, session: { header: { agentPreset: 'standard' }, readEvents() { throw new Error('private path') } } }
  const value = await readPromptInjections(ctxWith([broken]), { presetId: 'standard' })
  assert.equal(value.sessionId, 'session-main')
  assert.equal(value.complete, false)
  assert.doesNotMatch(JSON.stringify(value), /private path/)
})

test('HTTP 路由只给所有者，并校验参数', async () => {
  const calls = []
  const get = createAgentHandlers({}, { prompts(input) { calls.push(input); return { presetId: input.presetId, observedAt: '', complete: true, sessions: [], sections: [], messages: [] } } })['GET /agents/prompts']
  const response = () => ({
    status: 200, body: null,
    writeHead(status) { this.status = status },
    end(body) { this.body = JSON.parse(body) },
  })
  const owner = { principal: { kind: 'owner' } }
  const req = { method: 'GET', headers: {} }
  const allowed = response()
  await get(req, allowed, new URL('http://localhost/context-domains/api/agents/prompts?presetId=standard&sessionId=session-main'), {}, owner)
  assert.equal(allowed.status, 200)
  assert.deepEqual(calls, [{ presetId: 'standard', sessionId: 'session-main' }])

  const denied = response()
  await get(req, denied, new URL('http://localhost/context-domains/api/agents/prompts?presetId=standard'), {}, { principal: { kind: 'share-viewer' } })
  assert.equal(denied.status, 403)
  assert.equal(calls.length, 1)

  const invalid = response()
  await get(req, invalid, new URL('http://localhost/context-domains/api/agents/prompts'), {}, owner)
  assert.equal(invalid.status, 400)
  assert.equal(invalid.body.error.code, 'bad-request')
})

test('宿主 0.4 的 readEvents 返回 Promise，同样能读到段落与注入', async () => {
  const events = [
    system([{ name: 'horon:memory-policy', order: 1800, state: 'active', contentIndex: 0 }], ['Horon policy']),
    user({ kind: 'skill-catalog' }, [{ type: 'text', text: 'catalog' }]),
  ]
  const asyncAgent = {
    id: 'session-04', ctx: {}, session: {
      header: { agentPreset: 'standard' }, inheritedEventCount: 0,
      readEvents: async (from) => { assert.equal(from, 0); return events },
    },
  }
  const value = await readPromptInjections(ctxWith([asyncAgent]), { presetId: 'standard' })
  assert.equal(value.complete, true)
  assert.equal(value.sections[0].name, 'horon:memory-policy')
  assert.equal(value.messages[0].name, 'skill-catalog')

  const rejecting = {
    id: 'session-04', ctx: {}, session: { header: { agentPreset: 'standard' }, readEvents: async () => { throw new Error('read failed') } },
  }
  const degraded = await readPromptInjections(ctxWith([rejecting]), { presetId: 'standard' })
  assert.equal(degraded.complete, false)
  assert.deepEqual(degraded.sections, [])
})
