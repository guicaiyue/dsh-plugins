/** VaultSession 各拆件共用的常量与纯函数（旧包 lib/session.js 顶部）。 */

import { CREDENTIAL_FOLDER_NAME, FOLDER_NAME, deviceFor } from './config.ts'
import {
  ERROR_CODES,
  VaultwardenError,
  asVaultwardenError,
} from './errors.ts'
import {
  deriveMasterKey,
  deriveMasterPasswordHash,
  parsePreloginKdf,
  validateLoginKdf,
} from './crypto/kdf.ts'
import { decryptUserKey } from './crypto/keys.ts'
import * as codecModule from './item-codec.ts'
import {
  assertCredentialName,
  assertCredentialKey,
  assertCredentialValue,
  assertRefName,
  cloneRecord,
  isCredentialKey,
  isCredentialRefName,
  normalizeCredentialDescription,
  normalizeRecord,
  sameJsonValue,
} from './records.ts'
import { maskCredential } from './mask.ts'
import { resolveEnvFallback } from './fallbacks.ts'

export const READY_TIMEOUT_MS = 15_000
export const SYNC_INTERVAL_MS = 60_000
export const TOKEN_REFRESH_SKEW_MS = 60_000
export const MAX_CONFLICT_RETRIES = 3
export const BACKOFF_BASE_MS = 1_000
export const BACKOFF_MAX_MS = 30_000

export function revisionMs(revisionDate: any) {
  if (typeof revisionDate !== 'string') return Number.NEGATIVE_INFINITY
  const ms = Date.parse(revisionDate)
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY
}

export function sameEntry(left: any, right: any) {
  if (!left || !right || left.type !== right.type || left.identity !== right.identity) return false
  if (left.type === 'ref') return left.value === right.value
  if (left.type === 'credential') {
    return left.key === right.key && left.value === right.value && left.description === right.description
  }
  return left.kind === right.kind && sameJsonValue(left.record, right.record)
}

export function internal(message: any) {
  return new VaultwardenError(ERROR_CODES.INTERNAL, { message })
}

export function invalidValue(message: any) {
  return new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message })
}
