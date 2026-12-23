import test from 'node:test'
import assert from 'node:assert/strict'
import { createMockVault } from './mock-vault.mjs'
import { createTestCore } from './helpers.mjs'
import {
  handleCredentialCreateRequest,
  handleCredentialDeleteRequest,
  handleCredentialRevealRequest,
  handleCredentialUpdateRequest,
  handleCredentialsListRequest,
  handlePrivateRecordGetRequest,
  handlePrivateRecordsListRequest,
  CREDENTIALS_PATH,
} from '../src/host/lib/http.mjs'
import { decryptString } from '../src/host/lib/crypto/enc-string.mjs'
import { unwrapItemKey } from '../src/host/lib/crypto/keys.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'
import { encodeFolderName, encodeRefItem } from '../src/host/lib/item-codec.mjs'

function jsonRequest(method, path, body) {
  const init = { method, headers: {} }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
  }
  return new Request(`http://localhost${path}`, init)
}

async function call(handler, method, path, body) {
  const response = await handler(jsonRequest(method, path, body), call.core)
  const text = await response.text()
  let payload
  try { payload = JSON.parse(text) } catch { payload = undefined }
  return { response, payload, text }
}

function makeCaller(core) {
  call.core = core
  return call
}

function fieldPlaintext(cipher, userKey) {
  const itemKey = typeof cipher.key === 'string' ? unwrapItemKey(cipher.key, userKey) : userKey
  try {
    return cipher.fields.map(field => ({
      name: decryptString(field.name, itemKey),
      value: decryptString(field.value, itemKey),
      type: field.type,
    }))
  } finally {
    if (itemKey !== userKey) itemKey.fill(0)
  }
}

function liveCiphers(mock) {
  return [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
}

test('credential CRUD routes expose metadata only, reveal explicitly, and keep values out of lists', async () => {
  const mock = await createMockVault()
  const events = {}
  const ctx = await createTestCore({ mock, events })
  const { core } = ctx
  const callApi = makeCaller(core)
  try {
    await core.ensureReady()
    const secret = 'sk-page-secret-sentinel-ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    const list0 = await callApi(handleCredentialsListRequest, 'GET', CREDENTIALS_PATH)
    assert.equal(list0.response.status, 200)
    assert.deepEqual(list0.payload, { ok: true, value: [] })
    assert.equal(list0.response.headers.get('cache-control'), 'no-store')

    const created = await callApi(handleCredentialCreateRequest, 'POST', '/api/credentials-vaultwarden/credentials/create', {
      key: 'openai.api-key',
      value: secret,
      description: 'shared with another CLI',
    })
    assert.equal(created.response.status, 200)
    assert.equal(created.payload.ok, true)
    assert.deepEqual(created.payload.value, {
      key: 'openai.api-key',
      description: 'shared with another CLI',
      hasValue: true,
      updatedAt: created.payload.value.updatedAt,
    })
    assert.equal(typeof created.payload.value.updatedAt, 'string')
    assert.ok(!created.text.includes(secret))
    assert.equal(created.response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(events.refs ?? [], []) // non-POSIX key is not exposed to the DSH seam
    await assert.rejects(core.resolve('openai.api-key'), error => {
      assert.ok(error instanceof VaultwardenError)
      assert.equal(error.code, 'VAULTWARDEN_INVALID_VALUE')
      return true
    })

    const live = liveCiphers(mock)
    assert.equal(live.length, 1)
    assert.equal(live[0].type, 2)
    assert.equal(live[0].notes, null)
    const fields = fieldPlaintext(live[0], mock.userKey)
    assert.deepEqual(fields.map(field => field.name).sort(), ['description', 'value'])
    assert.ok(fields.every(field => field.type === 0))
    assert.ok(!fields.some(field => field.name.startsWith('dsh-')))
    assert.equal(fields.find(field => field.name === 'value').value, secret)
    assert.equal(fields.find(field => field.name === 'description').value, 'shared with another CLI')
    const itemKey = unwrapItemKey(live[0].key, mock.userKey)
    try {
      assert.equal(decryptString(live[0].name, itemKey), 'openai.api-key')
    } finally {
      itemKey.fill(0)
    }

    const list = await callApi(handleCredentialsListRequest, 'GET', CREDENTIALS_PATH)
    assert.equal(list.payload.value.length, 1)
    assert.equal(list.payload.value[0].key, 'openai.api-key')
    assert.equal(list.payload.value[0].hasValue, true)
    assert.equal(list.payload.value[0].description, 'shared with another CLI')
    assert.ok(!list.text.includes(secret))

    const reveal = await callApi(handleCredentialRevealRequest, 'POST', '/api/credentials-vaultwarden/credentials/reveal', { key: 'openai.api-key' })
    assert.equal(reveal.response.status, 200)
    assert.deepEqual(reveal.payload.value, { key: 'openai.api-key', value: secret })
    assert.equal(reveal.response.headers.get('cache-control'), 'no-store')
    const revealGet = await callApi(handleCredentialRevealRequest, 'GET', '/api/credentials-vaultwarden/credentials/reveal')
    assert.equal(revealGet.response.status, 405)

    const updatedDescription = await callApi(handleCredentialUpdateRequest, 'POST', '/api/credentials-vaultwarden/credentials/update', {
      key: 'openai.api-key',
      description: 'updated description',
    })
    assert.equal(updatedDescription.response.status, 200)
    assert.equal(updatedDescription.payload.value.description, 'updated description')
    assert.equal((await core.revealCredential('openai.api-key')).value, secret)

    const updatedValue = await callApi(handleCredentialUpdateRequest, 'POST', '/api/credentials-vaultwarden/credentials/update', {
      key: 'openai.api-key',
      value: 'sk-updated-secret-sentinel',
    })
    assert.equal(updatedValue.response.status, 200)
    assert.equal(updatedValue.payload.value.description, 'updated description')
    assert.equal((await core.revealCredential('openai.api-key')).value, 'sk-updated-secret-sentinel')

    const duplicate = await callApi(handleCredentialCreateRequest, 'POST', '/api/credentials-vaultwarden/credentials/create', {
      key: 'openai.api-key',
      value: 'other',
    })
    assert.equal(duplicate.response.status, 409)
    assert.equal(duplicate.payload.error.code, 'credential-exists')

    const removed = await callApi(handleCredentialDeleteRequest, 'POST', '/api/credentials-vaultwarden/credentials/delete', { key: 'openai.api-key' })
    assert.equal(removed.response.status, 200)
    assert.deepEqual(removed.payload.value, { deleted: true })
    assert.equal(liveCiphers(mock).length, 0)
    assert.equal(mock.deleteEndpointHits.length, 0)
    assert.equal([...mock.ciphers.values()].filter(cipher => cipher.deletedDate).length, 1)
    const missing = await callApi(handleCredentialDeleteRequest, 'POST', '/api/credentials-vaultwarden/credentials/delete', { key: 'openai.api-key' })
    assert.equal(missing.response.status, 404)
    assert.equal(missing.payload.error.code, 'credential-not-found')
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('credential validation maps to stable page error codes', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const { core } = ctx
  const callApi = makeCaller(core)
  try {
    await core.ensureReady()
    const cases = [
      [handleCredentialCreateRequest, '{not json', 400, 'invalid-request'],
      [handleCredentialCreateRequest, '[]', 400, 'invalid-request'],
      [handleCredentialCreateRequest, { key: 'A', value: 'v', extra: true }, 400, 'invalid-request'],
      [handleCredentialCreateRequest, { key: 'bad key', value: 'v' }, 400, 'invalid-key'],
      [handleCredentialCreateRequest, { key: 'A'.repeat(129), value: 'v' }, 400, 'invalid-key'],
      [handleCredentialCreateRequest, { key: 'A/B', value: 'v' }, 400, 'invalid-key'],
      [handleCredentialCreateRequest, { key: 'GOOD', value: '' }, 400, 'invalid-value'],
      [handleCredentialCreateRequest, { key: 'GOOD', value: 12 }, 400, 'invalid-value'],
      [handleCredentialCreateRequest, { key: 'GOOD', value: 'v'.repeat(64 * 1024 + 1) }, 400, 'invalid-value'],
      [handleCredentialCreateRequest, { key: 'GOOD', value: 'v', description: 'line1\nline2' }, 400, 'invalid-description'],
      [handleCredentialCreateRequest, { key: 'GOOD', value: 'v', description: 'x'.repeat(501) }, 400, 'invalid-description'],
      [handleCredentialCreateRequest, { key: 'GOOD' }, 400, 'invalid-request'],
      [handleCredentialUpdateRequest, { key: 'MISSING', value: 'v' }, 404, 'credential-not-found'],
      [handleCredentialUpdateRequest, { key: 'MISSING' }, 400, 'invalid-request'],
      [handleCredentialUpdateRequest, { key: 'MISSING', value: '' }, 400, 'invalid-value'],
      [handleCredentialRevealRequest, { key: 'MISSING' }, 404, 'credential-not-found'],
      [handleCredentialDeleteRequest, { key: 'MISSING' }, 404, 'credential-not-found'],
    ]
    for (const [handler, body, status, code] of cases) {
      const result = await callApi(handler, 'POST', '/api/credentials-vaultwarden/credentials/x', body)
      assert.equal(result.response.status, status, `body=${JSON.stringify(body)}`)
      assert.equal(result.payload.ok, false)
      assert.equal(result.payload.error.code, code, `body=${JSON.stringify(body)}`)
      assert.equal(result.response.headers.get('cache-control'), 'no-store')
    }

    const trimmed = await callApi(handleCredentialCreateRequest, 'POST', '/api/credentials-vaultwarden/credentials/create', {
      key: '  TRIM_KEY  ',
      value: 'trimmed-value',
    })
    assert.equal(trimmed.response.status, 200)
    assert.equal(trimmed.payload.value.key, 'TRIM_KEY')
    assert.deepEqual(await core.resolve('TRIM_KEY'), { value: 'trimmed-value', source: 'file' })
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('readOnly blocks write routes at the server but keeps list and reveal available', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const { core } = ctx
  const callApi = makeCaller(core)
  try {
    await core.ensureReady()
    const created = await callApi(handleCredentialCreateRequest, 'POST', '/api/credentials-vaultwarden/credentials/create', {
      key: 'RO_CRED',
      value: 'ro-secret',
    })
    assert.equal(created.response.status, 200)
    await core.setReadOnly(true)
    const list = await callApi(handleCredentialsListRequest, 'GET', CREDENTIALS_PATH)
    assert.equal(list.response.status, 200)
    assert.equal(list.payload.value.length, 1)
    const reveal = await callApi(handleCredentialRevealRequest, 'POST', '/api/credentials-vaultwarden/credentials/reveal', { key: 'RO_CRED' })
    assert.equal(reveal.response.status, 200)
    assert.equal(reveal.payload.value.value, 'ro-secret')
    for (const [handler, body] of [
      [handleCredentialCreateRequest, { key: 'RO_NEW', value: 'v' }],
      [handleCredentialUpdateRequest, { key: 'RO_CRED', description: 'x' }],
      [handleCredentialDeleteRequest, { key: 'RO_CRED' }],
    ]) {
      const result = await callApi(handler, 'POST', '/api/credentials-vaultwarden/credentials/x', body)
      assert.equal(result.response.status, 409)
      assert.equal(result.payload.error.code, 'read-only')
    }
    assert.equal(liveCiphers(mock).length, 1)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('private records routes are read-only metadata and summary only', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const { core } = ctx
  const callApi = makeCaller(core)
  try {
    await core.ensureReady()
    const apiKeySentinel = 'private-api-key-sentinel-9f4b'
    const envSentinel = 'private-env-value-sentinel-2c7e'
    const payloadSentinel = 'private-grant-payload-sentinel-7d1a'
    await core.modifyRecord('llm-pi-ai/xirizhi', () => ({
      kind: 'api-key',
      key: apiKeySentinel,
      env: { OPENAI_API_KEY: envSentinel, OTHER_KEY: 'other' },
    }))
    await core.modifyRecord('client-connection/browser-session', () => ({
      kind: 'grant',
      payload: { token: payloadSentinel, nested: { secret: payloadSentinel } },
    }))

    const list = await callApi(handlePrivateRecordsListRequest, 'GET', '/api/credentials-vaultwarden/private-records')
    assert.equal(list.response.status, 200)
    assert.equal(list.response.headers.get('cache-control'), 'no-store')
    assert.equal(list.payload.value.length, 2)
    assert.ok(list.payload.value.every(row => row.key && row.kind && !('record' in row) && !('payload' in row)))
    assert.ok(!list.text.includes(apiKeySentinel))
    assert.ok(!list.text.includes(envSentinel))
    assert.ok(!list.text.includes(payloadSentinel))

    const apiKeyDetail = await callApi(handlePrivateRecordGetRequest, 'POST', '/api/credentials-vaultwarden/private-records/get', {
      key: 'llm-pi-ai/xirizhi',
    })
    assert.equal(apiKeyDetail.response.status, 200)
    assert.equal(apiKeyDetail.payload.value.key, 'llm-pi-ai/xirizhi')
    assert.equal(apiKeyDetail.payload.value.kind, 'api-key')
    assert.deepEqual(apiKeyDetail.payload.value.summary, {
      hasKey: true,
      hasEnv: true,
      envNames: ['OPENAI_API_KEY', 'OTHER_KEY'],
    })
    assert.ok(!apiKeyDetail.text.includes(apiKeySentinel))
    assert.ok(!apiKeyDetail.text.includes(envSentinel))
    assert.ok(!apiKeyDetail.text.includes('private-env'))

    const grantDetail = await callApi(handlePrivateRecordGetRequest, 'POST', '/api/credentials-vaultwarden/private-records/get', {
      key: 'client-connection/browser-session',
    })
    assert.equal(grantDetail.response.status, 200)
    assert.deepEqual(grantDetail.payload.value.summary, { hasKey: false, hasEnv: false, envNames: [] })
    assert.ok(!grantDetail.text.includes(payloadSentinel))

    const missing = await callApi(handlePrivateRecordGetRequest, 'POST', '/api/credentials-vaultwarden/private-records/get', {
      key: 'client-connection/missing',
    })
    assert.equal(missing.response.status, 404)
    assert.equal(missing.payload.error.code, 'credential-not-found')
    const invalid = await callApi(handlePrivateRecordGetRequest, 'POST', '/api/credentials-vaultwarden/private-records/get', {
      key: 'Bad/Key',
    })
    assert.equal(invalid.response.status, 400)
    assert.equal(invalid.payload.error.code, 'invalid-request')
    const getMethod = await callApi(handlePrivateRecordGetRequest, 'GET', '/api/credentials-vaultwarden/private-records/get')
    assert.equal(getMethod.response.status, 405)

    await core.setReadOnly(true)
    const readOnlyDetail = await callApi(handlePrivateRecordGetRequest, 'POST', '/api/credentials-vaultwarden/private-records/get', {
      key: 'llm-pi-ai/xirizhi',
    })
    assert.equal(readOnlyDetail.response.status, 200)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('page and seam writes emit reference-updated exactly once per valid ref change', async () => {
  const mock = await createMockVault()
  const events = {}
  const ctx = await createTestCore({ mock, events })
  const { core } = ctx
  const callApi = makeCaller(core)
  try {
    await core.ensureReady()
    assert.deepEqual(events.refs ?? [], [])
    await callApi(handleCredentialCreateRequest, 'POST', '/api/credentials-vaultwarden/credentials/create', {
      key: 'EVENT_KEY',
      value: 'v1',
    })
    assert.deepEqual(events.refs, ['EVENT_KEY'])
    await callApi(handleCredentialUpdateRequest, 'POST', '/api/credentials-vaultwarden/credentials/update', {
      key: 'EVENT_KEY',
      description: 'd1',
    })
    assert.deepEqual(events.refs, ['EVENT_KEY', 'EVENT_KEY'])
    // Same value + same description is a no-op and must not emit.
    await callApi(handleCredentialUpdateRequest, 'POST', '/api/credentials-vaultwarden/credentials/update', {
      key: 'EVENT_KEY',
      value: 'v1',
      description: 'd1',
    })
    assert.deepEqual(events.refs, ['EVENT_KEY', 'EVENT_KEY'])
    await callApi(handleCredentialDeleteRequest, 'POST', '/api/credentials-vaultwarden/credentials/delete', { key: 'EVENT_KEY' })
    assert.deepEqual(events.refs, ['EVENT_KEY', 'EVENT_KEY', 'EVENT_KEY'])

    await core.set('SEAM_KEY', 'seam-value')
    assert.deepEqual(events.refs.at(-1), 'SEAM_KEY')
    await core.unset('SEAM_KEY')
    assert.deepEqual(events.refs.at(-1), 'SEAM_KEY')
    const count = events.refs.length
    await core.unset('MISSING_SEAM_KEY')
    assert.equal(events.refs.length, count)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('update maps exhausted Vaultwarden conflicts to vaultwarden-conflict', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const { core } = ctx
  const callApi = makeCaller(core)
  try {
    await core.ensureReady()
    await callApi(handleCredentialCreateRequest, 'POST', '/api/credentials-vaultwarden/credentials/create', {
      key: 'CONFLICT_KEY',
      value: 'v1',
    })
    mock.setConflictWrites(20)
    const result = await callApi(handleCredentialUpdateRequest, 'POST', '/api/credentials-vaultwarden/credentials/update', {
      key: 'CONFLICT_KEY',
      value: 'v2',
    })
    assert.equal(result.response.status, 409)
    assert.equal(result.payload.error.code, 'vaultwarden-conflict')
    assert.equal((await core.revealCredential('CONFLICT_KEY')).value, 'v1')
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('page delete also soft-deletes a not-yet-migrated old Login for a POSIX key', async () => {
  const mock = await createMockVault()
  const events = {}
  const ctx = await createTestCore({ mock, events })
  const { core } = ctx
  const callApi = makeCaller(core)
  try {
    await core.ensureReady()
    await callApi(handleCredentialCreateRequest, 'POST', '/api/credentials-vaultwarden/credentials/create', {
      key: 'BOTH_KEY',
      value: 'new-value',
    })
    const dshFolder = mock.createFolderDirect(encodeFolderName('DSH', mock.userKey))
    mock.createCipherDirect(encodeRefItem({
      ref: 'BOTH_KEY',
      value: 'old-value',
      userKey: mock.userKey,
      folderId: dshFolder.id,
      encryptedFor: mock.userId,
    }))
    const before = events.refs.length
    const deleted = await callApi(handleCredentialDeleteRequest, 'POST', '/api/credentials-vaultwarden/credentials/delete', { key: 'BOTH_KEY' })
    assert.equal(deleted.response.status, 200)
    assert.ok(events.refs.length >= before + 1)
    assert.equal(events.refs.at(-1), 'BOTH_KEY')
    assert.equal(liveCiphers(mock).length, 0)
    assert.equal([...mock.ciphers.values()].filter(cipher => cipher.deletedDate).length, 2)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})
