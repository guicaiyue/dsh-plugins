/**
 * VaultSession 各拆件共用的常量、类型与纯函数（旧包 lib/session.js 顶部）。
 *
 * F2：这里同时是「会话依赖接缝」的唯一声明处 —— session 只依赖这些结构化接口，
 * 不依赖 policy/legacy/vault-client 的实现细节；外部响应（vault JSON）用 unknown 进入，
 * 由 requireRecord/asRecord 在边界收成可判别的形状。
 */

import { ERROR_CODES, VaultwardenError } from './errors.ts'
import type { VaultwardenConfig } from './config.ts'
import type { CredentialPolicy } from './policy.ts'
import type { LegacyStore } from './legacy.ts'
import { sameJsonValue } from './records.ts'
import type { CredentialRecord, JsonValue } from './records.ts'
import type { Entry } from './item-codec.ts'
import type * as codecModule from './item-codec.ts'
import type { LoggerLike } from '../types.ts'

export const READY_TIMEOUT_MS = 15_000
export const SYNC_INTERVAL_MS = 60_000
export const TOKEN_REFRESH_SKEW_MS = 60_000
export const MAX_CONFLICT_RETRIES = 3
export const BACKOFF_BASE_MS = 1_000
export const BACKOFF_MAX_MS = 30_000

/** Session state machine: configured-but-not-ready states plus the two failure states. */
export type SessionPhase = 'unconfigured' | 'connecting' | 'ready' | 'degraded' | 'error'

/** Safe error view kept for `status()` (code + constructed message only). */
export interface SessionErrorView {
  code: string
  message: string
}

/** What `status()` returns; every field is non-secret. */
export interface SessionStatus {
  state: SessionPhase
  configured: boolean
  serverUrl: string
  account: string
  writable: boolean
  readOnly: boolean
  lastSyncAt: string | null
  lastError: SessionErrorView | null
  counts: { refs: number; credentials: number; records: number }
  credentialFormatVersion: number
  legacy: { available: boolean; imported: boolean; importedAt: string | null }
}

/** The Vaultwarden HTTP surface a session calls; responses stay unknown until parsed. */
export interface SessionVaultClient {
  prelogin(account: string): Promise<unknown>
  tokenPassword(input: { account: string; passwordHash: string }): Promise<unknown>
  tokenRefresh(input: { refreshToken: string }): Promise<unknown>
  sync(input: { token: string | null }): Promise<unknown>
  profile(input: { token: string | null }): Promise<unknown>
  getCipher(input: { token: string | null; id: string }): Promise<unknown>
  createCipher(input: { token: string | null; cipher: unknown }): Promise<unknown>
  updateCipher(input: { token: string | null; id: string; cipher: unknown }): Promise<unknown>
  trashCipher(input: { token: string | null; id: string }): Promise<unknown>
  createFolder(input: { token: string | null; folder: { name: string } }): Promise<unknown>
}

/** The codec functions a session uses (defaults to the item-codec module). */
export type SessionCodec = Pick<typeof codecModule,
  | 'parseIdentity'
  | 'identityForRef'
  | 'identityForRecord'
  | 'identityForCredential'
  | 'decodeCredentialCipher'
  | 'decodeDshCipher'
  | 'encodeCredentialItem'
  | 'encodeRecordItem'
  | 'encodeFolderName'
  | 'decodeFolderName'>

/** Constructor dependencies of a VaultSession. */
export interface VaultSessionDeps {
  readonly config: VaultwardenConfig
  readonly client: SessionVaultClient
  readonly policy: CredentialPolicy
  readonly legacy: LegacyStore
  readonly logger?: LoggerLike | undefined
  readonly now?: (() => number) | undefined
  readonly emitRef?: ((ref: string) => void) | undefined
  readonly emitRecord?: ((key: string) => void) | undefined
  readonly codec?: SessionCodec | undefined
  readonly readyTimeoutMs?: number | undefined
  readonly syncIntervalMs?: number | undefined
}


/**
 * 会话状态与依赖的契约：操作模块只依赖这个结构化接口（不再 import session.ts，
 * 避免「类 ↔ 操作」互相 import 成环）；VaultSession 是它唯一的实现者与状态 owner。
 */
export interface SessionCore {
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

  readonly state: SessionPhase
  ensureReady(options?: { timeoutMs?: number }): Promise<void>
  _warn(message: string): void
  _assertNotDisposed(): void
  _assertWritable(): void
}

/** One sync response, parsed: the vault's DSH entries plus folder/user identity. */
export interface RemoteView {
  userId: string
  folderIds: Map<string, string>
  entries: Map<string, Entry>
}

/** A durable record value (plan results are records) or a decoded entry. */
export type PlanResult = CredentialRecord | Entry | undefined

export function revisionMs(revisionDate: unknown): number {
  if (typeof revisionDate !== 'string') return Number.NEGATIVE_INFINITY
  const ms = Date.parse(revisionDate)
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY
}

export function sameEntry(left: Entry | undefined, right: Entry): boolean {
  if (left === undefined || left.type !== right.type || left.identity !== right.identity) return false
  if (left.type === 'ref' && right.type === 'ref') return left.value === right.value
  if (left.type === 'credential' && right.type === 'credential') {
    return left.key === right.key && left.value === right.value && left.description === right.description
  }
  if (left.type === 'record' && right.type === 'record') {
    return left.kind === right.kind && sameJsonValue(left.record, right.record)
  }
  return false
}

export function internal(message: string): VaultwardenError {
  return new VaultwardenError(ERROR_CODES.INTERNAL, { message })
}

export function invalidValue(message: string): VaultwardenError {
  return new VaultwardenError(ERROR_CODES.INVALID_VALUE, { message })
}

/**
 * External JSON boundary: an object-ish value (arrays included, matching the
 * provider's historical `typeof === 'object'` checks), or undefined.
 */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

/** External JSON boundary for responses that must be a JSON object (not null/array). */
export function requireRecord(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new VaultwardenError(ERROR_CODES.RESPONSE_INVALID)
  }
  return value as Record<string, unknown>
}

/** JSON value check re-exported for record payload comparisons. */
export type { CredentialRecord, JsonValue }
