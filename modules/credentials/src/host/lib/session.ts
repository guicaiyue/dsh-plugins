/**
 * VaultSession —— Vaultwarden 凭证会话（旧包 lib/session.js 的 1:1 搬迁）。
 *
 * 持有登录 token、解出来的 user key、DSH 项快照、同步循环与写协调；所有明文与密钥只在内存里。
 * `ensureReady()` 是单飞 promise：一个调用者的等待超时不会取消共享的登录/同步，失败退避后按需重试；
 * 同步结果用 revision + epoch 守卫合并，迟到的响应不会回滚已提交的写。
 *
 * F2 结构：状态（token / user key / 快照 / epoch / 单飞 promise / 退避 / 轮询定时器）只由本类的
 * 字段持有；操作实现拆在 session-{auth,snapshot,sync,write,legacy,lifecycle}.ts 里，都是显式接收
 * `session` 参数的普通函数（`this` 绑定不再存在，也不再由 Object.assign 往原型上拼方法）。
 * 类体只留依赖、状态、构造与对外方法面（provider / page / 测试只认这一面）。
 */

import * as codecModule from './item-codec.ts'
import type { Entry } from './item-codec.ts'
import { ERROR_CODES, VaultwardenError } from './errors.ts'
import { maskCredential } from './mask.ts'
import { resolveEnvFallback } from './fallbacks.ts'
import { isCredentialRefName } from './records.ts'
import type { CredentialRecord } from './records.ts'
import {
  READY_TIMEOUT_MS, SYNC_INTERVAL_MS,
} from './session-shared.ts'
import type {
  SessionCodec, SessionCore, SessionErrorView, SessionPhase, SessionStatus, SessionVaultClient, VaultSessionDeps,
} from './session-shared.ts'
import type { VaultwardenConfig } from './config.ts'
import type { CredentialPolicy } from './policy.ts'
import type { LegacyStore } from './legacy.ts'
import type { LoggerLike } from '../types.ts'
import * as legacyOps from './session-legacy.ts'
import * as lifecycle from './session-lifecycle.ts'
import * as sync from './session-sync.ts'
import * as write from './session-write.ts'
import type { CredentialInput, CredentialPatch, WriteOutcome } from './session-write.ts'
import type { CredentialSummary, RecordEntryView, RecordSummary } from './session-sync.ts'

export {
  READY_TIMEOUT_MS, SYNC_INTERVAL_MS, TOKEN_REFRESH_SKEW_MS, MAX_CONFLICT_RETRIES,
  BACKOFF_BASE_MS, BACKOFF_MAX_MS,
} from './session-shared.ts'

export class VaultSession implements SessionCore {
  readonly config: VaultwardenConfig
  readonly client: SessionVaultClient
  readonly policy: CredentialPolicy
  readonly legacy: LegacyStore
  readonly codec: SessionCodec
  readonly logger: LoggerLike
  readonly now: () => number
  readonly emitRef: (ref: string) => void
  readonly emitRecord: (key: string) => void
  readonly readyTimeoutMs: number
  readonly syncIntervalMs: number

  // ---- 状态（唯一 owner；测试直接读 _snapshot/_userKey/_accessToken/_refreshToken/_pollTimer）----
  _state: SessionPhase
  _disposed: boolean
  _accessToken: string | null
  _refreshToken: string | null
  _expiresAt: number
  _userKey: Buffer | null
  _retiredKeys: Buffer[]
  _userId: string | null
  _folderIds: Map<string, string>
  _snapshot: Map<string, Entry>
  _lastSyncAtMs: number | null
  _mutationEpoch: number
  _lastMutation: Map<string, number>
  _pollTimer: ReturnType<typeof setInterval> | null
  _inflight: Promise<void> | null
  _syncInflight: Promise<void> | null
  _tokenInflight: Promise<void> | null
  _lastFailure: VaultwardenError | null
  _retryAfter: number
  _attempts: number
  _lastError: SessionErrorView | null

  constructor(deps: VaultSessionDeps) {
    this.config = deps.config
    this.client = deps.client
    this.policy = deps.policy
    this.legacy = deps.legacy
    this.codec = deps.codec ?? codecModule
    this.logger = deps.logger ?? { warn() {} }
    this.now = deps.now ?? (() => Date.now())
    this.emitRef = deps.emitRef ?? (() => {})
    this.emitRecord = deps.emitRecord ?? (() => {})
    this.readyTimeoutMs = deps.readyTimeoutMs ?? READY_TIMEOUT_MS
    this.syncIntervalMs = deps.syncIntervalMs ?? SYNC_INTERVAL_MS

    this._state = this.config.configured ? 'connecting' : 'unconfigured'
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

  get state(): SessionPhase {
    return this.config.configured ? this._state : 'unconfigured'
  }

  _warn(message: string): void {
    try {
      this.logger?.warn?.(`credentials-vaultwarden: ${message}`)
    } catch {}
  }

  _assertNotDisposed(): void {
    if (this._disposed) throw new VaultwardenError(ERROR_CODES.INTERNAL, { message: 'credentials-vaultwarden provider is disposed' })
  }

  _assertWritable(): void {
    if (this.policy.getState().readOnly) throw new VaultwardenError(ERROR_CODES.READ_ONLY)
  }

  // ------------------------------------------------------------------ lifecycle
  start(): void {
    lifecycle.start(this)
  }

  ensureReady(options?: { timeoutMs?: number }): Promise<void> {
    return lifecycle.ensureReady(this, options)
  }

  refresh(): Promise<SessionStatus> {
    return lifecycle.refresh(this)
  }

  dispose(): Promise<void> {
    return lifecycle.dispose(this)
  }

  // ------------------------------------------------------------------ snapshot reads
  getRef(ref: string): string | undefined {
    return sync.getRef(this, ref)
  }

  getCredentialEntry(key: string): CredentialSummary | undefined {
    return sync.getCredentialEntry(this, key)
  }

  listCredentialEntries(): CredentialSummary[] {
    return sync.listCredentialEntries(this)
  }

  listLegacyRefEntries(): CredentialSummary[] {
    return sync.listLegacyRefEntries(this)
  }

  getRecord(key: string): CredentialRecord | undefined {
    return sync.getRecord(this, key)
  }

  getRecordEntry(key: string): RecordEntryView | undefined {
    return sync.getRecordEntry(this, key)
  }

  listRecordEntries(): RecordSummary[] {
    return sync.listRecordEntries(this)
  }

  hasIdentity(identity: string): boolean {
    return sync.hasIdentity(this, identity)
  }

  // ------------------------------------------------------------------ writes
  setRef(ref: string, value: string): Promise<WriteOutcome> {
    return write.setRef(this, ref, value)
  }

  unsetRef(ref: string): Promise<boolean> {
    return write.unsetRef(this, ref)
  }

  createCredential(input: CredentialInput): Promise<Entry | undefined> {
    return write.createCredential(this, input)
  }

  updateCredential(key: string, patch?: CredentialPatch): Promise<{ entry: Entry | undefined; changed: boolean }> {
    return write.updateCredential(this, key, patch)
  }

  deleteCredential(key: string): Promise<boolean> {
    return write.deleteCredential(this, key)
  }

  modifyRecord(key: string, mutate: (current: CredentialRecord | undefined) => unknown): Promise<{ record: CredentialRecord | undefined; changed: boolean }> {
    return write.modifyRecord(this, key, mutate)
  }

  deleteRecord(key: string): Promise<boolean> {
    return write.deleteRecord(this, key)
  }

  // ------------------------------------------------------------------ legacy / migration / status
  tryImportLegacy(): Promise<void> {
    return legacyOps.tryImportLegacy(this)
  }

  tryMigrateOldRefs(): Promise<void> {
    return legacyOps.tryMigrateOldRefs(this)
  }

  status(): Promise<SessionStatus> {
    return legacyOps.status(this)
  }
}

export { maskCredential, resolveEnvFallback, isCredentialRefName }
