import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { newAgentDefinition } from '../src/shared/agents/types.ts'
import { createAgentProfileTransfers } from '../src/host/agents/profiles.ts'
import { createAgentStore } from '../src/host/agents/store.ts'
import { createAgentHandlers } from '../src/host/http/agents.ts'
import { makeResponse } from './_http-harness.mjs'

const owner = { principal: { kind: 'owner' } }
const prefix = '/context-domains/api'
const web = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']
const manifest = (bundles) => JSON.stringify({ dsh: { profile: { bundles } } })

async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-preset-profile-test-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const root = join(home, 'profiles')
  const store = createAgentStore(join(home, 'agents.json'))
  const installAnchor = join(home, 'anchor.js')
  const ctx = (profile) => ({ get: (name) => name === 'profileContext' ? { name: profile, home, installAnchor } : undefined })
  const service = (profile) => createAgentProfileTransfers(ctx(profile), store, profile)
  async function profile(name, bundles = web) {
    await mkdir(join(root, name), { recursive: true })
    await writeFile(join(root, name, 'package.json'), manifest(bundles))
  }
  async function packages() {
    const modules = join(home, 'node_modules', '@deepseek-ai')
    const boot = join(modules, 'dsh-app-boot')
    const official = join(modules, 'dsh-official-bundles')
    await Promise.all([mkdir(boot, { recursive: true }), mkdir(official, { recursive: true })])
    for (const dir of [boot, official]) await writeFile(join(dir, 'package.json'), '{"main":"index.mjs"}')
    await writeFile(join(boot, 'index.mjs'), `
      import { writeFileSync } from 'node:fs'
      import { join } from 'node:path'
      export function initProfile(dir, bundles) {
        writeFileSync(join(dir, 'package.json'), JSON.stringify({ dsh: { profile: { bundles } } }))
        writeFileSync(join(dir, 'cordis.patch.yml'), '[]\\n')
      }
    `)
    await writeFile(join(official, 'index.mjs'),
      `export const PROFILE_TEMPLATES = { web: { bundles: ${JSON.stringify(web)} }, 'sdk-preset': { bundles: [] } }`)
  }
  async function call(profileName, method, path, body = {}, { principal = owner, headers = {} } = {}) {
    const handlers = createAgentHandlers(ctx(profileName), service(profileName))
    const response = makeResponse()
    await handlers[`${method} ${path}`]({ method, headers: { host: '127.0.0.1', ...headers } }, response,
      new URL(`http://127.0.0.1${prefix}${path}`), body, principal)
    return { status: response.statusCode, ...JSON.parse(response.body) }
  }
  return { profile, packages, root, store, call }
}

test('profile routes require owner and same origin and create only a new native Web Profile', async (t) => {
  const { profile, packages, root, call } = await setup(t)
  await Promise.all([profile('web'), profile('headless', ['@deepseek-ai/dsh-headless']), profile('Other'), packages()])
  if (process.platform !== 'win32') await symlink(join(root, 'Other'), join(root, 'linked'), 'dir')
  const sameOrigin = { headers: { origin: 'http://127.0.0.1' } }
  const cross = { headers: { origin: 'http://other.invalid' } }
  for (const [method, path, body] of [
    ['GET', '/agents/profiles', undefined],
    ['POST', '/agents/create-profile', { name: 'audit' }],
    ['POST', '/agents/copy-to-profile', { id: 'review', expectedRevision: 1, targetProfile: 'Other' }],
  ]) {
    assert.equal((await call('web', method, path, body, { principal: { principal: { kind: 'share-viewer' } } })).status, 403)
    assert.equal((await call('web', method, path, body, cross)).error.code, 'origin-forbidden')
  }
  for (const name of ['../escape', '-flag', 'node_modules', 'sdk-preset', 'headless', 'web', 'HTTPS://host']) {
    assert.equal((await call('web', 'POST', '/agents/create-profile', { name })).status, 400)
  }
  assert.equal((await call('web', 'POST', '/agents/create-profile', { name: 'other' })).error.code, 'profile-exists')
  assert.equal((await call('web', 'POST', '/agents/create-profile', { name: 'audit', port: 13245 })).status, 400)
  const created = await call('web', 'POST', '/agents/create-profile', { name: 'audit' }, sameOrigin)
  assert.deepEqual(created.value, { name: 'audit', status: 'configured' })
  assert.equal((await call('web', 'POST', '/agents/create-profile', { name: 'audit' })).error.code, 'profile-exists')
  const patch = await readFile(join(root, 'audit', 'cordis.patch.yml'), 'utf8')
  assert.ok(patch.includes(JSON.stringify(join(root, 'audit', 'sessions'))))
  assert.deepEqual((await call('web', 'GET', '/agents/profiles', {}, sameOrigin)).value, {
    currentProfile: 'web', targets: [{ name: 'audit', status: 'configured' }, { name: 'Other', status: 'configured' }],
    destinations: [],
  })
})

test('copy validates the revision, resets delegation and records independent copies', async (t) => {
  const { root, profile, store, call } = await setup(t)
  await Promise.all([profile('web'), profile('other'), profile('third')])
  const parent = {
    ...newAgentDefinition(), id: 'review', name: 'Working parent', usage: ['primary'],
    delegation: { mode: 'spawn', children: [{ id: 'helper', version: 1 }], default: { id: 'helper', version: 1 }, maxDepth: 1 },
  }
  const child = {
    ...newAgentDefinition(), id: 'helper', name: 'Helper', usage: ['child'],
    persona: { prefix: 'Read the project', suffix: '' }, childScope: { mode: 'global' },
  }
  const file = join(root, '..', 'agents.json')
  const now = new Date().toISOString()
  const legacy = (draft) => ({
    id: draft.id, revision: 2, draft, activeVersion: null, nextVersion: 3, archived: false,
    versions: [], source: 'human', updatedAt: now,
  })
  const snapshot = (version, name) => ({
    version, presetId: `hc-helper-v${version}`, definition: { ...child, name }, dependencies: [],
    digest: 'a'.repeat(64), createdAt: now, source: 'human', compilerVersion: 1,
    hostVersion: '0.3.0-rc.4', compaction: false,
  })
  const helper = { ...legacy(child), activeVersion: 1, versions: [snapshot(1, 'Published helper'), snapshot(2, 'Old helper')] }
  const original = JSON.stringify({ schemaVersion: 1, revision: 5, profiles: {
    web: { entries: [legacy(parent), helper], pending: [] },
    other: { entries: [], pending: [] },
    third: { entries: [{ ...helper, archived: true }], pending: [] },
  } })
  await writeFile(file, original)
  const migrated = (await store.view('web')).entries[1]
  assert.equal(migrated.current.presetId, 'hc-helper')
  assert.equal(migrated.definition.name, 'Published helper')
  assert.equal((await store.view('third')).entries[0].activeVersion, null)
  assert.equal(await readFile(file, 'utf8'), original)
  const copy = (body) => call('web', 'POST', '/agents/copy-to-profile', { expectedRevision: 2, targetProfile: 'other', ...body })
  assert.equal((await copy({ id: 'review', expectedRevision: 1 })).error.code, 'revision-conflict')
  assert.equal((await copy({ id: 'review', targetProfile: 'missing' })).error.code, 'profile-not-found')
  const copiedParent = (await copy({ id: 'review' })).value
  assert.equal(copiedParent.status, 'unavailable')
  assert.notEqual(copiedParent.id, 'review')
  assert.equal(copiedParent.diagnostics[0].code, 'profile-delegation-reset')
  assert.equal((await copy({ id: 'review' })).error.code, 'profile-preset-exists')
  const copiedChild = (await copy({ id: 'helper' })).value
  assert.equal(copiedChild.diagnostics[0].code, 'profile-child-scope-reset')
  const copyOther = (await copy({ id: 'helper', targetProfile: 'third' })).value
  assert.notEqual(copyOther.id, copiedChild.id)
  const [targetParent, targetChild] = (await store.view('other')).entries
  assert.equal(targetParent.definition.name, 'Working parent')
  assert.deepEqual(targetParent.definition.delegation, { mode: 'off' })
  assert.equal(targetChild.definition.name, 'Published helper')
  assert.deepEqual(targetChild.definition.childScope, { mode: 'local', parents: [] })
  assert.equal(targetChild.activeVersion, null)
  const persisted = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(persisted.schemaVersion, 2)
  assert.equal('definition' in persisted.profiles.web.entries[1].current, false)
  for (const { entries } of Object.values(persisted.profiles)) {
    for (const entry of entries) {
      for (const key of ['draft', 'versions', 'archived', 'nextVersion']) assert.equal(key in entry, false)
    }
  }
  assert.equal((await store.view('web')).entries[1].definition.childScope.mode, 'global')
  const fromSource = (await call('web', 'GET', '/agents/profiles')).value.destinations
  assert.deepEqual(fromSource.map(({ sourceId, profile, activeVersion }) => [sourceId, profile, activeVersion]), [
    ['review', 'other', null], ['helper', 'other', null], ['helper', 'third', null],
  ])
  assert.deepEqual((await call('other', 'GET', '/agents/profiles')).value.destinations, [])
})
