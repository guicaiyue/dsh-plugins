import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.argv.length !== 3) {
  console.error('Usage: node mcp-preset.mjs <DSH install node_modules/@deepseek-ai>')
  process.exit(2)
}
const base = resolve(process.argv[2])
const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const fixture = fileURLToPath(new URL('./mcp-preset-fixture.cjs', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'harness-context-probe-'))
process.env.HOME = join(root, 'user')
process.env.DSH_HOME = join(root, 'data')
process.env.DSH_TELEMETRY_DISABLED = '1'
for (const dir of [process.env.HOME, process.env.DSH_HOME, join(root, 'work')]) mkdirSync(dir)
process.chdir(join(root, 'work'))
const { runProfile } = await import(join(base, 'dsh/lib/profile-boot.js'))
const { loadLayeredEnv } = await import(join(base, 'dsh-app-boot/lib/index.js'))
const { prepareAgentService } = await import(join(repo, 'modules/context-domains/src/host/agents/service.ts'))
const { emptyDocument } = await import(join(repo, 'modules/context-domains/src/host/store.ts'))
const { newAgentDefinition } = await import(join(repo, 'modules/context-domains/src/shared/agents/types.ts'))
const { createPresetMasker } = await import(join(repo, 'modules/context-domains/src/host/preset-hide.ts'))
const { ctx } = await runProfile({
  profile: 'web', patchFiles: [], args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
  environment: loadLayeredEnv('dsh'),
})
const log = (event, result) => console.log('LAB', event, JSON.stringify(result))
try {
  let modelSteps = 0
  const { createUserMessage } = await import(join(base, 'dsh-llm/lib/index.js'))
  ctx.on('agent/request', () => { modelSteps++; throw Error('model disabled') }, { prepend: true })
  const state = { document: emptyDocument }
  const file = join(root, 'agents.json')
  const runtime = prepareAgentService(ctx, state, file)
  const service = runtime.start(createPresetMasker({ ctx, store: state, managedKeep: runtime.managedKeep }))
  const unregisterMcp = ctx.mcpManager.register('probe', {
    transport: 'stdio', command: process.execPath, args: [fixture], cwd: process.cwd(),
  })
  await ctx.mcpManager.whenSettled(AbortSignal.timeout(5000))
  assert.equal(ctx.mcpManager.list().find(row=>row.name === 'probe')?.status.state, 'connected')
  for (const name of ['fixture-keep', 'fixture-hidden']) {
    const dir = join(process.env.DSH_HOME, 'skills', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'SKILL.md'), ['---', 'name: ' + name, 'description: local fixture', '---', name].join('\n'))
  }
  const catalog = await service.catalog()
  log('directory', {
    mcp: catalog.toolInventory.mcpServers.find(({ name }) => name === 'probe'),
    fixtureSkills: catalog.skills.filter(({ name }) => name.startsWith('fixture-')).map(({ name, source }) => [name, source]),
  })
  assert.deepEqual(catalog.toolInventory.mcpServers.find(({ name }) => name === 'probe').tools, ['mcp__probe__Hidden', 'mcp__probe__Lookup'])
  assert.deepEqual(catalog.skills.filter(({ name }) => name.startsWith('fixture-')).map(({ name }) => name).sort(), ['fixture-hidden', 'fixture-keep'])
  const definition = {
    ...newAgentDefinition(), id: 'probe', name: 'probe', persona: { prefix: 'Validation', suffix: '' },
    tools: ['mcp__probe__Lookup'], plugins: [],
    skills: { mode: 'pick', keep: ['fixture-keep'] },
  }
  const save = await service.save(definition, 0, 'human')
  const preview = await service.preview(definition)
  assert.deepEqual(preview.diagnostics.filter(x => x.severity === 'error'), [])
  const expectedTools = ['mcp__probe__Lookup', 'preset_subagent', 'skill']
  assert.deepEqual(preview.derivedTools, expectedTools)
  await service.activate('probe', save.revision, preview.digest)
  const launch = await service.launch('probe-session', { id: 'probe', version: 1 }, { cwd: process.cwd() })
  const agent = ctx.agents.get(launch.sessionId)
  const tools = ctx.tools.getAll(agent).map(t => t.name).sort()
  assert.deepEqual(tools, expectedTools)
  assert.equal(ctx.tools.get('mcp__probe__Hidden', agent), undefined)
  if (!agent.model.current()) await agent.model.select({ provider: 'mock', model: 'mock' })
  agent.steer(createUserMessage({ content: [{ type: 'text', text: 'fixture' }], source: { kind: 'user' } }))
  for (let attempt = 0; modelSteps === 0 && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 25))
  const inspection = await service.inspect(agent.id)
  const visible = inspection.skills.filter(({ modelInvocable, hidden }) => modelInvocable && !hidden).map(({ name }) => name)
  log('inspected session', { status: launch.status, tools, visible })
  assert.deepEqual(visible, ['fixture-keep'])
  assert.equal(modelSteps, 1)
  assert.deepEqual(inspection.step?.tools, expectedTools)
  log('model request blocked before dispatch', modelSteps)
  log('PASS', true)
  await unregisterMcp()
} catch (error) {
  log('failure', [error.code, error.message, error.stack?.split('\n').slice(1, 4)])
  process.exitCode = 1
} finally {
  // The transient host is terminated below.
  process.chdir(tmpdir())
  rmSync(root, { recursive: true, force: true })
}
process.exit(process.exitCode ?? 0)
