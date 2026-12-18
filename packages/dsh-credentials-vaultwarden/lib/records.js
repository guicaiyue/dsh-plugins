/**
 * Credential key grammar and durable record validation, matching the DSH
 * credential seam's record shapes.
 */

import { ERROR_CODES, VaultwardenError } from './errors.js'

const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const KEY_SEGMENT_PATTERN = /^[a-z][a-z0-9-]*$/

export function isCredentialRefName(value) {
  return typeof value === 'string' && REF_PATTERN.test(value)
}

export function isCredentialKeySegment(value) {
  return typeof value === 'string' && KEY_SEGMENT_PATTERN.test(value)
}

export function isCredentialKey(value) {
  if (typeof value !== 'string') return false
  const slash = value.indexOf('/')
  if (slash <= 0 || slash !== value.lastIndexOf('/')) return false
  return isCredentialKeySegment(value.slice(0, slash)) && isCredentialKeySegment(value.slice(slash + 1))
}

export function assertRefName(ref) {
  if (!isCredentialRefName(ref)) {
    throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, {
      message: `invalid credential reference "${String(ref).slice(0, 80)}"`,
    })
  }
}

export function assertCredentialKey(key) {
  if (!isCredentialKey(key)) {
    throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, {
      message: `invalid credential record key "${String(key).slice(0, 120)}"`,
    })
  }
}

export function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Reject values JSON cannot represent faithfully; diagnostics never quote values. */
export function assertJsonValue(where, value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return
    throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: `${where} holds a non-finite number` })
  }
  if (typeof value === 'object') {
    if (seen.has(value)) {
      throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: `${where} is cyclic` })
    }
    if (Array.isArray(value)) {
      seen.add(value)
      for (const item of value) assertJsonValue(where, item, seen)
      seen.delete(value)
      return
    }
    if (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) {
      seen.add(value)
      for (const nested of Object.values(value)) assertJsonValue(where, nested, seen)
      seen.delete(value)
      return
    }
  }
  throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, {
    message: `${where} holds a value JSON cannot represent`,
  })
}

function assertFields(key, fields, allowed) {
  for (const field of Object.keys(fields)) {
    if (!allowed.includes(field)) {
      throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, {
        message: `record "${key}" has unknown field "${field}"`,
      })
    }
  }
}

function normalizeEnv(key, env) {
  if (env === undefined) return undefined
  if (!isPlainObject(env)) {
    throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, {
      message: `record "${key}" has a non-mapping env`,
    })
  }
  const parsed = {}
  for (const [name, value] of Object.entries(env)) {
    if (!isCredentialRefName(name)) {
      throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, {
        message: `record "${key}" has an invalid env name`,
      })
    }
    if (typeof value !== 'string' || value.length === 0) {
      throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, {
        message: `record "${key}" env "${name}" must be a non-empty string`,
      })
    }
    parsed[name] = value
  }
  return parsed
}

/**
 * Validate and normalize one DSH credential record. Returns a fresh object with
 * exactly the fields the record kind admits, so callers can persist it as JSON.
 */
export function normalizeRecord(key, value) {
  if (!isCredentialKey(key)) {
    throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: `invalid credential record key "${String(key).slice(0, 120)}"` })
  }
  if (!isPlainObject(value)) {
    throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: `record "${key}" must be a mapping` })
  }
  const kind = value.kind
  if (kind === 'api-key') {
    assertFields(key, value, ['kind', 'key', 'env'])
    const apiKey = value.key
    if (apiKey !== undefined && (typeof apiKey !== 'string' || apiKey.length === 0)) {
      throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: `record "${key}" has an invalid key field` })
    }
    const env = normalizeEnv(key, value.env)
    return {
      kind: 'api-key',
      ...apiKey === undefined ? {} : { key: apiKey },
      ...env === undefined ? {} : { env },
    }
  }
  if (kind === 'grant') {
    assertFields(key, value, ['kind', 'payload'])
    if (!Object.prototype.hasOwnProperty.call(value, 'payload')) {
      throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: `record "${key}" has no payload` })
    }
    assertJsonValue(`record "${key}" payload`, value.payload)
    return { kind: 'grant', payload: structuredClone(value.payload) }
  }
  if (kind === undefined) {
    throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: `record "${key}" has no kind` })
  }
  throw new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message: `record "${key}" has an unknown kind` })
}

export function cloneRecord(record) {
  return structuredClone(record)
}

/** Structural JSON equality, independent of object key order. */
export function sameJsonValue(left, right) {
  if (left === right) return true
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  if (Array.isArray(left)) {
    if (left.length !== right.length) return false
    return left.every((item, index) => sameJsonValue(item, right[index]))
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every(key => Object.prototype.hasOwnProperty.call(right, key) && sameJsonValue(left[key], right[key]))
}
