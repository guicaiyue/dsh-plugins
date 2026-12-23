/**
 * VaultSession —— Vaultwarden 凭证会话（旧包 lib/session.js 的 1:1 搬迁）。
 *
 * 持有登录 token、解出来的 user key、DSH 项快照、同步循环与写协调；所有明文与密钥只在内存里。
 * `ensureReady()` 是单飞 promise：一个调用者的等待超时不会取消共享的登录/同步，失败退避后按需重试；
 * 同步结果用 revision + epoch 守卫合并，迟到的响应不会回滚已提交的写。
 *
 * M2/CR1 拆分：原 1254 行按职责拆成 session(-shared|-auth|-sync|-write|-legacy).ts，方法体逐字搬运，
 * 末尾用 Object.assign 装回原型；这里留下类核心（构造、生命周期、dispose）。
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
import { authMethods } from './session-auth.ts'
import { syncMethods } from './session-sync.ts'
import { writeMethods } from './session-write.ts'
import { stateMethods } from './session-state.ts'
import { legacyMethods } from './session-legacy.ts'

export {
  READY_TIMEOUT_MS, SYNC_INTERVAL_MS, TOKEN_REFRESH_SKEW_MS, MAX_CONFLICT_RETRIES,
  BACKOFF_BASE_MS, BACKOFF_MAX_MS,
} from './session-shared.ts'

export class VaultSession {
  // 构造函数里赋值的实例字段（TS 6 在 useDefineForClassFields 下不再从赋值推断，declare 不产生运行时代码）。
  declare _state: any
  declare _disposed: any
  declare emitRecord: any
  declare _accessToken: any
  declare _attempts: any
  declare _expiresAt: any
  declare _folderIds: any
  declare _inflight: any
  declare _lastError: any
  declare _lastFailure: any
  declare _lastMutation: any
  declare _lastSyncAtMs: any
  declare _mutationEpoch: any
  declare _pollTimer: any
  declare _refreshToken: any
  declare _retiredKeys: any
  declare _retryAfter: any
  declare _snapshot: any
  declare _syncInflight: any
  declare _tokenInflight: any
  declare _userId: any
  declare _userKey: any
  declare client: any
  declare codec: any
  declare config: any
  declare emitRef: any
  declare legacy: any
  declare logger: any
  declare now: any
  declare policy: any
  declare readyTimeoutMs: any
  declare syncIntervalMs: any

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
  }: any) {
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
    this._folderIds = new Map()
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

  _warn(message: any) {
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

  async ensureReady({ timeoutMs = this.readyTimeoutMs }: any = {}) {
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

  _waitFor(promise: any, timeoutMs: any) {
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
        (value: any) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(value)
        },
        (error: any) => {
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
      await this._maybeMigrateOldRefs()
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

  _recordFailure(error: any, { countAttempt = true }: any = {}) {
    const err = asVaultwardenError(error)
    if (countAttempt) this._attempts += 1
    const exponent = Math.min(Math.max(this._attempts - 1, 0), 5)
    const backoff = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** exponent)
    this._lastFailure = err
    this._retryAfter = this.now() + backoff
    this._lastError = { code: err.code, message: err.message }
    this._state = err.transient ? 'degraded' : 'error'
  }

  async _settle(promise: any) {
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
          await this._maybeMigrateOldRefs()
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
      await this._maybeMigrateOldRefs()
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





  // ------------------------------------------------------------------ sync






  // ------------------------------------------------------------------ snapshot helpers









  // ------------------------------------------------------------------ writes
















  // ------------------------------------------------------------------ legacy



  // ------------------------------------------------------------------ format migration




  // ------------------------------------------------------------------ status

}


// 由 session-*.ts 装到原型上的方法（方法体在各自文件里逐字保留）。
export interface VaultSession {
  _login: (this: any, ...args: any[]) => any
  _refreshOrRelogin: (this: any, ...args: any[]) => any
  _ensureTokenFresh: (this: any, ...args: any[]) => any
  _withAuth: (this: any, ...args: any[]) => any
  _syncOnce: (this: any, ...args: any[]) => any
  _syncFresh: (this: any, ...args: any[]) => any
  _fetchRemote: (this: any, ...args: any[]) => any
  _applyRemote: (this: any, ...args: any[]) => any
  _markChanged: (this: any, ...args: any[]) => any
  getRef: (this: any, ...args: any[]) => any
  getCredentialEntry: (this: any, ...args: any[]) => any
  listCredentialEntries: (this: any, ...args: any[]) => any
  listLegacyRefEntries: (this: any, ...args: any[]) => any
  getRecord: (this: any, ...args: any[]) => any
  getRecordEntry: (this: any, ...args: any[]) => any
  listRecordEntries: (this: any, ...args: any[]) => any
  hasIdentity: (this: any, ...args: any[]) => any
  _folderNameForIdentity: (this: any, ...args: any[]) => any
  _entryFromCipher: (this: any, ...args: any[]) => any
  _commitEntry: (this: any, ...args: any[]) => any
  _commitDeleted: (this: any, ...args: any[]) => any
  _updateSnapshotEntry: (this: any, ...args: any[]) => any
  _reconcileIdentityFresh: (this: any, ...args: any[]) => any
  _ensureFolder: (this: any, ...args: any[]) => any
  _writeWithConflictRetries: (this: any, ...args: any[]) => any
  setRef: (this: any, ...args: any[]) => any
  unsetRef: (this: any, ...args: any[]) => any
  createCredential: (this: any, ...args: any[]) => any
  updateCredential: (this: any, ...args: any[]) => any
  deleteCredential: (this: any, ...args: any[]) => any
  modifyRecord: (this: any, ...args: any[]) => any
  deleteRecord: (this: any, ...args: any[]) => any
  _maybeImportLegacy: (this: any, ...args: any[]) => any
  tryImportLegacy: (this: any, ...args: any[]) => any
  _migrateOneOldRef: (this: any, ...args: any[]) => any
  _maybeMigrateOldRefs: (this: any, ...args: any[]) => any
  tryMigrateOldRefs: (this: any, ...args: any[]) => any
  status: (this: any, ...args: any[]) => any
}

Object.assign(VaultSession.prototype, authMethods, syncMethods, writeMethods, stateMethods, legacyMethods)

export { maskCredential, resolveEnvFallback, isCredentialRefName }
