import assert from 'node:assert/strict'
import { fork, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const prefix = '/context-domains/api/agents'
const repo = fileURLToPath(new URL('../../../..', import.meta.url))
const script = fileURLToPath(import.meta.url)

async function worker(base, profile, patch, installed) {
  // DSH announces the launch credential in stdout. Keep it local to this worker.
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) console[name] = () => {}
  const { runProfile } = await import(join(base, 'dsh/lib/profile-boot.js'))
  const { loadLayeredEnv } = await import(join(base, 'dsh-app-boot/lib/index.js'))
  const { ctx, shutdown } = await runProfile({
    profile, patchFiles: [patch], args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
    environment: loadLayeredEnv('dsh'),
  })
  assert.equal(ctx.profileContext.name, profile)
  if (!installed) {
    const { apply } = await import(join(repo, 'modules/context-domains/src/host/index.ts'))
    await new Promise((resolvePlugin, rejectPlugin) => {
      ctx.plugin({
        inject: { webServer: { required: true }, agentPresets: { required: true } },
        apply(scope) {
          return apply(scope).then(resolvePlugin, rejectPlugin)
        },
      })
    })
  }
  ctx.on('agent/pre-step', () => { throw new Error('Model steps are disabled in this probe') }, { prepend: true })
  const origin = ctx.webServer.getOrigin()
  const entries = []
  ctx.emit(ctx.webServer, 'webserver/entry-url', origin, entries)
  const loginLink = entries.find(({ url }) => new URL(url).searchParams.has('token'))
  assert.ok(loginLink)
  const login = await fetch(loginLink.url, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
  const cookie = login.headers.getSetCookie().map((row) => row.split(';')[0]).join('; ')
  assert.ok(cookie)
  process.on('message', async (message) => {
    if (message.kind === 'stop') {
      await shutdown.shutdown(0)
      process.disconnect?.()
      return
    }
    try {
      if (message.kind === 'native') {
        const agent = ctx.agents.get(message.sessionId)
        const list = await ctx.sessionController.list({}, AbortSignal.timeout(5000))
        process.send({
          id: message.id, value: {
            profile, present: list.items.some((row) => row.sessionId === message.sessionId),
            preset: (agent && ctx.agentPresets.composedPreset(agent.ctx)) || null,
          },
        })
        return
      }
      const headers = { 'content-type': 'application/json' }
      if (message.authenticated !== false) headers.Cookie = cookie
      if (message.crossOrigin) headers.Origin = 'https://untrusted.invalid'
      const url = new URL(prefix + message.path, origin)
      const res = await fetch(url, {
        headers, method: message.body === undefined ? 'GET' : 'POST',
        body: JSON.stringify(message.body), signal: AbortSignal.timeout(10000),
      })
      const body = res.headers.get('content-type')?.includes('application/json') ? await res.json() : undefined
      process.send({ id: message.id, value: { status: res.status, body } })
    } catch (error) {
      process.send({ id: message.id, error: error.name })
    }
  })
  process.send({ kind: 'ready', profile })
}

function start(base, name, patch, cwd, env, tarball) {
  const args = ['--worker', base, name, patch, ...(tarball ? ['installed'] : [])]
  const child = fork(script, args, { cwd, env, silent: true })
  child.stdout.resume()
  child.stderr.resume()
  let sequence = 0
  const pending = new Map()
  let ready
  const stopped = new Promise((res) => child.once('exit', res))
  const readyPromise = new Promise((res, reject) => {
    ready = res
    child.once('exit', (code) => reject(new Error(`${name} stopped before startup with code ${code}`)))
  })
  child.on('message', (message) => {
    if (message.kind === 'ready') return ready()
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    if (message.error) request.reject(new Error(`${name} request failed (${message.error})`))
    else request.resolve(message.value)
  })
  child.on('exit', (code) => {
    for (const request of pending.values()) request.reject(new Error(`${name} exited with code ${code}`))
    pending.clear()
  })
  function call(message) {
    return new Promise((resolveRequest, reject) => {
      const id = ++sequence
      pending.set(id, { resolve: resolveRequest, reject })
      child.send({ ...message, id }, (error) => {
        if (error) {
          pending.delete(id)
          reject(error)
        }
      })
    })
  }
  return {
    ready: readyPromise, status: (path, body, extra) => call({ path, body, ...extra }),
    async api(path, body) {
      const result = await call({ path, body })
      assert.equal(result.status, 200, `${name} ${path}: ${JSON.stringify(result.body)}`)
      return result.body.value
    },
    native: (sessionId) => call({ kind: 'native', sessionId }),
    async stop() {
      if (child.connected) child.send({ kind: 'stop' }, () => {})
      const timeout = setTimeout(() => child.kill('SIGKILL'), 5000).unref()
      await stopped
      clearTimeout(timeout)
    },
  }
}

async function main(base, tarball) {
  const temporary = await mkdtemp(join(tmpdir(), 'dsh-independent-profile-'))
  const cwd = join(temporary, 'work')
  // Supply a fresh environment so the probe never loads shell-held credentials or profile overrides.
  const env = {
    PATH: process.env.PATH, HOME: join(temporary, 'user'), USERPROFILE: join(temporary, 'user'), CI: '1',
    DSH_HOME: join(temporary, 'data'), DSH_TELEMETRY_DISABLED: '1',
  }
  const children = []
  try {
    await Promise.all([mkdir(cwd), mkdir(env.HOME), mkdir(env.DSH_HOME)])
    const bin = join(base, 'dsh/lib/bin.js')
    const install = (name) => {
      if (tarball) execFileSync(process.execPath, [bin, 'plugin', '--profile', name, 'add', tarball], { cwd, env })
    }
    execFileSync(process.execPath, [bin, '--profile', 'web', '--dump-default-config'], { cwd, env })
    install('web')
    const sourcePatch = join(temporary, 'source.yml')
    await writeFile(sourcePatch, `- id: session-persistence-jsonl\n  config:\n    root: ${JSON.stringify(join(temporary, 'web-sessions'))}\n`)
    const source = start(base, 'web', sourcePatch, cwd, env, tarball)
    children.push(source)
    await source.ready
    assert.equal((await source.status('/create-profile', { name: 'independent' }, { crossOrigin: true })).status, 403)
    assert.equal((await source.status('/create-profile', { name: 'web' })).status, 400)
    assert.equal((await source.status('/create-profile', { name: '../outside' })).status, 400)
    assert.equal((await source.status('/create-profile', { name: 'bad-fields', port: 12345 })).status, 400)
    assert.deepEqual(await source.api('/create-profile', { name: 'independent' }), {
      name: 'independent', status: 'configured',
    })
    assert.equal((await source.status('/create-profile', { name: 'independent' })).status, 409)
    install('independent')
    const targetPatch = join(temporary, 'empty.yml')
    await writeFile(targetPatch, '[]\n')
    const target = start(base, 'independent', targetPatch, cwd, env, tarball)
    children.push(target)
    await target.ready
    const { newAgentDefinition } = await import(join(repo, 'modules/context-domains/src/shared/agents/types.ts'))
    const definition = newAgentDefinition()
    Object.assign(definition, { id: 'review-example', name: 'Profile review', usage: ['primary'] })
    definition.persona.prefix = 'Review files without making changes.'
    definition.tools = ['read']
    const saved = await source.api('/save', { definition, expectedRevision: 0 })
    const sourcePreview = await source.api('/preview', { definition: saved.draft })
    const sourceActive = await source.api('/activate', {
      id: saved.id, expectedRevision: saved.revision, digest: sourcePreview.digest, requestId: randomUUID(),
    })
    const published = await source.api('/detail?id=' + saved.id)
    const changed = await source.api('/save', {
      definition: { ...published.draft, name: 'Unpublished draft', tools: [] }, expectedRevision: published.revision,
    })
    const transfer = {
      id: saved.id, expectedRevision: changed.revision, version: sourceActive.version, targetProfile: 'independent',
    }
    assert.equal((await source.status('/profiles', undefined, { authenticated: false })).status, 401)
    assert.equal((await source.status('/copy-to-profile', transfer, { crossOrigin: true })).status, 403)
    assert.equal((await source.status('/copy-to-profile', { ...transfer, targetProfile: '../independent' })).status, 400)
    assert.deepEqual(await source.api('/profiles'), {
      currentProfile: 'web', targets: [{ name: 'independent', status: 'configured' }], destinations: [],
    })
    assert.deepEqual((await target.api('/profiles')).targets, [{ name: 'web', status: 'configured' }])
    const copied = await source.api('/copy-to-profile', transfer)
    assert.equal(copied.profile, 'independent')
    assert.notEqual(copied.id, saved.id)
    assert.equal((await source.status('/copy-to-profile', transfer)).status, 409)
    const copiedDetail = await target.api('/detail?id=' + copied.id)
    assert.equal(copiedDetail.draft.name, definition.name)
    assert.deepEqual(copiedDetail.draft.tools, ['read'])
    assert.equal((await source.api('/detail?id=' + saved.id)).draft.name, 'Unpublished draft')
    const preview = await target.api('/preview', { definition: copiedDetail.draft })
    assert.ok(!preview.diagnostics.some((row) => row.severity === 'error'), JSON.stringify(preview.diagnostics))
    const active = await target.api('/activate', {
      id: copied.id, expectedRevision: copied.revision, digest: preview.digest, requestId: randomUUID(),
    })
    assert.deepEqual((await source.api('/profiles')).destinations, [{
      sourceId: saved.id, profile: 'independent', id: copied.id, activeVersion: active.version, archived: false,
    }])
    assert.equal((await source.status('/detail?id=' + copied.id)).status, 404)
    const launched = await target.api('/launch', { id: copied.id, version: active.version, cwd, requestId: randomUUID() })
    assert.equal(launched.status, 'ready', JSON.stringify(launched))
    assert.deepEqual(await target.native(launched.sessionId), {
      profile: 'independent', present: true, preset: launched.presetId,
    })
    assert.deepEqual(await source.native(launched.sessionId), {
      profile: 'web', present: false, preset: null,
    })
    const inspection = await target.api('/inspect?sessionId=' + launched.sessionId)
    assert.equal(inspection.sessionId, launched.sessionId)
    assert.equal(inspection.presetId, launched.presetId)
    const childDefinition = {
      ...definition, id: 'review-helper', name: 'Local review helper', usage: ['child'],
      childScope: { mode: 'local', parents: [`custom:${saved.id}`] },
    }
    const childDraft = await source.api('/save', { definition: childDefinition, expectedRevision: 0 })
    const childCopy = await source.api('/copy-to-profile', {
      id: childDraft.id, expectedRevision: childDraft.revision, targetProfile: 'independent',
    })
    assert.ok(childCopy.diagnostics.some(({ code }) => code === 'profile-child-scope-reset'))
    const copiedChild = await target.api('/detail?id=' + childCopy.id)
    assert.deepEqual(copiedChild.draft.childScope, { mode: 'local', parents: [] })
    const unbound = await target.api('/preview', { definition: copiedChild.draft })
    assert.ok(unbound.diagnostics.some(({ severity, path }) => severity === 'error' && path === 'childScope.parents'))
    const rejected = await target.status('/activate', {
      id: childCopy.id, expectedRevision: copiedChild.revision, digest: unbound.digest, requestId: randomUUID(),
    })
    assert.equal(rejected.status, 422)
    assert.equal((await target.api('/detail?id=' + childCopy.id)).activeVersion, null)
    const bound = await target.api('/save', {
      definition: { ...copiedChild.draft, childScope: { mode: 'local', parents: [`custom:${copied.id}`] } },
      expectedRevision: copiedChild.revision,
    })
    const childPreview = await target.api('/preview', { definition: bound.draft })
    assert.ok(!childPreview.diagnostics.some(({ severity }) => severity === 'error'), JSON.stringify(childPreview.diagnostics))
    const childActive = await target.api('/activate', {
      id: bound.id, expectedRevision: bound.revision, digest: childPreview.digest, requestId: randomUUID(),
    })
    const targetCatalog = await target.api('/catalog')
    const targetParent = targetCatalog.presets.find(({ id }) => id === launched.presetId)
    assert.ok(targetParent.childPresets.some(({ presetId, scope }) => presetId === childActive.presetId && scope === 'local'))
    assert.ok(targetCatalog.presets.filter(({ id }) => id !== launched.presetId)
      .every(({ childPresets }) => !childPresets?.some(({ presetId }) => presetId === childActive.presetId)))
    const sourceCatalog = await source.api('/catalog')
    assert.ok(!sourceCatalog.dynamicChildren?.some(({ presetId }) => presetId === childActive.presetId))
    assert.ok(sourceCatalog.presets.every(({ childPresets }) =>
      !childPresets?.some(({ presetId }) => presetId === childActive.presetId)))
    console.log('Independent Profile transfer, activation, empty session, and isolation verified.')
  } finally {
    await Promise.all(children.map((child) => child.stop()))
    await rm(temporary, { recursive: true, force: true })
  }
}

if (process.argv[2] === '--worker') {
  await worker(...process.argv.slice(3))
} else {
  const [base, tarball] = process.argv.slice(2)
  assert.ok(base, 'Pass the DSH node_modules/@deepseek-ai directory and optional dsh-harness tarball.')
  await main(resolve(base), tarball && resolve(tarball))
}
