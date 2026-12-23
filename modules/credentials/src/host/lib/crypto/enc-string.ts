/**
 * Bitwarden EncString type 2: "2.<base64 iv>|<base64 ct>|<base64 mac>".
 * AES-256-CBC (PKCS#7) for confidentiality, HMAC-SHA256 over iv||ciphertext
 * for integrity. Other encryption types are rejected, never downgraded.
 */

import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { ERROR_CODES, VaultwardenError } from '../errors.ts'

const IV_BYTES = 16
const MAC_BYTES = 32
const KEY_BYTES = 64
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/

function cryptoError(message: any) {
  return new VaultwardenError(ERROR_CODES.CRYPTO, { message })
}

function corruptError() {
  return new VaultwardenError(ERROR_CODES.CORRUPT_ITEM)
}

function assertKey(key64: any) {
  if (!Buffer.isBuffer(key64) || key64.length !== KEY_BYTES) {
    throw cryptoError('encryption key must be a 64-byte Buffer')
  }
}

function splitKey(key64: any) {
  assertKey(key64)
  return { encKey: key64.subarray(0, 32), macKey: key64.subarray(32, 64) }
}

function decodeBase64(value: any) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    throw corruptError()
  }
  return Buffer.from(value, 'base64')
}

function macFor(macKey: any, iv: any, ciphertext: any) {
  return createHmac('sha256', macKey).update(iv).update(ciphertext).digest()
}

/**
 * Encrypt raw bytes with an EncString type 2 key.
 * @param {Buffer|Uint8Array} bytes
 * @param {Buffer} key64 - 64-byte Bitwarden symmetric key (enc || mac).
 * @param {Buffer} [iv] - 16-byte IV; omitted for a fresh random one.
 * @returns {string}
 */
export function encryptBytes(bytes: any, key64: any, iv = randomBytes(IV_BYTES)) {
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    throw cryptoError('plaintext must be bytes')
  }
  if (!Buffer.isBuffer(iv) || iv.length !== IV_BYTES) throw cryptoError('IV must be 16 bytes')
  const { encKey, macKey } = splitKey(key64)
  const plaintext = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  const cipher = createCipheriv('aes-256-cbc', encKey, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const mac = macFor(macKey, iv, ciphertext)
  return `2.${iv.toString('base64')}|${ciphertext.toString('base64')}|${mac.toString('base64')}`
}

/**
 * Decrypt an EncString type 2 value to raw bytes. HMAC is checked before
 * decryption. Throws UNSUPPORTED_ENCRYPTION for other types and CORRUPT_ITEM
 * for malformed or unauthenticated values.
 * @param {string} enc
 * @param {Buffer} key64
 * @returns {Buffer}
 */
export function decryptToBytes(enc: any, key64: any) {
  const { encKey, macKey } = splitKey(key64)
  if (typeof enc !== 'string' || enc.length === 0) throw corruptError()
  const dot = enc.indexOf('.')
  if (dot <= 0) throw corruptError()
  const type = enc.slice(0, dot)
  if (!/^[0-9]+$/.test(type)) throw corruptError()
  if (type !== '2') {
    throw new VaultwardenError(ERROR_CODES.UNSUPPORTED_ENCRYPTION)
  }
  const rest = enc.slice(dot + 1)
  const parts = rest.split('|')
  if (parts.length !== 3) throw corruptError()
  const iv = decodeBase64(parts[0])
  const ciphertext = decodeBase64(parts[1])
  const mac = decodeBase64(parts[2])
  if (iv.length !== IV_BYTES || mac.length !== MAC_BYTES || ciphertext.length === 0 || ciphertext.length % 16 !== 0) {
    throw corruptError()
  }
  const expected = macFor(macKey, iv, ciphertext)
  if (!timingSafeEqual(mac, expected)) throw corruptError()
  try {
    const decipher = createDecipheriv('aes-256-cbc', encKey, iv)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()])
  } catch {
    throw corruptError()
  }
}

/** Encrypt a UTF-8 string as an EncString type 2 value. */
export function encryptString(plaintext: any, key64: any, iv: any = undefined) {
  if (typeof plaintext !== 'string') throw cryptoError('plaintext must be a string')
  return encryptBytes(Buffer.from(plaintext, 'utf8'), key64, iv)
}

/** Decrypt an EncString type 2 value to a UTF-8 string. */
export function decryptString(enc: any, key64: any) {
  return decryptToBytes(enc, key64).toString('utf8')
}
