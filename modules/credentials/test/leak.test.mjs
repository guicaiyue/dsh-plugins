import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createMockVault } from './mock-vault.mjs'
import {
  createTestCore,
  makeTempDir,
  removeTempDir,
  writeLegacyFile,
} from './helpers.mjs'
import { createProvider } from '../src/host/lib/provider.mjs'
import { normalizeConfig } from '../src/host/lib/config.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'
import {
  handleCredentialCreateRequest,
  handleCredentialRevealRequest,
  handleCredentialsListRequest,
  handlePrivateRecordGetRequest,
} from '../src/host/lib/http.mjs'

test('sentinel passwords, ref values, and record payloads never appear in logs, errors, state, or status', async () => {
  const passwordSentinel = 'LEAK-MASTER-PASSWORD-SENTINEL-123'
  const refSentinel = 'sk-LEAK-REF-VALUE-SENTINEL-ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const recordSentinel = 'LEAK-RECORD-PAYLOAD-SENTINEL-9f4b2c7e'
  const legacySentinel = 'LEAK-LEGACY-SENTINEL-abcdef'
  const mock = await createMockVault({ password: passwordSentinel })
  const dir = await makeTempDir()
  const legacyPath = path.join(dir, '.credentials.yaml')
  await writeLegacyFile(legacyPath, {
    refs: { LEGACY_LEAK: legacySentinel },
    records: { 'leak-test/legacy': { kind: 'grant', payload: { secret: recordSentinel } } },
  })
  const logs = []
  const logger = { warn: message => logs.push(String(message)) }
  const ctx = await createTestCore({ mock, stateDir: dir, legacyPath, logger })
  const { core } = ctx
  try {
    await core.ensureReady()
    await core.set('LEAK_REF', refSentinel)
    await core.modifyRecord('leak-test/record', () => ({ kind: 'grant', payload: { secret: recordSentinel } }))
    const errors = []
    for (const action of [
      () => core.set('LEAK_REF', ''),
      () => core.modifyRecord('leak-test/record', () => ({ kind: 'grant', payload: { value: 10n } })),
    ]) {
      try {
        await action()
      } catch (error) {
        assert.ok(error instanceof VaultwardenError)
        errors.push(error.message)
      }
    }
    assert.equal(errors.length, 2)

    const configError = (() => {
      try {
        normalizeConfig({ password: passwordSentinel, unexpected: true })
        return undefined
      } catch (error) {
        return error.message
      }
    })()
    assert.ok(configError.includes('unexpected'))

    const status = await core.status()
    const described = await core.describe('LEAK_REF')
    const stateText = await readFile(path.join(dir, 'state.json'), 'utf8')
    const requestText = JSON.stringify(mock.requests)
    const diagnostics = [
      JSON.stringify(status),
      JSON.stringify(described),
      stateText,
      logs.join('\n'),
      requestText,
      errors.join('\n'),
      configError,
    ].join('\n')
    for (const sentinel of [passwordSentinel, refSentinel, recordSentinel, legacySentinel]) {
      assert.ok(!diagnostics.includes(sentinel), `sentinel leaked: ${sentinel}`)
    }
    // The status summary must not carry credential values at all.
    assert.ok(!JSON.stringify(status).includes('secret'))
    assert.ok(!JSON.stringify(status).includes('payload'))
    assert.ok(!JSON.stringify(status).includes('LEAK_REF'))

    // The token endpoint received the derived hash, never the raw password.
    const tokenRequest = mock.requests.find(request => request.path === '/identity/connect/token')
    assert.equal(tokenRequest.form.password, mock.serverHash)
    assert.notEqual(tokenRequest.form.password, passwordSentinel)

    // The record itself must of course still be readable by the owner.
    const record = await core.readRecord('leak-test/record')
    assert.equal(record.payload.secret, recordSentinel)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('a wrong sentinel password produces a safe error and status without echoing the password', async () => {
  const passwordSentinel = 'LEAK-WRONG-PASSWORD-SENTINEL-456'
  const mock = await createMockVault({ password: 'the-real-mock-password' })
  const dir = await makeTempDir()
  const logs = []
  const core = createProvider({
    config: { serverUrl: mock.url, account: mock.account, password: passwordSentinel, configured: true },
    env: undefined,
    stateDir: dir,
    legacyPath: path.join(dir, '.credentials.yaml'),
    logger: { warn: message => logs.push(String(message)) },
  })
  try {
    await assert.rejects(core.ensureReady(), error => {
      assert.ok(error instanceof VaultwardenError)
      assert.equal(error.code, 'VAULTWARDEN_AUTH_FAILED')
      assert.equal(error.status, 400)
      assert.ok(!error.message.includes(passwordSentinel))
      return true
    })
    const status = await core.status()
    const diagnostics = JSON.stringify(status) + '\n' + logs.join('\n') + '\n' + JSON.stringify(mock.requests)
    assert.ok(!diagnostics.includes(passwordSentinel))
    assert.equal(status.state, 'error')
    assert.equal(status.lastError.code, 'VAULTWARDEN_AUTH_FAILED')
  } finally {
    await core.dispose()
    await removeTempDir(dir)
    await mock.close()
  }
})

test('page routes keep values out of lists/errors/logs; reveal is POST-only with no-store', async () => {
  const passwordSentinel = 'LEAK-PAGE-PASSWORD-SENTINEL-789'
  const secretSentinel = 'sk-LEAK-PAGE-VALUE-SENTINEL-0123456789'
  const recordSentinel = 'LEAK-PAGE-RECORD-SENTINEL-abcdef'
  const mock = await createMockVault({ password: passwordSentinel })
  const dir = await makeTempDir()
  const logs = []
  const ctx = await createTestCore({
    mock,
    stateDir: dir,
    legacyPath: path.join(dir, '.credentials.yaml'),
    logger: { warn: message => logs.push(String(message)) },
  })
  const { core } = ctx
  try {
    await core.ensureReady()
    await core.createCredential({ key: 'LEAK_PAGE_KEY', value: secretSentinel, description: 'page leak test' })
    await core.modifyRecord('leak-page/record', () => ({ kind: 'grant', payload: { secret: recordSentinel } }))

    const list = await handleCredentialsListRequest(new Request('http://localhost/api/credentials-vaultwarden/credentials'), core)
    const listText = await list.text()
    assert.equal(list.headers.get('cache-control'), 'no-store')
    assert.ok(listText.includes('LEAK_PAGE_KEY'))
    assert.ok(!listText.includes(secretSentinel))

    const revealRequest = new Request('http://localhost/api/credentials-vaultwarden/credentials/reveal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'LEAK_PAGE_KEY' }),
    })
    const reveal = await handleCredentialRevealRequest(revealRequest, core)
    const revealText = await reveal.text()
    assert.equal(reveal.status, 200)
    assert.equal(reveal.headers.get('cache-control'), 'no-store')
    assert.ok(revealText.includes(secretSentinel))

    const duplicate = await handleCredentialCreateRequest(new Request('http://localhost/api/credentials-vaultwarden/credentials/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'LEAK_PAGE_KEY', value: secretSentinel }),
    }), core)
    const duplicateText = await duplicate.text()
    assert.equal(duplicate.status, 409)
    assert.ok(!duplicateText.includes(secretSentinel))
    assert.equal(duplicate.headers.get('cache-control'), 'no-store')

    const detail = await handlePrivateRecordGetRequest(new Request('http://localhost/api/credentials-vaultwarden/private-records/get', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'leak-page/record' }),
    }), core)
    const detailText = await detail.text()
    assert.equal(detail.status, 200)
    assert.ok(!detailText.includes(recordSentinel))
    assert.equal(detail.headers.get('cache-control'), 'no-store')

    const diagnostics = [
      listText,
      duplicateText,
      detailText,
      JSON.stringify(await core.status()),
      logs.join('\n'),
    ].join('\n')
    assert.ok(!diagnostics.includes(passwordSentinel))
    assert.ok(!diagnostics.includes(secretSentinel))
    assert.ok(!diagnostics.includes(recordSentinel))
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})
