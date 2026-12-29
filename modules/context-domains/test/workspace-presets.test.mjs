// 工作区默认 Preset：状态字段与版本迁移、describe/set 校验与降级、HTTP 路由、
// 以及 agent/created、agent-preset/selected 事件里的自动切换规则。
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { createStore, emptyDocument, normalizeDocument } from '../src/host/store.ts'
import { createWorkspacePresets } from '../src/host/agents/workspace-presets.ts'
import { prepareAgentService } from '../src/host/agents/service.ts'
import { createPresetMasker } from '../src/host/preset-hide.ts'
import { createAgentHandlers } from '../src/host/http/agents.ts'
import { AgentError } from '../src/host/agents/errors.ts'

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ws-preset-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function writeJson(file, value) {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`)
}

function fakeState(initial = {}, { readOnly = false, failMutate } = {}) {
  let doc = { ...emptyDocument(), workspacePresets: { ...initial }, ...(readOnly ? { readOnly: true } : {}) }
  return {
    document: () => doc,
    async mutate(fn) {
      if (failMutate !== undefined) throw Object.assign(new Error('failed'), { code: failMutate })
      const next = { ...doc, workspacePresets: { ...doc.workspacePresets } }
      const result = await fn(next)
      doc = next
      return result
    },
  }
}

function subject(options = {}) {
  const logs = []
  const services = {}
  if (options.workspaceRegistry !== null) {
    const workspaces = options.workspaces ?? []
    services.workspaceRegistry = {
      list: () => {
        if (options.workspaceListError) throw new Error('workspace registry down')
        return workspaces
      },
      get: (id) => workspaces.find((ws) => ws.id === id),
      ...(options.environments === undefined ? {} : { environments: { mainDirectory: options.environments } }),
    }
  }
  if (options.agentPresets !== null) {
    services.agentPresets = {
      async list() {
        if (options.listError) throw new Error('preset list failed')
        return options.hostPresets ?? []
      },
      async resolve(id) {
        if (id !== undefined) return { id }
        if (options.globalDefault === undefined) throw new Error('no default')
        return { id: options.globalDefault }
      },
    }
  }
  const ctx = { get: (name) => services[name], logger: { warn: (...args) => logs.push(args.join(' ')) } }
  const agentStore = { async view() { return { entries: options.entries ?? [], pending: [] } } }
  const registry = { status: (id) => options.status?.(id) ?? 'unavailable' }
  const presets = createWorkspacePresets(ctx, options.state ?? fakeState(), {
    store: agentStore, profile: 'web', registry,
  })
  return { presets, logs }
}

async function liveFixture(t, options = {}) {
  const dir = await temporary(t)
  const stateFile = join(dir, 'state.json')
  await writeJson(stateFile, { version: 8, workspacePresets: options.workspacePresets ?? {} })
  const state = createStore({ file: stateFile })
  await state.load()
  const events = new Map()
  const logs = []
  const agents = new Map()
  const selectCalls = []
  const workspaces = options.workspaces ?? []
  const emit = (name, ...args) => {
    for (const listener of events.get(name) ?? []) listener(...args)
  }
  const globalDefault = options.globalDefault === undefined ? 'standard' : options.globalDefault
  const services = {
    profileContext: { installAnchor: join(dir, 'anchor.js'), name: 'web' },
    workspaceRegistry: {
      list: () => workspaces,
      get: (id) => workspaces.find((ws) => ws.id === id),
      environments: { mainDirectory: options.mainDirectory ?? (() => { throw new Error('no environment') }) },
    },
    agentPresets: {
      async register() { return async () => {} },
      async resolve(id) {
        if (id !== undefined) return { id }
        if (globalDefault === undefined) {
          throw Object.assign(new Error('no default'), { code: 'agent-preset/no-default' })
        }
        return { id: globalDefault }
      },
      async list() { return options.hostPresets ?? [] },
      async compositionInventory() { return [] },
      composedPreset: (agentCtx) => options.composedPreset?.(agentCtx) ?? null,
      presetForSession: options.presetForSession ?? (() => null),
      async select(agent, presetId) {
        selectCalls.push({ sessionId: agent.id, presetId })
        if (options.select) return options.select(agent, presetId, emit)
        emit('agent-preset/selected', agent.id, presetId)
        return presetId
      },
    },
    agents: {
      get: (id) => agents.get(id),
      list: () => [...agents.values()],
      ...(options.turnBoundaryOf === null
        ? {}
        : { turnBoundaryOf: options.turnBoundaryOf ?? (() => ({ openTurnStartSeq: null, lastTurn: 0 })) }),
    },
  }
  const disposers = []
  const ctx = {
    get: (name) => services[name],
    logger: { warn: (...args) => logs.push(args.join(' ')), info() {} },
    on(name, callback) { events.set(name, [...(events.get(name) ?? []), callback]) },
    effect(init) { const dispose = init(); disposers.push(dispose); return dispose },
  }
  const prepared = prepareAgentService(ctx, state, join(dir, 'agents.json'))
  const service = prepared.start(createPresetMasker({ ctx, store: state, managedKeep: prepared.managedKeep }))
  t.after(() => {
    for (const dispose of disposers) if (typeof dispose === 'function') dispose()
  })
  const addAgent = (id, header = {}, extra = {}) => {
    const agent = { id, session: { header, ...(extra.session ?? {}) }, ...(extra.agent ?? {}) }
    agents.set(id, agent)
    return agent
  }
  const created = (agent) => emit('agent/created', { agent })
  const selected = (sessionId, agentPreset) => emit('agent-preset/selected', sessionId, agentPreset)
  const flush = async () => {
    for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve))
  }
  return { dir, state, logs, selectCalls, addAgent, created, selected, emit, flush, service }
}

const projectWorkspaces = [{ id: 'ws1', title: '项目', defaultEnvironmentId: 'env1', sessionIds: [] }]
const projectDirectory = (id) => {
  if (id === 'env1') return '/work/proj'
  throw new Error('no environment')
}
const projectOptions = {
  workspacePresets: { ws1: 'hc-review-v1' },
  workspaces: projectWorkspaces,
  mainDirectory: projectDirectory,
}

test('state v8：workspacePresets 读写、v7 迁移写回 v8、高于 v8 只读', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ws-preset-store-'))
  try {
    const file = join(dir, 'state.json')
    await writeJson(file, {
      version: 7,
      workspacePresets: { ws1: 'standard', ws2: 'hc-review-v1', '': 'x', bad: 42, empty: '' },
    })
    const store = createStore({ file })
    const doc = await store.load()
    assert.equal(doc.version, 8)
    assert.equal(doc.readOnly, undefined)
    assert.deepEqual(doc.workspacePresets, { ws1: 'standard', ws2: 'hc-review-v1' })
    await store.mutate((next) => { next.workspacePresets.ws3 = 'standard' }, 'workspace-preset')
    const onDisk = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(onDisk.version, 8)
    assert.deepEqual(onDisk.workspacePresets, { ws1: 'standard', ws2: 'hc-review-v1', ws3: 'standard' })

    await writeJson(file, { version: 9, workspacePresets: { ws1: 'standard' } })
    const future = createStore({ file })
    const futureDoc = await future.load()
    assert.equal(futureDoc.readOnly, true)
    assert.equal(futureDoc.version, 8)
    assert.deepEqual(futureDoc.workspacePresets, { ws1: 'standard' })
    await assert.rejects(
      () => future.mutate((next) => { next.workspacePresets.ws2 = 'standard' }, 'workspace-preset'),
      { code: 'read-only' },
    )
    assert.equal(JSON.parse(await readFile(file, 'utf8')).version, 9)
    assert.equal(normalizeDocument({ version: 9 }).readOnly, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('describe：工作区顺序、目录缺失、defaults 过滤、system/custom 分组与 ready', async () => {
  const state = fakeState({ ws1: 'standard', ghost: 'hc-ghost-v1' })
  const { presets } = subject({
    state,
    workspaces: [
      { id: 'ws1', title: '项目一', defaultEnvironmentId: 'env-a' },
      { id: 'ws2', title: '项目二', defaultEnvironmentId: 'env-missing' },
    ],
    environments: (id) => {
      if (id === 'env-a') return '/work/a'
      throw new Error('no env')
    },
    hostPresets: [
      { id: 'standard', name: '标准模式' },
      { id: 'archify-projects', name: 'Archify' },
      { id: 'broken-one', broken: 'boom' },
      { id: 'hc-review-v1', name: 'Review old' },
      { id: 'hc-review-v2', name: 'Review current' },
      { id: 'hc-archived-v1', name: 'Archived' },
      { id: 'plain' },
    ],
    entries: [
      { id: 'review', draft: { name: ' Review ' }, activeVersion: 2, archived: false, versions: [{ presetId: 'hc-review-v1' }, { presetId: 'hc-review-v2' }] },
      { id: 'archived', draft: { name: 'Archived' }, activeVersion: 1, archived: true, versions: [{ presetId: 'hc-archived-v1' }] },
      { id: 'draft', draft: { name: 'Draft' }, activeVersion: null, archived: false, versions: [] },
    ],
    status: (id) => (id === 'hc-review-v2' ? 'ready' : 'broken'),
  })
  const result = await presets.describe()
  assert.equal(result.available, true)
  assert.equal(result.reason, undefined)
  assert.deepEqual(result.workspaces, [
    { workspaceId: 'ws1', title: '项目一', directory: '/work/a' },
    { workspaceId: 'ws2', title: '项目二' },
  ])
  assert.deepEqual(result.defaults, { ws1: 'standard' })
  assert.deepEqual(
    result.presets.map(({ presetId, name, group, ready }) => ({ presetId, name, group, ready })),
    [
      { presetId: 'standard', name: '标准模式', group: 'system', ready: true },
      { presetId: 'archify-projects', name: 'Archify', group: 'system', ready: true },
      { presetId: 'broken-one', name: 'broken-one', group: 'system', ready: false },
      { presetId: 'plain', name: 'plain', group: 'system', ready: true },
      { presetId: 'hc-review-v2', name: 'Review · v2', group: 'custom', ready: true },
    ],
  )
})

test('describe 降级：工作区服务或 Preset 清单不可读时给中文原因且 workspaces 为空', async () => {
  const noWorkspace = await subject({
    workspaceRegistry: null,
    hostPresets: [{ id: 'standard', name: '标准' }],
    entries: [],
  }).presets.describe()
  assert.equal(noWorkspace.available, false)
  assert.match(noWorkspace.reason, /工作区/)
  assert.deepEqual(noWorkspace.workspaces, [])
  assert.deepEqual(noWorkspace.defaults, {})
  assert.deepEqual(noWorkspace.presets.map((item) => item.presetId), ['standard'])

  const downRegistry = await subject({
    workspaceListError: true,
    hostPresets: [{ id: 'standard' }],
    entries: [],
  }).presets.describe()
  assert.equal(downRegistry.available, false)
  assert.match(downRegistry.reason, /工作区/)
  assert.deepEqual(downRegistry.workspaces, [])

  for (const options of [
    { agentPresets: null, workspaces: [{ id: 'ws1', title: '一' }], state: fakeState({ ws1: 'standard' }) },
    { listError: true, workspaces: [{ id: 'ws1', title: '一' }], state: fakeState({ ws1: 'standard' }) },
  ]) {
    const degraded = await subject({ ...options, entries: [] }).presets.describe()
    assert.equal(degraded.available, false)
    assert.match(degraded.reason, /Preset 清单/)
    assert.deepEqual(degraded.workspaces, [])
    assert.deepEqual(degraded.defaults, {})
  }
})

test('setWorkspacePreset：400/404/422/409/503 校验、写入与清除', async () => {
  const state = fakeState({ ws1: 'standard' })
  const options = {
    state,
    workspaces: [{ id: 'ws1', title: '一' }, { id: 'ws2', title: '二' }],
    hostPresets: [{ id: 'standard', name: '标准' }, { id: 'broken', broken: 'x' }],
    entries: [{ id: 'review', draft: { name: 'Review' }, activeVersion: 1, archived: false, versions: [{ presetId: 'hc-review-v1' }] }],
    status: () => 'ready',
  }
  const { presets } = subject(options)
  const isError = (status, code) => (error) => error instanceof AgentError && error.status === status && error.code === code
  await assert.rejects(() => presets.setWorkspacePreset('bad id', 'standard'), isError(400, 'bad-request'))
  await assert.rejects(() => presets.setWorkspacePreset('missing', 'standard'), isError(404, 'workspace-not-found'))
  await assert.rejects(() => presets.setWorkspacePreset('ws1', 'unknown'), isError(422, 'preset-unavailable'))
  await assert.rejects(() => presets.setWorkspacePreset('ws1', 'broken'), isError(422, 'preset-unavailable'))
  assert.deepEqual(await presets.setWorkspacePreset('ws1', 'hc-review-v1'), { workspaceId: 'ws1', presetId: 'hc-review-v1' })
  assert.deepEqual(state.document().workspacePresets, { ws1: 'hc-review-v1' })
  assert.deepEqual(await presets.setWorkspacePreset('ws1', ''), { workspaceId: 'ws1', presetId: null })
  assert.deepEqual(state.document().workspacePresets, {})
  await presets.setWorkspacePreset('ws1', 'standard')
  assert.deepEqual(await presets.setWorkspacePreset('ws1', null), { workspaceId: 'ws1', presetId: null })
  assert.deepEqual(state.document().workspacePresets, {})

  const readOnly = subject({ state: fakeState({}, { readOnly: true }), workspaces: [{ id: 'ws1' }], hostPresets: [], entries: [] })
  await assert.rejects(() => readOnly.presets.setWorkspacePreset('ws1', null), isError(409, 'read-only'))
  const lateReadOnly = subject({
    state: fakeState({}, { failMutate: 'read-only' }),
    workspaces: [{ id: 'ws1' }],
    hostPresets: [{ id: 'standard' }],
    entries: [],
  })
  await assert.rejects(() => lateReadOnly.presets.setWorkspacePreset('ws1', 'standard'), isError(409, 'read-only'))
  const noHost = subject({ workspaceRegistry: null, entries: [] })
  await assert.rejects(() => noHost.presets.setWorkspacePreset('ws1', null), isError(503, 'host-unavailable'))
})

test('HTTP：GET /agents/workspaces 与 POST /agents/workspace-preset 走 owner 与同源校验', async () => {
  const calls = []
  const service = {
    workspaces: async () => ({ available: true, workspaces: [], defaults: {}, presets: [] }),
    setWorkspacePreset: async (workspaceId, presetId) => {
      calls.push([workspaceId, presetId])
      if (workspaceId === 'missing') throw new AgentError(404, 'workspace-not-found', '找不到所选工作区。')
      return { workspaceId, presetId }
    },
  }
  const handlers = createAgentHandlers({}, service)
  const response = () => ({
    status: 200, body: null,
    writeHead(status) { this.status = status },
    end(body) { this.body = JSON.parse(body) },
  })
  const owner = { principal: { kind: 'owner' } }
  const getUrl = new URL('http://localhost/context-domains/api/agents/workspaces')
  const postUrl = new URL('http://localhost/context-domains/api/agents/workspace-preset')
  const get = handlers['GET /agents/workspaces']
  const post = handlers['POST /agents/workspace-preset']

  const denied = response()
  await get({ method: 'GET', headers: {} }, denied, getUrl, {}, { principal: { kind: 'share-viewer' } })
  assert.equal(denied.status, 403)
  const listed = response()
  await get({ method: 'GET', headers: {} }, listed, getUrl, {}, owner)
  assert.equal(listed.status, 200)
  assert.deepEqual(listed.body, { ok: true, value: { available: true, workspaces: [], defaults: {}, presets: [] } })

  const crossSite = response()
  await post({ method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }, crossSite, postUrl, { workspaceId: 'ws1', presetId: 'standard' }, owner)
  assert.equal(crossSite.status, 403)
  const saved = response()
  await post({ method: 'POST', headers: {} }, saved, postUrl, { workspaceId: 'ws1', presetId: 'standard' }, owner)
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.body, { ok: true, value: { workspaceId: 'ws1', presetId: 'standard' } })
  const cleared = response()
  await post({ method: 'POST', headers: {} }, cleared, postUrl, { workspaceId: 'ws1' }, owner)
  assert.equal(cleared.status, 200)
  assert.deepEqual(calls, [['ws1', 'standard'], ['ws1', null]])
  const badId = response()
  await post({ method: 'POST', headers: {} }, badId, postUrl, { workspaceId: 'bad id' }, owner)
  assert.equal(badId.status, 400)
  assert.equal(badId.body.error.code, 'bad-request')
  const missing = response()
  await post({ method: 'POST', headers: {} }, missing, postUrl, { workspaceId: 'missing' }, owner)
  assert.equal(missing.status, 404)
  assert.equal(missing.body.error.code, 'workspace-not-found')
})

test('AgentService 暴露 workspaces/setWorkspacePreset 并落盘', async (t) => {
  const fixture = await liveFixture(t, {
    workspacePresets: { ws1: 'standard' },
    workspaces: [{ id: 'ws1', title: '项目', defaultEnvironmentId: 'env1' }],
    mainDirectory: () => '/work/proj',
    hostPresets: [{ id: 'standard', name: '标准模式' }, { id: 'minimal', name: '精简' }],
  })
  const before = await fixture.service.workspaces()
  assert.equal(before.available, true)
  assert.deepEqual(before.workspaces, [{ workspaceId: 'ws1', title: '项目', directory: '/work/proj' }])
  assert.deepEqual(before.defaults, { ws1: 'standard' })
  assert.deepEqual(before.presets.map((item) => item.presetId), ['standard', 'minimal'])
  assert.deepEqual(await fixture.service.setWorkspacePreset('ws1', 'minimal'), { workspaceId: 'ws1', presetId: 'minimal' })
  const after = await fixture.service.workspaces()
  assert.deepEqual(after.defaults, { ws1: 'minimal' })
  const disk = JSON.parse(await readFile(join(fixture.dir, 'state.json'), 'utf8'))
  assert.equal(disk.version, 8)
  assert.deepEqual(disk.workspacePresets, { ws1: 'minimal' })
})

test('自动切换：新会话头为全局默认或无记录时切到工作区默认；再次选回全局默认会再切', async (t) => {
  const fixture = await liveFixture(t, projectOptions)
  fixture.created(fixture.addAgent('s1', { cwd: '/work/proj', agentPreset: 'standard' }))
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls, [{ sessionId: 's1', presetId: 'hc-review-v1' }])
  fixture.selected('s1', 'hc-review-v1')
  await fixture.flush()
  assert.equal(fixture.selectCalls.length, 1)
  // 首页再次复用空白会话时宿主会把它选回全局默认，仍要纠回工作区默认
  fixture.selected('s1', 'standard')
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls.at(-1), { sessionId: 's1', presetId: 'hc-review-v1' })
  fixture.created(fixture.addAgent('s2', { cwd: '/work/proj' }))
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls.map((call) => call.sessionId), ['s1', 's1', 's2'])
})

test('自动切换：全局默认来自宿主 resolve()，明确指定非默认 Preset 的会话不覆盖', async (t) => {
  const fixture = await liveFixture(t, { ...projectOptions, globalDefault: 'minimal' })
  fixture.created(fixture.addAgent('s1', { cwd: '/work/proj', agentPreset: 'minimal' }))
  fixture.created(fixture.addAgent('s2', { cwd: '/work/proj', agentPreset: 'standard' }))
  fixture.addAgent('s3', { cwd: '/work/proj' })
  fixture.selected('s3', 'minimal')
  fixture.addAgent('s4', { cwd: '/work/proj' })
  fixture.selected('s4', 'standard')
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls, [
    { sessionId: 's1', presetId: 'hc-review-v1' },
    { sessionId: 's3', presetId: 'hc-review-v1' },
  ])
})

test('自动切换：首页复用（selected 为全局默认）切回工作区默认；用户手动选别的 Preset 不抢', async (t) => {
  const fixture = await liveFixture(t, projectOptions)
  fixture.addAgent('s1', { cwd: '/work/proj' })
  fixture.selected('s1', 'standard')
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls, [{ sessionId: 's1', presetId: 'hc-review-v1' }])
  fixture.addAgent('s2', { cwd: '/work/proj' })
  fixture.selected('s2', 'minimal')
  await fixture.flush()
  assert.equal(fixture.selectCalls.length, 1)
  // 用户手动选别的 Preset 不抢；之后再被选回全局默认（首页复用）仍纠回工作区默认
  fixture.selected('s2', 'standard')
  await fixture.flush()
  fixture.selected('s1', 'standard')
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls, [
    { sessionId: 's1', presetId: 'hc-review-v1' },
    { sessionId: 's2', presetId: 'hc-review-v1' },
    { sessionId: 's1', presetId: 'hc-review-v1' },
  ])
})

test('自动切换：已开始首轮不切（turnBoundaryOf 与 ownEvents 两条路径）', async (t) => {
  const boundary = await liveFixture(t, {
    ...projectOptions,
    turnBoundaryOf: () => ({ openTurnStartSeq: 2, lastTurn: 1 }),
  })
  boundary.created(boundary.addAgent('s1', { cwd: '/work/proj', agentPreset: 'standard' }))
  await boundary.flush()
  assert.deepEqual(boundary.selectCalls, [])

  const logOnly = await liveFixture(t, { ...projectOptions, turnBoundaryOf: null })
  logOnly.created(logOnly.addAgent('s1', { cwd: '/work/proj', agentPreset: 'standard' }, {
    session: { ownEvents: () => [{ type: 'turn/start' }] },
  }))
  logOnly.created(logOnly.addAgent('s2', { cwd: '/work/proj', agentPreset: 'standard' }, {
    session: { ownEvents: () => [] },
  }))
  await logOnly.flush()
  assert.deepEqual(logOnly.selectCalls, [{ sessionId: 's2', presetId: 'hc-review-v1' }])
})

test('自动切换：子会话/侧会话/委派会话跳过', async (t) => {
  const fixture = await liveFixture(t, projectOptions)
  const rows = [
    ['child', { cwd: '/work/proj', parentSession: 'parent' }],
    ['side', { cwd: '/work/proj', origin: 'side' }],
    ['deep', { cwd: '/work/proj', delegationDepth: 2 }],
  ]
  for (const [id, header] of rows) fixture.created(fixture.addAgent(id, header))
  fixture.addAgent('child-selected', { cwd: '/work/proj', parentSession: 'parent' })
  fixture.selected('child-selected', 'standard')
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls, [])
})

test('自动切换：无默认工作区不动且不标记；cwd 对不上时用 sessionIds 兜底', async (t) => {
  const fixture = await liveFixture(t, {
    workspacePresets: {},
    workspaces: [
      { id: 'ws1', title: '一', defaultEnvironmentId: 'env1', sessionIds: ['s-fallback'] },
      { id: 'ws2', title: '二', defaultEnvironmentId: 'env2', sessionIds: [] },
    ],
    mainDirectory: (id) => (id === 'env1' ? '/work/proj' : '/work/other'),
  })
  fixture.created(fixture.addAgent('s1', { cwd: '/work/proj', agentPreset: 'standard' }))
  fixture.created(fixture.addAgent('s2', { cwd: '/work/unknown', agentPreset: 'standard' }))
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls, [])
  await fixture.state.mutate((doc) => { doc.workspacePresets.ws1 = 'hc-review-v1' }, 'workspace-preset')
  fixture.selected('s1', 'standard')
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls, [{ sessionId: 's1', presetId: 'hc-review-v1' }])
  fixture.created(fixture.addAgent('s-fallback', {}))
  await fixture.flush()
  assert.deepEqual(fixture.selectCalls.at(-1), { sessionId: 's-fallback', presetId: 'hc-review-v1' })
})

test('自动切换：当前已是目标（presetForSession/composedPreset）时不调 select', async (t) => {
  const recorded = await liveFixture(t, { ...projectOptions, presetForSession: () => 'hc-review-v1' })
  recorded.created(recorded.addAgent('s1', { cwd: '/work/proj', agentPreset: 'standard' }))
  await recorded.flush()
  assert.deepEqual(recorded.selectCalls, [])
  const composed = await liveFixture(t, { ...projectOptions, composedPreset: () => 'hc-review-v1' })
  composed.created(composed.addAgent('s1', { cwd: '/work/proj', agentPreset: 'standard' }, { agent: { ctx: {} } }))
  await composed.flush()
  assert.deepEqual(composed.selectCalls, [])
})

test('自动切换：select 抛 agent-preset/locked 只记 warn、不崩，只有新事件到来才再试', async (t) => {
  const fixture = await liveFixture(t, {
    ...projectOptions,
    select: async () => {
      throw Object.assign(new Error('This session has already started'), { code: 'agent-preset/locked' })
    },
  })
  fixture.created(fixture.addAgent('s1', { cwd: '/work/proj', agentPreset: 'standard' }))
  fixture.created(fixture.addAgent('s2', { cwd: '/work/proj', agentPreset: 'standard' }))
  await fixture.flush()
  assert.equal(fixture.selectCalls.length, 2)
  assert.ok(fixture.logs.some((line) => line.includes('agent-preset/locked')))
  // 用户选别的 Preset 不触发；只有再被选回全局默认（首页复用）才会再试一次，并被接住
  fixture.selected('s1', 'minimal')
  await fixture.flush()
  assert.equal(fixture.selectCalls.length, 2)
  fixture.selected('s1', 'standard')
  await fixture.flush()
  assert.equal(fixture.selectCalls.length, 3)
})
