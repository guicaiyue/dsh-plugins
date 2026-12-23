/**
 * Vaultwarden/Bitwarden KDF helpers for password login.
 *
 * Only PBKDF2-HMAC-SHA256 (Vaultwarden KDF type 0) is supported. Argon2id is
 * rejected with a stable error instead of being silently downgraded.
 */

import { pbkdf2, pbkdf2Sync } from 'node:crypto'
import { promisify } from 'node:util'
import { ERROR_CODES, VaultwardenError } from '../errors.ts'

const pbkdf2Async = promisify(pbkdf2)

function invalid(message = 'invalid KDF settings in Vaultwarden response') {
  return new VaultwardenError(ERROR_CODES.RESPONSE_INVALID, { message })
}

/**
 * Parse prelogin KDF data (new `kdfSettings` object or legacy top-level
 * fields) and return validated PBKDF2 parameters.
 * @param {unknown} data
 * @returns {{ kdfType: 0, iterations: number }}
 */
export function parsePreloginKdf(data: any) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw invalid()
  const record = data
  const settings = record.kdfSettings
  const hasSettings = settings !== null && typeof settings === 'object' && !Array.isArray(settings)
  const kdfType = hasSettings ? (settings.kdfType ?? settings.kdf) : record.kdf
  const iterations = hasSettings
    ? (settings.iterations ?? settings.kdfIterations)
    : (record.kdfIterations ?? record.kdfIterations)
  if (typeof kdfType !== 'number' || !Number.isInteger(kdfType)) throw invalid()
  if (kdfType !== 0) {
    throw new VaultwardenError(ERROR_CODES.KDF_UNSUPPORTED)
  }
  if (typeof iterations !== 'number' || !Number.isInteger(iterations) || iterations <= 0) throw invalid()
  return { kdfType: 0, iterations }
}

/**
 * Derive the 32-byte master key: PBKDF2-HMAC-SHA256(password, normalized email, iterations).
 * @param {string} password
 * @param {string} account
 * @param {number} iterations
 * @returns {Promise<Buffer>}
 */
export async function deriveMasterKey(password: any, account: any, iterations: any) {
  if (typeof password !== 'string') throw invalid('invalid Vaultwarden password configuration')
  if (typeof account !== 'string') throw invalid('invalid Vaultwarden account configuration')
  if (!Number.isInteger(iterations) || iterations <= 0) throw invalid()
  const salt = account.trim().toLowerCase()
  if (salt.length === 0) throw invalid('invalid Vaultwarden account configuration')
  const key = await pbkdf2Async(password, salt, iterations, 32, 'sha256')
  return Buffer.from(key)
}

/** Synchronous counterpart used by tests and self-checks. */
export function deriveMasterKeySync(password: any, account: any, iterations: any) {
  const salt = account.trim().toLowerCase()
  return Buffer.from(pbkdf2Sync(password, salt, iterations, 32, 'sha256'))
}

/**
 * Derive the value sent as `password` to Vaultwarden's token endpoint:
 * base64(PBKDF2-HMAC-SHA256(masterKey, password, 1, 32)).
 * @param {Buffer} masterKey
 * @param {string} password
 * @returns {string}
 */
export function deriveMasterPasswordHash(masterKey: any, password: any) {
  if (!Buffer.isBuffer(masterKey) || masterKey.length === 0) {
    throw new VaultwardenError(ERROR_CODES.CRYPTO, { message: 'invalid master key for password hash' })
  }
  if (typeof password !== 'string') throw invalid('invalid Vaultwarden password configuration')
  return pbkdf2Sync(masterKey, Buffer.from(password, 'utf8'), 1, 32, 'sha256').toString('base64')
}

/**
 * Validate the KDF settings returned by the password grant against prelogin.
 * @param {unknown} response - token response.
 * @param {{ kdfType: 0, iterations: number }} prelogin
 */
export function validateLoginKdf(response: any, prelogin: any) {
  if (response === null || typeof response !== 'object' || Array.isArray(response)) {
    throw invalid('invalid Vaultwarden token response')
  }
  const record = response
  const kdfType = record.Kdf ?? record.kdf
  if (kdfType !== undefined) {
    if (typeof kdfType !== 'number' || !Number.isInteger(kdfType)) throw invalid()
    if (kdfType !== 0) throw new VaultwardenError(ERROR_CODES.KDF_UNSUPPORTED)
    if (kdfType !== prelogin.kdfType) throw new VaultwardenError(ERROR_CODES.KDF_MISMATCH)
  }
  const iterations = record.KdfIterations ?? record.kdfIterations
  if (iterations !== undefined) {
    if (typeof iterations !== 'number' || !Number.isInteger(iterations)) throw invalid()
    if (iterations !== prelogin.iterations) throw new VaultwardenError(ERROR_CODES.KDF_MISMATCH)
  }
}
