import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { reply, startModel } from './local-model.mjs'

const [packagesArg, rootArg, tarballArg, mode = 'fresh'] = process.argv.slice(2)
if (!packagesArg || !rootArg || !tarballArg || !['fresh', 'cold'].includes(mode)) {
  throw Error('Usage: installed.mjs <absolute @deepseek-ai directory> <isolated temporary directory> <local tarball> [fresh|cold]')
}
const [packages, root, tarball] = [packagesArg, rootArg, tarballArg].map(value => resolve(value))
const cwd = join(root, 'project')
const outputFile = join(root, 'result.json')
const version = JSON.parse(await readFile(join(packages, 'dsh/package.json'), 'utf8')).version
const abort = new AbortController().signal
const parentHistory = 'fixture-parent-completed-47dc'
const parentCurrent = 'fixture-parent-current-47dc'
const childPrompt = 'fixture-independent-child-47dc'
const childFixture = 'fixture-local-file-read-47dc'
const allSkillsPrompt = 'fixture-leave-skills-unfiltered-47dc'
const coldPrompt = 'fixture-after-restart-47dc'
const dynamicHistory = 'fixture-dynamic-parent-history-47dc'
const dynamicCurrent = 'fixture-dynamic-parent-current-47dc'
const dynamicCold = 'fixture-dynamic-after-restart-47dc'
const dynamicTask = 'fixture-dynamic-child-task-47dc'
const dynamicResult = 'fixture-dynamic-child-result-47dc'
const dynamicTool = 'preset_subagent'
const keepSkill = 'fixture-keep-skill'
const hideSkill = 'fixture-hide-skill'
const evidence = { version, mode, requests: [] }
const calls = evidence.requests

if (mode === 'fresh') await mkdir(root, { mode: 0o700 })
await Promise.all(['home', 'data', 'project'].map(name => mkdir(join(root, name), { recursive: true })))
process.env.HOME = join(root, 'home')
process.env.DSH_HOME = join(root, 'data')
process.env.DSH_TELEMETRY_DISABLED = '1'
process.env.DEEPSEEK_API_KEY = 'loopback-fixture-key'
process.chdir(cwd)
const { runProfile } = await import(join(packages, 'dsh/lib/profile-boot.js'))
const { loadLayeredEnv } = await import(join(packages, 'dsh-app-boot/lib/index.js'))
const patchPath = join(root, 'loopback.patch.yml')
const text = (value) => ({ type: 'text', text: value })
const tool = (name, id, input) => ({ type: 'tool_use', name, id, input })
let delegated = false
let readRequested = false
let dynamicListed = false
let dynamicSpawned = false
let dynamicDelivered = false
const model = await startModel(async (request, res) => {
  assert.ok(['fixture-inherit', 'fixture-fixed'].includes(request.model))
  const payload = JSON.stringify(request)
  const names = (request.tools ?? []).map(item => item.name).sort()
  const child = names.includes('read')
  const skills = [keepSkill, hideSkill].filter(name => payload.includes(name))
  calls.push({
    model: request.model,
    tools: names,
    skills,
    hasParentHistory: payload.includes(parentHistory),
    hasParentCurrent: payload.includes(parentCurrent),
    hasChildPrompt: payload.includes(childPrompt),
    readFixture: payload.includes(childFixture),
    hasDynamicHistory: payload.includes(dynamicHistory),
    hasDynamicCurrent: payload.includes(dynamicCurrent),
    hasDynamicTask: payload.includes(dynamicTask),
    hasDynamicResult: payload.includes(dynamicResult),
  })
  if (child) {
    assert.equal(request.model, 'fixture-inherit')
    assert.deepEqual(names, ['glob', 'grep', 'read', 'skill'])
    assert.deepEqual(skills, [keepSkill], 'selected skills should constrain the first child request')
    assert.ok(payload.includes('Fixture child instructions'))
    if (payload.includes(dynamicTask)) {
      assert.ok(!payload.includes(dynamicHistory) && !payload.includes(dynamicCurrent), 'spawn must have independent conversation history')
      return reply(res, text(dynamicResult))
    }
    assert.ok(payload.includes(childPrompt))
    assert.ok(!payload.includes(parentHistory) && !payload.includes(parentCurrent))
    if (!readRequested && mode === 'fresh') {
      readRequested = true
      return reply(res, tool('read', 'fixture-read', { file_path: 'sample.txt' }))
    }
    assert.ok(payload.includes(childFixture))
    return reply(res, text('Fixture child result.'))
  }
  if (payload.includes(allSkillsPrompt)) {
    assert.equal(request.model, 'fixture-fixed')
    assert.deepEqual(names, [dynamicTool, 'skill'])
    assert.deepEqual(skills, [keepSkill, hideSkill], 'child skill restriction should leave the other session intact')
    return reply(res, text('Fixture fixed model result.'))
  }
  assert.equal(request.model, 'fixture-inherit')
  assert.deepEqual(names, [dynamicTool, 'subagent'])
  assert.deepEqual(skills, [])
  assert.ok(payload.includes('Fixture parent instructions'))
  if (payload.includes(dynamicCurrent) && mode === 'fresh') {
    if (!dynamicListed) {
      dynamicListed = true
      return reply(res, tool(dynamicTool, 'fixture-list', { action: 'list' }))
    }
    if (!dynamicSpawned) {
      assert.ok(payload.includes('fixture-dynamic-review'), 'parent should receive the locally bound choice')
      assert.ok(!payload.includes('fixture-private-review'), 'parent should not receive an unrelated local choice')
      dynamicSpawned = true
      return reply(res, tool(dynamicTool, 'fixture-spawn', {
        action: 'spawn', id: 'fixture-dynamic-review', version: 1, prompt: dynamicTask,
      }))
    }
    if (payload.includes(dynamicResult)) dynamicDelivered = true
    return reply(res, text('Fixture dynamic parent result.'))
  }
  if (payload.includes(parentCurrent) && !delegated && mode === 'fresh') {
    delegated = true
    return reply(res, tool('subagent', 'fixture-delegate', {
      name: 'fixture-review', description: 'Read the fixture', prompt: childPrompt,
    }))
  }
  return reply(res, text('Fixture parent result.'))
})

async function eventually(check, description) {
  for (let i = 0; i < 200; i++) {
    if (model.errors.length > 0) throw Error('Local model rejected a request: ' + model.errors[0])
    const result = await check()
    if (result) return result
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw Error('Timed out: ' + description)
}

function definition(id, usage, overrides = {}) {
  return {
    id, name: id === 'review' ? '夹具代码评审' : '夹具开发助手', description: '隔离验收用',
    usage: [usage], persona: { prefix: usage === 'child' ? 'Fixture child instructions' : 'Fixture parent instructions', suffix: '' },
    model: { mode: 'inherit' }, context: { instructions: true, time: false, optionalRuntime: true },
    tools: usage === 'child' ? ['read', 'glob', 'grep'] : [],
    skills: { mode: 'off' }, delegation: { mode: 'off' }, ...overrides,
  }
}

function report(error) {
  console.error(error.stack?.match(/installed\.mjs:\d+:\d+/)?.[0] ?? 'installed.mjs', error.message.split('\n')[0])
}

try {
  await writeFile(patchPath, `
- id: session-title-llm
  disabled: true
- id: llm-deepseek-account
  disabled: true
- id: llm-deepseek
  config:
    baseURL: ${model.baseURL}
    thinking: disabled
    models:
      - id: fixture-inherit
        name: Fixture Inherit
        contextWindow: 65536
        maxTokens: 1024
      - id: fixture-fixed
        name: Fixture Fixed
        contextWindow: 65536
        maxTokens: 1024
- id: agent-default-model
  config:
    provider: deepseek-official
    model: fixture-inherit
- id: harness-distribution
  config:
    apiBase: http://127.0.0.1:9
- id: harness-memory
  disabled: true
`)
  if (mode === 'fresh') {
    await writeFile(join(cwd, 'sample.txt'), childFixture)
    for (const name of [keepSkill, hideSkill]) {
      const dir = join(cwd, '.dsh', 'skills', name)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Isolated fixture\n---\nFixture skill body.\n`)
    }
    const installed = spawnSync(process.execPath, [join(packages, 'dsh/lib/bin.js'), 'plugin', '--profile', 'web', 'add', tarball], { encoding: 'utf8' })
    assert.equal(installed.status, 0, 'isolated tarball installation failed')
  }
  const log = console.log
  let tokenUrl
  console.log = (...args) => {
    if (typeof args[0] === 'string' && args[0].startsWith('dsh web: ') && args[0].includes('?token=')) {
      tokenUrl = args[0].slice('dsh web: '.length)
      return
    }
    log(...args)
  }
  let app
  try {
    app = await runProfile({
      profile: 'web', patchFiles: [patchPath], args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
      environment: loadLayeredEnv('dsh'),
    })
  } finally {
    console.log = log
  }
  const { ctx, shutdown } = app
  try {
    const origin = ctx.webServer.getOrigin()
    assert.equal(new URL(origin).hostname, '127.0.0.1')
    assert.ok(tokenUrl, 'Web owner entry was not offered')
    const auth = await fetch(tokenUrl, { redirect: 'manual' })
    const cookie = auth.headers.getSetCookie().map(item => item.split(';')[0]).join('; ')
    assert.ok(cookie, 'missing owner cookie')
    const prefix = origin + '/context-domains/api/agents'
    const request = (endpoint, body, headers) => fetch(prefix + endpoint, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const api = async (endpoint, body) => {
      const res = await request(endpoint, body)
      const result = await res.json()
      if (!result.ok) throw Error(`${endpoint.split('?')[0]}: ${res.status} ${result.error?.code}`)
      return result.value
    }
    const publish = async (draft, expectedRevision = 0) => {
      const preview = await api('/preview', { definition: draft })
      const errors = preview.diagnostics.filter(item => item.severity === 'error').map(item => [item.path, item.code])
      assert.deepEqual(errors, [], 'draft preview should admit the requested capabilities')
      const repeat = await api('/preview', { definition: draft })
      assert.equal(preview.digest, repeat.digest)
      const saved = await api('/save', { definition: draft, expectedRevision })
      return api('/activate', { id: draft.id, expectedRevision: saved.revision, digest: preview.digest, requestId: `activate-${draft.id}-${saved.revision}` })
    }
    const tools = agent => ctx.tools.getAll(agent).map(value => value.name).sort()
    const submit = (sessionId, content, requestId) => ctx.sessionController.prompt({
      sessionId, requestId, mode: 'queue', content: [text(content)],
    }, abort)
    const catalog = await api('/catalog')
    assert.equal(catalog.capabilities.registration, true)
    assert.equal(catalog.capabilities.launch, true)

    if (mode === 'fresh') {
      const terminal = []
      let childCreated
      ctx.on('agent/created', ({ agent }) => {
        if (agent.session.header.origin !== 'subagent') return
        childCreated = { id: agent.id, tools: tools(agent), preset: ctx.agentPresets.composedPreset(agent.ctx), dirMatches: agent.session.header.cwd === cwd }
      })
      ctx.on('subagent/end', (event) => {
        terminal.push({ id: event.id, parentSessionId: event.parentSessionId, stopReason: event.stopReason })
      })
      assert.equal((await fetch(prefix + '/list')).status, 401)
      assert.equal((await request('/save', {}, { origin: 'https://foreign.invalid' })).status, 403)
      const file = join(process.env.DSH_HOME, 'context-domains/agents.json')
      await assert.rejects(stat(file), { code: 'ENOENT' })
      assert.equal(catalog.capabilities.skillPick, true)
      const child = await publish(definition('review', 'child', { skills: { mode: 'pick', keep: [keepSkill] } }))
      assert.equal(child.presetId, 'hc-review-v1')
      const ref = { id: 'review', version: 1 }
      const parentDraft = definition('dev-helper', 'primary', {
        delegation: { mode: 'spawn', children: [ref], default: ref, maxDepth: 1 },
      })
      const parent = await publish(parentDraft)
      const parentRef = { id: 'dev-helper', version: parent.version }
      const launch = await api('/launch', { ...parentRef, requestId: 'launch-parent', cwd })
      assert.equal(launch.presetId, parent.presetId)
      assert.equal((await api('/launch', { ...parentRef, requestId: 'launch-parent', cwd })).sessionId, launch.sessionId)
      assert.equal(calls.length, 0)
      const parentAgent = ctx.agents.get(launch.sessionId)
      assert.deepEqual(tools(parentAgent), [dynamicTool, 'subagent'], `main tool list: ${JSON.stringify(tools(parentAgent))}`)
      assert.equal((await api('/inspect?sessionId=' + launch.sessionId)).presetId, parent.presetId)
      await submit(launch.sessionId, parentHistory, 'parent-history')
      await eventually(() => calls.length > 0 && parentAgent.status === 'idle', 'completed parent history')
      await submit(launch.sessionId, parentCurrent, 'parent-delegation')
      await eventually(() => terminal.length > 0 && parentAgent.status === 'idle', 'native child settlement')
      assert.equal(childCreated.preset, child.presetId)
      assert.equal(childCreated.dirMatches, true)
      assert.deepEqual(childCreated.tools, ['glob', 'grep', 'read', 'skill'])
      assert.equal(terminal[0].parentSessionId, launch.sessionId)
      assert.ok(calls.some(call => call.hasParentHistory && call.hasParentCurrent))
      assert.ok(calls.some(call => call.readFixture && !call.hasParentHistory && !call.hasParentCurrent))
      const instances = await api('/inspect?sessionId=' + launch.sessionId)
      assert.ok(instances.children.some(item => item.sessionId === childCreated.id))
      assert.equal((await api('/inspect?sessionId=' + childCreated.id)).parentSessionId, launch.sessionId)
      assert.equal((await stat(file)).mode & 0o777, 0o600)
      evidence.parent = { id: launch.sessionId, preset: launch.presetId }
      evidence.child = childCreated
      evidence.completion = terminal[0]
      const comparison = await publish(definition('fixed-model', 'primary', {
        model: { mode: 'fixed', provider: 'deepseek-official', model: 'fixture-fixed' },
        skills: { mode: 'all' },
      }))
      const latest = await api('/launch', { id: 'fixed-model', version: comparison.version, requestId: 'launch-fixed', cwd })
      const before = calls.length
      await submit(latest.sessionId, allSkillsPrompt, 'fixed-model-control')
      await eventually(() => calls.length > before && ctx.agents.get(latest.sessionId).status === 'idle', 'fixed model and unrestricted skills')
      assert.equal((await api('/inspect?sessionId=' + latest.sessionId)).model.model, 'fixture-fixed')
      const newer = await publish(definition('review', 'child', { skills: { mode: 'all' } }), child.revision)
      assert.equal(newer.version, 2)
      assert.equal(ctx.agentPresets.composedPreset(parentAgent.ctx), parent.presetId)
      await api('/archive', { id: 'review', expectedRevision: newer.revision })

      const dynamicParent = await publish(definition('dynamic-main', 'primary', {
        delegation: { mode: 'native', maxDepth: 1 },
      }))
      const dynamicChild = await publish(definition('fixture-dynamic-review', 'child', {
        childScope: { mode: 'local', parents: ['custom:dynamic-main'] },
        skills: { mode: 'pick', keep: [keepSkill] },
      }))
      await publish(definition('fixture-private-review', 'child', {
        childScope: { mode: 'local', parents: ['custom:dev-helper'] },
      }))
      const dynamicLaunch = await api('/launch', {
        id: 'dynamic-main', version: dynamicParent.version, requestId: 'launch-dynamic', cwd,
      })
      const dynamicAgent = ctx.agents.get(dynamicLaunch.sessionId)
      assert.deepEqual(tools(dynamicAgent), [dynamicTool, 'subagent'])
      const beforeDynamic = calls.length
      await submit(dynamicAgent.id, dynamicHistory, 'dynamic-history')
      await eventually(() => calls.length > beforeDynamic && dynamicAgent.status === 'idle', 'completed dynamic parent history')
      await submit(dynamicAgent.id, dynamicCurrent, 'dynamic-delegation')
      await eventually(() => dynamicDelivered && dynamicAgent.status === 'idle' &&
        terminal.find(item => item.parentSessionId === dynamicAgent.id), 'dynamic child result delivered to parent')
      assert.equal(childCreated.preset, dynamicChild.presetId)
      assert.equal(childCreated.dirMatches, true)
      assert.deepEqual(childCreated.tools, ['glob', 'grep', 'read', 'skill'])
      assert.ok(calls.some(call => call.hasDynamicTask && !call.hasDynamicHistory && !call.hasDynamicCurrent))
      assert.ok(calls.some(call => call.hasDynamicResult && call.hasDynamicHistory && call.hasDynamicCurrent))
      assert.equal((await api('/inspect?sessionId=' + childCreated.id)).parentSessionId, dynamicAgent.id)
      assert.ok((await api('/inspect?sessionId=' + dynamicAgent.id)).children.some(item => item.sessionId === childCreated.id))
      evidence.dynamic = { parent: { id: dynamicAgent.id, preset: dynamicLaunch.presetId }, child: childCreated,
        completion: terminal.find(item => item.parentSessionId === dynamicAgent.id) }
      await writeFile(outputFile, JSON.stringify(evidence, null, 2) + '\n')
    } else {
      const prior = JSON.parse(await readFile(outputFile, 'utf8'))
      await ctx.sessionController.rename({ sessionId: prior.parent.id, title: 'Restored fixture parent' })
      const parent = await api('/inspect?sessionId=' + prior.parent.id)
      const child = await api('/inspect?sessionId=' + prior.child.id)
      assert.equal(parent.presetId, prior.parent.preset)
      assert.equal(child.presetId, prior.child.preset)
      assert.equal(child.parentSessionId, prior.parent.id)
      assert.equal((await ctx.agentPresets.resolve('hc-review-v1')).broken, undefined)
      assert.equal((await ctx.agentPresets.resolve('hc-review-v2')).broken, undefined)
      assert.equal((await api('/detail?id=review')).archived, true)
      await submit(parent.sessionId, coldPrompt, 'restored-parent')
      await eventually(() => calls.length > 0 && ctx.agents.get(parent.sessionId).status === 'idle', 'restored parent request')
      assert.ok(calls[0].hasParentHistory && calls[0].hasParentCurrent)
      await ctx.sessionController.rename({ sessionId: prior.dynamic.parent.id, title: 'Restored dynamic fixture parent' })
      const dynamicParent = await api('/inspect?sessionId=' + prior.dynamic.parent.id)
      const dynamicChild = await api('/inspect?sessionId=' + prior.dynamic.child.id)
      assert.equal(dynamicParent.presetId, prior.dynamic.parent.preset)
      assert.equal(dynamicChild.presetId, prior.dynamic.child.preset)
      assert.equal(dynamicChild.parentSessionId, dynamicParent.sessionId)
      const beforeDynamic = calls.length
      await submit(dynamicParent.sessionId, dynamicCold, 'restored-dynamic-parent')
      await eventually(() => calls.length > beforeDynamic &&
        ctx.agents.get(dynamicParent.sessionId).status === 'idle', 'restored dynamic parent request')
      assert.ok(calls[beforeDynamic].hasDynamicHistory && calls[beforeDynamic].hasDynamicCurrent &&
        calls[beforeDynamic].hasDynamicResult)
      const restoredIds = [parent.sessionId, child.sessionId, dynamicParent.sessionId, dynamicChild.sessionId]
      await writeFile(join(root, 'cold.json'), JSON.stringify({
        version, parent: parent.presetId, child: child.presetId,
        dynamicParent: dynamicParent.presetId, dynamicChild: dynamicChild.presetId, restoredIds, requests: calls,
      }, null, 2) + '\n')
    }
    console.log('installed Agent probe PASS', mode, version)
  } catch (error) {
    report(error)
    process.exitCode = 1
  } finally {
    await model.stop()
    await shutdown.shutdown(process.exitCode ?? 0)
  }
} catch (error) {
  await model.stop()
  report(error)
  process.exitCode = 1
}
