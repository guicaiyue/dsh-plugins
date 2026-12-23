import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  decryptString,
  decryptToBytes,
  encryptBytes,
  encryptString,
} from '../src/host/lib/crypto/enc-string.mjs'
import { VaultwardenError } from '../src/host/lib/errors.mjs'

const key = Buffer.alloc(64)
for (let i = 0; i < 64; i += 1) key[i] = i

function errorCode(fn) {
  try {
    fn()
    return undefined
  } catch (error) {
    assert.ok(error instanceof VaultwardenError)
    return error.code
  }
}

test('EncString type 2 round-trips UTF-8 strings and raw bytes', () => {
  for (const text of ['', 'hello', 'sk-demo-1234567890', '中文与 emoji 🔐', 'a'.repeat(5000)]) {
    const encrypted = encryptString(text, key)
    assert.match(encrypted, /^2\.[A-Za-z0-9+/=]+\|[A-Za-z0-9+/=]+\|[A-Za-z0-9+/=]+$/)
    assert.equal(decryptString(encrypted, key), text)
  }
  const bytes = randomBytes(77)
  const encrypted = encryptBytes(bytes, key)
  assert.deepEqual(decryptToBytes(encrypted, key), bytes)
})

test('EncString uses a fresh random IV and does not contain the plaintext', () => {
  const sentinel = 'sentinel-plaintext-abc123'
  const first = encryptString(sentinel, key)
  const second = encryptString(sentinel, key)
  assert.notEqual(first, second)
  assert.ok(!first.includes(sentinel))
  assert.ok(!Buffer.from(first.split('.')[1].split('|')[0], 'base64').equals(Buffer.alloc(16)))
})

test('tampering with IV, ciphertext, or MAC is rejected', () => {
  const encrypted = encryptString('integrity-check', key)
  const [type, rest] = encrypted.split('.')
  const parts = rest.split('|')
  for (const index of [0, 1, 2]) {
    const mutated = [...parts]
    const bytes = Buffer.from(mutated[index], 'base64')
    bytes[0] ^= 0x01
    mutated[index] = bytes.toString('base64')
    const tampered = `${type}.${mutated.join('|')}`
    assert.equal(errorCode(() => decryptString(tampered, key)), 'VAULTWARDEN_CORRUPT_ITEM', `part ${index}`)
  }
})

test('wrong key is rejected', () => {
  const encrypted = encryptString('wrong-key-check', key)
  const otherKey = Buffer.alloc(64, 0xaa)
  assert.equal(errorCode(() => decryptString(encrypted, otherKey)), 'VAULTWARDEN_CORRUPT_ITEM')
})

test('non-type-2 EncStrings are rejected as unsupported', () => {
  for (const enc of [
    '0.aaaaaaaaaaaaaaaaaaaaaa==|bbbbbbbbbbbbbbbbbbbbbb==',
    '4.aaaaaaaaaaaaaaaaaaaaaa==|bbbbbbbbbbbbbbbbbbbbbb==|cccccccccccccccccccccc==',
    '7.aaaaaaaaaaaaaaaaaaaaaa==|bbbbbbbbbbbbbbbbbbbbbb==|cccccccccccccccccccccc==',
  ]) {
    assert.equal(errorCode(() => decryptString(enc, key)), 'VAULTWARDEN_UNSUPPORTED_ENCRYPTION')
  }
})

test('malformed EncStrings and invalid keys are rejected without detail', () => {
  for (const enc of ['', '2', '2.', '2.abc', 'x.aaaa', '2.abc|def|ghi', '2.!!!=|!!!=|!!!=', '2.AAAA|AAAA|AAAA']) {
    assert.equal(errorCode(() => decryptString(enc, key)), 'VAULTWARDEN_CORRUPT_ITEM', enc)
  }
  assert.equal(errorCode(() => encryptString('x', Buffer.alloc(32))), 'VAULTWARDEN_CRYPTO')
  assert.equal(errorCode(() => decryptString('2.AAAA|AAAA|AAAA', Buffer.alloc(63))), 'VAULTWARDEN_CRYPTO')
  assert.equal(errorCode(() => encryptString('x', key, Buffer.alloc(8))), 'VAULTWARDEN_CRYPTO')
  assert.equal(errorCode(() => encryptString(5, key)), 'VAULTWARDEN_CRYPTO')
})
