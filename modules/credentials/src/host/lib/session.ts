/**
 * VaultSession —— Vaultwarden 凭证会话（旧包 lib/session.js 的 1:1 搬迁）。
 *
 * 持有登录 token、解出来的 user key、DSH 项快照、同步循环与写协调；所有明文与密钥只在内存里。
 * `ensureReady()` 是单飞 promise：一个调用者的等待超时不会取消共享的登录/同步，失败退避后按需重试；
 * 同步结果用 revision + epoch 守卫合并，迟到的响应不会回滚已提交的写。
 *
 * M2/CR1 拆分：原 1254 行按职责拆成 session(-shared|-auth|-sync|-write|-legacy).ts，方法体逐字搬运，
 * 末尾用 Object.assign 装回原型；这里留下类核心（构造、生命周期、dispose）。
 *
 * CR2 拆分：CR1 检查指出本文件（423 行）仍超过「单文件 ≤ 400 行」的约定，于是把留在类体里的生命周期
 * 那段（start / ensureReady / _startInit / _waitFor / _initialize / _recordFailure / _settle / refresh /
 * _startPollTimer / _stopPollTimer / _pollSync / dispose）再拆到 session-lifecycle.ts，方法体逐字搬运、
 * 同样由本文件末尾的 Object.assign 装回原型（原型链、运行时形状与 `this` 绑定不变）。
 * 这里只留：实例字段声明、构造函数、state getter、断言助手、VaultSession 类型声明与原型装配。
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
import { lifecycleMethods } from './session-lifecycle.ts'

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
  // CR2：原来这一段里的 start / ensureReady / _startInit / _waitFor / _initialize / _recordFailure /
  // _settle / refresh / _startPollTimer / _stopPollTimer / _pollSync / dispose 已整体搬到
  // session-lifecycle.ts（方法体逐字搬运，注释照旧），由下面 VaultSession 类型声明与文件末尾的
  // Object.assign 装回原型；类体里不再留实现。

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
  start: (this: any, ...args: any[]) => any
  ensureReady: (this: any, ...args: any[]) => any
  _startInit: (this: any, ...args: any[]) => any
  _waitFor: (this: any, ...args: any[]) => any
  _initialize: (this: any, ...args: any[]) => any
  _recordFailure: (this: any, ...args: any[]) => any
  _settle: (this: any, ...args: any[]) => any
  refresh: (this: any, ...args: any[]) => any
  _startPollTimer: (this: any, ...args: any[]) => any
  _stopPollTimer: (this: any, ...args: any[]) => any
  _pollSync: (this: any, ...args: any[]) => any
  dispose: (this: any, ...args: any[]) => any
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

Object.assign(VaultSession.prototype, lifecycleMethods, authMethods, syncMethods, writeMethods, stateMethods, legacyMethods)

export { maskCredential, resolveEnvFallback, isCredentialRefName }
