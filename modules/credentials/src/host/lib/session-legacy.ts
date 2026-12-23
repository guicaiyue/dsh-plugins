/**
 * VaultSession 的「legacy」方法组（旧包 lib/session.js 原样拆出，见 session.ts 末尾的原型装配）。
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

export const legacyMethods: Record<string, any> = {
  async _maybeImportLegacy(this: any) {
    await this.policy.ready()
    const state = this.policy.getState()
    if (state.legacyImported === true || state.readOnly === true) return
    if (this._disposed) return
    let exists
    try {
      exists = await this.legacy.exists()
    } catch {
      return
    }
    if (!exists) return
    let document
    try {
      document = await this.legacy.read()
    } catch (error) {
      this._warn(`legacy import skipped: ${asVaultwardenError(error).code}`)
      return
    }
    if (!document.exists) return
    if (Array.isArray(document.ignoredKeys) && document.ignoredKeys.length > 0) {
      this._warn(`legacy file has ${document.ignoredKeys.length} ignored top-level keys`)
    }
    let imported = 0
    let skipped = 0
    try {
      for (const [ref, value] of document.refs) {
        const identity = this.codec.identityForCredential(ref)
        // A value already present in the vault (new credential or a not-yet-
        // migrated legacy Login ref) always wins over the old local file.
        if (this._snapshot.has(identity) || this._snapshot.has(this.codec.identityForRef(ref))) {
          skipped += 1
          continue
        }
        await this.policy.withIdentityLock(identity, () =>
          this._writeWithConflictRetries(identity, async (existing: any) => {
            if (existing) return { kind: 'noop' }
            return {
              kind: 'upsert',
              mode: 'create',
              build: (folderId: any) => this.codec.encodeCredentialItem({
                key: ref,
                value,
                description: '',
                userKey: this._userKey,
                folderId,
                encryptedFor: this._userId,
              }),
            }
          }, { folderName: CREDENTIAL_FOLDER_NAME }),
        )
        imported += 1
      }
      for (const [key, record] of document.records) {
        const identity = this.codec.identityForRecord(key)
        if (this._snapshot.has(identity)) {
          skipped += 1
          continue
        }
        await this.policy.withIdentityLock(identity, () =>
          this._writeWithConflictRetries(identity, async (existing: any) => {
            if (existing) return { kind: 'noop' }
            return {
              kind: 'upsert',
              mode: 'create',
              build: (folderId: any) => this.codec.encodeRecordItem({
                key,
                record,
                userKey: this._userKey,
                folderId,
                encryptedFor: this._userId,
              }),
            }
          }),
        )
        imported += 1
      }
    } catch (error) {
      const err = asVaultwardenError(error)
      if (err.code === ERROR_CODES.READ_ONLY) {
        this._warn('legacy import skipped: provider is read-only')
        return
      }
      this._warn(`legacy import incomplete: ${err.code}`)
      // Fail readiness so the next ensureReady retries; partial items stay in
      // the snapshot and are skipped by identity on the retry.
      throw err
    }
    for (const ref of document.refs.keys()) {
      if (!this._snapshot.has(this.codec.identityForCredential(ref))
        && !this._snapshot.has(this.codec.identityForRef(ref))) {
        this._warn('legacy import did not produce the expected snapshot entries')
        return
      }
    }
    for (const key of document.records.keys()) {
      if (!this._snapshot.has(this.codec.identityForRecord(key))) {
        this._warn('legacy import did not produce the expected snapshot entries')
        return
      }
    }
    try {
      await this.policy.setLegacyImported(true, new Date(this.now()).toISOString())
      this._warn(`legacy import completed: ${imported} imported, ${skipped} already present`)
    } catch {
      this._warn('legacy import marker could not be persisted')
    }
  },

  async tryImportLegacy(this: any) {
    await this.policy.ready()
    const state = this.policy.getState()
    if (state.readOnly === true || this._state !== 'ready' || this._disposed) return
    try {
      await this._maybeImportLegacy()
    } catch (error) {
      this._warn(`legacy import failed: ${asVaultwardenError(error).code}`)
    }
  },

  async _migrateOneOldRef(this: any, entry: any) {
    const ref = entry.ref
    const credentialIdentity = this.codec.identityForCredential(ref)
    const refIdentity = this.codec.identityForRef(ref)
    return this.policy.withIdentityLock(credentialIdentity, () =>
      this.policy.withIdentityLock(refIdentity, async () => {
        // Re-read the old Login under its lock so a concurrent unset/migration
        // cannot leave us creating a credential from a deleted item.
        const current = await this._reconcileIdentityFresh(refIdentity)
        if (!current || current.type !== 'ref') return false
        await this._writeWithConflictRetries(credentialIdentity, async (existing: any) => {
        // A target already present wins; do not overwrite its value/description.
        if (existing) return { kind: 'noop' }
          return {
            kind: 'upsert',
            mode: 'create',
            build: (folderId: any) => this.codec.encodeCredentialItem({
              key: ref,
              value: current.value,
              description: '',
              userKey: this._userKey,
              folderId,
              encryptedFor: this._userId,
            }),
          }
        }, { folderName: CREDENTIAL_FOLDER_NAME })
        // The credential write may have triggered a fresh sync; make sure the
        // old Login is still the one we read and only then soft-delete it.
        const stillOld = await this._reconcileIdentityFresh(refIdentity)
        if (!stillOld || stillOld.type !== 'ref' || stillOld.value !== current.value) return true
        // Only after the new Secure Note is committed may the old Login go.
        await this._writeWithConflictRetries(refIdentity, async (existing: any) => (
          existing ? { kind: 'delete' } : { kind: 'noop' }
        ), { folderName: FOLDER_NAME })
        return true
      }),
    )
  },

  async _maybeMigrateOldRefs(this: any) {
    await this.policy.ready()
    const state = this.policy.getState()
    if (state.readOnly === true) return
    if (this._disposed) return
    const oldRefs = [...this._snapshot.values()].filter(entry => entry.type === 'ref')
    if (oldRefs.length === 0) {
      if (state.credentialFormatVersion < 1) {
        try { await this.policy.setCredentialFormatVersion(1) } catch {
          this._warn('credential format marker could not be persisted')
        }
      }
      return
    }
    let migrated = 0
    try {
      for (const entry of oldRefs) {
        if (await this._migrateOneOldRef(entry)) migrated += 1
      }
    } catch (error) {
      const err = asVaultwardenError(error)
      if (err.code === ERROR_CODES.READ_ONLY) {
        this._warn('credential format migration skipped: provider is read-only')
        return
      }
      this._warn(`credential format migration incomplete: ${err.code}`)
      // Keep the provider ready and retry on the next refresh/poll. Old Login
      // items remain intact, so no value is lost.
      return
    }
    try {
      await this.policy.setCredentialFormatVersion(1)
      this._warn(`credential format migration completed: ${migrated} refs migrated`)
    } catch {
      this._warn('credential format marker could not be persisted')
    }
  },

  async tryMigrateOldRefs(this: any) {
    await this.policy.ready()
    const state = this.policy.getState()
    if (state.readOnly === true || this._state !== 'ready' || this._disposed) return
    try {
      await this._maybeMigrateOldRefs()
    } catch (error) {
      this._warn(`credential format migration failed: ${asVaultwardenError(error).code}`)
    }
  },

  async status(this: any) {
    await this.policy.ready()
    const policyState = this.policy.getState()
    let legacyAvailable = false
    try {
      legacyAvailable = await this.legacy.exists()
    } catch {}
    let refs = 0
    let credentials = 0
    let records = 0
    for (const entry of this._snapshot.values()) {
      if (entry.type === 'credential') {
        credentials += 1
        if (isCredentialRefName(entry.key)) refs += 1
      } else if (entry.type === 'ref') refs += 1
      else if (entry.type === 'record') records += 1
    }
    return {
      state: this.state,
      configured: this.config.configured,
      serverUrl: this.config.serverUrl,
      account: this.config.account,
      writable: this.state === 'ready' && policyState.readOnly !== true,
      readOnly: policyState.readOnly === true,
      lastSyncAt: this._lastSyncAtMs === null ? null : new Date(this._lastSyncAtMs).toISOString(),
      lastError: this._lastError === null ? null : { code: this._lastError.code, message: this._lastError.message },
      counts: { refs, credentials, records },
      credentialFormatVersion: policyState.credentialFormatVersion,
      legacy: {
        available: legacyAvailable,
        imported: policyState.legacyImported === true,
        importedAt: policyState.legacyImportAt,
      },
    }
  }

}
