/**
 * VaultSession 的「state」方法组（旧包 lib/session.js 原样拆出，见 session.ts 末尾的原型装配）。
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

export const stateMethods: Record<string, any> = {
  _refreshOrRelogin(this: any) {
    if (this._tokenInflight) return this._tokenInflight
    const p = (async () => {
      if (this._refreshToken) {
        try {
          const response = await this.client.tokenRefresh({ refreshToken: this._refreshToken })
          if (response === null || typeof response !== 'object' || typeof response.access_token !== 'string') {
            throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
          }
          this._accessToken = response.access_token
          if (typeof response.refresh_token === 'string' && response.refresh_token.length > 0) {
            this._refreshToken = response.refresh_token
          }
          const expiresIn = Number(response.expires_in)
          this._expiresAt = this.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 0)
          return
        } catch (error) {
          const err = asVaultwardenError(error)
          const authish = err.code === ERROR_CODES.AUTH_FAILED || err.status === 400 || err.status === 401 || err.status === 403
          if (!authish) throw err
          this._refreshToken = null
        }
      }
      await this._login()
    })()
    this._tokenInflight = p
    const clear = () => { if (this._tokenInflight === p) this._tokenInflight = null }
    p.then(clear, clear)
    return p
  },

  _applyRemote(this: any, remote: any, { startEpoch, emitChanges }: any) {
    const current = this._snapshot
    const remoteEntries = remote.entries
    const next = new Map()
    const changedRefs = new Set()
    const changedRecords = new Set()

    for (const [identity, remoteEntry] of remoteEntries) {
      const cur = current.get(identity)
      const localEpoch = this._lastMutation.get(identity) ?? -1
      if (cur === undefined) {
        // A local delete/write after this sync started wins over the stale view.
        if (localEpoch > startEpoch) continue
        next.set(identity, remoteEntry)
        if (emitChanges) this._markChanged(identity, changedRefs, changedRecords)
        continue
      }
      const remoteTime = revisionMs(remoteEntry.revisionDate)
      const curTime = revisionMs(cur.revisionDate)
      if (localEpoch > startEpoch && remoteTime <= curTime) {
        next.set(identity, cur)
        continue
      }
      if (remoteTime < curTime) {
        next.set(identity, cur)
        continue
      }
      next.set(identity, remoteEntry)
      if (emitChanges && !sameEntry(cur, remoteEntry)) {
        this._markChanged(identity, changedRefs, changedRecords)
      }
    }

    for (const [identity, cur] of current) {
      if (remoteEntries.has(identity)) continue
      const localEpoch = this._lastMutation.get(identity) ?? -1
      if (localEpoch > startEpoch) {
        next.set(identity, cur)
        continue
      }
      if (emitChanges) this._markChanged(identity, changedRefs, changedRecords)
    }

    this._snapshot = next
    this._folderIds = new Map(remote.folderIds)
    this._userId = remote.userId
    if (emitChanges) {
      for (const ref of changedRefs) {
        try { this.emitRef(ref) } catch {}
      }
      for (const key of changedRecords) {
        try { this.emitRecord(key) } catch {}
      }
    }
  },

  _markChanged(this: any, identity: any, refs: any, records: any) {
    const parsed = this.codec.parseIdentity(identity)
    if (parsed === undefined) return
    if (parsed.type === 'ref') refs.add(parsed.ref)
    else if (parsed.type === 'credential') {
      if (isCredentialRefName(parsed.key)) refs.add(parsed.key)
    }
    else records.add(parsed.key)
  },

  _folderNameForIdentity(this: any, identity: any) {
    const parsed = this.codec.parseIdentity(identity)
    return parsed !== undefined && parsed.type === 'credential' ? CREDENTIAL_FOLDER_NAME : FOLDER_NAME
  },

  _entryFromCipher(this: any, cipher: any, folderName = FOLDER_NAME) {
    if (cipher === null || typeof cipher !== 'object') {
      throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
    }
    if (typeof cipher.deletedDate === 'string' && cipher.deletedDate.length > 0) return null
    const folderId = this._folderIds.get(folderName)
    if (folderId === undefined || cipher.folderId !== folderId) return null
    const userKey = this._userKey
    if (!Buffer.isBuffer(userKey)) throw new VaultwardenError(ERROR_CODES.AUTH_FAILED)
    try {
      return folderName === CREDENTIAL_FOLDER_NAME
        ? this.codec.decodeCredentialCipher(cipher, userKey)
        : this.codec.decodeDshCipher(cipher, userKey)
    } catch (error) {
      throw asVaultwardenError(error)
    }
  },

  _commitEntry(this: any, identity: any, entry: any) {
    this._snapshot.set(identity, entry)
    this._mutationEpoch += 1
    this._lastMutation.set(identity, this._mutationEpoch)
  },

  _commitDeleted(this: any, identity: any) {
    this._snapshot.delete(identity)
    this._mutationEpoch += 1
    this._lastMutation.set(identity, this._mutationEpoch)
  },

  _updateSnapshotEntry(this: any, entry: any) {
    this._snapshot.set(entry.identity, entry)
  }

}
