/**
 * VaultSession 的「auth」方法组（旧包 lib/session.js 原样拆出，见 session.ts 末尾的原型装配）。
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

export const authMethods: Record<string, any> = {
  async _login(this: any) {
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
  },

  async _ensureTokenFresh(this: any) {
    if (typeof this._accessToken !== 'string' || this._accessToken.length === 0) {
      await this._refreshOrRelogin()
      return
    }
    if (this._expiresAt > 0 && this.now() >= this._expiresAt - TOKEN_REFRESH_SKEW_MS) {
      await this._refreshOrRelogin()
    }
  },

  async _withAuth(this: any, fn: any) {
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

}
