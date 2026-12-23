import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { createMockVault } from './mock-vault.mjs'
import {
  createTestCore,
  makeTempDir,
  removeTempDir,
  writeLegacyFile,
} from './helpers.mjs'
import {
  createLegacyStore,
  parseLegacyDocument,
} from '../src/host/lib/legacy.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'
import { encodeFolderName, encodeRefItem } from '../src/host/lib/item-codec.mjs'

const SESSION_KEY = 'client-connection/browser-session'

async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof VaultwardenError, `expected VaultwardenError, got ${error}`)
    assert.equal(error.code, code)
    return true
  })
}

test('legacy parser validates strictly and never quotes secrets', async () => {
  const sentinel = 'legacy-sentinel-value-0123456789'
  const parsed = parseLegacyDocument(
    `version: 1\nrefs:\n  LEGACY_KEY: legacy-value\nrecords:\n  plugin-store/client:\n    kind: api-key\n    key: k-1\nother: true\n`,
    'legacy.yaml',
  )
  assert.deepEqual([...parsed.refs], [['LEGACY_KEY', 'legacy-value']])
  assert.deepEqual(parsed.records.get('plugin-store/client'), { kind: 'api-key', key: 'k-1' })
  assert.deepEqual(parsed.ignoredKeys, ['other'])
  assert.deepEqual(parseLegacyDocument('', 'legacy.yaml'), { refs: new Map(), records: new Map(), ignoredKeys: [] })

  const badDocuments = [
    `refs:\n  A: b\n`,
    `version: 2\nrefs: {}\n`,
    `version: 1\nrefs:\n  BAD-REF: value\n`,
    `version: 1\nrefs:\n  GOOD: ${sentinel}\nrecords:\n  plugin-store/client:\n    kind: unknown\n`,
    `version: 1\nrefs: [unterminated\n`,
  ]
  for (const text of badDocuments) {
    assert.throws(() => parseLegacyDocument(text, 'legacy.yaml'), error => {
      assert.ok(error instanceof VaultwardenError)
      assert.equal(error.code, 'VAULTWARDEN_LEGACY_INVALID')
      assert.ok(!error.message.includes(sentinel))
      return true
    })
  }

  const dir = await makeTempDir()
  try {
    const store = createLegacyStore({ file: path.join(dir, '.credentials.yaml') })
    assert.equal(await store.exists(), false)
    const missing = await store.read()
    assert.equal(missing.exists, false)
    assert.equal(missing.refs.size, 0)
    assert.equal(missing.records.size, 0)
  } finally {
    await removeTempDir(dir)
  }
})

test('auto-import fills the snapshot before ready, so startup reads see browser-session immediately', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const legacyPath = path.join(dir, '.credentials.yaml')
  const legacyRecord = { kind: 'grant', payload: { token: 'legacy-session-token', refresh: 'legacy-refresh' } }
  await writeLegacyFile(legacyPath, {
    refs: { LEGACY_KEY: 'legacy-value' },
    records: { [SESSION_KEY]: legacyRecord },
  })
  const original = await readFile(legacyPath, 'utf8')
  const ctx = await createTestCore({ mock, stateDir: dir, legacyPath })
  try {
    ctx.core.start()
    // This mirrors host-authentication-token's early startup modifyRecord.
    let observed
    const result = await ctx.core.modifyRecord(SESSION_KEY, current => {
      observed = current
      return undefined
    })
    assert.deepEqual(observed, legacyRecord)
    assert.deepEqual(result, legacyRecord)

    assert.deepEqual(await ctx.core.resolve('LEGACY_KEY'), { value: 'legacy-value', source: 'file' })
    assert.deepEqual(await ctx.core.readRecord(SESSION_KEY), legacyRecord)
    assert.deepEqual(await ctx.core.listRecords(), [{ key: SESSION_KEY, kind: 'grant' }])
    const live = [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
    assert.equal(live.length, 2)
    assert.equal(new Set(live.map(cipher => cipher.folderId)).size, 2)
    // The ref was imported in the new format: Secure Note in Agent Credentials.
    const credentialItem = live.find(cipher => cipher.type === 2 && cipher.fields.some(field => field.name.startsWith('2.')))
    assert.ok(credentialItem)
    assert.notEqual(credentialItem.folderId, live.find(cipher => cipher.type === 2 && cipher !== credentialItem).folderId)

    const status = await ctx.core.status()
    assert.equal(status.state, 'ready')
    assert.equal(status.legacy.available, true)
    assert.equal(status.legacy.imported, true)
    assert.equal(typeof status.legacy.importedAt, 'string')
    assert.equal(status.counts.refs, 1)
    assert.equal(status.counts.records, 1)

    const stateText = await readFile(path.join(dir, 'state.json'), 'utf8')
    assert.equal(JSON.parse(stateText).legacyImported, true)
    assert.ok(!stateText.includes('legacy-value'))
    assert.ok(!stateText.includes('legacy-session-token'))
    assert.equal(await readFile(legacyPath, 'utf8'), original)
    assert.equal((await stat(path.join(dir, 'state.json'))).mode & 0o777, 0o600)

    const before = mock.ciphers.size
    await ctx.core.setReadOnly(false)
    assert.equal(mock.ciphers.size, before)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('a failed auto-import leaves no marker, keeps legacy readable, and retries on next ready', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const legacyPath = path.join(dir, '.credentials.yaml')
  await writeLegacyFile(legacyPath, { refs: { LEGACY_A: 'legacy-a', LEGACY_B: 'legacy-b' } })
  let clock = 0
  let creates = 0
  let failSecond = true
  const fetchImpl = async (url, init) => {
    if (init?.method === 'POST' && String(url).endsWith('/api/ciphers')) {
      creates += 1
      if (creates === 2 && failSecond) {
        failSecond = false
        throw new TypeError('simulated network failure during import')
      }
    }
    return fetch(url, init)
  }
  const ctx = await createTestCore({
    mock,
    stateDir: dir,
    legacyPath,
    clientOptions: { fetchImpl },
    now: () => clock,
  })
  try {
    await rejectsCode(ctx.core.ensureReady(), 'VAULTWARDEN_NETWORK')
    const failed = await ctx.core.status()
    assert.equal(failed.state, 'degraded')
    assert.equal(failed.legacy.imported, false)
    const failedStateText = await readFile(path.join(dir, 'state.json'), 'utf8').catch(() => null)
    if (failedStateText !== null) assert.equal(JSON.parse(failedStateText).legacyImported, false)
    assert.equal([...mock.ciphers.values()].filter(cipher => !cipher.deletedDate).length, 1)

    // The partial import is visible in the snapshot; the missing entry falls
    // back to the legacy file while the provider is degraded.
    assert.deepEqual(await ctx.core.resolve('LEGACY_A'), { value: 'legacy-a', source: 'file' })
    assert.deepEqual(await ctx.core.resolve('LEGACY_B'), { value: 'legacy-b', source: 'file' })

    clock += 1001
    await ctx.core.ensureReady()
    const retried = await ctx.core.status()
    assert.equal(retried.state, 'ready')
    assert.equal(retried.legacy.imported, true)
    assert.equal(retried.counts.refs, 2)
    assert.equal([...mock.ciphers.values()].filter(cipher => !cipher.deletedDate).length, 2)
    assert.deepEqual(await ctx.core.resolve('LEGACY_A'), { value: 'legacy-a', source: 'file' })
    assert.deepEqual(await ctx.core.resolve('LEGACY_B'), { value: 'legacy-b', source: 'file' })
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('after migration the legacy file is never read again, even on empty vault or offline restart', async () => {
  const mock1 = await createMockVault()
  const mock2 = await createMockVault()
  const dir = await makeTempDir()
  const legacyPath = path.join(dir, '.credentials.yaml')
  await writeLegacyFile(legacyPath, {
    refs: { LEGACY_KEY: 'legacy-value' },
    records: { [SESSION_KEY]: { kind: 'grant', payload: { token: 'legacy-token' } } },
  })

  let ctx1
  let ctx2
  let ctx3
  try {
    ctx1 = await createTestCore({ mock: mock1, stateDir: dir, legacyPath })
    await ctx1.core.ensureReady()
    assert.equal((await ctx1.core.status()).legacy.imported, true)
    await ctx1.core.unset('LEGACY_KEY')
    await ctx1.core.deleteRecord(SESSION_KEY)
    assert.equal(await ctx1.core.resolve('LEGACY_KEY'), undefined)
    assert.equal(await ctx1.core.readRecord(SESSION_KEY), undefined)

    // Reachable but empty vault (external deletion / fresh restore): no re-import.
    ctx2 = await createTestCore({ mock: mock2, stateDir: dir, legacyPath })
    assert.equal(await ctx2.core.resolve('LEGACY_KEY'), undefined)
    assert.equal(await ctx2.core.readRecord(SESSION_KEY), undefined)
    assert.deepEqual(await ctx2.core.listRecords(), [])
    assert.equal([...mock2.ciphers.values()].filter(cipher => !cipher.deletedDate).length, 0)
    const status2 = await ctx2.core.status()
    assert.equal(status2.legacy.imported, true)
    await ctx2.core.dispose()
    ctx2 = undefined
    await mock2.close()

    // Offline restart: transient failure must not resurrect the legacy values.
    await ctx1.core.dispose()
    ctx1 = undefined
    await mock1.close()
    ctx3 = await createTestCore({ mock: mock1, stateDir: dir, legacyPath })
    assert.equal(await ctx3.core.resolve('LEGACY_KEY'), undefined)
    assert.equal(await ctx3.core.readRecord(SESSION_KEY), undefined)
    assert.deepEqual(await ctx3.core.listRecords(), [])
    const status3 = await ctx3.core.status()
    assert.equal(status3.state, 'degraded')
    assert.equal(status3.legacy.imported, true)
  } finally {
    if (ctx3) await ctx3.core.dispose()
    if (ctx2) await ctx2.core.dispose()
    if (ctx1) await ctx1.core.dispose()
    await mock2.close().catch(() => {})
    await mock1.close().catch(() => {})
    await removeTempDir(dir)
  }
})

test('readOnly skips auto-import; legacy stays readable until readOnly is turned off', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const legacyPath = path.join(dir, '.credentials.yaml')
  const legacyRecord = { kind: 'grant', payload: { token: 'legacy-token' } }
  await writeLegacyFile(legacyPath, {
    refs: { LEGACY_KEY: 'legacy-value' },
    records: { [SESSION_KEY]: legacyRecord },
  })
  const ctx = await createTestCore({ mock, stateDir: dir, legacyPath })
  try {
    await ctx.core.policy.setReadOnly(true)
    await ctx.core.ensureReady()
    assert.equal([...mock.ciphers.values()].filter(cipher => !cipher.deletedDate).length, 0)
    const readOnlyStatus = await ctx.core.status()
    assert.equal(readOnlyStatus.readOnly, true)
    assert.equal(readOnlyStatus.writable, false)
    assert.equal(readOnlyStatus.legacy.available, true)
    assert.equal(readOnlyStatus.legacy.imported, false)
    assert.equal(readOnlyStatus.counts.refs, 0)
    assert.equal(readOnlyStatus.counts.records, 0)

    assert.deepEqual(await ctx.core.resolve('LEGACY_KEY'), { value: 'legacy-value', source: 'file' })
    assert.deepEqual(await ctx.core.readRecord(SESSION_KEY), legacyRecord)
    assert.deepEqual(await ctx.core.listRecords(), [{ key: SESSION_KEY, kind: 'grant' }])
    const described = await ctx.core.describe('LEGACY_KEY')
    assert.equal(described.source, 'file')
    assert.equal(described.writable, false)
    assert.equal(described.masked.includes('legacy-value'), false)

    await rejectsCode(ctx.core.set('LEGACY_KEY', 'new'), 'VAULTWARDEN_READ_ONLY')
    await rejectsCode(ctx.core.unset('LEGACY_KEY'), 'VAULTWARDEN_READ_ONLY')
    await rejectsCode(ctx.core.modifyRecord(SESSION_KEY, () => ({ kind: 'api-key' })), 'VAULTWARDEN_READ_ONLY')
    await rejectsCode(ctx.core.deleteRecord(SESSION_KEY), 'VAULTWARDEN_READ_ONLY')

    const toggled = await ctx.core.setReadOnly(false)
    assert.equal(toggled.readOnly, false)
    assert.equal(toggled.legacy.imported, true)
    assert.equal(toggled.counts.refs, 1)
    assert.equal(toggled.counts.records, 1)
    assert.equal([...mock.ciphers.values()].filter(cipher => !cipher.deletedDate).length, 2)
    assert.deepEqual(await ctx.core.resolve('LEGACY_KEY'), { value: 'legacy-value', source: 'file' })
    assert.deepEqual(await ctx.core.readRecord(SESSION_KEY), legacyRecord)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('auto-import only fills missing identities and never overwrites vault values', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const legacyPath = path.join(dir, '.credentials.yaml')
  await writeLegacyFile(legacyPath, { refs: { LEGACY_KEY: 'legacy-value' } })
  const folder = mock.createFolderDirect(encodeFolderName('DSH', mock.userKey))
  mock.createCipherDirect(encodeRefItem({
    ref: 'LEGACY_KEY',
    value: 'vault-value',
    userKey: mock.userKey,
    folderId: folder.id,
    encryptedFor: mock.userId,
  }))
  const ctx = await createTestCore({ mock, stateDir: dir, legacyPath })
  try {
    await ctx.core.ensureReady()
    assert.deepEqual(await ctx.core.resolve('LEGACY_KEY'), { value: 'vault-value', source: 'file' })
    const status = await ctx.core.status()
    assert.equal(status.legacy.imported, true)
    assert.equal([...mock.ciphers.values()].filter(cipher => !cipher.deletedDate).length, 1)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('a legacy file that appears after ready is not read while the vault is reachable', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const legacyPath = path.join(dir, '.credentials.yaml')
  const ctx = await createTestCore({ mock, stateDir: dir, legacyPath })
  try {
    await ctx.core.ensureReady()
    await writeLegacyFile(legacyPath, { refs: { LATE_KEY: 'late-legacy-value' } })
    assert.equal(await ctx.core.resolve('LATE_KEY'), undefined)
    const status = await ctx.core.status()
    assert.equal(status.state, 'ready')
    assert.equal(status.legacy.available, true)
    assert.equal(status.legacy.imported, false)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('KDF and authentication failures propagate instead of falling back to legacy', async () => {
  const dir = await makeTempDir()
  const legacyPath = path.join(dir, '.credentials.yaml')
  await writeLegacyFile(legacyPath, {
    refs: { LEGACY_KEY: 'legacy-value' },
    records: { [SESSION_KEY]: { kind: 'grant', payload: { token: 'legacy-token' } } },
  })
  const unsupported = await createMockVault({ kdfType: 1 })
  const unsupportedCtx = await createTestCore({ mock: unsupported, stateDir: dir, legacyPath })
  try {
    await rejectsCode(unsupportedCtx.core.resolve('LEGACY_KEY'), 'VAULTWARDEN_KDF_UNSUPPORTED')
    await rejectsCode(unsupportedCtx.core.readRecord(SESSION_KEY), 'VAULTWARDEN_KDF_UNSUPPORTED')
    await rejectsCode(unsupportedCtx.core.listRecords(), 'VAULTWARDEN_KDF_UNSUPPORTED')
    const status = await unsupportedCtx.core.status()
    assert.equal(status.state, 'error')
    assert.equal(status.lastError.code, 'VAULTWARDEN_KDF_UNSUPPORTED')
  } finally {
    await unsupportedCtx.cleanup()
    await unsupported.close()
  }

  const dir2 = await makeTempDir()
  const legacy2 = path.join(dir2, '.credentials.yaml')
  await writeLegacyFile(legacy2, { refs: { LEGACY_KEY: 'legacy-value' } })
  const mock = await createMockVault()
  const wrong = await createTestCore({
    mock,
    stateDir: dir2,
    legacyPath: legacy2,
    config: { serverUrl: mock.url, account: mock.account, password: 'wrong-password-sentinel', configured: true },
  })
  try {
    await rejectsCode(wrong.core.resolve('LEGACY_KEY'), 'VAULTWARDEN_AUTH_FAILED')
    const status = await wrong.core.status()
    assert.equal(status.state, 'error')
    assert.equal(status.lastError.code, 'VAULTWARDEN_AUTH_FAILED')
  } finally {
    await wrong.cleanup()
    await mock.close()
    await removeTempDir(dir)
  }
})

test('unmigrated degraded fallback is read-only and refuses writes', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const legacyPath = path.join(dir, '.credentials.yaml')
  const legacyRecord = { kind: 'grant', payload: { token: 'legacy-token' } }
  await writeLegacyFile(legacyPath, {
    refs: { LEGACY_KEY: 'legacy-value' },
    records: { [SESSION_KEY]: legacyRecord },
  })
  const ctx = await createTestCore({ mock, stateDir: dir, legacyPath })
  try {
    await mock.close() // Vaultwarden is unreachable; legacy is not migrated yet.
    assert.deepEqual(await ctx.core.resolve('LEGACY_KEY'), { value: 'legacy-value', source: 'file' })
    assert.deepEqual(await ctx.core.readRecord(SESSION_KEY), legacyRecord)
    assert.deepEqual(await ctx.core.listRecords(), [{ key: SESSION_KEY, kind: 'grant' }])
    const status = await ctx.core.status()
    assert.equal(status.state, 'degraded')
    assert.equal(status.legacy.imported, false)
    assert.equal(status.legacy.available, true)
    assert.equal(status.writable, false)

    const described = await ctx.core.describe('LEGACY_KEY')
    assert.equal(described.source, 'file')
    assert.equal(described.writable, false)
    assert.equal(described.masked.includes('legacy-value'), false)
    assert.deepEqual(await ctx.core.describeRecord(SESSION_KEY), { configured: true, kind: 'grant', writable: false })

    await rejectsCode(ctx.core.set('LEGACY_KEY', 'new'), 'VAULTWARDEN_UNAVAILABLE')
    await rejectsCode(ctx.core.unset('LEGACY_KEY'), 'VAULTWARDEN_UNAVAILABLE')
    await rejectsCode(ctx.core.deleteRecord(SESSION_KEY), 'VAULTWARDEN_UNAVAILABLE')

    let observed
    const unchanged = await ctx.core.modifyRecord(SESSION_KEY, current => {
      observed = current
      return undefined
    })
    assert.deepEqual(observed, legacyRecord)
    assert.deepEqual(unchanged, legacyRecord)
    await rejectsCode(ctx.core.modifyRecord(SESSION_KEY, () => ({ kind: 'api-key', key: 'new' })), 'VAULTWARDEN_UNAVAILABLE')
  } finally {
    await ctx.cleanup()
    await mock.close().catch(() => {})
  }
})
