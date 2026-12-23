import test from 'node:test'
import assert from 'node:assert/strict'
import { createMockVault } from './mock-vault.mjs'
import { createTestCore } from './helpers.mjs'
import {
  NAMESPACE,
  encodeFolderName,
  encodeRefItem,
} from '../src/host/lib/item-codec.mjs'
import { encryptString } from '../src/host/lib/crypto/enc-string.mjs'
import { generateItemKey, wrapItemKey } from '../src/host/lib/crypto/keys.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'

async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => {
    assert.ok(error instanceof VaultwardenError)
    assert.equal(error.code, code)
    return true
  })
}

test('sync ignores unmarked items, other folders, and reads old items without cipher.key', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const { core } = ctx
  try {
    await core.set('BASE_KEY', 'base-value')
    const folderId = mock.createFolderDirect(encodeFolderName('DSH', mock.userKey)).id

    // Unmarked item in the DSH folder: has a per-item key, but no dsh-ns.
    const itemKey = generateItemKey()
    mock.createCipherDirect({
      type: 1,
      folderId,
      encryptedFor: mock.userId,
      name: encryptString('not ours', itemKey),
      key: wrapItemKey(itemKey, mock.userKey),
      fields: [{
        name: encryptString('note', itemKey),
        value: encryptString('ignore me', itemKey),
        type: 0,
      }],
      login: { password: encryptString('other-secret', itemKey) },
    })
    itemKey.fill(0)

    // DSH-marked item in a different folder: ignored.
    const otherFolder = mock.createFolderDirect(encodeFolderName('OTHER', mock.userKey))
    mock.createCipherDirect(encodeRefItem({
      ref: 'OTHER_KEY',
      value: 'other-folder-value',
      userKey: mock.userKey,
      folderId: otherFolder.id,
      encryptedFor: mock.userId,
    }))

    // Old item shape: no cipher.key, fields encrypted with the user key.
    mock.createCipherDirect({
      type: 1,
      folderId,
      encryptedFor: mock.userId,
      name: encryptString('DSH ref: OLD_KEY', mock.userKey),
      fields: [
        { name: encryptString('dsh-id', mock.userKey), value: encryptString('ref:OLD_KEY', mock.userKey), type: 1 },
        { name: encryptString('dsh-ns', mock.userKey), value: encryptString(NAMESPACE, mock.userKey), type: 1 },
      ],
      login: { password: encryptString('old-value', mock.userKey) },
    })

    await core.refresh()
    assert.deepEqual(await core.resolve('BASE_KEY'), { value: 'base-value', source: 'file' })
    // The legacy ref has been migrated into a new credential and its old Login
    // soft-deleted; the value must still resolve.
    assert.deepEqual(await core.resolve('OLD_KEY'), { value: 'old-value', source: 'file' })
    assert.equal(await core.resolve('OTHER_KEY'), undefined)
    const status = await core.status()
    assert.equal(status.state, 'ready')
    assert.equal(status.counts.refs, 2)
    assert.equal(status.counts.records, 0)
    assert.equal(status.counts.credentials, 2)
    // The two unrelated items (unmarked Login in DSH folder, DSH-marked Login
    // in another folder) plus the migrated credential and the old Login that
    // has not been soft-deleted by this sync yet.
    const live = [...mock.ciphers.values()].filter(cipher => !cipher.deletedDate)
    assert.equal(live.length, 4)
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})

test('duplicate dsh-id items fail the sync with a duplicate error and are never guessed', async () => {
  const mock = await createMockVault()
  const ctx = await createTestCore({ mock })
  const { core } = ctx
  try {
    await core.set('BASE_KEY', 'base-value')
    const folderId = mock.createFolderDirect(encodeFolderName('DSH', mock.userKey)).id
    for (const value of ['duplicate-one', 'duplicate-two']) {
      mock.createCipherDirect(encodeRefItem({
        ref: 'DUP_KEY',
        value,
        userKey: mock.userKey,
        folderId,
        encryptedFor: mock.userId,
      }))
    }
    const status = await core.refresh()
    assert.equal(status.state, 'error')
    assert.equal(status.lastError.code, 'VAULTWARDEN_DUPLICATE_ITEM')
    assert.ok(!JSON.stringify(status).includes('duplicate-one'))
    await rejectsCode(core.resolve('DUP_KEY'), 'VAULTWARDEN_DUPLICATE_ITEM')
  } finally {
    await ctx.cleanup()
    await mock.close()
  }
})
