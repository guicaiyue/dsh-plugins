/**
 * Mapping between DSH credentials and Vaultwarden ciphers.
 *
 * User credentials (new model):
 * - folder `Agent Credentials`, Secure Note (type 2), item name = key
 * - visible text fields (type 0): `value` and `description`
 * - no `dsh-*` hidden fields; recognized by folder + type + `value` field
 *
 * Legacy ref (still readable and migrated):
 * - ref -> Login item (type 1): hidden `dsh-id=ref:<NAME>`, `login.password`
 * - record -> Secure Note (type 2): hidden `dsh-id=record:<scope>/<id>`,
 *   `dsh-kind`, `dsh-payload`
 * - every DSH item also carries hidden `dsh-ns=dsh-credentials-vaultwarden`
 * - all item data is encrypted client-side with a fresh per-item key
 * - items without the namespace marker are ignored; reads accept items
 *   without a `key` field by falling back to the user key (legacy item shape)
 */

import { ERROR_CODES, VaultwardenError } from './errors.ts'
import { CREDENTIAL_FOLDER_NAME, FOLDER_NAME } from './config.ts'
import {
  decryptString,
  encryptBytes,
  encryptString,
} from './crypto/enc-string.ts'
import { generateItemKey, unwrapItemKey } from './crypto/keys.ts'
import {
  assertCredentialName,
  assertCredentialKey,
  assertCredentialValue,
  assertRefName,
  cloneRecord,
  isCredentialKey,
  isCredentialName,
  isCredentialRefName,
  normalizeCredentialDescription,
  normalizeRecord,
} from './records.ts'
import type { CredentialRecord } from './records.ts'

export const NAMESPACE = 'dsh-credentials-vaultwarden'
export { CREDENTIAL_FOLDER_NAME, FOLDER_NAME }

/** A decoded legacy reference (Login item) held in the snapshot. */
export interface RefEntry {
  identity: string
  type: 'ref'
  ref: string
  value: string
  itemId?: string
  revisionDate?: string
}

/** A decoded user credential (Secure Note in `Agent Credentials`). */
export interface CredentialEntry {
  identity: string
  type: 'credential'
  key: string
  value: string
  description: string
  itemId?: string
  revisionDate?: string
}

/** A decoded DSH private record. */
export interface RecordEntry {
  identity: string
  type: 'record'
  key: string
  kind: string
  record: CredentialRecord
  itemId?: string
  revisionDate?: string
}

/** One decrypted DSH item, keyed by its identity in the snapshot. */
export type Entry = RefEntry | CredentialEntry | RecordEntry

/** What `parseIdentity` yields: the kind and key a snapshot identity encodes. */
export type ParsedIdentity =
  | { type: 'ref'; ref: string }
  | { type: 'credential'; key: string }
  | { type: 'record'; key: string }

const FIELD_NS = 'dsh-ns'
const FIELD_ID = 'dsh-id'
const FIELD_KIND = 'dsh-kind'
const FIELD_PAYLOAD = 'dsh-payload'
const REF_PREFIX = 'ref:'
const RECORD_PREFIX = 'record:'
const CREDENTIAL_PREFIX = 'credential:'

function corrupt() {
  return new VaultwardenError(ERROR_CODES.CORRUPT_ITEM)
}

function invalidValue(message: any) {
  return new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message })
}

export function identityForRef(ref: any) {
  return `${REF_PREFIX}${ref}`
}

export function identityForRecord(key: any) {
  return `${RECORD_PREFIX}${key}`
}

export function identityForCredential(key: any) {
  return `${CREDENTIAL_PREFIX}${key}`
}

export function parseIdentity(identity: any): ParsedIdentity | undefined {
  if (typeof identity !== 'string') return undefined
  if (identity.startsWith(REF_PREFIX)) {
    const ref = identity.slice(REF_PREFIX.length)
    return isCredentialRefName(ref) ? { type: 'ref', ref } : undefined
  }
  if (identity.startsWith(RECORD_PREFIX)) {
    const key = identity.slice(RECORD_PREFIX.length)
    return isCredentialKey(key) ? { type: 'record', key } : undefined
  }
  if (identity.startsWith(CREDENTIAL_PREFIX)) {
    const key = identity.slice(CREDENTIAL_PREFIX.length)
    return isCredentialName(key) ? { type: 'credential', key } : undefined
  }
  return undefined
}

export function encodeFolderName(name: any, userKey: any) {
  if (typeof name !== 'string' || name.length === 0) throw invalidValue('folder name must be a non-empty string')
  return encryptString(name, userKey)
}

export function decodeFolderName(folder: any, userKey: any) {
  if (folder === null || typeof folder !== 'object' || typeof folder.name !== 'string') throw corrupt()
  return decryptString(folder.name, userKey)
}

function itemKeyFor(cipher: any, userKey: any) {
  if (typeof cipher.key === 'string' && cipher.key.length > 0) {
    return { key: unwrapItemKey(cipher.key, userKey), wrapped: true }
  }
  return { key: userKey, wrapped: false }
}

function fieldNameMap(cipher: any, itemKey: any) {
  const fields = Array.isArray(cipher.fields) ? cipher.fields : []
  const map = new Map()
  for (const field of fields) {
    if (field === null || typeof field !== 'object' || typeof field.name !== 'string') continue
    let name
    try {
      name = decryptString(field.name, itemKey)
    } catch {
      // Unrelated custom fields may use shapes this provider does not own.
      continue
    }
    if (map.has(name)) throw corrupt()
    map.set(name, field)
  }
  return map
}

function readMarker(map: any, fieldName: any, itemKey: any) {
  const field = map.get(fieldName)
  if (field === undefined) return undefined
  if (typeof field.value !== 'string') throw corrupt()
  return decryptString(field.value, itemKey)
}

/**
 * Decode one Vaultwarden cipher into a DSH entry. Returns null for items that
 * do not carry this provider's namespace marker. Marked-but-malformed items
 * throw CORRUPT_ITEM / UNSUPPORTED_ENCRYPTION.
 */
export function decodeDshCipher(cipher: any, userKey: any): RefEntry | RecordEntry | null {
  if (cipher === null || typeof cipher !== 'object') return null
  const item = itemKeyFor(cipher, userKey)
  try {
    const fields = fieldNameMap(cipher, item.key)
    const ns = readMarker(fields, FIELD_NS, item.key)
    if (ns === undefined || ns !== NAMESPACE) return null
    const id = readMarker(fields, FIELD_ID, item.key)
    if (typeof id !== 'string' || id.length === 0) throw corrupt()
    const itemId = typeof cipher.id === 'string' ? cipher.id : undefined
    const revisionDate = typeof cipher.revisionDate === 'string' ? cipher.revisionDate : undefined

    if (id.startsWith(REF_PREFIX)) {
      const ref = id.slice(REF_PREFIX.length)
      if (!isCredentialRefName(ref)) throw corrupt()
      if (cipher.type !== 1) throw corrupt()
      const login = cipher.login
      if (login === null || typeof login !== 'object' || typeof login.password !== 'string') throw corrupt()
      const value = decryptString(login.password, item.key)
      if (value.length === 0) throw corrupt()
      return {
        identity: id,
        type: 'ref',
        ref,
        value,
        itemId,
        revisionDate,
      }
    }

    if (id.startsWith(RECORD_PREFIX)) {
      const key = id.slice(RECORD_PREFIX.length)
      if (!isCredentialKey(key)) throw corrupt()
      if (cipher.type !== 2) throw corrupt()
      const kind = readMarker(fields, FIELD_KIND, item.key)
      const payload = readMarker(fields, FIELD_PAYLOAD, item.key)
      if (typeof kind !== 'string' || typeof payload !== 'string') throw corrupt()
      let parsed
      try {
        parsed = JSON.parse(payload)
      } catch {
        throw corrupt()
      }
      const record = normalizeRecord(key, parsed)
      if (record.kind !== kind) throw corrupt()
      return {
        identity: id,
        type: 'record',
        key,
        kind: record.kind,
        record,
        itemId,
        revisionDate,
      }
    }
    throw corrupt()
  } finally {
    if (item.wrapped) item.key.fill(0)
  }
}

/**
 * Decode a user credential from the `Agent Credentials` folder. Returns null
 * for items that are not Secure Notes with a text `value` field. A malformed
 * item that looks like a credential (wrong field type, undecryptable field,
 * invalid key name) throws CORRUPT_ITEM instead of being guessed.
 */
export function decodeCredentialCipher(cipher: any, userKey: any): CredentialEntry | null {
  if (cipher === null || typeof cipher !== 'object') return null
  if (cipher.type !== 2) return null
  const item = itemKeyFor(cipher, userKey)
  try {
    const fields = fieldNameMap(cipher, item.key)
    const valueField = fields.get('value')
    if (valueField === undefined) return null
    if (valueField.type !== 0 && valueField.type !== undefined) throw corrupt()
    if (typeof valueField.value !== 'string') throw corrupt()
    const value = decryptString(valueField.value, item.key)
    let description = ''
    const descriptionField = fields.get('description')
    if (descriptionField !== undefined) {
      if (descriptionField.type !== 0 && descriptionField.type !== undefined) throw corrupt()
      if (typeof descriptionField.value !== 'string') throw corrupt()
      description = decryptString(descriptionField.value, item.key)
    }
    if (typeof cipher.name !== 'string' || cipher.name.length === 0) throw corrupt()
    const key = decryptString(cipher.name, item.key)
    if (!isCredentialName(key)) throw corrupt()
    return {
      identity: identityForCredential(key),
      type: 'credential',
      key,
      value,
      description,
      itemId: typeof cipher.id === 'string' ? cipher.id : undefined,
      revisionDate: typeof cipher.revisionDate === 'string' ? cipher.revisionDate : undefined,
    }
  } finally {
    if (item.wrapped) item.key.fill(0)
  }
}

function hiddenField(name: any, value: any, itemKey: any) {
  return {
    name: encryptString(name, itemKey),
    value: encryptString(value, itemKey),
    type: 1,
  }
}

function textField(name: any, value: any, itemKey: any) {
  return {
    name: encryptString(name, itemKey),
    value: encryptString(value, itemKey),
    type: 0,
  }
}

function buildCommon({ type, name, fields, extra, folderId, encryptedFor, itemKey, userKey }: any) {
  const body = {
    type,
    name: encryptString(name, itemKey),
    notes: null,
    key: encryptBytes(itemKey, userKey),
    fields,
    favorite: false,
    reprompt: 0,
    ...extra,
  }
  if (typeof folderId === 'string' && folderId.length > 0) body.folderId = folderId
  if (typeof encryptedFor === 'string' && encryptedFor.length > 0) body.encryptedFor = encryptedFor
  return body
}

/**
 * Build the current Vaultwarden Secure Note for a page/user credential.
 * The item name is the key; `value` and `description` are plain text fields
 * (still encrypted client-side). No `dsh-*` marker is added.
 */
export function encodeCredentialItem({ key, value, description = '', userKey, folderId, encryptedFor }: any) {
  assertCredentialName(key)
  assertCredentialValue(value)
  const normalizedDescription = normalizeCredentialDescription(description)
  const itemKey = generateItemKey()
  try {
    return buildCommon({
      type: 2,
      name: key,
      fields: [
        textField('value', value, itemKey),
        textField('description', normalizedDescription, itemKey),
      ],
      extra: { secureNote: { type: 0 } },
      folderId,
      encryptedFor,
      itemKey,
      userKey,
    })
  } finally {
    itemKey.fill(0)
  }
}

/** Build the legacy Vaultwarden Login cipher for a DSH reference (migration source). */
export function encodeRefItem({ ref, value, userKey, folderId, encryptedFor }: any) {
  assertRefName(ref)
  if (typeof value !== 'string' || value.length === 0) {
    throw invalidValue(`empty value cannot be stored for ${ref}`)
  }
  const itemKey = generateItemKey()
  try {
    const fields = [
      hiddenField(FIELD_ID, identityForRef(ref), itemKey),
      hiddenField(FIELD_NS, NAMESPACE, itemKey),
    ]
    return buildCommon({
      type: 1,
      name: `DSH ref: ${ref}`,
      fields,
      extra: {
        login: {
          username: null,
          password: encryptString(value, itemKey),
          uris: [],
          totp: null,
        },
      },
      folderId,
      encryptedFor,
      itemKey,
      userKey,
    })
  } finally {
    itemKey.fill(0)
  }
}

/** Build a Vaultwarden Secure Note cipher for a DSH record. */
export function encodeRecordItem({ key, record, userKey, folderId, encryptedFor }: any) {
  assertCredentialKey(key)
  const normalized = normalizeRecord(key, record)
  const payload = JSON.stringify(normalized)
  // Prove the payload survives the JSON round trip before encrypting it.
  JSON.parse(payload)
  const itemKey = generateItemKey()
  try {
    const fields = [
      hiddenField(FIELD_ID, identityForRecord(key), itemKey),
      hiddenField(FIELD_NS, NAMESPACE, itemKey),
      hiddenField(FIELD_KIND, normalized.kind, itemKey),
      hiddenField(FIELD_PAYLOAD, payload, itemKey),
    ]
    return buildCommon({
      type: 2,
      name: `DSH record: ${key}`,
      fields,
      extra: { secureNote: { type: 0 } },
      folderId,
      encryptedFor,
      itemKey,
      userKey,
    })
  } finally {
    itemKey.fill(0)
  }
}

export function cloneDecodedEntry(entry: any) {
  if (entry.type === 'record') return { ...entry, record: cloneRecord(entry.record) }
  return { ...entry }
}
