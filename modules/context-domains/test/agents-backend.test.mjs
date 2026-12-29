import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { recordPresetOwner } from '@dsh-harness/kernel/host'
import { emptyDocument } from '../src/host/store.ts'
import { validateAgentDefinition } from '../src/shared/agents/validation.ts'
import { buildNativePreset, expectedTools } from '../src/host/agents/compiler.ts'
import { parseAgentJson } from '../src/host/agents/json.ts'
import { createAgentStore } from '../src/host/agents/store.ts'
import { createAgentRequests, trackAgentLaunch } from '../src/host/agents/requests.ts'
import { prepareAgentService } from '../src/host/agents/service.ts'
import { createPresetMasker } from '../src/host/preset-hide.ts'
import { createAgentHandlers } from '../src/host/http/agents.ts'
import { readAgentCatalog } from '../src/host/agents/catalog.ts'

const childRef = { id: 'review', version: 1 }
const draft = (overrides = {}) => ({
  id: 'review', name: ' Review ', description: 'Review changes.', usage: ['child'],
  persona: { prefix: 'Use {{model}}.', suffix: '' }, model: { mode: 'inherit' },
  context: { instructions: true, time: false, optionalRuntime: true },
  tools: ['read', 'glob'], skills: { mode: 'off' }, delegation: { mode: 'off' }, ...overrides,
})
const working = { document: emptyDocument }
const owner = { principal: { kind: 'owner' } }

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-agent-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function packageFixture(dir, runtimeVersion, nativeVersion = runtimeVersion) {
  const packages = [
    'dsh', 'dsh-tool-registry-native', 'dsh-persona', 'dsh-agent-instructions',
    'dsh-tool-fs', 'dsh-tool-fs-search', 'dsh-tool-subagent', 'dsh-compaction-basic',
    'dsh-command-compact', 'dsh-compaction-tool-result-pruner',
  ]
  for (const name of packages) {
    const path = join(dir, 'node_modules', '@deepseek-ai', name)
    await mkdir(path, { recursive: true })
    await writeFile(join(path, 'index.js'), '')
    const version = name === 'dsh-tool-registry-native' ? nativeVersion : runtimeVersion
    await writeFile(join(path, 'package.json'), JSON.stringify({ name, version, main: 'index.js' }))
  }
}

function host(dir, extra = {}) {
  const registered = new Map()
  const foreign = new Set()
  const lifecycle = { released: [], disposed: [], events: new Map(), broken: false }
  const services = {
    profileContext: { installAnchor: join(dir, 'anchor.js'), name: 'web' },
    workingDirectory: {},
    agents: {},
    tools: {},
    systemPrompt: {},
    fs: {},
    subprocess: {},
    llm: {},
    tokenMeter: {},
    sessions: {},
    sessionProjections: {},
    commands: {},
    agentPresets: {
      async register(preset) {
        if (registered.has(preset.id) || foreign.has(preset.id)) throw new Error('duplicate')
        registered.set(preset.id, preset)
        return async () => { lifecycle.released.push(preset.id); registered.delete(preset.id) }
      },
      async resolve(id) {
        if (!registered.has(id)) throw new Error('missing')
        return { id, ...(lifecycle.broken ? { broken: '/hidden/path from private fixture' } : {}) }
      },
      async compositionInventory() {
        const rows = (plugins, parent = '') => plugins.flatMap((plugin) => {
          const entryId = parent + plugin.id
          return plugin.group ? rows(plugin.config, entryId + ':')
            : [{ entryId, moduleName: plugin.name, enabled: true, fiberState: 2, config: plugin.config }]
        })
        return [...registered.values()].map((preset) => ({
          id: preset.id, name: preset.name, description: preset.description, isDefault: false, rows: rows(preset.plugins),
        }))
      },
      composedPreset() { return null },
    },
    ...extra,
  }
  const ctx = {
    get(name) { return services[name] },
    effect(init) { lifecycle.disposed.push(init()) },
    on(name, cb) { lifecycle.events.set(name, cb) },
  }
  return { ctx, lifecycle, registered, foreign }
}

function start(ctx, file) {
  const prepared = prepareAgentService(ctx, working, file)
  return prepared.start(createPresetMasker({ ctx, store: working, managedKeep: prepared.managedKeep }))
}

test('DSH Preset catalog projects the ordered native inventory and excludes raw configuration and diagnostics', async (t) => {
  const root = await temporary(t)
  const { ctx } = host(root, {
    agentPresets: {
      async compositionInventory() {
        return [
          {
            id: 'standard', isDefault: true, name: 'Standard',
            rows: [
              { entryId: 'group:read', moduleName: '@deepseek-ai/dsh-tool-fs', enabled: true, fiberState: 2, config: { token: 'private-token' } },
              { entryId: 'disabled', moduleName: '@deepseek-ai/dsh-tool-bash', enabled: false, fiberState: 2 },
              { entryId: null, moduleName: 'host-tool', enabled: 'conditional', condition: 'private-condition' },
              { entryId: null, moduleName: 'host-tool', enabled: true },
              ...[0, 1, 3, 4, 5, 9].map((fiberState) => ({ moduleName: 'host-tool', enabled: true, fiberState })),
              { entryId: '/private/path', moduleName: 'host-tool/sub.path', enabled: true },
              { moduleName: 'file:///private/secret.js', enabled: true },
            ],
          },
          { id: 'ptc', isDefault: false, rows: [] },
          { id: 'broken', broken: 'private-error', rows: [] },
        ]
      },
    },
  })
  const { view } = await readAgentCatalog(ctx, emptyDocument(), new Set())
  assert.deepEqual(view.presets[0], {
    id: 'standard', name: 'Standard', description: '', isDefault: true, source: 'builtin', category: 'system', status: 'ready', importable: true,
    components: [
      { name: '@deepseek-ai/dsh-tool-fs', entryId: 'group:read', status: 'ready' },
      { name: '@deepseek-ai/dsh-tool-bash', entryId: 'disabled', status: 'disabled' },
      ...['conditional', 'declared', 'pending', 'loading', 'failed', 'unavailable', 'unloading', 'unavailable']
        .map((status) => ({ name: 'host-tool', status })),
      { name: 'host-tool/sub.path', status: 'declared' },
    ],
  })
  assert.deepEqual(view.presets[1].components, [])
  assert.equal(view.presets[1].source, 'builtin')
  assert.equal(view.presets[1].category, 'system')
  assert.equal(view.presets[2].status, 'broken')
  assert.equal(view.presets[2].components, undefined)
  assert.doesNotMatch(JSON.stringify(view), /private/)
})

test('DSH Preset catalog uses recorded ownership across Cordis contexts in the same host', async (t) => {
  const root = await temporary(t)
  const cordisRoot = {}
  const row = (entryId, moduleName) => ({ entryId, moduleName, enabled: true, fiberState: 2 })
  const filesystem = '@deepseek-ai/dsh-skill-filesystem'
  const rows = [row('archify-skill', filesystem)]
  const { ctx } = host(root, {
    agentPresets: { async compositionInventory() {
      return [
        { id: 'archify-projects', rows },
        { id: 'archify-projects-ask', rows: [row('archify-skill-ask', filesystem)] },
        { id: 'hc-review-v1', rows },
        { id: 'third-party-archify', rows },
        { id: 'third-party-time', rows: [row('time-context', '@deepseek-ai/dsh-time-context')] },
        { id: 'third-party-harness', rows: [row('harness-context', 'third-party-harness/context')] },
      ]
    } },
  })
  const rootKey = Symbol.for('cordis.root')
  ctx[rootKey] = cordisRoot
  const archify = { [rootKey]: cordisRoot }
  const stop = recordPresetOwner(archify, 'archify-projects', 'dsh-harness/archify')
  t.after(recordPresetOwner(archify, 'archify-projects-ask', 'dsh-harness/archify'))
  const { view } = await readAgentCatalog(ctx, emptyDocument(), new Set(['hc-review-v1']))
  assert.deepEqual(view.presets.map(({ source, category, owner, importable }) => [source, category, owner, importable]), [
    ['plugin', 'plugin', 'dsh-harness/archify', true],
    ['plugin', 'plugin', 'dsh-harness/archify', true],
    ['harness', 'custom', undefined, true],
    ['external', 'system', undefined, true],
    ['external', 'system', undefined, true],
    ['external', 'system', undefined, false],
  ])
  stop()
  const { view: replaced } = await readAgentCatalog(ctx, emptyDocument(), new Set())
  assert.equal(replaced.presets[0].source, 'external')
  assert.equal(replaced.presets[0].owner, undefined)
  const { view: anotherHost } = await readAgentCatalog({ ...ctx, [rootKey]: {} }, emptyDocument(), new Set())
  assert.equal(anotherHost.presets[1].source, 'external')
})

test('DSH Preset catalog falls back to registration metadata when composition is unavailable', async (t) => {
  const root = await temporary(t)
  const { ctx } = host(root, {
    agentPresets: {
      async compositionInventory() { throw new Error('private-error') },
      async list() { return [{ id: 'standard', name: 'Standard' }] },
    },
  })
  const { view } = await readAgentCatalog(ctx, emptyDocument(), new Set())
  assert.equal(view.presets[0].id, 'standard')
  assert.equal(view.presets[0].components, undefined)
  assert.ok(view.diagnostics.some((row) => row.code === 'preset-composition-unavailable'))
  assert.doesNotMatch(JSON.stringify(view), /private-error/)
})

test('shared Agent validator normalizes order and rejects unsafe structure and unknown variable groups', () => {
  assert.deepEqual(validateAgentDefinition(draft()).definition?.tools, ['glob', 'read'])
  const skipped = validateAgentDefinition(draft({
    usage: [], persona: { prefix: 'Use {{ provider }} and {{something}}.', suffix: '' },
  }))
  assert.ok(skipped.definition)
  assert.deepEqual(skipped.diagnostics.map((item) => item.path), ['usage', 'persona.prefix'])
  assert.equal(validateAgentDefinition(draft({ plugins: [{ name: 'raw-code' }] })).definition, null)
  assert.equal(validateAgentDefinition(draft({ id: '../secret' })).definition, null)
  assert.equal(validateAgentDefinition(draft({ persona: { prefix: '界'.repeat(6000), suffix: '' } })).definition, null)
  assert.throws(() => parseAgentJson(String.raw`{"model":"first","\u006dodel":"second"}`), /duplicate/)
  assert.deepEqual(parseAgentJson('{"tools":[{"id":"a"},{"id":"b"}],"persona":"\\\"quoted\\\""}'),
    { tools: [{ id: 'a' }, { id: 'b' }], persona: '"quoted"' })
})

test('native tool root has explicit allow including zero tools and requested derived entries only', () => {
  const options = { platformTool: 'bash', compaction: true }
  const baseline = draft({ tools: ['read'] })
  const preset = buildNativePreset(baseline, 12, options)
  assert.deepEqual(preset.plugins.find((item) => item.id === 'tool-registry-native').config, { allow: ['read'] })
  assert.deepEqual(preset.plugins.find((item) => item.id === 'tool-fs').config,
    { read: true, readImage: false, write: false, edit: false, applyPatch: false })
  const noTools = buildNativePreset(draft({ tools: [] }), 1, options)
  assert.deepEqual(noTools.plugins.find((item) => item.id === 'tool-registry-native').config, { allow: [] })
  const definition = draft({
    tools: [], skills: { mode: 'pick', keep: [] },
    delegation: { mode: 'spawn', maxDepth: 1, children: [childRef], default: childRef },
  })
  const delegating = buildNativePreset(definition, 1, options)
  assert.deepEqual(expectedTools(definition), ['skill', 'subagent'])
  assert.deepEqual(delegating.plugins.find((item) => item.id === 'tool-subagent').config, {
    provider: 'spawn', toolName: 'subagent', modelSelection: false, modelDiscovery: false,
    maxDepth: 1, agentPreset: 'hc-review-v1', allowedAgentPresets: ['hc-review-v1'],
  })
  assert.deepEqual(preset.plugins.find((item) => item.id === 'compaction').isolate, { compaction: true, toolResultPruner: true })
})

test('preview is pure, store is optimistic and per profile, older host keeps drafts editable', async (t) => {
  const root = await temporary(t)
  await packageFixture(root, '0.3.0-rc.1')
  const { ctx, registered } = host(root)
  const file = join(root, 'agents.json')
  const service = start(ctx, file)
  const preview = await service.preview(draft())
  assert.equal(preview.diagnostics.find((item) => item.path === 'host').code, 'native-tool-allow-unavailable')
  assert.deepEqual(preview, await service.preview(draft()))
  await assert.rejects(stat(file), { code: 'ENOENT' })
  const saved = await service.save(draft(), 0, 'human')
  const saves = await Promise.allSettled([service.save(draft({ name: 'first' }), 1, 'human'), service.save(draft({ name: 'second' }), 1, 'human')])
  assert.equal(saves.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal(saves.find((result) => result.status === 'rejected').reason.code, 'revision-conflict')
  assert.equal(saved.revision, 1)
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.deepEqual((await createAgentStore(file).view('other')).entries, [])
  const latest = await service.detail('review')
  await assert.rejects(() => service.activate('review', latest.revision, preview.digest), { code: 'stale-preview' })
  await assert.rejects(async () => {
    const attempt = await service.preview(latest.draft)
    await service.activate('review', latest.revision, attempt.digest)
  }, { code: 'invalid-agent-definition' })
  assert.equal(registered.size, 0)
})

test('pending publication is isolated from broken/foreign registration; history and gaps survive', async (t) => {
  const root = await temporary(t)
  await packageFixture(root, '0.3.0-rc.4')
  const fake = host(root)
  const file = join(root, 'agents.json')
  const service = start(fake.ctx, file)
  const enable = async (id) => {
    const { draft, revision } = await service.detail(id)
    return service.activate(id, revision, (await service.preview(draft)).digest)
  }
  await service.save(draft(), 0, 'human')
  assert.equal((await enable('review')).version, 1)
  fake.foreign.add('hc-review-v2')
  await assert.rejects(() => enable('review'), { code: 'preset-conflict' })
  assert.ok(fake.foreign.has('hc-review-v2'))
  assert.deepEqual(fake.lifecycle.released, [])
  fake.lifecycle.broken = true
  await assert.rejects(() => enable('review'), { code: 'broken-preset' })
  assert.deepEqual(fake.lifecycle.released, ['hc-review-v3'])
  fake.lifecycle.broken = false
  assert.equal((await enable('review')).version, 4)
  assert.equal((await service.detail('review')).activeVersion, 4)
  const next = await service.save(draft({ id: 'lead', name: 'Lead', usage: ['primary'], tools: [],
    delegation: { mode: 'spawn', children: [childRef], default: childRef, maxDepth: 1 } }), 0, 'human')
  const ready = await service.preview(next.draft)
  const old = await service.detail('review')
  await service.change('review', old.revision, 'archive')
  await assert.rejects(() => service.activate('lead', next.revision, ready.digest), { code: 'stale-preview' })
  const reopened = host(root)
  const history = start(reopened.ctx, file)
  for (let i = 0; i < 100 && !reopened.registered.has('hc-review-v4'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  assert.deepEqual([...reopened.registered.keys()], ['hc-review-v1', 'hc-review-v4'])
  assert.equal((await history.detail('review')).archived, true)
  const { presets } = await history.catalog()
  assert.deepEqual(presets.map(({ id, source }) => ({ id, source })), [
    { id: 'hc-review-v1', source: 'harness' }, { id: 'hc-review-v4', source: 'harness' },
  ])
  for (const preset of presets) {
    assert.ok(preset.components.some(({ entryId, name, status }) => entryId === 'compaction:compaction-basic' &&
      name === '@deepseek-ai/dsh-compaction-basic' && status === 'ready'))
    assert.ok(preset.components.every(({ name }) => name !== 'cordis:group'))
  }
  assert.doesNotMatch(JSON.stringify(presets), /Use {{model}}/)
  for (const dispose of reopened.lifecycle.disposed) dispose?.()
  for (const dispose of fake.lifecycle.disposed) dispose?.()
})

test('Agent storage preserves future/damaged files and original bytes on failed atomic rename', async (t) => {
  const root = await temporary(t)
  const file = join(root, 'agents.json')
  const store = createAgentStore(file)
  await store.mutate('web', () => null)
  const good = await readFile(file, 'utf8')
  const { writeJsonFile } = await import('@dsh-harness/kernel')
  const broken = createAgentStore(file, (file, doc) => writeJsonFile(file, doc, { beforeRename() { throw new Error('failed') } }))
  await assert.rejects(() => broken.mutate('web', () => null), { code: 'agent-store-write-failed' })
  assert.equal(await readFile(file, 'utf8'), good)
  assert.deepEqual(await readdir(root), ['agents.json'])
  await writeFile(file + '.lock', '{"pid":1234}')
  await assert.rejects(() => store.mutate('web', () => null), { code: 'agent-store-busy' })
  await rm(file + '.lock')
  const future = good.replace('"schemaVersion": 1', '"schemaVersion": 42')
  await writeFile(file, future)
  await assert.rejects(() => store.mutate('web', () => null), { code: 'agent-store-read-only' })
  assert.equal(await readFile(file, 'utf8'), future)
  await writeFile(file, '{broken')
  await assert.rejects(() => store.view('web'), { code: 'agent-store-unreadable' })
  assert.equal(await readFile(file, 'utf8'), '{broken')
})

test('launch receipts prevent replay across service lifetimes and leave interrupted outcome unknown', async (t) => {
  const root = await temporary(t)
  const file = join(root, 'agents.json')
  const store = createAgentStore(file)
  const result = { sessionId: 'session-a', presetId: 'hc-review-v1', status: 'ready', diagnostics: [] }
  let starts = 0
  const launch = async () => { starts += 1; return result }
  assert.deepEqual(await trackAgentLaunch(store, 'web', 'req-a', { cwd: '/local/directory' }, launch), result)
  assert.deepEqual(await trackAgentLaunch(createAgentStore(file), 'web', 'req-a', { cwd: '/local/directory' }, launch), result)
  await assert.rejects(() => trackAgentLaunch(store, 'web', 'req-a', { cwd: '/other' }, launch), { code: 'request-conflict' })
  await assert.rejects(() => trackAgentLaunch(store, 'web', 'req-b', {}, async () => { throw new Error('crash') }))
  await assert.rejects(() => trackAgentLaunch(store, 'web', 'req-b', {}, launch), { code: 'launch-unknown' })
  assert.equal(starts, 1)
  assert.doesNotMatch(await readFile(file, 'utf8'), /req-a|local\/directory/)
  const once = createAgentRequests()
  const a = once('try', 'identity', { prompt: 'private input' }, () => Promise.resolve('ready'))
  const b = once('try', 'identity', { prompt: 'private input' }, () => Promise.resolve('duplicate'))
  assert.equal(a, b)
  assert.throws(() => once('try', 'identity', { prompt: 'changed' }, () => Promise.resolve('wrong')), { code: 'request-conflict' })
})

test('agent HTTP handlers reject unauthorized or cross-origin callers before touching state', async () => {
  let writes = 0
  const post = createAgentHandlers({}, { async save() { writes += 1; return { ok: true } } })['POST /agents/save']
  const response = () => ({
    status: 200, body: null,
    writeHead(status) { this.status = status },
    end(body) { this.body = JSON.parse(body) },
  })
  const req = { method: 'POST', headers: {} }
  const url = new URL('http://localhost/context-domains/api/agents/save')
  const body = { definition: draft(), expectedRevision: 0 }
  const denied = response()
  await post(req, denied, url, body, { principal: { kind: 'share-viewer' } })
  assert.equal(denied.status, 403)
  const foreign = response()
  await post({ ...req, headers: { 'sec-fetch-site': 'cross-site' } }, foreign, url, body, owner)
  assert.equal(foreign.status, 403)
  const allowed = response()
  await post(req, allowed, url, body, owner)
  assert.equal(allowed.status, 200)
  assert.equal(writes, 1)
})

test('activation and recovery keep the exact inherited tool name and reject session-only choices', async (t) => {
  const root = await temporary(t)
  await packageFixture(root, '0.3.0-rc.4')
  const file = join(root, 'agents.json')
  const name = 'mcp__test__Lookup'
  const names = [name, 'design_library', 'agent_config']
  const installed = {
    tools: { getAll: (scope) => (scope ? ['session_only'] : names).map((name) => ({ name })) },
    mcpManager: { list: () => [{ name: 'test', configured: true, status: { state: 'connected' } }] },
    pluginManager: { listPlugins: () => [
      { entryId: 'include:harness-shell', moduleName: 'dsh-harness/shell', enabled: true },
      { entryId: 'include:harness-context', moduleName: 'dsh-harness/context', enabled: true },
    ] },
  }
  const runtime = host(root, installed)
  const service = start(runtime.ctx, file)
  const chosen = draft({ tools: names })
  const saved = await service.save(chosen, 0, 'human')
  const rejected = await service.preview({ ...chosen, tools: ['session_only'] })
  assert.equal(rejected.diagnostics.some(({ code }) => code === 'unsupported-tool'), true)
  const preview = await service.preview(chosen)
  assert.deepEqual(preview.diagnostics.filter(({ severity }) => severity === 'error'), [])
  const version = await service.activate('review', saved.revision, preview.digest)
  const allow = (runtime) => runtime.registered.get(version.presetId).plugins.find(({ id }) => id === 'tool-registry-native').config.allow
  assert.deepEqual(allow(runtime), [...names].sort())
  assert.equal(runtime.registered.get(version.presetId).plugins.some(({ name }) => name.includes('mcp')), false)
  const restored = host(root, installed)
  const restoredService = start(restored.ctx, file)
  let detail = await restoredService.detail('review')
  for (let attempt = 0; attempt < 20 && detail.status !== 'ready'; attempt++) {
    await new Promise((resolve) => setImmediate(resolve))
    detail = await restoredService.detail('review')
  }
  assert.equal(detail.status, 'ready')
  assert.deepEqual(allow(restored), [...names].sort())
  const stored = JSON.parse(await readFile(file, 'utf8'))
  const active = stored.profiles.web.entries[0].versions[0]
  active.definition.tools = [...names, 'unknown_tool'].sort()
  active.inheritedTools = active.definition.tools
  await writeFile(file, JSON.stringify(stored))
  await assert.rejects(createAgentStore(file).view('web'), { code: 'agent-store-unreadable' })
})

test('reviewed native-allow hosts keep registration and launch available', async (t) => {
  for (const runtime of ['0.3.0-rc.4', '0.4.0-rc.1']) {
    const root = await temporary(t)
    await packageFixture(root, runtime)
    const fake = host(root, { sessionController: { create: async () => ({ sessionId: 'session-a' }) } })
    const service = start(fake.ctx, join(root, 'agents.json'))
    const { capabilities, diagnostics } = await service.catalog()
    assert.equal(capabilities.toolPolicy, 'native-allow')
    assert.equal(capabilities.registration, true)
    assert.equal(capabilities.launch, true)
    assert.equal(diagnostics.some((item) => item.code === 'native-tool-allow-unavailable'), false)
    const saved = await service.save(draft(), 0, 'human')
    const preview = await service.preview(draft())
    assert.deepEqual(preview.diagnostics.filter(({ severity }) => severity === 'error'), [])
    const activated = await service.activate('review', saved.revision, preview.digest)
    assert.equal(activated.version, 1)
    assert.ok(fake.registered.has(activated.presetId))
    for (const dispose of fake.lifecycle.disposed) dispose?.()
  }
})

test('unreviewed host version and mismatched native registry stay unavailable', async (t) => {
  for (const [runtime, nativeVersion] of [['0.4.0-rc.2', '0.4.0-rc.2'], ['0.4.0-rc.1', '0.3.0-rc.4']]) {
    const root = await temporary(t)
    await packageFixture(root, runtime, nativeVersion)
    const fake = host(root, { sessionController: { create: async () => ({ sessionId: 'session-a' }) } })
    const service = start(fake.ctx, join(root, 'agents.json'))
    const { capabilities, diagnostics } = await service.catalog()
    assert.equal(capabilities.hostVersion, runtime)
    assert.equal(capabilities.toolPolicy, 'unavailable')
    assert.equal(capabilities.registration, false)
    assert.equal(capabilities.launch, false)
    const warning = diagnostics.find((item) => item.code === 'native-tool-allow-unavailable')
    assert.match(warning.message, /0\.3\.0-rc\.1、0\.3\.0-rc\.4、0\.4\.0-rc\.1/)
    const saved = await service.save(draft(), 0, 'human')
    const preview = await service.preview(draft())
    await assert.rejects(() => service.activate('review', saved.revision, preview.digest), { code: 'invalid-agent-definition' })
    for (const dispose of fake.lifecycle.disposed) dispose?.()
  }
})

test('built-in child preset availability follows the reviewed host set', async (t) => {
  const expected = {
    '0.3.0-rc.1': { standard: 'available', minimal: 'available', ptc: 'available', chat: 'available', plan: 'unverified' },
    '0.3.0-rc.4': { standard: 'available', minimal: 'available', ptc: 'available', chat: 'blocked', plan: 'unverified' },
    '0.4.0-rc.1': { standard: 'available', minimal: 'available', ptc: 'available', chat: 'blocked', plan: 'unverified' },
  }
  for (const [runtime, availability] of Object.entries(expected)) {
    const root = await temporary(t)
    await packageFixture(root, runtime)
    const subagents = {
      getProvider: (id) => id === 'spawn'
        ? { inheritsParentContext: false, continuable: true, capabilities: { agentPreset: true, depthLimit: true } } : undefined,
      resolveMaxDepth: () => 2,
      startActivation: async () => ({ childId: 'child', name: 'child' }),
    }
    const agentPresets = {
      async register() { return async () => {} },
      async resolve(id) { return { id } },
      async compositionInventory() {
        return ['standard', 'minimal', 'ptc', 'chat', 'plan'].map((id) => ({ id, name: id, rows: [] }))
      },
      composedPreset() { return null },
    }
    const fake = host(root, { subagents, agentPresets })
    const service = start(fake.ctx, join(root, 'agents.json'))
    const { presets } = await service.catalog()
    assert.deepEqual(Object.fromEntries(presets.map((item) => [item.id, item.childPresetAvailability])), availability)
    for (const dispose of fake.lifecycle.disposed) dispose?.()
  }
})
