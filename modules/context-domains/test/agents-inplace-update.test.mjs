import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { emptyDocument } from '../src/host/store.ts'
import { prepareAgentService } from '../src/host/agents/service.ts'
import { createPresetMasker } from '../src/host/preset-hide.ts'
import { createAgentStore } from '../src/host/agents/store.ts'
import { trackAgentLaunch } from '../src/host/agents/requests.ts'

const working = { document: emptyDocument }
const baseDraft = (overrides = {}) => ({
  id: 'writer', name: '写手', description: '写作助手', usage: ['primary'],
  persona: { prefix: '认真写作。', suffix: '' }, model: { mode: 'inherit' },
  context: { instructions: true, time: false, optionalRuntime: true },
  tools: ['read'], skills: { mode: 'off' }, delegation: { mode: 'off' }, ...overrides,
})
const allowOf = (preset) => preset.plugins.find((item) => item.id === 'tool-registry-native').config.allow
const ownToolsOf = (preset) => allowOf(preset).filter((name) => name !== 'preset_subagent').sort()

async function packageFixture(dir) {
  const packages = [
    'dsh', 'dsh-tool-registry-native', 'dsh-persona', 'dsh-agent-instructions',
    'dsh-tool-fs', 'dsh-tool-fs-search', 'dsh-tool-subagent', 'dsh-compaction-basic',
    'dsh-command-compact', 'dsh-compaction-tool-result-pruner',
  ]
  for (const name of packages) {
    const path = join(dir, 'node_modules', '@deepseek-ai', name)
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'index.js'), '')
    await writeFile(join(path, 'package.json'), JSON.stringify({ name, version: '0.4.0-rc.1', main: 'index.js' }))
  }
}

/** 模拟 DSH 0.4 的 agentPresets 注册表：重名拒注册、代际按 users 引用计数退役。 */
function liveHost(dir) {
  const definitions = new Map()
  const generations = new Map()
  const listeners = new Map()
  const warnings = []
  const selectCalls = []
  const raceLock = new Set()
  const agentsById = new Map()
  const workspaces = [{ id: 'ws_main', title: '主工作区', sessionIds: [] }]

  const collect = (gen) => {
    if (gen.retired && gen.users === 0) {
      gen.disposed = true
      generations.delete(gen.key)
    }
  }
  const bind = (agent, gen) => {
    const old = agent.ctx.__gen
    if (old === gen) return
    if (old) { old.users -= 1; collect(old) }
    gen.users += 1
    agent.ctx.__gen = gen
  }
  const emit = (name, ...args) => {
    for (const fn of listeners.get(name) ?? []) fn(...args)
  }

  const services = {
    profileContext: { installAnchor: join(dir, 'anchor.js'), name: 'web' },
    workingDirectory: {}, tools: {}, systemPrompt: {}, fs: {}, subprocess: {}, llm: {},
    tokenMeter: {}, sessions: {}, sessionProjections: {}, commands: {},
    agents: {
      get: (id) => agentsById.get(id),
      list: () => [...agentsById.values()],
      turnBoundaryOf: (session) => session.boundary,
    },
    workspaceRegistry: {
      list: () => workspaces,
      environments: { mainDirectory: () => '/work/main' },
    },
    agentPresets: {
      async register(preset) {
        if (definitions.has(preset.id)) throw new Error(`Duplicate agent preset: ${preset.id}`)
        const key = {}
        const gen = { key, config: preset, presetId: preset.id, users: 0, retired: false, disposed: false }
        generations.set(key, gen)
        const record = { config: preset, generation: gen }
        definitions.set(preset.id, record)
        return async () => {
          if (definitions.get(preset.id) !== record) return
          definitions.delete(preset.id)
          gen.retired = true
          collect(gen)
        }
      },
      async resolve(id) {
        const record = definitions.get(id)
        if (!record) throw new Error(`Unknown preset ${id}`)
        return { id: record.config.id }
      },
      composedPreset: (context) => context?.__gen?.presetId ?? null,
      presetForSession: (session) => session.preset ?? null,
      list: async () => [...definitions.values()].map((record) => ({
        id: record.config.id, name: record.config.name, description: record.config.description,
      })),
      compositionInventory: async () => [...definitions.values()].map((record) => ({
        id: record.config.id, name: record.config.name, description: record.config.description, isDefault: false, rows: [],
      })),
      // 与宿主一致：同 ID 的旧代际（被会话引用、尚未销毁）也列出来，按注册顺序返回。
      inspectCompositions: () => [...generations.values()].map((gen) => {
        const modules = []
        const walk = (rows) => {
          for (const row of rows) {
            if (row.group && Array.isArray(row.config)) walk(row.config)
            else modules.push({ moduleName: row.name })
          }
        }
        walk(gen.config.plugins)
        return { id: gen.presetId, modules, leakedServices: [] }
      }),
      async select(agent, targetId) {
        selectCalls.push([agent.id, targetId])
        if (raceLock.has(agent.id) || agent.session.boundary.lastTurn > 0) {
          const error = new Error('This session has already started')
          error.code = 'agent-preset/locked'
          throw error
        }
        const record = definitions.get(targetId)
        if (!record) throw new Error('not-found')
        const current = agent.ctx.__gen
        if (current !== record.generation || agent.session.preset !== targetId) bind(agent, record.generation)
        agent.session.preset = targetId
        agent.session.header.agentPreset = targetId
        emit('agent-preset/selected', agent.id, targetId)
        return targetId
      },
    },
  }
  const ctx = {
    get: (name) => services[name],
    on(name, cb) {
      const list = listeners.get(name) ?? []
      list.push(cb)
      listeners.set(name, list)
    },
    effect(init) { return init() },
    logger: { warn: (message) => warnings.push(message) },
  }
  const addSession = (id, presetId, options = {}) => {
    const session = {
      header: { id, cwd: '/work/main', agentPreset: presetId, ...(options.header ?? {}) },
      preset: presetId, boundary: { openTurnStartSeq: null, lastTurn: options.turns ?? 0 },
      ownEvents: () => (options.turns ?? 0) > 0 ? [{ type: 'turn/start' }] : [],
    }
    const agent = { id, ctx: {}, session, status: 'idle' }
    if (presetId) {
      const record = definitions.get(presetId)
      if (record) bind(agent, record.generation)
    }
    agentsById.set(id, agent)
    return agent
  }
  const start = (file) => {
    const prepared = prepareAgentService(ctx, working, file)
    return prepared.start(createPresetMasker({ ctx, store: working, managedKeep: prepared.managedKeep }))
  }
  return { start, addSession, selectCalls, raceLock, warnings, generations, definitions, emit }
}

async function update(service, id, changes) {
  const { definition, revision } = await service.detail(id)
  return service.save({ ...definition, ...changes }, revision, 'human')
}

test('原地反复编辑：稳定 ID 不堆叠、只保留当前配置、重启只恢复当前稳定注册', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-inplace-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await packageFixture(root)
  const fake = liveHost(root)
  const file = join(root, 'agents.json')
  const service = fake.start(file)

  await assert.rejects(() => service.save(baseDraft(), 0, 'agent'), { code: 'owner-required' })
  const v1 = await service.save(baseDraft(), 0, 'human')
  assert.equal(v1.presetId, 'hc-writer')
  const v2 = await update(service, 'writer', { tools: ['read', 'grep'], persona: { prefix: '写得更细。', suffix: '' } })
  const v3 = await update(service, 'writer', { tools: ['read', 'glob'] })
  assert.deepEqual([v1.presetId, v2.presetId, v3.presetId], ['hc-writer', 'hc-writer', 'hc-writer'])
  assert.deepEqual([...fake.definitions.keys()], ['hc-writer'])
  assert.deepEqual(ownToolsOf([...fake.definitions.values()][0].config), ['glob', 'read'])

  const detail = await service.detail('writer')
  assert.deepEqual(detail.definition.tools, ['glob', 'read'])
  assert.equal(detail.activeVersion, 3)
  for (const row of [detail, ...(await service.list())]) {
    for (const field of ['versions', 'draft', 'archived', 'nextVersion', 'hasChanges']) assert.equal(field in row, false)
  }
  await assert.rejects(() => service.remove('writer', v2.revision), { code: 'revision-conflict' })
  assert.deepEqual([...fake.definitions.keys()], ['hc-writer'])

  const reopened = liveHost(root)
  const history = reopened.start(file)
  for (let i = 0; i < 100 && !reopened.definitions.has('hc-writer'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  assert.deepEqual([...reopened.definitions.keys()], ['hc-writer'])
  assert.deepEqual(ownToolsOf(reopened.definitions.get('hc-writer').config), ['glob', 'read'])
  assert.deepEqual((await history.detail('writer')).definition, detail.definition)
  assert.deepEqual(await history.remove('writer', detail.revision), { id: 'writer', deleted: true })
  assert.equal(reopened.definitions.size, 0)
  assert.deepEqual(await history.list(), [])
  await assert.rejects(() => history.detail('writer'), { code: 'agent-not-found' })
  assert.deepEqual((await createAgentStore(file).view('web')).entries, [])
  const restart = liveHost(root)
  assert.deepEqual(await restart.start(file).list(), [])
  assert.equal(restart.definitions.size, 0)
})

test('原地保存后：空白会话自动切到新代际，已发首轮/子会话/其他 Preset 不动', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-rebind-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await packageFixture(root)
  const fake = liveHost(root)
  const service = fake.start(join(root, 'agents.json'))
  await service.save(baseDraft(), 0, 'human')

  const blank = fake.addSession('s-blank', 'hc-writer')
  const alsoBlank = fake.addSession('s-also-blank', 'hc-writer')
  const started = fake.addSession('s-started', 'hc-writer', { turns: 1 })
  const child = fake.addSession('s-child', 'hc-writer', { header: { parentSession: 's-started', origin: 'subagent' } })
  fake.addSession('s-other', 'standard')
  const raced = fake.addSession('s-raced', 'hc-writer')
  fake.raceLock.add('s-raced')
  const oldGen = blank.ctx.__gen
  assert.equal(oldGen.users, 5)

  const result = await update(service, 'writer', { tools: ['read', 'grep'] })
  assert.equal(result.presetId, 'hc-writer')
  assert.equal(result.rebound, 2)
  const newGen = fake.definitions.get('hc-writer').generation
  assert.notEqual(newGen, oldGen)
  assert.equal(blank.ctx.__gen, newGen)
  assert.equal(alsoBlank.ctx.__gen, newGen)
  assert.equal(raced.ctx.__gen, oldGen)
  // 已发首轮会话继续用旧代际，旧代际因被引用而未被销毁；只有所有引用迁走后旧代际才回收。
  assert.equal(started.ctx.__gen, oldGen)
  assert.deepEqual(ownToolsOf(oldGen.config), ['read'])
  assert.equal(oldGen.disposed, false)
  assert.equal(child.ctx.__gen, oldGen)
  assert.equal(fake.selectCalls.some(([id]) => id === 's-started' || id === 's-child' || id === 's-other'), false)
  assert.ok(fake.warnings.some((line) => line.includes('s-raced')))
  // 触发的 selected 事件让子 Preset 工具/技能遮罩重新绑定路径无异常完成。
  fake.emit('agent-preset/selected', 's-blank', 'hc-writer')
})

test('固定委派占用子 Preset 时拒绝更新与删除，解除后可原地替换', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-pinned-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await packageFixture(root)
  const fake = liveHost(root)
  const service = fake.start(join(root, 'agents.json'))
  const childDef = baseDraft({ id: 'helper', name: '助手', usage: ['child'], tools: ['read'] })
  const childV1 = await service.save(childDef, 0, 'human')
  const ref = { id: 'helper', version: childV1.version }

  await service.save(baseDraft({
    id: 'boss', name: '主管', delegation: { mode: 'spawn', children: [ref], default: ref, maxDepth: 1 },
  }), 0, 'human')
  const subagentConfig = fake.definitions.get('hc-boss').config.plugins.find((item) => item.id === 'tool-subagent').config
  assert.equal(subagentConfig.agentPreset, 'hc-helper')
  const editChild = () => update(service, 'helper', { tools: ['read', 'grep'] })
  await assert.rejects(editChild, { code: 'agent-in-use' })
  await assert.rejects(() => service.remove('helper', childV1.revision), { code: 'agent-in-use' })
  assert.deepEqual(allowOf(fake.definitions.get('hc-helper').config), ['read'])
  await update(service, 'boss', { delegation: { mode: 'off' } })
  await editChild()
  assert.deepEqual(allowOf(fake.definitions.get('hc-helper').config), ['grep', 'read'])
  assert.equal(fake.definitions.has('hc-helper-v1'), false)

  const ws = await service.workspaces()
  const custom = ws.presets.filter((item) => item.group === 'custom' && item.presetId === 'hc-helper')
  assert.equal(custom.length, 1)
  assert.equal(custom[0].ready, true)
})

test('启动回执接受稳定注册 ID，整份 agents.json 仍可读（实机踩到的校验缺口）', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-launch-receipt-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'agents.json')
  const store = createAgentStore(file)
  const receipt = await trackAgentLaunch(store, 'web', 'req-stable', { cwd: '/work/main' }, async () => ({
    sessionId: 'session-a', presetId: 'hc-writer', status: 'ready', diagnostics: [],
  }))
  assert.equal(receipt.presetId, 'hc-writer')
  const view = await createAgentStore(file).view('web')
  assert.equal(view.launches?.length, 1)
  assert.equal(view.launches?.[0]?.result?.presetId, 'hc-writer')
  const legacy = await trackAgentLaunch(store, 'web', 'req-legacy', { cwd: '/work/main' }, async () => ({
    sessionId: 'session-b', presetId: 'hc-writer-v1', status: 'ready', diagnostics: [],
  }))
  assert.equal(legacy.presetId, 'hc-writer-v1')
  assert.equal((await createAgentStore(file).view('web')).launches?.length, 2)
})
