import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'

// Run from a clean process with a path to the host's node_modules/@deepseek-ai.
// This probe boots an isolated host. Its request and pre-step hooks prevent model calls.
const base = resolve(process.argv[2])
const repo = fileURLToPath(new URL('../../../../', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'harness-child-preset-'))
const cwd = join(root, 'work')
process.env.HOME = join(root, 'user')
process.env.DSH_HOME = join(root, 'data')
process.env.DSH_TELEMETRY_DISABLED = '1'
for (const dir of [process.env.HOME, process.env.DSH_HOME, cwd]) mkdirSync(dir)
process.chdir(cwd)

const { runProfile } = await import(join(base, 'dsh/lib/profile-boot.js'))
const { loadLayeredEnv } = await import(join(base, 'dsh-app-boot/lib/index.js'))
const source = join(repo, 'modules/context-domains/src')
const { prepareAgentService } = await import(join(source, 'host/agents/service.ts'))
const { emptyDocument } = await import(join(source, 'host/store.ts'))
const { newAgentDefinition } = await import(join(source, 'shared/agents/types.ts'))
const { createPresetMasker } = await import(join(source, 'host/preset-hide.ts'))

let exit = 0
try {
  const { ctx } = await runProfile({
    profile: 'web', patchFiles: [], args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
    environment: loadLayeredEnv('dsh'),
  })
  let modelRequests = 0
  let child
  let childTools
  ctx.on('agent/request', () => { modelRequests++; throw Error('Model disabled by probe') }, { prepend: true })
  ctx.on('agent/pre-step', () => { throw Error('Model step disabled by probe') }, { prepend: true })
  const state = { document: emptyDocument }
  const runtime = prepareAgentService(ctx, state, join(root, 'agents.json'))
  const service = runtime.start(createPresetMasker({ ctx, store: state, managedKeep: runtime.managedKeep }))
  const collision = {
    name: 'preset_subagent',
    description: 'Foreign Profile tool with the same name.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'string' }, render: () => [] },
    async execute() { throw Error('Foreign Profile fixture must never execute') },
  }
  const disposeCollision = ctx.tools.register(collision)
  ctx.on('agent/created', ({ agent }) => {
    if (agent.session.header.origin !== 'subagent') return
    child = agent
    childTools = ctx.tools.getAll(agent).map((tool) => tool.name).sort()
  })

  const activate = async (id, extra) => {
    const definition = { ...newAgentDefinition(), id, name: id, persona: { prefix: 'Fixture only', suffix: '' }, ...extra }
    const save = await service.save(definition, 0, 'human')
    const preview = await service.preview(definition)
    assert.deepEqual(preview.diagnostics.filter((item) => item.severity === 'error'), [])
    return service.activate(id, save.revision, preview.digest)
  }
  await activate('fixture-main', { delegation: { mode: 'native', maxDepth: 1 } })
  await activate('fixture-legacy', { usage: ['child'] })
  await activate('fixture-global', { usage: ['child'], tools: ['glob', 'grep'], childScope: { mode: 'global' } })
  await activate('fixture-local', { usage: ['child'], childScope: { mode: 'local', parents: ['dsh:standard'] } })
  await activate('fixture-bound', { usage: ['child'], childScope: { mode: 'local', parents: ['custom:fixture-main'] } })
  for (const original of ['fixture-global', 'fixture-local']) {
    const { definition } = await service.copyPreset(`hc-${original}-v1`, `${original}-copy`)
    assert.deepEqual(definition.childScope, { mode: 'local', parents: [] })
  }

  const native = ctx.agents.get((await ctx.sessionController.create({ cwd, agentPreset: 'standard' })).sessionId)
  const builtins = new Map()
  for (const id of ['chat', 'minimal', 'ptc']) {
    const session = ctx.agents.get((await ctx.sessionController.create({ cwd, agentPreset: id })).sessionId)
    builtins.set(id, session)
  }
  const launched = await service.launch('child-preset-probe', { id: 'fixture-main', version: 1 }, { cwd })
  assert.equal(launched.status, 'ready', JSON.stringify(launched.diagnostics))
  const custom = ctx.agents.get(launched.sessionId)
  if (!native.model.current()) await native.model.select({ provider: 'mock', model: 'mock' })
  const find = (name, agent) => ctx.tools.registrations?.get(name, agent) ?? ctx.tools.get(name, agent)
  const tool = (agent) => find('preset_subagent', agent)
  assert.ok(find('subagent', native))
  assert.ok(find('subagent', custom))
  assert.ok(tool(native), 'standard tool registration')
  assert.ok(tool(custom), 'custom tool registration')
  assert.notEqual(tool(custom), collision)
  assert.ok(ctx.tools.getAll(native).some((item) => item.name === "preset_subagent"), "standard model root exposes custom tool")
  assert.ok(ctx.tools.getAll(custom).some((item) => item.name === "preset_subagent"), "custom model root exposes custom tool")
  const call = (agent, args, def = tool(agent)) => def.execute(args, { agent, signal: AbortSignal.timeout(3000) })
  const list = async (agent) => JSON.parse(await call(agent, { action: 'list' })).choices.map((item) => item.id).sort()
  assert.deepEqual(await list(native), ['fixture-global', 'fixture-local'])
  assert.deepEqual(await list(custom), ['fixture-bound', 'fixture-global'])
  assert.deepEqual((await service.trialParents({ id: 'fixture-bound', version: 1 })).map((row) => row.sessionId), [custom.id])
  assert.deepEqual((await service.trialParents({ id: 'fixture-local', version: 1 })).map((row) => row.sessionId), [native.id])
  const config = find('agent_config', native)
  assert.equal(JSON.parse(await call(native, { action: 'describe', id: 'fixture-bound' }, config)).error.code, 'agent-not-found')
  assert.equal(JSON.parse(await call(native, { action: 'describe', id: 'fixture-local' }, config)).ok, true)
  const legacy = await service.detail('fixture-legacy')
  await service.save({ ...legacy.draft, childScope: { mode: 'local', parents: ['custom:fixture-main'] } }, legacy.revision, 'human')
  assert.equal(JSON.parse(await call(native, { action: 'describe', id: legacy.id }, config)).value.activeVersion, 1)
  const catalog = await service.catalog()
  const listIn = (id) => catalog.presets.find((item) => item.id === id)
  const chatAvailable = catalog.capabilities.hostVersion === '0.3.0-rc.1'
  assert.equal(ctx.tools.getAll(builtins.get('chat')).some((item) => item.name === 'preset_subagent'), chatAvailable)
  assert.equal(listIn('chat').childPresetAvailability, chatAvailable ? 'available' : 'blocked')
  assert.equal(Boolean(listIn('chat').childPresets.find((item) => item.scope === 'global')), chatAvailable)
  assert.ok(ctx.tools.getAll(builtins.get('minimal')).some((item) => item.name === 'preset_subagent'))
  assert.equal(listIn('minimal').childPresetAvailability, 'available')
  assert.deepEqual(ctx.tools.getAll(builtins.get('ptc')).map((item) => item.name), ['run_code'])
  assert.equal(listIn('ptc').childPresetAvailability, 'available')
  assert.deepEqual(await list(builtins.get('ptc')), ['fixture-global'])
  await assert.rejects(call(custom, { action: 'spawn', id: 'fixture-local', prompt: 'fixture' }), { code: 'child-not-allowed' })
  await assert.rejects(call(custom, { action: 'list' }, tool(native)), { code: 'invalid-parent' })
  const actual = JSON.parse(await call(native, { action: 'spawn', id: 'fixture-global', prompt: 'fixture' }))
  assert.equal(actual.kind, 'activation')
  assert.equal(actual.childId, child?.id)
  assert.ok(child, 'native spawn reached child composition')
  assert.equal(ctx.agentPresets.composedPreset(child.ctx), 'hc-fixture-global-v1')
  assert.equal(child.session.header.cwd, cwd)
  assert.equal(child.session.header.parentSession, native.id)
  assert.equal(child.session.header.delegationDepth, 1)
  assert.equal(child.session.header.isSeeded, false)
  assert.deepEqual(childTools, ['glob', 'grep'])
  await assert.rejects(call(child, { action: 'list' }, tool(native)), { code: 'invalid-parent' })
  const ordinary = await call(custom, { description: 'Default child fixture', prompt: 'fixture' }, find('subagent', custom))
  assert.equal(ordinary.kind, 'activation')
  assert.equal(ctx.agentPresets.composedPreset(child.ctx), 'hc-fixture-main-v1')
  assert.deepEqual(childTools, ['subagent'])
  const entry = await service.detail('fixture-global')
  await service.change(entry.id, entry.revision, 'archive')
  assert.deepEqual(await list(native), ['fixture-local'])
  const archived = await service.detail(entry.id)
  const restored = await service.change(entry.id, archived.revision, 'restore')
  const changed = { ...archived.draft, childScope: { mode: 'local', parents: ['custom:fixture-main'] } }
  const save = await service.save(changed, restored.revision, 'human')
  const preview = await service.preview(changed)
  await service.activate(changed.id, save.revision, preview.digest)
  assert.deepEqual(await list(native), ['fixture-local'])
  assert.equal(JSON.parse(await call(custom, { action: 'list' })).choices.find((item) => item.id === entry.id)?.version, 2)
  await assert.rejects(call(custom, { action: 'spawn', id: entry.id, version: 1, prompt: 'fixture' }), { code: 'child-version-changed' })
  const row = (await ctx.pluginManager.listPlugins()).find((item) => item.moduleName === '@deepseek-ai/dsh-subagent-spawn-in-process')
  const change = await ctx.pluginManager.setPluginEnabled(row.entryId, false)
  assert.equal(change.application, 'applied', JSON.stringify(change))
  assert.equal(ctx.subagents.getProvider('spawn'), undefined)
  assert.equal(ctx.tools.get('preset_subagent', custom), undefined)
  assert.equal(ctx.tools.get('preset_subagent', native), collision)
  assert.equal(modelRequests, 0)
  disposeCollision()
  console.log('Verified standard and custom parents, local binding, global visibility, and native spawn composition')
} catch (error) {
  console.error(error)
  exit = 1
} finally {
  process.chdir(tmpdir())
  rmSync(root, { recursive: true, force: true })
}
process.exit(exit)
