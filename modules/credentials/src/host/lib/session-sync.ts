/**
 * VaultSession 的「sync」方法组（旧包 lib/session.js 原样拆出，见 session.ts 末尾的原型装配）。
 * 方法体逐字保留；`this` 就是 VaultSession 实例。
 */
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
import {
  READY_TIMEOUT_MS, SYNC_INTERVAL_MS, TOKEN_REFRESH_SKEW_MS, MAX_CONFLICT_RETRIES,
  BACKOFF_BASE_MS, BACKOFF_MAX_MS, revisionMs, sameEntry, internal, invalidValue,
} from './session-shared.ts'

export const syncMethods: Record<string, any> = {
  async _syncOnce(this: any, { emitChanges = false }: any = {}) {
    if (this._syncInflight) return this._syncInflight
    const startEpoch = this._mutationEpoch
    const p = (async () => {
      const remote = await this._fetchRemote()
      this._applyRemote(remote, { startEpoch, emitChanges })
      this._lastSyncAtMs = this.now()
    })()
    this._syncInflight = p
    const clear = () => { if (this._syncInflight === p) this._syncInflight = null }
    p.then(clear, clear)
    return p
  },

  async _syncFresh(this: any) {
    if (this._syncInflight) await this._settle(this._syncInflight)
    return this._syncOnce({ emitChanges: this._state === 'ready' })
  },

  async _fetchRemote(this: any) {
    const data = await this._withAuth((token: any) => this.client.sync({ token }))
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
    }
    let userId = data.profile !== null && typeof data.profile === 'object' && typeof data.profile.id === 'string'
      ? data.profile.id
      : null
    if (userId === null || userId.length === 0) {
      const profile = await this._withAuth((token: any) => this.client.profile({ token }))
      if (profile === null || typeof profile !== 'object' || typeof profile.id !== 'string' || profile.id.length === 0) {
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
      }
      userId = profile.id
    }
    const userKey = this._userKey
    if (!Buffer.isBuffer(userKey)) throw new VaultwardenError(ERROR_CODES.AUTH_FAILED)

    const folders = Array.isArray(data.folders) ? data.folders : []
    const ciphers = Array.isArray(data.ciphers) ? data.ciphers : []
    const folderIdsByName = new Map()
    for (const folder of folders) {
      if (folder === null || typeof folder !== 'object') continue
      if (typeof folder.id !== 'string' || typeof folder.name !== 'string') continue
      let name
      try {
        name = this.codec.decodeFolderName(folder, userKey)
      } catch (error) {
        throw asVaultwardenError(error)
      }
      if (name !== FOLDER_NAME && name !== CREDENTIAL_FOLDER_NAME) continue
      const ids = folderIdsByName.get(name) ?? []
      ids.push(folder.id)
      folderIdsByName.set(name, ids)
    }
    const folderIds = new Map()
    for (const [name, ids] of folderIdsByName) {
      ids.sort()
      if (ids.length > 1) this._warn(`multiple ${name} folders found; using the first`)
      folderIds.set(name, ids[0])
    }

    const entries = new Map()
    const addEntries = (folderId: any, decode: any, label: any) => {
      if (folderId === null || folderId === undefined) return
      for (const cipher of ciphers) {
        if (cipher === null || typeof cipher !== 'object') continue
        if (cipher.folderId !== folderId) continue
        if (typeof cipher.deletedDate === 'string' && cipher.deletedDate.length > 0) continue
        let entry
        try {
          entry = decode(cipher)
        } catch (error) {
          throw asVaultwardenError(error)
        }
        if (entry === null) continue
        if (entries.has(entry.identity)) {
          const ids = [entries.get(entry.identity).itemId, entry.itemId].filter(value => typeof value === 'string').join(', ')
          throw new VaultwardenError(ERROR_CODES.DUPLICATE_ITEM, {
            message: `duplicate ${label}: ${ids || 'unknown ids'}`,
          })
        }
        entries.set(entry.identity, entry)
      }
    }
    addEntries(folderIds.get(FOLDER_NAME), (cipher: any) => this.codec.decodeDshCipher(cipher, userKey), 'DSH items')
    addEntries(folderIds.get(CREDENTIAL_FOLDER_NAME), (cipher: any) => this.codec.decodeCredentialCipher(cipher, userKey), 'user credentials')
    return { userId, folderIds, entries }
  },

  getRef(this: any, ref: any) {
    // New user credentials win; the legacy Login ref is the pre-migration
    // fallback. Empty values count as absent for the DSH seam.
    const credential = this._snapshot.get(this.codec.identityForCredential(ref))
    if (credential && credential.type === 'credential' && credential.value.length > 0) return credential.value
    const entry = this._snapshot.get(this.codec.identityForRef(ref))
    return entry && entry.type === 'ref' && entry.value.length > 0 ? entry.value : undefined
  },

  getCredentialEntry(this: any, key: any) {
    const entry = this._snapshot.get(this.codec.identityForCredential(key))
    return entry && entry.type === 'credential' ? { ...entry } : undefined
  },

  listCredentialEntries(this: any) {
    const entries = []
    for (const entry of this._snapshot.values()) {
      if (entry.type === 'credential') {
        entries.push({
          key: entry.key,
          value: entry.value,
          description: entry.description,
          updatedAt: typeof entry.revisionDate === 'string' && entry.revisionDate.length > 0 ? entry.revisionDate : undefined,
        })
      }
    }
    entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    return entries
  },

  listLegacyRefEntries(this: any) {
    const entries = []
    for (const entry of this._snapshot.values()) {
      if (entry.type === 'ref') {
        entries.push({
          key: entry.ref,
          value: entry.value,
          description: '',
          updatedAt: typeof entry.revisionDate === 'string' && entry.revisionDate.length > 0 ? entry.revisionDate : undefined,
        })
      }
    }
    entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    return entries
  },

  getRecord(this: any, key: any) {
    const entry = this._snapshot.get(this.codec.identityForRecord(key))
    return entry && entry.type === 'record' ? cloneRecord(entry.record) : undefined
  },

  getRecordEntry(this: any, key: any) {
    const entry = this._snapshot.get(this.codec.identityForRecord(key))
    if (!entry || entry.type !== 'record') return undefined
    return {
      key: entry.key,
      kind: entry.kind,
      record: cloneRecord(entry.record),
      updatedAt: typeof entry.revisionDate === 'string' && entry.revisionDate.length > 0 ? entry.revisionDate : undefined,
    }
  },

  listRecordEntries(this: any) {
    const entries = []
    for (const entry of this._snapshot.values()) {
      if (entry.type === 'record') {
        entries.push({
          key: entry.key,
          kind: entry.kind,
          updatedAt: typeof entry.revisionDate === 'string' && entry.revisionDate.length > 0 ? entry.revisionDate : undefined,
        })
      }
    }
    entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    return entries
  },

  hasIdentity(this: any, identity: any) {
    return this._snapshot.has(identity)
  }

}
