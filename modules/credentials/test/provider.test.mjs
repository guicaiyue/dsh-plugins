import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createMockVault } from './mock-vault.mjs'
import {
  createEnv,
  createTestCore,
  makeTempDir,
  removeTempDir,
  testConfig,
} from './helpers.mjs'
import { createProvider } from '../src/host/lib/provider.mjs'
import { normalizeConfig } from '../src/host/lib/config.mjs'
import { maskCredential } from '../src/host/lib/mask.mjs'
import { handleStateRequest, registerStateRoute, STATE_PATH } from '../src/host/lib/http.mjs'
import {
  encodeFolderName,
  encodeRefItem,
} from '../src/host/lib/item-codec.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'

function codeOf(fn) {
  try {
    fn()
    return undefined
  } catch (error) {
    assert.ok(error instanceof VaultwardenError)
    return error.code
  }
}

async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof VaultwardenError, `expected VaultwardenError, got ${error}`)
    assert.equal(error.code, code)
    return true
  })
}

test('unconfigured provider resolves env only and rejects writes', async () => {
  const dir = await makeTempDir()
  const core = createProvider({
    config: normalizeConfig({}),
    env: createEnv({ process: { DEMO_KEY: 'env-value' }, 'project-env': { PROJECT_KEY: 'project-value' } }),
    stateDir: dir,
    legacyPath: path.join(dir, '.credentials.yaml'),
  })
  try {
    assert.deepEqual(await core.resolve('DEMO_KEY'), { value: 'env-value', source: 'env' })
    assert.deepEqual(await core.resolve('PROJECT_KEY'), { value: 'project-value', source: 'project-env' })
    assert.equal(await core.resolve('MISSING'), undefined)
    assert.deepEqual(await core.describe('DEMO_KEY'), { configured: true, source: 'env', writable: false })
    assert.deepEqual(await core.describe('MISSING'), { configured: false, writable: false })
    assert.equal(await core.readRecord('client-connection/browser-session'), undefined)
    assert.deepEqual(await core.listRecords(), [])
    await rejectsCode(core.set('DEMO_KEY', 'x'), 'VAULTWARDEN_UNCONFIGURED')
    await rejectsCode(core.unset('DEMO_KEY'), 'VAULTWARDEN_UNCONFIGURED')
    await rejectsCode(core.modifyRecord('client-connection/browser-session', () => ({ kind: 'api-key' })), 'VAULTWARDEN_UNCONFIGURED')
    await rejectsCode(core.deleteRecord('client-connection/browser-session'), 'VAULTWARDEN_UNCONFIGURED')
    const status = await core.status()
    assert.equal(status.state, 'unconfigured')
    assert.equal(status.configured, false)
    assert.equal(status.writable, false)
  } finally {
    await core.dispose()
    await removeTempDir(dir)
  }
})

test('ref CRUD preserves seam semantics, masking, env fallback, and events', async () => {
  const mock = await createMockVault()
  const env = createEnv({
    process: { DEMO_KEY: 'env-value', ENV_ONLY: 'env-only', EMPTY_OVER_ENV: '' },
    'project-env': { PROJECT_ONLY: 'project-value', EMPTY_OVER_ENV: 'project-fallback' },
    'user-env': { USER_ONLY: 'user-value' },
  })
  const ctx = await createTestCore({ mock, env })
  const { core, events } = ctx
  try {
    assert.deepEqual(await core.resolve('ENV_ONLY'), { value: 'env-only', source: 'env' })
    assert.deepEqual(await core.resolve('PROJECT_ONLY'), { value: 'project-value', source: 'project-env' })
    assert.deepEqual(await core.resolve('USER_ONLY'), { value: 'user-value', source: 'user-env' })
    assert.deepEqual(await core.resolve('EMPTY_OVER_ENV'), { value: 'project-fallback', source: 'project-env' })
    assert.deepEqual(await core.describe('ENV_ONLY'), { configured: true, source: 'env', writable: true })

    const sentinel = 'sk-demo-ABCDEFGHIJKLMNOPQRSTUVWXYZ-0123456789'
    await core.set('DEMO_KEY', sentinel)
    assert.deepEqual(events.refs, ['DEMO_KEY'])
    assert.deepEqual(await core.resolve('DEMO_KEY'), { value: sentinel, source: 'file' })
    const described = await core.describe('DEMO_KEY')
    assert.equal(described.configured, true)
    assert.equal(described.source, 'file')
    assert.equal(described.writable, true)
    assert.equal(described.masked, maskCredential(sentinel))
    assert.notEqual(described.masked, sentinel)
    assert.ok(!Object.prototype.hasOwnProperty.call(described, 'value'))
    assert.ok(described.masked.includes('•'))

    // A stored value ranks over the env fallback; unsetting reveals env again.
    await core.set('ENV_ONLY', 'vault-value')
    assert.deepEqual(await core.resolve('ENV_ONLY'), { value: 'vault-value', source: 'file' })
    await core.unset('ENV_ONLY')
    assert.deepEqual(await core.resolve('ENV_ONLY'), { value: 'env-only', source: 'env' })
    assert.deepEqual(events.refs, ['DEMO_KEY', 'ENV_ONLY', 'ENV_ONLY'])

    // Unsetting an absent ref is a no-op and emits nothing.
    await core.unset('NEVER_SET')
    assert.equal(events.refs.length, 3)

    // Empty values and invalid names are rejected without a write/event.
    await rejectsCode(core.set('DEMO_KEY', ''), 'VAULTWARDEN_INVALID_VALUE')
    await rejectsCode(core.set('BAD-NAME', 'v'), 'VAULTWARDEN_INVALID_VALUE')
    assert.equal(events.refs.length, 3)

    await core.unset('DEMO_KEY')
    assert.deepEqual(await core.resolve('DEMO_KEY'), { value: 'env-value', source: 'env' })
    assert.equal(events.refs.length, 4)

    const live = [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
    assert.equal(live.length, 0)
    assert.equal(mock.deleteEndpointHits.length, 0)
    const deleteRequests = mock.requests.filter(request => request.path.includes('/delete'))
    assert.ok(deleteRequests.length >= 1)
    assert.ok(deleteRequests.every(request => request.method === 'PUT'))
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('record CRUD supports grants, empty api-key records, no-op mutations, and events', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const { core, events } = ctx
  const sessionKey = 'client-connection/browser-session'
  try {
    assert.deepEqual(await core.describeRecord(sessionKey), { configured: false, writable: true })
    assert.equal(await core.readRecord(sessionKey), undefined)

    const grant = { kind: 'grant', payload: { token: 'record-sentinel', nested: [1, true, null, { x: '中文' }] } }
    let observed
    const created = await core.modifyRecord(sessionKey, current => {
      observed = current
      return grant
    })
    assert.equal(observed, undefined)
    assert.deepEqual(created, grant)
    assert.deepEqual(events.records, [sessionKey])
    assert.deepEqual(await core.readRecord(sessionKey), grant)
    assert.deepEqual(await core.describeRecord(sessionKey), { configured: true, kind: 'grant', writable: true })
    assert.deepEqual(await core.listRecords(), [{ key: sessionKey, kind: 'grant' }])

    const beforeCipherCount = mock.ciphers.size
    const current = await core.readRecord(sessionKey)
    const noop = await core.modifyRecord(sessionKey, existing => {
      assert.deepEqual(existing, grant)
      return undefined
    })
    assert.deepEqual(noop, grant)
    assert.equal(events.records.length, 1)
    assert.equal(mock.ciphers.size, beforeCipherCount)

    const updated = await core.modifyRecord(sessionKey, existing => ({
      ...existing,
      payload: { ...existing.payload, token: 'record-sentinel-2', added: { a: 1 } },
    }))
    assert.equal(updated.payload.token, 'record-sentinel-2')
    assert.deepEqual(await core.readRecord(sessionKey), updated)
    assert.equal(events.records.length, 2)

    await core.modifyRecord('provider/openai', () => ({ kind: 'api-key' }))
    assert.deepEqual(await core.readRecord('provider/openai'), { kind: 'api-key' })
    assert.deepEqual(await core.describeRecord('provider/openai'), { configured: true, kind: 'api-key', writable: true })
    const withKey = await core.modifyRecord('provider/openai', existing => ({
      ...existing,
      key: 'k-123',
      env: { OPENAI_API_KEY: 'v-1', OTHER: 'v-2' },
    }))
    assert.deepEqual(withKey, { kind: 'api-key', key: 'k-123', env: { OPENAI_API_KEY: 'v-1', OTHER: 'v-2' } })
    assert.deepEqual(await core.listRecords(), [
      { key: sessionKey, kind: 'grant' },
      { key: 'provider/openai', kind: 'api-key' },
    ])

    await core.deleteRecord(sessionKey)
    assert.equal(await core.readRecord(sessionKey), undefined)
    assert.equal(events.records.length, 5)
    await core.deleteRecord(sessionKey)
    assert.equal(events.records.length, 5)
    assert.deepEqual(await core.listRecords(), [{ key: 'provider/openai', kind: 'api-key' }])

    await rejectsCode(core.modifyRecord('provider/openai', () => ({ kind: 'api-key', extra: 1 })), 'VAULTWARDEN_INVALID_VALUE')
    await rejectsCode(core.modifyRecord('Bad/Key', () => ({ kind: 'api-key' })), 'VAULTWARDEN_INVALID_VALUE')
    assert.equal(mock.deleteEndpointHits.length, 0)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('readOnly rejects every write before any network access and can be toggled', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const { core, dir } = ctx
  try {
    await core.policy.setReadOnly(true)
    const before = mock.requests.length
    await rejectsCode(core.set('DEMO_KEY', 'value'), 'VAULTWARDEN_READ_ONLY')
    await rejectsCode(core.unset('DEMO_KEY'), 'VAULTWARDEN_READ_ONLY')
    await rejectsCode(core.modifyRecord('client-connection/browser-session', () => ({ kind: 'api-key' })), 'VAULTWARDEN_READ_ONLY')
    await rejectsCode(core.deleteRecord('client-connection/browser-session'), 'VAULTWARDEN_READ_ONLY')
    assert.equal(mock.requests.length, before)
    assert.equal(await core.resolve('DEMO_KEY'), undefined)
    assert.ok(mock.requests.length > before) // read is allowed to connect

    const status = await core.status()
    assert.equal(status.readOnly, true)
    assert.equal(status.writable, false)
    const stored = JSON.parse(await readFile(path.join(dir, 'state.json'), 'utf8'))
    assert.equal(stored.readOnly, true)
    assert.equal(stored.legacyImported, false)

    const toggled = await core.setReadOnly(false)
    assert.equal(toggled.readOnly, false)
    await core.set('DEMO_KEY', 'after-toggle')
    assert.deepEqual(await core.resolve('DEMO_KEY'), { value: 'after-toggle', source: 'file' })
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('readOnly wins before network even when Vaultwarden is unreachable', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  try {
    await ctx.core.policy.setReadOnly(true)
    await mock.close()
    await rejectsCode(ctx.core.set('DEMO_KEY', 'value'), 'VAULTWARDEN_READ_ONLY')
    await rejectsCode(ctx.core.unset('DEMO_KEY'), 'VAULTWARDEN_READ_ONLY')
    await rejectsCode(ctx.core.modifyRecord('client-connection/browser-session', () => ({ kind: 'api-key' })), 'VAULTWARDEN_READ_ONLY')
    await rejectsCode(ctx.core.deleteRecord('client-connection/browser-session'), 'VAULTWARDEN_READ_ONLY')
    assert.equal(await ctx.core.resolve('DEMO_KEY'), undefined)
    const status = await ctx.core.status()
    assert.equal(status.state, 'degraded')
    assert.equal(status.readOnly, true)
    assert.equal(status.writable, false)
  } finally {
    await ctx.cleanup()
    await mock.close().catch(() => {})
  }
})

test('writes reconcile an external item added after the last sync (no duplicate, real delete)', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const { core } = ctx
  try {
    // Establish a ready snapshot with no folder/items.
    assert.equal(await core.resolve('MISSING'), undefined)

    const folder = mock.createFolderDirect(encodeFolderName('DSH', mock.userKey))
    const external = encodeRefItem({
      ref: 'EXTERNAL_REF',
      value: 'external-value',
      userKey: mock.userKey,
      folderId: folder.id,
      encryptedFor: mock.userId,
    })
    mock.createCipherDirect(external)

    await core.set('EXTERNAL_REF', 'updated-value')
    const live = [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
    // The new-format Secure Note is created; the legacy Login is migrated on
    // a later sync and remains until then.
    assert.equal(live.length, 2)
    assert.equal(live.filter(cipher => cipher.type === 2).length, 1)
    assert.equal(live.filter(cipher => cipher.type === 1).length, 1)
    assert.deepEqual(await core.resolve('EXTERNAL_REF'), { value: 'updated-value', source: 'file' })

    const second = encodeRefItem({
      ref: 'EXTERNAL_UNSET',
      value: 'external-unset-value',
      userKey: mock.userKey,
      folderId: folder.id,
      encryptedFor: mock.userId,
    })
    mock.createCipherDirect(second)
    await core.unset('EXTERNAL_UNSET')
    assert.equal(await core.resolve('EXTERNAL_UNSET'), undefined)
    const softDeleted = [...mock.ciphers.values()].filter(cipher => cipher.deletedDate)
    assert.equal(softDeleted.length, 1)
    assert.equal(mock.deleteEndpointHits.length, 0)
    const deleteRequests = mock.requests.filter(request => request.path.includes('/delete'))
    assert.ok(deleteRequests.length === 1 && deleteRequests[0].method === 'PUT')
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('status and state route expose only safe state and drive refresh/readOnly', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const { core } = ctx
  try {
    const secret = 'sk-status-sentinel-ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    await core.set('STATUS_KEY', secret)
    const status = await core.status()
    assert.equal(status.state, 'ready')
    assert.equal(status.configured, true)
    assert.equal(status.serverUrl, mock.url)
    assert.equal(status.account, mock.account)
    assert.equal(status.writable, true)
    assert.equal(status.readOnly, false)
    assert.equal(status.counts.refs, 1)
    assert.equal(status.counts.records, 0)
    assert.equal(typeof status.lastSyncAt, 'string')
    assert.equal(status.legacy.available, false)
    assert.equal(status.legacy.imported, false)
    assert.ok(!JSON.stringify(status).includes(secret))
    assert.ok(!Object.prototype.hasOwnProperty.call(status, 'password'))

    const getResponse = await handleStateRequest(new Request('http://localhost/api/credentials-vaultwarden/state'), core)
    assert.equal(getResponse.status, 200)
    assert.equal(getResponse.headers.get('cache-control'), 'no-store')
    const getBody = await getResponse.json()
    assert.equal(getBody.ok, true)
    assert.equal(getBody.value.state, 'ready')
    assert.ok(!JSON.stringify(getBody).includes(secret))

    const syncBefore = mock.requests.filter(request => request.path === '/api/sync').length
    const refreshResponse = await handleStateRequest(new Request('http://localhost/api/credentials-vaultwarden/state', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'refresh' }),
    }), core)
    assert.equal(refreshResponse.status, 200)
    assert.equal((await refreshResponse.json()).ok, true)
    assert.ok(mock.requests.filter(request => request.path === '/api/sync').length > syncBefore)

    const readOnlyResponse = await handleStateRequest(new Request('http://localhost/api/credentials-vaultwarden/state', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'setReadOnly', readOnly: true }),
    }), core)
    assert.equal(readOnlyResponse.status, 200)
    assert.equal((await readOnlyResponse.json()).value.readOnly, true)
    await rejectsCode(core.set('STATUS_KEY', 'new'), 'VAULTWARDEN_READ_ONLY')

    for (const [body, statusCode] of [
      [{ action: 'setReadOnly', readOnly: 'yes' }, 400],
      [{ action: 'unknown' }, 400],
      [[], 400],
    ]) {
      const response = await handleStateRequest(new Request('http://localhost/api/credentials-vaultwarden/state', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }), core)
      assert.equal(response.status, statusCode)
      assert.equal((await response.json()).ok, false)
    }
    const badJson = await handleStateRequest(new Request('http://localhost/api/credentials-vaultwarden/state', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    }), core)
    assert.equal(badJson.status, 400)
    const wrongMethod = await handleStateRequest(new Request('http://localhost/api/credentials-vaultwarden/state', { method: 'DELETE' }), core)
    assert.equal(wrongMethod.status, 405)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('state route registers inside the connection owner fence', async () => {
  const registered = []
  let injected = null
  const cleanups = []
  const ctx = {
    inject(deps, callback) {
      injected = deps
      callback({ connection: { fetch: { register(route) { registered.push(route); return () => {} } } }, effect(fn) { cleanups.push(fn()) } })
    },
    effect() {},
  }
  registerStateRoute(ctx, { status: async () => ({}) }, { warn() {} })
  assert.deepEqual(injected, ['connection'])
  assert.equal(registered.length, 8)
  assert.equal(registered[0].path, STATE_PATH)
  assert.deepEqual(registered[0].methods, ['GET', 'POST'])
  assert.equal(registered[0].requestBody, 'buffered')
  assert.equal(typeof registered[0].fetch, 'function')
  const byPath = new Map(registered.map(route => [route.path, route]))
  for (const path of [
    '/api/credentials-vaultwarden/credentials',
    '/api/credentials-vaultwarden/credentials/reveal',
    '/api/credentials-vaultwarden/credentials/create',
    '/api/credentials-vaultwarden/credentials/update',
    '/api/credentials-vaultwarden/credentials/delete',
    '/api/credentials-vaultwarden/private-records',
    '/api/credentials-vaultwarden/private-records/get',
  ]) {
    assert.ok(byPath.has(path), `missing route ${path}`)
    assert.equal(byPath.get(path).requestBody, 'buffered')
  }
  assert.deepEqual(byPath.get('/api/credentials-vaultwarden/credentials').methods, ['GET'])
  assert.deepEqual(byPath.get('/api/credentials-vaultwarden/credentials/reveal').methods, ['POST'])
  assert.deepEqual(byPath.get('/api/credentials-vaultwarden/credentials/create').methods, ['POST'])
  assert.deepEqual(byPath.get('/api/credentials-vaultwarden/credentials/update').methods, ['POST'])
  assert.deepEqual(byPath.get('/api/credentials-vaultwarden/credentials/delete').methods, ['POST'])
  assert.deepEqual(byPath.get('/api/credentials-vaultwarden/private-records').methods, ['GET'])
  assert.deepEqual(byPath.get('/api/credentials-vaultwarden/private-records/get').methods, ['POST'])
})
