import assert from 'node:assert/strict'
import test from 'node:test'
import { readPresetCompositions } from '../src/host/agents/preset-composition.ts'
import { readPresetTools, readToolInventory } from '../src/host/agents/tool-inventory.ts'
import { newAgentDefinition } from '../src/shared/agents/types.ts'

test('Preset composition captures only its own catalog and strips private metadata', async () => {
  const standardKey = {}
  const customKey = {}
  const touched = []
  const releases = []
  const services = {
    tools: { getAll(key) {
      const names = key === standardKey ? ['skill', 'read', 'mcp__desk__Query', 'mcp__unknown__Ping']
        : key === customKey ? ['skill', 'grep', 'glob', 'agent_config', 'preset_subagent', 'private/invalid'] : ['profile_only', 'mcp__offline__Query']
      return names.map((name) => ({ name, description: 'private-tool-definition' }))
    } },
    skills: { async snapshot({ scope, cwd }) {
      assert.equal(cwd, '/private/project')
      const rows = scope === standardKey ? [
        { name: 'standalone', provider: 'filesystem', source: 'user-dsh' },
        { name: 'bundled', source: 'bundled' },
        { name: 'private-provider-skill', provider: '/private/directory', path: '/private/directory/SKILL.md' },
      ] : scope === customKey ? [
        { name: 'custom-only', source: 'custom' }, { name: 'standalone', source: 'user-dsh' },
      ] : [{ name: 'profile-only', source: 'user-dsh' }]
      return {
        complete: scope !== customKey,
        skills: rows.map((row) => ({ ...row, description: 'private-skill-description', whenToUse: 'private-skill-body' })),
      }
    } },
    mcpManager: { list: () => [
      { name: 'desk', configured: true, status: { state: 'connected', toolCount: 900 }, token: 'private-mcp-token' },
      { name: 'offline', configured: true, status: { state: 'disabled' } },
    ] },
    agentPresets: { async acquireScope(id) {
      touched.push(id)
      if (id !== 'custom') throw new Error('private-scope-error')
      return { key: customKey, async [Symbol.asyncDispose]() { releases.push(id) } }
    } },
  }
  const presets = [
    { id: 'standard', status: 'ready', components: [{ name: '@deepseek-ai/dsh-tool-fs', status: 'ready' }] },
    { id: 'custom', status: 'ready' },
    { id: 'unread', status: 'ready' },
    { id: 'broken', status: 'broken' },
  ]
  await readPresetCompositions({ get: (name) => services[name] }, presets, {
    standardScope: standardKey, cwd: '/private/project', hidden: new Set(['bundled']),
    definitions: new Map([['custom', { ...newAgentDefinition(), tools: ['glob'], skills: { mode: 'pick', keep: ['custom-only'] } }]]),
    toolPolicy: 'scoped-restrict', plugins: [], overrides: {},
  })
  const [standard, custom, unread, broken] = presets.map((preset) => preset.composition)
  assert.deepEqual(touched, ['custom', 'unread'])
  assert.deepEqual(releases, ['custom'])
  assert.equal(unread, undefined)
  assert.equal(broken, undefined)
  assert.equal(standard.skillsComplete, true)
  assert.equal(standard.skills.find(({ name }) => name === 'standalone').source, 'user-dsh')
  assert.equal(custom.skillsComplete, false)
  assert.deepEqual(standard.skills.map(({ name, state }) => [name, state]), [
    ['bundled', 'hidden'], ['private-provider-skill', 'listed'], ['standalone', 'listed'],
  ])
  assert.deepEqual(custom.skills.map(({ name, state }) => [name, state]), [
    ['custom-only', 'listed'], ['standalone', 'hidden'],
  ])
  assert.equal(standard.tools.find((tool) => tool.name === 'read').source, '@deepseek-ai/dsh-tool-fs')
  assert.equal(standard.tools.find((tool) => tool.name === 'mcp__unknown__Ping').sourceKind, 'unknown')
  assert.deepEqual(standard.mcpServers, [{ name: 'desk', state: 'connected', configured: true, tools: ['mcp__desk__Query'] }])
  assert.deepEqual(custom.mcpServers, [])
  assert.equal(custom.toolsComplete, false)
  assert.deepEqual(custom.tools.map(({ name }) => name), ['glob', 'skill'])
  assert.doesNotMatch(JSON.stringify(presets), /profile_only|profile-only|private-(?:tool|skill|mcp|scope)|\/private\//)
})

test('tool observations omit unsafe names and do not authenticate the reserved delegation name', async () => {
  const ctx = { get: (name) => name === 'tools' ? { getAll: () => [
    { name: 'glob' }, { name: 'preset_subagent' }, { name: '/private/path' }, { name: null },
  ] } : undefined }
  const scope = readPresetTools(ctx, {}, undefined, [], { available: false, servers: [] }, new Set(['glob']))
  assert.deepEqual(scope.tools.map(({ name }) => name), ['glob'])
  assert.equal(scope.toolsComplete, false)
  const directory = await readToolInventory(ctx, {
    supported: true, policy: 'native-allow', modules: new Set(['tool-fs-search']), options: { platformTool: 'bash' },
  }, { full: false })
  assert.equal(directory.toolInventory.complete, false)
  assert.equal(directory.toolInventory.observedCount, 1)
  assert.equal(directory.tools.find(({ name }) => name === 'preset_subagent').observedIn, undefined)
})
