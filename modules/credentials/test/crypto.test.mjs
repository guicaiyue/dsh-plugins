import test from 'node:test'
import assert from 'node:assert/strict'
import { hkdfSync, pbkdf2Sync } from 'node:crypto'
import { hkdfExpand } from '../src/host/lib/crypto/hkdf.mjs'
import {
  deriveMasterKey,
  deriveMasterKeySync,
  deriveMasterPasswordHash,
  parsePreloginKdf,
  validateLoginKdf,
} from '../src/host/lib/crypto/kdf.mjs'
import {
  decryptUserKey,
  encryptUserKey,
  generateItemKey,
  generateUserKey,
  stretchMasterKey,
  unwrapItemKey,
  wrapItemKey,
} from '../src/host/lib/crypto/keys.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'

test('HKDF-Expand matches RFC 5869 test case 1 output', () => {
  const prk = Buffer.from('077709362c2e32df0ddc3f0dc47bba6390b6c73bb50f9c3122ec844ad7c2b3e5', 'hex')
  const info = Buffer.from('f0f1f2f3f4f5f6f7f8f9', 'hex')
  const expected = '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865'
  assert.equal(hkdfExpand(prk, info, 42).toString('hex'), expected)
})

test('stretched master key uses HKDF-Expand enc and mac (64 bytes)', () => {
  const masterKey = Buffer.alloc(32, 7)
  const stretched = stretchMasterKey(masterKey)
  assert.equal(stretched.length, 64)
  assert.deepEqual(stretched.subarray(0, 32), hkdfExpand(masterKey, 'enc', 32))
  assert.deepEqual(stretched.subarray(32), hkdfExpand(masterKey, 'mac', 32))
  // Bitwarden uses expand-only, not extract+expand: node's hkdfSync differs.
  const withExtract = Buffer.from(hkdfSync('sha256', masterKey, Buffer.alloc(0), 'enc', 32))
  assert.notDeepEqual(stretched.subarray(0, 32), withExtract)
})

test('PBKDF2 master key matches lowercased trimmed account and raw password', async () => {
  const password = 'test-master-password'
  const account = '  Tester@Example.com '
  const iterations = 1000
  const expected = pbkdf2Sync(password, 'tester@example.com', iterations, 32, 'sha256')
  const actual = await deriveMasterKey(password, account, iterations)
  assert.deepEqual(actual, expected)
  assert.deepEqual(deriveMasterKeySync(password, account, iterations), expected)
})

test('PBKDF2 600000 iterations works and is 32 bytes', { timeout: 60000 }, async () => {
  const key = await deriveMasterKey('test-master-password', 'tester@example.com', 600000)
  assert.equal(key.length, 32)
  assert.deepEqual(key, pbkdf2Sync('test-master-password', 'tester@example.com', 600000, 32, 'sha256'))
})

test('server hash is base64 PBKDF2(masterKey, password, 1) and not the plaintext', async () => {
  const password = 'test-master-password'
  const masterKey = await deriveMasterKey(password, 'tester@example.com', 1000)
  const hash = deriveMasterPasswordHash(masterKey, password)
  const expected = pbkdf2Sync(masterKey, Buffer.from(password, 'utf8'), 1, 32, 'sha256').toString('base64')
  assert.equal(hash, expected)
  assert.notEqual(hash, password)
  assert.notEqual(hash, masterKey.toString('base64'))
})

test('prelogin KDF parser accepts legacy and kdfSettings shapes', () => {
  assert.deepEqual(parsePreloginKdf({ kdf: 0, kdfIterations: 600000 }), { kdfType: 0, iterations: 600000 })
  assert.deepEqual(parsePreloginKdf({ kdfSettings: { kdfType: 0, iterations: 1000 } }), { kdfType: 0, iterations: 1000 })
})

test('prelogin KDF parser rejects Argon2id and malformed settings', () => {
  for (const data of [
    { kdf: 1, kdfIterations: 3, kdfMemory: 64, kdfParallelism: 4 },
    { kdfSettings: { kdfType: 1, iterations: 3 } },
  ]) {
    assert.throws(() => parsePreloginKdf(data), error => {
      assert.ok(error instanceof VaultwardenError)
      assert.equal(error.code, 'VAULTWARDEN_KDF_UNSUPPORTED')
      return true
    })
  }
  for (const data of [null, {}, { kdf: 0 }, { kdf: 0, kdfIterations: 0 }, { kdf: 0, kdfIterations: '1000' }]) {
    assert.throws(() => parsePreloginKdf(data), error => error.code === 'VAULTWARDEN_RESPONSE_INVALID')
  }
})

test('login KDF response must match prelogin', () => {
  const prelogin = { kdfType: 0, iterations: 1000 }
  validateLoginKdf({ Kdf: 0, KdfIterations: 1000 }, prelogin)
  validateLoginKdf({}, prelogin)
  assert.throws(() => validateLoginKdf({ Kdf: 0, KdfIterations: 2000 }, prelogin), error => error.code === 'VAULTWARDEN_KDF_MISMATCH')
  assert.throws(() => validateLoginKdf({ Kdf: 1, KdfIterations: 1000 }, prelogin), error => error.code === 'VAULTWARDEN_KDF_UNSUPPORTED')
  assert.throws(() => validateLoginKdf({ Kdf: 0, KdfIterations: '1000' }, prelogin), error => error.code === 'VAULTWARDEN_RESPONSE_INVALID')
})

test('user key encrypt/decrypt round trip and wrong master key rejection', () => {
  const masterKey = Buffer.alloc(32, 3)
  const userKey = generateUserKey()
  const encrypted = encryptUserKey(masterKey, userKey)
  assert.match(encrypted, /^2\./)
  assert.deepEqual(decryptUserKey(masterKey, encrypted), userKey)
  const wrong = Buffer.alloc(32, 4)
  assert.throws(() => decryptUserKey(wrong, encrypted), error => {
    assert.ok(error instanceof VaultwardenError)
    assert.ok(['VAULTWARDEN_CORRUPT_ITEM', 'VAULTWARDEN_CRYPTO'].includes(error.code))
    return true
  })
})

test('user key decrypt rejects tampered ciphertext', () => {
  const masterKey = Buffer.alloc(32, 9)
  const encrypted = encryptUserKey(masterKey, generateUserKey())
  const [type, rest] = encrypted.split('.')
  const parts = rest.split('|')
  const ct = Buffer.from(parts[1], 'base64')
  ct[0] ^= 0xff
  parts[1] = ct.toString('base64')
  const tampered = `${type}.${parts.join('|')}`
  assert.throws(() => decryptUserKey(masterKey, tampered), error => error.code === 'VAULTWARDEN_CORRUPT_ITEM')
})

test('item key wrap/unwrap round trip and wrong user key rejection', () => {
  const userKey = generateUserKey()
  const itemKey = generateItemKey()
  const wrapped = wrapItemKey(itemKey, userKey)
  assert.deepEqual(unwrapItemKey(wrapped, userKey), itemKey)
  assert.throws(() => unwrapItemKey(wrapped, generateUserKey()), error => error.code === 'VAULTWARDEN_CORRUPT_ITEM')
})
