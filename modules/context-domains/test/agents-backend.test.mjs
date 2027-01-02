import assert from 'node:assert/strict'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { recordPresetOwner } from '@dsh-harness/kernel/host'
import { emptyDocument } from '../src/host/store.ts'
import { validateAgentDefinition } from '../src/shared/agents/validation.ts'
import { buildNativePreset, expectedTools } from '../src/host/agents/compiler.ts'
import { parseAgentJson } from '../src/host/agents/json.ts'
import { createAgentStore } from '../src/host/agents/store.ts'
import { createAgentHandlers } from '../src/host/http/agents.ts'
import { readAgentCatalog } from '../src/host/agents/catalog.ts'
import { host, packageFixture, start, temporary } from './_agents-host.mjs'

const childRef = { id: 'review', version: 1 }
const draft = (overrides = {}) => ({
  id: 'review', name: ' Review ', description: 'Review changes.', usage: ['child'],
  persona: { prefix: 'Use {{model}}.', suffix: '' }, model: { mode: 'inherit' },
  context: { instructions: true, time: false, optionalRuntime: true },
  tools: ['read', 'glob'], skills: { mode: 'off' }, delegation: { mode: 'off' }, ...overrides,
})
const owner = { principal: { kind: 'owner' } }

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
    tools: ['list_subagent_models'], skills: { mode: 'pick', keep: [] },
    delegation: { mode: 'spawn', maxDepth: 1, children: [childRef], default: childRef },
  })
  const delegating = buildNativePreset(definition, 1, options)
  assert.deepEqual(expectedTools(definition), ['list_subagent_models', 'skill', 'subagent'])
  assert.deepEqual(delegating.plugins.find((item) => item.id === 'tool-subagent').config, {
    provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true,
    maxDepth: 1, agentPreset: 'hc-review', allowedAgentPresets: ['hc-review'],
  })
  assert.deepEqual(preset.plugins.find((item) => item.id === 'compaction').isolate, { compaction: true, toolResultPruner: true })
})

test('native delegation exposes model discovery and selection only for the selected tool', () => {
  const primary = draft({ usage: ['primary'], tools: ['list_subagent_models'], delegation: { mode: 'native', maxDepth: 1 } })
  const options = { platformTool: 'bash', compaction: true }
  const { plugins } = buildNativePreset(primary, 1, options)
  assert.deepEqual(plugins.find(row => row.id === 'tool-registry-native').config.allow,
    ['list_subagent_models', 'preset_subagent', 'subagent'])
  assert.deepEqual(plugins.find(row => row.id === 'tool-subagent').config, {
    provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true, maxDepth: 1,
  })
  const old = buildNativePreset({ ...primary, tools: [] }, 1, options)
  assert.deepEqual(old.plugins.find(row => row.id === 'tool-subagent').config, {
    provider: 'spawn', toolName: 'subagent', modelSelection: false, modelDiscovery: false, maxDepth: 1,
  })
  assert.deepEqual(old.plugins.find(row => row.id === 'tool-registry-native').config.allow, ['preset_subagent', 'subagent'])
  const disabled = buildNativePreset({ ...primary, tools: [], delegation: { mode: 'off' } }, 1, options)
  assert.equal(disabled.plugins.some(row => row.id === 'tool-subagent'), false)
  assert.deepEqual(disabled.plugins.find(row => row.id === 'tool-registry-native').config.allow, ['preset_subagent'])
})

test('model selection follows the native tool inventory, save, recovery and removal', async (t) => {
  const root = await temporary(t)
  await packageFixture(root, '0.4.0-rc.2')
  const file = join(root, 'agents.json')
  const runtime = host(root)
  const service = start(runtime.ctx, file)
  const tool = 'list_subagent_models'
  const option = (await service.catalog()).tools.find(row => row.name === tool)
  assert.equal(option.control, 'assemble')
  assert.equal(option.source, 'tool-subagent')
  assert.equal(option.available, true)
  const primary = draft({ usage: ['primary'], tools: [tool], delegation: { mode: 'native', maxDepth: 1 } })
  const invalid = await service.preview({ ...primary, delegation: { mode: 'off' } })
  assert.ok(invalid.diagnostics.some(row => row.code === 'delegation-required' && row.severity === 'error'))
  const saved = await service.save(primary, 0, 'human')
  const restored = host(root)
  const reopened = start(restored.ctx, file)
  let detail = await reopened.detail(primary.id)
  for (let i = 0; i < 50 && detail.status !== 'ready'; i++) {
    await new Promise(resolve => setImmediate(resolve))
    detail = await reopened.detail(primary.id)
  }
  assert.equal(detail.status, 'ready')
  const config = id => restored.registered.get(saved.presetId).plugins.find(row => row.id === id).config
  assert.equal(config('tool-subagent').modelSelection, true)
  assert.ok(config('tool-registry-native').allow.includes(tool))
  await reopened.save({ ...primary, tools: [] }, detail.revision, 'human')
  assert.equal(config('tool-subagent').modelSelection, false)
  assert.equal(config('tool-registry-native').allow.includes(tool), false)
})

test('preview is pure and an older host rejects invalid saves', async (t) => {
  const root = await temporary(t)
  await packageFixture(root, '0.3.0-rc.1')
  const { ctx, registered } = host(root)
  const file = join(root, 'agents.json')
  const service = start(ctx, file)
  const preview = await service.preview(draft())
  assert.equal(preview.diagnostics.find((item) => item.path === 'host').code, 'native-tool-allow-unavailable')
  assert.deepEqual(preview, await service.preview(draft()))
  await assert.rejects(stat(file), { code: 'ENOENT' })
  await assert.rejects(() => service.save(draft(), 0, 'human'), { code: 'invalid-agent-definition' })
  assert.equal(registered.size, 0)
  assert.deepEqual(await service.list(), [])
})

test('immediate saves are optimistic and profile scoped', async (t) => {
  const root = await temporary(t)
  await packageFixture(root, '0.3.0-rc.4')
  const { ctx, registered } = host(root)
  const file = join(root, 'agents.json')
  const service = start(ctx, file)
  const saved = await service.save(draft(), 0, 'human')
  const saves = await Promise.allSettled([service.save(draft({ name: 'first' }), 1, 'human'), service.save(draft({ name: 'second' }), 1, 'human')])
  assert.equal(saves.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal(saves.find((result) => result.status === 'rejected').reason.code, 'revision-conflict')
  assert.equal(saved.revision, 1)
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.deepEqual((await createAgentStore(file).view('other')).entries, [])
  const latest = await service.detail('review')
  assert.equal(latest.revision, 2)
  assert.equal(latest.definition.name, saves.find((result) => result.status === 'fulfilled').value.definition.name)
  assert.deepEqual([...registered.keys()], ['hc-review'])
})

test('failed saves preserve foreign registrations and roll back broken replacements', async (t) => {
  const root = await temporary(t)
  await packageFixture(root, '0.3.0-rc.4')
  const fake = host(root)
  const file = join(root, 'agents.json')
  const service = start(fake.ctx, file)
  fake.foreign.add('hc-review')
  await assert.rejects(() => service.save(draft(), 0, 'human'), { code: 'preset-conflict' })
  assert.deepEqual(await service.list(), [])
  assert.ok(fake.foreign.has('hc-review'))
  fake.foreign.delete('hc-review')
  const first = await service.save(draft(), 0, 'human')
  assert.equal(first.presetId, 'hc-review')
  assert.deepEqual(fake.lifecycle.released, [])
  const replacement = draft({ tools: ['read'] })
  fake.lifecycle.broken = true
  await assert.rejects(() => service.save(replacement, first.revision, 'human'), { code: 'broken-preset' })
  assert.deepEqual(fake.lifecycle.released, ['hc-review', 'hc-review'])
  fake.lifecycle.broken = false
  const detailAfterFailure = await service.detail('review')
  assert.equal(detailAfterFailure.activeVersion, first.version)
  assert.equal(detailAfterFailure.revision, first.revision)
  assert.deepEqual(detailAfterFailure.definition, first.definition)
  assert.ok(fake.registered.get('hc-review').plugins.find((item) => item.id === 'tool-registry-native').config.allow.includes('glob'))
  const second = await service.save(replacement, first.revision, 'human')
  assert.equal(second.presetId, 'hc-review')
  assert.equal(second.version, first.version + 1)
  assert.deepEqual([...fake.registered.keys()], ['hc-review'])
  assert.deepEqual(fake.registered.get('hc-review').plugins.find((item) => item.id === 'tool-registry-native').config.allow, ['read'])
  const reopened = host(root)
  const history = start(reopened.ctx, file)
  for (let i = 0; i < 100 && !reopened.registered.has('hc-review'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  assert.ok(reopened.registered.has('hc-review'))
  assert.deepEqual((await history.detail('review')).current.definition, second.definition)
  const { presets } = await history.catalog()
  assert.deepEqual(presets.filter(({ source }) => source === 'harness').map(({ id, source }) => ({ id, source })), [
    { id: 'hc-review', source: 'harness' },
  ])
  for (const preset of presets.filter(({ source }) => source === 'harness')) {
    assert.ok(preset.components.some(({ entryId, name, status }) => entryId === 'compaction:compaction-basic' &&
      name === '@deepseek-ai/dsh-compaction-basic' && status === 'ready'))
    assert.ok(preset.components.every(({ name }) => name !== 'cordis:group'))
  }
  assert.doesNotMatch(JSON.stringify(presets), /Use {{model}}/)
  for (const dispose of reopened.lifecycle.disposed) dispose?.()
  for (const dispose of fake.lifecycle.disposed) dispose?.()
})

test('agent HTTP handlers reject unauthorized or cross-origin callers before touching state', async () => {
  let writes = 0
  const handlers = createAgentHandlers({}, {
    async save() { writes += 1; return { ok: true } },
    async remove(id, revision) { writes += 1; return { id, revision } },
  })
  for (const path of ['activate', 'archive', 'restore']) assert.equal(handlers[`POST /agents/${path}`], undefined)
  const post = handlers['POST /agents/save']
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
  const remove = handlers['POST /agents/delete']
  const target = { id: 'review', expectedRevision: 7 }
  await remove(req, denied, url, target, { principal: { kind: 'share-viewer' } })
  assert.equal(denied.status, 403)
  assert.equal(writes, 1)
  await remove(req, allowed, url, target, owner)
  assert.deepEqual(allowed.body.value, { id: 'review', revision: 7 })
  assert.equal(writes, 2)
})

test('save and recovery keep the exact inherited tool name and reject session-only choices', async (t) => {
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
  const version = await service.save(chosen, 0, 'human')
  const rejected = await service.preview({ ...chosen, tools: ['session_only'] })
  assert.equal(rejected.diagnostics.some(({ code }) => code === 'unsupported-tool'), true)
  const preview = await service.preview(chosen)
  assert.deepEqual(preview.diagnostics.filter(({ severity }) => severity === 'error'), [])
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
  const active = stored.profiles.web.entries[0]
  active.definition.tools = [...names, 'unknown_tool'].sort()
  active.current.inheritedTools = active.definition.tools
  await writeFile(file, JSON.stringify(stored))
  await assert.rejects(createAgentStore(file).view('web'), { code: 'agent-store-unreadable' })
})

test('reviewed native-allow hosts keep registration and launch available', async (t) => {
  for (const runtime of ['0.3.0-rc.4', '0.4.0-rc.1', '0.4.0-rc.2']) {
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
    assert.equal(saved.version, 1)
    assert.ok(fake.registered.has(saved.presetId))
    for (const dispose of fake.lifecycle.disposed) dispose?.()
  }
})

test('unreviewed host version and mismatched native registry stay unavailable', async (t) => {
  for (const [runtime, nativeVersion] of [['0.4.0-rc.3', '0.4.0-rc.3'], ['0.4.0-rc.1', '0.3.0-rc.4']]) {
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
    assert.match(warning.message, /0\.3\.0-rc\.1、0\.3\.0-rc\.4、0\.4\.0-rc\.1、0\.4\.0-rc\.2/)
    await assert.rejects(() => service.save(draft(), 0, 'human'), { code: 'invalid-agent-definition' })
    for (const dispose of fake.lifecycle.disposed) dispose?.()
  }
})

test('built-in child preset availability follows the reviewed host set', async (t) => {
  const expected = {
    '0.3.0-rc.1': { standard: 'available', minimal: 'available', ptc: 'available', chat: 'available', plan: 'unverified' },
    '0.3.0-rc.4': { standard: 'available', minimal: 'available', ptc: 'available', chat: 'blocked', plan: 'unverified' },
    '0.4.0-rc.1': { standard: 'available', minimal: 'available', ptc: 'available', chat: 'blocked', plan: 'unverified' },
    '0.4.0-rc.2': { standard: 'available', minimal: 'available', ptc: 'available', chat: 'blocked', plan: 'unverified' },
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
