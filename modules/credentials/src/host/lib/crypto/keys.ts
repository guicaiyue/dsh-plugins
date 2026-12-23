/**
 * Bitwarden account and item key hierarchy.
 *
 * masterKey -> stretchedMasterKey (HKDF-Expand enc||mac, 64 bytes)
 *            -> userKey (64 random bytes, encrypted in the login `Key` field)
 *            -> itemKey (64 random bytes, encrypted in the cipher `key` field)
 */

import { randomBytes } from 'node:crypto'
import { ERROR_CODES, VaultwardenError } from '../errors.ts'
import { decryptToBytes, encryptBytes } from './enc-string.ts'
import { hkdfExpand } from './hkdf.ts'

export const KEY_BYTES = 64

export function stretchMasterKey(masterKey: any) {
  if (!Buffer.isBuffer(masterKey) || masterKey.length === 0) {
    throw new VaultwardenError(ERROR_CODES.CRYPTO, { message: 'invalid master key' })
  }
  return Buffer.concat([
    hkdfExpand(masterKey, 'enc', 32),
    hkdfExpand(masterKey, 'mac', 32),
  ])
}

/** Decrypt the login response `Key` field with the stretched master key. */
export function decryptUserKey(masterKey: any, encryptedUserKey: any) {
  if (typeof encryptedUserKey !== 'string' || encryptedUserKey.length === 0) {
    throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID, { message: 'Vaultwarden login response has no user key' })
  }
  const stretched = stretchMasterKey(masterKey)
  try {
    const userKey = decryptToBytes(encryptedUserKey, stretched)
    if (userKey.length !== KEY_BYTES) {
      throw new VaultwardenError(ERROR_CODES.CORRUPT_ITEM)
    }
    return userKey
  } finally {
    stretched.fill(0)
  }
}

/** Encrypt a user key with a master key (used by tests and fixtures). */
export function encryptUserKey(masterKey: any, userKey: any) {
  if (!Buffer.isBuffer(userKey) || userKey.length !== KEY_BYTES) {
    throw new VaultwardenError(ERROR_CODES.CRYPTO, { message: 'user key must be 64 bytes' })
  }
  const stretched = stretchMasterKey(masterKey)
  try {
    return encryptBytes(userKey, stretched)
  } finally {
    stretched.fill(0)
  }
}

export function generateUserKey() {
  return randomBytes(KEY_BYTES)
}

export function generateItemKey() {
  return randomBytes(KEY_BYTES)
}

export function wrapItemKey(itemKey: any, userKey: any) {
  if (!Buffer.isBuffer(itemKey) || itemKey.length !== KEY_BYTES) {
    throw new VaultwardenError(ERROR_CODES.CRYPTO, { message: 'item key must be 64 bytes' })
  }
  return encryptBytes(itemKey, userKey)
}

export function unwrapItemKey(encryptedItemKey: any, userKey: any) {
  try {
    const itemKey = decryptToBytes(encryptedItemKey, userKey)
    if (itemKey.length !== KEY_BYTES) throw new VaultwardenError(ERROR_CODES.CORRUPT_ITEM)
    return itemKey
  } catch (error) {
    if (error instanceof VaultwardenError) throw error
    throw new VaultwardenError(ERROR_CODES.CORRUPT_ITEM)
  }
}

export function zeroBuffer(buffer: any) {
  if (Buffer.isBuffer(buffer)) buffer.fill(0)
}
