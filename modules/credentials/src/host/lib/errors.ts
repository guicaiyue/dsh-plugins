/**
 * Safe error type for the Vaultwarden credential provider.
 *
 * Messages are constructed by this package and never carry Vaultwarden
 * responses, credentials, tokens, decrypted values, or record payloads.
 */

export const ERROR_CODES = Object.freeze({
  CONFIG_INVALID: 'VAULTWARDEN_CONFIG_INVALID',
  UNCONFIGURED: 'VAULTWARDEN_UNCONFIGURED',
  KDF_UNSUPPORTED: 'VAULTWARDEN_KDF_UNSUPPORTED',
  KDF_MISMATCH: 'VAULTWARDEN_KDF_MISMATCH',
  AUTH_FAILED: 'VAULTWARDEN_AUTH_FAILED',
  TWO_FACTOR_REQUIRED: 'VAULTWARDEN_TWO_FACTOR_REQUIRED',
  NETWORK: 'VAULTWARDEN_NETWORK',
  TIMEOUT: 'VAULTWARDEN_TIMEOUT',
  RATE_LIMITED: 'VAULTWARDEN_RATE_LIMITED',
  HTTP: 'VAULTWARDEN_HTTP',
  RESPONSE_INVALID: 'VAULTWARDEN_RESPONSE_INVALID',
  CRYPTO: 'VAULTWARDEN_CRYPTO',
  CORRUPT_ITEM: 'VAULTWARDEN_CORRUPT_ITEM',
  UNSUPPORTED_ENCRYPTION: 'VAULTWARDEN_UNSUPPORTED_ENCRYPTION',
  DUPLICATE_ITEM: 'VAULTWARDEN_DUPLICATE_ITEM',
  CONFLICT: 'VAULTWARDEN_CONFLICT',
  READ_ONLY: 'VAULTWARDEN_READ_ONLY',
  UNAVAILABLE: 'VAULTWARDEN_UNAVAILABLE',
  INVALID_VALUE: 'VAULTWARDEN_INVALID_VALUE',
  CREDENTIAL_EXISTS: 'VAULTWARDEN_CREDENTIAL_EXISTS',
  CREDENTIAL_NOT_FOUND: 'VAULTWARDEN_CREDENTIAL_NOT_FOUND',
  LEGACY_INVALID: 'VAULTWARDEN_LEGACY_INVALID',
  LOCK_TIMEOUT: 'VAULTWARDEN_LOCK_TIMEOUT',
  INTERNAL: 'VAULTWARDEN_INTERNAL',
})

const DEFAULT_MESSAGES = Object.freeze({
  [ERROR_CODES.CONFIG_INVALID]: 'invalid credentials-vaultwarden configuration',
  [ERROR_CODES.UNCONFIGURED]: 'Vaultwarden credentials are not configured',
  [ERROR_CODES.KDF_UNSUPPORTED]: 'only PBKDF2-SHA256 (KDF 0) Vaultwarden accounts are supported',
  [ERROR_CODES.KDF_MISMATCH]: 'Vaultwarden login KDF settings do not match prelogin',
  [ERROR_CODES.AUTH_FAILED]: 'Vaultwarden authentication failed',
  [ERROR_CODES.TWO_FACTOR_REQUIRED]: 'Vaultwarden two-factor authentication is required; this provider does not support 2FA',
  [ERROR_CODES.NETWORK]: 'could not reach Vaultwarden',
  [ERROR_CODES.TIMEOUT]: 'Vaultwarden request timed out',
  [ERROR_CODES.RATE_LIMITED]: 'Vaultwarden rate limited the request',
  [ERROR_CODES.HTTP]: 'Vaultwarden returned an unexpected response',
  [ERROR_CODES.RESPONSE_INVALID]: 'Vaultwarden returned a malformed response',
  [ERROR_CODES.CRYPTO]: 'Vaultwarden cryptography failed',
  [ERROR_CODES.CORRUPT_ITEM]: 'a DSH item in Vaultwarden is corrupt or has an unsupported shape',
  [ERROR_CODES.UNSUPPORTED_ENCRYPTION]: 'a Vaultwarden item uses an unsupported encryption type',
  [ERROR_CODES.DUPLICATE_ITEM]: 'duplicate DSH items exist in Vaultwarden',
  [ERROR_CODES.CONFLICT]: 'a Vaultwarden item changed while it was being written',
  [ERROR_CODES.READ_ONLY]: 'Vaultwarden credentials are read-only',
  [ERROR_CODES.UNAVAILABLE]: 'Vaultwarden is unavailable for this operation',
  [ERROR_CODES.INVALID_VALUE]: 'the credential value is invalid',
  [ERROR_CODES.CREDENTIAL_EXISTS]: 'a credential with this key already exists',
  [ERROR_CODES.CREDENTIAL_NOT_FOUND]: 'the requested credential does not exist',
  [ERROR_CODES.LEGACY_INVALID]: 'the legacy credentials file is invalid',
  [ERROR_CODES.LOCK_TIMEOUT]: 'timed out waiting for the credential write lock',
  [ERROR_CODES.INTERNAL]: 'unexpected credentials-vaultwarden error',
})

export interface VaultwardenErrorOptions {
  message?: string | undefined
  transient?: boolean | undefined
  status?: number | undefined
  retryAfterMs?: number | undefined
}

export class VaultwardenError extends Error {
  /** One of ERROR_CODES. */
  code: string
  retryAfterMs?: number
  status?: number
  transient: boolean

  constructor(code: string, options: VaultwardenErrorOptions = {}) {
    const message = typeof options.message === 'string' && options.message.length > 0
      ? options.message
      : (DEFAULT_MESSAGES as Record<string, string>)[code] ?? DEFAULT_MESSAGES[ERROR_CODES.INTERNAL]
    super(message)
    this.name = 'VaultwardenError'
    this.code = code
    this.transient = options.transient === true
    if (typeof options.status === 'number') this.status = options.status
    if (typeof options.retryAfterMs === 'number') this.retryAfterMs = options.retryAfterMs
  }
}

/** Normalize any thrown value to a safe, stable error without copying its message. */
export function asVaultwardenError(error: unknown): VaultwardenError {
  if (error instanceof VaultwardenError) return error
  return new VaultwardenError(ERROR_CODES.INTERNAL)
}

export function isVaultwardenError(error: unknown, code?: string) {
  return error instanceof VaultwardenError && (code === undefined || error.code === code)
}

export function isTransientError(error: unknown) {
  return error instanceof VaultwardenError && error.transient === true
}

export function isReadOnlyError(error: unknown) {
  return error instanceof VaultwardenError && error.code === ERROR_CODES.READ_ONLY
}

/** Only these codes may be shown to the status page or returned over HTTP. */
export function safeErrorView(error: unknown) {
  const safe = asVaultwardenError(error)
  return { code: safe.code, message: safe.message }
}
