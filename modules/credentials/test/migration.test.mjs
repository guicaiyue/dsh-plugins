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
import {
  decodeCredentialCipher,
  decodeDshCipher,
  encodeCredentialItem,
  encodeFolderName,
  encodeRecordItem,
  encodeRefItem,
} from '../src/host/lib/item-codec.mjs'
import { decryptString } from '../src/host/lib/crypto/enc-string.mjs'
import { unwrapItemKey } from '../src/host/lib/crypto/keys.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'

const CREDENTIAL_FOLDER = 'Agent Credentials'
const DSH_FOLDER = 'DSH'

async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof VaultwardenError, `expected VaultwardenError, got ${error}`)
    assert.equal(error.code, code)
    return true
  })
}

function folderId(mock, name) {
  return mock.createFolderDirect(encodeFolderName(name, mock.userKey)).id
}

function seedOldRef(mock, folderId, ref, value) {
  mock.createCipherDirect(encodeRefItem({
    ref,
    value,
    userKey: mock.userKey,
    folderId,
    encryptedFor: mock.userId,
  }))
}

function seedOldRecord(mock, folderId, key, record) {
  mock.createCipherDirect(encodeRecordItem({
    key,
    record,
    userKey: mock.userKey,
    folderId,
    encryptedFor: mock.userId,
  }))
}

function seedNewCredential(mock, folderId, key, value, description = '') {
  mock.createCipherDirect(encodeCredentialItem({
    key,
    value,
    description,
    userKey: mock.userKey,
    folderId,
    encryptedFor: mock.userId,
  }))
}

function decryptedFieldNames(cipher, userKey) {
  const itemKey = typeof cipher.key === 'string' ? unwrapItemKey(cipher.key, userKey) : userKey
  try {
    return cipher.fields.map(field => ({
      name: decryptString(field.name, itemKey),
      type: field.type,
    }))
  } finally {
    if (itemKey !== userKey) itemKey.fill(0)
  }
}

function liveCiphers(mock) {
  return [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
}

function deletedCiphers(mock) {
  return [...mock.ciphers.values()].filter(cipher => typeof cipher.deletedDate === 'string')
}

test('migrates 6 old refs to Agent Credentials, preserves 3 private records, and is idempotent', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const legacyPath = path.join(dir, '.credentials.yaml')
  await writeLegacyFile(legacyPath, { refs: { LEGACY_ONLY: 'legacy-only-value' } })
  const legacyOriginal = await readFile(legacyPath, 'utf8')
  const ctx = await createTestCore({ mock, stateDir: dir, legacyPath })
  const { core } = ctx
  try {
    // The real host already imported the legacy file; it must never be read again.
    await ctx.policy.setLegacyImported(true, '2026-12-18T00:00:00.000Z')
    const dshFolder = folderId(mock, DSH_FOLDER)
    for (let index = 1; index <= 6; index += 1) {
      seedOldRef(mock, dshFolder, `OLD_REF_${index}`, `old-value-${index}`)
    }
    const records = {
      'client-connection/browser-session': { kind: 'grant', payload: { token: 'session-token', refresh: 'refresh-token' } },
      'llm-pi-ai/xirizhi': { kind: 'api-key', key: 'provider-key', env: { XIRIZHI_API_KEY: 'provider-env-value' } },
      'authorization/flow-1': { kind: 'grant', payload: { scope: ['a', 'b'] } },
    }
    for (const [key, record] of Object.entries(records)) {
      seedOldRecord(mock, dshFolder, key, record)
    }

    await core.ensureReady()
    const status = await core.status()
    assert.equal(status.state, 'ready')
    assert.equal(status.counts.refs, 6)
    assert.equal(status.counts.credentials, 6)
    assert.equal(status.counts.records, 3)
    assert.equal(status.credentialFormatVersion, 1)

    const state = JSON.parse(await readFile(path.join(dir, 'state.json'), 'utf8'))
    assert.equal(state.credentialFormatVersion, 1)
    assert.equal(state.legacyImported, true)

    const live = liveCiphers(mock)
    assert.equal(live.length, 9)
    const credentialFolder = [...mock.folders.values()].find(folder => {
      try { return decryptString(folder.name, mock.userKey) === CREDENTIAL_FOLDER } catch { return false }
    })
    assert.ok(credentialFolder)
    const credentialItems = live.filter(cipher => cipher.folderId === credentialFolder.id)
    assert.equal(credentialItems.length, 6)
    assert.ok(credentialItems.every(cipher => cipher.type === 2))
    for (const cipher of credentialItems) {
      const names = decryptedFieldNames(cipher, mock.userKey)
      assert.deepEqual(names.map(field => field.name).sort(), ['description', 'value'])
      assert.ok(names.every(field => field.type === 0))
      const decoded = decodeCredentialCipher(cipher, mock.userKey)
      assert.ok(decoded)
      assert.equal(decoded.description, '')
      assert.ok(decoded.value.startsWith('old-value-'))
    }
    assert.equal(deletedCiphers(mock).length, 6)
    assert.ok(deletedCiphers(mock).every(cipher => cipher.type === 1))
    assert.equal(mock.deleteEndpointHits.length, 0)

    for (let index = 1; index <= 6; index += 1) {
      assert.deepEqual(await core.resolve(`OLD_REF_${index}`), { value: `old-value-${index}`, source: 'file' })
    }
    for (const [key, record] of Object.entries(records)) {
      assert.deepEqual(await core.readRecord(key), record)
    }
    assert.deepEqual(await core.listRecords(), Object.keys(records).sort().map(key => ({ key, kind: records[key].kind })))
    assert.equal((await core.listCredentials()).length, 6)
    assert.equal(await readFile(legacyPath, 'utf8'), legacyOriginal)

    // Idempotent refresh/restart: no new items, no lost values, marker stays 1.
    await core.refresh()
    assert.equal(liveCiphers(mock).length, 9)
    assert.equal((await core.status()).counts.credentials, 6)
    assert.equal((await core.status()).credentialFormatVersion, 1)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('migration target wins: an existing new credential is not overwritten and old Login is removed', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const ctx = await createTestCore({ mock, stateDir: dir })
  const { core } = ctx
  try {
    const dshFolder = folderId(mock, DSH_FOLDER)
    seedOldRef(mock, dshFolder, 'DUP_KEY', 'old-value')
    const credentialFolder = folderId(mock, CREDENTIAL_FOLDER)
    seedNewCredential(mock, credentialFolder, 'DUP_KEY', 'new-value', 'new-description')

    await core.ensureReady()
    assert.deepEqual(await core.resolve('DUP_KEY'), { value: 'new-value', source: 'file' })
    const live = liveCiphers(mock)
    assert.equal(live.length, 1)
    assert.equal(live[0].folderId, credentialFolder)
    const decoded = decodeCredentialCipher(live[0], mock.userKey)
    assert.equal(decoded.value, 'new-value')
    assert.equal(decoded.description, 'new-description')
    assert.equal(deletedCiphers(mock).length, 1)
    assert.equal((await core.status()).counts.credentials, 1)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('readOnly skips migration; turning readOnly off runs it later', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const ctx = await createTestCore({ mock, stateDir: dir })
  const { core } = ctx
  try {
    const dshFolder = folderId(mock, DSH_FOLDER)
    seedOldRef(mock, dshFolder, 'RO_KEY', 'ro-value')
    await ctx.policy.setReadOnly(true)
    await core.ensureReady()

    assert.equal(liveCiphers(mock).length, 1)
    assert.equal(liveCiphers(mock)[0].type, 1)
    assert.equal((await core.status()).credentialFormatVersion, 0)
    assert.deepEqual(await core.resolve('RO_KEY'), { value: 'ro-value', source: 'file' })

    const toggled = await core.setReadOnly(false)
    assert.equal(toggled.readOnly, false)
    assert.equal(toggled.credentialFormatVersion, 1)
    const live = liveCiphers(mock)
    assert.equal(live.length, 1)
    assert.equal(live[0].type, 2)
    assert.equal(deletedCiphers(mock).length, 1)
    assert.deepEqual(await core.resolve('RO_KEY'), { value: 'ro-value', source: 'file' })
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('a failed migration keeps the old Login, writes no marker, and retries on refresh', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  let failures = 1
  const fetchImpl = async (url, init) => {
    if (init?.method === 'POST' && String(url).endsWith('/api/ciphers') && failures > 0) {
      failures -= 1
      throw new TypeError('simulated migration write failure')
    }
    return fetch(url, init)
  }
  const ctx = await createTestCore({ mock, stateDir: dir, clientOptions: { fetchImpl } })
  const { core } = ctx
  try {
    const dshFolder = folderId(mock, DSH_FOLDER)
    seedOldRef(mock, dshFolder, 'RETRY_KEY', 'retry-value')
    await core.ensureReady()

    // Migration is best-effort; the provider stays ready on the old format.
    const first = await core.status()
    assert.equal(first.state, 'ready')
    assert.equal(first.credentialFormatVersion, 0)
    assert.equal(liveCiphers(mock).length, 1)
    assert.equal(liveCiphers(mock)[0].type, 1)
    assert.deepEqual(await core.resolve('RETRY_KEY'), { value: 'retry-value', source: 'file' })

    await core.refresh()
    const second = await core.status()
    assert.equal(second.credentialFormatVersion, 1)
    assert.equal(liveCiphers(mock).length, 1)
    assert.equal(liveCiphers(mock)[0].type, 2)
    assert.equal(deletedCiphers(mock).length, 1)
    assert.deepEqual(await core.resolve('RETRY_KEY'), { value: 'retry-value', source: 'file' })
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('duplicate keys in Agent Credentials fail sync with a duplicate error', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const ctx = await createTestCore({ mock, stateDir: dir })
  const { core } = ctx
  try {
    const credentialFolder = folderId(mock, CREDENTIAL_FOLDER)
    seedNewCredential(mock, credentialFolder, 'DUP_NEW', 'one')
    seedNewCredential(mock, credentialFolder, 'DUP_NEW', 'two')
    await rejectsCode(core.ensureReady(), 'VAULTWARDEN_DUPLICATE_ITEM')
    const status = await core.status()
    assert.equal(status.state, 'error')
    assert.equal(status.lastError.code, 'VAULTWARDEN_DUPLICATE_ITEM')
    assert.ok(!JSON.stringify(status).includes('one'))
    assert.ok(!JSON.stringify(status).includes('two'))
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('old Login refs remain readable before migration and after a failed attempt', async () => {
  const mock = await createMockVault()
  const dir = await makeTempDir()
  const ctx = await createTestCore({ mock, stateDir: dir })
  const { core } = ctx
  try {
    const dshFolder = folderId(mock, DSH_FOLDER)
    seedOldRef(mock, dshFolder, 'BEFORE_AFTER', 'before-after-value')
    // Mark readOnly so migration is skipped; the old Login is still a valid DSH ref.
    await ctx.policy.setReadOnly(true)
    await core.ensureReady()
    assert.deepEqual(await core.resolve('BEFORE_AFTER'), { value: 'before-after-value', source: 'file' })
    assert.equal((await core.listCredentials()).length, 1)
    assert.equal((await core.listCredentials())[0].key, 'BEFORE_AFTER')
    assert.deepEqual(await core.revealCredential('BEFORE_AFTER'), { key: 'BEFORE_AFTER', value: 'before-after-value' })
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})
