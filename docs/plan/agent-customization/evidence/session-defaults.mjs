import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
const [baseArg, homeArg, phase] = process.argv.slice(2)
assert.ok(baseArg && homeArg && ['activate', 'cold'].includes(phase), 'Expected DSH packages, temporary test directory and activate/cold.')
const base = resolve(baseArg)
const home = resolve(homeArg)
const repo = fileURLToPath(new URL('../../../../', import.meta.url))
process.env.DSH_TELEMETRY_DISABLED = '1'
process.env.HOME = join(home, 'user')
process.env.DSH_HOME = join(home, 'data')
const cwd = join(home, 'work')
for (const dir of [process.env.HOME, process.env.DSH_HOME, cwd]) mkdirSync(dir, { recursive: true })
process.chdir(cwd)
const { prepareAgentService } = await import(join(repo, 'modules/context-domains/src/host/agents/service.ts'))
const { createPresetMasker } = await import(join(repo, 'modules/context-domains/src/host/preset-hide.ts'))
const { emptyDocument } = await import(join(repo, 'modules/context-domains/src/host/store.ts'))
const { newAgentDefinitionWithSessionDefaults } = await import(join(repo, 'modules/context-domains/src/shared/agents/session-defaults.ts'))
const { runProfile } = await import(join(base, 'dsh/lib/profile-boot.js'))
const { loadLayeredEnv } = await import(join(base, 'dsh-app-boot/lib/index.js'))
const { ctx, shutdown } = await runProfile({ profile: 'web', patchFiles: [], args: ['--no-open', '--host', '127.0.0.1', '--port', '0'], environment: loadLayeredEnv('dsh') })
try {
  ctx.on('agent/request', () => { throw Error('Model disabled by probe') }, { prepend: true })
  ctx.on('agent/pre-step', () => { throw Error('Model step disabled by probe') }, { prepend: true })
  const state = { document: emptyDocument }
  const prepared = prepareAgentService(ctx, state, join(home, 'agents.json'))
  const svc = prepared.start(createPresetMasker({ ctx, store: state, managedKeep: prepared.managedKeep }))
  const catalog = await svc.catalog()
  const seed = newAgentDefinitionWithSessionDefaults(catalog)
  console.log('LAB catalog', JSON.stringify({ policy: catalog.capabilities.toolPolicy, context: seed.context, tools: seed.tools }))
  assert.equal(seed.context.compaction, true)
  assert.deepEqual(seed.tools, ['read', 'glob', 'grep'])
  const variants = [
    { id: 'no-grep', excluded: 'grep', tools: ['glob', 'read'], compaction: false },
    { id: 'no-glob', excluded: 'glob', tools: ['grep', 'read'], compaction: true },
  ]
  const snapshots = phase === 'cold' ? JSON.parse(readFileSync(join(home, 'sessions.json'))) : {}
  for (const variant of variants) {
    const { id, excluded, tools, compaction } = variant
    let sessionId
    if (phase === 'cold') {
      for (let n = 0; n < 80 && (await svc.detail(id)).status !== 'ready'; n++) await new Promise(r => setTimeout(r, 25))
      assert.equal((await svc.detail(id)).status, 'ready')
      sessionId = snapshots[id]
      await ctx.sessionController.rename({ sessionId, title: 'Restored' })
    } else {
      const definition = { ...seed, id, name: id, usage: [id === 'no-grep' ? 'child' : 'primary'],
        persona: { prefix: 'Inspect the project.', suffix: '' }, context: { ...seed.context, compaction }, tools }
      const saved = await svc.save(definition, 0, 'human')
      const preview = await svc.preview(definition)
      const otherChoice = await svc.preview({ ...definition, context: { ...definition.context, compaction: !compaction } })
      assert.notEqual(otherChoice.digest, preview.digest)
      assert.deepEqual(preview.diagnostics.filter(x => x.severity === 'error'), [])
      const { presetId } = await svc.activate(id, saved.revision, preview.digest)
      ;({ sessionId } = await ctx.sessionController.create({ cwd, agentPreset: presetId }))
      snapshots[id] = sessionId
    }
    const agent = ctx.agents.get(sessionId)
    assert.equal(ctx.agentPresets.composedPreset(agent.ctx), 'hc-' + id + '-v1')
    const visible = ctx.tools.getAll(agent).map(t => t.name).filter(n => n !== 'preset_subagent').sort()
    assert.deepEqual(visible, tools)
    assert.equal(ctx.tools.get(excluded, agent), undefined)
    assert.equal(typeof ctx.tools.get(tools[0], agent)?.execute, 'function')
    const rejected = await ctx.tools.execute({
      agent, signal: new AbortController().signal,
      calls: [{ type: 'tool-call', id: 'excluded-search', name: excluded, arguments: '{}' }],
    })
    assert.equal(rejected.results[0]?.result.error?.info?.code, 'UNKNOWN_TOOL')
    const compact = ctx.commands.find(agent, 'compact')
    assert.equal(Boolean(compact), compaction)
    console.log('LAB verified', phase, id, JSON.stringify({ tools: visible, excluded, rejection: 'UNKNOWN_TOOL', compact: Boolean(compact) }))
  }
  if (phase !== 'cold') writeFileSync(join(home, 'sessions.json'), JSON.stringify(snapshots))
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await shutdown.shutdown(process.exitCode ?? 0)
}
