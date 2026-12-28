import assert from 'node:assert/strict'
import test from 'node:test'
import { newAgentDefinition } from '../src/shared/agents/types.ts'
import { newAgentDefinitionWithSessionDefaults } from '../src/shared/agents/session-defaults.ts'
import { validateAgentDefinition } from '../src/shared/agents/validation.ts'
import { buildNativePreset, reportSources } from '../src/host/agents/compiler.ts'

const nativeOption = (name, source = 'tool-fs') => ({
  name, source, available: true, writes: false, sourceKind: 'native', control: 'assemble',
})
const context = newAgentDefinition().context

test('new draft defaults only include available native read-only tools and directory instructions', () => {
  const catalog = {
    capabilities: { directoryInstructions: true, compaction: true },
    tools: [
      nativeOption('read'), nativeOption('grep', 'tool-fs-search'),
      { ...nativeOption('glob', 'tool-fs-search'), available: false },
      nativeOption('glob', 'a-third-party-plugin'),
      nativeOption('write'), nativeOption('bash'), nativeOption('mcp__test__example'),
    ],
  }
  const definition = newAgentDefinitionWithSessionDefaults(catalog)
  assert.deepEqual(definition.tools, ['read', 'grep'])
  assert.deepEqual(definition.context, { ...context, compaction: true })
  assert.deepEqual(definition.skills, { mode: 'off' })
  assert.deepEqual(newAgentDefinition().tools, [])
  assert.deepEqual(newAgentDefinition().context, context)
  assert.deepEqual(newAgentDefinitionWithSessionDefaults(null).tools, [])
  assert.deepEqual(newAgentDefinitionWithSessionDefaults(null).context, { ...context, instructions: false })
})

test('explicitly disabled compaction survives normalization and independently changes preset rows and evidence', () => {
  const selected = { ...newAgentDefinition(), id: 'probe', name: 'Probe', persona: { prefix: 'Probe', suffix: '' },
    tools: ['glob', 'read'], context: { ...context, compaction: false } }
  const { definition } = validateAgentDefinition(selected)
  assert.equal(definition.context.compaction, false)
  assert.ok(validateAgentDefinition({ ...selected, context: { ...context, compaction: 'off' } }).diagnostics.some(({ path, severity }) =>
    path === 'context.compaction' && severity === 'error'))
  const options = { platformTool: 'bash', compaction: true }
  const compiled = buildNativePreset(definition, 1, options)
  assert.equal(compiled.plugins.some(({ id }) => id === 'compaction'), false)
  assert.deepEqual(compiled.plugins.find(({ id }) => id === 'tool-registry-native').config.allow, ['glob', 'preset_subagent', 'read'])
  const original = { ...definition, context }
  assert.deepEqual(validateAgentDefinition(original).definition.context, context)
  assert.equal(buildNativePreset(original, 1, options).plugins.some(({ id }) => id === 'compaction'), true)
  const offEvidence = reportSources(definition, options).find(({ path }) => path === 'context.compaction')
  assert.equal(offEvidence.status, 'expected')
  assert.match(offEvidence.detail, /关闭/)
  const unavailableEvidence = reportSources(original, { ...options, compaction: false }).find(({ path }) => path === 'context.compaction')
  assert.equal(unavailableEvidence.status, 'unknown')
})
