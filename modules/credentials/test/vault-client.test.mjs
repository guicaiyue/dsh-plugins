import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createMockVault } from './mock-vault.mjs'
import { VaultwardenClient } from '../src/host/lib/vault-client.mjs'
import { deviceFor } from '../src/host/lib/config.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'

function makeClient(mock, options = {}) {
  return new VaultwardenClient({
    baseUrl: mock.url,
    device: deviceFor(mock.url, mock.account),
    ...options,
  })
}

async function login(client, mock) {
  const token = await client.tokenPassword({ account: mock.account, passwordHash: mock.serverHash })
  return token.access_token
}

async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof VaultwardenError)
    assert.equal(error.code, code)
    return true
  })
}

test('password grant sends serverHash, never the plaintext, with expected form fields and headers', async () => {
  const mock = await createMockVault()
  try {
    const client = makeClient(mock)
    const prelogin = await client.prelogin(mock.account)
    assert.equal(prelogin.kdf, 0)
    const response = await client.tokenPassword({
      account: mock.account,
      passwordHash: mock.serverHash,
    })
    assert.equal(typeof response.access_token, 'string')
    assert.equal(typeof response.refresh_token, 'string')
    assert.equal(response.Key, mock.encryptedUserKey)

    const tokenRequest = mock.requests.find(request => request.path === '/identity/connect/token')
    assert.equal(tokenRequest.method, 'POST')
    assert.equal(tokenRequest.headers['content-type'], 'application/x-www-form-urlencoded')
    assert.equal(tokenRequest.headers['device-type'], '25')
    assert.equal(typeof tokenRequest.headers['bitwarden-client-version'], 'string')
    assert.equal(tokenRequest.form.grant_type, 'password')
    assert.equal(tokenRequest.form.client_id, 'cli')
    assert.equal(tokenRequest.form.username, mock.account)
    assert.equal(tokenRequest.form.scope, 'api offline_access')
    assert.equal(tokenRequest.form.password, mock.serverHash)
    assert.notEqual(tokenRequest.form.password, mock.password)
    assert.ok(!JSON.stringify(mock.requests).includes(`"password":"${mock.password}"`))
    assert.ok(tokenRequest.form.device_identifier.length > 0)
    assert.equal(tokenRequest.form.device_type, '25')

    const preloginRequest = mock.requests.find(request => request.path === '/identity/accounts/prelogin')
    assert.deepEqual(preloginRequest.json, { email: mock.account })
    assert.equal(preloginRequest.headers['device-type'], '25')

    const sync = await client.sync({ token: response.access_token })
    assert.equal(sync.profile.id, mock.userId)
    const syncRequest = mock.requests.find(request => request.path === '/api/sync')
    assert.equal(syncRequest.query, '?excludeDomains=true')
    assert.equal(syncRequest.headers.authorization, `Bearer ${response.access_token}`)
  } finally {
    await mock.close()
  }
})

test('prelogin falls back to /prelogin/password on 404', async () => {
  const mock = await createMockVault()
  try {
    mock.setPreloginPrimaryMissing(true)
    const client = makeClient(mock)
    const prelogin = await client.prelogin(mock.account)
    assert.equal(prelogin.kdfIterations, mock.kdfIterations)
    assert.ok(mock.requests.some(request => request.path === '/identity/accounts/prelogin/password'))
  } finally {
    await mock.close()
  }
})

test('refresh_token grant rotates tokens and works without the password', async () => {
  const mock = await createMockVault()
  try {
    const client = makeClient(mock)
    const first = await client.tokenPassword({ account: mock.account, passwordHash: mock.serverHash })
    const refreshed = await client.tokenRefresh({ refreshToken: first.refresh_token })
    assert.equal(typeof refreshed.access_token, 'string')
    assert.notEqual(refreshed.access_token, first.access_token)
    assert.equal(typeof refreshed.refresh_token, 'string')
    const refreshRequest = mock.requests.filter(request => request.path === '/identity/connect/token').at(-1)
    assert.equal(refreshRequest.form.grant_type, 'refresh_token')
    assert.equal(refreshRequest.form.client_id, 'cli')
    assert.equal(refreshRequest.form.refresh_token, first.refresh_token)
    const sync = await client.sync({ token: refreshed.access_token })
    assert.equal(sync.profile.id, mock.userId)
  } finally {
    await mock.close()
  }
})

test('2FA challenge is classified without leaking the server body', async () => {
  const mock = await createMockVault()
  try {
    mock.setTwoFactor(true)
    const client = makeClient(mock)
    await assert.rejects(
      client.tokenPassword({ account: mock.account, passwordHash: mock.serverHash }),
      error => {
        assert.ok(error instanceof VaultwardenError)
        assert.equal(error.code, 'VAULTWARDEN_TWO_FACTOR_REQUIRED')
        assert.ok(!error.message.includes('Two factor required.'))
        assert.ok(!error.message.includes(mock.password))
        return true
      },
    )
  } finally {
    await mock.close()
  }
})

test('invalid credentials become AUTH errors without response detail', async () => {
  const mock = await createMockVault()
  try {
    const client = makeClient(mock)
    await assert.rejects(
      client.tokenPassword({ account: mock.account, passwordHash: 'not-the-right-hash' }),
      error => {
        assert.ok(error instanceof VaultwardenError)
        assert.equal(error.code, 'VAULTWARDEN_AUTH_FAILED')
        assert.equal(error.status, 400)
        assert.ok(!error.message.includes('Invalid username'))
        return true
      },
    )
    await rejectsCode(client.sync({ token: 'bogus-token' }), 'VAULTWARDEN_AUTH_FAILED')
  } finally {
    await mock.close()
  }
})

test('429 with Retry-After retries once for retryable reads, and exhausts cleanly', async () => {
  const mock = await createMockVault()
  try {
    const client = makeClient(mock)
    const token = await login(client, mock)
    mock.rateLimitNext('/api/sync', '0', 1)
    const sync = await client.sync({ token })
    assert.equal(sync.profile.id, mock.userId)
    assert.equal(mock.requests.filter(request => request.path === '/api/sync').length, 2)

    mock.rateLimitNext('/api/sync', '0', 2)
    await assert.rejects(client.sync({ token }), error => {
      assert.ok(error instanceof VaultwardenError)
      assert.equal(error.code, 'VAULTWARDEN_RATE_LIMITED')
      assert.equal(error.transient, true)
      assert.equal(error.status, 429)
      return true
    })
  } finally {
    await mock.close()
  }
})

test('writes do not retry after a 429', async () => {
  const mock = await createMockVault()
  try {
    const client = makeClient(mock)
    const token = await login(client, mock)
    mock.rateLimitNext('/api/ciphers', '0', 1)
    await rejectsCode(client.createCipher({ token, cipher: {} }), 'VAULTWARDEN_RATE_LIMITED')
    assert.equal(mock.requests.filter(request => request.path === '/api/ciphers').length, 1)
  } finally {
    await mock.close()
  }
})

test('timeout, network failure, HTML responses, and redirect policy are handled', async () => {
  const hanging = createServer(() => {})
  await new Promise(resolve => hanging.listen(0, '127.0.0.1', resolve))
  const port = hanging.address().port
  try {
    const slow = new VaultwardenClient({
      baseUrl: `http://127.0.0.1:${port}`,
      timeoutMs: 40,
      device: { identifier: 'x', name: 'x', type: 25 },
    })
    await assert.rejects(slow.prelogin('a@example.com'), error => {
      assert.ok(error instanceof VaultwardenError)
      assert.equal(error.code, 'VAULTWARDEN_TIMEOUT')
      assert.equal(error.transient, true)
      return true
    })
  } finally {
    hanging.closeAllConnections?.()
    await new Promise(resolve => hanging.close(resolve))
  }

  const offline = new VaultwardenClient({
    baseUrl: `http://127.0.0.1:${port}`,
    timeoutMs: 100,
    device: { identifier: 'x', name: 'x', type: 25 },
  })
  await assert.rejects(offline.prelogin('a@example.com'), error => {
    assert.ok(error instanceof VaultwardenError)
    assert.equal(error.code, 'VAULTWARDEN_NETWORK')
    assert.equal(error.transient, true)
    return true
  })

  let seenInit
  const html = new VaultwardenClient({
    baseUrl: 'https://vault.example.test',
    fetchImpl: async (url, init) => {
      seenInit = init
      return new Response('<html>blocked</html>', { status: 200, headers: { 'content-type': 'text/html' } })
    },
  })
  await rejectsCode(html.prelogin('a@example.com'), 'VAULTWARDEN_RESPONSE_INVALID')
  assert.equal(seenInit.redirect, 'error')
  assert.ok(seenInit.signal instanceof AbortSignal)
  assert.equal(seenInit.headers['device-type'], '25')
})

test('soft delete uses only PUT /api/ciphers/{id}/delete and permanent deletes are never exposed', async () => {
  const mock = await createMockVault()
  try {
    const client = makeClient(mock)
    const token = await login(client, mock)
    assert.equal(typeof client.trashCipher, 'function')
    assert.equal('deleteCipher' in client, false)
    assert.equal('destroyCipher' in client, false)
    const folder = mock.createFolderDirect('folder-name')
    const created = mock.createCipherDirect({ type: 1, folderId: folder.id, fields: [], encryptedFor: mock.userId })
    await client.trashCipher({ token, id: created.id })
    assert.equal(mock.deleteEndpointHits.length, 0)
    const deleteRequest = mock.requests.find(request => request.path.endsWith('/delete'))
    assert.equal(deleteRequest.method, 'PUT')
    assert.equal(deleteRequest.path, `/api/ciphers/${created.id}/delete`)
    assert.ok(mock.getCipher(created.id).deletedDate)
  } finally {
    await mock.close()
  }
})

test('folder, cipher create/update requests carry the expected shape', async () => {
  const mock = await createMockVault()
  try {
    const client = makeClient(mock)
    const token = await login(client, mock)
    const folder = await client.createFolder({ token, folder: { name: '2.encrypted' } })
    assert.equal(typeof folder.id, 'string')
    const cipherBody = {
      type: 1,
      folderId: folder.id,
      encryptedFor: mock.userId,
      name: '2.name',
      key: '2.key',
      fields: [],
      login: { password: '2.password' },
    }
    const created = await client.createCipher({ token, cipher: cipherBody })
    assert.equal(created.encryptedFor, mock.userId)
    assert.equal(created.folderId, folder.id)
    const updated = await client.updateCipher({
      token,
      id: created.id,
      cipher: { ...cipherBody, name: '2.name2', lastKnownRevisionDate: created.revisionDate },
    })
    assert.equal(updated.name, '2.name2')
    const createRequest = mock.requests.find(request => request.method === 'POST' && request.path === '/api/ciphers')
    assert.equal(createRequest.json.encryptedFor, mock.userId)
    const updateRequest = mock.requests.find(request => request.method === 'PUT' && request.path === `/api/ciphers/${created.id}`)
    assert.equal(updateRequest.json.lastKnownRevisionDate, created.revisionDate)
  } finally {
    await mock.close()
  }
})
