import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const base = resolve(process.argv[2])
const repo = resolve(process.argv[3] ?? '.')
process.env.DSH_TELEMETRY_DISABLED = '1'
const root = mkdtempSync(join(tmpdir(), 'harness-probe-'))
process.env.HOME = join(root, 'user')
process.env.DSH_HOME = join(root, 'data')
for (const dir of [process.env.HOME, process.env.DSH_HOME, join(root, 'work')]) mkdirSync(dir)
process.chdir(join(root, 'work'))
const { createPresetMasker } = await import(join(repo, 'modules/context-domains/src/host/preset-hide.ts'))
const { runProfile } = await import(join(base, 'dsh/lib/profile-boot.js'))
const { loadLayeredEnv } = await import(join(base, 'dsh-app-boot/lib/index.js'))
const { ctx, shutdown } = await runProfile({
  profile: 'web',
  patchFiles: [],
  args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
  environment: loadLayeredEnv('dsh'),
})
const log = (event, result) => console.log('LAB', event, JSON.stringify(result))
const presets = ctx.agentPresets
const row = (id, config) => ({ id, name: '@deepseek-ai/dsh-' + id, config })
const create = async (agentPreset) => {
  const { sessionId } = await ctx.sessionController.create({ cwd: process.cwd(), agentPreset })
  return ctx.agents.get(sessionId)
}
const names = (a) =>
  ctx.tools
    .getAll(a)
    .map((t) => t.name)
    .sort()
try {
  log('root', root)
  ctx.on('agent/pre-step', () => {
    throw Error('model disabled')
  })
  const bad = await presets.register({ id: 'probe-bad', plugins: [{ id: 'bad' }] })
  assert.ok((await presets.resolve('probe-bad')).broken)
  await bad()
  const dir = join(root, 'skills')
  for (const skill of ['keep-me', 'hide-me']) {
    mkdirSync(join(dir, skill), { recursive: true })
    writeFileSync(join(dir, skill, 'SKILL.md'), '---\nname: ' + skill + '\ndescription: Probe\n---\nprobe')
  }
  const child = await presets.register({
    id: 'probe-child',
    plugins: [
      row('persona', { prefix: 'Probe child' }),
      row('tool-registry-native', { allow: ['read', 'skill'] }),
      row('tool-fs', { edit: false, write: false, applyPatch: false, readImage: false }),
      row('tool-skill', {}),
      row('skill-filesystem', { providerName: 'probe', includeDefaultRoots: false, bundledSkillDir: dir }),
    ],
  })
  const main = await presets.register({
    id: 'probe-main',
    plugins: [
      row('persona', { prefix: 'Probe parent' }),
      row('tool-registry-native', { allow: ['subagent'] }),
      row('tool-subagent', {
        provider: 'spawn',
        toolName: 'subagent',
        agentPreset: 'probe-child',
        allowedAgentPresets: ['probe-child'],
        maxDepth: 1,
      }),
    ],
  })
  for (const id of ['probe-child', 'probe-main'])
    assert.equal((await presets.resolve(id)).broken, undefined)
  const inherited = await presets.register({
    id: 'probe-inherit',
    plugins: [
      row('tool-registry-native', { allow: ['subagent'] }),
      row('tool-subagent', {
        provider: 'spawn',
        toolName: 'subagent',
        allowedAgentPresets: ['probe-child'],
        maxDepth: 1,
      }),
    ],
  })
  const withoutDefault = await create('probe-inherit')
  const a = await create('probe-child')
  const b = await create('probe-child')
  const parent = await create('probe-main')
  log('tools', [names(parent), names(a)])
  assert.deepEqual(names(a), ['read', 'skill'])
  assert.deepEqual(names(parent), ['subagent'])
  const store = {
    document: () => ({
      sessionPresets: { [a.id]: 'keep' },
      skillPresets: [{ id: 'keep', name: 'Keep', keep: ['keep-me'] }],
    }),
  }
  const mask = createPresetMasker({ ctx, store })
  await mask.attach(a)
  const skill = async (agent) =>
    (await agent.ctx.get('skills').get('hide-me', { scope: agent, cwd: process.cwd() })).invocation
  log('skills', [await skill(a), await skill(b)])
  assert.equal((await skill(a)).modelInvocable, false)
  assert.equal((await skill(b)).modelInvocable, true)
  mask.disposeAll()
  assert.equal((await skill(a)).modelInvocable, true)
  const assembly = await ctx
    .get('systemPrompt')
    .assemble({
      agent: parent,
      scope: parent,
      session: parent.session,
      modelSelection: parent.model.current() ?? { provider: 'mock', model: 'mock' },
    })
  log('assembly', [
    assembly.sections.map((s) => s.name),
    assembly.contexts.map((s) => s.name),
    assembly.tools.map((t) => t.name),
  ])
  assert.ok(assembly.sections.some((s) => s.text.includes('Probe parent')))
  assert.ok(JSON.stringify(assembly.tools).includes('probe-child'))
  if (!parent.model.current()) parent.model.select({ provider: 'mock', model: 'mock' })
  const observations = []
  ctx.on('agent/created', ({ agent }) => {
    if (agent.session.header.origin !== 'subagent') return
    observations.push([presets.composedPreset(agent.ctx), names(agent)])
    throw Error('probe stop')
  })
  // The delegation tool applies its own default. The underlying service doesn't.
  if (!withoutDefault.model.current()) withoutDefault.model.select({ provider: 'mock', model: 'mock' })
  await assert.rejects(
    ctx.tools
      .get('subagent', withoutDefault)
      .execute(
        { description: 'probe', prompt: 'probe' },
        { agent: withoutDefault, signal: new AbortController().signal },
      ),
    /probe stop/,
  )
  const delegate = ctx.tools.get('subagent', parent)
  const invoke = (args) =>
    delegate.execute(
      { description: 'probe', prompt: 'probe', ...args },
      { agent: parent, signal: new AbortController().signal },
    )
  await assert.rejects(invoke({}), /probe stop/)
  await assert.rejects(invoke({ agent_preset: 'standard' }), { code: 'INVALID_ARGS' })
  for (const spec of [
    { provider: 'spawn', agentPreset: 'probe-child' },
    { provider: 'spawn' },
    { provider: 'fork' },
    { provider: 'fork', agentPreset: 'probe-child' },
  ]) {
    await assert.rejects(
      ctx.subagents.startActivation({
        ...spec,
        parent,
        label: 'probe',
        maxDepth: 1,
        signal: new AbortController().signal,
        delivery: 'caller',
        prompt: [{ type: 'text', text: 'probe' }],
      }),
      (err) => {
        log('stop', [spec, err.code, err.message])
        return spec.provider === 'fork' && spec.agentPreset
          ? err.code === 'UNSUPPORTED_CAPABILITY'
          : err.message === 'probe stop'
      },
    )
  }
  log('compositions', observations)
  assert.deepEqual(
    observations.map((item) => item[0]),
    ['probe-inherit', 'probe-child', 'probe-child', 'probe-main', 'probe-main'],
  )
  await presets.select(a, 'chat')
  log('select', [
    a.session.header.agentPreset,
    presets.presetForSession(a.session),
    presets.composedPreset(a.ctx),
  ])
  assert.equal(presets.presetForSession(a.session), 'chat')
  await inherited()
  await main()
  await child()
  const replacement = await presets.register({
    id: 'probe-child',
    plugins: [row('tool-registry-native', { allow: [] })],
  })
  const fresh = await create('probe-child')
  log('generations', [names(b), names(fresh)])
  assert.deepEqual(names(b), ['read', 'skill'])
  assert.deepEqual(names(fresh), [])
  await replacement()
  // The separate cold probe reads these ids after shutdown.
  writeFileSync(join(root, 'ids.json'), JSON.stringify([a.id, b.id]))
  log('PASS', true)
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await shutdown.shutdown(process.exitCode ?? 0)
}
