/**
 * Vaultwarden credential session.
 *
 * Holds the login tokens, decrypted user key, DSH item snapshot, sync loop,
 * and write coordination. All plaintext and key material stays in memory.
 * `ensureReady()` is a single-flight promise: one caller's wait timeout does
 * not cancel the shared login/sync, failures back off, and the next attempt
 * is retried on demand. Sync results are merged with a revision + epoch guard
 * so a delayed response cannot roll back a committed write.
 */

import { FOLDER_NAME, deviceFor } from './config.js'
import {
  ERROR_CODES,
  VaultwardenError,
  asVaultwardenError,
} from './errors.js'
import {
  deriveMasterKey,
  deriveMasterPasswordHash,
  parsePreloginKdf,
  validateLoginKdf,
} from './crypto/kdf.js'
import { decryptUserKey } from './crypto/keys.js'
import * as codecModule from './item-codec.js'
import {
  assertCredentialKey,
  assertRefName,
  cloneRecord,
  isCredentialKey,
  isCredentialRefName,
  normalizeRecord,
  sameJsonValue,
} from './records.js'
import { maskCredential } from './mask.js'
import { resolveEnvFallback } from './fallbacks.js'

export const READY_TIMEOUT_MS = 15_000
export const SYNC_INTERVAL_MS = 60_000
export const TOKEN_REFRESH_SKEW_MS = 60_000
export const MAX_CONFLICT_RETRIES = 3
export const BACKOFF_BASE_MS = 1_000
export const BACKOFF_MAX_MS = 30_000

function revisionMs(revisionDate) {
  if (typeof revisionDate !== 'string') return Number.NEGATIVE_INFINITY
  const ms = Date.parse(revisionDate)
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY
}

function sameEntry(left, right) {
  if (!left || !right || left.type !== right.type || left.identity !== right.identity) return false
  if (left.type === 'ref') return left.value === right.value
  return left.kind === right.kind && sameJsonValue(left.record, right.record)
}

function internal(message) {
  return new VaultwardenError(ERROR_CODES.INTERNAL, { message })
}

function invalidValue(message) {
  return new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message })
}

export class VaultSession {
  constructor({
    config,
    client,
    policy,
    legacy,
    logger,
    now = () => Date.now(),
    emitRef = () => {},
    emitRecord = () => {},
    codec = codecModule,
    readyTimeoutMs = READY_TIMEOUT_MS,
    syncIntervalMs = SYNC_INTERVAL_MS,
  }) {
    this.config = config
    this.client = client
    this.policy = policy
    this.legacy = legacy
    this.codec = codec
    this.logger = logger ?? { warn() {} }
    this.now = now
    this.emitRef = emitRef
    this.emitRecord = emitRecord
    this.readyTimeoutMs = readyTimeoutMs
    this.syncIntervalMs = syncIntervalMs

    this._state = config.configured ? 'connecting' : 'unconfigured'
    this._inflight = null
    this._syncInflight = null
    this._tokenInflight = null
    this._lastFailure = null
    this._retryAfter = 0
    this._attempts = 0
    this._lastError = null

    this._accessToken = null
    this._refreshToken = null
    this._expiresAt = 0
    this._userKey = null
    this._retiredKeys = []
    this._userId = null
    this._folderId = null
    this._snapshot = new Map()
    this._lastSyncAtMs = null
    this._mutationEpoch = 0
    this._lastMutation = new Map()
    this._pollTimer = null
    this._disposed = false
  }

  get state() {
    return this.config.configured ? this._state : 'unconfigured'
  }

  _warn(message) {
    try {
      this.logger?.warn?.(`credentials-vaultwarden: ${message}`)
    } catch {}
  }

  _assertNotDisposed() {
    if (this._disposed) throw internal('credentials-vaultwarden provider is disposed')
  }

  _assertWritable() {
    if (this.policy.getState().readOnly) throw new VaultwardenError(ERROR_CODES.READ_ONLY)
  }

  // ------------------------------------------------------------------ lifecycle

  start() {
    this.ensureReady().catch(() => {})
  }

  async ensureReady({ timeoutMs = this.readyTimeoutMs } = {}) {
    if (!this.config.configured) throw new VaultwardenError(ERROR_CODES.UNCONFIGURED)
    await this.policy.ready()
    this._assertNotDisposed()
    if (this._state === 'ready') return
    if (this._inflight) return this._waitFor(this._inflight, timeoutMs)
    if (this._lastFailure && this.now() < this._retryAfter) throw this._lastFailure
    return this._waitFor(this._startInit(), timeoutMs)
  }

  _startInit() {
    this._state = 'connecting'
    this._lastFailure = null
    this._lastError = null
    const p = this._initialize()
    this._inflight = p
    const clear = () => { if (this._inflight === p) this._inflight = null }
    p.then(clear, clear)
    return p
  }

  _waitFor(promise, timeoutMs) {
    return new Promise((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new VaultwardenError(ERROR_CODES.TIMEOUT, { transient: true, message: 'timed out waiting for Vaultwarden to become ready' }))
      }, Math.max(0, timeoutMs))
      // The wait timer is cleared on settlement; keeping it ref'ed ensures a
      // process with no other handles still observes the timeout.
      promise.then(
        value => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(value)
        },
        error => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          reject(error)
        },
      )
    })
  }

  async _initialize() {
    this._assertNotDisposed()
    try {
      await this._login()
      await this._syncOnce({ emitChanges: false })
      await this._maybeImportLegacy()
      this._assertNotDisposed()
      this._state = 'ready'
      this._lastError = null
      this._lastFailure = null
      this._retryAfter = 0
      this._attempts = 0
      this._startPollTimer()
    } catch (error) {
      const err = asVaultwardenError(error)
      this._recordFailure(err)
      throw err
    }
  }

  _recordFailure(error, { countAttempt = true } = {}) {
    const err = asVaultwardenError(error)
    if (countAttempt) this._attempts += 1
    const exponent = Math.min(Math.max(this._attempts - 1, 0), 5)
    const backoff = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** exponent)
    this._lastFailure = err
    this._retryAfter = this.now() + backoff
    this._lastError = { code: err.code, message: err.message }
    this._state = err.transient ? 'degraded' : 'error'
  }

  async _settle(promise) {
    try { await promise } catch {}
  }

  async refresh() {
    await this.policy.ready()
    if (this._disposed) return this.status()
    this._retryAfter = 0
    this._lastFailure = null
    try {
      if (this._inflight) await this._settle(this._inflight)
      this._retryAfter = 0
      this._lastFailure = null
      if (this._state !== 'ready') {
        await this.ensureReady()
      } else {
        try {
          await this._syncOnce({ emitChanges: true })
          this._state = 'ready'
          this._lastError = null
          this._lastFailure = null
          this._retryAfter = 0
          this._attempts = 0
          this._startPollTimer()
        } catch (error) {
          this._recordFailure(asVaultwardenError(error))
        }
      }
    } catch {
      // _initialize already recorded the failure and state.
    }
    return this.status()
  }

  _startPollTimer() {
    if (this._pollTimer !== null || this.syncIntervalMs <= 0) return
    this._pollTimer = setInterval(() => {
      if (this._disposed) return
      this._pollSync().catch(() => {})
    }, this.syncIntervalMs)
    this._pollTimer.unref?.()
  }

  _stopPollTimer() {
    if (this._pollTimer !== null) {
      clearInterval(this._pollTimer)
      this._pollTimer = null
    }
  }

  async _pollSync() {
    try {
      await this._syncOnce({ emitChanges: true })
      this._state = 'ready'
      this._lastError = null
      this._lastFailure = null
      this._retryAfter = 0
      this._attempts = 0
    } catch (error) {
      this._recordFailure(asVaultwardenError(error))
    }
  }

  async dispose() {
    if (this._disposed) return
    this._disposed = true
    this._stopPollTimer()
    const pending = [this._inflight, this._syncInflight, this._tokenInflight].filter(Boolean)
    await Promise.allSettled(pending)
    if (this._userKey) this._userKey.fill(0)
    for (const key of this._retiredKeys) key.fill(0)
    this._retiredKeys = []
    this._userKey = null
    this._accessToken = null
    this._refreshToken = null
    this._expiresAt = 0
    this._snapshot.clear()
    this._lastMutation.clear()
  }

  // ------------------------------------------------------------------ auth

  async _login() {
    const prelogin = await this.client.prelogin(this.config.account)
    const kdf = parsePreloginKdf(prelogin)
    const masterKey = await deriveMasterKey(this.config.password, this.config.account, kdf.iterations)
    try {
      const passwordHash = deriveMasterPasswordHash(masterKey, this.config.password)
      const response = await this.client.tokenPassword({
        account: this.config.account,
        passwordHash,
      })
      if (response === null || typeof response !== 'object' || Array.isArray(response)) {
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
      }
      validateLoginKdf(response, kdf)
      const accessToken = response.access_token
      const refreshToken = response.refresh_token
      const encryptedUserKey = response.Key
      if (typeof accessToken !== 'string' || accessToken.length === 0
        || typeof refreshToken !== 'string' || refreshToken.length === 0) {
        if (response.TwoFactorToken !== undefined || response.twoFactorToken !== undefined) {
          throw new VaultwardenError(ERROR_CODES.TWO_FACTOR_REQUIRED)
        }
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
      }
      if (typeof encryptedUserKey !== 'string' || encryptedUserKey.length === 0) {
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
      }
      const userKey = decryptUserKey(masterKey, encryptedUserKey)
      if (this._userKey) this._retiredKeys.push(this._userKey)
      this._userKey = userKey
      this._accessToken = accessToken
      this._refreshToken = refreshToken
      const expiresIn = Number(response.expires_in)
      this._expiresAt = this.now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 0)
    } finally {
      masterKey.fill(0)
    }
  }

  _refreshOrRelogin() {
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
  }

  async _ensureTokenFresh() {
    if (typeof this._accessToken !== 'string' || this._accessToken.length === 0) {
      await this._refreshOrRelogin()
      return
    }
    if (this._expiresAt > 0 && this.now() >= this._expiresAt - TOKEN_REFRESH_SKEW_MS) {
      await this._refreshOrRelogin()
    }
  }

  async _withAuth(fn) {
    await this._ensureTokenFresh()
    const token = this._accessToken
    try {
      return await fn(token)
    } catch (error) {
      const err = asVaultwardenError(error)
      if (err.status === 401 || err.code === ERROR_CODES.AUTH_FAILED) {
        if (this._accessToken === token) await this._refreshOrRelogin()
        try {
          return await fn(this._accessToken)
        } catch (retryError) {
          const retried = asVaultwardenError(retryError)
          if (retried.status === 401 || retried.code === ERROR_CODES.AUTH_FAILED) {
            throw new VaultwardenError(ERROR_CODES.AUTH_FAILED, { status: retried.status })
          }
          throw retried
        }
      }
      throw err
    }
  }

  // ------------------------------------------------------------------ sync

  async _syncOnce({ emitChanges = false } = {}) {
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
  }

  async _syncFresh() {
    if (this._syncInflight) await this._settle(this._syncInflight)
    return this._syncOnce({ emitChanges: this._state === 'ready' })
  }

  async _fetchRemote() {
    const data = await this._withAuth(token => this.client.sync({ token }))
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
    }
    let userId = data.profile !== null && typeof data.profile === 'object' && typeof data.profile.id === 'string'
      ? data.profile.id
      : null
    if (userId === null || userId.length === 0) {
      const profile = await this._withAuth(token => this.client.profile({ token }))
      if (profile === null || typeof profile !== 'object' || typeof profile.id !== 'string' || profile.id.length === 0) {
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
      }
      userId = profile.id
    }
    const userKey = this._userKey
    if (!Buffer.isBuffer(userKey)) throw new VaultwardenError(ERROR_CODES.AUTH_FAILED)

    const folders = Array.isArray(data.folders) ? data.folders : []
    const ciphers = Array.isArray(data.ciphers) ? data.ciphers : []
    const folderIds = []
    for (const folder of folders) {
      if (folder === null || typeof folder !== 'object') continue
      if (typeof folder.id !== 'string' || typeof folder.name !== 'string') continue
      let name
      try {
        name = this.codec.decodeFolderName(folder, userKey)
      } catch (error) {
        throw asVaultwardenError(error)
      }
      if (name === FOLDER_NAME) folderIds.push(folder.id)
    }
    folderIds.sort()
    if (folderIds.length > 1) this._warn('multiple DSH folders found; using the first')
    const folderId = folderIds.length > 0 ? folderIds[0] : null

    const entries = new Map()
    if (folderId !== null) {
      for (const cipher of ciphers) {
        if (cipher === null || typeof cipher !== 'object') continue
        if (cipher.folderId !== folderId) continue
        if (typeof cipher.deletedDate === 'string' && cipher.deletedDate.length > 0) continue
        let entry
        try {
          entry = this.codec.decodeDshCipher(cipher, userKey)
        } catch (error) {
          throw asVaultwardenError(error)
        }
        if (entry === null) continue
        if (entries.has(entry.identity)) {
          const ids = [entries.get(entry.identity).itemId, entry.itemId].filter(value => typeof value === 'string').join(', ')
          throw new VaultwardenError(ERROR_CODES.DUPLICATE_ITEM, {
            message: `duplicate DSH items: ${ids || 'unknown ids'}`,
          })
        }
        entries.set(entry.identity, entry)
      }
    }
    return { userId, folderId, entries }
  }

  _applyRemote(remote, { startEpoch, emitChanges }) {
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
    this._folderId = remote.folderId
    this._userId = remote.userId
    if (emitChanges) {
      for (const ref of changedRefs) {
        try { this.emitRef(ref) } catch {}
      }
      for (const key of changedRecords) {
        try { this.emitRecord(key) } catch {}
      }
    }
  }

  _markChanged(identity, refs, records) {
    const parsed = this.codec.parseIdentity(identity)
    if (parsed === undefined) return
    if (parsed.type === 'ref') refs.add(parsed.ref)
    else records.add(parsed.key)
  }

  // ------------------------------------------------------------------ snapshot helpers

  getRef(ref) {
    const entry = this._snapshot.get(this.codec.identityForRef(ref))
    return entry && entry.type === 'ref' ? entry.value : undefined
  }

  getRecord(key) {
    const entry = this._snapshot.get(this.codec.identityForRecord(key))
    return entry && entry.type === 'record' ? cloneRecord(entry.record) : undefined
  }

  listRecordEntries() {
    const entries = []
    for (const entry of this._snapshot.values()) {
      if (entry.type === 'record') entries.push({ key: entry.key, kind: entry.kind })
    }
    entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    return entries
  }

  hasIdentity(identity) {
    return this._snapshot.has(identity)
  }

  // ------------------------------------------------------------------ writes

  _entryFromCipher(cipher) {
    if (cipher === null || typeof cipher !== 'object') {
      throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
    }
    if (typeof cipher.deletedDate === 'string' && cipher.deletedDate.length > 0) return null
    if (this._folderId === null || cipher.folderId !== this._folderId) return null
    const userKey = this._userKey
    if (!Buffer.isBuffer(userKey)) throw new VaultwardenError(ERROR_CODES.AUTH_FAILED)
    try {
      return this.codec.decodeDshCipher(cipher, userKey)
    } catch (error) {
      throw asVaultwardenError(error)
    }
  }

  _commitEntry(identity, entry) {
    this._snapshot.set(identity, entry)
    this._mutationEpoch += 1
    this._lastMutation.set(identity, this._mutationEpoch)
  }

  _commitDeleted(identity) {
    this._snapshot.delete(identity)
    this._mutationEpoch += 1
    this._lastMutation.set(identity, this._mutationEpoch)
  }

  _updateSnapshotEntry(entry) {
    this._snapshot.set(entry.identity, entry)
  }

  async _reconcileIdentityFresh(identity) {
    const cur = this._snapshot.get(identity)
    if (cur && typeof cur.itemId === 'string' && cur.itemId.length > 0) {
      let cipher
      let missing = false
      try {
        cipher = await this._withAuth(token => this.client.getCipher({ token, id: cur.itemId }))
      } catch (error) {
        const err = asVaultwardenError(error)
        if (err.status === 404) missing = true
        else throw err
      }
      if (!missing) {
        const entry = cipher === null || cipher === undefined ? null : this._entryFromCipher(cipher)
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
  }

  async _ensureFolder() {
    if (typeof this._folderId === 'string' && this._folderId.length > 0) return this._folderId
    // Serialize first-folder creation across identities and processes: a
    // second writer must re-read the vault after the holder created the
    // fixed DSH folder instead of creating a duplicate folder.
    return this.policy.withIdentityLock('folder:DSH', async () => {
      if (typeof this._folderId === 'string' && this._folderId.length > 0) return this._folderId
      await this._syncFresh()
      if (typeof this._folderId === 'string' && this._folderId.length > 0) return this._folderId
      const userKey = this._userKey
      if (!Buffer.isBuffer(userKey)) throw new VaultwardenError(ERROR_CODES.AUTH_FAILED)
      const name = this.codec.encodeFolderName(FOLDER_NAME, userKey)
      const response = await this._withAuth(token => this.client.createFolder({ token, folder: { name } }))
      if (response === null || typeof response !== 'object' || typeof response.id !== 'string' || response.id.length === 0) {
        throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
      }
      this._folderId = response.id
      return response.id
    })
  }

  async _writeWithConflictRetries(identity, prepare) {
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
          await this._withAuth(token => this.client.trashCipher({ token, id: existing.itemId }))
          this._commitDeleted(identity)
          return { changed: true, existing }
        }
        if (typeof this._userId !== 'string' || this._userId.length === 0) {
          throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID, { message: 'Vaultwarden user id is unavailable' })
        }
        const folderId = await this._ensureFolder()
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
          response = await this._withAuth(token => this.client.updateCipher({ token, id: existing.itemId, cipher: body }))
        } else {
          response = await this._withAuth(token => this.client.createCipher({ token, cipher: body }))
        }
        const entry = this._entryFromCipher(response)
        if (entry === null || entry === undefined || entry.identity !== identity) {
          throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID, { message: 'Vaultwarden response did not return the written DSH item' })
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
  }

  async setRef(ref, value) {
    assertRefName(ref)
    if (typeof value !== 'string' || value.length === 0) {
      throw invalidValue(`empty value cannot be stored for ${ref}; use unset`)
    }
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    const identity = this.codec.identityForRef(ref)
    return this.policy.withIdentityLock(identity, () =>
      this._writeWithConflictRetries(identity, async (existing) => ({
        kind: 'upsert',
        mode: existing ? 'update' : 'create',
        build: (folderId) => this.codec.encodeRefItem({
          ref,
          value,
          userKey: this._userKey,
          folderId,
          encryptedFor: this._userId,
        }),
      })),
    )
  }

  async unsetRef(ref) {
    assertRefName(ref)
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    const identity = this.codec.identityForRef(ref)
    return this.policy.withIdentityLock(identity, async () => {
      const result = await this._writeWithConflictRetries(identity, async (existing) => (
        existing ? { kind: 'delete' } : { kind: 'noop' }
      ))
      return result.changed
    })
  }

  async modifyRecord(key, mutate) {
    assertCredentialKey(key)
    if (typeof mutate !== 'function') throw invalidValue('record mutation must be a function')
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    const identity = this.codec.identityForRecord(key)
    const result = await this.policy.withIdentityLock(identity, () =>
      this._writeWithConflictRetries(identity, async (existing) => {
        const current = existing && existing.type === 'record' ? cloneRecord(existing.record) : undefined
        const next = await mutate(current)
        if (next === undefined) return { kind: 'noop', result: current }
        if (!isCredentialKey(key)) throw invalidValue('invalid credential record key')
        const record = normalizeRecord(key, next)
        JSON.parse(JSON.stringify(record))
        return {
          kind: 'upsert',
          mode: existing ? 'update' : 'create',
          build: (folderId) => this.codec.encodeRecordItem({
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
  }

  async deleteRecord(key) {
    assertCredentialKey(key)
    await this.policy.ready()
    this._assertWritable()
    await this.ensureReady()
    const identity = this.codec.identityForRecord(key)
    return this.policy.withIdentityLock(identity, async () => {
      const result = await this._writeWithConflictRetries(identity, async (existing) => (
        existing ? { kind: 'delete' } : { kind: 'noop' }
      ))
      return result.changed
    })
  }

  // ------------------------------------------------------------------ legacy

  async _maybeImportLegacy() {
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
        const identity = this.codec.identityForRef(ref)
        if (this._snapshot.has(identity)) {
          skipped += 1
          continue
        }
        await this.policy.withIdentityLock(identity, () =>
          this._writeWithConflictRetries(identity, async (existing) => {
            if (existing) return { kind: 'noop' }
            return {
              kind: 'upsert',
              mode: 'create',
              build: (folderId) => this.codec.encodeRefItem({
                ref,
                value,
                userKey: this._userKey,
                folderId,
                encryptedFor: this._userId,
              }),
            }
          }),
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
          this._writeWithConflictRetries(identity, async (existing) => {
            if (existing) return { kind: 'noop' }
            return {
              kind: 'upsert',
              mode: 'create',
              build: (folderId) => this.codec.encodeRecordItem({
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
      if (!this._snapshot.has(this.codec.identityForRef(ref))) {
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
  }

  async tryImportLegacy() {
    await this.policy.ready()
    const state = this.policy.getState()
    if (state.readOnly === true || this._state !== 'ready' || this._disposed) return
    try {
      await this._maybeImportLegacy()
    } catch (error) {
      this._warn(`legacy import failed: ${asVaultwardenError(error).code}`)
    }
  }

  // ------------------------------------------------------------------ status

  async status() {
    await this.policy.ready()
    const policyState = this.policy.getState()
    let legacyAvailable = false
    try {
      legacyAvailable = await this.legacy.exists()
    } catch {}
    let refs = 0
    let records = 0
    for (const entry of this._snapshot.values()) {
      if (entry.type === 'ref') refs += 1
      else records += 1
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
      counts: { refs, records },
      legacy: {
        available: legacyAvailable,
        imported: policyState.legacyImported === true,
        importedAt: policyState.legacyImportAt,
      },
    }
  }
}

export { maskCredential, resolveEnvFallback, isCredentialRefName }
