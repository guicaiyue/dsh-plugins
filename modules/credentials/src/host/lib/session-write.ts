/**
 * VaultSession 的「write」方法组（旧包 lib/session.js 原样拆出，见 session.ts 末尾的原型装配）。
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

export const writeMethods: Record<string, any> = {
  async _reconcileIdentityFresh(this: any, identity: any) {
    const folderName = this._folderNameForIdentity(identity)
    const cur = this._snapshot.get(identity)
    if (cur && typeof cur.itemId === 'string' && cur.itemId.length > 0) {
      let cipher
      let missing = false
      try {
        cipher = await this._withAuth((token: any) => this.client.getCipher({ token, id: cur.itemId }))
      } catch (error) {
        const err = asVaultwardenError(error)
        if (err.status === 404) missing = true
        else throw err
      }
      if (!missing) {
        const entry = cipher === null || cipher === undefined ? null : this._entryFromCipher(cipher, folderName)
        if (entry !== null && entry !== undefined && entry.identity === identity) {
          this._updateSnapshotEntry(entry)
          return entry
        }
        this._commitDeleted(identity)
      } else {
        this._commitDeleted(identity)
      }
    }
    await this._syncFresh()
    return this._snapshot.get(identity)
  },

  async _ensureFolder(this: any, folderName = FOLDER_NAME) {
    const known = this._folderIds.get(folderName)
    if (typeof known === 'string' && known.length > 0) return known
    // Serialize first-folder creation across identities and processes: a
    // second writer must re-read the vault after the holder created the
    // folder instead of creating a duplicate folder.
    return this.policy.withIdentityLock(`folder:${folderName}`, async () => {
      const current = this._folderIds.get(folderName)
      if (typeof current === 'string' && current.length > 0) return current
      await this._syncFresh()
      const afterSync = this._folderIds.get(folderName)
      if (typeof afterSync === 'string' && afterSync.length > 0) return afterSync
      const userKey = this._userKey
      if (!Buffer.isBuffer(userKey)) throw new VaultwardenError(ERROR_CODES.AUTH_FAILED)
      const name = this.codec.encodeFolderName(folderName, userKey)
      const response = await this._withAuth((token: any) => this.client.createFolder({ token, folder: { name } }))
      if (response === null || typeof response !== 'object' || typeof response.id !== 'string' || response.id.length === 0) {
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
      }
      this._folderIds.set(folderName, response.id)
      return response.id
    })
  },

  async _writeWithConflictRetries(this: any, identity: any, prepare: any, { folderName = FOLDER_NAME }: any = {}) {
    let retry = 0
    for (;;) {
      const existing = await this._reconcileIdentityFresh(identity)
      const plan = await prepare(existing)
      if (plan.kind === 'noop') {
        return { changed: false, existing, result: plan.result }
      }
      this._assertWritable()
      this._assertNotDisposed()
      try {
        if (plan.kind === 'delete') {
          if (!existing || typeof existing.itemId !== 'string' || existing.itemId.length === 0) {
            return { changed: false, existing }
          }
          await this._withAuth((token: any) => this.client.trashCipher({ token, id: existing.itemId }))
          this._commitDeleted(identity)
          return { changed: true, existing }
        }
        if (typeof this._userId !== 'string' || this._userId.length === 0) {
          throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID, { message: 'Vaultwarden user id is unavailable' })
        }
        const folderId = await this._ensureFolder(folderName)
        const body = plan.build(folderId)
        let response
        if (plan.mode === 'update') {
          if (!existing || typeof existing.itemId !== 'string' || existing.itemId.length === 0) {
            throw new VaultwardenError(ERROR_CODES.INTERNAL, { message: 'missing Vaultwarden item id for update' })
          }
          if (typeof existing.revisionDate !== 'string' || existing.revisionDate.length === 0) {
            throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID, { message: 'missing Vaultwarden item revision for update' })
          }
          body.lastKnownRevisionDate = existing.revisionDate
          response = await this._withAuth((token: any) => this.client.updateCipher({ token, id: existing.itemId, cipher: body }))
        } else {
          response = await this._withAuth((token: any) => this.client.createCipher({ token, cipher: body }))
        }
        const entry = this._entryFromCipher(response, folderName)
        if (entry === null || entry === undefined || entry.identity !== identity) {
          throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID, { message: 'Vaultwarden response did not return the written item' })
        }
        this._commitEntry(identity, entry)
        return { changed: true, entry, result: plan.result ?? entry }
      } catch (error) {
        const err = asVaultwardenError(error)
        if (err.code === ERROR_CODES.CONFLICT && retry < MAX_CONFLICT_RETRIES) {
          retry += 1
          continue
        }
        throw err
      }
    }
  },

  async setRef(this: any, ref: any, value: any) {
    assertRefName(ref)
    assertCredentialValue(value)
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    const identity = this.codec.identityForCredential(ref)
    return this.policy.withIdentityLock(identity, () =>
      this._writeWithConflictRetries(identity, async (existing: any) => ({
        kind: 'upsert',
        mode: existing ? 'update' : 'create',
        build: (folderId: any) => this.codec.encodeCredentialItem({
          key: ref,
          value,
          description: existing && existing.type === 'credential' ? existing.description : '',
          userKey: this._userKey,
          folderId,
          encryptedFor: this._userId,
        }),
      }), { folderName: CREDENTIAL_FOLDER_NAME }),
    )
  },

  async unsetRef(this: any, ref: any) {
    assertRefName(ref)
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    let changed = false
    const credentialIdentity = this.codec.identityForCredential(ref)
    await this.policy.withIdentityLock(credentialIdentity, async () => {
      const result = await this._writeWithConflictRetries(credentialIdentity, async (existing: any) => (
        existing ? { kind: 'delete' } : { kind: 'noop' }
      ), { folderName: CREDENTIAL_FOLDER_NAME })
      if (result.changed) changed = true
    })
    const refIdentity = this.codec.identityForRef(ref)
    await this.policy.withIdentityLock(refIdentity, async () => {
      const result = await this._writeWithConflictRetries(refIdentity, async (existing: any) => (
        existing ? { kind: 'delete' } : { kind: 'noop' }
      ), { folderName: FOLDER_NAME })
      if (result.changed) changed = true
    })
    return changed
  },

  async createCredential(this: any, { key, value, description = '' }: any) {
    assertCredentialName(key)
    assertCredentialValue(value)
    if (typeof description !== 'string') throw invalidValue('credential description must be a string')
    const normalizedDescription = normalizeCredentialDescription(description)
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    const identity = this.codec.identityForCredential(key)
    const result = await this.policy.withIdentityLock(identity, () =>
      this._writeWithConflictRetries(identity, async (existing: any) => {
        if (existing) {
          throw new VaultwardenError(ERROR_CODES.CREDENTIAL_EXISTS, { message: 'credential already exists' })
        }
        if (isCredentialRefName(key)) {
          const oldRef = await this._reconcileIdentityFresh(this.codec.identityForRef(key))
          if (oldRef) {
            throw new VaultwardenError(ERROR_CODES.CREDENTIAL_EXISTS, { message: 'credential already exists' })
          }
        }
        return {
          kind: 'upsert',
          mode: 'create',
          build: (folderId: any) => this.codec.encodeCredentialItem({
            key,
            value,
            description: normalizedDescription,
            userKey: this._userKey,
            folderId,
            encryptedFor: this._userId,
          }),
        }
      }, { folderName: CREDENTIAL_FOLDER_NAME }),
    )
    return result.entry
  },

  async updateCredential(this: any, key: any, patch: any = {}) {
    assertCredentialName(key)
    if (patch.value !== undefined) assertCredentialValue(patch.value)
    if (patch.description !== undefined) {
      if (typeof patch.description !== 'string') throw invalidValue('credential description must be a string')
      normalizeCredentialDescription(patch.description)
    }
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    const identity = this.codec.identityForCredential(key)
    const result = await this.policy.withIdentityLock(identity, () =>
      this._writeWithConflictRetries(identity, async (existing: any) => {
        let current = existing && existing.type === 'credential' ? existing : undefined
        let legacy = false
        if (current === undefined && isCredentialRefName(key)) {
          const oldRef = await this._reconcileIdentityFresh(this.codec.identityForRef(key))
          if (oldRef) {
            current = { type: 'ref', ref: key, value: oldRef.value, description: '' }
            legacy = true
          }
        }
        if (current === undefined) {
          throw new VaultwardenError(ERROR_CODES.CREDENTIAL_NOT_FOUND, { message: 'credential not found' })
        }
        const nextValue = patch.value === undefined ? current.value : patch.value
        const nextDescription = patch.description === undefined ? current.description : patch.description
        if (!legacy && nextValue === current.value && nextDescription === current.description) {
          return { kind: 'noop', result: current }
        }
        return {
          kind: 'upsert',
          mode: legacy ? 'create' : 'update',
          build: (folderId: any) => this.codec.encodeCredentialItem({
            key,
            value: nextValue,
            description: nextDescription,
            userKey: this._userKey,
            folderId,
            encryptedFor: this._userId,
          }),
        }
      }, { folderName: CREDENTIAL_FOLDER_NAME }),
    )
    return { entry: result.result, changed: result.changed }
  },

  async deleteCredential(this: any, key: any) {
    assertCredentialName(key)
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    let changed = false
    const credentialIdentity = this.codec.identityForCredential(key)
    await this.policy.withIdentityLock(credentialIdentity, async () => {
      const result = await this._writeWithConflictRetries(credentialIdentity, async (existing: any) => (
        existing ? { kind: 'delete' } : { kind: 'noop' }
      ), { folderName: CREDENTIAL_FOLDER_NAME })
      if (result.changed) changed = true
    })
    if (isCredentialRefName(key)) {
      const refIdentity = this.codec.identityForRef(key)
      await this.policy.withIdentityLock(refIdentity, async () => {
        const result = await this._writeWithConflictRetries(refIdentity, async (existing: any) => (
          existing ? { kind: 'delete' } : { kind: 'noop' }
        ), { folderName: FOLDER_NAME })
        if (result.changed) changed = true
      })
    }
    if (!changed) {
      throw new VaultwardenError(ERROR_CODES.CREDENTIAL_NOT_FOUND, { message: 'credential not found' })
    }
    return true
  },

  async modifyRecord(this: any, key: any, mutate: any) {
    assertCredentialKey(key)
    if (typeof mutate !== 'function') throw invalidValue('record mutation must be a function')
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    const identity = this.codec.identityForRecord(key)
    const result = await this.policy.withIdentityLock(identity, () =>
      this._writeWithConflictRetries(identity, async (existing: any) => {
        const current = existing && existing.type === 'record' ? cloneRecord(existing.record) : undefined
        const next = await mutate(current)
        if (next === undefined) return { kind: 'noop', result: current }
        if (!isCredentialKey(key)) throw invalidValue('invalid credential record key')
        const record = normalizeRecord(key, next)
        JSON.parse(JSON.stringify(record))
        return {
          kind: 'upsert',
          mode: existing ? 'update' : 'create',
          build: (folderId: any) => this.codec.encodeRecordItem({
            key,
            record,
            userKey: this._userKey,
            folderId,
            encryptedFor: this._userId,
          }),
          result: record,
        }
      }),
    )
    return { record: result.result, changed: result.changed }
  },

  async deleteRecord(this: any, key: any) {
    assertCredentialKey(key)
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    const identity = this.codec.identityForRecord(key)
    return this.policy.withIdentityLock(identity, async () => {
      const result = await this._writeWithConflictRetries(identity, async (existing: any) => (
        existing ? { kind: 'delete' } : { kind: 'noop' }
      ))
      return result.changed
    })
  }

}
