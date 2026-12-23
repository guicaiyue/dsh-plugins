/**
 * Bitwarden-compatible HKDF-Expand (RFC 5869 expand step only).
 *
 * Bitwarden stretches the master key with HKDF-Expand(masterKey, "enc", 32)
 * and HKDF-Expand(masterKey, "mac", 32). `node:crypto`'s `hkdfSync` performs
 * extract+expand, which is a different derivation, so callers must use this
 * helper instead.
 */

import { createHmac } from 'node:crypto'
import { ERROR_CODES, VaultwardenError } from '../errors.ts'

const HASH_LEN = 32
const MAX_LENGTH = HASH_LEN * 255

function cryptoError(message: any) {
  return new VaultwardenError(ERROR_CODES.CRYPTO, { message })
}

/**
 * @param {Buffer} prk - pseudorandom key.
 * @param {Buffer|string} info - context/application-specific info.
 * @param {number} length - output byte length.
 * @returns {Buffer}
 */
export function hkdfExpand(prk: any, info: any, length: any) {
  if (!Buffer.isBuffer(prk) || prk.length === 0) throw cryptoError('HKDF PRK must be a non-empty Buffer')
  if (!Number.isInteger(length) || length <= 0 || length > MAX_LENGTH) {
    throw cryptoError('invalid HKDF output length')
  }
  const infoBytes = Buffer.isBuffer(info) ? info : Buffer.from(String(info), 'utf8')
  const chunks = []
  let previous = Buffer.alloc(0)
  let produced = 0
  let counter = 1
  while (produced < length) {
    const mac = createHmac('sha256', prk)
    mac.update(previous)
    mac.update(infoBytes)
    mac.update(Buffer.from([counter]))
    previous = mac.digest()
    chunks.push(previous)
    produced += previous.length
    counter += 1
  }
  return Buffer.concat(chunks).subarray(0, length)
}
