// 自定义 Preset 绑定工作区：定义校验/存储/重启恢复、宿主诊断与「工作区默认」联动自动切换。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { createStore } from '../src/host/store.ts'
import { prepareAgentService } from '../src/host/agents/service.ts'
import { createPresetMasker } from '../src/host/preset-hide.ts'
import { validateAgentDefinition } from '../src/shared/agents/validation.ts'
import { packageFixture, temporary } from './_agents-host.mjs'

const draft = (overrides = {}) => ({
  id: 'writer', name: '写作助手', description: '项目写作', usage: ['primary'],
  persona: { prefix: '认真写作。', suffix: '' }, model: { mode: 'inherit' },
  context: { instructions: false, time: false, optionalRuntime: true },
  tools: [], skills: { mode: 'off' }, delegation: { mode: 'off' }, ...overrides,
})

const WORKSPACES = [
  { id: 'ws-1', title: '仓库一', defaultEnvironmentId: 'env-1', sessionIds: [] },
  { id: 'ws-2', title: '仓库二', defaultEnvironmentId: 'env-2', sessionIds: [] },
]
const DIRS = { 'env-1': '/work/one', 'env-2': '/work/two' }

test('workspaceIds 校验：排序去重规则、空列表省略、仅主会话可用、非法 ID 拒绝', () => {
  const ok = validateAgentDefinition(draft({ workspaceIds: ['ws-2', 'ws-1'] }))
  assert.deepEqual(ok.diagnostics, [])
  assert.deepEqual(ok.definition.workspaceIds, ['ws-1', 'ws-2'])

  const empty = validateAgentDefinition(draft({ workspaceIds: [] }))
  assert.deepEqual(empty.diagnostics, [])
  assert.equal('workspaceIds' in empty.definition, false)

  const child = validateAgentDefinition(draft({ usage: ['child'], workspaceIds: ['ws-1'] }))
  assert.equal(child.diagnostics.some((item) => item.path === 'workspaceIds' && item.severity === 'error'), true)

  for (const bad of [['bad id'], ['ws-1', 'ws-1'], 'ws-1', Array.from({ length: 65 }, (_, i) => `ws-${i}`)]) {
    const result = validateAgentDefinition(draft({ workspaceIds: bad }))
    assert.equal(result.definition, null, JSON.stringify(bad))
    assert.equal(result.diagnostics.some((item) => item.path === 'workspaceIds'), true)
  }
})

async function live(t, { withWorkspaceRegistry = true } = {}) {
  const dir = await temporary(t)
  await packageFixture(dir, '0.4.0-rc.1')
  const stateFile = join(dir, 'state.json')
  await (await import('node:fs/promises')).writeFile(stateFile, JSON.stringify({ version: 8, workspacePresets: {} }))
  const state = createStore({ file: stateFile })
  await state.load()

  const events = new Map()
  const agents = new Map()
  const selectCalls = []
  const listeners = new Map()
  const disposers = []
  const emit = (name, ...args) => {
    for (const cb of events.get(name) ?? []) cb(...args)
  }
  let currentPresetId = 'standard'
  const defs = new Map()
  const services = {
    profileContext: { installAnchor: join(dir, 'anchor.js'), name: 'web' },
    workspaceRegistry: withWorkspaceRegistry ? {
      list: () => WORKSPACES,
      get: (id) => WORKSPACES.find((ws) => ws.id === id),
      environments: { mainDirectory: (id) => DIRS[id] ?? (() => { throw new Error('no env') })() },
    } : undefined,
    agentPresets: {
      async register(preset) {
        defs.set(preset.id, preset)
        return async () => { defs.delete(preset.id) }
      },
      async list() {
        return [{ id: 'standard', name: '标准模式' }, ...[...defs.keys()].map((id) => ({ id, name: id }))]
      },
      async resolve(id) { return { id: id ?? 'standard' } },
      async compositionInventory() { return [] },
      composedPreset: () => null,
      presetForSession: () => currentPresetId,
      async select(agent, presetId) {
        selectCalls.push({ sessionId: agent.id, presetId })
        currentPresetId = presetId
        emit('agent-preset/selected', agent.id, presetId)
        return presetId
      },
    },
    agents: {
      get: (id) => agents.get(id),
      list: () => [...agents.values()],
      turnBoundaryOf: () => ({ openTurnStartSeq: null, lastTurn: 0 }),
    },
  }
  const ctx = {
    get: (name) => services[name],
    logger: { warn() {}, info() {} },
    on(name, cb) { events.set(name, [...(events.get(name) ?? []), cb]); listeners.set(name, true) },
    effect(init) { const dispose = init(); disposers.push(dispose); return dispose },
  }
  const prepared = prepareAgentService(ctx, state, join(dir, 'agents.json'))
  const service = prepared.start(createPresetMasker({ ctx, store: state, managedKeep: prepared.managedKeep }))
  t.after(() => { for (const dispose of disposers) if (typeof dispose === 'function') dispose() })
  const flush = async () => { for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve)) }
  const created = (id, cwd) => {
    const agent = { id, session: { header: { cwd, agentPreset: 'standard' } } }
    agents.set(id, agent)
    emit('agent/created', { agent })
  }
  return { dir, state, service, selectCalls, created, flush }
}

test('绑定保存/恢复/list 摘要/失效工作区警告；设为默认后空白会话自动切到自定义 Preset', async (t) => {
  const fixture = await live(t)
  const saved = await fixture.service.save(draft({ workspaceIds: ['ws-2', 'ws-1'] }), 0, 'human')
  assert.equal(saved.status, 'ready')
  assert.deepEqual(saved.definition.workspaceIds, ['ws-1', 'ws-2'])
  assert.deepEqual((await fixture.service.detail('writer')).definition.workspaceIds, ['ws-1', 'ws-2'])
  assert.deepEqual((await fixture.service.list())[0].workspaceIds, ['ws-1', 'ws-2'])

  const onDisk = JSON.parse(await readFile(join(fixture.dir, 'agents.json'), 'utf8'))
  assert.deepEqual(onDisk.profiles.web.entries[0].definition.workspaceIds, ['ws-1', 'ws-2'])

  // 失效工作区只给 warning，不阻塞保存其它修改
  const missing = await fixture.service.save(draft({ workspaceIds: ['ws-gone'] }), saved.revision, 'human')
  assert.equal(missing.status, 'ready')
  assert.equal(missing.diagnostics.some((item) => item.path === 'workspaceIds' && item.code === 'workspace-missing' && item.severity === 'warning'), true)

  // 恢复为有效绑定并设为工作区默认
  await fixture.service.save(draft({ workspaceIds: ['ws-1'] }), missing.revision, 'human')
  assert.deepEqual(await fixture.service.setWorkspacePreset('ws-1', 'hc-writer'), { workspaceId: 'ws-1', presetId: 'hc-writer' })
  const described = await fixture.service.workspaces()
  assert.equal(described.defaults['ws-1'], 'hc-writer')
  assert.equal(described.presets.find((item) => item.presetId === 'hc-writer')?.group, 'custom')

  fixture.created('s-bound', '/work/one')
  fixture.created('s-other', '/work/two')
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls, [{ sessionId: 's-bound', presetId: 'hc-writer' }])
})

test('工作区服务缺失时绑定警告降级；清空 workspaceIds 后字段移除', async (t) => {
  const fixture = await live(t, { withWorkspaceRegistry: false })
  const saved = await fixture.service.save(draft({ workspaceIds: ['ws-1'] }), 0, 'human')
  assert.equal(saved.diagnostics.some((item) => item.code === 'workspace-list-unavailable' && item.severity === 'warning'), true)
  const cleared = await fixture.service.save(draft({ workspaceIds: [] }), saved.revision, 'human')
  assert.equal('workspaceIds' in cleared.definition, false)
  assert.equal('workspaceIds' in (await fixture.service.list())[0], false)
})
