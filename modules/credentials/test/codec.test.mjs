import test from 'node:test'
import assert from 'node:assert/strict'
import {
  NAMESPACE,
  decodeCredentialCipher,
  decodeDshCipher,
  decodeFolderName,
  encodeCredentialItem,
  encodeFolderName,
  encodeRecordItem,
  encodeRefItem,
  identityForCredential,
  identityForRecord,
  identityForRef,
  parseIdentity,
} from '../src/host/lib/item-codec.mjs'
import { decryptString, encryptString } from '../src/host/lib/crypto/enc-string.mjs'
import {
  generateItemKey,
  generateUserKey,
  unwrapItemKey,
  wrapItemKey,
} from '../src/host/lib/crypto/keys.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'

const userKey = Buffer.alloc(64)
for (let i = 0; i < 64; i += 1) userKey[i] = (i * 3) & 0xff

function codeOf(fn) {
  try {
    fn()
    return undefined
  } catch (error) {
    assert.ok(error instanceof VaultwardenError)
    return error.code
  }
}

function withRevision(body, id = 'item-1', revisionDate = '2026-12-18T00:00:00.000Z') {
  return { ...body, id, revisionDate }
}

test('ref encode/decode round-trips and hides the plaintext everywhere', () => {
  const sentinel = 'ref-sentinel-value-0123456789abcdef'
  const body = encodeRefItem({
    ref: 'DEMO_KEY',
    value: sentinel,
    userKey,
    folderId: 'folder-1',
    encryptedFor: 'user-1',
  })
  assert.equal(body.type, 1)
  assert.equal(body.folderId, 'folder-1')
  assert.equal(body.encryptedFor, 'user-1')
  assert.equal(body.fields.length, 2)
  assert.ok(body.fields.every(field => field.type === 1 && field.name.startsWith('2.') && field.value.startsWith('2.')))
  assert.ok(body.key.startsWith('2.'))
  assert.ok(body.login.password.startsWith('2.'))
  assert.ok(!JSON.stringify(body).includes(sentinel))
  assert.ok(!JSON.stringify(body).includes('DEMO_KEY'))
  assert.ok(!JSON.stringify(body).includes(NAMESPACE))

  const entry = decodeDshCipher(withRevision(body), userKey)
  assert.deepEqual(
    { identity: entry.identity, type: entry.type, ref: entry.ref, value: entry.value, itemId: entry.itemId },
    {
      identity: identityForRef('DEMO_KEY'),
      type: 'ref',
      ref: 'DEMO_KEY',
      value: sentinel,
      itemId: 'item-1',
    },
  )
})

test('record encode/decode round-trips JSON records, including empty api-key records', () => {
  const grant = {
    kind: 'grant',
    payload: { token: 'record-sentinel', nested: [1, true, null, { text: '中文' }], empty: {} },
  }
  const raw = encodeRecordItem({
    key: 'client-connection/browser-session',
    record: grant,
    userKey,
    folderId: 'folder-1',
    encryptedFor: 'user-1',
  })
  assert.equal(raw.type, 2)
  assert.equal(raw.fields.length, 4)
  assert.ok(!JSON.stringify(raw).includes('record-sentinel'))
  assert.ok(!JSON.stringify(raw).includes('browser-session'))
  const entry = decodeDshCipher(withRevision(raw), userKey)
  assert.equal(entry.type, 'record')
  assert.equal(entry.kind, 'grant')
  assert.equal(entry.key, 'client-connection/browser-session')
  assert.deepEqual(entry.record, grant)

  for (const record of [
    { kind: 'api-key' },
    { kind: 'api-key', key: 'k-123', env: { OPENAI_API_KEY: 'v-1', OTHER: 'v-2' } },
  ]) {
    const body = encodeRecordItem({ key: 'provider/openai', record, userKey })
    const decoded = decodeDshCipher(withRevision(body), userKey)
    assert.deepEqual(decoded.record, record)
    assert.equal(decoded.kind, 'api-key')
  }
})

test('items without the namespace marker are ignored', () => {
  const itemKey = generateItemKey()
  const unmarked = {
    id: 'other-1',
    revisionDate: '2026-12-18T00:00:00.000Z',
    type: 1,
    key: wrapItemKey(itemKey, userKey),
    fields: [{
      name: encryptString('custom-field', itemKey),
      value: encryptString('not ours', itemKey),
      type: 1,
    }],
    login: { password: encryptString('unrelated', itemKey) },
  }
  assert.equal(decodeDshCipher(unmarked, userKey), null)
  itemKey.fill(0)

  const wrongNamespace = encodeRefItem({ ref: 'DEMO_KEY', value: 'value', userKey })
  const key = unwrapItemKey(wrongNamespace.key, userKey)
  const fields = wrongNamespace.fields.map(field => ({ ...field }))
  fields[1] = {
    name: fields[1].name,
    value: encryptString('another-plugin', key),
    type: 1,
  }
  key.fill(0)
  assert.equal(decodeDshCipher(withRevision({ ...wrongNamespace, fields }), userKey), null)
})

test('old items without a cipher.key decode with the user key', () => {
  const oldCipher = {
    id: 'old-1',
    revisionDate: '2025-01-01T00:00:00.000Z',
    type: 1,
    name: encryptString('DSH ref: OLD_KEY', userKey),
    fields: [
      { name: encryptString('dsh-id', userKey), value: encryptString('ref:OLD_KEY', userKey), type: 1 },
      { name: encryptString('dsh-ns', userKey), value: encryptString(NAMESPACE, userKey), type: 1 },
    ],
    login: { password: encryptString('old-value-123', userKey) },
  }
  const entry = decodeDshCipher(oldCipher, userKey)
  assert.equal(entry.ref, 'OLD_KEY')
  assert.equal(entry.value, 'old-value-123')
})

test('folder names encode/decode with the user key', () => {
  const encrypted = encodeFolderName('DSH', userKey)
  assert.match(encrypted, /^2\./)
  assert.equal(decodeFolderName({ name: encrypted }, userKey), 'DSH')
  assert.throws(() => decodeFolderName({}, userKey), error => error.code === 'VAULTWARDEN_CORRUPT_ITEM')
  assert.throws(() => decodeFolderName({ name: encrypted }, generateUserKey()), error => error.code === 'VAULTWARDEN_CORRUPT_ITEM')
})

test('marked items with missing or invalid ids are rejected', () => {
  const itemKey = generateItemKey()
  try {
    const nsOnly = {
      id: 'bad-1',
      revisionDate: '2026-12-18T00:00:00.000Z',
      type: 1,
      key: wrapItemKey(itemKey, userKey),
      fields: [
        { name: encryptString('dsh-ns', itemKey), value: encryptString(NAMESPACE, itemKey), type: 1 },
      ],
    }
    assert.equal(codeOf(() => decodeDshCipher(nsOnly, userKey)), 'VAULTWARDEN_CORRUPT_ITEM')

    const badId = {
      ...nsOnly,
      fields: [
        ...nsOnly.fields,
        { name: encryptString('dsh-id', itemKey), value: encryptString('bogus:ID', itemKey), type: 1 },
      ],
    }
    assert.equal(codeOf(() => decodeDshCipher(badId, userKey)), 'VAULTWARDEN_CORRUPT_ITEM')
  } finally {
    itemKey.fill(0)
  }
})

test('malformed marked items with a valid key fail cleanly', () => {
  const build = (type, fieldsBuilder, extra = {}) => {
    const itemKey = generateItemKey()
    const cipher = {
      id: 'bad-2',
      revisionDate: '2026-12-18T00:00:00.000Z',
      type,
      key: wrapItemKey(itemKey, userKey),
      fields: fieldsBuilder(itemKey),
      ...extra,
    }
    return { cipher, itemKey }
  }
  {
    const { cipher, itemKey } = build(2, key => [
      { name: encryptString('dsh-ns', key), value: encryptString(NAMESPACE, key), type: 1 },
      { name: encryptString('dsh-id', key), value: encryptString('ref:BAD', key), type: 1 },
    ])
    cipher.login = { password: encryptString('value', itemKey) }
    assert.equal(codeOf(() => decodeDshCipher(cipher, userKey)), 'VAULTWARDEN_CORRUPT_ITEM')
    itemKey.fill(0)
  }
  {
    const { cipher, itemKey } = build(2, key => [
      { name: encryptString('dsh-ns', key), value: encryptString(NAMESPACE, key), type: 1 },
      { name: encryptString('dsh-id', key), value: encryptString('record:a/b', key), type: 1 },
      { name: encryptString('dsh-kind', key), value: encryptString('grant', key), type: 1 },
      { name: encryptString('dsh-payload', key), value: encryptString('{not json', key), type: 1 },
    ])
    assert.equal(codeOf(() => decodeDshCipher(cipher, userKey)), 'VAULTWARDEN_CORRUPT_ITEM')
    itemKey.fill(0)
  }
  {
    const { cipher, itemKey } = build(2, key => [
      { name: encryptString('dsh-ns', key), value: encryptString(NAMESPACE, key), type: 1 },
      { name: encryptString('dsh-id', key), value: encryptString('record:a/b', key), type: 1 },
      { name: encryptString('dsh-kind', key), value: encryptString('grant', key), type: 1 },
      { name: encryptString('dsh-payload', key), value: encryptString(JSON.stringify({ kind: 'api-key' }), key), type: 1 },
    ])
    assert.equal(codeOf(() => decodeDshCipher(cipher, userKey)), 'VAULTWARDEN_CORRUPT_ITEM')
    itemKey.fill(0)
  }
  {
    const { cipher, itemKey } = build(1, key => [
      { name: encryptString('dsh-ns', key), value: encryptString(NAMESPACE, key), type: 1 },
      { name: encryptString('dsh-id', key), value: encryptString('ref:BAD', key), type: 1 },
    ], { login: { password: '4.aaaa|bbbb|cccc' } })
    assert.equal(codeOf(() => decodeDshCipher(cipher, userKey)), 'VAULTWARDEN_UNSUPPORTED_ENCRYPTION')
    itemKey.fill(0)
  }
})

test('record validation and encoding reject invalid values', () => {
  assert.equal(codeOf(() => encodeRecordItem({ key: 'Bad/Key', record: { kind: 'api-key' }, userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeRecordItem({ key: 'provider/openai', record: { kind: 'api-key', key: '' }, userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeRecordItem({ key: 'provider/openai', record: { kind: 'api-key', env: { '1BAD': 'x' } }, userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeRecordItem({ key: 'provider/openai', record: { kind: 'api-key', env: { GOOD: '' } }, userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeRecordItem({ key: 'provider/openai', record: { kind: 'api-key', extra: 1 }, userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeRecordItem({ key: 'provider/openai', record: { kind: 'grant', payload: NaN }, userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeRecordItem({ key: 'provider/openai', record: { kind: 'grant', payload: new Date() }, userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeRefItem({ ref: 'BAD-REF', value: 'v', userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeRefItem({ ref: 'GOOD', value: '', userKey })), 'VAULTWARDEN_INVALID_VALUE')
})

test('identity helpers match the credential grammar', () => {
  assert.deepEqual(parseIdentity(identityForRef('OPENAI_API_KEY')), { type: 'ref', ref: 'OPENAI_API_KEY' })
  assert.deepEqual(parseIdentity(identityForRecord('plugin-store/client')), { type: 'record', key: 'plugin-store/client' })
  assert.deepEqual(parseIdentity(identityForCredential('openai.api-key')), { type: 'credential', key: 'openai.api-key' })
  assert.equal(parseIdentity('ref:BAD-NAME'), undefined)
  assert.equal(parseIdentity('record:Bad/key'), undefined)
  assert.equal(parseIdentity('other'), undefined)
})

test('user credential encode/decode round-trips with text value/description and no DSH markers', () => {
  const sentinel = 'credential-sentinel-value-0123456789abcdef'
  const description = 'shared with another agent CLI'
  const body = encodeCredentialItem({
    key: 'openai.api-key',
    value: sentinel,
    description,
    userKey,
    folderId: 'folder-credentials',
    encryptedFor: 'user-1',
  })
  assert.equal(body.type, 2)
  assert.equal(body.folderId, 'folder-credentials')
  assert.equal(body.encryptedFor, 'user-1')
  assert.equal(body.fields.length, 2)
  assert.deepEqual(body.fields.map(field => field.type), [0, 0])
  assert.ok(body.fields.every(field => field.name.startsWith('2.') && field.value.startsWith('2.')))
  assert.ok(body.key.startsWith('2.'))
  assert.ok(!JSON.stringify(body).includes(sentinel))
  assert.ok(!JSON.stringify(body).includes('openai.api-key'))
  assert.ok(!JSON.stringify(body).includes(description))
  assert.ok(!JSON.stringify(body).includes(NAMESPACE))

  const entry = decodeCredentialCipher(withRevision(body), userKey)
  assert.deepEqual(
    {
      identity: entry.identity,
      type: entry.type,
      key: entry.key,
      value: entry.value,
      description: entry.description,
      itemId: entry.itemId,
    },
    {
      identity: identityForCredential('openai.api-key'),
      type: 'credential',
      key: 'openai.api-key',
      value: sentinel,
      description,
      itemId: 'item-1',
    },
  )
})

test('user credential decode treats a missing description as empty and ignores non-credential items', () => {
  const body = encodeCredentialItem({ key: 'PLAIN_KEY', value: 'v', userKey })
  const key = unwrapItemKey(body.key, userKey)
  try {
    const fields = body.fields.filter(field => decryptString(field.name, key) === 'value')
    const withoutDescription = { ...body, fields }
    const decoded = decodeCredentialCipher(withRevision(withoutDescription), userKey)
    assert.equal(decoded.description, '')
    assert.equal(decoded.value, 'v')

    assert.equal(decodeCredentialCipher({ ...withRevision(body), type: 1 }, userKey), null)
    assert.equal(decodeCredentialCipher({ ...withRevision(body), fields: [] }, userKey), null)

    const wrongType = { ...withRevision(body), fields: [{ ...body.fields[0], type: 1 }] }
    assert.equal(codeOf(() => decodeCredentialCipher(wrongType, userKey)), 'VAULTWARDEN_CORRUPT_ITEM')

    const badKey = encodeCredentialItem({ key: 'PLAIN_KEY', value: 'v', userKey })
    const badKeyBuffer = unwrapItemKey(badKey.key, userKey)
    try {
      badKey.name = encryptString('bad key', badKeyBuffer)
    } finally {
      badKeyBuffer.fill(0)
    }
    assert.equal(codeOf(() => decodeCredentialCipher(withRevision(badKey), userKey)), 'VAULTWARDEN_CORRUPT_ITEM')
  } finally {
    key.fill(0)
  }
})

test('user credential validation rejects invalid keys, values, and descriptions', () => {
  assert.equal(codeOf(() => encodeCredentialItem({ key: 'bad key', value: 'v', userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeCredentialItem({ key: 'A'.repeat(129), value: 'v', userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeCredentialItem({ key: 'GOOD', value: '', userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeCredentialItem({ key: 'GOOD', value: 'v', description: 'two\nlines', userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeCredentialItem({ key: 'GOOD', value: 'v', description: 'x'.repeat(501), userKey })), 'VAULTWARDEN_INVALID_VALUE')
  assert.equal(codeOf(() => encodeCredentialItem({ key: 'GOOD', value: 'v'.repeat(64 * 1024 + 1), userKey })), 'VAULTWARDEN_INVALID_VALUE')
})
