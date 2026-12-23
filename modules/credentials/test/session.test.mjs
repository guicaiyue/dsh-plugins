import test from 'node:test'
import assert from 'node:assert/strict'
import { createMockVault } from './mock-vault.mjs'
import { createTestCore } from './helpers.mjs'
import { encodeCredentialItem, encodeRefItem } from '../src/host/lib/item-codec.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'

async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof VaultwardenError, `expected VaultwardenError, got ${error}`)
    assert.equal(error.code, code)
    return true
  })
}

function countPath(mock, path) {
  return mock.requests.filter(request => request.path === path).length
}

test('ensureReady is single-flight and a caller timeout does not cancel the shared init', async () => {
  const mock = await createMockVault()
  const gate = mock.holdNextSync()
  const ctx = await createTestCore({ mock, readyTimeoutMs: 5000 })
  try {
    const first = ctx.core.ensureReady()
    await gate.started
    await rejectsCode(ctx.core.ensureReady({ timeoutMs: 20 }), 'VAULTWARDEN_TIMEOUT')
    assert.equal(ctx.core.session.state, 'connecting')
    gate.release()
    await first
    assert.equal(ctx.core.session.state, 'ready')
    assert.equal(countPath(mock, '/identity/accounts/prelogin'), 1)
    assert.equal(countPath(mock, '/identity/connect/token'), 1)
    assert.equal(countPath(mock, '/api/sync'), 1)
  } finally {
    gate.release()
    await ctx.cleanup()
    await mock.close()
  }
})

test('transient init failure degrades, backs off, then retries on demand', async () => {
  const mock = await createMockVault()
  let clock = 0
  let failures = 1
  const fetchImpl = async (...args) => {
    if (failures > 0) {
      failures -= 1
      throw new TypeError('network down')
    }
    return fetch(...args)
  }
  const ctx = await createTestCore({ mock, clientOptions: { fetchImpl }, now: () => clock })
  try {
    await rejectsCode(ctx.core.ensureReady(), 'VAULTWARDEN_NETWORK')
    assert.equal(ctx.core.session.state, 'degraded')
    const status = await ctx.core.status()
    assert.equal(status.state, 'degraded')
    assert.equal(status.lastError.code, 'VAULTWARDEN_NETWORK')
    assert.equal(mock.requests.length, 0)

    // Within the backoff window the cached failure is reused with no new I/O.
    await rejectsCode(ctx.core.ensureReady(), 'VAULTWARDEN_NETWORK')
    assert.equal(mock.requests.length, 0)
    assert.equal(failures, 0)

    clock += 1001
    await ctx.core.ensureReady()
    assert.equal(ctx.core.session.state, 'ready')
    assert.equal(countPath(mock, '/identity/connect/token'), 1)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('a 401 refreshes the token and retries the request; bad refresh falls back to password login', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  try {
    await ctx.core.ensureReady()
    assert.equal(countPath(mock, '/identity/connect/token'), 1)

    mock.rejectNext401(1)
    await ctx.core.refresh()
    assert.equal(ctx.core.session.state, 'ready')
    assert.equal(countPath(mock, '/identity/connect/token'), 2) // password + refresh_token
    const refreshRequest = mock.requests.filter(request => request.path === '/identity/connect/token').at(-1)
    assert.equal(refreshRequest.form.grant_type, 'refresh_token')

    mock.rejectNext401(1)
    mock.clearRefreshTokens()
    await ctx.core.refresh()
    assert.equal(ctx.core.session.state, 'ready')
    const tokenRequests = mock.requests.filter(request => request.path === '/identity/connect/token')
    assert.equal(tokenRequests.at(-1).form.grant_type, 'password') // relogin after refresh rejection
    assert.equal(tokenRequests.length, 4)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('an expired access token refreshes before the next request', async () => {
  const mock = await createMockVault()
  let clock = 0
  const ctx = await createTestCore({ mock, now: () => clock })
  try {
    await ctx.core.ensureReady()
    assert.equal(countPath(mock, '/identity/connect/token'), 1)
    // expires_in is 3600s; the refresh skew is 60s.
    clock = 3_540_000
    await ctx.core.refresh()
    assert.equal(countPath(mock, '/identity/connect/token'), 2)
    const last = mock.requests.filter(request => request.path === '/identity/connect/token').at(-1)
    assert.equal(last.form.grant_type, 'refresh_token')
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('sync is single-flight and only external value changes emit events', async () => {
  const mock = await createMockVault()
  const events = {}
  const ctx = await createTestCore({ mock, events })
  const { core } = ctx
  try {
    await core.set('SYNC_KEY', 'value-1')
    assert.deepEqual(events.refs, ['SYNC_KEY'])
    await core.refresh()
    assert.deepEqual(events.refs, ['SYNC_KEY']) // own write seen in sync is not re-emitted

    const syncBefore = countPath(mock, '/api/sync')
    await Promise.all([core.refresh(), core.refresh(), core.refresh()])
    assert.equal(countPath(mock, '/api/sync'), syncBefore + 1)

    const live = [...mock.ciphers.values()].find(cipher => !cipher.deletedDate)
    assert.ok(live)
    mock.updateCipherDirect(live.id, encodeCredentialItem({
      key: 'SYNC_KEY',
      value: 'value-2-external',
      userKey: mock.userKey,
      folderId: live.folderId,
      encryptedFor: mock.userId,
    }))
    await core.refresh()
    assert.deepEqual(events.refs, ['SYNC_KEY', 'SYNC_KEY'])
    assert.deepEqual(await core.resolve('SYNC_KEY'), { value: 'value-2-external', source: 'file' })
    await core.refresh()
    assert.deepEqual(events.refs, ['SYNC_KEY', 'SYNC_KEY'])

    mock.updateCipherDirect(live.id, { deletedDate: new Date().toISOString() })
    await core.refresh()
    assert.deepEqual(events.refs, ['SYNC_KEY', 'SYNC_KEY', 'SYNC_KEY'])
    assert.equal(await core.resolve('SYNC_KEY'), undefined)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('dispose clears key material, snapshot, tokens, and the poll timer', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  try {
    await ctx.core.set('DISPOSE_KEY', 'dispose-value')
    assert.equal(ctx.core.session._snapshot.size, 1)
    assert.ok(Buffer.isBuffer(ctx.core.session._userKey))
    assert.notEqual(ctx.core.session._pollTimer, null)
    await ctx.core.dispose()
    assert.equal(ctx.core.session._userKey, null)
    assert.equal(ctx.core.session._accessToken, null)
    assert.equal(ctx.core.session._refreshToken, null)
    assert.equal(ctx.core.session._snapshot.size, 0)
    assert.equal(ctx.core.session._pollTimer, null)
    await rejectsCode(ctx.core.ensureReady(), 'VAULTWARDEN_INTERNAL')
  } finally {
    await mock.close()
  }
})
