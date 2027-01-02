import assert from 'node:assert/strict'
import test from 'node:test'
import { createStepObserver } from '../src/host/agents/step-observer.ts'
import { readToolInventory } from '../src/host/agents/tool-inventory.ts'

const build = {
  supported: true, policy: 'native-allow', modules: new Set(['tool-fs', 'tool-present', 'tool-skill']),
  options: { platformTool: 'bash', compaction: false },
}
const definitions = (...names) => names.map((name) => ({ name, description: 'private-tool-description' }))

test('the reserved delegation tool is observed only in a session with a verified registration', async () => {
  const agent = { id: 'verified-session', ctx: {} }
  const ctx = { get: (name) => name === 'tools' ? { getAll: () => definitions('glob', 'preset_subagent') } : undefined }
  const toolList = async (hasOwnedDelegation) => (await readToolInventory(ctx, build, {
    agent, hasOwnedDelegation,
  })).tools.filter((tool) => tool.observedIn?.includes('当前会话')).map(({ name }) => name).sort()
  assert.deepEqual(await toolList(() => false), ['glob'])
  assert.deepEqual(await toolList((scope) => scope === agent), ['glob', 'preset_subagent'])
})

test('inventory counts observed names and keeps exact control distinct from source inference', async () => {
  const key = {}
  const agent = { id: 'private-session-id', ctx: {} }
  let releases = 0
  const services = {
    tools: { getAll(scope) {
      if (scope === key) return definitions('read', 'skill', 'subagent', 'subagent_fork', 'list_subagent_models', 'unknown', 'mcp__desk__scoped')
      if (scope === agent) return definitions('read', 'session_tool', 'horon')
      return definitions('horon', 'mcp__desk__Query', 'mcp__offline__Call', 'mcp__ambigu_ous__Call', 'profile_other')
    } },
    agentPresets: {
      async acquireScope(id) {
        assert.equal(id, 'standard')
        return { key, async [Symbol.asyncDispose]() { releases++ } }
      },
      composedPreset() { return 'standard' },
    },
    agents: { list: () => [agent] },
    pluginManager: { listPlugins: async () => [
      { entryId: 'include:harness-memory', moduleName: 'dsh-harness/memory', enabled: true, config: { secret: 'private-plugin-config' } },
    ] },
    mcpManager: { list: () => [
      { name: 'desk', configured: true, authorization: { token: 'private-oauth' }, status: { state: 'connected', toolCount: 2 } },
      { name: 'offline', configured: true, status: { state: 'failed', lastError: 'private-error' } },
      ...['ambigu.ous', 'ambigu_ous'].map((name) => ({ name, configured: true, status: { state: 'connected' } })),
    ] },
  }
  const ctx = { get: (name) => services[name] }
  const presets = [{ id: 'standard', components: [
    { name: '@deepseek-ai/dsh-tool-fs', entryId: 'fs', status: 'ready' },
    ...['tool-subagent', 'tool-subagent-fork'].map((entryId) =>
      ({ name: '@deepseek-ai/dsh-tool-subagent', entryId, status: 'ready' })),
  ] }]
  const directory = await readToolInventory(ctx, build, { presets })
  const row = (name) => directory.tools.find((tool) => tool.name === name)
  assert.equal(releases, 1)
  assert.equal(directory.toolInventory.complete, true)
  assert.equal(directory.toolInventory.observedCount, 13)
  assert.equal(row('list_subagent_models').entryId, 'tool-subagent')
  assert.equal(row('list_subagent_models').available, false)
  assert.equal(row('present').observedIn, undefined)
  assert.equal(row('read').entryId, 'fs')
  assert.equal(row('subagent').entryId, 'tool-subagent')
  assert.equal(row('subagent_fork').entryId, 'tool-subagent-fork')
  assert.equal(row('unknown').control, 'observe')
  assert.equal(row('mcp__desk__Query').control, 'allow')
  assert.equal(row('mcp__desk__Query').sourceEvidence, 'inferred')
  assert.equal(row('mcp__desk__scoped').control, 'observe')
  assert.equal(row('mcp__offline__Call').available, false)
  assert.equal(row('mcp__ambigu_ous__Call').available, false)
  assert.equal(row('horon').control, 'allow')
  assert.equal(row('horon').entryId, 'include:harness-memory')
  assert.equal(row('horon').sourceEvidence, 'inferred')
  assert.equal(row('session_tool').available, false)
  assert.equal(directory.toolInventory.contributions.some((entry) => entry.name === 'horon-project'), true)
  assert.doesNotMatch(JSON.stringify(directory), /private-.*?["]/)
  const session = await readToolInventory(ctx, build, { agent, presets })
  assert.deepEqual(session.toolInventory.scopes, ['当前会话'])
  const scopedHoron = session.tools.find(({ name }) => name === 'horon')
  assert.equal(scopedHoron.sourceEvidence, 'inferred')
  assert.equal(scopedHoron.entryId, 'include:harness-memory')
  assert.equal(scopedHoron.available, false)
  assert.equal(session.tools.some(({ name }) => name === 'mcp__desk__Query'), false)
  const compact = await readToolInventory(ctx, build, { full: false })
  assert.equal(releases, 1)
  assert.deepEqual(compact.toolInventory.scopes, ['profile'])
  assert.equal(compact.tools.find(({ name }) => name === 'mcp__desk__Query').available, true)
  const unsupported = await readToolInventory(ctx, { ...build, policy: 'scoped-restrict' }, { full: false })
  assert.equal(unsupported.tools.find(({ name }) => name === 'mcp__desk__Query').available, false)
  assert.equal(unsupported.tools.find(({ name }) => name === 'horon').available, false)
  assert.equal(unsupported.tools.find(({ name }) => name === 'present').available, false)
})

test('failed registry reads and leases report incomplete discovery without fabricating tools', async () => {
  const ctx = { get(name) {
    if (name === 'tools') return { getAll: () => { throw Error('private registry failure') } }
    if (name === 'agentPresets') return { acquireScope: async () => { throw Error('private lease failure') } }
  } }
  const directory = await readToolInventory(ctx, build)
  assert.equal(directory.toolInventory.complete, false)
  assert.equal(directory.toolInventory.observedCount, 0)
  assert.deepEqual(directory.toolInventory.scopes, [])
  assert.equal(directory.toolInventory.mcpAvailable, false)
  assert.equal(directory.tools.some(({ observedIn }) => observedIn?.length), false)
  assert.doesNotMatch(JSON.stringify(directory), /private/)
})

test('step observer retains tool names and safe source metadata for successfully preprocessed steps only', () => {
  const observer = createStepObserver()
  const agent = { id: 'session' }
  observer.capture({ agent, toolStep: { declarations: definitions('read') } })
  observer.record(agent, { kind: 'reject' })
  assert.equal(observer.get(agent), undefined)
  observer.capture({ agent, toolStep: { declarations: definitions('read', 'mcp__desk__Query') } })
  observer.record(agent, {
    kind: 'enter',
    messages: [
      { source: { kind: 'skill-catalog', entries: ['private-catalog-description'] }, content: 'private-content' },
      { source: { kind: 'skill-invocation', name: 'horon-project' } },
      { source: { kind: 'horon', summary: 'private-summary' } },
      { source: { kind: 'user' }, content: 'private-user' },
    ],
  })
  const observation = observer.get(agent)
  assert.deepEqual(observation.step.tools, ['mcp__desk__Query', 'read'])
  assert.deepEqual(observation.contributions.map(({ name }) => name), ['skill-catalog', 'skill-invocation · horon-project', 'Horon 提醒'])
  assert.doesNotMatch(JSON.stringify(observation), /private/)
  observer.clear(agent)
  assert.equal(observer.get(agent), undefined)
})

test('only active first-party sources observed in Profile may contribute the reviewed design and Preset tools', async () => {
  const pluginInfos = [
    { entryId: 'include:harness-shell', moduleName: 'dsh-harness/shell', enabled: true },
    { entryId: 'include:harness-context', moduleName: 'dsh-harness/context', enabled: true },
    { entryId: 'include:harness-distribution', moduleName: 'dsh-harness/distribution', enabled: true },
  ]
  const ctx = { get: (name) => name === 'tools' ? {
    getAll: () => definitions('design_library', 'agent_config', 'plugin_updater'),
  } : undefined }
  const options = { full: false, pluginInfos }
  const inventory = await readToolInventory(ctx, build, options)
  const tool = (name) => inventory.tools.find((row) => row.name === name)
  assert.equal(tool('design_library').control, 'allow')
  assert.equal(tool('design_library').writes, true)
  assert.match(tool('design_library').reason, /创建、修改和删除用户资料/)
  assert.equal(tool('agent_config').control, 'allow')
  assert.equal(tool('agent_config').writes, false)
  assert.match(tool('agent_config').reason, /预览/)
  assert.equal(tool('plugin_updater').control, 'observe')
  assert.equal(tool('plugin_updater').available, false)
  const older = await readToolInventory(ctx, { ...build, policy: 'scoped-restrict' }, options)
  assert.ok(older.tools.filter(({ name }) => ['design_library', 'agent_config'].includes(name)).every(({ control }) => control === 'observe'))
  const unverified = await readToolInventory(ctx, build, { full: false, pluginInfos: [
    { entryId: 'include:harness-shell', moduleName: 'third-party/shell', enabled: true },
    { entryId: 'include:harness-context', moduleName: 'dsh-harness/context', enabled: false },
  ] })
  assert.ok(unverified.tools.filter(({ name }) => ['design_library', 'agent_config'].includes(name)).every(({ control }) => control === 'observe'))
})

test('lightweight previews resolve reviewed Profile tool sources without Horon or a supplied plugin directory', async () => {
  let pluginReads = 0
  const plugins = [
    { entryId: 'include:harness-shell', moduleName: 'dsh-harness/shell', enabled: true },
    { entryId: 'include:harness-context', moduleName: 'dsh-harness/context', enabled: true },
  ]
  const ctx = { get: (service) => ({
    tools: { getAll: () => definitions('design_library', 'agent_config') },
    pluginManager: { listPlugins: () => { pluginReads++; return plugins } },
  })[service] }
  const { tools } = await readToolInventory(ctx, build, { full: false })
  assert.equal(pluginReads, 1)
  assert.deepEqual(tools.filter(({ control }) => control === 'allow').map(({ name, entryId }) => [name, entryId]), [
    ['agent_config', 'include:harness-context'],
    ['design_library', 'include:harness-shell'],
  ])
})

test('agent_config only exposes visible summaries and preview, never writes', async () => {
  const { registerAgentConfigTool } = await import('../src/host/agents/tool.ts')
  let tool
  const ctx = { get: (name) => name === 'tools' ? { register(def) { tool = def } } : undefined }
  const summary = { id: 'helper', activeVersion: 2, usage: ['child'], status: 'ready' }
  const detail = { ...summary, definition: { persona: 'private' } }
  let writes = 0
  const agents = {
    list: async () => [detail], detail: async () => detail,
    preview: async () => ({ diagnostics: [], diff: 'private' }),
    save() { writes++ }, remove() { writes++ },
  }
  const visible = new Map([['helper', 1]])
  const entries = new Map([['helper', { activeScoped: true, activeVersion: 2 }]])
  registerAgentConfigTool(ctx, agents, async () => ({ entries, visible }))
  assert.equal(tool.name, 'agent_config')
  assert.deepEqual(tool.parameters.properties.action.enum, ['list', 'describe', 'preview'])
  const call = async (action) => JSON.parse(await tool.execute({ action, id: 'helper', definition: {} }))
  assert.deepEqual((await call('list')).value, [])
  assert.equal((await call('describe')).error.code, 'agent-not-found')
  visible.set('helper', 2)
  assert.deepEqual((await call('list')).value, [summary])
  assert.deepEqual((await call('describe')).value, summary)
  assert.deepEqual((await call('preview')).value, { diagnostics: [] })
  for (const action of ['save_draft', 'save', 'delete', 'activate', 'archive', 'restore']) {
    assert.equal((await call(action)).error.code, 'bad-request')
  }
  assert.equal(writes, 0)
})
