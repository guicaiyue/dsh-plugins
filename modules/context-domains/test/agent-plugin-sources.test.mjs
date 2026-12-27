import assert from 'node:assert/strict'
import test from 'node:test'
import { togglePlugin, withAbilitySelections } from '../src/client/agents/plugin-selection.ts'
import { buildNativePreset, compileAgent } from '../src/host/agents/compiler.ts'
import { presetPluginOptions } from '../src/host/agents/plugin-sources.ts'
import { newAgentDefinition } from '../src/shared/agents/types.ts'

const memory = 'include:harness-memory'
const native = { name: 'read', category: 'files', source: 'tool-fs', sourceKind: 'native', available: true }
const horon = { name: 'horon', category: 'other', source: 'dsh-harness/memory', sourceKind: 'plugin', entryId: memory, control: 'allow', available: true }
const mcp = { name: 'mcp__desk__Query', category: 'other', source: 'desk', sourceKind: 'mcp', control: 'allow', available: true }
const skill = { name: 'horon-project', level: 'plugin', entryId: memory, modelInvocable: true, observedIn: ['profile'] }
const projectSkill = { name: 'check-format', level: 'project', modelInvocable: true }
const infos = [
  { moduleName: 'dsh-harness/memory', entryId: memory, enabled: true },
  { moduleName: 'dsh-harness/credentials', entryId: 'credentials', enabled: true },
  { moduleName: 'dsh-harness/offline', entryId: 'offline', enabled: false },
  { moduleName: 'dsh-harness/unknown', entryId: 'unknown' },
]
const capabilities = { skillPick: true, registration: true }
const catalog = {
  capabilities, tools: [native, mcp, horon], skills: [skill, projectSkill], skillsComplete: true, diagnostics: [],
  plugins: presetPluginOptions(infos, [skill], [native, mcp, horon], true),
}
const options = { platformTool: 'bash', compaction: false }
const draft = {
  ...newAgentDefinition(), id: 'plugin-probe', name: 'Plugin probe', persona: { prefix: 'Probe', suffix: '' },
  usage: ['child'], tools: [mcp.name], skills: { mode: 'pick', keep: [projectSkill.name] }, plugins: [],
}

test('plugin source status and availability are separate, and selections retain explicit tool opt-outs', () => {
  const rows = new Map(catalog.plugins.map((row) => [row.entryId, row]))
  assert.equal(rows.get(memory).selectable, true)
  assert.equal(rows.get('credentials').status, 'enabled')
  assert.equal(rows.get('credentials').selectable, false)
  assert.equal(rows.get('offline').status, 'disabled')
  assert.equal(rows.get('unknown').status, 'unknown')
  let definition = { ...draft, ...togglePlugin(draft, catalog, memory, true) }
  assert.deepEqual(definition.tools, [horon.name, mcp.name])
  assert.deepEqual(definition.skills.keep, [projectSkill.name, skill.name])
  definition = { ...definition, ...withAbilitySelections(definition, catalog, { tools: [mcp.name] }) }
  definition = { ...definition, ...togglePlugin(definition, { ...catalog, skills: [], tools: [] }, memory, false) }
  assert.deepEqual(definition.tools, [mcp.name])
  assert.deepEqual(definition.skills.keep, [projectSkill.name])
  definition = { ...definition, ...togglePlugin(definition, catalog, memory, true) }
  assert.deepEqual(definition.tools, [mcp.name])
  assert.deepEqual(definition.skills.keep, [projectSkill.name, skill.name])
  const preview = compileAgent(definition, catalog, [], options)
  assert.deepEqual(preview.diagnostics.filter((row) => row.severity === 'error'), [])
  assert.deepEqual(preview.derivedTools, [mcp.name, 'skill'])
  assert.ok(preview.sources.some((row) => row.path === 'plugins' && row.source === memory))
  const preset = buildNativePreset(preview.definition, 1, options)
  assert.ok(!preset.plugins.some((row) => row.name === 'dsh-harness/memory'))
  assert.deepEqual(preset.plugins.find((row) => row.id === 'tool-registry-native').config.allow, [mcp.name, 'skill'])
})

test('changed provider or disabled source blocks new activation and old drafts retain their meaning', () => {
  const definition = { ...draft, ...togglePlugin(draft, catalog, memory, true) }
  assert.equal(compileAgent(definition, catalog, [], options).diagnostics.some((row) => row.severity === 'error'), false)
  const changed = { ...catalog, skills: [{ ...skill, entryId: 'rebound' }, projectSkill] }
  assert.ok(compileAgent(definition, changed, [], options).diagnostics.some((row) => row.code === 'plugin-skill-source-changed'))
  const unavailable = { ...catalog, plugins: presetPluginOptions([], [], [], true) }
  assert.ok(compileAgent(definition, unavailable, [], options).diagnostics.some((row) => row.code === 'plugin-source-unavailable'))
  const { plugins, ...legacy } = definition
  const preview = compileAgent(legacy, catalog, [], options)
  assert.ok(!('plugins' in preview.definition))
  assert.deepEqual(preview.definition.tools, [horon.name, mcp.name])
})
